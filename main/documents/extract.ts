/**
 * 문서 본문 추출기 (GOAL-4-1).
 * 입력은 worker가 검증한 로컬 파일 바이트뿐이며, 네트워크/외부 관계/매크로/스크립트는 사용하지 않는다.
 * OCR은 수행하지 않는다. 추출 성공 여부와 실패 사유를 구분해 반환한다.
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import mammoth from 'mammoth';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import { parse as parseCsv } from 'csv-parse/sync';

export const EXTRACTION_LIMITS = {
  maxFileBytes: 64 * 1024 * 1024,
  maxTextBytes: 16 * 1024 * 1024,
  maxExtractedChars: 8_000_000,
  maxPages: 2_000,
  maxSlides: 2_000,
  maxCsvRows: 20_000,
  maxZipEntries: 2_048,
  maxZipEntryBytes: 32 * 1024 * 1024,
  maxZipTotalBytes: 64 * 1024 * 1024,
} as const;

export const SUPPORTED_DOCUMENT_EXTS = ['.pdf', '.docx', '.pptx', '.txt', '.md', '.csv'] as const;
export type SupportedDocumentExt = (typeof SUPPORTED_DOCUMENT_EXTS)[number];
export type ExtractionSectionKind = 'page' | 'slide' | 'section' | 'row';
export type ExtractionStatus =
  | 'done'
  | 'empty'
  | 'scanned'
  | 'encrypted'
  | 'corrupt'
  | 'unsupported'
  | 'too_large'
  | 'unavailable'
  | 'cancelled'
  | 'timeout'
  | 'error';

export type ExtractionSection = {
  kind: ExtractionSectionKind;
  ordinal: number;
  label: string;
  text: string;
};

export type ExtractionResult = {
  status: ExtractionStatus;
  sections: ExtractionSection[];
  parser: string;
  parserVersion: string;
  errorCode?: string;
  errorMessage?: string;
};

export class ExtractionError extends Error {
  constructor(
    readonly code: ExtractionStatus,
    message: string,
  ) {
    super(message);
    this.name = 'ExtractionError';
  }
}

const PDFJS_VERSION = '6.5.438';
const require = createRequire(import.meta.url);
const MAMMOTH_VERSION = '1.13.0';
const OOXML_VERSION = 'jszip 3.10.2 + fast-xml-parser 5.12.1';
const CSV_VERSION = '7.0.3';

function normalizeText(input: string): string {
  const withoutControls = Array.from(input.normalize('NFC'))
    .filter((char) => {
      const code = char.charCodeAt(0);
      return code !== 0 && !(code >= 1 && code <= 8) && code !== 11 && code !== 12 && !(code >= 14 && code <= 31) && code !== 127;
    })
    .join('');
  return withoutControls
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/ *\t */g, '\t')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function decodeXmlEntities(input: string): string {
  return input.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (entity) => {
    const lower = entity.toLowerCase();
    if (lower === '&amp;') return '&';
    if (lower === '&lt;') return '<';
    if (lower === '&gt;') return '>';
    if (lower === '&quot;') return '"';
    if (lower === '&apos;') return "'";
    const numeric = lower.startsWith('&#x')
      ? Number.parseInt(lower.slice(3, -1), 16)
      : Number.parseInt(lower.slice(2, -1), 10);
    return Number.isSafeInteger(numeric) && numeric >= 0 && numeric <= 0x10ffff
      ? String.fromCodePoint(numeric)
      : '\ufffd';
  });
}

/** Mammoth가 만든 HTML을 DOM 없이 텍스트로 변환한다. 테이블 셀/행 경계를 보존한다. */
function htmlToText(html: string): string {
  const marked = html
    .replace(/<\/p>\s*<\/(?:td|th)>/gi, '</td>')
    .replace(/<\/(?:td|th)>/gi, '\t')
    .replace(/<\/tr>/gi, '\n')
    .replace(/<\/table>/gi, '\n\n')
    .replace(/<\/(?:p|li|h[1-6])>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  return normalizeText(decodeXmlEntities(marked));
}

async function extractPdf(bytes: Uint8Array, control?: ExtractionControl): Promise<ExtractionResult> {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Electron Main은 Node 감지가 되지 않으므로 worker 경로를 명시한다. 외부 URL은 사용하지 않는다.
  GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
  let passwordRequired = false;
  const init: Parameters<typeof getDocument>[0] = {
    data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    // 런타임 보안 옵션(타입 선언 누락): PDF 내 코드 실행은 허용하지 않는다.
    isEvalSupported: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    useWorkerFetch: false,
    useSystemFonts: false,
    maxImageSize: 16_000_000,
    stopAtErrors: true,
  } as Parameters<typeof getDocument>[0] & { isEvalSupported: boolean };
  const loadingTask = getDocument(init);
  loadingTask.onPassword = () => {
    passwordRequired = true;
    void loadingTask.destroy();
  };
  try {
    const document = await loadingTask.promise;
    try {
      if (document.numPages > EXTRACTION_LIMITS.maxPages) {
        throw new ExtractionError('too_large', `페이지가 ${EXTRACTION_LIMITS.maxPages}개를 초과합니다.`);
      }
      const sections: ExtractionSection[] = [];
      let totalChars = 0;
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        throwIfCancelled(control);
        const page = await document.getPage(pageNumber);
        try {
          const content = await page.getTextContent();
          const text = normalizeText(
            content.items
              .filter((item) => 'str' in item)
              .map((item) => `${item.str}${item.hasEOL ? '\n' : ''}`)
              .join(''),
          );
          if (text) {
            totalChars += text.length;
            if (totalChars > EXTRACTION_LIMITS.maxExtractedChars) {
              throw new ExtractionError('too_large', '추출 텍스트가 허용 크기를 초과합니다.');
            }
            sections.push({ kind: 'page', ordinal: pageNumber, label: `p.${pageNumber}`, text });
          }
        } finally {
          page.cleanup();
        }
      }
      return sections.length === 0
        ? { status: 'scanned', sections: [], parser: 'pdfjs-dist', parserVersion: PDFJS_VERSION, errorCode: 'NO_TEXT', errorMessage: '추출 가능한 텍스트가 없습니다. 스캔 문서일 수 있으며 OCR은 지원하지 않습니다.' }
        : { status: 'done', sections, parser: 'pdfjs-dist', parserVersion: PDFJS_VERSION };
    } finally {
      await loadingTask.destroy();
    }
  } catch (error) {
    if (passwordRequired) {
      return { status: 'encrypted', sections: [], parser: 'pdfjs-dist', parserVersion: PDFJS_VERSION, errorCode: 'PASSWORD_REQUIRED', errorMessage: '암호로 보호된 PDF입니다.' };
    }
    throw error;
  }
}

async function extractDocx(bytes: Uint8Array): Promise<ExtractionResult> {
  try {
    const result = await mammoth.convertToHtml(
      { buffer: Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) },
      { externalFileAccess: false },
    );
    const text = htmlToText(result.value);
    return text
      ? { status: 'done', sections: [{ kind: 'section', ordinal: 1, label: '본문', text }], parser: 'mammoth', parserVersion: MAMMOTH_VERSION }
      : { status: 'empty', sections: [], parser: 'mammoth', parserVersion: MAMMOTH_VERSION, errorCode: 'EMPTY_DOCUMENT', errorMessage: '추출할 텍스트가 없습니다.' };
  } catch (error) {
    if (error instanceof ExtractionError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(message)) {
      throw new ExtractionError('encrypted', '암호로 보호된 DOCX입니다.');
    }
    throw new ExtractionError('corrupt', 'DOCX를 해석할 수 없습니다. 손상되었거나 지원하지 않는 형식입니다.');
  }
}

type ZipEntryData = { uncompressedSize?: number; compressedSize?: number };
type ZipEntry = {
  name: string;
  dir: boolean;
  async: (type: 'string') => Promise<string>;
  _data?: ZipEntryData;
};

async function loadOoxmlZip(bytes: Uint8Array): Promise<JSZip> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes, { checkCRC32: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/encrypt|password/i.test(message)) {
      throw new ExtractionError('encrypted', '암호로 보호된 OOXML 문서입니다.');
    }
    throw new ExtractionError('corrupt', 'OOXML 압축 파일이 손상되었습니다.');
  }
  const entries = Object.values(zip.files) as ZipEntry[];
  if (entries.length > EXTRACTION_LIMITS.maxZipEntries) {
    throw new ExtractionError('too_large', '압축 파일 항목 수가 허용값을 초과합니다.');
  }
  let total = 0;
  for (const entry of entries) {
    const size = entry._data?.uncompressedSize ?? 0;
    if (size > EXTRACTION_LIMITS.maxZipEntryBytes) {
      throw new ExtractionError('too_large', '압축 해제 크기가 허용값을 초과합니다.');
    }
    total += size;
    if (total > EXTRACTION_LIMITS.maxZipTotalBytes) {
      throw new ExtractionError('too_large', '전체 압축 해제 크기가 허용값을 초과합니다.');
    }
  }
  return zip;
}

function xmlNodeText(node: unknown, insideCell = false): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) return node.map((item) => xmlNodeText(item, insideCell)).join('');
  if (typeof node !== 'object') return '';
  let output = '';
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (key === '#text') {
      const text = xmlNodeText(value, insideCell);
      // OOXML의 태그 사이 들여쓰기/줄바꿈은 문서 텍스트가 아니다.
      if (!/^\s*$/.test(text)) output += text;
      continue;
    }
    if (key === 't') {
      output += xmlNodeText(value, insideCell);
      continue;
    }
    if (key === 'tc' || key === 'tr' || key === 'tbl' || key === 'p') {
      const items = Array.isArray(value) ? value : [value];
      const boundary = key === 'tc' ? '\t' : key === 'tr' ? '\n' : '\n\n';
      for (const item of items) {
        output += xmlNodeText(item, insideCell || key === 'tc');
        output += key === 'p' && insideCell ? ' ' : boundary;
      }
      continue;
    }
    output += xmlNodeText(value, insideCell);
  }
  return output;
}

function parseSlideXml(xml: string): string {
  try {
    const parser = new XMLParser({
      ignoreAttributes: true,
      removeNSPrefix: true,
      parseTagValue: false,
      trimValues: false,
      processEntities: true,
      maxNestedTags: 100,
    });
    return normalizeText(xmlNodeText(parser.parse(xml)));
  } catch {
    throw new ExtractionError('corrupt', '슬라이드 XML이 손상되었습니다.');
  }
}

async function extractPptx(bytes: Uint8Array, control?: ExtractionControl): Promise<ExtractionResult> {
  const zip = await loadOoxmlZip(bytes);
  const files = zip.files as Record<string, ZipEntry>;
  const slideEntries = Object.values(files)
    .filter((entry) => /^ppt\/slides\/slide\d+\.xml$/i.test(entry.name) && !entry.dir)
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  if (slideEntries.length > EXTRACTION_LIMITS.maxSlides) {
    throw new ExtractionError('too_large', `슬라이드가 ${EXTRACTION_LIMITS.maxSlides}개를 초과합니다.`);
  }

  // presentation.xml의 sldId 순서를 우선한다. 관계 파일이 없으면 slideN 숫자 순서를 사용한다.
  const ordered: ZipEntry[] = [];
  try {
    const presentation = files['ppt/presentation.xml'];
    const relationships = files['ppt/_rels/presentation.xml.rels'];
    if (presentation && relationships) {
      const presentationXml = await presentation.async('string');
      const relsXml = await relationships.async('string');
      const targets = new Map<string, string>();
      for (const match of relsXml.matchAll(/<Relationship\b[^>]*\bId="([^"]+)"[^>]*\bTarget="([^"]+)"/g)) {
        targets.set(match[1], match[2]);
      }
      for (const match of presentationXml.matchAll(/<p:sldId\b[^>]*\br:id="([^"]+)"/g)) {
        const target = targets.get(match[1]);
        if (!target) continue;
        const normalized = target.replace(/^\/?ppt\//, '').replace(/\\/g, '/');
        const entry = files[`ppt/${normalized}`] ?? files[normalized];
        if (entry && slideEntries.includes(entry)) ordered.push(entry);
      }
    }
  } catch (error) {
    if (error instanceof ExtractionError) throw error;
    // 읽기 순서 메타데이터가 손상된 경우에만 slideN 순서로 제한적으로 처리한다.
  }
  for (const entry of slideEntries) {
    if (!ordered.includes(entry)) ordered.push(entry);
  }

  const sections: ExtractionSection[] = [];
  let totalChars = 0;
  for (let index = 0; index < ordered.length; index += 1) {
    throwIfCancelled(control);
    const xml = await ordered[index].async('string');
    const text = parseSlideXml(xml);
    if (!text) continue;
    totalChars += text.length;
    if (totalChars > EXTRACTION_LIMITS.maxExtractedChars) {
      throw new ExtractionError('too_large', '추출 텍스트가 허용 크기를 초과합니다.');
    }
    sections.push({ kind: 'slide', ordinal: index + 1, label: `슬라이드 ${index + 1}`, text });
  }
  return sections.length === 0
    ? { status: 'empty', sections: [], parser: 'ooxml', parserVersion: OOXML_VERSION, errorCode: 'NO_TEXT', errorMessage: '슬라이드에서 추출할 텍스트가 없습니다.' }
    : { status: 'done', sections, parser: 'ooxml', parserVersion: OOXML_VERSION };
}

function decodeText(bytes: Uint8Array): string {
  try {
    if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(3));
    }
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le', { fatal: true }).decode(bytes.subarray(2));
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      const swapped = bytes.slice(2);
      for (let i = 0; i + 1 < swapped.length; i += 2) {
        const value = swapped[i];
        swapped[i] = swapped[i + 1];
        swapped[i + 1] = value;
      }
      return new TextDecoder('utf-16le', { fatal: true }).decode(swapped);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ExtractionError('corrupt', '텍스트 인코딩을 해석할 수 없습니다. UTF-8/UTF-16 문서만 지원합니다.');
  }
}

function extractPlainText(bytes: Uint8Array): ExtractionResult {
  const text = normalizeText(decodeText(bytes));
  return text
    ? { status: 'done', sections: [{ kind: 'section', ordinal: 1, label: '본문', text }], parser: 'text', parserVersion: 'node-24' }
    : { status: 'empty', sections: [], parser: 'text', parserVersion: 'node-24', errorCode: 'EMPTY_DOCUMENT', errorMessage: '빈 문서입니다.' };
}

function extractCsv(bytes: Uint8Array, control?: ExtractionControl): ExtractionResult {
  try {
    const records = parseCsv(decodeText(bytes), {
      bom: true,
      columns: false,
      skip_empty_lines: true,
      max_record_size: 1024 * 1024,
      relax_column_count: false,
      relax_quotes: false,
    }) as string[][];
    if (records.length > EXTRACTION_LIMITS.maxCsvRows) {
      throw new ExtractionError('too_large', `CSV 행이 ${EXTRACTION_LIMITS.maxCsvRows}개를 초과합니다.`);
    }
    const sections: ExtractionSection[] = [];
    let totalChars = 0;
    for (let index = 0; index < records.length; index += 1) {
      throwIfCancelled(control);
      const text = normalizeText(records[index].join('\t'));
      if (!text) continue;
      totalChars += text.length;
      if (totalChars > EXTRACTION_LIMITS.maxExtractedChars) {
        throw new ExtractionError('too_large', '추출 텍스트가 허용 크기를 초과합니다.');
      }
      sections.push({ kind: 'row', ordinal: index + 1, label: `행 ${index + 1}`, text });
    }
    return sections.length === 0
      ? { status: 'empty', sections: [], parser: 'csv-parse', parserVersion: CSV_VERSION, errorCode: 'EMPTY_DOCUMENT', errorMessage: 'CSV에서 추출할 행이 없습니다.' }
      : { status: 'done', sections, parser: 'csv-parse', parserVersion: CSV_VERSION };
  } catch (error) {
    if (error instanceof ExtractionError) throw error;
    throw new ExtractionError('corrupt', 'CSV 형식을 해석할 수 없습니다.');
  }
}

export type ExtractionControl = { isCancelled?: () => boolean };

function throwIfCancelled(control?: ExtractionControl): void {
  if (control?.isCancelled?.()) {
    throw new ExtractionError('cancelled', '사용자가 본문 추출을 취소했습니다.');
  }
}

export async function extractFromBytes(bytes: Uint8Array, ext: string, control?: ExtractionControl): Promise<ExtractionResult> {
  throwIfCancelled(control);
  if (bytes.length === 0) {
    return { status: 'empty', sections: [], parser: 'none', parserVersion: '-', errorCode: 'EMPTY_FILE', errorMessage: '0바이트 파일입니다.' };
  }
  if (bytes.length > EXTRACTION_LIMITS.maxFileBytes) {
    return { status: 'too_large', sections: [], parser: 'none', parserVersion: '-', errorCode: 'FILE_TOO_LARGE', errorMessage: `본문 추출은 ${Math.floor(EXTRACTION_LIMITS.maxFileBytes / 1024 / 1024)}MB 이하 파일만 지원합니다.` };
  }
  const normalizedExt = ext.toLowerCase();
  if (normalizedExt === '.txt' || normalizedExt === '.md') {
    if (bytes.length > EXTRACTION_LIMITS.maxTextBytes) {
      return { status: 'too_large', sections: [], parser: 'text', parserVersion: 'node-24', errorCode: 'TEXT_TOO_LARGE', errorMessage: '텍스트 파일이 너무 큽니다.' };
    }
    return extractPlainText(bytes);
  }
  if (normalizedExt === '.csv') {
    if (bytes.length > EXTRACTION_LIMITS.maxTextBytes) {
      return { status: 'too_large', sections: [], parser: 'csv-parse', parserVersion: CSV_VERSION, errorCode: 'TEXT_TOO_LARGE', errorMessage: 'CSV 파일이 너무 큽니다.' };
    }
    return extractCsv(bytes, control);
  }
  if (normalizedExt === '.pdf') {
    const sourceText = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');
    if (sourceText.includes('/Encrypt')) {
      return {
        status: 'encrypted',
        sections: [],
        parser: 'pdfjs-dist',
        parserVersion: PDFJS_VERSION,
        errorCode: 'PASSWORD_REQUIRED',
        errorMessage: '암호로 보호된 PDF입니다.',
      };
    }
    try {
      return await extractPdf(bytes, control);
    } catch (error) {
      if (error instanceof ExtractionError) throw error;
      return {
        status: 'corrupt',
        sections: [],
        parser: 'pdfjs-dist',
        parserVersion: PDFJS_VERSION,
        errorCode: 'PDF_PARSE_FAILED',
        errorMessage: error instanceof Error ? error.message : String(error),
      };
    }
  }
  if (normalizedExt === '.docx') return extractDocx(bytes);
  if (normalizedExt === '.pptx') return extractPptx(bytes, control);
  return {
    status: 'unsupported',
    sections: [],
    parser: 'none',
    parserVersion: '-',
    errorCode: 'UNSUPPORTED_FORMAT',
    errorMessage: `${normalizedExt || '(확장자 없음)'} 형식은 본문 추출을 지원하지 않습니다.`,
  };
}

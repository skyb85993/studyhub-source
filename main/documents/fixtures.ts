/** 테스트 전용 문서 픽스처 생성기. 실제 사용자 문서는 읽지 않는다. */
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import PDFDocument from 'pdfkit';
// @napi-rs/canvas는 네이티브 모듈이므로 OCR 픽스처 함수 내부에서만 동적 import 한다
// (이 모듈을 가져오는 다른 테스트가 불필요하게 네이티브 로드하지 않도록).
type CanvasModule = typeof import('@napi-rs/canvas');
let canvasModulePromise: Promise<CanvasModule> | null = null;
function loadCanvas(): Promise<CanvasModule> {
  if (!canvasModulePromise) canvasModulePromise = import('@napi-rs/canvas');
  return canvasModulePromise;
}
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import JSZip from 'jszip';

async function write(path: string, data: Uint8Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

function utf16Hex(text: string): string {
  return Buffer.from(text, 'utf16le').swap16().toString('hex').toUpperCase();
}

/** ToUnicode 매핑이 명확한 최소 PDF 픽스처. 폰트 파일 없이 텍스트 추출만 검증한다. */
function buildKoreanPdf(scanned: boolean): Buffer {
  const pageTexts = scanned
    ? [[]]
    : [
        ['선형대수 핵심 정리', '고윳값과 고유벡터를 설명하는 한국어 PDF입니다.', 'Av = λv 형태로 고유벡터를 정의합니다.'],
        ['연습 문제 3', '행렬의 곱과 역행렬을 계산하세요.', '행렬식과 대각화도 함께 복습합니다.'],
      ];
  const allText = pageTexts.flat().join('\n');
  const codeUnits = [...new Set(Array.from({ length: allText.length }, (_, i) => allText.charCodeAt(i)))];
  const mappings = codeUnits
    .map((code) => `<${code.toString(16).toUpperCase().padStart(4, '0')}> <${code.toString(16).toUpperCase().padStart(4, '0')}>`)
    .join('\n');
  const objects = new Map<number, string>();
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>');
  objects.set(3, '<< /Type /Font /Subtype /Type0 /BaseFont /NotoSansKR /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 5 0 R >>');
  objects.set(4, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /NotoSansKR /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 6 0 R >>');
  const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${codeUnits.length} beginbfchar\n${mappings}\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  objects.set(5, `<< /Length ${Buffer.byteLength(cmap)} >>\nstream\n${cmap}\nendstream`);
  objects.set(6, '<< /Type /FontDescriptor /FontName /NotoSansKR /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>');

  const kids: number[] = [];
  pageTexts.forEach((lines, index) => {
    const pageId = 7 + index * 2;
    const contentId = pageId + 1;
    kids.push(pageId);
    const stream = lines.length
      ? lines.map((line, lineIndex) => `BT /F1 ${lineIndex === 0 ? 22 : 12} Tf 72 ${720 - lineIndex * 48} Td <${utf16Hex(line)}> Tj ET`).join('\n')
      : '0.85 0.91 0.96 rg 72 620 240 160 re f';
    objects.set(pageId, `<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`);
    objects.set(contentId, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });
  objects.set(2, `<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${kids.length} >>`);

  let pdf = '%PDF-1.7\n';
  const offsets = [0];
  const maxId = Math.max(...objects.keys());
  for (let id = 1; id <= maxId; id += 1) {
    offsets[id] = Buffer.byteLength(pdf);
    pdf += `${id} 0 obj\n${objects.get(id)}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id += 1) {
    pdf += `${offsets[id].toString().padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

export async function makeKoreanPdf(
  path: string,
  options: { encrypted?: boolean; scanned?: boolean } = {},
): Promise<void> {
  if (options.encrypted) {
    const document = new PDFDocument({
      autoFirstPage: false,
      userPassword: 'fixture-password',
      ownerPassword: 'owner-fixture',
    });
    const chunks: Buffer[] = [];
    document.on('data', (chunk: Buffer) => chunks.push(chunk));
    const finished = new Promise<void>((resolve) => document.on('end', resolve));
    document.addPage();
    document.fontSize(12).text('Encrypted fixture');
    document.end();
    await finished;
    await write(path, Buffer.concat(chunks));
    return;
  }
  await write(path, buildKoreanPdf(options.scanned === true));
}

export async function makeDocxWithTable(path: string): Promise<void> {
  const document = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: '선형대수 보고서', heading: HeadingLevel.TITLE }),
          new Paragraph({ children: [new TextRun('고윳값과 고유벡터를 정리한 표입니다.')] }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph({ children: [new TextRun('개념')] })] }),
                  new TableCell({ children: [new Paragraph({ children: [new TextRun('설명')] })] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph({ children: [new TextRun('고윳값')] })] }),
                  new TableCell({ children: [new Paragraph({ children: [new TextRun('λ를 사용하는 스칼라 값')] })] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph({ children: [new TextRun('고유벡터')] })] }),
                  new TableCell({ children: [new Paragraph({ children: [new TextRun('Av = λv를 만족하는 벡터')] })] }),
                ],
              }),
            ],
          }),
          new Paragraph({ text: '표 다음에는 행렬식과 대각화를 복습합니다.' }),
        ],
      },
    ],
  });
  await write(path, (await Packer.toBuffer(document)) as Uint8Array);
}

export async function makePptx50Slides(path: string): Promise<void> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      ${Array.from({ length: 50 }, (_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}
    </Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
    </Relationships>`);
  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:sldIdLst>${Array.from({ length: 50 }, (_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`).join('')}</p:sldIdLst>
    </p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      ${Array.from({ length: 50 }, (_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`).join('')}
    </Relationships>`);

  const text = (value: string) => `<a:p><a:r><a:t>${value}</a:t></a:r></a:p>`;
  const cell = (value: string) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${text(value)}</a:txBody><a:tcPr/></a:tc>`;
  const row = (left: string, right: string) => `<a:tr>${cell(left)}${cell(right)}</a:tr>`;
  for (let index = 1; index <= 50; index += 1) {
    const table = index === 12
      ? `<a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="2743200"/><a:gridCol w="2743200"/></a:tblGrid>${row('개념', '정의')}${row('고윳값', 'λ 스칼라')}${row('고유벡터', 'Av = λv')}</a:tbl>`
      : '';
    zip.file(`ppt/slides/slide${index}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <p:cSld><p:spTree>
          <p:sp><p:txBody><a:bodyPr/><a:lstStyle/>${text(`슬라이드 ${index}: 선형대수`)}</p:txBody></p:sp>
          <p:sp><p:txBody><a:bodyPr/><a:lstStyle/>${text(index === 12 ? '고윳값과 고유벡터를 정의합니다.' : `행렬과 벡터 공간 학습 내용 ${index}`)}</p:txBody></p:sp>
          <p:graphicFrame><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">${table}</a:graphicData></a:graphic></p:graphicFrame>
        </p:spTree></p:cSld>
      </p:sld>`);
  }
  await write(path, await zip.generateAsync({ type: 'uint8array' }));
}

export async function makeCsv10000Rows(path: string): Promise<void> {
  const lines = ['번호,과목,설명'];
  for (let index = 1; index <= 10_000; index += 1) {
    const description = index === 12 ? '고윳값, 고유벡터' : index === 10_000 ? '행렬식과 대각화' : `학습 내용 ${index}`;
    lines.push(`${index},선형대수,"${description}"`);
  }
  await write(path, Buffer.from(lines.join('\r\n'), 'utf8'));
}

export async function makeTextFixtures(txtPath: string, mdPath: string): Promise<void> {
  await write(txtPath, Buffer.from('선형대수 노트\n고윳값과 고유벡터\nAv = λv', 'utf8'));
  await write(mdPath, Buffer.from('# 미적분 정리\n\n도함수와 적분의 관계를 설명합니다.\n', 'utf8'));
}

// ---------- OCR용 스캔/이미지 픽스처 (GOAL-4-3) ----------
// 텍스트를 @napi-rs/canvas로 렌더링해 JPEG(DCTDecode) 이미지로 만들고, 이를埋め込은 스캔 PDF를
// 수동으로 조립한다 (pdfkit 스트리밍은 잘린 PDF를 생성하므로 DCTDecode 수동 빌더를 사용).
// 렌더링에 사용하는 한글 폰트는 시스템 malgun (테스트 환경 Windows에 존재).

let canvasFontReady = false;
async function ensureCanvasFont(): Promise<void> {
  if (canvasFontReady) return;
  canvasFontReady = true;
  const { GlobalFonts } = await loadCanvas();
  for (const candidate of ['C:\\Windows\\Fonts\\malgun.ttf', 'C:\\Windows\\Fonts\\malgunbd.ttf', 'C:\\Windows\\Fonts\\gulim.ttc']) {
    try {
      if (existsSync(candidate)) {
        GlobalFonts.registerFromPath(candidate, 'Malgun');
        return;
      }
    } catch {
      // 다음 후보로 계속
    }
  }
}

async function renderTextPng(lines: string[], width = 1240, height = 1754): Promise<Buffer> {
  await ensureCanvasFont();
  const { createCanvas } = await loadCanvas();
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#000000';
  ctx.font = '44px Malgun';
  lines.forEach((line, index) => ctx.fillText(line, 80, 140 + index * 72));
  return canvas.encode('png');
}

/** 한글+영문 텍스트가 그려진 PNG 이미지 (OCR 대상 이미지 픽스처) */
export async function makeTextImagePng(path: string, lines: string[], width = 1240, height = 1754): Promise<void> {
  await write(path, await renderTextPng(lines, width, height));
}

type JpegImage = { data: Buffer; width: number; height: number };

async function renderTextJpeg(lines: string[]): Promise<JpegImage> {
  const { createCanvas, loadImage } = await loadCanvas();
  const png = await renderTextPng(lines);
  const image = await loadImage(png);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const data = await canvas.encode('jpeg', 92);
  return { data, width: image.width, height: image.height };
}

/** 객체 맵(숫자 id → 본문 문자열, `raw:<id>` → 바이너리 스트림)을 실제 PDF 바이트로 조립 */
function assemblePdf(objects: Map<number | string, string | Buffer>): Buffer {
  let pdf = Buffer.from('%PDF-1.7\n%\xFF\xFF\xFF\xFF\n');
  const offsets: number[] = [0];
  const numericIds = [...objects.keys()].filter((key): key is number => typeof key === 'number');
  const maxId = Math.max(...numericIds);
  for (let id = 1; id <= maxId; id += 1) {
    offsets[id] = pdf.length;
    const rawKey = `raw:${id}`;
    if (objects.has(rawKey)) {
      const head = Buffer.from(`${id} 0 obj\n${objects.get(id)}\n`, 'utf8');
      pdf = Buffer.concat([pdf, head, objects.get(rawKey) as Buffer, Buffer.from('\nendstream\nendobj\n')]);
    } else {
      pdf = Buffer.concat([pdf, Buffer.from(`${id} 0 obj\n${objects.get(id)}\nendobj\n`, 'utf8')]);
    }
  }
  const xref = pdf.length;
  let xrefStr = `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id += 1) xrefStr += `${offsets[id].toString().padStart(10, '0')} 00000 n \n`;
  pdf = Buffer.concat([pdf, Buffer.from(`${xrefStr}trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'utf8')]);
  return pdf;
}

/** DCTDecode JPEG 이미지만 있는 페이지들로 스캔 PDF 생성 (텍스트 레이어 없음) */
function buildImagePdf(jpegs: JpegImage[], pageW = 595, pageH = 842): Buffer {
  const objects = new Map<number | string, string | Buffer>();
  const kids: number[] = [];
  jpegs.forEach((jpeg, index) => {
    const pageId = 4 + index * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    kids.push(pageId);
    objects.set(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
    objects.set(contentId, `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
    objects.set(imageId, `<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.data.length} >>\nstream\n`);
    objects.set(`raw:${imageId}`, jpeg.data);
  });
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>');
  objects.set(2, `<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  objects.set(3, '<< /Type /Outlines /Count 0 >>');
  return assemblePdf(objects);
}

/**
 * 텍스트가 이미지로만 존재하는 스캔 PDF (OCR 없이는 본문 추출이 'scanned' 상태).
 * pages: 페이지별 텍스트 라인 배열. OCR 안정 문구(고유값과 고유벡터, 영문 eigenvector 등)를 포함한다.
 */
export async function makeScannedKoreanPdf(path: string, pages: string[][]): Promise<void> {
  const jpegs: JpegImage[] = [];
  for (const lines of pages) {
    jpegs.push(await renderTextJpeg(lines));
  }
  await write(path, buildImagePdf(jpegs));
}

/** 네이티브 텍스트 페이지(1p) + 스캔 이미지 페이지(1p)가 섞인 PDF — OCR가 네이티브 페이지를 건너뛰는지 검증 */
export async function makeMixedPdf(path: string, nativeLines: string[], scannedLines: string[]): Promise<void> {
  const jpeg = await renderTextJpeg(scannedLines);
  const allText = nativeLines.join('\n');
  const codeUnits = [...new Set(Array.from({ length: allText.length }, (_, i) => allText.charCodeAt(i)))];
  const mappings = codeUnits
    .map((code) => `<${code.toString(16).toUpperCase().padStart(4, '0')}> <${code.toString(16).toUpperCase().padStart(4, '0')}>`)
    .join('\n');
  const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${codeUnits.length} beginbfchar\n${mappings}\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  const objects = new Map<number | string, string | Buffer>();
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>');
  objects.set(2, '<< /Type /Pages /Kids [7 0 R 9 0 R] /Count 2 >>');
  objects.set(3, '<< /Type /Font /Subtype /Type0 /BaseFont /NotoSansKR /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 5 0 R >>');
  objects.set(4, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /NotoSansKR /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 6 0 R >>');
  objects.set(5, `<< /Length ${Buffer.byteLength(cmap)} >>\nstream\n${cmap}\nendstream`);
  objects.set(6, '<< /Type /FontDescriptor /FontName /NotoSansKR /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>');
  // 네이티브 텍스트 페이지
  const stream = nativeLines.map((line, i) => `BT /F1 ${i === 0 ? 22 : 12} Tf 72 ${720 - i * 48} Td <${utf16Hex(line)}> Tj ET`).join('\n');
  objects.set(7, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 8 0 R >>');
  objects.set(8, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  // 스캔 이미지 페이지
  objects.set(9, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 11 0 R >> >> /Contents 10 0 R >>');
  const content = 'q 595 0 0 842 0 0 cm /Im0 Do Q';
  objects.set(10, `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
  objects.set(11, `<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.data.length} >>\nstream\n`);
  objects.set('raw:11', jpeg.data);
  await write(path, assemblePdf(objects));
}

/** 손상된 이미지 (읽기 불가) — OCR/뷰어 오류 경로 검증용 */
export async function makeUnreadableImage(path: string): Promise<void> {
  await write(path, Buffer.from('this is not a real image payload \x89PNG\r\n', 'utf8'));
}

/** smoke용 최소 한국어 PDF/DOCX/PPTX/스캔 이미지 생성 (외부 폰트/원본 수정 없음) */
import { Buffer } from 'node:buffer';
import { existsSync } from 'node:fs';
import JSZip from 'jszip';

// @napi-rs/canvas는 네이티브 모듈이므로 스캔 픽스처 함수 내부에서만 동적 import 한다.
let canvasModulePromise = null;
async function loadCanvas() {
  if (!canvasModulePromise) canvasModulePromise = import('@napi-rs/canvas');
  return canvasModulePromise;
}

let scanFontReady = false;
async function ensureScanFont() {
  if (scanFontReady) return;
  scanFontReady = true;
  const { GlobalFonts } = await loadCanvas();
  for (const candidate of ['C:\\Windows\\Fonts\\malgun.ttf', 'C:\\Windows\\Fonts\\gulim.ttc']) {
    if (existsSync(candidate)) {
      GlobalFonts.registerFromPath(candidate, 'Malgun');
      return;
    }
  }
}

/** 텍스트 라인을 흰 바탕에 그려 PNG 반환 (OCR 대상 이미지) */
export async function buildTextPng(lines, width = 1240, height = 1754) {
  await ensureScanFont();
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

/** 텍스트 라인을 JPEG(DCTDecode)로 렌더링 — 스캔 PDF 페이지 이미지로埋め込기 위함 */
async function renderTextJpeg(lines) {
  const { createCanvas, loadImage } = await loadCanvas();
  const png = await buildTextPng(lines);
  const image = await loadImage(png);
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return { data: await canvas.encode('jpeg', 92), width: image.width, height: image.height };
}

/** 객체 맵을 실제 PDF 바이트로 조립 (raw:<id> 키는 바이너리 스트림) */
function assemblePdf(objects) {
  let pdf = Buffer.from('%PDF-1.7\n%\xFF\xFF\xFF\xFF\n');
  const offsets = [0];
  const maxId = Math.max(...objects.keys().filter((k) => typeof k === 'number'));
  for (let id = 1; id <= maxId; id += 1) {
    offsets[id] = pdf.length;
    const rawKey = `raw:${id}`;
    if (objects.has(rawKey)) {
      pdf = Buffer.concat([pdf, Buffer.from(`${id} 0 obj\n${objects.get(id)}\n`, 'utf8'), objects.get(rawKey), Buffer.from('\nendstream\nendobj\n')]);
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

/** 텍스트가 이미지로만 존재하는 스캔 PDF (텍스트 레이어 없음). pages: 페이지별 라인 배열 */
export async function buildScannedPdf(pages, pageW = 595, pageH = 842) {
  const objects = new Map();
  const kids = [];
  for (const [index, lines] of pages.entries()) {
    const jpeg = await renderTextJpeg(lines);
    const pageId = 4 + index * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    kids.push(pageId);
    objects.set(pageId, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    const content = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q`;
    objects.set(contentId, `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
    objects.set(imageId, `<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.data.length} >>\nstream\n`);
    objects.set(`raw:${imageId}`, jpeg.data);
  }
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>');
  objects.set(2, `<< /Type /Pages /Kids [${kids.map((id) => `${id} 0 R`).join(' ')}] /Count ${kids.length} >>`);
  objects.set(3, '<< /Type /Outlines /Count 0 >>');
  return assemblePdf(objects);
}

/** 네이티브 텍스트 1페이지 + 스캔 이미지 1페이지 혼합 PDF (OCR가 네이티브를 건너뛰는지 검증) */
export async function buildMixedPdf(nativeLines, scannedLines) {
  const jpeg = await renderTextJpeg(scannedLines);
  const allText = nativeLines.join('\n');
  const codeUnits = [...new Set(Array.from({ length: allText.length }, (_, i) => allText.charCodeAt(i)))];
  const mappings = codeUnits
    .map((code) => `<${code.toString(16).toUpperCase().padStart(4, '0')}> <${code.toString(16).toUpperCase().padStart(4, '0')}>`)
    .join('\n');
  const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${codeUnits.length} beginbfchar\n${mappings}\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  const objects = new Map();
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>');
  objects.set(2, '<< /Type /Pages /Kids [7 0 R 9 0 R] /Count 2 >>');
  objects.set(3, '<< /Type /Font /Subtype /Type0 /BaseFont /NotoSansKR /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 5 0 R >>');
  objects.set(4, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /NotoSansKR /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 6 0 R >>');
  objects.set(5, `<< /Length ${Buffer.byteLength(cmap)} >>\nstream\n${cmap}\nendstream`);
  objects.set(6, '<< /Type /FontDescriptor /FontName /NotoSansKR /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>');
  const stream = nativeLines.map((line, i) => `BT /F1 ${i === 0 ? 22 : 12} Tf 72 ${720 - i * 48} Td <${utf16Hex(line)}> Tj ET`).join('\n');
  objects.set(7, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 8 0 R >>');
  objects.set(8, `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  objects.set(9, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im0 11 0 R >> >> /Contents 10 0 R >>');
  const content = 'q 595 0 0 842 0 0 cm /Im0 Do Q';
  objects.set(10, `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
  objects.set(11, `<< /Type /XObject /Subtype /Image /Width ${jpeg.width} /Height ${jpeg.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.data.length} >>\nstream\n`);
  objects.set('raw:11', jpeg.data);
  return assemblePdf(objects);
}

function escapeXml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function utf16Hex(text) {
  return Buffer.from(text, 'utf16le').swap16().toString('hex').toUpperCase();
}

export function buildKoreanPdf({ scanned = false, pageCount = 2, paddingBytes = 0 } = {}) {
  const first = ['선형대수 핵심 정리', '고윳값과 고유벡터를 설명하는 한국어 PDF입니다.', 'Av = λv 형태로 고유벡터를 정의합니다.'];
  const second = ['연습 문제 3', '행렬의 곱과 역행렬을 계산하세요.', '행렬식과 대각화도 함께 복습합니다.'];
  const pageTexts = scanned
    ? [[]]
    : Array.from({ length: pageCount }, (_, index) => (index === 0 ? first : index === 1 ? second : [`추가 연습 ${index + 1}`, '고윳값과 고유벡터를 반복 학습합니다.']));
  const allText = pageTexts.flat().join('\n');
  const codeUnits = [...new Set(Array.from({ length: allText.length }, (_, i) => allText.charCodeAt(i)))];
  const mappings = codeUnits
    .map((code) => `<${code.toString(16).toUpperCase().padStart(4, '0')}> <${code.toString(16).toUpperCase().padStart(4, '0')}>`)
    .join('\n');
  const objects = new Map();
  objects.set(1, '<< /Type /Catalog /Pages 2 0 R >>');
  objects.set(3, '<< /Type /Font /Subtype /Type0 /BaseFont /NotoSansKR /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 5 0 R >>');
  objects.set(4, '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /NotoSansKR /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 6 0 R >>');
  const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${codeUnits.length} beginbfchar\n${mappings}\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
  objects.set(5, `<< /Length ${Buffer.byteLength(cmap)} >>\nstream\n${cmap}\nendstream`);
  objects.set(6, '<< /Type /FontDescriptor /FontName /NotoSansKR /Flags 4 /FontBBox [0 0 1000 1000] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>');

  const kids = [];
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
  // 뷰어의 64MB 추출 제한과 무관하게 100MB 문서를 검증할 수 있도록 주석 패딩을 넣는다.
  if (paddingBytes > 0) pdf += `%${'A'.repeat(paddingBytes)}\n`;
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${maxId + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= maxId; id += 1) {
    pdf += `${offsets[id].toString().padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${maxId + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

/** mammoth가 읽을 수 있는 최소 DOCX. */
export async function buildDocx(text) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
    </Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>`);
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${escapeXml(text)}</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

/** fast-xml-parser 기반 추출기가 읽을 수 있는 최소 PPTX. */
export async function buildPptx(slideTexts) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
      ${slideTexts.map((_, index) => `<Override PartName="/ppt/slides/slide${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`).join('')}
    </Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
    </Relationships>`);
  zip.file('ppt/presentation.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
      <p:sldIdLst>${slideTexts.map((_, index) => `<p:sldId id="${256 + index}" r:id="rId${index + 1}"/>`).join('')}</p:sldIdLst>
    </p:presentation>`);
  zip.file('ppt/_rels/presentation.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      ${slideTexts.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${index + 1}.xml"/>`).join('')}
    </Relationships>`);
  slideTexts.forEach((text, index) => {
    zip.file(`ppt/slides/slide${index + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
      <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <p:cSld><p:spTree><p:sp><p:txBody><a:bodyPr/><a:lstStyle/>
          <a:p><a:r><a:t>${escapeXml(text)}</a:t></a:r></a:p>
        </p:txBody></p:sp></p:spTree></p:cSld>
      </p:sld>`);
  });
  return zip.generateAsync({ type: 'nodebuffer' });
}

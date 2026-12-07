/**
 * 선택적 로컬 OCR (GOAL-4-3).
 *
 * 정책:
 * - 기본 OFF. 명시적 사용자 액션(document:ocr-run) 또는 설정에서 명시적으로 켠場合만 실행.
 * - 인덱싱 파일 전체 자동 OCR 금지. 자동 대기열은 "설정 ON + PDF + 추출 state='scanned'"만.
 * - 이미지(.png/.jpg/…)는 자동 OCR 대상이 아니며 파일 단위 명시 실행만 허용한다.
 * - 엔진: tesseract.js v6 (WASM, 아키텍처 무관) + @napi-rs/canvas (win32-arm64 prebuilt).
 *   언어 데이터는 vendor/tessdata에 벤더링하고 langPath 로컬 지정, cacheMethod 'none'으로 네트워크 차단.
 * - 원본 파일은 절대 수정하지 않는다. OCR 결과는 document_sections에 source='ocr'로 저장되며
 *   UNIQUE(file_id, ordinal) + 기존 ordinal 건너뛰기로 native 텍스트를 절대 덮어쓰지 않는다.
 */

export const OCR_LIMITS = {
  /** OCR 대상 파일 최대 크기 (추출 64MB와 동일 상한) */
  maxFileBytes: 64 * 1024 * 1024,
  /** OCR 대상 PDF 최대 페이지 수 (추출 2000보다 작게: 페이지당 렌더+인식 비용 때문) */
  maxPdfPages: 200,
  /** 이미지 파일 최대 크기 */
  maxImageBytes: 32 * 1024 * 1024,
  /** 이미지 최대 픽셀 수 (초과 시 거부 — 메모리 폭주 방지) */
  maxImagePixels: 16_000_000,
  /** PDF 페이지 렌더 최대 픽셀 수 (페이지당). 이 값을 넘지 않도록 렌더 스케일을 제한한다 */
  maxRenderPixelsPerPage: 12_000_000,
  /** 페이지당 OCR 타임아웃 */
  perPageTimeoutMs: 30_000,
  /** 파일당 전체 OCR 타임아웃 (Main 매니저가 워커를 kill하는 상한) */
  perFileTimeoutMs: 10 * 60_000,
  /** 동시 OCR 파일 수 (항상 1) */
  concurrency: 1,
  /** OCR로 뽑아내 저장하는 페이지당 최대 문자 수 */
  maxCharsPerPage: 200_000,
} as const;

export const OCR_LANGS = ['kor', 'eng'] as const;
export const OCR_LANGS_LABEL = 'kor+eng';

/** OCR을 허용하는 확장자: PDF(스캔 페이지) + 이미지 */
export const OCR_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.tiff', '.tif'] as const;

export function isOcrImageExt(ext: string): boolean {
  return (OCR_IMAGE_EXTS as readonly string[]).includes(ext);
}

export function isOcrCapableExt(ext: string): boolean {
  return ext === '.pdf' || isOcrImageExt(ext);
}

export type OcrJob = {
  fileId: number;
  rootId: string;
  rootPath: string;
  path: string;
  ext: string;
  size: number;
  mtimeMs: number;
};

export type OcrPageResult = {
  ordinal: number;
  kind: 'page';
  label: string;
  text: string;
  confidence: number;
};

/**
 * PDF 페이지의 렌더 스케일을 계산한다. 기본 2배에서 시작해 maxRenderPixelsPerPage를 넘지 않게 줄인다.
 * @param widthPt 페이지 폭 (pt, 72dpi 기준)
 * @param heightPt 페이지 높이 (pt)
 */
export function renderScaleForPage(widthPt: number, heightPt: number): number {
  const base = 2;
  const basePixels = widthPt * heightPt * base * base;
  if (basePixels <= OCR_LIMITS.maxRenderPixelsPerPage) return base;
  const scale = Math.sqrt(OCR_LIMITS.maxRenderPixelsPerPage / (widthPt * heightPt));
  // 최소 1배 아래로는 내리지 않는다 (너무 작으면 인식률이 급락)
  return Math.max(1, scale);
}

/** OCR 텍스트 정규화 — 추출기와 동일한 규칙으로 정리한다 (workder/manager 공용). */
export function normalizeOcrText(input: string): string {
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

/** OCR 페이지 라벨 (원본 page ID 유지) */
export function ocrPageLabel(ordinal: number): string {
  return `p.${ordinal} (OCR)`;
}

/**
 * OCR 대상 페이지 계획. 이미지면 [1], PDF면 1..numPages 중 이미 섹션이 있는 ordinal은 제외한다.
 * (native 텍스트가 있는 페이지는 절대 OCR하지 않는다)
 */
export function planOcrPages(ext: string, numPages: number, existingOrdinals: ReadonlySet<number>): number[] {
  if (isOcrImageExt(ext)) return [1];
  const plan: number[] = [];
  for (let page = 1; page <= numPages; page += 1) {
    if (!existingOrdinals.has(page)) plan.push(page);
  }
  return plan;
}

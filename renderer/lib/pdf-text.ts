import { findHighlightRanges } from '@/lib/search-highlight';

export const PDF_MATCH_LIMIT = 200;
export const PDF_TEXT_CACHE_LIMIT = 12;
export const PDF_PAGE_TEXT_LIMIT = 65_536;

/** text item 경계를 공백으로 연결해 문구 검색이 가능하게 하고, 페이지 문자 수를 제한한다. */
export function pdfTextFromItems(items: { str?: unknown; hasEOL?: unknown }[]): string {
  let text = '';
  for (const item of items) {
    if (typeof item.str !== 'string' || item.str.length === 0) continue;
    const separator = text.length === 0 ? '' : item.hasEOL === true ? '\n' : ' ';
    const remaining = PDF_PAGE_TEXT_LIMIT - text.length - separator.length;
    if (remaining <= 0) break;
    text += separator + item.str.slice(0, remaining);
    if (text.length >= PDF_PAGE_TEXT_LIMIT) break;
  }
  return text;
}

export function normalizePdfText(value: string): string {
  return value.toLocaleLowerCase('ko-KR').replace(/\s+/gu, ' ').trim();
}

/** 검색 결과는 페이지 번호 배열로 제한한다. 한 페이지의 여러 일치도 각각 탐색할 수 있다. */
export function appendPdfMatches(target: number[], pageNumber: number, text: string, query: string): boolean {
  const normalizedText = normalizePdfText(text);
  const normalizedQuery = normalizePdfText(query);
  if (!normalizedQuery) return true;
  let from = 0;
  while (target.length < PDF_MATCH_LIMIT) {
    const index = normalizedText.indexOf(normalizedQuery, from);
    if (index < 0) break;
    target.push(pageNumber);
    from = index + normalizedQuery.length;
  }
  return target.length < PDF_MATCH_LIMIT;
}

/** PDF.js 텍스트 div만 대상으로 안전하게 표시한다. document text는 HTML로 해석하지 않는다. */
export function highlightPdfTextDivs(divs: HTMLElement[], originalTexts: string[], query: string): void {
  const rangesByIndex = originalTexts.map((text) => (query ? findHighlightRanges(text, query) : []));
  divs.forEach((div, index) => {
    const original = originalTexts[index] ?? '';
    const ranges = rangesByIndex[index] ?? [];
    div.textContent = original;
    if (ranges.length === 0) return;
    const fragment = window.document.createDocumentFragment();
    let cursor = 0;
    for (const range of ranges) {
      if (range.start > cursor) fragment.appendChild(window.document.createTextNode(original.slice(cursor, range.start)));
      const mark = window.document.createElement('mark');
      mark.textContent = original.slice(range.start, range.end);
      fragment.appendChild(mark);
      cursor = range.end;
    }
    if (cursor < original.length) fragment.appendChild(window.document.createTextNode(original.slice(cursor)));
    div.replaceChildren(fragment);
  });
}

/** 문자 기반 LRU. PDFPageProxy/canvas는 저장하지 않아 대형 문서에서도 메모리 상한이 작다. */
export class PdfTextCache {
  private readonly values = new Map<number, string>();

  constructor(private readonly limit = PDF_TEXT_CACHE_LIMIT) {}

  get(pageNumber: number): string | undefined {
    const value = this.values.get(pageNumber);
    if (value === undefined) return undefined;
    this.values.delete(pageNumber);
    this.values.set(pageNumber, value);
    return value;
  }

  set(pageNumber: number, value: string): void {
    this.values.delete(pageNumber);
    this.values.set(pageNumber, value.slice(0, PDF_PAGE_TEXT_LIMIT));
    while (this.values.size > this.limit) {
      const oldest = this.values.keys().next().value;
      if (typeof oldest === 'number') this.values.delete(oldest);
    }
  }

  clear(): void {
    this.values.clear();
  }

  get size(): number {
    return this.values.size;
  }
}

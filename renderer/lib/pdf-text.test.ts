// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { appendPdfMatches, highlightPdfTextDivs, PDF_MATCH_LIMIT, PdfTextCache } from './pdf-text';

describe('PDF 텍스트 검색/캐시', () => {
  it('같은 페이지의 여러 일치와 공백·대소문자 정규화를 처리한다', () => {
    const matches: number[] = [];
    expect(appendPdfMatches(matches, 3, '고윳값과  고유벡터\nEIGEN값 고윳값', '  고윳값 ')).toBe(true);
    expect(matches).toEqual([3, 3]);
    expect(appendPdfMatches(matches, 4, 'A  B', 'a b')).toBe(true);
    expect(matches).toEqual([3, 3, 4]);
  });

  it('일치 항목 상한에서 순회 중단 신호를 반환한다', () => {
    const matches: number[] = [];
    const shouldContinue = appendPdfMatches(matches, 1, 'x'.repeat(PDF_MATCH_LIMIT + 5), 'x');
    expect(shouldContinue).toBe(false);
    expect(matches).toHaveLength(PDF_MATCH_LIMIT);
  });

  it('문자 캐시는 LRU와 페이지 길이 상한을 지킨다', () => {
    const cache = new PdfTextCache(2);
    cache.set(1, 'a');
    cache.set(2, 'b');
    expect(cache.get(1)).toBe('a');
    cache.set(3, 'c');
    expect(cache.get(2)).toBeUndefined();
    expect(cache.size).toBe(2);
    cache.set(4, 'x'.repeat(70_000));
    expect(cache.get(4)).toHaveLength(65_536);
    cache.clear();
    expect(cache.size).toBe(0);
  });

  it('하이라이트는 텍스트 노드와 mark만 사용하고 원문으로 복원한다', () => {
    const first = document.createElement('span');
    const second = document.createElement('span');
    highlightPdfTextDivs([first, second], ['고윳값과 고유벡터', '다른 고윳값'], '고윳값');
    expect(first.querySelector('mark')?.textContent).toBe('고윳값');
    expect(second.textContent).toBe('다른 고윳값');
    expect(first.querySelector('script')).toBeNull();
    highlightPdfTextDivs([first, second], ['고윳값과 고유벡터', '다른 고윳값'], '');
    expect(first.textContent).toBe('고윳값과 고유벡터');
    expect(first.querySelector('mark')).toBeNull();
  });
});

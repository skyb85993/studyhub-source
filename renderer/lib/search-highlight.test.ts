import { describe, it, expect } from 'vitest';
import { findHighlightRanges } from './search-highlight';

const NFC = '선형대수 요약.pdf';
// '선형대수'의 NFD 표현
const NFD_LINEAR = '\u1109\u1165\u11AB\u1112\u1167\u11BC\u1103\u1162\u1109\u116E';
const NFD_TEXT = `${NFD_LINEAR} 연습.pdf`;

describe('findHighlightRanges — 원문 오프셋', () => {
  it('NFC 원문에서 NFC 질의를 찾는다', () => {
    const ranges = findHighlightRanges(NFC, '선형대수');
    expect(ranges).toEqual([{ start: 0, end: 4 }]);
  });

  it('NFD(자모 분해) 원문에서도 NFC 질의를 찾고 원문 오프셋을 반환한다', () => {
    const ranges = findHighlightRanges(NFD_TEXT, '선형대수');
    expect(ranges).toEqual([{ start: 0, end: NFD_LINEAR.length }]);
    expect(NFD_TEXT.slice(0, NFD_LINEAR.length)).toBe(NFD_LINEAR);
  });

  it('NFD 질의도 NFC 원문에서 매칭된다', () => {
    const ranges = findHighlightRanges(NFC, NFD_LINEAR);
    expect(ranges).toEqual([{ start: 0, end: 4 }]);
  });

  it('대소문자를 무시하고 영문을 찾는다', () => {
    const ranges = findHighlightRanges('Linear Algebra.PDF', 'algebra');
    expect(ranges).toEqual([{ start: 7, end: 14 }]);
    const upper = findHighlightRanges('Linear Algebra.PDF', 'ALGEBRA');
    expect(upper).toEqual([{ start: 7, end: 14 }]);
  });

  it('질의의 공백을 무시한다', () => {
    const ranges = findHighlightRanges('선형대수요약.pdf', '선형 대수');
    expect(ranges).toEqual([{ start: 0, end: 4 }]);
  });

  it('원문의 공백은 건너뛰고 강조 범위를 반환한다', () => {
    const ranges = findHighlightRanges('선 형 대 수.pdf', '선형대수');
    // 원문 인덱스 0..7 사이의 매칭 (공백 포함 원문 기준)
    expect(ranges[0].start).toBe(0);
    expect(ranges[0].end).toBeGreaterThanOrEqual(6);
  });

  it('초성 질의는 강조 범위를 만들지 않는다 (모호함)', () => {
    expect(findHighlightRanges('선형대수.pdf', 'ㅅㅎㄷㅅ')).toEqual([]);
  });

  it('질의가 없거나 빈 문자열이면 강조 없음', () => {
    expect(findHighlightRanges('선형대수.pdf', '')).toEqual([]);
    expect(findHighlightRanges('선형대수.pdf', '   ')).toEqual([]);
  });

  it('부분 문자열 여러 곳을 모두 찾는다', () => {
    const ranges = findHighlightRanges('보고서-보고서-보고서.pdf', '보고서');
    expect(ranges).toEqual([
      { start: 0, end: 3 },
      { start: 4, end: 7 },
      { start: 8, end: 11 },
    ]);
  });

  it('16개를 초과하면 잘라낸다', () => {
    const text = Array.from({ length: 40 }, () => '가가').join('-');
    const ranges = findHighlightRanges(text, '가가');
    expect(ranges.length).toBeLessThanOrEqual(16);
  });
});

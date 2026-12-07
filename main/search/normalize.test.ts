import { describe, it, expect } from 'vitest';
import {
  toSearchKey,
  toChosungKey,
  normalizeQuery,
  containsChosungJamo,
  toChosungQueryKey,
  buildMatchPhrase,
  codePointLength,
  dirPathOf,
} from './normalize';

// '한글'의 NFD(조합형) 표현: 한 = ㅎㅏㄴ, 글 = ㄱㅡㄹ
const NFD_HANGUL = '\u1112\u1161\u11AB\u1100\u1173\u11AF';
const NFC_HANGUL = '한글';

describe('normalize — 검색 키', () => {
  it('NFC/NFD 한글을 같은 키로 접는다', () => {
    expect(toSearchKey(NFD_HANGUL)).toBe(toSearchKey(NFC_HANGUL));
  });

  it('대소문자와 공백을 무시한다', () => {
    expect(toSearchKey('Linear Algebra.PDF')).toBe('linearalgebra.pdf');
    expect(toSearchKey('선형 대수  요약.pdf')).toBe('선형대수요약.pdf');
    expect(toSearchKey('a\u00A0b\tc\n d')).toBe('abcd'); // NBSP/탭/개행도 제거
  });

  it('표시 철자는 손대지 않는다 (키만 정규화)', () => {
    expect('선형 대수 요약.PDF'.normalize('NFC')).toBe('선형 대수 요약.PDF');
  });

  it('초성 키는 음절을 초성 호환 자모로 접는다', () => {
    expect(toChosungKey('선형대수')).toBe('ㅅㅎㄷㅅ');
    expect(toChosungKey('보고서.pdf')).toBe('ㅂㄱㅅ.pdf');
    expect(toChosungKey('ABC가')).toBe('abcㄱ');
  });

  it('질의의 자모가 섞여 있으면 모든 음절도 초성으로 접는다', () => {
    expect(toChosungQueryKey('ㅅ형대수')).toBe('ㅅㅎㄷㅅ');
    expect(toChosungQueryKey('ㅅㅎㄷㅅ')).toBe('ㅅㅎㄷㅅ');
  });

  it('초성 자모 판별', () => {
    expect(containsChosungJamo('ㅅㅎ')).toBe(true);
    expect(containsChosungJamo('ㅅ형대수')).toBe(true);
    expect(containsChosungJamo('선형대수')).toBe(false);
    expect(containsChosungJamo('abc123')).toBe(false);
  });

  it('normalizeQuery: trim + NFC + 소문자 + 공백 제거', () => {
    expect(normalizeQuery('  선형  대수 ')).toBe('선형대수');
    expect(normalizeQuery(NFD_HANGUL)).toBe(NFC_HANGUL);
  });

  it('codePointLength는 코드포인트 단위로 센다', () => {
    expect(codePointLength('abc')).toBe(3);
    expect(codePointLength('가나다')).toBe(3);
    expect(codePointLength('😀😀')).toBe(2);
  });

  it('buildMatchPhrase: 따옴표를 이중화한다', () => {
    expect(buildMatchPhrase('선형대수')).toBe('"선형대수"');
    expect(buildMatchPhrase('say "hi"')).toBe('"say ""hi"""');
    expect(buildMatchPhrase('a OR b')).toBe('"a OR b"'); // 구문으로 안전하게 포함
    expect(buildMatchPhrase('%_')).toBe('"%_"');
    expect(buildMatchPhrase('"; DROP TABLE indexed_files;--')).toBe(
      '"""; DROP TABLE indexed_files;--"',
    );
  });

  it('dirPathOf: 마지막 구분자 기준 디렉터리', () => {
    expect(dirPathOf('C:\\docs\\sub\\file.pdf')).toBe('C:\\docs\\sub');
    expect(dirPathOf('/home/user/file.pdf')).toBe('/home/user');
    expect(dirPathOf('file.pdf')).toBe('');
  });
});

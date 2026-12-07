/**
 * 검색용 유니코드 정규화 (SPEC-SEARCH-008).
 *
 * - 모든 비교는 NFC 정규형 + 소문자 + 공백 제거 키(search key)로 수행한다.
 * - 파일 표시 철자는 디스크 원문을 그대로 유지한다. 키는 매칭/정렬 전용이다.
 * - 한국어 초성(호환 자모 0x3131~0x314E) 매칭을 지원한다:
 *   질의에 초성 자모가 하나라도 포함되면, 질의의 모든 음절을 초성으로 접어
 *   chosung_key 컬럼에서 부분 문자열 검색한다. ('ㅅ형대수' → 'ㅅㅎㄷㅅ')
 * - FTS5 질의는 항상 따옴표로 감싼 구문(phrase)으로 만들어 주입/오인 구문을 막는다.
 */

const HANGUL_SYLLABLE_START = 0xac00;
const HANGUL_SYLLABLE_END = 0xd7a3;
/** 각 중성/종성을 가진 음절 수 588 (19 × 21 × 28) */
const SYLLABLE_STRIDE = 588;

/** 초성 인덱스(0~18) → 호환 자모 코드포인트 */
const CHO_JAMO = [
  0x3131, 0x3132, 0x3134, 0x3137, 0x3138, 0x3139, 0x3141, 0x3142, 0x3143, 0x3145, 0x3146,
  0x3147, 0x3148, 0x3149, 0x314a, 0x314b, 0x314c, 0x314d, 0x314e,
] as const;

const CHO_JAMO_START = CHO_JAMO[0];
const CHO_JAMO_END = CHO_JAMO[CHO_JAMO.length - 1];

export function containsChosungJamo(text: string): boolean {
  for (const char of text) {
    const cp = char.codePointAt(0);
    if (cp !== undefined && cp >= CHO_JAMO_START && cp <= CHO_JAMO_END) return true;
  }
  return false;
}

/** NFC + 소문자 + 모든 공백 제거. 파일명/경로 검색의 기준 키. */
export function toSearchKey(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/\s+/g, '');
}

/** 경로 검색 키. 구분자는 유지하고 인접 공백만 제거한다. */
export function toPathSearchKey(path: string): string {
  return path.normalize('NFC').toLowerCase().replace(/\s+/g, '');
}

/** 초성 키 — 이름의 각 한글 음절을 초성 호환 자모로 접는다 */
export function toChosungKey(text: string): string {
  const folded = toSearchKey(text);
  let out = '';
  for (const char of folded) {
    const cp = char.codePointAt(0);
    if (cp !== undefined && cp >= HANGUL_SYLLABLE_START && cp <= HANGUL_SYLLABLE_END) {
      const choIndex = Math.floor((cp - HANGUL_SYLLABLE_START) / SYLLABLE_STRIDE);
      out += String.fromCodePoint(CHO_JAMO[choIndex]);
    } else {
      out += char;
    }
  }
  return out;
}

/**
 * 초성 검색용 질의 키. 질의에 초성 자모가 포함된 경우에만 호출한다.
 * 모든 한글 음절을 초성으로 접고, 자모/기타 문자는 그대로 둔다.
 */
export function toChosungQueryKey(query: string): string {
  return toChosungKey(query);
}

export function normalizeQuery(raw: string): string {
  return raw.normalize('NFC').toLowerCase().replace(/\s+/g, '');
}

export function codePointLength(text: string): number {
  return [...text].length;
}

/** FTS5 구문(phrase) 질의. 내부 따옴표는 이중화한다. */
export function buildMatchPhrase(normalizedQuery: string): string {
  return `"${normalizedQuery.replace(/"/g, '""')}"`;
}

/** 마지막 경로 구분자를 기준으로 디렉터리 부분을 반환한다 (없으면 빈 문자열) */
export function dirPathOf(fullPath: string): string {
  const index = Math.max(fullPath.lastIndexOf('\\'), fullPath.lastIndexOf('/'));
  if (index < 0) return '';
  return fullPath.slice(0, index);
}

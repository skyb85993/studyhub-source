/**
 * 검색어 하이라이트 범위 계산 (순수 함수).
 * - 공백/대소문자를 무시하고 NFC 기준으로 찾되, 원문(UTF-16 오프셋)을 그대로 잘라낼 범위를 반환한다.
 * - 한글 조합형(jamo)은 음절로 조합한 스트림에서 매칭하므로 NFD/NFC 파일명 모두 강조된다.
 * - 질의에 초성 자모가 포함되면 원문 대응이 모호하므로 빈 배열을 반환한다 (강조 없음, 결과는 정상 표시).
 */

const L_BASE = 0x1100;
const L_END = 0x115f;
const V_BASE = 0x1161;
const V_END = 0x11a7;
const T_BASE = 0x11a8;
const T_END = 0x11c2;
const S_BASE = 0xac00;

export type HighlightRange = { start: number; end: number };

type OutChar = { ch: string; origStart: number; origEnd: number };

/** 텍스트를 "검색 스트림"으로 접는다: 한글 자모 조합 + 공백 제거 + 소문자. 각 문자는 원문 범위를 기억한다. */
function buildStream(text: string): OutChar[] {
  const out: OutChar[] = [];
  const pushPiece = (piece: string, origStart: number, origEnd: number): void => {
    for (let p = 0; p < piece.length; p += 1) {
      out.push({ ch: piece.charAt(p), origStart, origEnd });
    }
  };

  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i) as number;
    const start = i;
    const unitLength = cp > 0xffff ? 2 : 1;

    // 한글 자모 시퀀스 → 음절 조합
    if (cp >= L_BASE && cp <= L_END) {
      const l = cp - L_BASE;
      const vcp = text.codePointAt(i + 1);
      if (vcp !== undefined && vcp >= V_BASE && vcp <= V_END) {
        const v = vcp - V_BASE;
        const tcp = text.codePointAt(i + 2);
        const hasT = tcp !== undefined && tcp >= T_BASE && tcp <= T_END;
        const t = hasT ? (tcp as number) - T_BASE + 1 : 0;
        const syllable = String.fromCodePoint(S_BASE + (l * 21 + v) * 28 + t);
        const end = hasT ? i + 3 : i + 2;
        pushPiece(syllable, start, end);
        i = end;
        continue;
      }
      pushPiece(String.fromCodePoint(cp).toLowerCase(), start, i + unitLength);
      i += unitLength;
      continue;
    }

    const ch = String.fromCodePoint(cp);
    const end = i + unitLength;
    if (/\s/.test(ch)) {
      i = end;
      continue;
    }
    pushPiece(ch.toLowerCase(), start, end);
    i = end;
  }
  return out;
}

export function findHighlightRanges(text: string, query: string): HighlightRange[] {
  const folded = query.normalize('NFC');
  // 초성 자모가 질의에 포함되면 원문 하이라이트를 지원하지 않는다
  for (const char of folded) {
    const cp = char.codePointAt(0) as number;
    if (cp >= 0x3131 && cp <= 0x314e) return [];
  }
  const queryStream = buildStream(folded)
    .map((entry) => entry.ch)
    .join('');
  if (!queryStream) return [];

  const out = buildStream(text);
  const stream = out.map((entry) => entry.ch).join('');
  const ranges: HighlightRange[] = [];
  let index = stream.indexOf(queryStream);
  while (index >= 0 && ranges.length < 16) {
    const first = out[index];
    const last = out[index + queryStream.length - 1];
    ranges.push({ start: first.origStart, end: last.origEnd });
    index = stream.indexOf(queryStream, index + queryStream.length);
  }
  return ranges;
}

/**
 * 디자인 토큰 대비비 검증.
 * WCAG AA: 본문 텍스트 ≥ 4.5, 큰 텍스트/UI 구성요소 ≥ 3.0.
 */
import { describe, it, expect } from 'vitest';

function hexToRgb(hex: string): [number, number, number] {
  const m = hex.replace('#', '');
  const n =
    m.length === 3
      ? m
          .split('')
          .map((c) => c + c)
          .join('')
      : m;
  const int = Number.parseInt(n, 16);
  return [(int >> 16) & 255, (int >> 8) & 255, int & 255];
}

function luminance([r, g, b]: [number, number, number]): number {
  const srgb = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2];
}

export function contrastRatio(a: string, b: string): number {
  const l1 = luminance(hexToRgb(a));
  const l2 = luminance(hexToRgb(b));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

// styles.css의 토큰 값과 동기화 (변경 시 이 파일도 함께 갱신)
const DARK = {
  bg: '#10151c',
  surface: '#171e27',
  surface2: '#1e2630',
  overlay: '#222b36',
  border: '#28323e',
  borderStrong: '#39454f',
  text: '#eaeaea',
  textMuted: '#a5adba',
  textFaint: '#76808d',
  accent: '#63a3ff',
  accentSolid: '#2563eb',
  danger: '#dc2626',
  dangerText: '#f87171',
  ok: '#3ecf8e',
  warn: '#fbbf24',
  focus: '#8ab4ff',
};
const LIGHT = {
  bg: '#f6f7f9',
  surface: '#ffffff',
  surface2: '#eceef2',
  overlay: '#ffffff',
  border: '#dde2e9',
  borderStrong: '#c3cbd5',
  text: '#1a212b',
  textMuted: '#49535f',
  textFaint: '#76808d',
  accent: '#1d4ed8',
  accentSolid: '#2563eb',
  danger: '#dc2626',
  dangerText: '#b91c1c',
  ok: '#0e7a4d',
  warn: '#b45309',
  focus: '#2563eb',
};

describe('다크 테마 대비비 (WCAG AA)', () => {
  it('본문 텍스트/배경 조합은 4.5 이상', () => {
    for (const bg of [DARK.bg, DARK.surface, DARK.surface2, DARK.overlay]) {
      expect(contrastRatio(DARK.text, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(DARK.textMuted, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('강조색 위 흰 글자(채워진 버튼)는 4.5 이상', () => {
    expect(contrastRatio('#ffffff', DARK.accentSolid)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', DARK.danger)).toBeGreaterThanOrEqual(4.5);
  });
  it('다크 배경 위 텍스트 강조색은 4.5 이상', () => {
    for (const bg of [DARK.bg, DARK.surface]) {
      expect(contrastRatio(DARK.accent, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('포커스 링은 배경과 3.0 이상 구분된다', () => {
    expect(contrastRatio(DARK.focus, DARK.bg)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(DARK.focus, DARK.surface)).toBeGreaterThanOrEqual(3.0);
  });
});

describe('라이트 테마 대비비 (WCAG AA)', () => {
  it('본문 텍스트/배경 조합은 4.5 이상', () => {
    for (const bg of [LIGHT.bg, LIGHT.surface, LIGHT.surface2, LIGHT.overlay]) {
      expect(contrastRatio(LIGHT.text, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(LIGHT.textMuted, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('강조색 위 흰 글자(채워진 버튼)는 4.5 이상', () => {
    expect(contrastRatio('#ffffff', LIGHT.accentSolid)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#ffffff', LIGHT.danger)).toBeGreaterThanOrEqual(4.5);
  });
  it('라이트 배경 위 텍스트 강조색은 4.5 이상', () => {
    for (const bg of [LIGHT.bg, LIGHT.surface]) {
      expect(contrastRatio(LIGHT.accent, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('포커스 링은 배경과 3.0 이상 구분된다', () => {
    expect(contrastRatio(LIGHT.focus, LIGHT.bg)).toBeGreaterThanOrEqual(3.0);
    expect(contrastRatio(LIGHT.focus, LIGHT.surface)).toBeGreaterThanOrEqual(3.0);
  });
});

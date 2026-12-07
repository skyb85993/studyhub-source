import { describe, it, expect } from 'vitest';
import { clampWindowBounds } from './window-bounds';

const PRIMARY = { x: 0, y: 0, width: 1920, height: 1040 };
const SECONDARY = { x: 1920, y: 0, width: 2560, height: 1440 };

describe('clampWindowBounds', () => {
  it('디스플레이 안에 있으면 위치를 유지한다', () => {
    expect(
      clampWindowBounds({ x: 100, y: 100, width: 1280, height: 800 }, [PRIMARY], 960, 600),
    ).toEqual({ x: 100, y: 100, width: 1280, height: 800 });
  });

  it('최소 크기로 보정한다', () => {
    const clamped = clampWindowBounds({ x: 0, y: 0, width: 100, height: 100 }, [PRIMARY], 960, 600);
    expect(clamped.width).toBe(960);
    expect(clamped.height).toBe(600);
  });

  it('화면 밖 저장값은 주 디스플레이 중앙으로 되돌린다', () => {
    const clamped = clampWindowBounds(
      { x: 99999, y: 99999, width: 1280, height: 800 },
      [PRIMARY],
      960,
      600,
    );
    expect(clamped.x).toBe(Math.round((1920 - 1280) / 2));
    expect(clamped.y).toBe(Math.round((1040 - 800) / 2));
  });

  it('부분적으로만 보이면 해당 디스플레이 안으로 끌어들인다', () => {
    const clamped = clampWindowBounds(
      { x: 1900, y: -50, width: 1280, height: 800 },
      [PRIMARY, SECONDARY],
      960,
      600,
    );
    // 두 번째 디스플레이(x=1920~4480)에 걸쳐 보이므로 그 안으로 들어와야 한다
    expect(clamped.x).toBeGreaterThanOrEqual(1920);
    expect(clamped.y).toBeGreaterThanOrEqual(0);
  });

  it('보조 디스플레이가 사라진 경우(분리 후 재실행) 주 디스플레이로 되돌린다', () => {
    const clamped = clampWindowBounds(
      { x: 2000, y: 100, width: 1280, height: 800 },
      [PRIMARY], // 보조 모니터만 있던 위치가 사라짐
      960,
      600,
    );
    expect(clamped.x).toBeGreaterThanOrEqual(0);
    expect(clamped.x + clamped.width).toBeLessThanOrEqual(1920);
  });

  it('DPI/해상도 변경으로 작업 영역이 줄어도 960x600 창이 화면 안에 남는다', () => {
    // 150% DPI에서 1536x1024 물리 → 1024x683 DIP로 줄어든 상황을 모사
    const scaled = { x: 0, y: 0, width: 1024, height: 683 };
    const clamped = clampWindowBounds({ x: 300, y: 300, width: 1280, height: 800 }, [scaled], 960, 600);
    expect(clamped.width).toBeLessThanOrEqual(1024);
    expect(clamped.height).toBeLessThanOrEqual(683);
    expect(clamped.x).toBeGreaterThanOrEqual(0);
    expect(clamped.y).toBeGreaterThanOrEqual(0);
    expect(clamped.x + clamped.width).toBeLessThanOrEqual(1024);
    expect(clamped.y + clamped.height).toBeLessThanOrEqual(683);
    expect(clamped.width).toBeGreaterThanOrEqual(960);
    expect(clamped.height).toBeGreaterThanOrEqual(600);
  });

  it('작업 표시줄이 위쪽으로 이동해도 타이틀바가 가려지지 않는다', () => {
    const topTaskbar = { x: 0, y: 48, width: 1920, height: 992 };
    const clamped = clampWindowBounds({ x: 100, y: -100, width: 1280, height: 800 }, [topTaskbar], 960, 600);
    expect(clamped.y).toBeGreaterThanOrEqual(48);
    expect(clamped.y + clamped.height).toBeLessThanOrEqual(48 + 992);
  });
});

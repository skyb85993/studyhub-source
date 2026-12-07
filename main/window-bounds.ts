/**
 * 저장된 창 위치/크기를 현재 디스플레이 구성에 맞게 보정한다 (순수 함수, Electron 의존 없음).
 * - 어떤 디스플레이와도 충분히 겹치지 않으면 주 디스플레이 중앙으로 되돌린다.
 * - 부분적으로만 보이는 경우 해당 디스플레이 안으로 끌어들인다.
 */
export type Rect = { x: number; y: number; width: number; height: number };

export function clampWindowBounds(
  saved: { x: number; y: number; width: number; height: number },
  displays: Rect[],
  minWidth: number,
  minHeight: number,
): Rect {
  if (displays.length === 0) {
    return { x: 100, y: 100, width: Math.max(saved.width, minWidth), height: Math.max(saved.height, minHeight) };
  }
  const primary = displays[0];
  const maxWidth = Math.max(...displays.map((d) => d.width));
  const maxHeight = Math.max(...displays.map((d) => d.height));
  const width = Math.round(Math.min(Math.max(saved.width, minWidth), maxWidth));
  const height = Math.round(Math.min(Math.max(saved.height, minHeight), maxHeight));

  const intersectionArea = (a: Rect, b: Rect): number => {
    const x = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
    const y = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    return x * y;
  };

  const candidate: Rect = { x: Math.round(saved.x), y: Math.round(saved.y), width, height };
  const visible = displays
    .map((d) => ({ display: d, area: intersectionArea(candidate, d) }))
    .filter(({ area }) => area >= Math.min(width, 160) * Math.min(height, 80) * 0.25)
    .sort((a, b) => b.area - a.area)[0]?.display;

  if (!visible) {
    return {
      x: Math.round(primary.x + (primary.width - width) / 2),
      y: Math.round(primary.y + (primary.height - height) / 2),
      width,
      height,
    };
  }

  let { x, y } = candidate;
  // 타이틀바(상단)가 항상 보이도록 y는 디스플레이 상단 아래로 보정
  if (y < visible.y) y = visible.y;
  if (y + height > visible.y + visible.height) y = visible.y + visible.height - height;
  if (x < visible.x) x = visible.x;
  if (x + width > visible.x + visible.width) x = visible.x + visible.width - width;
  return { x, y, width, height };
}

/**
 * 캘린더/대시보드 공용 날짜·반복 유틸 (GOAL-5-4).
 * 로컬 시간대 기준으로 계산하며, 반복 규칙과 시간대 처리를 한 곳에서 재사용한다.
 */

export function addDays(date: Date, days: number): Date {
  const d = new Date(date.getTime());
  d.setDate(d.getDate() + days);
  return d;
}

export function addMonths(date: Date, months: number): Date {
  const d = new Date(date.getTime());
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d;
}

export function startOfDay(date: Date): Date {
  const d = new Date(date.getTime());
  d.setHours(0, 0, 0, 0);
  return d;
}

export function endOfDay(date: Date): Date {
  const d = new Date(date.getTime());
  d.setHours(23, 59, 59, 999);
  return d;
}

export const MAX_RECURRENCE_INSTANCES = 500;

export type Recurring = { dueAt: string | null; recurrence: 'none' | 'daily' | 'weekly' | 'monthly' };

/**
 * 반복 항목의 인스턴스를 [rangeStart, rangeEnd] 안으로 확장한다.
 * 원본 dueAt을 포함하고, 과거에서 범위 시작까지 점프해 무한 루프를 방지한다.
 */
export function expandRecurring<T extends Recurring>(
  item: T,
  rangeStart: Date,
  rangeEnd: Date,
  maxInstances = MAX_RECURRENCE_INSTANCES,
): Array<T & { dueAt: string }> {
  if (!item.dueAt || item.recurrence === 'none') return item.dueAt ? [{ ...item, dueAt: item.dueAt } as T & { dueAt: string }] : [];
  const base = new Date(item.dueAt);
  if (Number.isNaN(base.getTime())) return [];
  const step = (cursor: Date): Date =>
    item.recurrence === 'daily' ? addDays(cursor, 1)
      : item.recurrence === 'weekly' ? addDays(cursor, 7)
        : addMonths(cursor, 1);

  let cursor = new Date(base);
  let guard = 0;
  while (cursor < rangeStart && guard < 5000) {
    guard += 1;
    const next = step(cursor);
    if (next.getTime() <= cursor.getTime()) return [];
    if (next > rangeEnd) return [];
    cursor = next;
  }
  const out: Array<T & { dueAt: string }> = [];
  guard = 0;
  while (cursor <= rangeEnd && guard < maxInstances) {
    guard += 1;
    if (cursor >= rangeStart) out.push({ ...item, dueAt: cursor.toISOString() } as T & { dueAt: string });
    const next = step(cursor);
    if (next.getTime() <= cursor.getTime()) break;
    cursor = next;
  }
  return out;
}

/** D-day: 오늘이면 0, 미래면 양수, 과거면 음수. 날짜 문자열이 없으면 null. */
export function dDayOf(value: string | null, today: Date = new Date()): number | null {
  if (!value) return null;
  const target = new Date(value);
  if (Number.isNaN(target.getTime())) return null;
  const a = startOfDay(today).getTime();
  const b = startOfDay(target).getTime();
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

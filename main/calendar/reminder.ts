/**
 * 로컬 리마인더 계산 (GOAL-5-2).
 * 과제 마감/시험 일시/로컬 이벤트 시작에 대해 remind_minutes 리드 타임을 적용해
 * 발화 시점이 된 리마인더를 계산한다. 완료/삭제된 항목은 제외하고, 이미 발화한 키는
 * firedKeys로 걸러 중복 알림을 방지한다. 실제 OS 알림 발화는 Main에서 수행한다.
 */
import type Database from 'better-sqlite3';

export type ReminderSourceKind = 'task' | 'exam' | 'event';

export type CalendarReminder = {
  /** 중복 방지 키: 출처+id+발화시각 */
  key: string;
  sourceKind: ReminderSourceKind;
  sourceId: string;
  title: string;
  /** 알림 발화 시각 (ISO) */
  fireAt: string;
  /** 원래 마감/시험/시작 시각 (ISO) */
  targetAt: string;
  /** 클릭 시 이동할 라우트 */
  route: 'tasks' | 'exams' | 'calendar';
};

type Row = { id: string; title: string; target_at: string; remind_minutes: number };
type MistakeRow = { id: string; title: string; review_at: string };

function minutesBefore(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() - minutes * 60_000).toISOString();
}

/**
 * now 시점에 발화 대상인 리마인더를 반환한다.
 * 발화 조건: fireAt <= now. 이미 firedKeys에 있는 키는 제외한다.
 * 과거(기한 초과) 리마인더도 now 기준 발화 대상에 포함하되, 앱 재시작 후에는
 * Main이 firedKeys를 초기화하지 않고 과거 항목을 건너뛰는 정책으로 중복을 막는다.
 */
export function computeDueReminders(
  db: Database.Database,
  now: Date,
  firedKeys: ReadonlySet<string>,
): CalendarReminder[] {
  const nowMs = now.getTime();
  const out: CalendarReminder[] = [];

  const push = (kind: ReminderSourceKind, row: Row, route: CalendarReminder['route']) => {
    if (!row.target_at || row.remind_minutes <= 0) return;
    const fireAt = minutesBefore(row.target_at, row.remind_minutes);
    if (new Date(fireAt).getTime() > nowMs) return;
    const key = `${kind}:${row.id}:${fireAt}`;
    if (firedKeys.has(key)) return;
    out.push({ key, sourceKind: kind, sourceId: row.id, title: row.title, fireAt, targetAt: row.target_at, route });
  };

  // 과제: 완료/삭제 제외, 마감 있는 것만
  const tasks = db.prepare(
    `SELECT id, title, due_at AS target_at, remind_minutes FROM tasks
     WHERE deleted_at IS NULL AND completed_at IS NULL AND due_at IS NOT NULL AND remind_minutes > 0`,
  ).all() as Row[];
  for (const r of tasks) push('task', r, 'tasks');

  // 시험: 삭제 제외
  const exams = db.prepare(
    `SELECT id, title, held_at AS target_at, remind_minutes FROM exams
     WHERE deleted_at IS NULL AND held_at IS NOT NULL AND remind_minutes > 0`,
  ).all() as Row[];
  for (const r of exams) push('exam', r, 'exams');

  // 로컬 이벤트: 삭제 제외, 시작 시각 기준
  const events = db.prepare(
    `SELECT id, title, starts_at AS target_at, remind_minutes FROM calendar_events
     WHERE deleted_at IS NULL AND source = 'local' AND remind_minutes > 0`,
  ).all() as Row[];
  for (const r of events) push('event', r, 'calendar');

  // 오답노트 복습 예정 (review_*_at) — remind_minutes 0으로 해당 시각에 1회 알림
  const mistakeRows = db.prepare(
    `SELECT id, problem_md AS title, review_at FROM (
       SELECT id, problem_md, review_1d_at AS review_at FROM mistakes WHERE deleted_at IS NULL AND completed = 0 AND review_1d_at IS NOT NULL
       UNION ALL
       SELECT id, problem_md, review_3d_at AS review_at FROM mistakes WHERE deleted_at IS NULL AND completed = 0 AND review_3d_at IS NOT NULL
       UNION ALL
       SELECT id, problem_md, review_7d_at AS review_at FROM mistakes WHERE deleted_at IS NULL AND completed = 0 AND review_7d_at IS NOT NULL
       UNION ALL
       SELECT id, problem_md, review_30d_at AS review_at FROM mistakes WHERE deleted_at IS NULL AND completed = 0 AND review_30d_at IS NOT NULL
     )`,
  ).all() as MistakeRow[];
  for (const r of mistakeRows) {
    if (!r.review_at) continue;
    const fireAt = r.review_at;
    if (new Date(fireAt).getTime() > nowMs) continue;
    const key = `mistake:${r.id}:${fireAt}`;
    if (firedKeys.has(key)) continue;
    out.push({ key, sourceKind: 'task', sourceId: r.id, title: `오답 복습: ${r.title.slice(0, 40)}`, fireAt, targetAt: fireAt, route: 'tasks' });
  }

  out.sort((a, b) => a.fireAt.localeCompare(b.fireAt));
  return out;
}
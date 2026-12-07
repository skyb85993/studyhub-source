/**
 * 학습 계획 계산 (GOAL-7-5) — 순수 함수. DB/AI/네트워크 접근 없음.
 * 마감·우선순위·가용 시간으로 현실적인 일간/주간 계획을 만들고 충돌을 설명한다.
 */
import type { PlanAdjustment, PlanItem, PlanningDecision, ScheduleConflict, StudyPlan } from '../../shared/learning';

export type PlannerSource = {
  id: string;
  kind: PlanItem['sourceKind'];
  title: string;
  dueAt: string | null;
  priority: PlanItem['priority'];
  minutes?: number;
};

export type PlannerOptions = {
  now?: Date;
  days?: number;
  minutesPerDay?: number;
  adjustments?: Record<string, PlanAdjustment>;
};

const DAY = 24 * 60 * 60 * 1000;
const dayKey = (date: Date): string => date.toISOString().slice(0, 10);
const parseDay = (value: string | null): string | null => {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : dayKey(parsed);
};
const priorityRank = { high: 0, normal: 1, low: 2 } as const;

function estimateMinutes(source: PlannerSource): number {
  if (source.minutes && Number.isFinite(source.minutes)) return Math.max(10, Math.min(480, Math.round(source.minutes)));
  if (source.kind === 'exam') return 90;
  if (source.kind === 'mistake') return 20;
  if (source.kind === 'lecture') return 45;
  if (source.kind === 'course') return 30;
  if (source.kind === 'note') return 20;
  if (source.kind === 'calendar') return 30;
  return source.priority === 'high' ? 60 : 30;
}

/**
 * 시험은 마감 전 여러 날로 분산한다(D-7/D-3/D-1). 나머지는 마감일 또는 그 이전에 배치한다.
 */
export function buildStudyPlan(sources: PlannerSource[], options: PlannerOptions = {}): StudyPlan {
  const now = options.now ?? new Date();
  const dayCount = Math.max(1, Math.min(14, options.days ?? 7));
  const capacity = Math.max(30, Math.min(480, options.minutesPerDay ?? 120));
  const from = dayKey(now);
  const dayList = Array.from({ length: dayCount }, (_, i) => dayKey(new Date(now.getTime() + i * DAY)));
  const byDay = new Map<string, PlanItem[]>(dayList.map((d) => [d, []]));
  const decisions: PlanningDecision[] = [];
  const conflicts: ScheduleConflict[] = [];
  const todayMs = new Date(`${from}T00:00:00Z`).getTime();
  const adjustments = options.adjustments ?? {};

  const tasks: PlannerSource[] = [];
  const spill: PlannerSource[] = [];
  const adjusted = sources.map((source) => {
    const change = adjustments[source.id];
    if (!change) return source;
    return {
      ...source,
      priority: change.priority ?? source.priority,
      minutes: change.minutes ?? source.minutes,
      dueAt: change.minutes || change.priority ? (source.dueAt ?? `${from}T23:59:00Z`) : source.dueAt,
    };
  });
  for (const [sourceIndex, original] of adjusted.entries()) {
    let source = original;
    if (adjustments[source.id]?.skip) {
      decisions.push({ day: from, message: `'${source.title}'은 사용자 조정으로 계획에서 제외했습니다.` });
      continue;
    }
    // 과목/강의/노트처럼 마감이 없는 학습 자료는 오늘부터 순차적으로 복습 배정한다.
    if (!source.dueAt && ['course', 'lecture', 'note'].includes(source.kind)) {
      source = { ...source, dueAt: `${dayList[Math.min(dayList.length - 1, sourceIndex)]}T23:59:00Z` };
    }
    const due = parseDay(source.dueAt);
    if (!due) { spill.push(source); continue; }
    const dueMs = new Date(`${due}T00:00:00Z`).getTime();
    if (dueMs < todayMs) {
      conflicts.push({ day: due, kind: 'past-deadline', message: `'${source.title}'의 마감(${due})이 지났습니다. 지금 복구 계획을 세웁니다.`, sourceIds: [source.id] });
      tasks.push({ ...source, dueAt: `${from}T23:59:00Z` });
      continue;
    }
    if (source.kind === 'exam') {
      const offsets = [7, 3, 1];
      for (const offset of offsets) {
        const targetMs = dueMs - offset * DAY;
        const target = dayKey(new Date(targetMs));
        if (dayList.includes(target)) tasks.push({ ...source, id: `${source.id}#d-${offset}`, title: `${source.title} 대비 (D-${offset})`, dueAt: `${target}T23:59:00Z`, minutes: Math.round(estimateMinutes(source) / offsets.length) });
      }
      tasks.push({ ...source, id: `${source.id}#d-day`, title: `${source.title} (시험 당일 확인)`, dueAt: `${due}T23:59:00Z`, minutes: 30 });
    } else {
      tasks.push(source);
    }
  }

  // 마감일 기준, 우선순위순으로 배치
  tasks.sort((a, b) => {
    const da = parseDay(a.dueAt) ?? '9999';
    const db = parseDay(b.dueAt) ?? '9999';
    return da.localeCompare(db) || priorityRank[a.priority] - priorityRank[b.priority];
  });

  const counts = new Map<string, number>();
  for (const source of tasks) {
    const due = parseDay(source.dueAt) ?? from;
    counts.set(due, (counts.get(due) ?? 0) + 1);
  }
  for (const [day, count] of counts) {
    if (count > 2 && dayList.includes(day)) {
      conflicts.push({ day, kind: 'deadline-collision', message: `${day}에 마감이 ${count}건 집중되어 있습니다. 우선순위순으로 분산했습니다.`, sourceIds: tasks.filter((t) => parseDay(t.dueAt) === day).map((t) => t.id) });
    }
  }

  for (const source of tasks) {
    const due = parseDay(source.dueAt) ?? from;
    const latestIndex = Math.max(0, dayList.indexOf(due));
    const minutes = estimateMinutes(source);
    let placed: string | null = null;
    for (let i = 0; i <= latestIndex; i += 1) {
      const day = dayList[i];
      const total = (byDay.get(day) ?? []).reduce((sum, item) => sum + item.minutes, 0);
      if (total + minutes <= capacity) { placed = day; break; }
    }
    if (!placed) placed = dayList[latestIndex];
    const item: PlanItem = {
      id: source.id, sourceKind: source.kind, sourceId: source.id.split('#')[0],
      title: source.title, day: placed, minutes, priority: source.priority,
      reason: `${due} 마감 · ${source.priority === 'high' ? '높은 우선순위' : source.priority === 'low' ? '낮은 우선순위' : '보통 우선순위'} · ${minutes}분 배정`,
    };
    byDay.get(placed)!.push(item);
    const placedTotal = (byDay.get(placed) ?? []).reduce((sum, i) => sum + i.minutes, 0);
    if (placedTotal > capacity) {
      conflicts.push({ day: placed, kind: 'overloaded', message: `'${source.title}'을 ${placed}에 배정했습니다. 해당일 가용 시간(${capacity}분)을 초과합니다.`, sourceIds: [source.id] });
    } else if (placed === dayList[latestIndex]) {
      decisions.push({ day: placed, message: `'${source.title}'을 마감일(${due})에 배정했습니다 — 여유 시간이 없습니다.` });
    } else {
      decisions.push({ day: placed, message: `'${source.title}'을 ${placed}에 배정 — 마감(${due})까지 ${dayList.indexOf(due) - dayList.indexOf(placed)}일 여유가 있습니다.` });
    }
  }

  for (const source of spill) {
    decisions.push({ day: from, message: `'${source.title}'은 마감 정보가 없어 이번 주 계획에서 제외했습니다.` });
  }

  const days = dayList.map((day) => {
    const items = (byDay.get(day) ?? []).sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority]);
    return { day, items, totalMinutes: items.reduce((sum, item) => sum + item.minutes, 0) };
  });

  return {
    days, conflicts, decisions,
    range: { from, to: dayList[dayList.length - 1] },
    unverified: false,
  };
}

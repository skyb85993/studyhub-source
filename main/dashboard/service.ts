/**
 * 대시보드 읽기 전용 집계 서비스 (GOAL-5-4).
 * 기존 학습/캘린더/노트/문서 서비스의 테이블을 공유하되, 위젯별로 필요한 컬럼만
 * 제한된 개수만큼 조회한다. 파일 내용을 읽지 않으므로 OneDrive 하이드레이션을 유발하지 않는다.
 */
import type Database from 'better-sqlite3';
import type {
  DashboardCourseProgress, DashboardEvent, DashboardExam, DashboardNote,
  DashboardSnapshot, DashboardTask,
} from '../../shared/dashboard';
import { addDays, dDayOf, endOfDay, expandRecurring, startOfDay } from '../../shared/calendar';

type AnyRow = Record<string, unknown>;
const TASK_LIMIT = 2000;
const EVENT_LIMIT = 200;
const COURSE_LIMIT = 200;
const RECENT_LIMIT = 5;

function str(row: AnyRow, key: string): string { return String(row[key] ?? ''); }
function nstr(row: AnyRow, key: string): string | null { return row[key] === null || row[key] === undefined ? null : String(row[key]); }

function mapTask(row: AnyRow): DashboardTask {
  return {
    id: str(row, 'id'), title: str(row, 'title'),
    courseId: nstr(row, 'course_id'), courseName: nstr(row, 'course_name'),
    priority: str(row, 'priority') as DashboardTask['priority'],
    status: str(row, 'status') as DashboardTask['status'],
    dueAt: nstr(row, 'due_at'), recurrence: str(row, 'recurrence') as DashboardTask['recurrence'],
  };
}

/**
 * 스냅샷 생성. `reference`는 테스트용 시간 주입이며 생략하면 현재 시각(로컬 시간대).
 */
export function getDashboardSnapshot(db: Database.Database, reference: Date = new Date()): DashboardSnapshot {
  const dayStart = startOfDay(reference);
  const dayEnd = endOfDay(reference);
  const weekEnd = endOfDay(addDays(dayStart, 7));

  // 1) 미완료 기한 task — 과목 이름을 JOIN으로 한 번에 가져온다.
  const taskRows = db.prepare(`SELECT t.id, t.title, t.course_id, c.name AS course_name, t.priority, t.status, t.due_at, t.recurrence
    FROM tasks t LEFT JOIN courses c ON c.id = t.course_id
    WHERE t.deleted_at IS NULL AND t.status != 'done' AND t.due_at IS NOT NULL
    ORDER BY t.due_at ASC LIMIT ?`).all(TASK_LIMIT) as AnyRow[];
  const tasks = taskRows.map(mapTask);
  const today: DashboardTask[] = [];
  const upcoming: DashboardTask[] = [];
  const overdue: DashboardTask[] = [];
  for (const task of tasks) {
    if (task.recurrence === 'none') {
      const due = task.dueAt ? new Date(task.dueAt).getTime() : NaN;
      if (Number.isFinite(due) && due < dayStart.getTime()) { overdue.push(task); continue; }
    }
    for (const instance of expandRecurring(task, dayStart, weekEnd)) {
      const at = new Date(instance.dueAt).getTime();
      if (at >= dayStart.getTime() && at <= dayEnd.getTime()) {
        today.push({ ...task, dueAt: instance.dueAt });
      } else if (at > dayEnd.getTime() && at <= weekEnd.getTime()) {
        upcoming.push({ ...task, dueAt: instance.dueAt });
      }
    }
  }
  const byTime = (a: DashboardTask, b: DashboardTask) =>
    (a.dueAt ?? '').localeCompare(b.dueAt ?? '') || a.title.localeCompare(b.title);
  today.sort(byTime);
  upcoming.sort(byTime);
  overdue.sort(byTime);

  // 2) 시험 — D-day와 준비 항목 진행률을 같은 질의에서 계산.
  const examRows = db.prepare(`SELECT e.id, e.title, e.course_id, c.name AS course_name, e.held_at, e.place,
      (SELECT COUNT(*) FROM exam_prep_items p WHERE p.exam_id = e.id) AS prep_total,
      (SELECT COUNT(*) FROM exam_prep_items p WHERE p.exam_id = e.id AND p.done = 1) AS prep_done
    FROM exams e JOIN courses c ON c.id = e.course_id
    WHERE e.deleted_at IS NULL AND e.held_at >= ?
    ORDER BY e.held_at ASC LIMIT 10`).all(dayStart.toISOString()) as AnyRow[];
  const exams: DashboardExam[] = examRows.map((row) => ({
    id: str(row, 'id'), title: str(row, 'title'),
    courseId: str(row, 'course_id'), courseName: str(row, 'course_name'),
    heldAt: nstr(row, 'held_at'), place: nstr(row, 'place'),
    dDay: dDayOf(nstr(row, 'held_at'), reference),
    prepDone: Number(row.prep_done ?? 0), prepTotal: Number(row.prep_total ?? 0),
  }));
  const pastCount = Number((db.prepare(`SELECT COUNT(*) AS n FROM exams WHERE deleted_at IS NULL AND held_at < ?`).get(dayStart.toISOString()) as AnyRow).n ?? 0);

  // 3) 기간 내 로컬 이벤트/과제/시험 통합 — 서로 다른 소스의 같은 레코드는 키로 구분해 중복 제거.
  const events: DashboardEvent[] = [];
  const eventRows = db.prepare(`SELECT id, title, starts_at, ends_at, all_day
    FROM calendar_events WHERE deleted_at IS NULL AND starts_at >= ? AND starts_at <= ?
    ORDER BY starts_at ASC LIMIT ?`).all(dayStart.toISOString(), weekEnd.toISOString(), EVENT_LIMIT) as AnyRow[];
  for (const row of eventRows) {
    events.push({
      key: `event-${str(row, 'id')}`, kind: 'event', id: str(row, 'id'), title: str(row, 'title'),
      startAt: str(row, 'starts_at'), endAt: nstr(row, 'ends_at') ?? str(row, 'starts_at'),
      allDay: Number(row.all_day ?? 0) === 1, courseName: null,
    });
  }
  const seen = new Set(events.map((e) => e.key));
  for (const task of [...today, ...upcoming]) {
    const key = `task-${task.id}-${task.dueAt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    events.push({
      key, kind: 'task', id: task.id, title: task.title,
      startAt: task.dueAt!, endAt: task.dueAt!, allDay: false, courseName: task.courseName,
    });
  }
  for (const exam of exams) {
    if (!exam.heldAt) continue;
    const at = new Date(exam.heldAt).getTime();
    if (at < dayStart.getTime() || at > weekEnd.getTime()) continue;
    const key = `exam-${exam.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    events.push({
      key, kind: 'exam', id: exam.id, title: exam.title,
      startAt: exam.heldAt, endAt: exam.heldAt, allDay: false, courseName: exam.courseName,
    });
  }
  events.sort((a, b) => a.startAt.localeCompare(b.startAt) || a.key.localeCompare(b.key));

  // 4) 과목별 진도 — 실제 자식 행 개수만 집계한다 (보관/삭제 과목 제외).
  const progressRows = db.prepare(`SELECT c.id AS course_id, c.name, c.color,
      (SELECT COUNT(*) FROM lectures l WHERE l.course_id = c.id AND l.deleted_at IS NULL) AS lectures_total,
      (SELECT COUNT(DISTINCT l.id) FROM lectures l JOIN materials m ON m.lecture_id = l.id
         WHERE l.course_id = c.id AND l.deleted_at IS NULL AND m.deleted_at IS NULL) AS lectures_with_materials,
      (SELECT COUNT(*) FROM tasks t WHERE t.course_id = c.id AND t.deleted_at IS NULL) AS tasks_total,
      (SELECT COUNT(*) FROM tasks t WHERE t.course_id = c.id AND t.deleted_at IS NULL AND t.status = 'done') AS tasks_done,
      (SELECT COUNT(*) FROM exams e WHERE e.course_id = c.id AND e.deleted_at IS NULL) AS exams_total,
      (SELECT COUNT(*) FROM exam_prep_items p JOIN exams e ON e.id = p.exam_id
         WHERE e.course_id = c.id AND e.deleted_at IS NULL) AS prep_total,
      (SELECT COUNT(*) FROM exam_prep_items p JOIN exams e ON e.id = p.exam_id
         WHERE e.course_id = c.id AND e.deleted_at IS NULL AND p.done = 1) AS prep_done,
      (SELECT COUNT(*) FROM mistakes m WHERE m.course_id = c.id AND m.deleted_at IS NULL) AS mistakes_total,
      (SELECT COUNT(*) FROM mistakes m WHERE m.course_id = c.id AND m.deleted_at IS NULL AND m.completed = 1) AS mistakes_done
    FROM courses c WHERE c.deleted_at IS NULL AND c.archived = 0
    ORDER BY c.name LIMIT ?`).all(COURSE_LIMIT) as AnyRow[];
  const progress: DashboardCourseProgress[] = progressRows.map((row) => ({
    courseId: str(row, 'course_id'), name: str(row, 'name'), color: nstr(row, 'color'),
    lecturesTotal: Number(row.lectures_total ?? 0), lecturesWithMaterials: Number(row.lectures_with_materials ?? 0),
    tasksTotal: Number(row.tasks_total ?? 0), tasksDone: Number(row.tasks_done ?? 0),
    examsTotal: Number(row.exams_total ?? 0), examPrepTotal: Number(row.prep_total ?? 0),
    examPrepDone: Number(row.prep_done ?? 0), mistakesTotal: Number(row.mistakes_total ?? 0),
    mistakesDone: Number(row.mistakes_done ?? 0),
  }));

  // 5) 최근 활동 — 최근 노트와 문서 뷰어 기록만 읽는다 (원본 파일/클라우드 접근 없음).
  const noteRows = db.prepare(`SELECT id, title, updated_at FROM notes
    WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?`).all(RECENT_LIMIT) as AnyRow[];
  const notes: DashboardNote[] = noteRows.map((row) => ({
    id: str(row, 'id'), title: str(row, 'title') || '제목 없음', updatedAt: str(row, 'updated_at'),
  }));
  const documentRows = db.prepare(`SELECT f.id AS file_id, f.name, f.ext, r.ordinal, r.opened_at AS opened_at
    FROM recent_documents r JOIN indexed_files f ON f.id = r.file_id
    ORDER BY r.opened_at DESC, f.id DESC LIMIT ?`).all(RECENT_LIMIT) as AnyRow[];
  const documents = documentRows.map((row) => ({
    fileId: Number(row.file_id), name: str(row, 'name'), ext: str(row, 'ext'),
    ordinal: Number(row.ordinal ?? 1), openedAt: str(row, 'opened_at'),
  }));

  return {
    generatedAt: reference.toISOString(),
    tasks: { today, upcoming, overdue },
    exams: { upcoming: exams, pastCount },
    events,
    progress,
    recent: { notes, documents },
    counts: {
      todayTasks: today.length,
      overdueTasks: overdue.length,
      upcomingExams: exams.length,
      eventsThisWeek: events.length,
    },
  };
}

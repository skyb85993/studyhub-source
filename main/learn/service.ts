/**
 * 학습 관리 데이터 서비스 (GOAL-5-1).
 * 기존 v1 테이블(terms/courses/lectures/materials/tasks/subtasks/exams/exam_scopes)과
 * v7 확장(tasks.status, exam_prep_items)만 사용한다. 임의 스키마 재생성은 하지 않는다.
 * - 모든 입력은 검증하고, 다단계 변경은 트랜잭션으로 처리한다.
 * - 삭제는 소프트 삭제이며 복구와 30일 보존 정리를 지원한다.
 * - 파일 연결은 인덱스 id → 승인된 루트 containment 재확인으로만 허용한다.
 */
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { UserFacingError } from '../db/errors';
import { isInsideRoot, toPathKey } from '../indexer/paths';
import { resolveIndexedFile } from '../search/file-actions';

export const SOFT_DELETE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type Term = {
  id: string;
  name: string;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type Course = {
  id: string;
  termId: string;
  name: string;
  instructor: string | null;
  color: string | null;
  icon: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type Lecture = {
  id: string;
  courseId: string;
  week: number | null;
  title: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type Material = {
  id: string;
  courseId: string;
  lectureId: string | null;
  title: string;
  fileId: number | null;
  filePath: string | null;
  mimeType: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type TaskStatus = 'todo' | 'doing' | 'done';
export type Task = {
  id: string;
  courseId: string | null;
  title: string;
  priority: 'low' | 'normal' | 'high';
  status: TaskStatus;
  dueAt: string | null;
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly';
  remindMinutes: number;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type Subtask = {
  id: string;
  taskId: string;
  title: string;
  done: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
};
export type Exam = {
  id: string;
  courseId: string;
  title: string;
  heldAt: string;
  place: string | null;
  weightPct: number | null;
  remindMinutes: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type ExamScope = {
  id: string;
  examId: string;
  lectureId: string | null;
  label: string;
  content: string;
  createdAt: string;
};
export type ExamPrepItem = {
  id: string;
  examId: string;
  title: string;
  done: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
};

export type CalendarEventSource = 'local' | 'microsoft-todo' | 'google-calendar';

export type CalendarEvent = {
  id: string;
  source: CalendarEventSource;
  sourceId: string | null;
  title: string;
  startsAt: string;
  endsAt: string | null;
  allDay: boolean;
  refKind: 'exam' | 'task' | null;
  refId: string | null;
  description: string | null;
  location: string | null;
  color: string | null;
  remindMinutes: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

type TaskView = 'all' | 'today' | 'upcoming' | 'overdue';
type TaskSort = 'due' | 'priority' | 'title' | 'created';

// ---------- 입력 검증 ----------
function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string') throw new UserFacingError(`${field}은(는) 문자열이어야 합니다.`);
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > max) {
    throw new UserFacingError(`${field}은(는) 1~${max}자여야 합니다.`);
  }
  return trimmed;
}

function optionalText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  return text(value, field, max);
}

function id(value: unknown): string {
  return text(value, 'ID', 128);
}

function iso(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  const raw = text(value, field, 40);
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) throw new UserFacingError(`${field} 형식이 올바르지 않습니다.`);
  return new Date(parsed).toISOString();
}

function requiredIso(value: unknown, field: string): string {
  const parsed = iso(value, field);
  if (!parsed) throw new UserFacingError(`${field}은(는) 필수입니다.`);
  return parsed;
}

function integer(value: unknown, field: string, min: number, max: number): number | null {
  if (value === undefined || value === null || value === '') return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new UserFacingError(`${field}은(는) ${min}~${max} 범위의 정수여야 합니다.`);
  }
  return num;
}

function priority(value: unknown): 'low' | 'normal' | 'high' {
  if (value === 'low' || value === 'normal' || value === 'high') return value;
  if (value === undefined || value === null) return 'normal';
  throw new UserFacingError('우선순위가 올바르지 않습니다.');
}

function recurrence(value: unknown): 'none' | 'daily' | 'weekly' | 'monthly' {
  if (value === 'none' || value === 'daily' || value === 'weekly' || value === 'monthly') return value;
  if (value === undefined || value === null) return 'none';
  throw new UserFacingError('반복 설정이 올바르지 않습니다.');
}

function status(value: unknown): TaskStatus {
  if (value === 'todo' || value === 'doing' || value === 'done') return value;
  if (value === undefined || value === null) return 'todo';
  throw new UserFacingError('할 일 상태가 올바르지 않습니다.');
}

function bounded(value: unknown, fallback: number, max: number): number {
  if (value === undefined || value === null) return fallback;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0) throw new UserFacingError('페이지 값이 올바르지 않습니다.');
  return Math.min(num, max);
}

// ---------- 행 매핑 ----------
function now(): string {
  return new Date().toISOString();
}
const uuid = (): string => randomUUID();

type AnyRow = Record<string, unknown>;
const s = (r: AnyRow, k: string): string => String(r[k]);
const ns = (r: AnyRow, k: string): string | null => (r[k] === null || r[k] === undefined ? null : String(r[k]));
const ni = (r: AnyRow, k: string): number | null => (r[k] === null || r[k] === undefined ? null : Number(r[k]));

function mapTerm(r: AnyRow): Term {
  return { id: s(r, 'id'), name: s(r, 'name'), startsAt: ns(r, 'starts_at'), endsAt: ns(r, 'ends_at'), createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at'), deletedAt: ns(r, 'deleted_at') };
}
function mapCourse(r: AnyRow): Course {
  return { id: s(r, 'id'), termId: s(r, 'term_id'), name: s(r, 'name'), instructor: ns(r, 'instructor'), color: ns(r, 'color'), icon: ns(r, 'icon'), archived: Number(r.archived) === 1, createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at'), deletedAt: ns(r, 'deleted_at') };
}
function mapLecture(r: AnyRow): Lecture {
  return { id: s(r, 'id'), courseId: s(r, 'course_id'), week: ni(r, 'week'), title: s(r, 'title'), createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at'), deletedAt: ns(r, 'deleted_at') };
}
function mapMaterial(r: AnyRow): Material {
  return { id: s(r, 'id'), courseId: s(r, 'course_id'), lectureId: ns(r, 'lecture_id'), title: s(r, 'title'), fileId: ni(r, 'file_id'), filePath: ns(r, 'file_path'), mimeType: ns(r, 'mime_type'), createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at'), deletedAt: ns(r, 'deleted_at') };
}
function mapTask(r: AnyRow): Task {
  return { id: s(r, 'id'), courseId: ns(r, 'course_id'), title: s(r, 'title'), priority: s(r, 'priority') as Task['priority'], status: s(r, 'status') as TaskStatus, dueAt: ns(r, 'due_at'), recurrence: s(r, 'recurrence') as Task['recurrence'], remindMinutes: Number(r.remind_minutes ?? 0), completedAt: ns(r, 'completed_at'), createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at'), deletedAt: ns(r, 'deleted_at') };
}
function mapSubtask(r: AnyRow): Subtask {
  return { id: s(r, 'id'), taskId: s(r, 'task_id'), title: s(r, 'title'), done: Number(r.done) === 1, position: Number(r.position), createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at') };
}
function mapExam(r: AnyRow): Exam {
  return { id: s(r, 'id'), courseId: s(r, 'course_id'), title: s(r, 'title'), heldAt: s(r, 'held_at'), place: ns(r, 'place'), weightPct: ni(r, 'weight_pct'), remindMinutes: Number(r.remind_minutes ?? 0), createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at'), deletedAt: ns(r, 'deleted_at') };
}
function mapScope(r: AnyRow): ExamScope {
  return { id: s(r, 'id'), examId: s(r, 'exam_id'), lectureId: ns(r, 'lecture_id'), label: s(r, 'label'), content: s(r, 'content'), createdAt: s(r, 'created_at') };
}
function mapPrep(r: AnyRow): ExamPrepItem {
  return { id: s(r, 'id'), examId: s(r, 'exam_id'), title: s(r, 'title'), done: Number(r.done) === 1, position: Number(r.position), createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at') };
}
function mapCalendarEvent(r: AnyRow): CalendarEvent {
  return { id: s(r, 'id'), source: (r.source ?? 'local') as CalendarEventSource, sourceId: ns(r, 'source_id'), title: s(r, 'title'), startsAt: s(r, 'starts_at'), endsAt: ns(r, 'ends_at'), allDay: r.all_day === 1, refKind: ns(r, 'ref_kind') as CalendarEvent['refKind'], refId: ns(r, 'ref_id'), description: ns(r, 'description'), location: ns(r, 'location'), color: ns(r, 'color'), remindMinutes: Number(r.remind_minutes ?? 0), createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at'), deletedAt: ns(r, 'deleted_at') };
}

/** 소프트 삭제된 부모에 속한 항목은 목록에서 제외한다. */
function assertLive(db: Database.Database, table: 'terms' | 'courses' | 'lectures' | 'tasks' | 'exams', id: string): void {
  const row = db.prepare(`SELECT id FROM ${table} WHERE id = ? AND deleted_at IS NULL`).get(id);
  if (!row) throw new UserFacingError('항목을 찾을 수 없거나 삭제되었습니다.');
}

/** 자식 행이 살아 있는 부모에 속하는지 확인한다 (삭제된 부모의 잔여 항목 조작 방지). */
function assertChildOwned(
  db: Database.Database,
  childTable: 'subtasks' | 'exam_scopes' | 'exam_prep_items',
  childId: string,
  parentTable: 'tasks' | 'exams',
  parentColumn: 'task_id' | 'exam_id',
): void {
  const row = db.prepare(`SELECT ${parentColumn} AS parentId FROM ${childTable} WHERE id = ?`).get(childId) as { parentId: string } | undefined;
  if (!row) throw new UserFacingError('항목을 찾을 수 없습니다.');
  assertLive(db, parentTable, row.parentId);
}

/** 강의가 지정 과목에 속하는지 확인한다 (시험 범위의 소유권 검증). */
function assertLectureInCourse(db: Database.Database, lectureId: string, courseId: string): void {
  assertLive(db, 'lectures', lectureId);
  const lecture = db.prepare('SELECT course_id FROM lectures WHERE id = ?').get(lectureId) as { course_id: string };
  if (lecture.course_id !== courseId) throw new UserFacingError('선택한 강의가 해당 과목에 속하지 않습니다.');
}

function setFields(db: Database.Database, table: string, id: string, fields: Record<string, unknown>): void {
  const entries = Object.entries(fields);
  if (entries.length === 0) return;
  const assignments = [...entries.map(([key]) => `${key} = ?`), 'updated_at = ?'].join(', ');
  void db.prepare(`UPDATE ${table} SET ${assignments} WHERE id = ? AND deleted_at IS NULL`).run(
    ...entries.map(([, value]) => value), now(), id,
  );
}

// ---------- 학기 ----------
export function listTerms(db: Database.Database, includeDeleted = false): Term[] {
  const where = includeDeleted ? '' : 'WHERE deleted_at IS NULL';
  return (db.prepare(`SELECT * FROM terms ${where} ORDER BY starts_at DESC, created_at DESC`).all() as AnyRow[]).map(mapTerm);
}

export function createTerm(db: Database.Database, input: Record<string, unknown>): Term {
  const name = text(input.name, '학기 이름', 200);
  const startsAt = iso(input.startsAt, '시작일');
  const endsAt = iso(input.endsAt, '종료일');
  const row: Term = { id: uuid(), name, startsAt, endsAt, createdAt: now(), updatedAt: now(), deletedAt: null };
  db.prepare('INSERT INTO terms (id, name, starts_at, ends_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.id, name, startsAt, endsAt, row.createdAt, row.updatedAt);
  return row;
}

export function updateTerm(db: Database.Database, rawId: unknown, input: Record<string, unknown>): void {
  const target = id(rawId);
  assertLive(db, 'terms', target);
  const fields: Record<string, unknown> = {};
  if (input.name !== undefined) fields.name = text(input.name, '학기 이름', 200);
  if (input.startsAt !== undefined) fields.starts_at = iso(input.startsAt, '시작일');
  if (input.endsAt !== undefined) fields.ends_at = iso(input.endsAt, '종료일');
  setFields(db, 'terms', target, fields);
}

export function deleteTerm(db: Database.Database, rawId: unknown): void {
  const target = id(rawId);
  db.transaction(() => {
    assertLive(db, 'terms', target);
    const ts = now();
    db.prepare("UPDATE terms SET deleted_at = ?, updated_at = ? WHERE id = ?").run(ts, ts, target);
    db.prepare("UPDATE courses SET deleted_at = ?, updated_at = ? WHERE term_id = ? AND deleted_at IS NULL").run(ts, ts, target);
  })();
}

export function restoreTerm(db: Database.Database, rawId: unknown): void {
  db.transaction(() => {
    const target = id(rawId);
    const row = db.prepare('SELECT deleted_at FROM terms WHERE id = ?').get(target) as { deleted_at: string | null } | undefined;
    if (!row?.deleted_at) return;
    // 학기와 함께 소프트 삭제된 과목은 같은 시각이므로 함께 복원한다.
    const ts = now();
    db.prepare('UPDATE courses SET deleted_at = NULL, updated_at = ? WHERE term_id = ? AND deleted_at = ?').run(ts, target, row.deleted_at);
    db.prepare('UPDATE terms SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(ts, target);
  })();
}

// ---------- 과목 ----------
export function listCourses(db: Database.Database, filters?: { termId?: string; includeDeleted?: boolean; includeArchived?: boolean }): Course[] {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (!filters?.includeDeleted) clauses.push('c.deleted_at IS NULL', 't.deleted_at IS NULL');
  if (!filters?.includeArchived) clauses.push('c.archived = 0');
  if (filters?.termId) { clauses.push('c.term_id = ?'); params.push(filters.termId); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return (db.prepare(`SELECT c.* FROM courses c JOIN terms t ON t.id = c.term_id ${where} ORDER BY c.created_at ASC`).all(...params) as AnyRow[]).map(mapCourse);
}

export function createCourse(db: Database.Database, input: Record<string, unknown>): Course {
  const termId = id(input.termId);
  assertLive(db, 'terms', termId);
  const name = text(input.name, '과목 이름', 200);
  const instructor = optionalText(input.instructor, '교수명', 200);
  const color = optionalText(input.color, '색상', 32);
  const icon = optionalText(input.icon, '아이콘', 32);
  const row: Course = { id: uuid(), termId, name, instructor, color, icon, archived: false, createdAt: now(), updatedAt: now(), deletedAt: null };
  db.prepare('INSERT INTO courses (id, term_id, name, instructor, color, icon, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.id, termId, name, instructor, color, icon, row.createdAt, row.updatedAt);
  return row;
}

export function updateCourse(db: Database.Database, rawId: unknown, input: Record<string, unknown>): void {
  const target = id(rawId);
  assertLive(db, 'courses', target);
  const fields: Record<string, unknown> = {};
  if (input.name !== undefined) fields.name = text(input.name, '과목 이름', 200);
  if (input.instructor !== undefined) fields.instructor = optionalText(input.instructor, '교수명', 200);
  if (input.color !== undefined) fields.color = optionalText(input.color, '색상', 32);
  if (input.icon !== undefined) fields.icon = optionalText(input.icon, '아이콘', 32);
  if (input.archived !== undefined) {
    if (typeof input.archived !== 'boolean') throw new UserFacingError('보관 상태가 올바르지 않습니다.');
    fields.archived = input.archived ? 1 : 0;
  }
  if (input.termId !== undefined) {
    const termId = id(input.termId);
    assertLive(db, 'terms', termId);
    fields.term_id = termId;
  }
  setFields(db, 'courses', target, fields);
}

export function deleteCourse(db: Database.Database, rawId: unknown): void {
  const target = id(rawId);
  db.transaction(() => {
    assertLive(db, 'courses', target);
    const ts = now();
    db.prepare('UPDATE courses SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, target);
    db.prepare('UPDATE lectures SET deleted_at = ?, updated_at = ? WHERE course_id = ? AND deleted_at IS NULL').run(ts, ts, target);
    db.prepare('UPDATE materials SET deleted_at = ?, updated_at = ? WHERE course_id = ? AND deleted_at IS NULL').run(ts, ts, target);
  })();
}

export function restoreCourse(db: Database.Database, rawId: unknown): void {
  db.transaction(() => {
    const target = id(rawId);
    const row = db.prepare('SELECT deleted_at FROM courses WHERE id = ?').get(target) as { deleted_at: string | null } | undefined;
    if (!row?.deleted_at) return;
    const ts = now();
    db.prepare('UPDATE lectures SET deleted_at = NULL, updated_at = ? WHERE course_id = ? AND deleted_at = ?').run(ts, target, row.deleted_at);
    db.prepare('UPDATE materials SET deleted_at = NULL, updated_at = ? WHERE course_id = ? AND deleted_at = ?').run(ts, target, row.deleted_at);
    db.prepare('UPDATE courses SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(ts, target);
  })();
}

// ---------- 강의 ----------
export function listLectures(db: Database.Database, filters?: { courseId?: string; includeDeleted?: boolean }): Lecture[] {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (!filters?.includeDeleted) {
    clauses.push('l.deleted_at IS NULL', 'c.deleted_at IS NULL');
  }
  if (filters?.courseId) { clauses.push('l.course_id = ?'); params.push(filters.courseId); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return (db.prepare(`SELECT l.* FROM lectures l JOIN courses c ON c.id = l.course_id ${where} ORDER BY l.week ASC, l.created_at ASC`).all(...params) as AnyRow[]).map(mapLecture);
}

export function createLecture(db: Database.Database, input: Record<string, unknown>): Lecture {
  const courseId = id(input.courseId);
  assertLive(db, 'courses', courseId);
  const title = text(input.title, '강의 제목', 300);
  const week = integer(input.week, '주차', 1, 100);
  const row: Lecture = { id: uuid(), courseId, week, title, createdAt: now(), updatedAt: now(), deletedAt: null };
  db.prepare('INSERT INTO lectures (id, course_id, week, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.id, courseId, week, title, row.createdAt, row.updatedAt);
  return row;
}

export function updateLecture(db: Database.Database, rawId: unknown, input: Record<string, unknown>): void {
  const target = id(rawId);
  assertLive(db, 'lectures', target);
  const fields: Record<string, unknown> = {};
  if (input.title !== undefined) fields.title = text(input.title, '강의 제목', 300);
  if (input.week !== undefined) fields.week = integer(input.week, '주차', 1, 100);
  setFields(db, 'lectures', target, fields);
}

export function deleteLecture(db: Database.Database, rawId: unknown): void {
  const target = id(rawId);
  assertLive(db, 'lectures', target);
  db.prepare('UPDATE lectures SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), target);
}

export function restoreLecture(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE lectures SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL').run(now(), id(rawId));
}

// ---------- 자료(인덱스 파일 연결) ----------
export function listMaterials(db: Database.Database, filters?: { courseId?: string; lectureId?: string }): Material[] {
  const clauses = ['deleted_at IS NULL'];
  const params: unknown[] = [];
  if (filters?.courseId) { clauses.push('course_id = ?'); params.push(filters.courseId); }
  if (filters?.lectureId) { clauses.push('lecture_id = ?'); params.push(filters.lectureId); }
  return (db.prepare(`SELECT * FROM materials WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC`).all(...params) as AnyRow[]).map(mapMaterial);
}

/** 인덱스 파일 id를 승인된 루트 안에서만 해석해 과목 자료로 연결한다. 원본은 수정하지 않는다. */
export function createMaterial(db: Database.Database, input: Record<string, unknown>): Material {
  const courseId = id(input.courseId);
  assertLive(db, 'courses', courseId);
  let lectureId: string | null = null;
  if (input.lectureId !== undefined && input.lectureId !== null && input.lectureId !== '') {
    lectureId = id(input.lectureId);
    assertLive(db, 'lectures', lectureId);
    const lecture = db.prepare('SELECT course_id FROM lectures WHERE id = ?').get(lectureId) as { course_id: string };
    if (lecture.course_id !== courseId) throw new UserFacingError('강의가 선택한 과목에 속하지 않습니다.');
  }
  const fileId = Number(input.fileId);
  if (!Number.isSafeInteger(fileId) || fileId <= 0) throw new UserFacingError('파일 참조가 올바르지 않습니다.');
  const file = resolveIndexedFile(db, fileId);
  if (!isInsideRoot(file.rootPathKey, toPathKey(file.path))) {
    throw new UserFacingError('승인된 인덱싱 폴더 밖의 파일은 연결할 수 없습니다.');
  }
  const title = input.title === undefined || input.title === null || input.title === '' ? file.name : text(input.title, '자료 제목', 300);
  const row: Material = { id: uuid(), courseId, lectureId, title, fileId, filePath: file.path, mimeType: null, createdAt: now(), updatedAt: now(), deletedAt: null };
  db.prepare('INSERT INTO materials (id, course_id, lecture_id, title, file_path, mime_type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.id, courseId, lectureId, title, file.path, null, row.createdAt, row.updatedAt);
  return row;
}

export function deleteMaterial(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE materials SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now(), now(), id(rawId));
}

// ---------- 과제/할 일 ----------
export type TaskFilters = {
  courseId?: string | null;
  view?: TaskView;
  board?: TaskStatus;
  priority?: 'low' | 'normal' | 'high';
  sort?: TaskSort;
  limit?: number;
  offset?: number;
  includeDeleted?: boolean;
};

export function listTasks(db: Database.Database, filters?: TaskFilters): Task[] {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (!filters?.includeDeleted) {
    clauses.push('t.deleted_at IS NULL', '(t.course_id IS NULL OR c.deleted_at IS NULL)');
  }
  if (filters?.courseId) { clauses.push('t.course_id = ?'); params.push(filters.courseId); }
  const view = filters?.view ?? 'all';
  if (view === 'today') {
    clauses.push('t.due_at IS NOT NULL', 'date(t.due_at) = date(?)');
    params.push(now());
  } else if (view === 'upcoming') {
    clauses.push('t.due_at IS NOT NULL', 'date(t.due_at) > date(?)', 't.completed_at IS NULL');
    params.push(now());
  } else if (view === 'overdue') {
    clauses.push('t.due_at IS NOT NULL', 'date(t.due_at) < date(?)', 't.completed_at IS NULL');
    params.push(now());
  }
  if (filters?.board) { clauses.push('t.status = ?'); params.push(filters.board); }
  if (filters?.priority) { clauses.push('t.priority = ?'); params.push(filters.priority); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const order = filters?.sort === 'priority'
    ? "CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, t.due_at ASC, t.id ASC"
    : filters?.sort === 'title' ? 't.title COLLATE NOCASE ASC, t.id ASC'
      : filters?.sort === 'created' ? 't.created_at DESC, t.id ASC'
        : 't.due_at IS NULL, t.due_at ASC, t.id ASC';
  const limit = bounded(filters?.limit, 1000, 5000);
  const offset = bounded(filters?.offset, 0, 100_000);
  return (db.prepare(`SELECT t.* FROM tasks t LEFT JOIN courses c ON c.id = t.course_id ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as AnyRow[]).map(mapTask);
}

export function getTaskDetail(db: Database.Database, rawId: unknown): { task: Task; subtasks: Subtask[] } | null {
  const target = id(rawId);
  const row = db.prepare('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL').get(target) as AnyRow | undefined;
  if (!row) return null;
  return { task: mapTask(row), subtasks: listSubtasks(db, target) };
}

export function createTask(db: Database.Database, input: Record<string, unknown>): Task {
  const title = text(input.title, '할 일 제목', 500);
  let courseId: string | null = null;
  if (input.courseId !== undefined && input.courseId !== null && input.courseId !== '') {
    courseId = id(input.courseId);
    assertLive(db, 'courses', courseId);
  }
  const remindMinutes = integer(input.remindMinutes, '리마인더', 0, 1440) ?? 0;
  const values = {
    id: uuid(), title, courseId,
    priority: priority(input.priority), status: status(input.status),
    dueAt: iso(input.dueAt, '마감일'), recurrence: recurrence(input.recurrence),
    remindMinutes,
  };
  db.transaction(() => {
    const ts = now();
    db.prepare('INSERT INTO tasks (id, course_id, title, priority, status, due_at, recurrence, remind_minutes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(values.id, courseId, title, values.priority, values.status, values.dueAt, values.recurrence, remindMinutes, ts, ts);
    if (Array.isArray(input.subtasks)) {
      for (const item of input.subtasks.slice(0, 50)) {
        const subTitle = text((item as { title?: unknown })?.title, '서브태스크', 500);
        db.prepare('INSERT INTO subtasks (id, task_id, title, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(uuid(), values.id, subTitle, 0, ts, ts);
      }
    }
  })();
  const ts = now();
  return {
    id: values.id, courseId, title, priority: values.priority, status: values.status,
    dueAt: values.dueAt, recurrence: values.recurrence, remindMinutes, completedAt: null,
    createdAt: ts, updatedAt: ts, deletedAt: null,
  };
}

export function updateTask(db: Database.Database, rawId: unknown, input: Record<string, unknown>): void {
  const target = id(rawId);
  assertLive(db, 'tasks', target);
  const fields: Record<string, unknown> = {};
  if (input.title !== undefined) fields.title = text(input.title, '할 일 제목', 500);
  if (input.courseId !== undefined) {
    if (input.courseId === null || input.courseId === '') fields.course_id = null;
    else { const courseId = id(input.courseId); assertLive(db, 'courses', courseId); fields.course_id = courseId; }
  }
  if (input.priority !== undefined) fields.priority = priority(input.priority);
  if (input.dueAt !== undefined) fields.due_at = iso(input.dueAt, '마감일');
  if (input.recurrence !== undefined) fields.recurrence = recurrence(input.recurrence);
  if (input.remindMinutes !== undefined) fields.remind_minutes = integer(input.remindMinutes, '리마인더', 0, 1440) ?? 0;
  if (input.status !== undefined) fields.status = status(input.status);
  setFields(db, 'tasks', target, fields);
}

/** 진행 상태를 변경한다. done으로 바꾸면 completed_at도 함께 기록한다. */
export function setTaskStatus(db: Database.Database, rawId: unknown, rawStatus: unknown): Task | null {
  const target = id(rawId);
  const next = status(rawStatus);
  assertLive(db, 'tasks', target);
  const ts = now();
  db.prepare('UPDATE tasks SET status = ?, completed_at = ?, updated_at = ? WHERE id = ?')
    .run(next, next === 'done' ? ts : null, ts, target);
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(target) as AnyRow;
  return mapTask(row);
}

export function toggleTaskComplete(db: Database.Database, rawId: unknown): Task | null {
  const target = id(rawId);
  const row = db.prepare('SELECT status FROM tasks WHERE id = ? AND deleted_at IS NULL').get(target) as { status: string } | undefined;
  if (!row) return null;
  return setTaskStatus(db, target, row.status === 'done' ? 'todo' : 'done');
}

export function deleteTask(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE tasks SET deleted_at = ?, status = ?, completed_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
    .run(now(), 'done', now(), id(rawId));
}

export function restoreTask(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE tasks SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL').run(now(), id(rawId));
}

export function listSubtasks(db: Database.Database, rawTaskId: unknown): Subtask[] {
  return (db.prepare('SELECT * FROM subtasks WHERE task_id = ? ORDER BY position ASC, created_at ASC').all(id(rawTaskId)) as AnyRow[]).map(mapSubtask);
}

export function createSubtask(db: Database.Database, input: Record<string, unknown>): Subtask {
  const taskId = id(input.taskId);
  assertLive(db, 'tasks', taskId);
  const title = text(input.title, '서브태스크', 500);
  const position = Number((db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM subtasks WHERE task_id = ?').get(taskId) as { p: number }).p);
  const row: Subtask = { id: uuid(), taskId, title, done: false, position, createdAt: now(), updatedAt: now() };
  db.prepare('INSERT INTO subtasks (id, task_id, title, done, position, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)')
    .run(row.id, taskId, title, position, row.createdAt, row.updatedAt);
  return row;
}

export function toggleSubtask(db: Database.Database, rawId: unknown): void {
  const target = id(rawId);
  assertChildOwned(db, 'subtasks', target, 'tasks', 'task_id');
  db.prepare('UPDATE subtasks SET done = CASE WHEN done = 1 THEN 0 ELSE 1 END, updated_at = ? WHERE id = ?').run(now(), target);
}

export function deleteSubtask(db: Database.Database, rawId: unknown): void {
  const target = id(rawId);
  assertChildOwned(db, 'subtasks', target, 'tasks', 'task_id');
  db.prepare('DELETE FROM subtasks WHERE id = ?').run(id(target));
}

// ---------- 시험 ----------
export function listExams(db: Database.Database, filters?: { courseId?: string; includeDeleted?: boolean; limit?: number; offset?: number }): Exam[] {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (!filters?.includeDeleted) clauses.push('e.deleted_at IS NULL', 'c.deleted_at IS NULL');
  if (filters?.courseId) { clauses.push('e.course_id = ?'); params.push(filters.courseId); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = bounded(filters?.limit, 1000, 5000);
  const offset = bounded(filters?.offset, 0, 100_000);
  return (db.prepare(`SELECT e.* FROM exams e JOIN courses c ON c.id = e.course_id ${where} ORDER BY e.held_at ASC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset) as AnyRow[]).map(mapExam);
}

export function getExamDetail(db: Database.Database, rawId: unknown): { exam: Exam; scopes: ExamScope[]; prep: ExamPrepItem[] } | null {
  const target = id(rawId);
  const row = db.prepare('SELECT * FROM exams WHERE id = ? AND deleted_at IS NULL').get(target) as AnyRow | undefined;
  if (!row) return null;
  return { exam: mapExam(row), scopes: listExamScopes(db, target), prep: listExamPrep(db, target) };
}

export function createExam(db: Database.Database, input: Record<string, unknown>): Exam {
  const courseId = id(input.courseId);
  assertLive(db, 'courses', courseId);
  const title = text(input.title, '시험 제목', 300);
  const heldAt = requiredIso(input.heldAt, '시험 일시');
  const place = optionalText(input.place, '장소', 200);
  const weightPct = integer(input.weightPct, '배점', 0, 100);
  const remindMinutes = integer(input.remindMinutes, '리마인더', 0, 1440) ?? 0;
  const ts = now();
  const row: Exam = { id: uuid(), courseId, title, heldAt, place, weightPct, remindMinutes, createdAt: ts, updatedAt: ts, deletedAt: null };
  db.transaction(() => {
    db.prepare('INSERT INTO exams (id, course_id, title, held_at, place, weight_pct, remind_minutes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(row.id, courseId, title, heldAt, place, weightPct, remindMinutes, ts, ts);
    if (Array.isArray(input.scopes)) {
      for (const item of input.scopes.slice(0, 100)) {
        const record = item as { label?: unknown; content?: unknown; lectureId?: unknown };
        const label = text(record.label, '시험 범위', 300);
        const content = record.content === undefined || record.content === null ? '' : text(record.content, '범위 내용', 2000);
        let lectureId: string | null = null;
        if (record.lectureId) {
          lectureId = id(record.lectureId);
          assertLectureInCourse(db, lectureId, courseId);
        }
        db.prepare('INSERT INTO exam_scopes (id, exam_id, lecture_id, label, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(uuid(), row.id, lectureId, label, content, ts);
      }
    }
    if (Array.isArray(input.prep)) {
      for (const item of input.prep.slice(0, 100)) {
        const prepTitle = text((item as { title?: unknown })?.title, '준비 항목', 300);
        db.prepare('INSERT INTO exam_prep_items (id, exam_id, title, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(uuid(), row.id, prepTitle, 0, ts, ts);
      }
    }
  })();
  return row;
}

export function updateExam(db: Database.Database, rawId: unknown, input: Record<string, unknown>): void {
  const target = id(rawId);
  assertLive(db, 'exams', target);
  const fields: Record<string, unknown> = {};
  if (input.courseId !== undefined) { const courseId = id(input.courseId); assertLive(db, 'courses', courseId); fields.course_id = courseId; }
  if (input.title !== undefined) fields.title = text(input.title, '시험 제목', 300);
  if (input.heldAt !== undefined) fields.held_at = requiredIso(input.heldAt, '시험 일시');
  if (input.place !== undefined) fields.place = optionalText(input.place, '장소', 200);
  if (input.weightPct !== undefined) fields.weight_pct = integer(input.weightPct, '배점', 0, 100);
  if (input.remindMinutes !== undefined) fields.remind_minutes = integer(input.remindMinutes, '리마인더', 0, 1440) ?? 0;
  setFields(db, 'exams', target, fields);
}

export function deleteExam(db: Database.Database, rawId: unknown): void {
  assertLive(db, 'exams', id(rawId));
  db.prepare('UPDATE exams SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), id(rawId));
}

export function restoreExam(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE exams SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL').run(now(), id(rawId));
}

export function listExamScopes(db: Database.Database, rawExamId: unknown): ExamScope[] {
  return (db.prepare('SELECT * FROM exam_scopes WHERE exam_id = ? ORDER BY created_at ASC').all(id(rawExamId)) as AnyRow[]).map(mapScope);
}

export function createExamScope(db: Database.Database, input: Record<string, unknown>): ExamScope {
  const examId = id(input.examId);
  assertLive(db, 'exams', examId);
  const label = text(input.label, '시험 범위', 300);
  const content = input.content === undefined || input.content === null ? '' : text(input.content, '범위 내용', 2000);
  let lectureId: string | null = null;
  if (input.lectureId) {
    lectureId = id(input.lectureId);
    const exam = db.prepare('SELECT course_id FROM exams WHERE id = ?').get(examId) as { course_id: string };
    assertLectureInCourse(db, lectureId, exam.course_id);
  }
  const row: ExamScope = { id: uuid(), examId, lectureId, label, content, createdAt: now() };
  db.prepare('INSERT INTO exam_scopes (id, exam_id, lecture_id, label, content, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.id, examId, lectureId, label, content, row.createdAt);
  return row;
}

export function deleteExamScope(db: Database.Database, rawId: unknown): void {
  const target = id(rawId);
  assertChildOwned(db, 'exam_scopes', target, 'exams', 'exam_id');
  db.prepare('DELETE FROM exam_scopes WHERE id = ?').run(target);
}

export function listExamPrep(db: Database.Database, rawExamId: unknown): ExamPrepItem[] {
  return (db.prepare('SELECT * FROM exam_prep_items WHERE exam_id = ? ORDER BY position ASC, created_at ASC').all(id(rawExamId)) as AnyRow[]).map(mapPrep);
}

export function createExamPrep(db: Database.Database, input: Record<string, unknown>): ExamPrepItem {
  const examId = id(input.examId);
  assertLive(db, 'exams', examId);
  const title = text(input.title, '준비 항목', 300);
  const position = Number((db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM exam_prep_items WHERE exam_id = ?').get(examId) as { p: number }).p);
  const row: ExamPrepItem = { id: uuid(), examId, title, done: false, position, createdAt: now(), updatedAt: now() };
  db.prepare('INSERT INTO exam_prep_items (id, exam_id, title, done, position, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)')
    .run(row.id, examId, title, position, row.createdAt, row.updatedAt);
  return row;
}

export function toggleExamPrep(db: Database.Database, rawId: unknown): void {
  const target = id(rawId);
  assertChildOwned(db, 'exam_prep_items', target, 'exams', 'exam_id');
  db.prepare('UPDATE exam_prep_items SET done = CASE WHEN done = 1 THEN 0 ELSE 1 END, updated_at = ? WHERE id = ?').run(now(), target);
}

export function deleteExamPrep(db: Database.Database, rawId: unknown): void {
  const target = id(rawId);
  assertChildOwned(db, 'exam_prep_items', target, 'exams', 'exam_id');
  db.prepare('DELETE FROM exam_prep_items WHERE id = ?').run(target);
}

// ---------- 캘린더 이벤트 ----------
export function listCalendarEvents(db: Database.Database, filters?: { startAt?: string; endAt?: string; includeDeleted?: boolean }): CalendarEvent[] {
  const conds: string[] = [];
  const params: (string | number)[] = [];
  if (!filters?.includeDeleted) conds.push('deleted_at IS NULL');
  // 범위와 겹치는 이벤트: starts_at <= endAt AND (ends_at >= startAt OR ends_at IS NULL)
  if (filters?.endAt) { conds.push('starts_at <= ?'); params.push(filters.endAt); }
  if (filters?.startAt) { conds.push('(ends_at >= ? OR ends_at IS NULL)'); params.push(filters.startAt); }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
  const sql = `SELECT * FROM calendar_events ${where} ORDER BY starts_at ASC, all_day DESC, created_at ASC`;
  return (db.prepare(sql).all(...params) as AnyRow[]).map(mapCalendarEvent);
}

export function getCalendarEvent(db: Database.Database, rawId: unknown): CalendarEvent | null {
  const target = id(rawId);
  const row = db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(target) as AnyRow | undefined;
  return row ? mapCalendarEvent(row) : null;
}

const CALENDAR_SOURCES: CalendarEventSource[] = ['local', 'microsoft-todo', 'google-calendar'];

export function createCalendarEvent(db: Database.Database, input: Record<string, unknown>): CalendarEvent {
  const title = text(input.title, '일정 제목', 500);
  const startsAt = requiredIso(input.startsAt, '시작 일시');
  const endsAt = iso(input.endsAt, '종료 일시');
  const allDay = input.allDay === true || input.allDay === 'true' ? 1 : 0;
  const description = optionalText(input.description, '설명', 2000);
  const location = optionalText(input.location, '장소', 500);
  const color = optionalText(input.color, '색상', 20);
  const remindMinutes = integer(input.remindMinutes, '리마인더', 0, 1440) ?? 0;
  const source = (input.source as CalendarEventSource) ?? 'local';
  if (!CALENDAR_SOURCES.includes(source)) throw new UserFacingError('허용되지 않은 일정 출처입니다.');
  const sourceId = optionalText(input.sourceId, '출처 ID', 100);
  if (source !== 'local' && !sourceId) throw new UserFacingError('외부 출처 일정은 sourceId가 필요합니다.');
  if (endsAt && new Date(endsAt) < new Date(startsAt)) throw new UserFacingError('종료 일시는 시작 일시보다 이후여야 합니다.');
  const row: CalendarEvent = { id: uuid(), source, sourceId, title, startsAt, endsAt, allDay: allDay === 1, refKind: null, refId: null, description, location, color, remindMinutes, createdAt: now(), updatedAt: now(), deletedAt: null };
  db.prepare('INSERT INTO calendar_events (id, source, source_id, title, starts_at, ends_at, all_day, ref_kind, ref_id, description, location, color, remind_minutes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(row.id, source, sourceId, title, startsAt, endsAt, allDay, null, null, description, location, color, remindMinutes, row.createdAt, row.updatedAt);
  return row;
}

export function updateCalendarEvent(db: Database.Database, rawId: unknown, input: Record<string, unknown>): void {
  const target = id(rawId);
  assertLiveCalendar(db, target);
  const fields: Record<string, unknown> = {};
  if (input.title !== undefined) fields.title = text(input.title, '일정 제목', 500);
  if (input.startsAt !== undefined) fields.starts_at = requiredIso(input.startsAt, '시작 일시');
  if (input.endsAt !== undefined) fields.ends_at = iso(input.endsAt, '종료 일시');
  if (input.allDay !== undefined) fields.all_day = input.allDay === true || input.allDay === 'true' ? 1 : 0;
  if (input.description !== undefined) fields.description = optionalText(input.description, '설명', 2000);
  if (input.location !== undefined) fields.location = optionalText(input.location, '장소', 500);
  if (input.color !== undefined) fields.color = optionalText(input.color, '색상', 20);
  if (input.remindMinutes !== undefined) fields.remind_minutes = integer(input.remindMinutes, '리마인더', 0, 1440) ?? 0;
  if (Object.keys(fields).length === 0) return;
  // 시작/종료 동시 변경 시 순서 검증
  const cur = db.prepare('SELECT starts_at, ends_at FROM calendar_events WHERE id = ?').get(target) as { starts_at: string; ends_at: string | null };
  const nextStart = (fields.starts_at as string | undefined) ?? cur.starts_at;
  const nextEnd = fields.ends_at !== undefined ? (fields.ends_at as string | null) : cur.ends_at;
  if (nextEnd && new Date(nextEnd) < new Date(nextStart)) throw new UserFacingError('종료 일시는 시작 일시보다 이후여야 합니다.');
  fields.updated_at = now();
  setFields(db, 'calendar_events', target, fields);
}

function assertLiveCalendar(db: Database.Database, target: string): void {
  const row = db.prepare('SELECT id FROM calendar_events WHERE id = ? AND deleted_at IS NULL').get(target);
  if (!row) throw new UserFacingError('일정을 찾을 수 없거나 삭제되었습니다.');
}

export function deleteCalendarEvent(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE calendar_events SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now(), now(), id(rawId));
}

export function restoreCalendarEvent(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE calendar_events SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL').run(now(), id(rawId));
}

// ---------- 휴지통 / 보존 ----------
export type TrashedItems = {
  terms: Term[]; courses: Course[]; lectures: Lecture[]; tasks: Task[]; exams: Exam[];
};
export function listTrashed(db: Database.Database): TrashedItems {
  return {
    terms: (db.prepare('SELECT * FROM terms WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').all() as AnyRow[]).map(mapTerm),
    courses: (db.prepare('SELECT * FROM courses WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').all() as AnyRow[]).map(mapCourse),
    lectures: (db.prepare('SELECT * FROM lectures WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').all() as AnyRow[]).map(mapLecture),
    tasks: (db.prepare('SELECT * FROM tasks WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').all() as AnyRow[]).map(mapTask),
    exams: (db.prepare('SELECT * FROM exams WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').all() as AnyRow[]).map(mapExam),
  };
}

/** 30일이 지난 소프트 삭제 항목만 영구 삭제한다. FK CASCADE가 자식을 정리한다. */
export function purgeExpired(db: Database.Database, referenceMs = Date.now()): Record<'terms' | 'courses' | 'lectures' | 'tasks' | 'exams', number> {
  const cutoff = new Date(referenceMs - SOFT_DELETE_RETENTION_MS).toISOString();
  return db.transaction(() => {
    const counts = { terms: 0, courses: 0, lectures: 0, tasks: 0, exams: 0 };
    for (const table of ['exams', 'tasks', 'lectures', 'courses', 'terms'] as const) {
      const result = db.prepare(`DELETE FROM ${table} WHERE deleted_at IS NOT NULL AND deleted_at < ?`).run(cutoff);
      counts[table] = result.changes;
    }
    return counts;
  })();
}

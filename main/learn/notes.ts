/**
 * 노트 / 오답노트 / 엔티티 연결 / 과목 진도 서비스 (GOAL-5-3).
 * v1의 notes/mistakes/tags/note_tags/links와 v9 확장(폴더·북마크·이미지·복습 상태)만 사용한다.
 * - 자동 저장은 updateNotes로 처리하며 항상 updated_at을 갱신한다.
 * - 이진 첨부는 BLOB(DB)에 저장하고 원본 파일은 변경하지 않는다.
 * - 링크는 양방향 소유권을 검증하고, 인덱스 문서 링크는 숫자 id만 허용한다.
 */
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { UserFacingError } from '../db/errors';
import type {
  CauseTag,
  CourseProgress,
  EntityKind,
  EntityLink,
  Mistake,
  MistakeAttachment,
  Note,
  NoteFolder,
  NoteSearchResult,
} from '../../shared/learn';

const MAX_NOTE_BYTES = 1024 * 1024;
const MAX_TAGS = 20;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const KINDS: EntityKind[] = ['course', 'lecture', 'material', 'task', 'exam', 'note', 'mistake', 'document'];
const CAUSE_TAGS: CauseTag[] = ['concept', 'careless', 'time', 'memory'];
const TABLE_FOR_KIND: Record<Exclude<EntityKind, 'document'>, string> = {
  course: 'courses', lecture: 'lectures', material: 'materials',
  task: 'tasks', exam: 'exams', note: 'notes', mistake: 'mistakes',
};

type AnyRow = Record<string, unknown>;

function uuid(): string { return randomUUID(); }
function now(): string { return new Date().toISOString(); }
function s(row: AnyRow, key: string): string { return String(row[key] ?? ''); }
function ns(row: AnyRow, key: string): string | null { return row[key] === null || row[key] === undefined ? null : String(row[key]); }
function nb(row: AnyRow, key: string): boolean { return Number(row[key] ?? 0) === 1; }

function text(value: unknown, field: string, max: number, required = false): string {
  if (value === undefined || value === null || value === '') {
    if (required) throw new UserFacingError(`${field}을(를) 입력해 주세요.`);
    return '';
  }
  if (typeof value !== 'string') throw new UserFacingError(`${field}이(가) 올바르지 않습니다.`);
  if (value.length > max) throw new UserFacingError(`${field}이(가) 너무 깁니다. (최대 ${max}자)`);
  return value;
}
function optionalText(value: unknown, field: string, max: number): string | null {
  if (value === undefined || value === null || value === '') return null;
  return text(value, field, max, true);
}
function id(value: unknown, field = '식별자'): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 200) {
    throw new UserFacingError(`${field}이(가) 올바르지 않습니다.`);
  }
  return value;
}
function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new UserFacingError(`${field} 값이 올바르지 않습니다.`);
  return value;
}
function isoDay(base: Date, days: number): string {
  const d = new Date(base.getTime());
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function assertLive(db: Database.Database, table: string, target: string): void {
  const row = db.prepare(`SELECT id FROM ${table} WHERE id = ? AND deleted_at IS NULL`).get(target) as AnyRow | undefined;
  if (!row) throw new UserFacingError('연결된 항목을 찾을 수 없거나 삭제되었습니다.');
}
function assertEntity(db: Database.Database, kind: EntityKind, target: string): void {
  if (kind === 'document') {
    const row = db.prepare('SELECT id FROM indexed_files WHERE id = ?').get(Number(target)) as AnyRow | undefined;
    if (!row || !/^\d+$/.test(target)) throw new UserFacingError('연결할 문서를 찾을 수 없습니다.');
    return;
  }
  assertLive(db, TABLE_FOR_KIND[kind], target);
}
function tagsFor(db: Database.Database, kind: 'note' | 'mistake', ownerId: string): string[] {
  if (kind === 'mistake') return [];
  const rows = db.prepare(`SELECT t.name FROM note_tags nt JOIN tags t ON t.id = nt.tag_id WHERE nt.note_id = ? ORDER BY t.name`).all(ownerId) as { name: string }[];
  return rows.map((r) => r.name);
}
function attachmentsFor(db: Database.Database, mistakeId: string): MistakeAttachment[] {
  const rows = db.prepare('SELECT id, name, mime, size FROM mistake_images WHERE mistake_id = ? ORDER BY created_at, id').all(mistakeId) as AnyRow[];
  return rows.map((r) => ({ id: s(r, 'id'), name: s(r, 'name'), mime: s(r, 'mime'), size: Number(r.size) }));
}
function mapNote(db: Database.Database, r: AnyRow): Note {
  const noteId = s(r, 'id');
  return {
    id: noteId, courseId: ns(r, 'course_id'), folderId: ns(r, 'folder_id'),
    title: s(r, 'title'), contentMd: s(r, 'content_md'), bookmarked: nb(r, 'bookmarked'),
    tags: tagsFor(db, 'note', noteId),
    createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at'), deletedAt: ns(r, 'deleted_at'),
  };
}
function mapMistake(db: Database.Database, r: AnyRow): Mistake {
  const mid = s(r, 'id');
  return {
    id: mid, courseId: ns(r, 'course_id'), source: s(r, 'source') as Mistake['source'],
    problemMd: s(r, 'problem_md'), userAnswerMd: ns(r, 'user_answer_md'), correctAnswerMd: ns(r, 'correct_answer_md'),
    causeTag: ns(r, 'cause_tag') as CauseTag | null, dueAt: ns(r, 'due_at'), lastReviewedAt: ns(r, 'last_reviewed_at'),
    completed: nb(r, 'completed'), wrongAgainCount: Number(r.wrong_again_count ?? 0),
    tags: tagsFor(db, 'mistake', mid), attachments: attachmentsFor(db, mid),
    createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at'), deletedAt: ns(r, 'deleted_at'),
  };
}

// ---------- 폴더 ----------
export function listFolders(db: Database.Database, includeDeleted = false): NoteFolder[] {
  const rows = db.prepare(`SELECT * FROM note_folders ${includeDeleted ? '' : 'WHERE deleted_at IS NULL'} ORDER BY position, created_at`).all() as AnyRow[];
  return rows.map((r) => ({
    id: s(r, 'id'), name: s(r, 'name'), color: ns(r, 'color'), position: Number(r.position ?? 0),
    createdAt: s(r, 'created_at'), updatedAt: s(r, 'updated_at'), deletedAt: ns(r, 'deleted_at'),
  }));
}
export function createFolder(db: Database.Database, input: Record<string, unknown>): NoteFolder {
  const name = text(input.name, '폴더 이름', 200, true);
  const color = optionalText(input.color, '색상', 50);
  const row = { id: uuid(), name, color, position: Number(input.position ?? 0) || 0, createdAt: now() };
  db.prepare('INSERT INTO note_folders (id, name, color, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.id, name, color, row.position, row.createdAt, row.createdAt);
  return { ...row, updatedAt: row.createdAt, deletedAt: null };
}
export function updateFolder(db: Database.Database, rawId: unknown, input: Record<string, unknown>): void {
  const target = id(rawId);
  assertLive(db, 'note_folders', target);
  const fields: Record<string, unknown> = {};
  if (input.name !== undefined) fields.name = text(input.name, '폴더 이름', 200, true);
  if (input.color !== undefined) fields.color = optionalText(input.color, '색상', 50);
  if (input.position !== undefined) fields.position = Number(input.position) || 0;
  fields.updated_at = now();
  const keys = Object.keys(fields);
  db.prepare(`UPDATE note_folders SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), target);
}
export function deleteFolder(db: Database.Database, rawId: unknown): void {
  const target = id(rawId);
  assertLive(db, 'note_folders', target);
  db.transaction(() => {
    db.prepare('UPDATE note_folders SET deleted_at = ?, updated_at = ? WHERE id = ?').run(now(), now(), target);
    db.prepare('UPDATE notes SET folder_id = NULL, updated_at = ? WHERE folder_id = ?').run(now(), target);
  })();
}
export function restoreFolder(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE note_folders SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL').run(now(), id(rawId));
}

// ---------- 노트 ----------
export function listNotes(db: Database.Database, filters: { courseId?: string | null; folderId?: string | null; bookmarked?: boolean; includeDeleted?: boolean } = {}): Note[] {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (!filters.includeDeleted) clauses.push('deleted_at IS NULL');
  if (filters.courseId) { clauses.push('course_id = ?'); params.push(filters.courseId); }
  if (filters.folderId) { clauses.push('folder_id = ?'); params.push(filters.folderId); }
  if (filters.bookmarked) clauses.push('bookmarked = 1');
  const rows = db.prepare(`SELECT * FROM notes ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT 1000`).all(...params) as AnyRow[];
  return rows.map((r) => mapNote(db, r));
}
export function getNote(db: Database.Database, rawId: unknown): Note | null {
  const row = db.prepare('SELECT * FROM notes WHERE id = ? AND deleted_at IS NULL').get(id(rawId)) as AnyRow | undefined;
  return row ? mapNote(db, row) : null;
}
function assertCourse(db: Database.Database, value: unknown): string | null {
  const courseId = optionalText(value, '과목', 200);
  if (courseId) assertLive(db, 'courses', courseId);
  return courseId;
}
function assertFolder(db: Database.Database, value: unknown): string | null {
  const folderId = optionalText(value, '폴더', 200);
  if (folderId) assertLive(db, 'note_folders', folderId);
  return folderId;
}
function setNoteTags(db: Database.Database, noteId: string, tags: string[]): void {
  const names = [...new Set(tags.map((t) => text(t, '태그', 100, true).trim()).filter(Boolean))].slice(0, MAX_TAGS);
  const tagIds: string[] = [];
  for (const name of names) {
    db.prepare('INSERT OR IGNORE INTO tags (id, name) VALUES (?, ?)').run(uuid(), name);
    const row = db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as { id: string };
    tagIds.push(row.id);
  }
  db.prepare('DELETE FROM note_tags WHERE note_id = ?').run(noteId);
  const insert = db.prepare('INSERT INTO note_tags (note_id, tag_id) VALUES (?, ?)');
  for (const tagId of tagIds) insert.run(noteId, tagId);
}
export function createNote(db: Database.Database, input: Record<string, unknown>): Note {
  const title = text(input.title, '노트 제목', 300);
  const contentMd = text(input.contentMd, '노트 내용', MAX_NOTE_BYTES);
  const courseId = assertCourse(db, input.courseId);
  const folderId = assertFolder(db, input.folderId);
  const tags = Array.isArray(input.tags) ? input.tags as string[] : [];
  const rowId = uuid();
  const ts = now();
  db.transaction(() => {
    db.prepare(`INSERT INTO notes (id, course_id, folder_id, title, content_md, bookmarked, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?)`).run(rowId, courseId, folderId, title, contentMd, ts, ts);
    if (tags.length) setNoteTags(db, rowId, tags);
  })();
  return getNote(db, rowId)!;
}
export function updateNote(db: Database.Database, rawId: unknown, input: Record<string, unknown>): void {
  const target = id(rawId);
  assertLive(db, 'notes', target);
  const fields: Record<string, unknown> = { updated_at: now() };
  if (input.title !== undefined) fields.title = text(input.title, '노트 제목', 300);
  if (input.contentMd !== undefined) fields.contentMd = text(input.contentMd, '노트 내용', MAX_NOTE_BYTES);
  if (input.courseId !== undefined) fields.course_id = assertCourse(db, input.courseId);
  if (input.folderId !== undefined) fields.folder_id = assertFolder(db, input.folderId);
  if (input.bookmarked !== undefined) fields.bookmarked = bool(input.bookmarked, '북마크') ? 1 : 0;
  const columnFor: Record<string, string> = { title: 'title', contentMd: 'content_md', course_id: 'course_id', folder_id: 'folder_id', bookmarked: 'bookmarked' };
  const runFields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) if (key !== 'updated_at') runFields[columnFor[key]] = value;
  db.transaction(() => {
    const keys = Object.keys(runFields);
    const assignments = [...keys.map((k) => `${k} = ?`), 'updated_at = ?'];
    db.prepare(`UPDATE notes SET ${assignments.join(', ')} WHERE id = ? AND deleted_at IS NULL`)
      .run(...keys.map((k) => runFields[k]), fields.updated_at, target);
    if (Array.isArray(input.tags)) setNoteTags(db, target, input.tags as string[]);
  })();
}
export function deleteNote(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE notes SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now(), now(), id(rawId));
}
export function restoreNote(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE notes SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL').run(now(), id(rawId));
}
export function listNoteTags(db: Database.Database): string[] {
  return (db.prepare('SELECT name FROM tags ORDER BY name').all() as { name: string }[]).map((r) => r.name);
}
/** FTS trigram(3자 이상) + 짧은 질의 instr 폴백. 원문은 노출하지 않고 주변 발췌만 반환한다. */
export function searchNotes(db: Database.Database, rawQuery: unknown, limit = 50): NoteSearchResult[] {
  const query = text(rawQuery, '검색어', 200, true).trim();
  const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);
  let rows: AnyRow[] = [];
  if (query.length >= 3) {
    const phrase = `"${query.replace(/"/g, '""')}"`;
    try {
      rows = db.prepare(`SELECT n.id, n.title, n.content_md, n.updated_at
        FROM notes_fts f JOIN notes n ON n.rowid = f.rowid
        WHERE notes_fts MATCH ? AND n.deleted_at IS NULL
        ORDER BY bm25(notes_fts) LIMIT ?`).all(phrase, cap) as AnyRow[];
    } catch {
      rows = [];
    }
  }
  if (rows.length === 0) {
    rows = db.prepare(`SELECT id, title, content_md, updated_at FROM notes
      WHERE deleted_at IS NULL AND (instr(lower(title), ?) > 0 OR instr(lower(content_md), ?) > 0)
      ORDER BY updated_at DESC LIMIT ?`).all(query.toLowerCase(), query.toLowerCase(), cap) as AnyRow[];
  }
  return rows.map((r) => {
    const content = s(r, 'content_md');
    const at = content.toLowerCase().indexOf(query.toLowerCase());
    const start = at < 0 ? 0 : Math.max(0, at - 30);
    const snippet = content.slice(start, start + 120).replace(/\s+/g, ' ').trim();
    return { id: s(r, 'id'), title: s(r, 'title'), snippet, updatedAt: s(r, 'updated_at') };
  });
}
export function exportNotesMarkdown(db: Database.Database): string {
  const notes = listNotes(db);
  return notes.map((n) => `# ${n.title || '제목 없음'}\n\n${n.contentMd}\n`).join('\n---\n\n');
}
/** MD 텍스트를 노트로 가져온다. 파일 경로/내용은 렌더러가 읽어 텍스트로만 전달한다. */
export function importNoteMarkdown(db: Database.Database, input: Record<string, unknown>): Note {
  const name = text(input.name, '파일 이름', 300, true);
  const content = text(input.contentMd, '가져올 내용', MAX_NOTE_BYTES, true);
  const title = name.replace(/\.md$/i, '').slice(0, 300) || '가져온 노트';
  return createNote(db, { title, contentMd: content, courseId: input.courseId ?? null, folderId: input.folderId ?? null });
}

// ---------- 오답노트 ----------
function causeTag(value: unknown): CauseTag | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !CAUSE_TAGS.includes(value as CauseTag)) {
    throw new UserFacingError('원인 태그가 올바르지 않습니다.');
  }
  return value as CauseTag;
}
export function listMistakes(db: Database.Database, filters: { courseId?: string | null; dueOnly?: boolean; includeDeleted?: boolean } = {}): Mistake[] {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (!filters.includeDeleted) clauses.push('deleted_at IS NULL');
  if (filters.courseId) { clauses.push('course_id = ?'); params.push(filters.courseId); }
  if (filters.dueOnly) { clauses.push('due_at IS NOT NULL AND due_at <= ? AND completed = 0'); params.push(now()); }
  const rows = db.prepare(`SELECT * FROM mistakes ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''} ORDER BY COALESCE(due_at, created_at) DESC LIMIT 1000`).all(...params) as AnyRow[];
  return rows.map((r) => mapMistake(db, r));
}
export function getMistake(db: Database.Database, rawId: unknown): Mistake | null {
  const row = db.prepare('SELECT * FROM mistakes WHERE id = ? AND deleted_at IS NULL').get(id(rawId)) as AnyRow | undefined;
  return row ? mapMistake(db, row) : null;
}
export function createMistake(db: Database.Database, input: Record<string, unknown>): Mistake {
  const courseId = optionalText(input.courseId, '과목', 200);
  if (courseId) assertLive(db, 'courses', courseId);
  const source = text(input.source, '출처', 20) || 'exam';
  if (!['exam', 'task', 'other'].includes(source)) throw new UserFacingError('출처가 올바르지 않습니다.');
  const problemMd = text(input.problemMd, '문제 내용', MAX_NOTE_BYTES, true);
  const created = new Date();
  const rowId = uuid();
  const ts = created.toISOString();
  db.prepare(`INSERT INTO mistakes
    (id, course_id, source, problem_md, user_answer_md, correct_answer_md, cause_tag,
     review_1d_at, review_3d_at, review_7d_at, review_30d_at, due_at, completed, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(
    rowId, courseId, source, problemMd,
    optionalText(input.userAnswerMd, '내 답', MAX_NOTE_BYTES),
    optionalText(input.correctAnswerMd, '정답/풀이', MAX_NOTE_BYTES),
    causeTag(input.causeTag),
    isoDay(created, 1), isoDay(created, 3), isoDay(created, 7), isoDay(created, 30),
    isoDay(created, 1), ts, ts,
  );
  return getMistake(db, rowId)!;
}
export function updateMistake(db: Database.Database, rawId: unknown, input: Record<string, unknown>): void {
  const target = id(rawId);
  assertLive(db, 'mistakes', target);
  const fields: Record<string, unknown> = {};
  if (input.problemMd !== undefined) fields.problem_md = text(input.problemMd, '문제 내용', MAX_NOTE_BYTES, true);
  if (input.userAnswerMd !== undefined) fields.user_answer_md = optionalText(input.userAnswerMd, '내 답', MAX_NOTE_BYTES);
  if (input.correctAnswerMd !== undefined) fields.correct_answer_md = optionalText(input.correctAnswerMd, '정답/풀이', MAX_NOTE_BYTES);
  if (input.causeTag !== undefined) fields.cause_tag = causeTag(input.causeTag);
  if (input.courseId !== undefined) {
    const courseId = optionalText(input.courseId, '과목', 200);
    if (courseId) assertLive(db, 'courses', courseId);
    fields.course_id = courseId;
  }
  const keys = Object.keys(fields);
  if (!keys.length) return;
  db.prepare(`UPDATE mistakes SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND deleted_at IS NULL`)
    .run(...keys.map((k) => fields[k]), now(), target);
}
export function deleteMistake(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE mistakes SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now(), now(), id(rawId));
}
export function restoreMistake(db: Database.Database, rawId: unknown): void {
  db.prepare('UPDATE mistakes SET deleted_at = NULL, updated_at = ? WHERE id = ? AND deleted_at IS NOT NULL').run(now(), id(rawId));
}
/** 복습 완료/다시 틀림: 다음 복습일을 원래 생성일 기준 1/3/7/30일 중 다음 단계로 진행한다. */
export function reviewMistake(db: Database.Database, rawId: unknown, input: Record<string, unknown> = {}): Mistake {
  const target = id(rawId);
  assertLive(db, 'mistakes', target);
  const row = db.prepare('SELECT * FROM mistakes WHERE id = ?').get(target) as AnyRow;
  const again = input.wrongAgain === undefined ? false : bool(input.wrongAgain, '다시 틀림');
  const reviewedAt = new Date();
  const created = new Date(s(row, 'created_at'));
  const schedule = [1, 3, 7, 30].map((d) => isoDay(created, d));
  const current = schedule.indexOf(ns(row, 'due_at') ?? '');
  const nextIndex = again ? 0 : Math.min(current + 1, schedule.length - 1);
  db.prepare(`UPDATE mistakes SET due_at = ?, last_reviewed_at = ?, completed = ?, wrong_again_count = wrong_again_count + ?,
    updated_at = ? WHERE id = ?`).run(
    again ? schedule[0] : schedule[nextIndex], reviewedAt.toISOString(), again ? 0 : 1,
    again ? 1 : 0, reviewedAt.toISOString(), target,
  );
  return getMistake(db, target)!;
}
export function addMistakeImage(db: Database.Database, rawId: unknown, input: Record<string, unknown>): MistakeAttachment {
  const target = id(rawId);
  assertLive(db, 'mistakes', target);
  const name = text(input.name, '이미지 이름', 300, true);
  const mime = text(input.mime, '이미지 형식', 100, true);
  if (!ALLOWED_MIME.has(mime)) throw new UserFacingError('지원하지 않는 이미지 형식입니다. (PNG/JPEG/WebP/GIF)');
  const base64 = text(input.dataBase64, '이미지 데이터', MAX_IMAGE_BYTES * 2, true).replace(/^data:[^;]+;base64,/, '');
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) throw new UserFacingError('이미지는 5MB 이하만 첨부할 수 있습니다.');
  const attachment = { id: uuid(), name, mime, size: buffer.length };
  db.prepare('INSERT INTO mistake_images (id, mistake_id, name, mime, size, data) VALUES (?, ?, ?, ?, ?, ?)')
    .run(attachment.id, target, name, mime, buffer.length, buffer);
  return attachment;
}
export function getMistakeImage(db: Database.Database, imageId: unknown): { mime: string; data: Buffer } {
  const row = db.prepare('SELECT mime, data FROM mistake_images WHERE id = ?').get(id(imageId)) as AnyRow | undefined;
  if (!row) throw new UserFacingError('이미지를 찾을 수 없습니다.');
  return { mime: s(row, 'mime'), data: row.data as Buffer };
}
export function removeMistakeImage(db: Database.Database, imageId: unknown): void {
  db.prepare('DELETE FROM mistake_images WHERE id = ?').run(id(imageId));
}

// ---------- 엔티티 연결 ----------
export function addLink(db: Database.Database, input: Record<string, unknown>): EntityLink {
  const fromKind = text(input.fromKind, '연결 출처 종류', 50, true) as EntityKind;
  const toKind = text(input.toKind, '연결 대상 종류', 50, true) as EntityKind;
  if (!KINDS.includes(fromKind) || !KINDS.includes(toKind)) throw new UserFacingError('연결 종류가 올바르지 않습니다.');
  const fromId = id(input.fromId, '연결 출처');
  const toId = id(input.toId, '연결 대상');
  assertEntity(db, fromKind, fromId);
  assertEntity(db, toKind, toId);
  if (fromKind === toKind && fromId === toId) throw new UserFacingError('자기 자신을 연결할 수 없습니다.');
  const link: EntityLink = { id: uuid(), fromKind, fromId, toKind, toId, createdAt: now() };
  db.prepare('INSERT OR IGNORE INTO links (id, from_kind, from_id, to_kind, to_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(link.id, fromKind, fromId, toKind, toId, link.createdAt);
  return link;
}
export function removeLink(db: Database.Database, rawId: unknown): void {
  db.prepare('DELETE FROM links WHERE id = ?').run(id(rawId));
}
export function listLinks(db: Database.Database, kind: unknown, target: unknown): EntityLink[] {
  const k = text(kind, '연결 종류', 50, true) as EntityKind;
  if (!KINDS.includes(k)) throw new UserFacingError('연결 종류가 올바르지 않습니다.');
  const t = id(target, '연결 대상');
  const rows = db.prepare(`SELECT * FROM links WHERE (from_kind = ? AND from_id = ?) OR (to_kind = ? AND to_id = ?)
    ORDER BY created_at DESC LIMIT 500`).all(k, t, k, t) as AnyRow[];
  return rows.map((r) => ({
    id: s(r, 'id'), fromKind: s(r, 'from_kind') as EntityKind, fromId: s(r, 'from_id'),
    toKind: s(r, 'to_kind') as EntityKind, toId: s(r, 'to_id'), createdAt: s(r, 'created_at'),
  }));
}

// ---------- 과목 진도 (실제 데이터에서만 계산) ----------
export function getCourseProgress(db: Database.Database, rawCourseId: unknown): CourseProgress {
  const courseId = id(rawCourseId, '과목');
  assertLive(db, 'courses', courseId);
  const count = (sql: string, ...params: unknown[]): number => Number((db.prepare(sql).get(...params) as AnyRow).n ?? 0);
  return {
    courseId,
    lecturesTotal: count('SELECT COUNT(*) AS n FROM lectures WHERE course_id = ? AND deleted_at IS NULL', courseId),
    lecturesWithMaterials: count('SELECT COUNT(DISTINCT l.id) AS n FROM lectures l JOIN materials m ON m.lecture_id = l.id WHERE l.course_id = ? AND l.deleted_at IS NULL AND m.deleted_at IS NULL', courseId),
    tasksTotal: count('SELECT COUNT(*) AS n FROM tasks WHERE course_id = ? AND deleted_at IS NULL', courseId),
    tasksDone: count('SELECT COUNT(*) AS n FROM tasks WHERE course_id = ? AND deleted_at IS NULL AND status = ?', courseId, 'done'),
    examsTotal: count('SELECT COUNT(*) AS n FROM exams WHERE course_id = ? AND deleted_at IS NULL', courseId),
    examPrepTotal: count('SELECT COUNT(*) AS n FROM exam_prep_items p JOIN exams e ON e.id = p.exam_id WHERE e.course_id = ? AND e.deleted_at IS NULL', courseId),
    examPrepDone: count('SELECT COUNT(*) AS n FROM exam_prep_items p JOIN exams e ON e.id = p.exam_id WHERE e.course_id = ? AND e.deleted_at IS NULL AND p.done = 1', courseId),
    mistakesTotal: count('SELECT COUNT(*) AS n FROM mistakes WHERE course_id = ? AND deleted_at IS NULL', courseId),
    mistakesDone: count('SELECT COUNT(*) AS n FROM mistakes WHERE course_id = ? AND deleted_at IS NULL AND completed = 1', courseId),
  };
}

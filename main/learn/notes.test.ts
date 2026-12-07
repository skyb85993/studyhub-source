/**
 * 노트/오답노트/연결 데이터 계층 테스트 (GOAL-5-3, 격리 DB).
 * - v8 → v9 마이그레이션과 레거시 노트/오답/링크 보존
 * - 노트 CRUD/자동 저장(재시작 영속)/검색/가져오기·내보내기/북마크/태그
 * - 오답 복습 일정(1/3/7/30)과 이미지 첨부 검증
 * - 엔티티 연결 왕복 + 과목 진도 실측
 * - 5,000노트 검색 지연 실측
 */
import { afterEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { CURRENT_SCHEMA_VERSION, MIGRATIONS } from '../db/migrations';
import { UserFacingError } from '../db/errors';
import { parseLearnInvoke } from '../../shared/learn';
import * as learn from './service';
import * as notes from './notes';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows 파일 잠금 허용 */ }
  }
});

function makeDb(schemaVersion = CURRENT_SCHEMA_VERSION) {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-notes-'));
  dirs.push(dir);
  const dbPath = join(dir, 'test.db');
  return { dbPath, backupDir: join(dir, 'backups'), schemaVersion };
}
async function openFixture(fixture: ReturnType<typeof makeDb>, migrations = MIGRATIONS) {
  return openDatabase({ path: fixture.dbPath, backupDir: fixture.backupDir, migrations });
}
function seedCourse(db: Database.Database) {
  const term = learn.createTerm(db, { name: '2026학년도 1학기' });
  return learn.createCourse(db, { termId: term.id, name: '선형대수학' });
}

describe('노트/오답노트 데이터 계층', () => {
  it('v8 → v9: 기존 노트/오답/링크를 보존하고 폴더·복습·이미지 컬럼을 추가한다', async () => {
    const fixture = makeDb();
    const db8 = await openFixture(fixture, MIGRATIONS.slice(0, 8));
    const course = seedCourse(db8);
    const legacyNoteId = 'legacy-note';
    db8.prepare(`INSERT INTO notes (id, course_id, title, content_md, created_at, updated_at)
      VALUES (?, ?, '레거시 노트', '고윳값 정리', ?, ?)`).run(legacyNoteId, course.id, new Date().toISOString(), new Date().toISOString());
    db8.prepare(`INSERT INTO mistakes (id, course_id, source, problem_md, created_at, updated_at)
      VALUES ('legacy-mistake', ?, 'exam', '2x2 행렬', ?, ?)`).run(course.id, new Date().toISOString(), new Date().toISOString());
    db8.prepare(`INSERT INTO links (id, from_kind, from_id, to_kind, to_id) VALUES ('legacy-link', 'note', 'legacy-note', 'course', ?)`).run(course.id);
    expect(db8.pragma('user_version', { simple: true })).toBe(8);
    db8.close();

    const db = await openFixture(fixture);
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    expect(notes.getNote(db, legacyNoteId)?.contentMd).toBe('고윳값 정리');
    expect(notes.getMistake(db, 'legacy-mistake')?.problemMd).toBe('2x2 행렬');
    expect(notes.listLinks(db, 'note', legacyNoteId)).toHaveLength(1);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='note_folders'").get()).toBeTruthy();
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    db.close();
  });

  it('노트 CRUD · 자동 저장 · 태그/북마크가 재시작 후에도 유지된다', async () => {
    const fixture = makeDb();
    const db = await openFixture(fixture);
    const course = seedCourse(db);
    const folder = notes.createFolder(db, { name: '강의 노트' });
    const note = notes.createNote(db, { title: '고윳값', contentMd: '초안', courseId: course.id, folderId: folder.id, tags: ['선대', '시험'] });
    expect(note.tags).toEqual(['선대', '시험']);
    notes.updateNote(db, note.id, { contentMd: '자동 저장됨', bookmarked: true, tags: ['선대'] });
    expect(notes.getNote(db, note.id)).toMatchObject({ contentMd: '자동 저장됨', bookmarked: true, tags: ['선대'], folderId: folder.id });
    expect(notes.listNotes(db, { bookmarked: true })).toHaveLength(1);
    expect(notes.searchNotes(db, '자동 저장').map((r) => r.id)).toContain(note.id);
    db.close();

    const reopened = await openFixture(fixture);
    expect(notes.getNote(reopened, note.id)).toMatchObject({ contentMd: '자동 저장됨', bookmarked: true });
    notes.deleteNote(reopened, note.id);
    expect(notes.getNote(reopened, note.id)).toBeNull();
    notes.restoreNote(reopened, note.id);
    expect(notes.getNote(reopened, note.id)).not.toBeNull();
    reopened.close();
  });

  it('가져오기/내보내기는 MD 텍스트만 처리하고 크기·이름을 검증한다', async () => {
    const fixture = makeDb();
    const db = await openFixture(fixture);
    const imported = notes.importNoteMarkdown(db, { name: '2주차.md', contentMd: '# 행렬\n고윳값' });
    expect(imported.title).toBe('2주차');
    expect(notes.exportNotesMarkdown(db)).toContain('# 행렬');
    expect(() => notes.importNoteMarkdown(db, { name: 'x.md', contentMd: 'a'.repeat(1024 * 1024 + 2) })).toThrow(UserFacingError);
    db.close();
  });

  it('오답 복습일은 생성일 기준 1/3/7/30일로 정확히 계산된다', async () => {
    const fixture = makeDb();
    const db = await openFixture(fixture);
    const mistake = notes.createMistake(db, { source: 'exam', problemMd: '문제', causeTag: 'concept' });
    const row = db.prepare('SELECT review_1d_at, review_3d_at, review_7d_at, review_30d_at, due_at FROM mistakes WHERE id = ?').get(mistake.id) as Record<string, string>;
    const created = new Date(mistake.createdAt).getTime();
    const day = 24 * 60 * 60 * 1000;
    for (const [key, days] of [['review_1d_at', 1], ['review_3d_at', 3], ['review_7d_at', 7], ['review_30d_at', 30]] as const) {
      expect(new Date(row[key]).getTime() - created).toBe(days * day);
    }
    expect(row.due_at).toBe(row.review_1d_at);
    const step1 = notes.reviewMistake(db, mistake.id);
    expect(step1.dueAt).toBe(row.review_3d_at);
    expect(step1.completed).toBe(true);
    const step2 = notes.reviewMistake(db, mistake.id, { wrongAgain: true });
    expect(step2.dueAt).toBe(row.review_1d_at);
    expect(step2.wrongAgainCount).toBe(1);
    db.close();
  });

  it('오답 이미지는 크기/형식을 검증하고 BLOB으로 저장·삭제된다', async () => {
    const fixture = makeDb();
    const db = await openFixture(fixture);
    const mistake = notes.createMistake(db, { problemMd: '사진 문제' });
    const image = notes.addMistakeImage(db, mistake.id, {
      name: '문제.png', mime: 'image/png', dataBase64: Buffer.from('png-bytes').toString('base64'),
    });
    expect(image.size).toBe(9);
    expect(notes.getMistake(db, mistake.id)?.attachments).toHaveLength(1);
    expect(notes.getMistakeImage(db, image.id).data.toString()).toBe('png-bytes');
    expect(() => notes.addMistakeImage(db, mistake.id, { name: 'x.exe', mime: 'application/octet-stream', dataBase64: 'AA==' })).toThrow(UserFacingError);
    notes.removeMistakeImage(db, image.id);
    expect(notes.getMistake(db, mistake.id)?.attachments).toHaveLength(0);
    db.close();
  });

  it('엔티티 연결 왕복과 과목 진도는 실제 데이터에서 계산된다', async () => {
    const fixture = makeDb();
    const db = await openFixture(fixture);
    const course = seedCourse(db);
    const note = notes.createNote(db, { title: '연결 노트', courseId: course.id });
    const task = learn.createTask(db, { title: '할 일', courseId: course.id });
    const link = notes.addLink(db, { fromKind: 'note', fromId: note.id, toKind: 'task', toId: task.id });
    expect(notes.listLinks(db, 'note', note.id)).toMatchObject([{ id: link.id }]);
    expect(notes.listLinks(db, 'task', task.id)).toMatchObject([{ id: link.id }]);
    expect(() => notes.addLink(db, { fromKind: 'note', fromId: note.id, toKind: 'task', toId: 'missing' })).toThrow(UserFacingError);
    notes.removeLink(db, link.id);
    expect(notes.listLinks(db, 'note', note.id)).toHaveLength(0);

    learn.setTaskStatus(db, task.id, 'done');
    const progress = notes.getCourseProgress(db, course.id);
    expect(progress.tasksTotal).toBe(1);
    expect(progress.tasksDone).toBe(1);
    expect(progress.lecturesTotal).toBe(0);
    db.close();
  });

  it('IPC 계약: 새 op이 화이트리스트에 있고 입력 envelope를 요구한다', () => {
    expect(parseLearnInvoke({ op: 'notes.create', payload: { input: { title: 'n' } } })).toMatchObject({ op: 'notes.create' });
    expect(() => parseLearnInvoke({ op: 'notes.create', payload: {} })).toThrow();
    expect(parseLearnInvoke({ op: 'notes.search', payload: { query: '고윳값' } })).toMatchObject({ op: 'notes.search' });
    expect(() => parseLearnInvoke({ op: 'notes.drop' })).toThrow();
  });

  it('5,000노트 검색 지연 실측 (목표 < 300ms)', async () => {
    const fixture = makeDb();
    const db = await openFixture(fixture);
    const insert = db.prepare(`INSERT INTO notes (id, title, content_md, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`);
    const ts = new Date().toISOString();
    db.transaction(() => {
      for (let i = 0; i < 5000; i += 1) {
        insert.run(`bench-${i}`, `노트 ${i}`, i === 4999 ? '찾고자 하는 고윳값 문장' : `일반 내용 ${i}`, ts, ts);
      }
    })();
    // FTS 외부 콘텐츠 트리거가 삽입분을 반영했는지 확인
    const started = performance.now();
    const found = notes.searchNotes(db, '고윳값', 10);
    const elapsed = performance.now() - started;
    expect(found.map((r) => r.id)).toContain('bench-4999');
    expect(elapsed).toBeLessThan(300);
    // 검증 증거로 실제 측정값을 파일에 남긴다 (테스트 로그는 vitest가 숨김).
    try {
      const { appendFileSync, mkdirSync } = await import('node:fs');
      mkdirSync('out', { recursive: true });
      appendFileSync('out/notes-search-benchmark.txt', `5000_NOTES_SEARCH_MS=${elapsed.toFixed(2)}\n`);
    } catch { /* 측정 파일 기록 실패는 테스트 실패로 처리하지 않는다 */ }
    db.close();
  }, 30000);
});

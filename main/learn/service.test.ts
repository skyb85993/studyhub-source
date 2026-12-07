/**
 * 학습 관리 데이터 계층 테스트 (GOAL-5-1, 격리 DB).
 * - v6 → v7 마이그레이션(할 일 status + 시험 준비 체크리스트) + 레거시 데이터 보존
 * - 학기/과목/강의/과제/시험 CRUD, 소프트 삭제·복원·30일 보존
 * - 소유권 검증(다른 과목의 강의, 삭제된 부모의 자식)
 * - 인덱스 파일 연결은 승인된 루트 containment만 허용
 * - IPC op 화이트리스트 검증
 * - 재오픈(재시작) 영속성
 * - 1,000 과제 / 300 시험 한정 픽스처 성능 실측
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { MIGRATIONS, CURRENT_SCHEMA_VERSION } from '../db/migrations';
import { UserFacingError } from '../db/errors';
import { isLearnOperation, parseLearnInvoke } from '../../shared/learn';
import * as learn from './service';

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeDb() {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-learn-'));
  dirs.push(dir);
  return { dbPath: join(dir, 'test.db'), backupDir: join(dir, 'backups') };
}

async function open(path: string, backupDir: string, migrations = MIGRATIONS) {
  return openDatabase({ path, backupDir, migrations });
}

/** 수업 코스를 하나 만들어 반환한다. */
function seedTermCourse(db: Database.Database) {
  const term = learn.createTerm(db, { name: '2026학년도 1학기' });
  const course = learn.createCourse(db, { termId: term.id, name: '자료구조', color: '#6366f1', icon: '📘' });
  return { term, course };
}

describe('학습 관리 데이터 계층', () => {
  it('v6 → v7 마이그레이션: status 컬럼/체크리스트 추가와 레거시 데이터 보존', async () => {
    const { dbPath, backupDir } = makeDb();
    // v6까지 열어 할 일 한 개를 남긴다
    const db6 = await open(dbPath, backupDir, MIGRATIONS.slice(0, 6));
    const term = learn.createTerm(db6, { name: '2026학년도 1학기' });
    const course = learn.createCourse(db6, { termId: term.id, name: '자료구조' });
    // 레거시(v6) 스키마: status 컬럼이 아직 없으므로 원시 SQL로 삽입한다
    db6.prepare(
      `INSERT INTO tasks (id, course_id, title, priority, due_at, recurrence, created_at, updated_at)
       VALUES ('legacy-task', ?, '레거시 과제', 'high', '2026-12-01T09:00:00.000Z', 'none', ?, ?)`,
    ).run(course.id, new Date().toISOString(), new Date().toISOString());
    expect(db6.pragma('user_version', { simple: true })).toBe(6);
    expect(() => db6.prepare('SELECT status FROM tasks').all()).toThrow();
    db6.close();

    const db = await open(dbPath, backupDir);
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    const tasks = learn.listTasks(db, { courseId: course.id });
    expect(tasks).toHaveLength(1);
    expect(tasks[0].title).toBe('레거시 과제');
    // v7 기본값
    expect(tasks[0].status).toBe('todo');
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='exam_prep_items'").get()).toBeTruthy();
    // integrity
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    db.close();
  });

  it('학기/과목/강의 CRUD와 보관(archive) + 색상/아이콘 저장', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const { term, course } = seedTermCourse(db);

    expect(course.color).toBe('#6366f1');
    expect(course.icon).toBe('📘');
    learn.updateTerm(db, term.id, { name: '2026학년도 2학기' });
    learn.updateCourse(db, course.id, { name: '알고리즘', color: '#0ea5e9', icon: '📗', instructor: '김교수' });
    learn.updateCourse(db, course.id, { archived: true });

    const lecture = learn.createLecture(db, { courseId: course.id, title: '정렬 알고리즘', week: 3 });
    learn.updateLecture(db, lecture.id, { title: '정렬 알고리즘 심화', week: 4 });

    const courses = learn.listCourses(db, { includeArchived: true });
    expect(courses).toHaveLength(1);
    expect(courses[0].archived).toBe(true);
    expect(learn.listCourses(db)).toHaveLength(0); // 보관 과목은 기본에서 제외

    const lectures = learn.listLectures(db, { courseId: course.id });
    expect(lectures[0].title).toBe('정렬 알고리즘 심화');
    expect(lectures[0].week).toBe(4);

    learn.deleteLecture(db, lecture.id);
    expect(learn.listLectures(db, { courseId: course.id })).toHaveLength(0);
    learn.restoreLecture(db, lecture.id);
    expect(learn.listLectures(db, { courseId: course.id })).toHaveLength(1);
    db.close();
  });

  it('과목 삭제 시 자식 강의/자료 소프트 삭제, 복원 시 함께 복원', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const { course } = seedTermCourse(db);
    const lecture = learn.createLecture(db, { courseId: course.id, title: '강의 1' });

    learn.deleteCourse(db, course.id);
    expect(learn.listCourses(db, { includeArchived: true })).toHaveLength(0);
    expect(learn.listLectures(db, { courseId: course.id })).toHaveLength(0);

    learn.restoreCourse(db, course.id);
    expect(learn.listCourses(db, { includeArchived: true })).toHaveLength(1);
    expect(learn.listLectures(db, { courseId: course.id })).toHaveLength(1);
    expect(learn.listLectures(db, { courseId: course.id })[0].id).toBe(lecture.id);
    db.close();
  });

  it('과제 CRUD, 우선순위/마감/반복/상태 + 서브태스크 진행률', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const { course } = seedTermCourse(db);

    const task = learn.createTask(db, {
      title: '레포트 제출', courseId: course.id, priority: 'high',
      dueAt: '2026-12-15T23:59:00.000Z', recurrence: 'weekly',
    });
    expect(task.priority).toBe('high');
    expect(task.status).toBe('todo');
    expect(task.recurrence).toBe('weekly');

    const s1 = learn.createSubtask(db, { taskId: task.id, title: '자료 수집' });
    learn.createSubtask(db, { taskId: task.id, title: '초안 작성' });
    learn.toggleSubtask(db, s1.id);

    const detail = learn.getTaskDetail(db, task.id)!;
    expect(detail.subtasks).toHaveLength(2);
    expect(detail.subtasks[0].done).toBe(true);
    expect(detail.subtasks[1].done).toBe(false);

    const done = learn.setTaskStatus(db, task.id, 'done')!;
    expect(done.status).toBe('done');
    expect(done.completedAt).not.toBeNull();

    learn.updateTask(db, task.id, { title: '레포트 최종 제출', priority: 'low', dueAt: null });
    const updated = learn.getTaskDetail(db, task.id)!.task;
    expect(updated.title).toBe('레포트 최종 제출');
    expect(updated.priority).toBe('low');
    expect(updated.dueAt).toBeNull();

    // 토글: done → todo
    const toggled = learn.toggleTaskComplete(db, task.id)!;
    expect(toggled.status).toBe('todo');
    expect(toggled.completedAt).toBeNull();

    learn.deleteTask(db, task.id);
    expect(learn.listTasks(db, { includeDeleted: true })).toHaveLength(1);
    expect(learn.listTasks(db)).toHaveLength(0);
    learn.restoreTask(db, task.id);
    expect(learn.listTasks(db)).toHaveLength(1);
    db.close();
  });

  it('스마트 뷰(오늘/예정/기한 초과)와 필터/정렬', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const { course } = seedTermCourse(db);
    const today = new Date();
    const isoDay = (d: Date) => d.toISOString();
    learn.createTask(db, { title: '오늘 마감', courseId: course.id, dueAt: isoDay(today) });
    const past = new Date(today.getTime() - 3 * 86_400_000);
    learn.createTask(db, { title: '기한 초과', courseId: course.id, dueAt: isoDay(past) });
    const future = new Date(today.getTime() + 3 * 86_400_000);
    learn.createTask(db, { title: '다가오는', courseId: course.id, dueAt: isoDay(future) });

    const todayTasks = learn.listTasks(db, { view: 'today' });
    expect(todayTasks.map((t) => t.title)).toContain('오늘 마감');
    const overdue = learn.listTasks(db, { view: 'overdue' });
    expect(overdue.map((t) => t.title)).toContain('기한 초과');
    expect(overdue.map((t) => t.title)).not.toContain('다가오는');
    const upcoming = learn.listTasks(db, { view: 'upcoming' });
    expect(upcoming.map((t) => t.title)).toContain('다가오는');

    learn.createTask(db, { title: '긴급 과제', courseId: course.id, priority: 'high' });
    learn.createTask(db, { title: '보통 과제', courseId: course.id, priority: 'normal' });
    const highOnly = learn.listTasks(db, { priority: 'high' });
    expect(highOnly).toHaveLength(1);
    expect(highOnly[0].title).toBe('긴급 과제');

    const byPriority = learn.listTasks(db, { sort: 'priority' });
    expect(byPriority[0].priority).toBe('high');
    db.close();
  });

  it('시험 CRUD, 강의 연결 범위/텍스트 범위, 준비 체크리스트와 소유권 검증', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const { term, course } = seedTermCourse(db);
    const otherCourse = learn.createCourse(db, { termId: term.id, name: '운영체제' });
    const otherLecture = learn.createLecture(db, { courseId: otherCourse.id, title: '프로세스' });
    const lecture = learn.createLecture(db, { courseId: course.id, title: '트리' });

    const exam = learn.createExam(db, {
      courseId: course.id, title: '중간고사',
      heldAt: '2026-12-20T10:00:00.000Z', place: '본관 301호', weightPct: 40,
      scopes: [{ label: '1~4강', lectureId: lecture.id }, { label: '부록 A', content: 'B+ 트리' }],
      prep: [{ title: '노트 복습' }, { title: '문제 풀이' }],
    });
    const detail = learn.getExamDetail(db, exam.id)!;
    expect(detail.scopes).toHaveLength(2);
    expect(detail.prep).toHaveLength(2);
    expect(detail.prep[0].done).toBe(false);

    // 소유권: 다른 과목의 강의는 범위로 연결할 수 없다
    expect(() => learn.createExamScope(db, { examId: exam.id, label: '잘못된 연결', lectureId: otherLecture.id }))
      .toThrow(UserFacingError);

    // 정상: 같은 과목 강의 연결
    const scope = learn.createExamScope(db, { examId: exam.id, label: '5강', lectureId: lecture.id });
    expect(scope.lectureId).toBe(lecture.id);

    const prep = detail.prep[0];
    learn.toggleExamPrep(db, prep.id);
    expect(learn.listExamPrep(db, exam.id)[0].done).toBe(true);

    learn.updateExam(db, exam.id, { title: '기말고사', place: null });
    expect(learn.getExamDetail(db, exam.id)!.exam.title).toBe('기말고사');

    // 삭제된 부모의 자식 조작 거부
    learn.deleteExam(db, exam.id);
    expect(() => learn.toggleExamPrep(db, prep.id)).toThrow(UserFacingError);
    expect(() => learn.createExamScope(db, { examId: exam.id, label: 'X' })).toThrow(UserFacingError);

    learn.restoreExam(db, exam.id);
    expect(learn.listExams(db)).toHaveLength(1);
    db.close();
  });

  it('인덱스 파일 연결은 승인된 루트 안의 파일만 허용한다', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const { course } = seedTermCourse(db);

    db.prepare("INSERT INTO indexed_roots (id, path, path_key, display_name, status) VALUES ('root-1', 'C:\\강의자료', 'c:\\강의자료', '강의자료', 'idle')").run();
    db.prepare(`INSERT INTO indexed_files (root_id, path, path_key, name, ext, kind, size, mtime_ms, status)
      VALUES ('root-1', 'C:\\강의자료\\자료구조.pdf', 'c:\\강의자료\\자료구조.pdf', '자료구조.pdf', '.pdf', 'document', 100, 1750000000000, 'ok')`).run();
    db.prepare(`INSERT INTO indexed_files (root_id, path, path_key, name, ext, kind, size, mtime_ms, status)
      VALUES ('root-1', 'C:\\외부\\탈출.pdf', 'c:\\외부\\탈출.pdf', '탈출.pdf', '.pdf', 'document', 100, 1750000000000, 'ok')`).run();

    const material = learn.createMaterial(db, { courseId: course.id, fileId: 1 });
    expect(material.filePath).toBe('C:\\강의자료\\자료구조.pdf');
    expect(material.title).toBe('자료구조.pdf');

    // 루트 밖 파일(루트 경로와 무관한 root_path_key가 아닌 파일)은 거부된다
    expect(() => learn.createMaterial(db, { courseId: course.id, fileId: 2 })).toThrow(UserFacingError);
    // 존재하지 않는 파일 id도 거부
    expect(() => learn.createMaterial(db, { courseId: course.id, fileId: 9999 })).toThrow(UserFacingError);

    expect(learn.listMaterials(db, { courseId: course.id })).toHaveLength(1);
    learn.deleteMaterial(db, material.id);
    expect(learn.listMaterials(db, { courseId: course.id })).toHaveLength(0);
    db.close();
  });

  it('IPC op 화이트리스트: 허용 op만 통과하고 잘못된 요청은 거부한다', () => {
    expect(isLearnOperation('terms.create')).toBe(true);
    expect(isLearnOperation('tasks.toggle')).toBe(true);
    expect(isLearnOperation('terms.drop')).toBe(false);
    expect(isLearnOperation('sql.query')).toBe(false);
    expect(isLearnOperation(123)).toBe(false);

    expect(parseLearnInvoke({ op: 'terms.list', payload: { a: 1 } })).toEqual({ op: 'terms.list', payload: { a: 1 } });
    expect(() => parseLearnInvoke({ op: 'evil.op' })).toThrow();
    expect(() => parseLearnInvoke('not-an-object')).toThrow();
    // 입력 op은 payload.input 객체가 필수 — 잘못된 envelope는 경계에서 거부한다
    expect(() => parseLearnInvoke({ op: 'terms.create', payload: { input: { name: '학기' } } })).not.toThrow();
    expect(() => parseLearnInvoke({ op: 'terms.create', payload: { name: '학기' } })).toThrow();
    expect(() => parseLearnInvoke({ op: 'tasks.create' })).toThrow();
  });

  it('30일이 지난 소프트 삭제 항목만 영구 삭제한다', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const { course } = seedTermCourse(db);
    const doomed = learn.createTask(db, { title: '지울 과제', courseId: course.id });
    learn.deleteTask(db, doomed.id);
    // 보존 기간(30일)이 지난 것처럼 참조 시점을 미래로 넘겨 정리한다
    const counts = learn.purgeExpired(db, Date.now() + 31 * 24 * 60 * 60 * 1000);
    expect(counts.tasks).toBe(1);
    // 보존 기간이 지나지 않은 삭제는 남는다
    const fresh = learn.createTask(db, { title: '방금 삭제한 과제', courseId: course.id });
    learn.deleteTask(db, fresh.id);
    const later = learn.purgeExpired(db, Date.now() + 1000);
    expect(later.tasks).toBe(0);
    expect(learn.listTasks(db, { includeDeleted: true })).toHaveLength(1);
    db.close();
  });

  it('재오픈 후에도 학습 데이터가 유지된다', async () => {
    const { dbPath, backupDir } = makeDb();
    const db1 = await open(dbPath, backupDir);
    const { course } = seedTermCourse(db1);
    learn.createLecture(db1, { courseId: course.id, title: '강의 A' });
    learn.createTask(db1, { title: '지속 과제', courseId: course.id });
    db1.close();

    const db2 = await open(dbPath, backupDir);
    expect(learn.listTerms(db2).map((t) => t.name)).toContain('2026학년도 1학기');
    expect(learn.listCourses(db2).map((c) => c.id)).toContain(course.id);
    expect(learn.listLectures(db2, { courseId: course.id })).toHaveLength(1);
    expect(learn.listTasks(db2).map((t) => t.title)).toContain('지속 과제');
    db2.close();
  });

  it('1,000 과제 / 300 시험 한정 픽스처 성능 실측', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const { course } = seedTermCourse(db);
    const taskId = course.id;
    const nowIso = new Date().toISOString();
    const baseDue = Date.parse('2026-12-01T09:00:00.000Z');

    // bounded fixture: 직접 SQL 트랜잭션으로 1,000 과제 + 300 시험 생성
    db.transaction(() => {
      const insertTask = db.prepare(
        `INSERT INTO tasks (id, course_id, title, priority, status, due_at, recurrence, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'todo', ?, 'none', ?, ?)`,
      );
      for (let i = 0; i < 1000; i += 1) {
        insertTask.run(`task-${i}`, taskId, `과제 ${i}`, i % 2 === 0 ? 'high' : 'normal', new Date(baseDue + i * 60_000).toISOString(), nowIso, nowIso);
      }
      const insertExam = db.prepare(
        `INSERT INTO exams (id, course_id, title, held_at, place, weight_pct, created_at, updated_at)
         VALUES (?, ?, ?, ?, '시험장', 30, ?, ?)`,
      );
      for (let i = 0; i < 300; i += 1) {
        insertExam.run(`exam-${i}`, taskId, `시험 ${i}`, new Date(baseDue + i * 86_400_000).toISOString(), nowIso, nowIso);
      }
    })();

    const measure = (fn: () => unknown): number => {
      const start = performance.now();
      fn();
      return performance.now() - start;
    };

    const listMs = measure(() => learn.listTasks(db, { limit: 5000 }));
    const examListMs = measure(() => learn.listExams(db, { limit: 5000 }));
    const toggleMs = measure(() => learn.setTaskStatus(db, 'task-0', 'done'));
    const createMs = measure(() => learn.createTask(db, { title: '신규 과제', courseId: taskId }));
    const viewMs = measure(() => learn.listTasks(db, { view: 'overdue', limit: 5000 }));

    // 성능 목표: 목록 조회는 프레임 예산(16ms) 수준, 토글 < 50ms
    console.log(`[perf] 1000 tasks: list=${listMs.toFixed(2)}ms examList=${examListMs.toFixed(2)}ms toggle=${toggleMs.toFixed(2)}ms create=${createMs.toFixed(2)}ms view=${viewMs.toFixed(2)}ms`);
    expect(learn.listTasks(db, { limit: 5000 })).toHaveLength(1001);
    expect(listMs).toBeLessThan(60);
    expect(toggleMs).toBeLessThan(50);
    expect(viewMs).toBeLessThan(60);
    db.close();
  });
});

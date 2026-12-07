/**
 * 대시보드 실데이터 집계 테스트 (GOAL-5-4, 격리 DB).
 * 실제 counts/기한 초과/D-day/진도/보관 과목/빈 데이터/중복 제거/웜 로딩 지연을 검증한다.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { getDashboardSnapshot } from './service';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows 잠금 허용 */ }
  }
});
async function makeDb() {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-dashboard-'));
  dirs.push(dir);
  return openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups') });
}
const at = (dayOffset: number, hour = 12) => {
  const d = new Date('2026-06-15T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + dayOffset);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};
const REFERENCE = new Date('2026-06-15T12:00:00Z');

describe('대시보드 실데이터 집계', () => {
  it('빈 DB에서는 가짜 수치 없이 빈 상태를 반환한다', async () => {
    const db = await makeDb();
    const snap = getDashboardSnapshot(db, REFERENCE);
    expect(snap.tasks).toMatchObject({ today: [], upcoming: [], overdue: [] });
    expect(snap.exams).toMatchObject({ upcoming: [], pastCount: 0 });
    expect(snap.events).toEqual([]);
    expect(snap.progress).toEqual([]);
    expect(snap.recent).toMatchObject({ notes: [], documents: [] });
    expect(snap.counts).toEqual({ todayTasks: 0, overdueTasks: 0, upcomingExams: 0, eventsThisWeek: 0 });
    db.close();
  });

  it('오늘/예정/기한 초과/완료/반복 과제를 실제 날짜와 과목 정보로 분류한다', async () => {
    const db = await makeDb();
    db.prepare("INSERT INTO terms (id, name) VALUES ('t', '학기')").run();
    db.prepare("INSERT INTO courses (id, term_id, name, color) VALUES ('c', 't', '자료구조', '#123456')").run();
    const insert = db.prepare(`INSERT INTO tasks (id, course_id, title, priority, status, due_at, recurrence, created_at, updated_at)
      VALUES (?, 'c', ?, 'high', 'todo', ?, ?, ?, ?)`);
    insert.run('today', '오늘 마감', at(0, 10), 'none', at(-5), at(-5));
    insert.run('soon', '내일 마감', at(1, 9), 'none', at(-5), at(-5));
    insert.run('late', '지난 마감', at(-2), 'none', at(-5), at(-5));
    insert.run('done', '완료한 일', at(0, 11), 'none', at(-5), at(-5));
    db.prepare("UPDATE tasks SET status = 'done' WHERE id = 'done'").run();
    insert.run('repeat', '매일 반복', at(-3, 15), 'daily', at(-5), at(-5));

    const snap = getDashboardSnapshot(db, REFERENCE);
    expect(snap.tasks.today.map((t) => t.id)).toContain('today');
    expect(snap.tasks.today.map((t) => t.id)).toContain('repeat');
    expect(snap.tasks.today.find((t) => t.id === 'today')).toMatchObject({
      courseName: '자료구조', priority: 'high', status: 'todo',
    });
    expect(snap.tasks.upcoming.map((t) => t.id)).toContain('soon');
    expect(snap.tasks.overdue.map((t) => t.id)).toEqual(['late']);
    expect(snap.tasks.today.concat(snap.tasks.upcoming, snap.tasks.overdue).map((t) => t.id)).not.toContain('done');
    expect(snap.counts).toMatchObject({ todayTasks: snap.tasks.today.length, overdueTasks: 1 });
    db.close();
  });

  it('시험 D-day와 준비 진행률을 계산하고 지난 시험을 별도로 처리한다', async () => {
    const db = await makeDb();
    db.prepare("INSERT INTO terms (id, name) VALUES ('t', '학기')").run();
    db.prepare("INSERT INTO courses (id, term_id, name) VALUES ('c', 't', '선형대수')").run();
    db.prepare("INSERT INTO exams (id, course_id, title, held_at, created_at, updated_at) VALUES ('future', 'c', '중간고사', ?, ?, ?)")
      .run(at(2), at(-10), at(-10));
    db.prepare("INSERT INTO exams (id, course_id, title, held_at, created_at, updated_at) VALUES ('past', 'c', '지난 시험', ?, ?, ?)")
      .run(at(-1), at(-10), at(-10));
    db.prepare("INSERT INTO exam_prep_items (id, exam_id, title, done) VALUES ('p1', 'future', '복습', 1)").run();
    db.prepare("INSERT INTO exam_prep_items (id, exam_id, title, done) VALUES ('p2', 'future', '문제풀이', 0)").run();

    const snap = getDashboardSnapshot(db, REFERENCE);
    expect(snap.exams.upcoming).toHaveLength(1);
    expect(snap.exams.upcoming[0]).toMatchObject({ id: 'future', dDay: 2, courseName: '선형대수', prepDone: 1, prepTotal: 2 });
    expect(snap.exams.pastCount).toBe(1);
    expect(snap.counts.upcomingExams).toBe(1);
    db.close();
  });

  it('로컬 일정·과제 마감·시험을 중복 없이 통합하고 반복 규칙을 적용한다', async () => {
    const db = await makeDb();
    db.prepare("INSERT INTO terms (id, name) VALUES ('t', '학기')").run();
    db.prepare("INSERT INTO courses (id, term_id, name) VALUES ('c', 't', '과목')").run();
    db.prepare("INSERT INTO calendar_events (id, source, title, starts_at, all_day, created_at, updated_at) VALUES ('e1', 'local', '스터디', ?, 0, ?, ?)")
      .run(at(1, 14), at(-5), at(-5));
    db.prepare(`INSERT INTO tasks (id, course_id, title, priority, status, due_at, recurrence, created_at, updated_at)
      VALUES ('t1', 'c', '마감', 'normal', 'todo', ?, 'none', ?, ?)`).run(at(1, 10), at(-5), at(-5));
    db.prepare("INSERT INTO exams (id, course_id, title, held_at, created_at, updated_at) VALUES ('x1', 'c', '퀴즈', ?, ?, ?)")
      .run(at(2), at(-5), at(-5));

    const snap = getDashboardSnapshot(db, REFERENCE);
    expect(snap.events.map((e) => e.key).sort()).toEqual(['event-e1', 'exam-x1', `task-t1-${at(1, 10)}`].sort());
    expect(snap.events.every((e) => e.kind === 'event' || e.kind === 'task' || e.kind === 'exam')).toBe(true);
    expect(snap.counts.eventsThisWeek).toBe(3);
    db.close();
  });

  it('활성 과목 진도만 집계하고 보관·삭제 과목/자식은 제외한다', async () => {
    const db = await makeDb();
    db.prepare("INSERT INTO terms (id, name) VALUES ('t', '학기')").run();
    db.prepare("INSERT INTO courses (id, term_id, name) VALUES ('active', 't', '활성'), ('archived', 't', '보관')").run();
    db.prepare("UPDATE courses SET archived = 1 WHERE id = 'archived'").run();
    db.prepare("INSERT INTO lectures (id, course_id, title, created_at, updated_at) VALUES ('l1', 'active', '1강', ?, ?)").run(at(-9), at(-9));
    db.prepare("INSERT INTO materials (id, course_id, lecture_id, title, created_at, updated_at) VALUES ('m1', 'active', 'l1', '자료', ?, ?)").run(at(-8), at(-8));
    db.prepare(`INSERT INTO tasks (id, course_id, title, priority, status, created_at, updated_at)
      VALUES ('task1', 'active', '과제', 'normal', 'done', ?, ?)`).run(at(-8), at(-8));
    db.prepare(`INSERT INTO tasks (id, course_id, title, priority, status, created_at, updated_at, deleted_at)
      VALUES ('task2', 'active', '삭제된 과제', 'normal', 'done', ?, ?, ?)`).run(at(-8), at(-8), at(-1));
    db.prepare("INSERT INTO exams (id, course_id, title, held_at, created_at, updated_at) VALUES ('e', 'active', '시험', ?, ?, ?)")
      .run(at(5), at(-8), at(-8));
    db.prepare("INSERT INTO exam_prep_items (id, exam_id, title, done) VALUES ('p', 'e', '준비', 1)").run();
    db.prepare("INSERT INTO mistakes (id, course_id, source, problem_md, completed, created_at, updated_at) VALUES ('m', 'active', 'exam', '오답', 1, ?, ?)")
      .run(at(-8), at(-8));

    const snap = getDashboardSnapshot(db, REFERENCE);
    expect(snap.progress).toHaveLength(1);
    expect(snap.progress[0]).toMatchObject({
      courseId: 'active', lecturesWithMaterials: 1, tasksTotal: 1, tasksDone: 1,
      examPrepDone: 1, examPrepTotal: 1, mistakesDone: 1, mistakesTotal: 1,
    });
    db.close();
  });

  it('최근 노트/문서는 실제 최신순으로 제한 개수만 반환한다', async () => {
    const db = await makeDb();
    for (let i = 0; i < 7; i += 1) {
      db.prepare("INSERT INTO notes (id, title, content_md, created_at, updated_at) VALUES (?, ?, '', ?, ?)")
        .run(`n${i}`, `노트${i}`, at(-i), at(-i));
    }
    db.prepare("INSERT INTO indexed_roots (id, path, path_key, display_name) VALUES ('r', 'C:/docs', 'c:/docs', 'docs')").run();
    db.prepare(`INSERT INTO indexed_files (root_id, path, path_key, name, ext, size, mtime_ms, name_key, chosung_key, path_search_key)
      VALUES ('r', 'C:/docs/a.pdf', 'c:/docs/a.pdf', 'a.pdf', '.pdf', 100, 1, '', '', '')`).run();
    db.prepare("INSERT INTO recent_documents (file_id, ordinal, opened_at) VALUES (1, 3, ?)").run(at(0));

    const snap = getDashboardSnapshot(db, REFERENCE);
    expect(snap.recent.notes.map((n) => n.id)).toEqual(['n0', 'n1', 'n2', 'n3', 'n4']);
    expect(snap.recent.documents).toMatchObject([{ fileId: 1, name: 'a.pdf', ordinal: 3 }]);
    db.close();
  });

  it('웜 로딩 지연 실측 (목표 < 50ms)', async () => {
    const db = await makeDb();
    db.prepare("INSERT INTO terms (id, name) VALUES ('t', '학기')").run();
    const insertCourse = db.prepare("INSERT INTO courses (id, term_id, name) VALUES (?, 't', ?)");
    const insertTask = db.prepare(`INSERT INTO tasks (id, course_id, title, priority, status, due_at, created_at, updated_at)
      VALUES (?, ?, '과제', 'normal', 'todo', ?, ?, ?)`);
    const insertNote = db.prepare("INSERT INTO notes (id, title, content_md, created_at, updated_at) VALUES (?, ?, '내용', ?, ?)");
    db.transaction(() => {
      for (let i = 0; i < 100; i += 1) {
        insertCourse.run(`c${i}`, `과목${i}`);
        for (let j = 0; j < 10; j += 1) insertTask.run(`t${i}-${j}`, `c${i}`, at(1), at(-1), at(-1));
      }
      for (let i = 0; i < 5000; i += 1) insertNote.run(`n${i}`, `노트${i}`, at(-1), at(-1));
    })();
    // 웜업 2회 후 5회 측정
    getDashboardSnapshot(db, REFERENCE);
    getDashboardSnapshot(db, REFERENCE);
    const samples: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const start = performance.now();
      const snap = getDashboardSnapshot(db, REFERENCE);
      samples.push(performance.now() - start);
      expect(snap.tasks.upcoming.length).toBeGreaterThan(0);
    }
    const median = samples.sort((a, b) => a - b)[2];
    try {
      const { appendFileSync, mkdirSync } = await import('node:fs');
      mkdirSync('out', { recursive: true });
      appendFileSync('out/dashboard-benchmark.txt', `WARM_DASHBOARD_MS=${median.toFixed(2)} samples=${samples.map((s) => s.toFixed(2)).join(',')}\n`);
    } catch { /* 측정 로그 실패는 무시 */ }
    expect(median).toBeLessThan(50);
    db.close();
  }, 30000);
});

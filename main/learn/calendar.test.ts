/**
 * 캘린더 이벤트 데이터 계층 테스트 (GOAL-5-2, 격리 DB).
 * - v7 → v8 마이그레이션: 기존 calendar_events 재사용 + 부가 컬럼, tasks/exams remind_minutes
 * - 로컬 이벤트 CRUD, 범위 겹침 조회, 날짜 검증, 소프트 삭제/복원
 * - 리마인더 시점 계산(과제/시험/이벤트)
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { MIGRATIONS, CURRENT_SCHEMA_VERSION } from '../db/migrations';
import { UserFacingError } from '../db/errors';
import * as learn from './service';
import { computeDueReminders } from '../calendar/reminder';
import { parseLearnInvoke } from '../../shared/learn';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows file lock tolerance */ }
  }
});

function makeDb() {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-cal-'));
  dirs.push(dir);
  return { dbPath: join(dir, 'test.db'), backupDir: join(dir, 'backups') };
}
async function open(path: string, backupDir: string, migrations = MIGRATIONS) {
  return openDatabase({ path, backupDir, migrations });
}

describe('캘린더 이벤트 데이터 계층', () => {
  it('v7 → v8 마이그레이션: 기존 calendar_events 재사용 + 부가 컬럼 추가', async () => {
    const { dbPath, backupDir } = makeDb();
    // v7까지 열어 레거시 캘린더 이벤트를 남긴다 (v1 테이블 재사용 확인)
    const db7 = await open(dbPath, backupDir, MIGRATIONS.slice(0, 7));
    db7.prepare(
      `INSERT INTO calendar_events (id, source, title, starts_at, ends_at, all_day, created_at, updated_at)
       VALUES ('legacy-ev', 'local', '레거시 일정', '2026-12-01T09:00:00.000Z', '2026-12-01T10:00:00.000Z', 0, ?, ?)`,
    ).run(new Date().toISOString(), new Date().toISOString());
    expect(db7.pragma('user_version', { simple: true })).toBe(7);
    expect(() => db7.prepare('SELECT remind_minutes FROM calendar_events').all()).toThrow();
    db7.close();

    const db = await open(dbPath, backupDir);
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    const events = learn.listCalendarEvents(db);
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe('레거시 일정');
    expect(events[0].remindMinutes).toBe(0);
    expect(events[0].startsAt).toBe('2026-12-01T09:00:00.000Z');
    // tasks/exams remind_minutes 컬럼 존재
    expect(db.prepare('SELECT remind_minutes FROM tasks LIMIT 1').all()).toBeDefined();
    expect(db.prepare('SELECT remind_minutes FROM exams LIMIT 1').all()).toBeDefined();
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    db.close();
  });

  it('로컬 이벤트 CRUD + 범위 겹침 조회 + 소프트 삭제/복원', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const ev = learn.createCalendarEvent(db, {
      title: '팀 회의', startsAt: '2026-12-10T10:00:00.000Z', endsAt: '2026-12-10T11:00:00.000Z',
      location: '회의실 A', description: '주간 회의', color: '#6366f1', remindMinutes: 15,
    });
    expect(ev.source).toBe('local');
    expect(ev.remindMinutes).toBe(15);
    expect(ev.location).toBe('회의실 A');

    // 범위 겹침 조회
    const inRange = learn.listCalendarEvents(db, { startAt: '2026-12-01T00:00:00.000Z', endAt: '2026-12-31T23:59:59.000Z' });
    expect(inRange).toHaveLength(1);
    const outRange = learn.listCalendarEvents(db, { startAt: '2027-01-01T00:00:00.000Z', endAt: '2027-01-31T23:59:59.000Z' });
    expect(outRange).toHaveLength(0);

    learn.updateCalendarEvent(db, ev.id, { title: '팀 회의(변경)', location: null });
    const updated = learn.getCalendarEvent(db, ev.id)!;
    expect(updated.title).toBe('팀 회의(변경)');
    expect(updated.location).toBeNull();

    learn.deleteCalendarEvent(db, ev.id);
    expect(learn.listCalendarEvents(db)).toHaveLength(0);
    expect(learn.listCalendarEvents(db, { includeDeleted: true })).toHaveLength(1);
    learn.restoreCalendarEvent(db, ev.id);
    expect(learn.listCalendarEvents(db)).toHaveLength(1);
    db.close();
  });

  it('날짜 검증: 종료 < 시작 거부, 잘못된 출처 거부', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    expect(() => learn.createCalendarEvent(db, { title: 'X', startsAt: '2026-12-10T11:00:00.000Z', endsAt: '2026-12-10T10:00:00.000Z' }))
      .toThrow(UserFacingError);
    expect(() => learn.createCalendarEvent(db, { title: 'X', startsAt: '2026-12-10T10:00:00.000Z', source: 'evil' }))
      .toThrow(UserFacingError);
    expect(() => learn.createCalendarEvent(db, { title: 'X', startsAt: '2026-12-10T10:00:00.000Z', source: 'google-calendar' }))
      .toThrow(UserFacingError); // sourceId 없음
    // 업데이트 시 종료 < 시작도 거부
    const ev = learn.createCalendarEvent(db, { title: 'Y', startsAt: '2026-12-10T10:00:00.000Z', endsAt: '2026-12-10T11:00:00.000Z' });
    expect(() => learn.updateCalendarEvent(db, ev.id, { endsAt: '2026-12-10T09:00:00.000Z' })).toThrow(UserFacingError);
    db.close();
  });

  it('리마인더 시점 계산: 과제/시험/이벤트, 완료/삭제 제외', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const term = learn.createTerm(db, { name: '학기' });
    const course = learn.createCourse(db, { termId: term.id, name: '과목' });
    // 과제: 마감 12/10 10:00, 15분 전 알림 → 09:45 발화
    const task = learn.createTask(db, { title: '과제', courseId: course.id, dueAt: '2026-12-10T10:00:00.000Z' });
    db.prepare('UPDATE tasks SET remind_minutes = 15 WHERE id = ?').run(task.id);
    // 시험: 12/10 14:00, 60분 전 → 13:00 발화
    const exam = learn.createExam(db, { courseId: course.id, title: '시험', heldAt: '2026-12-10T14:00:00.000Z' });
    db.prepare('UPDATE exams SET remind_minutes = 60 WHERE id = ?').run(exam.id);
    // 이벤트: 12/10 09:00, 30분 전 → 08:30 발화
    const ev = learn.createCalendarEvent(db, { title: '이벤트', startsAt: '2026-12-10T09:00:00.000Z', endsAt: '2026-12-10T10:00:00.000Z', remindMinutes: 30 });

    // 12/10 09:50 시점: 과제(09:45) 발화 대상, 이벤트(08:30) 발화 대상, 시험(13:00) 아직
    const now = new Date('2026-12-10T09:50:00.000Z');
    const due = computeDueReminders(db, now, new Set());
    const kinds = due.map((r) => r.sourceKind).sort();
    expect(kinds).toContain('task');
    expect(kinds).toContain('event');
    expect(kinds).not.toContain('exam');

    // 이미 발화한 키는 제외 (중복 방지)
    const firedKeys = new Set(due.map((r) => r.key));
    const again = computeDueReminders(db, now, firedKeys);
    expect(again).toHaveLength(0);

    // 과제 완료 시 리마인더 제외
    learn.setTaskStatus(db, task.id, 'done');
    const afterDone = computeDueReminders(db, now, new Set());
    expect(afterDone.map((r) => r.sourceKind)).not.toContain('task');

    // 이벤트 삭제 시 리마인더 제외
    learn.deleteCalendarEvent(db, ev.id);
    const afterDelete = computeDueReminders(db, now, new Set());
    expect(afterDelete.map((r) => r.sourceKind)).not.toContain('event');
    db.close();
  });

  it('날짜 경계/범위 겹침: 걸치는 일정 포함, 경계 밖 제외', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    // 범위: 12/10 00:00 ~ 12/10 23:59:59Z
    learn.createCalendarEvent(db, { title: '걸침', startsAt: '2026-12-09T23:00:00.000Z', endsAt: '2026-12-10T00:30:00.000Z' });
    learn.createCalendarEvent(db, { title: '안쪽', startsAt: '2026-12-10T12:00:00.000Z', endsAt: '2026-12-10T13:00:00.000Z' });
    learn.createCalendarEvent(db, { title: '밖', startsAt: '2026-12-11T00:00:00.000Z', endsAt: '2026-12-11T01:00:00.000Z' });
    const items = learn.listCalendarEvents(db, { startAt: '2026-12-10T00:00:00.000Z', endAt: '2026-12-10T23:59:59.000Z' });
    const titles = items.map((i) => i.title).sort();
    expect(titles).toEqual(['걸침', '안쪽']);
    db.close();
  });

  it('드래그/리사이즈 영속성: 시작/종료 변경이 재시작 후 유지', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const ev = learn.createCalendarEvent(db, { title: '이동', startsAt: '2026-12-10T10:00:00.000Z', endsAt: '2026-12-10T11:00:00.000Z' });
    learn.updateCalendarEvent(db, ev.id, { startsAt: '2026-12-11T10:00:00.000Z', endsAt: '2026-12-11T12:30:00.000Z' });
    db.close();
    const db2 = await open(dbPath, backupDir);
    const got = learn.getCalendarEvent(db2, ev.id)!;
    expect(got.startsAt).toBe('2026-12-11T10:00:00.000Z');
    expect(got.endsAt).toBe('2026-12-11T12:30:00.000Z');
    db2.close();
  });

  it('리마인더 취소: 편집(remindMinutes=0)/삭제/완료 후 발화 대상 제외', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const term = learn.createTerm(db, { name: '학기' });
    const course = learn.createCourse(db, { termId: term.id, name: '과목' });
    const task = learn.createTask(db, { title: '과제', courseId: course.id, dueAt: '2026-12-10T10:00:00.000Z' });
    db.prepare('UPDATE tasks SET remind_minutes = 15 WHERE id = ?').run(task.id);
    const now = new Date('2026-12-10T09:50:00.000Z');
    expect(computeDueReminders(db, now, new Set()).some((r) => r.sourceId === task.id)).toBe(true);
    // 편집으로 알림 끔
    db.prepare('UPDATE tasks SET remind_minutes = 0 WHERE id = ?').run(task.id);
    expect(computeDueReminders(db, now, new Set()).some((r) => r.sourceId === task.id)).toBe(false);
    // 다시 켜고 완료
    db.prepare("UPDATE tasks SET remind_minutes = 15, status = 'todo', completed_at = NULL WHERE id = ?").run(task.id);
    expect(computeDueReminders(db, now, new Set()).some((r) => r.sourceId === task.id)).toBe(true);
    learn.setTaskStatus(db, task.id, 'done');
    expect(computeDueReminders(db, now, new Set()).some((r) => r.sourceId === task.id)).toBe(false);

    const ev = learn.createCalendarEvent(db, { title: '이벤트', startsAt: '2026-12-10T09:00:00.000Z', endsAt: '2026-12-10T10:00:00.000Z', remindMinutes: 30 });
    expect(computeDueReminders(db, now, new Set()).some((r) => r.sourceId === ev.id)).toBe(true);
    learn.deleteCalendarEvent(db, ev.id);
    expect(computeDueReminders(db, now, new Set()).some((r) => r.sourceId === ev.id)).toBe(false);
    db.close();
  });

  it('과제 반복 규칙이 보존된다', async () => {
    const { dbPath, backupDir } = makeDb();
    const db = await open(dbPath, backupDir);
    const term = learn.createTerm(db, { name: '학기' });
    const course = learn.createCourse(db, { termId: term.id, name: '과목' });
    const task = learn.createTask(db, { title: '반복 과제', courseId: course.id, dueAt: '2026-12-10T10:00:00.000Z', recurrence: 'weekly' });
    expect(task.recurrence).toBe('weekly');
    learn.updateTask(db, task.id, { recurrence: 'daily' });
    const got = learn.getTaskDetail(db, task.id)!;
    expect(got.task.recurrence).toBe('daily');
    db.close();
  });

  it('IPC 계약: calendar 이벤트 연산 허용, 잘못된 envelope 거부', () => {
    expect(parseLearnInvoke({ op: 'events.list', payload: { startAt: '2026-01-01T00:00:00.000Z' } }).op).toBe('events.list');
    expect(parseLearnInvoke({ op: 'events.create', payload: { input: { title: 'x', startsAt: '2026-01-01T00:00:00.000Z' } } }).op).toBe('events.create');
    expect(() => parseLearnInvoke({ op: 'events.hack', payload: {} })).toThrow();
    expect(() => parseLearnInvoke({ op: 'events.create', payload: [] })).toThrow();
    expect(() => parseLearnInvoke(null)).toThrow();
  });
});
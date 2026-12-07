/**
 * 리마인더 스케줄러 테스트 (GOAL-5-2).
 * Electron Notification을 모킹해 중복 방지/재시작 시 과거 알림 스킵/비활성 설정을 검증한다.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { showMock, notificationCtor } = vi.hoisted(() => {
  const showMock = vi.fn();
  const notificationCtor = vi.fn().mockImplementation(function (this: Record<string, unknown>, opts: unknown) {
    this.opts = opts;
    this.on = vi.fn();
    this.show = showMock;
  });
  return { showMock, notificationCtor };
});

vi.mock('electron', () => ({
  Notification: Object.assign(notificationCtor, { isSupported: () => true }),
}));

import { openDatabase } from '../db/database';
import { MIGRATIONS } from '../db/migrations';
import * as learn from '../learn/service';
import { createReminderScheduler } from './reminder-scheduler';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows file lock tolerance */ }
  }
  vi.clearAllMocks();
  vi.useRealTimers();
});

function makeDb() {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-rem-'));
  dirs.push(dir);
  return openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups'), migrations: MIGRATIONS });
}

describe('리마인더 스케줄러', () => {
  beforeEach(() => {
    showMock.mockClear();
    notificationCtor.mockClear();
  });

  it('재시작 후 과거 발화 시점은 스킵하고, 새로 도래한 알림만 발화한다', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T09:50:00.000Z'));
    const db = await makeDb();
    const term = learn.createTerm(db, { name: '학기' });
    const course = learn.createCourse(db, { termId: term.id, name: '과목' });
    // 09:45에 발화됐어야 하는 과거 리마인더
    const task = learn.createTask(db, { title: '과제', courseId: course.id, dueAt: '2026-12-10T10:00:00.000Z' });
    db.prepare('UPDATE tasks SET remind_minutes = 15 WHERE id = ?').run(task.id);

    const scheduler = createReminderScheduler({
      getDb: () => db,
      getNotificationsEnabled: () => true,
      onNavigate: () => {},
      logger: { info: () => {}, warn: () => {} },
    });
    scheduler.start();
    scheduler.refresh(); // 시작 직후 평가
    expect(showMock).not.toHaveBeenCalled(); // 과거 발화 시점은 재시작 스킵

    // 이후 새로 도래하는 리마인더는 발화
    learn.createCalendarEvent(db, { title: '이벤트', startsAt: '2026-12-10T10:10:00.000Z', endsAt: '2026-12-10T10:30:00.000Z', remindMinutes: 15 });
    vi.setSystemTime(new Date('2026-12-10T09:56:00.000Z'));
    scheduler.refresh();
    expect(showMock).toHaveBeenCalledTimes(1);

    scheduler.refresh();
    expect(showMock).toHaveBeenCalledTimes(1); // 중복 방지
    scheduler.stop();
    db.close();
  });

  it('알림 비활성 설정이면 발화하지 않는다', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T09:56:00.000Z'));
    const db = await makeDb();
    learn.createCalendarEvent(db, { title: '이벤트', startsAt: '2026-12-10T10:10:00.000Z', endsAt: '2026-12-10T10:30:00.000Z', remindMinutes: 15 });
    const scheduler = createReminderScheduler({
      getDb: () => db,
      getNotificationsEnabled: () => false,
      onNavigate: () => {},
      logger: { info: () => {}, warn: () => {} },
    });
    scheduler.start();
    scheduler.refresh();
    expect(showMock).not.toHaveBeenCalled();
    scheduler.stop();
    db.close();
  });

  it('방해 금지 시간 중에는 발화하지 않고, 해제 후 같은 리마인더를 발화한다', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-10T09:50:00.000Z'));
    const db = await makeDb();
    learn.createCalendarEvent(db, { title: '이벤트', startsAt: '2026-12-10T10:10:00.000Z', endsAt: '2026-12-10T10:30:00.000Z', remindMinutes: 15 });

    // 테스트 환경의 시간대와 무관하게 '현재 시각'을 포함하는 1분 창을 만든다.
    const now = new Date('2026-12-10T09:56:00.000Z');
    const h = now.getHours();
    const m = now.getMinutes();
    const start = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    const end = `${String(m === 59 ? (h + 1) % 24 : h).padStart(2, '0')}:${String((m + 1) % 60).padStart(2, '0')}`;
    let quietEnabled = true;

    const scheduler = createReminderScheduler({
      getDb: () => db,
      getNotificationsEnabled: () => true,
      getQuietHours: () => ({ enabled: quietEnabled, start, end }),
      onNavigate: () => {},
      logger: { info: () => {}, warn: () => {} },
    });
    scheduler.start();
    vi.setSystemTime(now);
    scheduler.refresh();
    expect(showMock).not.toHaveBeenCalled(); // 방해 금지 시간에는 억제

    quietEnabled = false;
    scheduler.refresh();
    expect(showMock).toHaveBeenCalledTimes(1); // 해제 후 같은 키가 다시 발화
    scheduler.refresh();
    expect(showMock).toHaveBeenCalledTimes(1); // 중복 방지 유지
    scheduler.stop();
    db.close();
  });
});
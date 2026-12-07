import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase } from '../../db/database';
import { upsertGoogleCalendarEvents } from './calendar-bridge';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { try { rmSync(d, { recursive: true, force: true }); } catch { /* 잠금 허용 */ } } });
async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-cal-bridge-'));
  dirs.push(dir);
  const db = await openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups') });
  db.prepare("INSERT INTO sync_accounts (id, provider, label, state) VALUES ('acct-1', 'google-calendar', '모의', 'connected')").run();
  return db;
}
function addImport(db: Database.Database, title = '가져온 일정', startAt = '2026-11-24T10:00:00+09:00') {
  const existing = db.prepare("SELECT payload FROM sync_imports WHERE account_id = 'acct-1' AND external_id = 'cal-a:e1'").get() as { payload: string } | undefined;
  let bridge: unknown;
  try { bridge = existing ? (JSON.parse(existing.payload) as Record<string, unknown>)._bridge : undefined; } catch { bridge = undefined; }
  const payload: Record<string, unknown> = {
    provider: 'google-calendar', calendarId: 'cal-a', eventId: 'e1',
    startAt, endAt: '2026-11-24T11:00:00+09:00', allDay: false,
    recurrence: 'RRULE:FREQ=WEEKLY;COUNT=3', description: '설명', location: '강의실',
  };
  if (bridge) payload._bridge = bridge;
  db.prepare(`INSERT INTO sync_imports (id, account_id, external_id, kind, title, payload, external_updated_at)
    VALUES (?, 'acct-1', 'cal-a:e1', 'event', ?, ?, '2026-11-24T00:00:00Z')
    ON CONFLICT(account_id, external_id) DO UPDATE SET title = excluded.title, payload = excluded.payload`).run(
    'imp-1', title, JSON.stringify(payload),
  );
}

describe('Google Calendar → calendar_events 브리지', () => {
  it('안정 외부 ID로 중복 없이 기존 캘린더 테이블에 반영된다', async () => {
    const db = await fixture();
    addImport(db);
    const first = upsertGoogleCalendarEvents(db, 'acct-1');
    expect(first).toMatchObject({ inserted: 1, updated: 0, conflicts: 0 });
    const rows = db.prepare("SELECT source, source_id, title, starts_at, all_day, description FROM calendar_events").all() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ source: 'google-calendar', source_id: 'cal-a:e1', title: '가져온 일정', all_day: 0 });
    expect(String(rows[0].description)).toContain('RRULE:FREQ=WEEKLY');
    const second = upsertGoogleCalendarEvents(db, 'acct-1');
    expect(second).toMatchObject({ inserted: 0, skipped: 1 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM calendar_events').get()).toMatchObject({ n: 1 });
    db.close();
  });

  it('로컬 편집은 덮어쓰지 않고 충돌로 기록한다', async () => {
    const db = await fixture();
    addImport(db, '원격 제목');
    upsertGoogleCalendarEvents(db, 'acct-1');
    db.prepare("UPDATE calendar_events SET title = '로컬에서 수정한 제목' WHERE source_id = 'cal-a:e1'").run();
    addImport(db, '원격에서 또 수정');
    const result = upsertGoogleCalendarEvents(db, 'acct-1');
    expect(result.conflicts).toBe(1);
    expect(db.prepare("SELECT title FROM calendar_events WHERE source_id = 'cal-a:e1'").get()).toMatchObject({ title: '로컬에서 수정한 제목' });
    expect(db.prepare('SELECT local_title, remote_title FROM sync_conflicts').get()).toMatchObject({
      local_title: '로컬에서 수정한 제목', remote_title: '원격에서 또 수정',
    });
    db.close();
  });

  it('원격 변경분은 마지막 동기화 값과 같으면 안전하게 갱신된다', async () => {
    const db = await fixture();
    addImport(db, '처음 제목');
    upsertGoogleCalendarEvents(db, 'acct-1');
    addImport(db, '원격 변경 제목', '2026-11-24T12:00:00+09:00');
    const result = upsertGoogleCalendarEvents(db, 'acct-1');
    expect(result.updated).toBe(1);
    expect(db.prepare("SELECT title, starts_at FROM calendar_events WHERE source_id = 'cal-a:e1'").get()).toMatchObject({
      title: '원격 변경 제목', starts_at: '2026-11-24T12:00:00+09:00',
    });
    db.close();
  });
});

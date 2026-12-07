import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase } from '../db/database';
import { applyRemoteChange, collectLocalChanges } from './sync-local';
import type { SyncChange } from './sync';

const TERM = '11111111-1111-4111-8111-111111111111';
const COURSE = '22222222-2222-4222-8222-222222222222';
const NOTE = '33333333-3333-4333-8333-333333333333';
const TASK = '44444444-4444-4444-8444-444444444444';

let dbs: Database.Database[] = [];
let dirs: string[] = [];
beforeEach(() => { dbs = []; dirs = []; });
afterEach(() => {
  for (const db of dbs) { try { db.close(); } catch { /* noop */ } }
  for (const dir of dirs) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* noop */ } }
});
async function db(): Promise<Database.Database> {
  const dir = mkdtempSync(join(tmpdir(), 'acct-local-'));
  dirs.push(dir);
  const handle = await openDatabase({ path: join(dir, 'db.sqlite'), backupDir: join(dir, 'backups') });
  dbs.push(handle);
  return handle;
}

function change(overrides: Partial<SyncChange>): SyncChange {
  return {
    id: '55555555-5555-4555-8555-555555555555', kind: 'note', entityId: NOTE,
    op: 'upsert', payload: '{}', revision: 1, accountId: 'acct', ...overrides,
  };
}

describe('ACCOUNT-VERIFY-FINAL local entity mapping', () => {
  it('첫 동기화는 UUID 로컬 행을 수집하고, 이후에는 변경분만 수집한다', async () => {
    const db8 = await db();
    db8.prepare('INSERT INTO terms (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(TERM, '1학기', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
    db8.prepare('INSERT INTO courses (id, term_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(COURSE, TERM, '자료구조', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
    db8.prepare('INSERT INTO notes (id, course_id, title, content_md, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(NOTE, COURSE, '노트', '내용', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
    db8.prepare('INSERT INTO tasks (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(TASK, '할 일', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
    db8.prepare("INSERT INTO tasks (id, title, created_at, updated_at) VALUES (?, '레거시', ?, ?)")
      .run('legacy-id', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');

    const all = collectLocalChanges(db8, { since: null, existing: new Set() });
    expect(all.map((c) => c.kind).sort()).toEqual(['course', 'note', 'semester', 'task']);
    expect(all.every((c) => c.op === 'upsert')).toBe(true);

    const future = collectLocalChanges(db8, { since: '2027-01-01T00:00:00.000Z', existing: new Set() });
    expect(future).toHaveLength(0);

    const changed = collectLocalChanges(db8, { since: '2026-12-01T00:00:00.000Z', existing: new Set() });
    expect(changed).toHaveLength(0); // 경계값은 재전송하지 않는다
    db8.prepare('UPDATE tasks SET title=?, updated_at=? WHERE id=?')
      .run('변경', '2026-12-02T00:00:00.000Z', TASK);
    const after = collectLocalChanges(db8, { since: '2026-12-01T12:00:00.000Z', existing: new Set() });
    expect(after.some((c) => c.kind === 'task' && c.entityId === TASK)).toBe(true);
  });

  it('원격 upsert/delete를 로컬 테이블에 적용한다', async () => {
    const db8 = await db();
    db8.prepare('INSERT INTO terms (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(TERM, '1학기', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
    applyRemoteChange(db8, change({
      payload: JSON.stringify({
        id: NOTE, course_id: null, title: '원격 노트', content_md: '원격 내용',
        created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
        deleted_at: null, apiKey: '무시되어야 함',
      }),
    }));
    const row = db8.prepare('SELECT title, content_md, deleted_at FROM notes WHERE id=?').get(NOTE) as
      { title: string; content_md: string; deleted_at: string | null };
    expect(row.title).toBe('원격 노트');
    expect(row.deleted_at).toBeNull();

    applyRemoteChange(db8, change({ op: 'delete', payload: JSON.stringify({ id: NOTE, title: '원격 노트' }) }));
    const deleted = db8.prepare('SELECT deleted_at FROM notes WHERE id=?').get(NOTE) as { deleted_at: string | null };
    expect(deleted.deleted_at).toBeTruthy();

    applyRemoteChange(db8, change({ op: 'upsert', payload: JSON.stringify({ id: NOTE, title: '복구', deleted_at: null }) }));
    const restored = db8.prepare('SELECT title, deleted_at FROM notes WHERE id=?').get(NOTE) as
      { title: string; deleted_at: string | null };
    expect(restored.title).toBe('복구');
    expect(restored.deleted_at).toBeNull();
  });

  it('노트 payload에 태그 연결을 담아 원격 기기에도 연결한다', async () => {
    const source = await db();
    const target = await db();
    const TAG = '99999999-9999-4999-8999-999999999999';
    source.prepare('INSERT INTO notes (id, title, content_md, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(NOTE, '태그 노트', '', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
    source.prepare('INSERT INTO tags (id, name, created_at) VALUES (?, ?, ?)')
      .run(TAG, '자료구조', '2026-12-01T00:00:00.000Z');
    source.prepare('INSERT INTO note_tags (note_id, tag_id) VALUES (?, ?)').run(NOTE, TAG);
    const collected = collectLocalChanges(source, { since: null, existing: new Set() })
      .find((c) => c.kind === 'note' && c.entityId === NOTE);
    expect(collected?.payload.sync_tags).toEqual([{ id: TAG, name: '자료구조' }]);

    applyRemoteChange(target, change({
      kind: 'note', entityId: NOTE, payload: JSON.stringify(collected?.payload),
    }));
    const linked = target.prepare(`SELECT t.name FROM note_tags nt JOIN tags t ON t.id=nt.tag_id
      WHERE nt.note_id=? ORDER BY t.name`).all(NOTE);
    expect(linked).toEqual([{ name: '자료구조' }]);
  });

  it('원격 적용분은 다시 수집하지 않고, 이후 로컬 수정만 수집한다(에코 방지)', async () => {
    const db8 = await db();
    applyRemoteChange(db8, change({
      payload: JSON.stringify({
        id: NOTE, title: '원격', content_md: '',
        created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', deleted_at: null,
      }),
    }));
    const applied = db8.prepare('SELECT updated_at, deleted_at FROM notes WHERE id=?').get(NOTE) as
      { updated_at: string; deleted_at: string | null };
    const reseen = collectLocalChanges(db8, {
      since: '2000-01-01T00:00:00.000Z', existing: new Set(), accountId: 'acct',
    });
    expect(reseen.some((c) => c.kind === 'note' && c.entityId === NOTE)).toBe(false);

    applyRemoteChange(db8, change({ op: 'delete', payload: JSON.stringify({ id: NOTE, title: '원격' }) }));
    const afterDelete = db8.prepare('SELECT updated_at, deleted_at FROM notes WHERE id=?').get(NOTE) as
      { updated_at: string; deleted_at: string | null };
    expect(afterDelete.deleted_at).not.toBeNull();
    const deleteEcho = collectLocalChanges(db8, {
      since: '2000-01-01T00:00:00.000Z', existing: new Set(), accountId: 'acct',
    });
    expect(deleteEcho.some((c) => c.kind === 'note' && c.entityId === NOTE)).toBe(false);

    db8.prepare('UPDATE notes SET title=?, deleted_at=NULL, updated_at=? WHERE id=?')
      .run('로컬 복구', '2026-12-02T00:00:00.000Z', NOTE);
    const localEdit = collectLocalChanges(db8, {
      since: '2000-01-01T00:00:00.000Z', existing: new Set(), accountId: 'acct',
    });
    expect(localEdit.some((c) => c.kind === 'note' && c.entityId === NOTE && c.op === 'upsert')).toBe(true);
    expect(applied.deleted_at).toBeNull();
  });

  it('지원하지 않는 종류는 명시적으로 거부한다', async () => {
    const db8 = await db();
    expect(() => applyRemoteChange(db8, change({ kind: 'bookmark' }))).toThrow(/지원하지 않는/);
  });
});

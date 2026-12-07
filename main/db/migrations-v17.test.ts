import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from './database';
import { MIGRATIONS, CURRENT_SCHEMA_VERSION } from './migrations';

describe('v17 cloud account foundation', () => {
  it('계정/기기/프로필/outbox/tombstone 테이블을 만든다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'acct-v17-'));
    try {
      const db = await openDatabase({ path: join(dir, 'db.sqlite'), backupDir: join(dir, 'backups') });
      expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name);
      for (const name of ['cloud_accounts', 'cloud_devices', 'cloud_profiles', 'cloud_sync_state', 'cloud_outbox', 'cloud_tombstones']) {
        expect(tables).toContain(name);
      }
      // 현재 범위는 Google만 — 다른 provider는 거부된다.
      expect(() => db.prepare("INSERT INTO cloud_accounts (id, provider, provider_subject, email, display_name, linked_at) VALUES ('a','microsoft','s','e','n','t')").run()).toThrow();
      db.close();
    } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows 잠금 허용 */ } }
  });

  it('v16 데이터베이스를 그대로 upgrade하고 기존 로컬 데이터를 보존한다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'acct-v17-upgrade-'));
    try {
      const old = await openDatabase({
        path: join(dir, 'db.sqlite'), backupDir: join(dir, 'backups'),
        migrations: MIGRATIONS.filter((m) => m.version <= 16),
      });
      old.prepare("INSERT INTO tasks (id, title, created_at, updated_at) VALUES ('t1','기존 할 일','t','t')").run();
      old.close();

      const db = await openDatabase({ path: join(dir, 'db.sqlite'), backupDir: join(dir, 'backups') });
      expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
      expect(db.prepare("SELECT title FROM tasks WHERE id='t1'").get()).toMatchObject({ title: '기존 할 일' });
      db.close();
    } finally { try { rmSync(dir, { recursive: true, force: true }); } catch { /* Windows 잠금 허용 */ } }
  });
});

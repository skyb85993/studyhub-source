import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from './database';
import { CURRENT_SCHEMA_VERSION, MIGRATIONS } from './migrations';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('스키마 v10 — 연동 프레임워크', () => {
  it('v9 → v10에서 기존 노트를 보존하고 sync 테이블을 추가한다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-migration-v10-'));
    dirs.push(dir);
    const dbPath = join(dir, 'test.db');
    const backupDir = join(dir, 'backups');
    const db9 = await openDatabase({ path: dbPath, backupDir, migrations: MIGRATIONS.slice(0, 9) });
    db9.prepare("INSERT INTO notes (id, title, content_md) VALUES ('legacy', '보존 노트', '내용')").run();
    expect(db9.pragma('user_version', { simple: true })).toBe(9);
    db9.close();

    const db = await openDatabase({ path: dbPath, backupDir });
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    expect(db.prepare('SELECT title FROM notes WHERE id = ?').get('legacy')).toMatchObject({ title: '보존 노트' });
    for (const table of ['sync_accounts', 'sync_imports', 'sync_conflicts', 'sync_google_folders', 'sync_google_calendars']) {
      expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)).toBeTruthy();
    }
    // 자격증명/토큰 컬럼은 DB에 존재하지 않는다
    const columns = db.prepare('PRAGMA table_info(sync_accounts)').all() as Array<{ name: string }>;
    expect(columns.map((c) => c.name)).not.toContain('access_token');
    expect(columns.map((c) => c.name)).not.toContain('refresh_token');
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    db.close();
  });
});

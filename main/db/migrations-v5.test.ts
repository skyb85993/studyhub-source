import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from './database';
import { CURRENT_SCHEMA_VERSION } from './migrations';
import { addRoot, insertFileBatch } from '../indexer/store';

describe('문서 뷰어 스키마 v5', () => {
  let dir: string;
  let filePath: string;
  let backupDir: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-db-v5-'));
    filePath = join(dir, 'studyhub.db');
    backupDir = join(dir, 'backups');
    const db = await openDatabase({ path: filePath, backupDir, migrations: (await import('./migrations')).MIGRATIONS.slice(0, 4) });
    const root = addRoot(db, join(dir, 'docs'), 'docs');
    insertFileBatch(db, root.id, [{ path: join(dir, 'docs', 'note.pdf'), name: 'note.pdf', size: 100, mtimeMs: 1000, status: 'ok' }]);
    db.close();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('v4 → v5에서 최근 문서를 원본 identity와 함께 유지한다', async () => {
    const db = await openDatabase({ path: filePath, backupDir });
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(9);
    const fileId = (db.prepare('SELECT id FROM indexed_files').get() as { id: number }).id;
    db.prepare(`INSERT INTO recent_documents (file_id, ordinal, opened_at)
      VALUES (?, 2, '2026-11-20T00:00:00.000Z')
      ON CONFLICT(file_id) DO UPDATE SET ordinal = 2, opened_at = excluded.opened_at`).run(fileId);
    const recent = db.prepare('SELECT file_id, ordinal, opened_at FROM recent_documents').get() as { file_id: number; ordinal: number; opened_at: string };
    expect(recent).toEqual({ file_id: fileId, ordinal: 2, opened_at: '2026-11-20T00:00:00.000Z' });
    db.prepare('DELETE FROM indexed_files WHERE id = ?').run(fileId);
    expect(db.prepare('SELECT COUNT(*) AS count FROM recent_documents').get()).toMatchObject({ count: 0 });
    db.close();
  });
});

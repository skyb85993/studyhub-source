import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from './database';
import { CURRENT_SCHEMA_VERSION, MIGRATIONS } from './migrations';
import { addRoot, insertFileBatch } from '../indexer/store';

describe('문서 본문 스키마 v4 마이그레이션', () => {
  let dir: string;
  let filePath: string;
  let backupDir: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-db-v4-'));
    filePath = join(dir, 'studyhub.db');
    backupDir = join(dir, 'backups');
    // 실제 v3 DB를 만들고 지원 문서를 넣는다.
    const db = await openDatabase({
      path: filePath,
      backupDir,
      migrations: MIGRATIONS.slice(0, 3),
    });
    const root = addRoot(db, join(dir, 'docs'), 'docs');
    insertFileBatch(db, root.id, [
      { path: join(dir, 'docs', 'note.pdf'), name: 'note.pdf', size: 100, mtimeMs: 1000, status: 'ok' },
      { path: join(dir, 'docs', 'image.png'), name: 'image.png', size: 200, mtimeMs: 1000, status: 'ok' },
    ]);
    db.close();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('v3 → v4 업그레이드는 지원 파일만 pending으로 백필하고 FTS 무결성을 유지한다', async () => {
    const db = await openDatabase({ path: filePath, backupDir });
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(9);
    const rows = db.prepare('SELECT f.ext, e.state FROM document_extractions e JOIN indexed_files f ON f.id = e.file_id ORDER BY f.ext').all() as { ext: string; state: string }[];
    expect(rows).toEqual([{ ext: '.pdf', state: 'pending' }]);
    expect(db.prepare('SELECT COUNT(*) AS count FROM document_sections').get()).toMatchObject({ count: 0 });
    db.exec("INSERT INTO document_fts(document_fts) VALUES('integrity-check')");
    db.exec("INSERT INTO indexed_files_fts(indexed_files_fts) VALUES('integrity-check')");
    expect(
      readdirSync(backupDir).some((name) =>
        name.startsWith(`pre-migration-v3-to-v${CURRENT_SCHEMA_VERSION}-`),
      ),
    ).toBe(true);
    db.close();
  });

  it('백필 실패 시 v3로 롤백하고 재시도하면 완료된다', async () => {
    const failing = MIGRATIONS.map((migration) =>
      migration.version === 4
        ? {
            ...migration,
            backfill: () => {
              throw new Error('forced v4 backfill failure');
            },
          }
        : migration,
    );
    await expect(openDatabase({ path: filePath, backupDir, migrations: failing })).rejects.toMatchObject({
      code: 'DB_MIGRATION_FAILED',
    });

    const check = new Database(filePath, { readonly: true });
    expect(check.pragma('user_version', { simple: true })).toBe(3);
    expect(
      check.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'document_extractions'").get(),
    ).toMatchObject({ count: 0 });
    expect(check.prepare('SELECT COUNT(*) AS count FROM indexed_files').get()).toMatchObject({ count: 2 });
    check.close();

    const db = await openDatabase({ path: filePath, backupDir });
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    expect(db.prepare("SELECT COUNT(*) AS count FROM document_extractions WHERE state = 'pending'").get()).toMatchObject({ count: 1 });
    db.close();
  });
});

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from './database';
import { createBackup, listBackups, restoreBackup } from './backup';
import { CURRENT_SCHEMA_VERSION } from './migrations';

describe('backup/restore (main/db)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-backuptest-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const dbPath = () => join(dir, 'test.db');
  const backupDir = () => join(dir, 'backups');

  it('백업 → 데이터 손실 → 복원으로 원상 복구된다', async () => {
    const p = dbPath();
    const bdir = backupDir();
    const db = await openDatabase({ path: p, backupDir: bdir });
    db.prepare("INSERT INTO settings (key, value) VALUES ('theme', '\"dark\"')").run();
    const entry = await createBackup(db, bdir, 'manual');
    expect(existsSync(join(bdir, entry.fileName))).toBe(true);
    expect(entry.sizeBytes).toBeGreaterThan(0);

    // 데이터 손실 시나리오
    db.prepare("DELETE FROM settings WHERE key = 'theme'").run();
    db.close();

    const current = new Database(p);
    const result = await restoreBackup({
      fileName: entry.fileName,
      dbPath: p,
      backupDir: bdir,
      currentDb: current,
    });
    const restored = result.db
      .prepare("SELECT value FROM settings WHERE key = 'theme'")
      .get() as { value: string } | undefined;
    expect(restored?.value).toBe('"dark"');
    result.db.close();

    // 복원 전 현재 상태가 pre-restore 백업으로 남아 있어야 한다
    const names = listBackups(bdir).map((b) => b.fileName);
    expect(names.some((n) => n.includes('pre-restore'))).toBe(true);
  });

  it('경로 탈출/없는 파일/손상된 후보는 복원을 거부하고 현재 DB를 보존한다', async () => {
    const p = dbPath();
    const bdir = backupDir();
    const db = await openDatabase({ path: p, backupDir: bdir });
    db.prepare("INSERT INTO settings (key, value) VALUES ('theme', '\"dark\"')").run();
    db.close();

    const current1 = new Database(p);
    await expect(
      restoreBackup({ fileName: '..\\evil.db', dbPath: p, backupDir: bdir, currentDb: current1 }),
    ).rejects.toMatchObject({ code: 'RESTORE_FAILED' });
    expect((current1.prepare("SELECT value FROM settings WHERE key='theme'").get() as { value: string }).value).toBe('"dark"');
    current1.close();

    const current2 = new Database(p);
    await expect(
      restoreBackup({ fileName: 'no-such-backup.db', dbPath: p, backupDir: bdir, currentDb: current2 }),
    ).rejects.toMatchObject({ code: 'RESTORE_FAILED' });
    current2.close();

    // 손상된 후보
    mkdirSync(bdir, { recursive: true });
    writeFileSync(join(bdir, 'garbage.db'), 'not a database at all..........');
    const current3 = new Database(p);
    await expect(
      restoreBackup({ fileName: 'garbage.db', dbPath: p, backupDir: bdir, currentDb: current3 }),
    ).rejects.toMatchObject({ code: 'RESTORE_FAILED' });
    expect((current3.prepare("SELECT value FROM settings WHERE key='theme'").get() as { value: string }).value).toBe('"dark"');
    current3.close();
  });

  it('스키마가 더 최신인 백업은 복원을 거부한다', async () => {
    const p = dbPath();
    const bdir = backupDir();
    const db = await openDatabase({ path: p, backupDir: bdir });
    const entry = await createBackup(db, bdir, 'manual');
    db.close();

    // 후보를 더 최신 스키마로 변조
    const future = new Database(join(bdir, entry.fileName));
    future.pragma(`user_version = ${CURRENT_SCHEMA_VERSION + 1}`);
    future.close();

    const current = new Database(p);
    await expect(
      restoreBackup({ fileName: entry.fileName, dbPath: p, backupDir: bdir, currentDb: current }),
    ).rejects.toMatchObject({ code: 'RESTORE_FAILED' });
    current.close();
  });

  it('listBackups는 최신순 정렬과 파일명 검증을 적용한다', async () => {
    const p = dbPath();
    const bdir = backupDir();
    const db = await openDatabase({ path: p, backupDir: bdir });
    await createBackup(db, bdir, 'manual');
    await new Promise((r) => setTimeout(r, 20));
    await createBackup(db, bdir, 'manual');
    db.close();
    const list = listBackups(bdir);
    expect(list.length).toBe(2);
    expect(list[0].createdAt >= list[1].createdAt).toBe(true);
  });
});

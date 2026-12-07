/**
 * 스키마 v3 (검색/FTS) 마이그레이션 테스트.
 * - v2 DB → v3 업그레이드: 백필, 무결성, FTS 일치, 레거시 데이터 보존
 * - 마이그레이션 실패 시 롤백: v2로 원상 복구
 * - 재오픈(재시작) 후에도 v3 유지
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from './database';
import { MIGRATIONS, CURRENT_SCHEMA_VERSION } from './migrations';

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeDir(): { dir: string; dbPath: string; backupDir: string } {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-migration-'));
  dirs.push(dir);
  return { dir, dbPath: join(dir, 'test.db'), backupDir: join(dir, 'backups') };
}

/** v2 시절 앱이 만든 DB를 흉내낸다 (v1+v2만 적용 후 레거시 행 삽입) */
async function makeLegacyV2Db(dbPath: string, backupDir: string): Promise<void> {
  const db = await openDatabase({
    path: dbPath,
    backupDir,
    migrations: MIGRATIONS.slice(0, 2),
  });
  expect(db.pragma('user_version', { simple: true })).toBe(2);
  // v2 스키마로 직접 삽입 (v3 키 컬럼은 없음)
  db.prepare(
    `INSERT INTO indexed_roots (id, path, path_key, display_name, status)
     VALUES ('root-test-1', 'C:\\레거시', 'c:\\레거시', '레거시', 'idle')`,
  ).run();
  db.prepare(
    `INSERT INTO indexed_files (root_id, path, path_key, name, ext, kind, size, mtime_ms, status)
     VALUES ('root-test-1', 'C:\\레거시\\선형대수 요약.pdf', 'c:\\레거시\\선형대수 요약.pdf', '선형대수 요약.pdf', '.pdf', 'document', 12345, 1750000000000, 'ok')`,
  ).run();
  // NFD 레거시 파일 (자모 분해)
  const nfdName = '\u1109\u1165\u11AB\u1112\u1167\u11BC\u1103\u1162\u1109\u116E \uC5F0\uC2B5.pdf'; // 선형대수 연습.pdf (NFD 한글)
  db.prepare(
    `INSERT INTO indexed_files (root_id, path, path_key, name, ext, kind, size, mtime_ms, status)
     VALUES ('root-test-1', @path, @pathKey, @name, '.pdf', 'document', 999, 1750000001000, 'ok')`,
  ).run({ path: `C:\\레거시\\${nfdName}`, pathKey: `c:\\레거시\\${nfdName.toLowerCase()}`, name: nfdName });
  db.close();
}

describe('스키마 v3 마이그레이션', () => {
  it('v2 → v3 업그레이드: 백필/무결성/FTS 일치/레거시 검색', async () => {
    const { dbPath, backupDir } = makeDir();
    await makeLegacyV2Db(dbPath, backupDir);

    const db = await openDatabase({ path: dbPath, backupDir });
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');

    // 키가 백필되었는가
    const unkeyed = db
      .prepare("SELECT COUNT(*) AS c FROM indexed_files WHERE name_key = '' OR chosung_key = '' OR path_search_key = ''")
      .get() as { c: number };
    expect(unkeyed.c).toBe(0);

    // FTS 인덱스가 원본과 일치하는가
    const counts = db
      .prepare(
        "SELECT (SELECT COUNT(*) FROM indexed_files) AS files, (SELECT COUNT(*) FROM indexed_files_fts) AS fts",
      )
      .get() as { files: number; fts: number };
    expect(counts.fts).toBe(counts.files);

    // integrity-check 통과
    expect(() =>
      db.exec("INSERT INTO indexed_files_fts(indexed_files_fts) VALUES('integrity-check')"),
    ).not.toThrow();

    // 레거시 NFC 파일이 검색되는가
    const nfc = db
      .prepare(
        "SELECT name FROM indexed_files WHERE instr(name_key, '선형대수') > 0 ORDER BY id",
      )
      .all() as { name: string }[];
    expect(nfc.map((r) => r.name)).toContain('선형대수 요약.pdf');

    // NFD 레거시 파일도 같은 키로 검색되는가
    const nfdRow = db
      .prepare("SELECT name FROM indexed_files WHERE instr(name_key, '선형대수') > 0")
      .all() as { name: string }[];
    expect(nfdRow.some((r) => r.name.normalize('NFC') === '선형대수 연습.pdf')).toBe(true);

    // FTS MATCH 경로로도 찾힌다
    const fts = db
      .prepare("SELECT COUNT(*) AS c FROM indexed_files_fts WHERE indexed_files_fts MATCH '\"선형대수\"'")
      .get() as { c: number };
    expect(fts.c).toBe(2);

    // pre-migration 백업이 생성되었다
    const { readdirSync } = await import('node:fs');
    const pre = readdirSync(backupDir).filter((f) => f.startsWith('pre-migration-'));
    expect(pre.length).toBe(1);
    db.close();
  });

  it('v2 → v3 → 재오픈(재시작): v3 유지 + 검색 가능', async () => {
    const { dbPath, backupDir } = makeDir();
    await makeLegacyV2Db(dbPath, backupDir);
    const first = await openDatabase({ path: dbPath, backupDir });
    first.close();
    const second = await openDatabase({ path: dbPath, backupDir });
    expect(second.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    const count = second
      .prepare("SELECT COUNT(*) AS c FROM indexed_files_fts WHERE indexed_files_fts MATCH '\"선형대수\"'")
      .get() as { c: number };
    expect(count.c).toBe(2);
    second.close();
  });

  it('신규(v0) DB도 한 번에 v4가 된다', async () => {
    const { dbPath, backupDir } = makeDir();
    const db = await openDatabase({ path: dbPath, backupDir });
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    const applied = db
      .prepare('SELECT version FROM schema_migrations ORDER BY version')
      .all() as { version: number }[];
    expect(applied.map((r) => r.version)).toEqual(Array.from({ length: CURRENT_SCHEMA_VERSION }, (_, i) => i + 1));
    // v3 테이블이 존재해야 한다
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'trigger')")
      .all() as { name: string }[];
    const names = tables.map((t) => t.name);
    expect(names).toContain('indexed_files_fts');
    expect(names).toContain('search_history');
    expect(names).toContain('search_favorites');
    expect(names).toContain('indexed_files_ai');
    expect(names).toContain('indexed_files_ad');
    expect(names).toContain('indexed_files_au');
    db.close();
  });

  it('마이그레이션 실패 시 v2로 완전 롤백된다 (컬럼/FTS 흔적 없음)', async () => {
    const { dbPath, backupDir } = makeDir();
    await makeLegacyV2Db(dbPath, backupDir);

    const failing = [
      ...MIGRATIONS.slice(0, 2),
      {
        version: 3,
        name: 'search-fts-v3-broken',
        sql: "ALTER TABLE indexed_files ADD COLUMN name_key TEXT NOT NULL DEFAULT '';",
        backfill: () => {
          throw new Error('주입된 마이그레이션 실패');
        },
      },
    ];
    await expect(
      openDatabase({ path: dbPath, backupDir, migrations: failing }),
    ).rejects.toMatchObject({ code: 'DB_MIGRATION_FAILED' });

    // 파일은 pre-migration 백업에서 복구되어 v2 상태여야 한다
    const check = new Database(dbPath, { readonly: true });
    expect(check.pragma('user_version', { simple: true })).toBe(2);
    const columns = check.pragma('table_info(indexed_files)') as { name: string }[];
    const names = columns.map((c) => c.name);
    expect(names).not.toContain('name_key');
    const tables = check
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[];
    expect(tables.map((t) => t.name)).not.toContain('indexed_files_fts');
    // 레거시 데이터는 그대로 보존된다
    const rows = check.prepare('SELECT name FROM indexed_files ORDER BY id').all() as {
      name: string;
    }[];
    expect(rows).toHaveLength(2);
    check.close();

    // v3로 다시 정상 열기 (백업에서 복구된 파일 기준)
    const reopened = await openDatabase({ path: dbPath, backupDir });
    expect(reopened.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    const count = reopened
      .prepare("SELECT COUNT(*) AS c FROM indexed_files_fts WHERE indexed_files_fts MATCH '\"선형대수\"'")
      .get() as { c: number };
    expect(count.c).toBe(2);
    reopened.close();
  });

  it('verify 훅 실패 시에도 롤백된다', async () => {
    const { dbPath, backupDir } = makeDir();
    await makeLegacyV2Db(dbPath, backupDir);

    const failing = [
      ...MIGRATIONS.slice(0, 2),
      {
        version: 3,
        name: 'search-fts-v3-verify-broken',
        sql: 'CREATE TABLE migration_probe (id INTEGER PRIMARY KEY);',
        verify: () => {
          throw new Error('주입된 verify 실패');
        },
      },
    ];
    await expect(
      openDatabase({ path: dbPath, backupDir, migrations: failing }),
    ).rejects.toMatchObject({ code: 'DB_MIGRATION_FAILED' });

    const check = new Database(dbPath, { readonly: true });
    expect(check.pragma('user_version', { simple: true })).toBe(2);
    const tables = check
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as { name: string }[];
    expect(tables.map((t) => t.name)).not.toContain('migration_probe');
    check.close();
  });
});

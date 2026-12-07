import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { openDatabase } from './database';
import { CURRENT_SCHEMA_VERSION } from './migrations';

describe('openDatabase (main/db)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-dbtest-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const dbPath = () => join(dir, 'test.db');
  const backupDir = () => join(dir, 'backups');

  it('새 설치: v1 마이그레이션 + 전체 테이블 + FTS5 동기화', async () => {
    const db = await openDatabase({ path: dbPath(), backupDir: backupDir() });
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);
    for (const table of [
      'schema_migrations',
      'settings',
      'terms',
      'courses',
      'lectures',
      'materials',
      'tasks',
      'subtasks',
      'exams',
      'exam_scopes',
      'notes',
      'notes_fts',
      'mistakes',
      'tags',
      'note_tags',
      'links',
      'calendar_events',
      'indexed_roots',
      'indexed_files',
    ]) {
      expect(tables).toContain(table);
    }
    // 트리거가 notes → notes_fts를 동기화해야 한다
    db.prepare("INSERT INTO terms (id, name) VALUES ('t1', '1학기')").run();
    db.prepare("INSERT INTO courses (id, term_id, name) VALUES ('c1', 't1', '선형대수')").run();
    db.prepare(
      "INSERT INTO notes (id, course_id, title, content_md) VALUES ('n1', 'c1', '범위 요약', '고윳값과 행렬 시험 범위')",
    ).run();
    const hits = db.prepare('SELECT rowid FROM notes_fts WHERE notes_fts MATCH ?').all('고윳값');
    expect(hits).toHaveLength(1);
    db.close();
  });

  it('재오픈 시 데이터가 유지되고 마이그레이션은 재실행되지 않는다', async () => {
    const p = dbPath();
    let db = await openDatabase({ path: p, backupDir: backupDir() });
    db.prepare("INSERT INTO settings (key, value) VALUES ('theme', '\"dark\"')").run();
    db.close();

    db = await openDatabase({ path: p, backupDir: backupDir() });
    const row = db.prepare("SELECT value FROM settings WHERE key = 'theme'").get() as
      | { value: string }
      | undefined;
    expect(row?.value).toBe('"dark"');
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    db.close();
  });

  it('외래키 위반은 거부된다', async () => {
    const db = await openDatabase({ path: dbPath(), backupDir: backupDir() });
    expect(() =>
      db.prepare("INSERT INTO courses (id, term_id, name) VALUES ('c1', 'no-such-term', '과목')").run(),
    ).toThrow();
    db.close();
  });

  it('손상된 파일: DB_CORRUPT로 보고하고 파일을 삭제/교체하지 않는다', async () => {
    const p = dbPath();
    const garbage = 'this is not a sqlite database file................';
    writeFileSync(p, garbage);
    await expect(openDatabase({ path: p })).rejects.toMatchObject({ code: 'DB_CORRUPT' });
    expect(readFileSync(p, 'utf8')).toBe(garbage);
  });

  it('더 최신 스키마의 파일: DB_TOO_NEW로 거부하고 원본을 보존한다', async () => {
    const p = dbPath();
    const raw = new Database(p);
    raw.pragma(`user_version = ${CURRENT_SCHEMA_VERSION + 1}`);
    raw.close();
    await expect(openDatabase({ path: p })).rejects.toMatchObject({ code: 'DB_TOO_NEW' });
    const check = new Database(p, { readonly: true });
    expect(check.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION + 1);
    check.close();
  });

  it('마이그레이션 실패: 롤백하고 pre-migration 백업으로 파일을 원상 복구한다', async () => {
    const p = dbPath();
    // 레거시(v0) 상태: settings 아닌 데이터가 이미 들어 있는 DB
    const legacy = new Database(p);
    legacy.exec('CREATE TABLE legacy_data (id TEXT PRIMARY KEY, v TEXT)');
    legacy.prepare("INSERT INTO legacy_data VALUES ('a', '보존')").run();
    legacy.pragma('user_version = 0');
    legacy.close();

    const failing = [
      { version: 1, name: 'good', sql: 'CREATE TABLE migrated_ok (id TEXT PRIMARY KEY);' },
      {
        version: 2,
        name: 'bad',
        sql: 'CREATE TABLE this_will_fail (id TEXT PRIMARY KEY);\nINSERT INTO nonexistent_table VALUES (1);',
      },
    ];
    await expect(
      openDatabase({ path: p, backupDir: backupDir(), migrations: failing }),
    ).rejects.toMatchObject({ code: 'DB_MIGRATION_FAILED' });

    // pre-migration 백업으로 원상 복구 → 레거시 데이터 유지, 절반만 적용된 상태 제거
    const check = new Database(p, { readonly: true });
    const names = (
      check.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
        name: string;
      }>
    ).map((r) => r.name);
    expect(names).toContain('legacy_data');
    expect(names).not.toContain('migrated_ok');
    expect(
      (check.prepare("SELECT v FROM legacy_data WHERE id = 'a'").get() as { v: string }).v,
    ).toBe('보존');
    check.close();
  });

  it('기존(v0) DB 업그레이드: v1 적용 + user_version/무결성 + 레거시 데이터 보존 + pre-migration 백업', async () => {
    const p = dbPath();
    // 마이그레이션 전(v0) 앱 DB를 흉내낸 픽스처: 레거시 테이블 + 데이터
    const legacy = new Database(p);
    legacy.exec('CREATE TABLE legacy_data (id TEXT PRIMARY KEY, v TEXT)');
    legacy.prepare("INSERT INTO legacy_data VALUES ('a', '보존할 사용자 데이터')").run();
    legacy.prepare("INSERT INTO legacy_data VALUES ('b', '두 번째 행')").run();
    legacy.pragma('user_version = 0');
    legacy.close();

    const db = await openDatabase({ path: p, backupDir: backupDir() });

    // 마이그레이션 적용됨: user_version = 현재 스키마, 무결성 ok
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');

    // schema_migrations에 적용 이력이 순서대로 기록되어야 한다 (v1 → v2 → v3 → v4 → v5 → v6)
    const applied = (
      db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as Array<{
        version: number;
      }>
    ).map((r) => r.version);
    expect(applied).toEqual(Array.from({ length: CURRENT_SCHEMA_VERSION }, (_, i) => i + 1));

    // 레거시 데이터는 그대로 보존되어야 한다
    const rows = db
      .prepare('SELECT id, v FROM legacy_data ORDER BY id')
      .all() as Array<{ id: string; v: string }>;
    expect(rows).toEqual([
      { id: 'a', v: '보존할 사용자 데이터' },
      { id: 'b', v: '두 번째 행' },
    ]);

    // 마이그레이션이 만든 v1 테이블 + FTS5 트리거가 실제로 동작해야 한다
    db.prepare("INSERT INTO terms (id, name) VALUES ('t1', '1학기')").run();
    db.prepare("INSERT INTO courses (id, term_id, name) VALUES ('c1', 't1', '선형대수')").run();
    db.prepare(
      "INSERT INTO notes (id, course_id, title, content_md) VALUES ('n1', 'c1', '시험 범위', '고윳값과 행렬')",
    ).run();
    const hits = db.prepare('SELECT rowid FROM notes_fts WHERE notes_fts MATCH ?').all('고윳값');
    expect(hits).toHaveLength(1);
    db.close();

    // 업그레이드 전 일관 스냅샷(pre-migration 백업)이 남아 있고 레거시 데이터를 포함해야 한다
    const preMigrations = readdirSync(backupDir()).filter((f) => f.startsWith('pre-migration-'));
    expect(preMigrations.length).toBe(1);
    const snapshot = new Database(join(backupDir(), preMigrations[0]), { readonly: true });
    const snapshotRows = snapshot
      .prepare('SELECT v FROM legacy_data WHERE id = ?')
      .all('a') as Array<{ v: string }>;
    expect(snapshotRows).toEqual([{ v: '보존할 사용자 데이터' }]);
    expect(snapshot.pragma('user_version', { simple: true })).toBe(0);
    snapshot.close();
  });
});

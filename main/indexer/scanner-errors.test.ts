import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 'blocked'로 끝나는 디렉터리만 readdir를 실패시키는 부분 모의 */
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    promises: {
      ...actual.promises,
      readdir: async (path: string, options?: unknown) => {
        if (String(path).endsWith('blocked')) {
          const error = new Error('EACCES: permission denied, scandir') as NodeJS.ErrnoException;
          error.code = 'EACCES';
          throw error;
        }
        return actual.promises.readdir(path as string, options as never);
      },
    },
  };
});

import { openDatabase } from '../db/database';
import { scanRoot } from './scanner';
import { addRoot, getFileCount } from './store';

describe('scanRoot 오류 격리', () => {
  let dir: string;
  let dbDir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-idxerr-'));
    dbDir = join(dir, 'db');
    mkdirSync(dbDir, { recursive: true });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('읽을 수 없는 디렉터리는 오류로 기록하고 나머지는 계속 인덱싱한다', async () => {
    const rootPath = join(dir, 'root');
    mkdirSync(join(rootPath, 'blocked'), { recursive: true });
    writeFileSync(join(rootPath, 'blocked', '안에-있는-파일.txt'), 'no');
    mkdirSync(join(rootPath, '정상'), { recursive: true });
    writeFileSync(join(rootPath, '정상', '잘되는파일.md'), 'ok');

    const db = await openDatabase({
      path: join(dbDir, 'test.db'),
      backupDir: join(dbDir, 'backups'),
    });
    const root = addRoot(db, rootPath, 'root');
    const result = await scanRoot({ db, rootId: root.id, rootPath });

    expect(result.status).toBe('done');
    expect(result.errorCount).toBeGreaterThanOrEqual(1);
    expect(getFileCount(db, root.id)).toBe(1); // 정상 파일만 인덱싱됨
    const errorRows = db
      .prepare("SELECT COUNT(*) AS c FROM indexed_files WHERE root_id = ? AND status = 'error'")
      .get(root.id) as { c: number };
    expect(errorRows.c).toBeGreaterThanOrEqual(1);
    db.close();
  });
});

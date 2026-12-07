import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { createSyncStore } from './store';
import { createSyncEngine } from './engine';
import { createMockAdapter } from './mock-provider';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows 파일 잠금 허용 */ }
  }
});

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-sync-engine-'));
  dirs.push(dir);
  const db = await openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups') });
  const store = createSyncStore(db);
  store.insertAccount({ id: 'acct-1', provider: 'microsoft-todo', label: '모의 계정', scopes: ['Tasks.Read'], mock: true });
  const account = store.getAccount('acct-1')!;
  return { db, store, account };
}

describe('증분 동기화 엔진', () => {
  it('페이지 순회 후 커서를 저장하고 재실행해도 중복 가져오지 않는다', async () => {
    const { db, store, account } = await fixture();
    const engine = createSyncEngine({ db, store });
    const adapter = createMockAdapter('microsoft-todo', { pageSize: 3, totalItems: 7 });
    const first = await engine.sync(account, adapter);
    expect(first.imported).toBe(7);
    expect(await new Promise((r) => setTimeout(r, 0))).toBeUndefined();
    const second = await engine.sync(store.getAccount('acct-1')!, createMockAdapter('microsoft-todo', { pageSize: 3, totalItems: 7 }));
    expect(second.imported).toBe(0);
    expect(second.updated).toBe(7);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sync_imports').get()).toMatchObject({ n: 7 });
    db.close();
  });

  it('저장된 커서에서 이어서 가져온다 (cursor recovery)', async () => {
    const { db, store, account } = await fixture();
    store.setCursor(account.id, 'mock-cursor:3');
    const engine = createSyncEngine({ db, store });
    const result = await engine.sync(store.getAccount('acct-1')!, createMockAdapter('microsoft-todo', { pageSize: 3, totalItems: 7 }));
    expect(result.imported).toBe(4);
    const importedIds = (db.prepare("SELECT external_id FROM sync_imports WHERE external_id LIKE 'microsoft-todo-item-%' ORDER BY external_id").all() as Array<{ external_id: string }>).map((r) => r.external_id);
    expect(importedIds).toEqual(['microsoft-todo-item-3', 'microsoft-todo-item-4', 'microsoft-todo-item-5', 'microsoft-todo-item-6']);
    db.close();
  });

  it('로컬 편집 항목은 덮어쓰지 않고 충돌을 기록하며 해결 시 원격을 적용한다', async () => {
    const { db, store, account } = await fixture();
    const engine = createSyncEngine({ db, store });
    await engine.sync(account, createMockAdapter('microsoft-todo', { pageSize: 3, totalItems: 3 }));
    db.prepare("UPDATE sync_imports SET local_edited = 1, external_updated_at = '2000-01-01T00:00:00.000Z', title = '로컬 수정본' WHERE external_id = 'microsoft-todo-item-1'").run();
    const second = await engine.sync(store.getAccount('acct-1')!, createMockAdapter('microsoft-todo', { pageSize: 3, totalItems: 3 }));
    expect(second.conflicts).toBe(1);
    expect(db.prepare("SELECT title FROM sync_imports WHERE external_id = 'microsoft-todo-item-1'").get()).toMatchObject({ title: '로컬 수정본' });
    const conflict = store.listConflicts()[0];
    expect(conflict.localTitle).toBe('로컬 수정본');
    expect(conflict.remoteTitle).not.toBe(conflict.localTitle);
    engine.resolveConflict(conflict.id, 'remote');
    expect(db.prepare("SELECT title FROM sync_imports WHERE external_id = 'microsoft-todo-item-1'").get()).toMatchObject({ title: conflict.remoteTitle });
    expect(store.listConflicts()).toHaveLength(1); // 해결 기록은 남는다
    db.close();
  });

  it('재시도는 최대 5회이고 cancellation은 진행을 멈춘다', async () => {
    const { db, store, account } = await fixture();
    const sleep = vi.fn(async () => undefined);
    const engine = createSyncEngine({ db, store, sleep });
    const failing = createMockAdapter('gmail', { failTimes: 99, failCode: 'RATE_LIMITED' });
    await expect(engine.sync(account, failing)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(sleep).toHaveBeenCalledTimes(4); // 5회 시도 사이 4번 백오프

    const controller = new AbortController();
    controller.abort();
    const cancelled = await engine.sync(store.getAccount('acct-1')!, createMockAdapter('gmail'), controller.signal);
    expect(cancelled.cancelled).toBe(true);
    db.close();
  });

  it('계정 간 가져온 항목은 격리된다', async () => {
    const { db, store, account } = await fixture();
    store.insertAccount({ id: 'acct-2', provider: 'gmail', label: '다른 계정', scopes: ['gmail.readonly'], mock: true });
    const engine = createSyncEngine({ db, store });
    await engine.sync(account, createMockAdapter('microsoft-todo', { pageSize: 2, totalItems: 2 }));
    await engine.sync(store.getAccount('acct-2')!, createMockAdapter('gmail', { pageSize: 2, totalItems: 2 }));
    expect(db.prepare('SELECT account_id, COUNT(*) AS n FROM sync_imports GROUP BY account_id').all())
      .toMatchObject([{ account_id: 'acct-1', n: 2 }, { account_id: 'acct-2', n: 2 }]);
    expect(new Set(store.listAccounts().map((a) => a.id))).toEqual(new Set(['acct-1', 'acct-2']));
    db.close();
  });
});

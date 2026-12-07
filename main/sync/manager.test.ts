import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { createCredentialStore, type SafeStorageLike } from '../credentials';
import { createSyncManager } from './manager';
import { createAllMockAdapters } from './mock-provider';
import { parseSyncInvoke } from '../../shared/sync';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows 파일 잠금 허용 */ }
  }
});

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-sync-manager-'));
  dirs.push(dir);
  const db = await openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups') });
  const safeStorage: SafeStorageLike = {
    isEncryptionAvailable: () => true,
    encryptString: (p) => Buffer.from(`enc:${Buffer.from(p).toString('base64')}`),
    decryptString: (b) => Buffer.from(b.toString().slice(4), 'base64').toString(),
  };
  const credentialPath = join(dir, 'credentials.enc.json');
  const credentialStore = createCredentialStore({ safeStorage, filePath: credentialPath });
  const progress: unknown[] = [];
  const manager = createSyncManager({
    db, credentialStore, adapters: createAllMockAdapters(),
    onProgress: (p) => progress.push(p),
  });
  return { db, manager, credentialPath, progress };
}

describe('모의 provider 전체 라이프사이클', () => {
  it('연결 → 동기화 → 충돌 해결 → 재인증 → 해제가 동작한다', async () => {
    const { db, manager } = await fixture();
    const started = await manager.invoke({ op: 'oauth.start', payload: { input: { provider: 'microsoft-todo' } } }) as { sessionId: string; state: string };
    const connected = await manager.invoke({ op: 'oauth.complete', payload: { input: { sessionId: started.sessionId, state: started.state, code: 'mock-code' } } }) as { accountId: string };
    expect(connected.accountId).toBeTruthy();
    const accounts = await manager.invoke({ op: 'accounts.list' }) as { items: Array<{ state: string; importedCount: number; mock: boolean }> };
    expect(accounts.items).toHaveLength(1);
    expect(accounts.items[0]).toMatchObject({ state: 'connected', importedCount: 0, mock: true });

    const synced = await manager.invoke({ op: 'sync.start', payload: { input: { accountId: connected.accountId } } }) as { imported: number };
    expect(synced.imported).toBe(7);

    db.prepare("UPDATE sync_imports SET local_edited = 1, external_updated_at = '2000-01-01T00:00:00.000Z' WHERE external_id = 'microsoft-todo-item-0'").run();
    await manager.invoke({ op: 'sync.start', payload: { input: { accountId: connected.accountId } } });
    const conflicts = await manager.invoke({ op: 'conflicts.list' }) as { items: Array<{ id: string }> };
    expect(conflicts.items).toHaveLength(1);
    await manager.invoke({ op: 'conflicts.resolve', payload: { input: { conflictId: conflicts.items[0].id, resolution: 'local' } } });

    const reauth = await manager.invoke({ op: 'account.reauth', payload: { input: { accountId: connected.accountId } } }) as { sessionId: string; state: string };
    await manager.invoke({ op: 'oauth.complete', payload: { input: { sessionId: reauth.sessionId, state: reauth.state, code: 'mock-code' } } });
    const after = await manager.invoke({ op: 'accounts.list' }) as { items: Array<{ state: string }> };
    expect(after.items).toHaveLength(1);
    expect(after.items[0].state).toBe('connected');

    const disconnected = await manager.invoke({ op: 'account.disconnect', payload: { input: { accountId: connected.accountId, keepLocal: true } } }) as { keptLocal: boolean };
    expect(disconnected.keptLocal).toBe(true);
    const final = await manager.invoke({ op: 'accounts.list' }) as { items: unknown[] };
    expect(final.items).toHaveLength(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sync_imports').get()).toMatchObject({ n: 7 }); // 로컬 유지 선택
    manager.dispose();
    db.close();
  });

  it('토큰은 DB/응답/로그에 노출되지 않고 해제 시 제거된다', async () => {
    const { db, manager, credentialPath } = await fixture();
    const started = await manager.invoke({ op: 'oauth.start', payload: { input: { provider: 'gmail' } } }) as { sessionId: string; state: string; authorizeUrl: string };
    expect(started.authorizeUrl).not.toContain('mock.');
    const connected = await manager.invoke({ op: 'oauth.complete', payload: { input: { sessionId: started.sessionId, state: started.state, code: 'mock-code' } } }) as { accountId: string };
    const encrypted = readFileSync(credentialPath, 'utf8');
    expect(encrypted).toContain('"ct"');
    expect(encrypted).not.toContain('mock.');
    const dbRaw = readFileSync(join(dirOf(db), 'test.db'));
    expect(dbRaw.includes(Buffer.from('accessToken'))).toBe(false);
    const all = await manager.invoke({ op: 'accounts.list' });
    expect(JSON.stringify(all)).not.toContain('accessToken');
    await manager.invoke({ op: 'account.disconnect', payload: { input: { accountId: connected.accountId, keepLocal: false } } });
    expect(readFileSync(credentialPath, 'utf8')).not.toContain('sync.');
    expect(db.prepare('SELECT COUNT(*) AS n FROM sync_imports').get()).toMatchObject({ n: 0 });
    manager.dispose();
    db.close();
  });

  it('IPC envelope와 op 화이트리스트를 검증한다', () => {
    expect(parseSyncInvoke({ op: 'accounts.list' })).toMatchObject({ op: 'accounts.list' });
    expect(() => parseSyncInvoke({ op: 'oauth.start', payload: {} })).toThrow();
    expect(() => parseSyncInvoke({ op: 'sync.drop' })).toThrow();
  });
});

function dirOf(db: { name: string }): string {
  return db.name.substring(0, db.name.lastIndexOf('\\'));
}

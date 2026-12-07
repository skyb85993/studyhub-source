import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { createCredentialStore, type SafeStorageLike } from '../credentials';
import { createSyncManager } from './manager';
import { mockFetch, response, tokenResponse } from './microsoft/mock-http';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { try { rmSync(d, { recursive: true, force: true }); } catch { /* 잠금 허용 */ } } });

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-ms-manager-'));
  dirs.push(dir);
  const db = await openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups') });
  const safeStorage: SafeStorageLike = {
    isEncryptionAvailable: () => true,
    encryptString: (p) => Buffer.from(`enc:${Buffer.from(p).toString('base64')}`),
    decryptString: (b) => Buffer.from(b.toString().slice(4), 'base64').toString(),
  };
  const credentialPath = join(dir, 'credentials.enc.json');
  const credentialStore = createCredentialStore({ safeStorage, filePath: credentialPath });
  const bytes = Buffer.from('onedrive test bytes');
  const onFileImported = vi.fn();
  const tokenScopes = (scopes: string) => tokenResponse(scopes.split(' '));
  const fetchImpl = mockFetch((url, init) => {
    if (url.includes('login.microsoftonline.com') && url.includes('/token')) {
      return tokenScopes(String(new URLSearchParams(init?.body ?? '').get('scope') ?? 'offline_access Tasks.Read'));
    }
    if (url.includes('/me/todo/lists?')) return response(200, { value: [{ id: 'list1', displayName: '할 일' }] });
    if (url.includes('/tasks/delta')) return response(200, {
      value: [{ id: 't1', title: '그래프 과제', status: 'notStarted', lastModifiedDateTime: '2026-11-24T00:00:00Z' }],
      '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/todo/lists/list1/tasks/delta?$deltatoken=x',
    });
    if (url.includes('/me/drive/root/delta')) return response(200, {
      value: [{ id: 'file1', name: 'report.txt', size: bytes.length, file: { mimeType: 'text/plain' }, lastModifiedDateTime: '2026-11-24T00:00:00Z' }],
      '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/drive/root/delta?$token=y',
    });
    if (url.includes('/children')) return response(200, { value: [{ id: 'file1', name: 'report.txt', size: bytes.length, file: {} }] });
    if (url.includes('/me/drive/items/file1')) return response(200, {
      id: 'file1', name: 'report.txt', size: bytes.length, file: {},
      parentReference: { id: 'approved-folder' },
      '@microsoft.graph.downloadUrl': 'https://contemy.sharepoint.com/_layouts/download.aspx?doc=file1',
    });
    if (url.includes('download.aspx')) return {
      status: 200, ok: true, headers: {}, json: async () => ({}), text: async () => '',
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    };
    if (init?.method === 'POST' && url.includes('/tasks')) return response(201, { id: 'created' });
    return response(404, {});
  });
  const manager = createSyncManager({
    db, credentialStore, microsoftFetch: fetchImpl, downloadRoot: join(dir, 'downloads'),
    getMicrosoftConfig: () => ({ clientId: '11111111-2222-3333-4444-555555555555', tenant: 'common' }),
    onFileImported,
  });
  return { db, manager, credentialPath, onFileImported, bytes };
}

async function connect(manager: ReturnType<typeof createSyncManager>, provider: string, scopes?: string[]) {
  const started = await manager.invoke({ op: 'oauth.start', payload: { input: { provider, ...(scopes ? { scopes } : {}) } } }) as { sessionId: string; state: string; mock: boolean; authorizeUrl: string };
  const done = await manager.invoke({ op: 'oauth.complete', payload: { input: { sessionId: started.sessionId, state: started.state, code: 'auth-code' } } }) as { accountId: string };
  return { ...done, started };
}

describe('Microsoft 실제 provider 라이프사이클 (mocked HTTP)', () => {
  it('To Do 연결→동기화→별도 쓰기 동의→명시적 추가→해제', async () => {
    const { db, manager, credentialPath } = await fixture();
    const connected = await connect(manager, 'microsoft-todo');
    expect(connected.started.mock).toBe(false);
    expect(connected.started.authorizeUrl).toContain('login.microsoftonline.com');
    const accounts = await manager.invoke({ op: 'accounts.list' }) as { items: Array<{ state: string; mock: boolean; writeConsented: boolean }> };
    expect(accounts.items[0]).toMatchObject({ state: 'connected', mock: false, writeConsented: false });

    const synced = await manager.invoke({ op: 'sync.start', payload: { input: { accountId: connected.accountId } } }) as { imported: number };
    expect(synced.imported).toBe(1);
    expect(db.prepare('SELECT external_id FROM sync_imports').get()).toMatchObject({ external_id: 'list1:t1' });

    await expect(manager.invoke({ op: 'microsoft.tasks.add', payload: { input: { accountId: connected.accountId, listId: 'list1', title: '새 할 일' } } }))
      .rejects.toMatchObject({ code: 'AUTH_FAILED' });

    const consent = await manager.invoke({ op: 'microsoft.write.consent', payload: { input: { accountId: connected.accountId } } }) as { sessionId: string; state: string };
    await manager.invoke({ op: 'oauth.complete', payload: { input: { sessionId: consent.sessionId, state: consent.state, code: 'auth-code' } } });
    const after = await manager.invoke({ op: 'accounts.list' }) as { items: Array<{ writeConsented: boolean }> };
    expect(after.items[0].writeConsented).toBe(true);
    await expect(manager.invoke({ op: 'microsoft.tasks.add', payload: { input: { accountId: connected.accountId, listId: 'list1', title: '새 할 일' } } }))
      .resolves.toMatchObject({ id: 'created' });

    const raw = readFileSync(credentialPath, 'utf8');
    expect(raw).not.toContain('MOCK_GRAPH_ACCESS_TOKEN_SECRET');
    expect(raw).not.toContain('MOCK_GRAPH_REFRESH_TOKEN_SECRET');
    await manager.invoke({ op: 'account.disconnect', payload: { input: { accountId: connected.accountId, keepLocal: false } } });
    manager.dispose();
    db.close();
  });

  it('승인 폴더가 없으면 매니저가 다운로드를 거부한다', async () => {
    const { manager } = await fixture();
    const connected = await connect(manager, 'onedrive');
    await expect(manager.invoke({ op: 'microsoft.download', payload: {
      input: { accountId: connected.accountId, fileId: 'file1', name: 'report.txt', size: 18 },
    } })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    manager.dispose();
  });

  it('OneDrive 폴더 탐색·다운로드·연결 해제가 격리되어 동작한다', async () => {
    const { manager, onFileImported, bytes } = await fixture();
    const connected = await connect(manager, 'onedrive');
    const folders = await manager.invoke({ op: 'microsoft.folders.list', payload: { input: { accountId: connected.accountId } } }) as { items: Array<{ id: string; name: string }> };
    expect(folders.items).toHaveLength(1);
    await manager.invoke({ op: 'microsoft.folders.approve', payload: { input: { accountId: connected.accountId, folderId: 'approved-folder', name: '승인 폴더' } } });
    const downloaded = await manager.invoke({ op: 'microsoft.download', payload: { input: { accountId: connected.accountId, fileId: 'file1', name: 'report.txt', size: bytes.length } } }) as { sha256: string };
    expect(downloaded.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(onFileImported).toHaveBeenCalled();
    expect(JSON.stringify(downloaded)).not.toContain('localPath');
    const usage = await manager.invoke({ op: 'microsoft.storage.usage', payload: { input: { accountId: connected.accountId } } }) as { files: number; bytes: number };
    expect(usage).toMatchObject({ files: 1, bytes: bytes.length });
    await manager.invoke({ op: 'account.disconnect', payload: { input: { accountId: connected.accountId, keepLocal: true } } });
    manager.dispose();
  });
});

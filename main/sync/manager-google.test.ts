import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { createCredentialStore, type SafeStorageLike } from '../credentials';
import { createSyncManager } from './manager';
import { mockFetch, response, tokenResponse } from './google/mock-http';
import { GOOGLE_SCOPES } from './google/auth';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { try { rmSync(d, { recursive: true, force: true }); } catch { /* 잠금 허용 */ } } });

function getUrl(url: URL): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const req = get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, text: body }));
    });
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(new Error('timeout')));
  });
}

async function fixture(batchScopes?: readonly string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-google-manager-'));
  dirs.push(dir);
  const db = await openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups') });
  const safeStorage: SafeStorageLike = {
    isEncryptionAvailable: () => true,
    encryptString: (p) => Buffer.from(`enc:${Buffer.from(p).toString('base64')}`),
    decryptString: (b) => Buffer.from(b.toString().slice(4), 'base64').toString(),
  };
  const credentialPath = join(dir, 'credentials.enc.json');
  const credentialStore = createCredentialStore({ safeStorage, filePath: credentialPath });
  const bytes = Buffer.from('google manager bytes');
  const onGoogleFileImported = vi.fn();
  let subject = 'google-test-subject';
  const revoke = vi.fn(() => response(200, {}));
  const fetchImpl = mockFetch((url, init) => {
    if (url.endsWith('/userinfo')) return response(200, { sub: subject });
    if (url.includes('/token') && batchScopes) return tokenResponse([...batchScopes]);
    if (url.includes('/token')) return tokenResponse([...GOOGLE_SCOPES.driveRead, ...GOOGLE_SCOPES.gmailRead, ...GOOGLE_SCOPES.calendarRead, ...GOOGLE_SCOPES.calendarWrite]);
    if (url.includes('/revoke')) return revoke();
    if (url.includes('/changes/startPageToken')) return response(200, { startPageToken: 'start-1' });
    if (url.includes('/changes?')) return response(200, {
      changes: [{ fileId: 'f1', file: { id: 'f1', name: 'a.txt', mimeType: 'text/plain', size: String(bytes.length), modifiedTime: '2026-11-24T00:00:00Z', parents: ['folder1'] } }],
      newStartPageToken: 'sync-2',
    });
    if (url.includes('/files/f1?fields=')) return response(200, { id: 'f1', name: 'a.txt', mimeType: 'text/plain', size: String(bytes.length), parents: ['folder1'] });
    if (url.includes('/files/folder1?fields=')) return response(200, { id: 'folder1', parents: ['root'] });
    if (url.includes('files?q=')) return response(200, { files: [{ id: 'f1', name: 'a.txt', mimeType: 'text/plain', size: String(bytes.length) }] });
    if (url.includes('alt=media') || url.includes('/export?')) return {
      status: 200, ok: true, headers: {}, json: async () => ({}), text: async () => '',
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
    };
    if (url.includes('/users/me/calendarList')) return response(200, { items: [{ id: 'cal-a', summary: '학사', primary: true }] });
    if (url.includes('/calendars/cal-a/events') && init?.method === 'POST') return response(201, { id: 'created-event' });
    if (url.includes('/calendars/cal-a/events')) return response(200, {
      items: [{ id: 'e1', summary: '시험', start: { dateTime: '2026-11-24T10:00:00+09:00' }, end: { dateTime: '2026-11-24T11:00:00+09:00' }, updated: '2026-11-24T00:00:00Z' }],
      nextSyncToken: 'sync-cal',
    });
    if (url.includes('/messages?')) return response(200, { messages: [] });
    return response(404, {});
  });
  const opened: string[] = [];
  const completed: Array<{ accountId: string; provider: string }> = [];
  const manager = createSyncManager({
    db, credentialStore, googleFetch: fetchImpl, googleDownloadRoot: join(dir, 'google-downloads'),
    getGoogleConfig: () => ({ clientId: '123456789-abc.apps.googleusercontent.com' }),
    onGoogleFileImported,
    onOAuthComplete: (event) => completed.push(event),
    oauth: { openExternal: async (url) => { opened.push(url); } },
  });
  return { db, manager, credentialStore, credentialPath, onGoogleFileImported, bytes, opened, completed, revoke, setSubject: (value: string) => { subject = value; } };
}

async function connect(manager: ReturnType<typeof createSyncManager>, provider: string) {
  const started = await manager.invoke({ op: 'oauth.start', payload: { input: { provider } } }) as { sessionId: string; state: string; mock: boolean; authorizeUrl: string };
  const done = await manager.invoke({ op: 'oauth.complete', payload: { input: { sessionId: started.sessionId, state: started.state, code: 'auth-code' } } }) as { accountId: string };
  return { ...done, started };
}

describe('Google 실제 provider 라이프사이클 (mocked HTTP)', () => {
  it('한 번 연 브라우저에서 받은 권한에 따라 세 서비스를 연결하고 다시 연결해도 계정을 중복 생성하지 않는다', async () => {
    const readScopes = [...GOOGLE_SCOPES.driveRead, ...GOOGLE_SCOPES.gmailRead, ...GOOGLE_SCOPES.calendarRead];
    const { db, manager, opened, revoke } = await fixture(readScopes);
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const started = await manager.invoke({ op: 'oauth.google.start' }) as { sessionId: string; state: string; redirectUri: string };
        expect(opened).toHaveLength(attempt + 1);
        const authorize = new URL(opened[attempt]!);
        expect(authorize.searchParams.get('scope')?.split(' ')).toEqual(['openid', ...readScopes]);
        expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
        const redirect = new URL(started.redirectUri);
        redirect.searchParams.set('code', 'auth-code');
        redirect.searchParams.set('state', started.state);
        expect((await getUrl(redirect)).status).toBe(200);
      }
      const accounts = await manager.invoke({ op: 'accounts.list' }) as { items: Array<{ id: string; provider: string }> };
      expect(accounts.items.map((account) => account.provider).sort()).toEqual(['gmail', 'google-calendar', 'google-drive']);
      const drive = accounts.items.find((account) => account.provider === 'google-drive')!;
      const calendar = accounts.items.find((account) => account.provider === 'google-calendar')!;
      await manager.invoke({ op: 'account.disconnect', payload: { input: { accountId: drive.id, keepLocal: true } } });
      expect(revoke).not.toHaveBeenCalled();
      await expect(manager.invoke({ op: 'google.calendars.list', payload: { input: { accountId: calendar.id } } }))
        .resolves.toMatchObject({ items: [{ id: 'cal-a' }] });
    } finally { manager.dispose(); db.close(); }
  });

  it('일부 읽기 권한만 받으면 승인된 서비스만 연결하고 나머지 권한을 안내한다', async () => {
    const { db, manager } = await fixture(GOOGLE_SCOPES.gmailRead);
    try {
      const started = await manager.invoke({ op: 'oauth.google.start' }) as { sessionId: string; state: string; redirectUri: string };
      const redirect = new URL(started.redirectUri);
      redirect.searchParams.set('code', 'auth-code');
      redirect.searchParams.set('state', started.state);
      expect((await getUrl(redirect)).status).toBe(200);
      const result = await manager.invoke({ op: 'oauth.google.status', payload: { input: { sessionId: started.sessionId } } });
      expect(result).toEqual({ state: 'completed', connected: ['gmail'], declined: ['google-drive', 'google-calendar'] });
      const accounts = await manager.invoke({ op: 'accounts.list' }) as { items: Array<{ provider: string }> };
      expect(accounts.items.map((account) => account.provider)).toEqual(['gmail']);
    } finally { manager.dispose(); db.close(); }
  });

  it('브라우저에서 Google 승인을 취소하면 대기를 종료하고 다시 연결할 수 있다', async () => {
    const { db, manager } = await fixture(GOOGLE_SCOPES.gmailRead);
    try {
      const started = await manager.invoke({ op: 'oauth.google.start' }) as { sessionId: string; state: string; redirectUri: string };
      const redirect = new URL(started.redirectUri);
      redirect.searchParams.set('error', 'access_denied');
      redirect.searchParams.set('state', started.state);
      expect((await getUrl(redirect)).status).toBe(400);
      const result = await manager.invoke({ op: 'oauth.google.status', payload: { input: { sessionId: started.sessionId } } });
      expect(result).toMatchObject({ state: 'error' });
      expect(await manager.invoke({ op: 'accounts.list' })).toEqual({ items: [] });
      await expect(manager.invoke({ op: 'oauth.google.start' })).resolves.toMatchObject({ sessionId: expect.any(String) });
    } finally { manager.dispose(); db.close(); }
  });

  it('다른 Google 계정의 권한은 독립적으로 폐기할 수 있다', async () => {
    const { db, manager, revoke, setSubject } = await fixture(GOOGLE_SCOPES.gmailRead);
    try {
      for (const subject of ['first-google-subject', 'second-google-subject']) {
        setSubject(subject);
        const started = await manager.invoke({ op: 'oauth.google.start' }) as { state: string; redirectUri: string };
        const redirect = new URL(started.redirectUri);
        redirect.searchParams.set('code', 'auth-code');
        redirect.searchParams.set('state', started.state);
        expect((await getUrl(redirect)).status).toBe(200);
      }
      const accounts = await manager.invoke({ op: 'accounts.list' }) as { items: Array<{ id: string }> };
      expect(accounts.items).toHaveLength(2);
      await manager.invoke({ op: 'account.disconnect', payload: { input: { accountId: accounts.items[0]!.id, keepLocal: true } } });
      expect(revoke).toHaveBeenCalledOnce();
    } finally { manager.dispose(); db.close(); }
  });

  it('Drive 연결→승인→다운로드→해제가 동작하고 평문 토큰이 없다', async () => {
    const { db, manager, credentialPath, onGoogleFileImported, bytes } = await fixture();
    const connected = await connect(manager, 'google-drive');
    expect(connected.started.mock).toBe(false);
    expect(connected.started.authorizeUrl).toContain('accounts.google.com');
    const accounts = await manager.invoke({ op: 'accounts.list' }) as { items: Array<{ mock: boolean; state: string }> };
    expect(accounts.items[0]).toMatchObject({ mock: false, state: 'connected' });

    await expect(manager.invoke({ op: 'google.drive.download', payload: {
      input: { accountId: connected.accountId, fileId: 'f1', name: 'a.txt', size: bytes.length },
    } })).rejects.toMatchObject({ code: 'AUTH_FAILED' });

    await manager.invoke({ op: 'google.folders.approve', payload: {
      input: { accountId: connected.accountId, folderId: 'folder1', name: '승인 폴더' },
    } });
    const downloaded = await manager.invoke({ op: 'google.drive.download', payload: {
      input: { accountId: connected.accountId, fileId: 'f1', name: 'a.txt', size: bytes.length },
    } }) as { sha256: string };
    expect(downloaded.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(onGoogleFileImported).toHaveBeenCalled();
    const usage = await manager.invoke({ op: 'google.drive.storage.usage', payload: { input: { accountId: connected.accountId } } }) as { files: number; bytes: number };
    expect(usage).toMatchObject({ files: 1, bytes: bytes.length });

    const synced = await manager.invoke({ op: 'sync.start', payload: { input: { accountId: connected.accountId } } }) as { imported: number };
    expect(synced.imported).toBe(1);
    const raw = readFileSync(credentialPath, 'utf8');
    expect(raw).not.toContain('GOOGLE_ACCESS_TOKEN_SECRET');
    expect(raw).not.toContain('GOOGLE_REFRESH_TOKEN_SECRET');
    await manager.invoke({ op: 'account.disconnect', payload: { input: { accountId: connected.accountId, keepLocal: false } } });
    manager.dispose();
    db.close();
  });

  it('Calendar 별도 쓰기 동의 전에는 원격 생성이 거부된다', async () => {
    const { manager } = await fixture();
    const connected = await connect(manager, 'google-calendar');
    await expect(manager.invoke({ op: 'google.calendar.addEvent', payload: {
      input: { accountId: connected.accountId, calendarId: 'cal-a', title: '새 일정', startAt: '2026-11-24T10:00:00+09:00' },
    } })).rejects.toMatchObject({ code: 'AUTH_FAILED' });

    const consent = await manager.invoke({ op: 'google.calendar.write.consent', payload: { input: { accountId: connected.accountId } } }) as { sessionId: string; state: string };
    await manager.invoke({ op: 'oauth.complete', payload: { input: { sessionId: consent.sessionId, state: consent.state, code: 'auth-code' } } });
    const accounts = await manager.invoke({ op: 'accounts.list' }) as { items: Array<{ writeConsented: boolean }> };
    expect(accounts.items[0].writeConsented).toBe(true);
    await expect(manager.invoke({ op: 'google.calendar.addEvent', payload: {
      input: { accountId: connected.accountId, calendarId: 'cal-a', title: '새 일정', startAt: '2026-11-24T10:00:00+09:00' },
    } })).resolves.toMatchObject({ id: 'created-event' });
    manager.dispose();
  });

  it('Gmail 필터/본문/후보는 읽기 전용으로 제공된다', async () => {
    const { manager } = await fixture();
    const connected = await connect(manager, 'gmail');
    const filters = await manager.invoke({ op: 'google.gmail.filters', payload: {
      input: { accountId: connected.accountId, labelIds: ['INBOX'], query: 'after:2026/11/01' },
    } });
    expect(filters).toMatchObject({ labelIds: ['INBOX'], query: 'after:2026/11/01' });
    const messages = await manager.invoke({ op: 'google.gmail.messages', payload: { input: { accountId: connected.accountId } } });
    expect(messages).toMatchObject({ items: [] });
    manager.dispose();
  });

  it('루프백 콜백이 토큰 교환/저장을 마친 뒤에만 성공 페이지를 반환한다', async () => {
    const { db, manager, credentialPath, opened, completed } = await fixture();
    const started = await manager.invoke({ op: 'oauth.start', payload: { input: { provider: 'google-drive' } } }) as {
      sessionId: string; state: string; redirectUri: string; mock: boolean;
    };
    expect(started.mock).toBe(false);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toContain('accounts.google.com');

    const redirect = new URL(started.redirectUri);
    redirect.searchParams.set('code', 'auth-code');
    redirect.searchParams.set('state', started.state);
    const response1 = await getUrl(redirect);
    expect(response1.status).toBe(200);
    expect(response1.text).toContain('세션 저장이 완료되었습니다');
    expect(completed).toEqual([{ accountId: expect.any(String), provider: 'google-drive' }]);

    const accounts = await manager.invoke({ op: 'accounts.list' }) as { items: Array<{ id: string; provider: string; state: string; mock: boolean }> };
    expect(accounts.items).toHaveLength(1);
    expect(accounts.items[0]).toMatchObject({ provider: 'google-drive', state: 'connected', mock: false });
    const raw = readFileSync(credentialPath, 'utf8');
    expect(raw).not.toContain('GOOGLE_ACCESS_TOKEN_SECRET');
    expect(raw).not.toContain('GOOGLE_REFRESH_TOKEN_SECRET');
    manager.dispose();
    db.close();
  });

  it('토큰 교환이 실패하면 브라우저에 실패를 표시하고 계정을 만들지 않는다', async () => {
    const { db, credentialStore } = await fixture();
    const bad = createSyncManager({
      db, credentialStore,
      googleFetch: mockFetch((url) => url.includes('/token') ? response(400, { error: 'invalid_grant' }) : response(404, {})),
      getGoogleConfig: () => ({ clientId: '123456789-abc.apps.googleusercontent.com' }),
      oauth: { openExternal: async () => undefined },
    });
    const started = await bad.invoke({ op: 'oauth.start', payload: { input: { provider: 'google-drive' } } }) as {
      sessionId: string; state: string; redirectUri: string;
    };
    const redirect = new URL(started.redirectUri);
    redirect.searchParams.set('code', 'auth-code');
    redirect.searchParams.set('state', started.state);
    const response1 = await getUrl(redirect);
    expect(response1.status).toBe(400);
    expect(response1.text).toContain('StudyHub 로그인이 완료되지 않았습니다');
    const accounts = await bad.invoke({ op: 'accounts.list' }) as { items: unknown[] };
    expect(accounts.items).toHaveLength(0);
    bad.dispose();
    db.close();
  });

  it('Google 읽기 scope가 누락되면 연결을 거부한다 (묵시적 승격 금지)', async () => {
    const { db, credentialStore } = await fixture();
    const bad = createSyncManager({
      db, credentialStore,
      googleFetch: mockFetch((url) => url.includes('/token')
        ? response(200, { access_token: 'limited', scope: 'openid', expires_in: 3600 })
        : response(404, {})),
      getGoogleConfig: () => ({ clientId: '123456789-abc.apps.googleusercontent.com' }),
    });
    const started = await bad.invoke({ op: 'oauth.start', payload: { input: { provider: 'gmail' } } }) as { sessionId: string; state: string };
    await expect(bad.invoke({ op: 'oauth.complete', payload: {
      input: { sessionId: started.sessionId, state: started.state, code: 'auth-code' },
    } })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    expect(GOOGLE_SCOPES.gmailRead).toContain('https://www.googleapis.com/auth/gmail.readonly');
    bad.dispose();
    db.close();
  });
});

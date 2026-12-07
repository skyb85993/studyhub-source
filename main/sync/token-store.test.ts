import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCredentialStore, type SafeStorageLike } from '../credentials';
import { createSyncTokenStore } from './token-store';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) {
    try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows 파일 잠금 허용 */ }
  }
});

function fixture(available = true) {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-token-'));
  dirs.push(dir);
  const safeStorage: SafeStorageLike = {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.from(`enc:${Buffer.from(plain).toString('base64')}`),
    decryptString: (buf) => Buffer.from(buf.toString().slice(4), 'base64').toString(),
  };
  const credentialStore = createCredentialStore({ safeStorage, filePath: join(dir, 'credentials.enc.json') });
  return { credentialStore, filePath: join(dir, 'credentials.enc.json') };
}

const token = {
  accessToken: 'super-secret-access-token-DO-NOT-LEAK',
  refreshToken: 'refresh-DO-NOT-LEAK',
  expiresAt: '2026-12-01T00:00:00.000Z',
  scopes: ['Tasks.Read'],
  obtainedAt: '2026-11-24T00:00:00.000Z',
};

describe('연동 토큰 저장 보안', () => {
  it('암호화된 자격증명 파일에 토큰 평문이 없다', () => {
    const { credentialStore, filePath } = fixture();
    const store = createSyncTokenStore(credentialStore);
    store.save('acct-1', 'microsoft-todo', token);
    const raw = readFileSync(filePath, 'utf8');
    expect(raw).not.toContain(token.accessToken);
    expect(raw).not.toContain(token.refreshToken!);
    expect(raw).toContain('"ct"');
    expect(store.get('acct-1')?.accessToken).toBe(token.accessToken);
  });

  it('계정별로 격리되고 삭제하면 복구할 수 없다', () => {
    const { credentialStore } = fixture();
    const store = createSyncTokenStore(credentialStore);
    store.save('a', 'gmail', { ...token, accessToken: 'token-a' });
    store.save('b', 'google-drive', { ...token, accessToken: 'token-b' });
    expect(store.get('a')?.accessToken).toBe('token-a');
    expect(store.get('b')?.accessToken).toBe('token-b');
    expect(store.delete('a')).toBe(true);
    expect(store.get('a')).toBeNull();
    expect(store.get('b')?.accessToken).toBe('token-b');
  });

  it('암호화 불가 환경에서는 저장/읽기를 거부한다 (fail-closed)', () => {
    const { credentialStore } = fixture(false);
    const store = createSyncTokenStore(credentialStore);
    expect(() => store.save('a', 'gmail', token)).toThrow();
    expect(() => store.get('a')).toThrow();
  });

  it('replace는 기존 암호문을 교체한다', () => {
    const { credentialStore } = fixture();
    const store = createSyncTokenStore(credentialStore);
    store.save('a', 'gmail', token);
    store.save('a', 'gmail', { ...token, accessToken: 'rotated' });
    expect(store.get('a')?.accessToken).toBe('rotated');
  });
});

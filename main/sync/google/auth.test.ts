import { describe, expect, it, vi } from 'vitest';
import { createGoogleAuth, GOOGLE_SCOPES } from './auth';
import { assertGoogleUrl, createGoogleClient } from './http';
import { mockFetch, response, tokenResponse } from './mock-http';

const cfg = { clientId: '123456789-abc.apps.googleusercontent.com', redirectUri: 'http://127.0.0.1:54321/callback' };

describe('Google 인증/HTTP', () => {
  it('최소 scope + PKCE S256 + offline 동의 URL을 만든다', () => {
    const auth = createGoogleAuth({ ...cfg, fetchImpl: mockFetch(() => tokenResponse([])) });
    const url = new URL(auth.authorizeUrl([...GOOGLE_SCOPES.driveRead], 'state-1', 'challenge-1'));
    expect(url.hostname).toBe('accounts.google.com');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-1');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('scope')).toContain('drive.readonly');
    expect(url.toString()).not.toContain('GOOGLE_ACCESS');
  });

  it('토큰 교환/갱신/폐기를 mocked HTTP로 검증한다', async () => {
    const revoke = vi.fn(() => response(200, {}));
    const auth = createGoogleAuth({
      ...cfg,
      fetchImpl: mockFetch((url, init) => {
        if (url.includes('/revoke')) return revoke();
        const body = new URLSearchParams(init?.body ?? '');
        expect(body.get('client_id')).toBe(cfg.clientId);
        return tokenResponse([...GOOGLE_SCOPES.gmailRead]);
      }),
    });
    const token = await auth.exchange({ code: 'code', codeVerifier: 'verifier', scopes: [...GOOGLE_SCOPES.gmailRead] });
    expect(token.refreshToken).toContain('GOOGLE_REFRESH');
    const refreshed = await auth.refresh(token);
    expect(refreshed.accessToken).toContain('GOOGLE_ACCESS');
    expect(await auth.revoke(token)).toBe(true);
    expect(revoke).toHaveBeenCalled();
  });

  it('Client ID가 없으면 연결을 거부한다', () => {
    expect(() => createGoogleAuth({ ...cfg, clientId: '', fetchImpl: mockFetch(() => tokenResponse([])) })).toThrow();
  });

  it('401 토큰 갱신, 429 백오프, 호스트 허용목록을 적용한다', async () => {
    let calls = 0;
    const onToken = vi.fn();
    const client = createGoogleClient({
      fetchImpl: mockFetch(() => {
        calls += 1;
        return calls === 1 ? response(401, {}) : response(200, { items: [] });
      }),
      getToken: () => ({ accessToken: 'a', refreshToken: 'r', expiresAt: null, scopes: [], obtainedAt: '' }),
      refresh: async () => ({ accessToken: 'b', refreshToken: 'r', expiresAt: null, scopes: [], obtainedAt: '' }),
      onToken,
    });
    await client.request('https://www.googleapis.com/calendar/v3/users/me/calendarList');
    expect(calls).toBe(2);
    expect(onToken).toHaveBeenCalledTimes(1);

    const sleep = vi.fn(async () => undefined);
    let throttled = 0;
    const limited = createGoogleClient({
      fetchImpl: mockFetch(() => { throttled += 1; return response(429, {}); }),
      getToken: () => ({ accessToken: 'a', refreshToken: 'r', expiresAt: null, scopes: [], obtainedAt: '' }),
      sleep,
    });
    await expect(limited.request('https://www.googleapis.com/drive/v3/files')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(throttled).toBe(5);
    expect(sleep).toHaveBeenCalledTimes(4);
    expect(() => assertGoogleUrl('https://evil.example.com/x')).toThrow();
  });
});

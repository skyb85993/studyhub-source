import { describe, expect, it, vi } from 'vitest';
import { createMicrosoftAuth, MS_SCOPES } from './auth';
import { mockFetch, response, tokenResponse } from './mock-http';

const cfg = { clientId: '11111111-2222-3333-4444-555555555555', tenant: 'common', redirectUri: 'http://127.0.0.1:12345/callback' };

describe('Microsoft 인증', () => {
  it('개인/조직 공용 authorize URL에 PKCE S256과 최소 읽기 권한을 포함한다', () => {
    const auth = createMicrosoftAuth({ ...cfg, fetchImpl: mockFetch(() => tokenResponse()) });
    const url = new URL(auth.authorizeUrl([...MS_SCOPES.todoRead], 'state-123', 'challenge-abc'));
    expect(url.hostname).toBe('login.microsoftonline.com');
    expect(url.pathname).toContain('/common/oauth2/v2.0/authorize');
    expect(url.searchParams.get('client_id')).toBe(cfg.clientId);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBe('challenge-abc');
    expect(url.searchParams.get('scope')).toBe('offline_access Tasks.Read');
    expect(url.searchParams.get('redirect_uri')).toBe(cfg.redirectUri);
    expect(url.searchParams.get('state')).toBe('state-123');
    expect(url.toString()).not.toContain('secret');
  });

  it('code_verifier로 토큰을 교환하고 평문 자격증명을 로그에 남기지 않는다', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const auth = createMicrosoftAuth({ ...cfg, fetchImpl: mockFetch((_url, init) => {
      expect(init?.method).toBe('POST');
      const body = new URLSearchParams(init?.body ?? '');
      expect(body.get('code_verifier')).toBe('verifier-123');
      expect(body.get('grant_type')).toBe('authorization_code');
      return tokenResponse();
    }) });
    const token = await auth.exchange({ code: 'auth-code', codeVerifier: 'verifier-123', scopes: [...MS_SCOPES.todoRead] });
    expect(token.refreshToken).toContain('MOCK');
    expect(token.scopes).toContain('Tasks.Read');
    expect(log.mock.calls.flat().join(' ')).not.toContain('MOCK_GRAPH_ACCESS_TOKEN_SECRET');
    log.mockRestore();
  });

  it('refresh token으로 갱신하고 실패를 정규화한다', async () => {
    const auth = createMicrosoftAuth({ ...cfg, fetchImpl: mockFetch(() => tokenResponse()) });
    const token = await auth.refresh({
      accessToken: 'old', refreshToken: 'refresh', expiresAt: null, scopes: [...MS_SCOPES.todoRead], obtainedAt: '',
    });
    expect(token.accessToken).toContain('MOCK');
    const failing = createMicrosoftAuth({ ...cfg, fetchImpl: mockFetch(() => response(400, { error: 'invalid_grant' })) });
    await expect(failing.refresh({
      accessToken: 'old', refreshToken: 'bad', expiresAt: null, scopes: [], obtainedAt: '',
    })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
  });

  it('Client ID가 없으면 연결을 거부한다', () => {
    expect(() => createMicrosoftAuth({ ...cfg, clientId: '', fetchImpl: mockFetch(() => tokenResponse()) }))
      .toThrow();
  });
});

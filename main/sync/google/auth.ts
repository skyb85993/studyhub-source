/**
 * Google OAuth 2.0 (GOAL-6-3): Authorization Code + PKCE S256 + state + 127.0.0.1 루프백.
 * 사용자가 직접 만든 Google Cloud OAuth 클라이언트 ID만 사용하며 client secret은 없다.
 */
import { assertGoogleUrl, type GoogleFetch, type GoogleResponse, type TokenResult } from './http';
import { SyncError } from '../errors';

export const GOOGLE_SCOPES = {
  driveRead: ['https://www.googleapis.com/auth/drive.readonly'],
  gmailRead: ['https://www.googleapis.com/auth/gmail.readonly'],
  calendarRead: ['https://www.googleapis.com/auth/calendar.readonly'],
  calendarWrite: ['https://www.googleapis.com/auth/calendar.events'],
} as const;

const OPENID = 'openid';
const AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const REVOKE = 'https://oauth2.googleapis.com/revoke';
const USERINFO = 'https://openidconnect.googleapis.com/v1/userinfo';

export function createGoogleAuth(options: {
  clientId: string;
  redirectUri: string;
  fetchImpl: GoogleFetch;
}) {
  const clientId = options.clientId.trim();
  if (!clientId) throw new SyncError('AUTH_FAILED', 'Google Cloud OAuth 클라이언트 ID가 설정되지 않았습니다.');

  function authorizeUrl(scopes: string[], state: string, codeChallenge: string): string {
    const url = new URL(AUTHORIZE);
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', options.redirectUri);
    url.searchParams.set('scope', [OPENID, ...scopes].join(' '));
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    return url.toString();
  }

  async function exchange(input: { code: string; codeVerifier: string; scopes: string[]; signal?: AbortSignal }): Promise<TokenResult> {
    return tokenRequest({
      grant_type: 'authorization_code', code: input.code,
      code_verifier: input.codeVerifier, redirect_uri: options.redirectUri,
    }, input.scopes, input.signal);
  }

  async function refresh(token: TokenResult, signal?: AbortSignal): Promise<TokenResult> {
    if (!token.refreshToken) throw new SyncError('TOKEN_EXPIRED', '갱신 토큰이 없습니다. 다시 연결해 주세요.');
    const renewed = await tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refreshToken }, token.scopes, signal);
    return { ...renewed, refreshToken: renewed.refreshToken ?? token.refreshToken };
  }

  async function getSubject(token: TokenResult, signal?: AbortSignal): Promise<string> {
    const response = await options.fetchImpl(USERINFO, {
      headers: { authorization: `Bearer ${token.accessToken}`, accept: 'application/json' },
      signal,
    });
    if (!response.ok) throw new SyncError('AUTH_FAILED', 'Google 계정을 확인하지 못했습니다.');
    const data = await response.json() as { sub?: unknown } | null;
    if (typeof data?.sub !== 'string' || !data.sub || data.sub.length > 255) {
      throw new SyncError('AUTH_FAILED', 'Google 계정을 확인하지 못했습니다.');
    }
    return data.sub;
  }

  /** 연결 해제 시 사용자가 요청한 토큰 폐기. 실패해도 로컬 삭제는 계속 진행한다. */
  async function revoke(token: TokenResult): Promise<boolean> {
    try {
      assertGoogleUrl(REVOKE);
      const response = await options.fetchImpl(REVOKE, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: token.refreshToken ?? token.accessToken }).toString(),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async function tokenRequest(fields: Record<string, string>, scopes: string[], signal?: AbortSignal): Promise<TokenResult> {
    assertGoogleUrl(TOKEN);
    let response: GoogleResponse;
    try {
      response = await options.fetchImpl(TOKEN, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ ...fields, client_id: clientId }).toString(),
        signal,
      });
    } catch {
      if (signal?.aborted) throw new SyncError('CANCELLED', '인증이 취소되었습니다.');
      throw new SyncError('NETWORK', 'Google 인증 서버에 연결할 수 없습니다.', true);
    }
    if (!response.ok) {
      if (response.status === 400 || response.status === 401) throw new SyncError('AUTH_FAILED', '인증에 실패했습니다. OAuth 클라이언트/리다이렉트 설정을 확인해 주세요.');
      throw new SyncError('AUTH_FAILED', `인증 서버 오류 (HTTP ${response.status})`);
    }
    const data = await response.json() as Record<string, unknown>;
    if (typeof data.access_token !== 'string' || !data.access_token) throw new SyncError('AUTH_FAILED', '액세스 토큰을 받지 못했습니다.');
    const expiresIn = Number(data.expires_in ?? 3600);
    return {
      accessToken: data.access_token,
      refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
      expiresAt: new Date(Date.now() + (Number.isFinite(expiresIn) ? expiresIn : 3600) * 1000).toISOString(),
      scopes: typeof data.scope === 'string' ? data.scope.trim().split(/\s+/).filter(Boolean) : scopes,
      obtainedAt: new Date().toISOString(),
    };
  }

  return { clientId, authorizeUrl, exchange, refresh, getSubject, revoke };
}

export type GoogleAuth = ReturnType<typeof createGoogleAuth>;

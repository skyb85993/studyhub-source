/**
 * Microsoft Entra v2 인증 (GOAL-6-2): Authorization Code + PKCE S256 + state + 루프백 콜백.
 * client_id는 사용자가 직접 발급한 값만 사용하며 비밀값은 없다. tenant 'common'은 개인/조직 계정 모두 지원한다.
 */
import { assertGraphUrl, type GraphFetch, type GraphResponse, type TokenResult } from './graph';
import { SyncError } from '../errors';

export const MS_SCOPES = {
  todoRead: ['offline_access', 'Tasks.Read'],
  todoWrite: ['offline_access', 'Tasks.Read', 'Tasks.ReadWrite'],
  onedriveRead: ['offline_access', 'Files.Read'],
} as const;

function endpoint(tenant: string, kind: 'authorize' | 'token'): string {
  const safeTenant = /^[A-Za-z0-9._-]{1,200}$/.test(tenant) ? tenant : 'common';
  return `https://login.microsoftonline.com/${safeTenant}/oauth2/v2.0/${kind}`;
}

export function createMicrosoftAuth(options: {
  clientId: string;
  tenant: string;
  redirectUri: string;
  fetchImpl: GraphFetch;
}) {
  const clientId = options.clientId.trim();
  if (!clientId) throw new SyncError('AUTH_FAILED', 'Entra 앱의 Client ID가 설정되지 않았습니다. 설정에서 사용자 소유 클라이언트를 등록해 주세요.');

  function authorizeUrl(scopes: string[], state: string, codeChallenge: string): string {
    const url = new URL(endpoint(options.tenant, 'authorize'));
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', options.redirectUri);
    url.searchParams.set('scope', scopes.join(' '));
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('prompt', 'select_account');
    return url.toString();
  }

  async function exchange(input: {
    code: string; codeVerifier: string; scopes: string[]; signal?: AbortSignal;
  }): Promise<TokenResult> {
    return tokenRequest({
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: input.codeVerifier,
      redirect_uri: options.redirectUri,
      scope: input.scopes.join(' '),
    }, input.signal);
  }

  async function refresh(token: TokenResult, signal?: AbortSignal): Promise<TokenResult> {
    if (!token.refreshToken) throw new SyncError('TOKEN_EXPIRED', '갱신 토큰이 없습니다. 다시 연결해 주세요.');
    return tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: token.refreshToken,
      client_id: clientId,
      scope: token.scopes.join(' '),
    }, signal);
  }

  async function tokenRequest(fields: Record<string, string>, signal?: AbortSignal): Promise<TokenResult> {
    assertGraphUrl(endpoint(options.tenant, 'token'));
    let response: GraphResponse;
    try {
      response = await options.fetchImpl(endpoint(options.tenant, 'token'), {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ ...fields, client_id: fields.client_id ?? clientId }).toString(),
        signal,
      });
    } catch {
      if (signal?.aborted) throw new SyncError('CANCELLED', '인증이 취소되었습니다.');
      throw new SyncError('NETWORK', '인증 서버에 연결할 수 없습니다.', true);
    }
    if (!response.ok) {
      if (response.status === 401 || response.status === 400) throw new SyncError('AUTH_FAILED', '인증에 실패했습니다. 동의/리다이렉트 설정을 확인해 주세요.');
      throw new SyncError('AUTH_FAILED', `인증 서버 오류 (HTTP ${response.status})`);
    }
    const data = await response.json() as Record<string, unknown>;
    if (typeof data.access_token !== 'string' || data.access_token.length === 0) {
      throw new SyncError('AUTH_FAILED', '액세스 토큰을 받지 못했습니다.');
    }
    const expiresIn = Number(data.expires_in ?? 3600);
    const scopes = typeof data.scope === 'string' && data.scope.trim()
      ? data.scope.split(/\s+/)
      : fields.scope ? fields.scope.split(/\s+/) : [];
    // 토큰 값 자체는 로그/응답에 남기지 않는다.
    return {
      accessToken: data.access_token,
      refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
      expiresAt: new Date(Date.now() + (Number.isFinite(expiresIn) ? expiresIn : 3600) * 1000).toISOString(),
      scopes,
      obtainedAt: new Date().toISOString(),
    };
  }

  return { clientId, tenant: options.tenant, authorizeUrl, exchange, refresh };
}

export type MicrosoftAuth = ReturnType<typeof createMicrosoftAuth>;

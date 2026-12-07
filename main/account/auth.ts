/**
 * StudyHub 계정 인증 (ACCOUNT-02) — Google 전용.
 * 시스템 브라우저 OAuth + PKCE S256 + state + 127.0.0.1 루프백.
 * 세션은 Main에서만 safeStorage로 암호화 저장하고 Renderer에는 공개 정보만 반환한다.
 * 외부 서비스(Drive/Gmail) 권한과 StudyHub 로그인은 별도 세션으로 분리한다.
 */
import type { CredentialStore } from '../credentials';
import { createOAuthCoordinator } from '../sync/oauth';
import type { CloudConfig } from './config';
import type { AccountAuthStatus, AccountSessionView, CloudConfigStatus, CloudIdentity, LocalAccount } from '../../shared/account';
import { isCloudIdentity } from '../../shared/account';

const SESSION_ID = 'account.session';
const SESSION_PREFIX = 'account.session.';
const sessionKey = (id: string) => `${SESSION_PREFIX}${id}`;
const SCOPES = ['openid', 'email', 'profile'];
const PROVIDER = 'google-drive' as const; // 코디네이터 재사용(범위는 StudyHub identity 전용)

type StoredSession = {
  v: 1;
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  identity: CloudIdentity;
  scopes: string[];
};

export type ExchangeResult = {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  identity: CloudIdentity;
};

export type AccountAuthDeps = {
  config: CloudConfig;
  status: CloudConfigStatus;
  credentials: CredentialStore;
  openExternal?: (url: string) => Promise<void>;
  exchange?: (input: { code: string; verifier: string; redirectUri: string; config: CloudConfig }) => Promise<ExchangeResult>;
  refresh?: (refreshToken: string, config: CloudConfig) => Promise<ExchangeResult>;
  now?: () => number;
  onStatus?: (status: AccountAuthStatus) => void;
  onEvent?: (status: AccountAuthStatus) => void;
};

export type AccountAuthService = {
  getStatus: () => AccountAuthStatus;
  start: () => Promise<AccountAuthStatus>;
  complete: (callback: { state?: unknown; code?: unknown; error?: unknown }) => Promise<AccountAuthStatus>;
  cancel: () => Promise<AccountAuthStatus>;
  refresh: () => Promise<AccountAuthStatus>;
  logout: () => Promise<AccountAuthStatus>;
  listAccounts: () => LocalAccount[];
  switchAccount: (id: string) => Promise<AccountAuthStatus>;
  activeCount: () => number;
  /** Main 전용: 동기화 전송에 사용할 유효 액세스 토큰. Renderer IPC에는 노출하지 않는다. */
  getAccessToken: () => Promise<string | null>;
  dispose: () => void;
};

function publicView(session: StoredSession): AccountSessionView {
  return { identity: session.identity, expiresAt: session.expiresAt, scopes: session.scopes };
}

export function createAccountAuthService(deps: AccountAuthDeps): AccountAuthService {
  const now = deps.now ?? (() => Date.now());
  const notify = (next: AccountAuthStatus) => {
    current = next;
    deps.onStatus?.(next);
    deps.onEvent?.(next);
  };
  let current: AccountAuthStatus = { state: 'signed-out', message: '로그아웃 상태입니다.', session: null };

  const readSession = (key: string = SESSION_ID): StoredSession | null => {
    try {
      const parsed = JSON.parse(deps.credentials.get(key)) as StoredSession;
      if (parsed?.v !== 1 || !isCloudIdentity(parsed.identity)) return null;
      return parsed;
    } catch { return null; }
  };

  const writeSession = (key: string, session: StoredSession) => {
    const serialized = JSON.stringify(session);
    if (deps.credentials.listIds().includes(key)) deps.credentials.replace(key, serialized);
    else deps.credentials.set(key, serialized);
  };

  const storeSession = (result: ExchangeResult) => {
    const session: StoredSession = {
      v: 1,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresAt: result.expiresAt,
      identity: result.identity,
      scopes: SCOPES,
    };
    writeSession(SESSION_ID, session);
    writeSession(sessionKey(session.identity.id), session);
    return session;
  };

  const stored = readSession();
  if (stored) {
    // 오프라인/만료 상태라도 세션을 지우지 않는다. 액세스 토큰 만료는 refresh로 복구한다.
    const expired = !(Date.parse(stored.expiresAt) > now());
    current = {
      state: 'signed-in',
      message: expired ? '저장된 세션이 만료되었습니다. 연결 시 갱신합니다.' : '계정에 로그인되었습니다.',
      session: publicView(stored),
    };
  }

  let activeSession: { id: string; redirectUri: string } | null = null;
  // refresh token은 회전되므로 동시 갱신을 하나로 합친다(동기화 요청 다발 대비).
  let tokenRefresh: Promise<string | null> | null = null;
  const applyGrant = async (grant: { code: string; codeVerifier: string }, options: { rethrow?: boolean } = {}) => {
    try {
      const exchange = deps.exchange ?? defaultExchange;
      const result = await exchange({
        code: grant.code, verifier: grant.codeVerifier,
        redirectUri: activeSession?.redirectUri ?? '', config: deps.config,
      });
      const session = storeSession(result);
      activeSession = null;
      notify({ state: 'signed-in', message: 'Google 계정으로 로그인했습니다.', session: publicView(session) });
    } catch (error) {
      notify({ state: 'error', message: error instanceof Error ? error.message : '인증 코드 교환에 실패했습니다.', session: null });
      // 루프백 핸들러가 브라우저에 실패를 표시할 수 있도록 실제 교환 실패는 전파한다.
      if (options.rethrow) throw error;
    }
  };
  const oauth = createOAuthCoordinator({
    openExternal: async () => undefined, // 브라우저 열기는 start()에서 명시적으로 한 번만 수행
    // 루프백 콜백에서 로그인 자동 완료. 토큰 교환/저장이 성공해야 브라우저 완료 페이지가 표시된다.
    onGrant: (grant) => applyGrant(grant, { rethrow: true }),
    onError: (error) => notify({ state: 'error', message: error.message, session: current.session }),
  });

  const ensureReady = () => {
    if (!deps.status.ready) {
      notify({ state: 'error', message: 'Supabase/Google 설정이 없어 로그인할 수 없습니다.', session: current.session });
      throw new Error('cloud configuration missing');
    }
  };

  return {
    getStatus: () => current,
    async start() {
      ensureReady();
      if (!deps.credentials.isAvailable()) {
        notify({ state: 'error', message: 'OS 암호화(safeStorage)를 사용할 수 없어 세션을 저장할 수 없습니다.', session: null });
        throw new Error('safeStorage unavailable');
      }
      // Supabase GoTrue가 중계하는 Google 로그인을 사용해야 코드 교환이 가능하다.
      // 직접 Google 코드는 Supabase 세션으로 교환할 수 없다.
      const started = await oauth.start({
        provider: PROVIDER, scopes: SCOPES, clientId: deps.config.googleClientId,
        lifetimeMs: 15 * 60 * 1000, // 사용자가 브라우저 로그인을 완료할 시간 확보
        delegatedState: true, // GoTrue가 자체 state/flow-state를 검증하므로 왕복 일치를 요구하지 않음
      });
      activeSession = { id: started.sessionId, redirectUri: started.redirectUri };
      if (process.env.STUDYHUB_USER_DATA_DIR) {
        // 격리 E2E 전용: 리다이렉트 주소만 노출(코드/state/토큰은 노출하지 않음).
        (globalThis as typeof globalThis & { __studyhubOAuthRedirect?: string }).__studyhubOAuthRedirect = started.redirectUri;
      }
      const challenge = oauth.challenge(started.sessionId);
      if (!challenge) throw new Error('PKCE challenge를 찾을 수 없습니다.');
      const url = new URL(`${deps.config.supabaseUrl.replace(/\/$/, '')}/auth/v1/authorize`);
      url.searchParams.set('provider', 'google');
      url.searchParams.set('redirect_to', started.redirectUri);
      url.searchParams.set('state', started.state);
      url.searchParams.set('code_challenge', challenge);
      url.searchParams.set('code_challenge_method', 's256');
      url.searchParams.set('scopes', SCOPES.join(' '));
      await (deps.openExternal ?? (async () => undefined))(url.toString());
      notify({ state: 'awaiting-callback', message: '브라우저에서 Google 로그인을 완료해 주세요.', session: null });
      return current;
    },
    async complete(callback) {
      let grant;
      try {
        grant = await oauth.complete(callback);
      } catch (error) {
        notify({ state: 'error', message: error instanceof Error ? error.message : '콜백 검증에 실패했습니다.', session: null });
        return current;
      }
      await applyGrant(grant);
      return current;
    },
    async cancel() {
      if (activeSession) oauth.cancel(activeSession.id);
      activeSession = null;
      notify({ state: 'signed-out', message: '로그인을 취소했습니다.', session: null });
      return current;
    },
    async refresh() {
      const session = readSession();
      if (!session) {
        notify({ state: 'signed-out', message: '로그인 세션이 없습니다.', session: null });
        return current;
      }
      try {
        const result = await (deps.refresh ?? defaultRefresh)(session.refreshToken, deps.config);
        const next = storeSession(result);
        notify({ state: 'signed-in', message: '세션을 갱신했습니다.', session: publicView(next) });
      } catch {
        notify({ state: 'error', message: '세션 갱신에 실패했습니다. 다시 로그인해 주세요.', session: publicView(session) });
      }
      return current;
    },
    async logout() {
      // 활성 세션과 그 계정의 저장 세션을 함께 제거한다. 다른 계정의 저장 세션은 유지한다.
      const active = readSession();
      if (active) deps.credentials.remove(sessionKey(active.identity.id));
      deps.credentials.remove(SESSION_ID);
      notify({ state: 'signed-out', message: '로그아웃했습니다. 로컬 데이터는 유지됩니다.', session: null });
      return current;
    },
    listAccounts() {
      const activeId = current.session?.identity.id ?? '';
      return deps.credentials.listIds()
        .filter((id) => id.startsWith(SESSION_PREFIX))
        .map((id) => {
          const session = readSession(id);
          if (!session) return null;
          return {
            id: session.identity.id, email: session.identity.email,
            displayName: session.identity.displayName, active: session.identity.id === activeId,
          };
        })
        .filter((value): value is LocalAccount => value !== null)
        .sort((a, b) => a.email.localeCompare(b.email));
    },
    async switchAccount(id) {
      const session = readSession(sessionKey(id));
      if (!session) {
        notify({ state: 'error', message: '전환할 계정의 저장된 세션이 없습니다.', session: null });
        return current;
      }
      if (Date.parse(session.expiresAt) <= now()) {
        notify({ state: 'error', message: '저장된 세션이 만료되었습니다. 다시 로그인해 주세요.', session: publicView(session) });
        return current;
      }
      writeSession(SESSION_ID, session);
      notify({ state: 'signed-in', message: `${session.identity.displayName} 계정으로 전환했습니다.`, session: publicView(session) });
      return current;
    },
    activeCount: () => oauth.activeCount(),
    async getAccessToken() {
      if (tokenRefresh) return tokenRefresh;
      const session = readSession();
      if (!session) return null;
      if (Date.parse(session.expiresAt) > now() + 60_000) return session.accessToken;
      tokenRefresh = (async () => {
        try {
          const result = await (deps.refresh ?? defaultRefresh)(session.refreshToken, deps.config);
          const next = storeSession(result);
          notify({ state: 'signed-in', message: '세션을 갱신했습니다.', session: publicView(next) });
          return next.accessToken;
        } catch {
          return null;
        }
      })().finally(() => { tokenRefresh = null; });
      return tokenRefresh;
    },
    dispose: () => oauth.dispose(),
  };
}

/** Supabase refresh_token grant. 실패 시 토큰을 포함하지 않는 짧은 사유만 반환한다. */
async function defaultRefresh(refreshToken: string, config: CloudConfig): Promise<ExchangeResult> {
  const response = await fetch(`${config.supabaseUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      apikey: config.publishableKey,
      Authorization: `Bearer ${config.publishableKey}`,
    },
    body: JSON.stringify({ refresh_token: refreshToken }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json() as Record<string, unknown>;
      const raw = body.error_description ?? body.msg ?? body.error ?? body.message ?? '';
      detail = typeof raw === 'string' ? raw.replace(/[\r\n]+/g, ' ').slice(0, 200) : '';
    } catch { /* JSON이 아니면 상태 코드만 사용 */ }
    throw new Error(`Supabase 세션 갱신 실패 (HTTP ${response.status})${detail ? `: ${detail}` : ''}. 다시 로그인해 주세요.`);
  }
  const payload = await response.json() as Record<string, unknown>;
  const user = payload.user as Record<string, unknown> | undefined;
  if (!user || typeof user.id !== 'string') throw new Error('갱신된 사용자 정보를 받지 못했습니다.');
  const verified = user.email_verified === true || Boolean(user.confirmed_at);
  return {
    accessToken: String(payload.access_token ?? ''),
    refreshToken: String(payload.refresh_token ?? refreshToken),
    expiresAt: new Date(Date.now() + Number(payload.expires_in ?? 3600) * 1000).toISOString(),
    identity: {
      id: String(user.id),
      provider: 'google',
      providerSubject: user.sub ? String(user.sub) : String(user.id),
      email: String(user.email ?? ''),
      displayName: String((user.user_metadata as Record<string, unknown> | undefined)?.full_name ?? user.email ?? ''),
      avatarUrl: typeof (user.user_metadata as Record<string, unknown> | undefined)?.avatar_url === 'string'
        ? String((user.user_metadata as Record<string, unknown> | undefined)?.avatar_url) : null,
      emailVerified: verified,
      linkedAt: new Date().toISOString(),
    },
  };
}

/** 실제 교환은 사용자 설정 피드에서만 호출된다. 토큰을 로그에 남기지 않는다. */
async function defaultExchange(input: { code: string; verifier: string; config: CloudConfig }): Promise<ExchangeResult> {
  const response = await fetch(`${input.config.supabaseUrl.replace(/\/$/, '')}/auth/v1/token?grant_type=pkce`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      apikey: input.config.publishableKey,
      Authorization: `Bearer ${input.config.publishableKey}`,
    },
    body: JSON.stringify({ auth_code: input.code, code_verifier: input.verifier }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    // 실패 응답은 토큰을 포함하지 않는다. 원인 파악에 필요한 오류 코드/설명만 짧게 노출한다.
    let detail = '';
    try {
      const body = await response.json() as Record<string, unknown>;
      const raw = body.error_description ?? body.msg ?? body.error ?? body.message ?? '';
      detail = typeof raw === 'string' ? raw.replace(/[\r\n]+/g, ' ').slice(0, 200) : '';
    } catch { /* JSON이 아니면 상태 코드만 사용 */ }
    throw new Error(`Supabase 인증 코드 교환 실패 (HTTP ${response.status})${detail ? `: ${detail}` : ''}. 다시 로그인해 주세요.`);
  }
  const payload = await response.json() as Record<string, unknown>;
  const user = payload.user as Record<string, unknown> | undefined;
  if (!user || typeof user.id !== 'string') throw new Error('확인된 사용자 정보를 받지 못했습니다.');
  const verified = user.email_verified === true || Boolean(user.confirmed_at);
  return {
    accessToken: String(payload.access_token ?? ''),
    refreshToken: String(payload.refresh_token ?? ''),
    expiresAt: new Date(Date.now() + Number(payload.expires_in ?? 3600) * 1000).toISOString(),
    identity: {
      id: String(user.id),
      provider: 'google',
      providerSubject: user.sub ? String(user.sub) : String(user.id),
      email: String(user.email ?? ''),
      displayName: String((user.user_metadata as Record<string, unknown> | undefined)?.full_name ?? user.email ?? ''),
      avatarUrl: typeof (user.user_metadata as Record<string, unknown> | undefined)?.avatar_url === 'string'
        ? String((user.user_metadata as Record<string, unknown> | undefined)?.avatar_url) : null,
      emailVerified: verified,
      linkedAt: new Date().toISOString(),
    },
  };
}

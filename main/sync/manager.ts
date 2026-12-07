/**
 * 연동 매니저 (GOAL-6-1/6-2). mock provider와 사용자 설정 기반 Microsoft 실.provider를 조율한다.
 * 실제 서비스 연결은 사용자가 Client ID를 설정하고 명시적으로 연결한 경우에만 시도하며,
 * 테스트에서는 주입된 mocked HTTP/fetch만 사용한다. 토큰은 Renderer로 반환하지 않는다.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type Database from 'better-sqlite3';
import type { CredentialStore } from '../credentials';
import type {
  OAuthStartResult, ProviderId, SyncProgress, GoogleOAuthStatus, CloudStorageUsage, GmailFilters,
} from '../../shared/sync';
import { GOOGLE_PROVIDER_IDS, isProviderId, parseSyncInvoke } from '../../shared/sync';
import { createOAuthCoordinator, type OAuthCoordinator, type OAuthGrant } from './oauth';
import { createSyncTokenStore, type StoredToken } from './token-store';
import { createProviderRegistry, type ProviderAdapter } from './provider';
import { createMockAdapter } from './mock-provider';
import { createGoogleAuth, GOOGLE_SCOPES } from './google/auth';
import { createGoogleDriveAdapter, GOOGLE_MAX_DOWNLOAD_BYTES } from './google/drive';
import { createGmailAdapter } from './google/gmail';
import { createGoogleCalendarAdapter } from './google/calendar';
import { upsertGoogleCalendarEvents } from './google/calendar-bridge';
import type { GoogleFetch } from './google/http';
import { createSyncStore } from './store';
import { createSyncEngine } from './engine';
import { SyncError, toSyncError } from './errors';
import { createMicrosoftAuth, MS_SCOPES } from './microsoft/auth';
import { createMicrosoftTodoAdapter } from './microsoft/todo';
import { createMicrosoftOneDriveAdapter, ONEDRIVE_MAX_DOWNLOAD_BYTES } from './microsoft/onedrive';
import type { GraphFetch } from './microsoft/graph';

const ACCOUNT_ID_RE = /^[a-f0-9-]{8,64}$/;
const SESSION_ID_RE = /^[a-f0-9]{16,64}$/;

export type MicrosoftConfig = { clientId: string; tenant: string };
export type SyncManagerDeps = {
  db: Database.Database;
  credentialStore: CredentialStore;
  /** 테스트에서 어댑터를 완전히 대체할 때만 사용 */
  adapters?: ProviderAdapter[];
  getMicrosoftConfig?: () => MicrosoftConfig;
  microsoftFetch?: GraphFetch;
  /** Google Cloud 사용자 소유 클라이언트 ID (공개 값, 비밀 아님) */
  getGoogleConfig?: () => { clientId: string };
  googleFetch?: GoogleFetch;
  googleDownloadRoot?: string;
  onGoogleFileImported?: (accountId: string, localPath: string) => void;
  downloadRoot?: string;
  onFileImported?: (accountId: string, localPath: string) => void;
  onDownloadProgress?: (accountId: string, fileId: string, bytes: number, total: number) => void;
  onProgress?: (progress: SyncProgress) => void;
  /** 실제 OAuth 루프백 콜백에서 토큰 교환/저장까지 끝난 뒤 Renderer에 알린다. */
  onOAuthComplete?: (event: { accountId: string; provider: ProviderId }) => void;
  oauth?: {
    openExternal?: (url: string) => Promise<void>;
    serverFactory?: () => import('node:http').Server;
    defaultLifetimeMs?: number;
  };
};

const isMicrosoft = (id: ProviderId): boolean => id === 'microsoft-todo' || id === 'onedrive';
const isGoogle = (id: ProviderId): boolean => (GOOGLE_PROVIDER_IDS as readonly ProviderId[]).includes(id);
const GOOGLE_READ_SCOPES = {
  'google-drive': GOOGLE_SCOPES.driveRead,
  gmail: GOOGLE_SCOPES.gmailRead,
  'google-calendar': GOOGLE_SCOPES.calendarRead,
};

export function createSyncManager(deps: SyncManagerDeps) {
  const store = createSyncStore(deps.db);
  const tokenStore = createSyncTokenStore(deps.credentialStore);
  const controllers = new Map<string, AbortController>();
  type SessionInfo = { provider: ProviderId; accountId: string | null; scopes: string[]; redirectUri: string; elevated: boolean; googleBatch: boolean; controller?: AbortController };
  const sessions = new Map<string, SessionInfo>();
  const accountContext = new AsyncLocalStorage<string>();
  let googleRequest: { id: string; result: GoogleOAuthStatus } | undefined;
  let startingGoogle = false;

  const config = (): MicrosoftConfig => ({
    clientId: deps.getMicrosoftConfig?.().clientId?.trim() ?? '',
    tenant: deps.getMicrosoftConfig?.().tenant?.trim() || 'common',
  });
  const microsoftReady = (): boolean => Boolean(config().clientId && deps.microsoftFetch);
  const isRealMicrosoft = (id: ProviderId): boolean => isMicrosoft(id) && microsoftReady();
  const googleConfig = (): { clientId: string } => ({ clientId: deps.getGoogleConfig?.().clientId?.trim() ?? '' });
  const googleReady = (): boolean => Boolean(googleConfig().clientId && deps.googleFetch);
  const isRealGoogle = (id: ProviderId): boolean => isGoogle(id) && googleReady();

  const gmailFilters = new Map<string, GmailFilters>();
  const getToken = (): StoredToken | null => {
    const accountId = accountContext.getStore();
    return accountId ? tokenStore.get(accountId) : null;
  };
  const saveRefreshedToken = (provider: ProviderId) => (token: StoredToken): void => {
    const accountId = accountContext.getStore();
    if (accountId) tokenStore.save(accountId, provider, token);
  };
  const refreshToken = async (token: StoredToken): Promise<StoredToken> => {
    const activeAccountId = accountContext.getStore();
    if (!activeAccountId) throw new SyncError('TOKEN_EXPIRED', '계정 컨텍스트가 없습니다.');
    const provider = store.getAccount(activeAccountId)?.provider;
    if (!provider) throw new SyncError('TOKEN_EXPIRED', '갱신할 수 없는 계정입니다.');
    if (isMicrosoft(provider)) {
      const auth = createMicrosoftAuth({ ...config(), redirectUri: '', fetchImpl: deps.microsoftFetch! });
      return auth.refresh(token);
    }
    if (isGoogle(provider)) {
      const auth = createGoogleAuth({ ...googleConfig(), redirectUri: '', fetchImpl: deps.googleFetch! });
      return auth.refresh(token);
    }
    throw new SyncError('TOKEN_EXPIRED', '갱신할 수 없는 계정입니다.');
  };

  const buildAdapters = (): ProviderAdapter[] => {
    if (deps.adapters) return deps.adapters;
    const adapters: ProviderAdapter[] = [];
    if (deps.microsoftFetch && deps.downloadRoot) {
      adapters.push(createMicrosoftTodoAdapter({
        fetchImpl: deps.microsoftFetch, getToken, refresh: refreshToken,
        onToken: saveRefreshedToken('microsoft-todo'),
      }));
      adapters.push(createMicrosoftOneDriveAdapter({
        fetchImpl: deps.microsoftFetch, getToken, refresh: refreshToken,
        onToken: saveRefreshedToken('onedrive'),
        downloadRoot: deps.downloadRoot,
        onFileImported: deps.onFileImported,
      }));
    }
    if (googleReady() && deps.googleDownloadRoot) {
      adapters.push(createGoogleDriveAdapter({
        fetchImpl: deps.googleFetch!, getToken, refresh: refreshToken,
        onToken: saveRefreshedToken('google-drive'),
        downloadRoot: deps.googleDownloadRoot,
        onFileImported: deps.onGoogleFileImported,
      }));
      adapters.push(createGmailAdapter({
        fetchImpl: deps.googleFetch!, getToken, refresh: refreshToken,
        onToken: saveRefreshedToken('gmail'),
        filtersFor: (accountId) => gmailFilters.get(accountId) ?? { labelIds: [], query: '' },
      }));
      adapters.push(createGoogleCalendarAdapter({
        fetchImpl: deps.googleFetch!, getToken, refresh: refreshToken,
        onToken: saveRefreshedToken('google-calendar'),
        calendarsFor: (accountId) => store.selectedGoogleCalendars(accountId).map((c) => c.calendarId),
      }));
    } else {
      // 테스트/미설정 환경에서만 모의 어댑터를 유지한다 (실제 연결로 표시하지 않음).
      adapters.push(createMockAdapter('google-drive'), createMockAdapter('gmail'), createMockAdapter('google-calendar'));
    }
    return adapters;
  };
  const registry = createProviderRegistry(buildAdapters());

  const authFor = (provider: ProviderId, redirectUri: string): ReturnType<typeof createMicrosoftAuth> => {
    if (!isMicrosoft(provider)) throw new SyncError('PROVIDER_ERROR', 'Microsoft provider가 아닙니다.');
    if (!microsoftReady()) {
      throw new SyncError('AUTH_FAILED', 'Entra Client ID가 설정되지 않았습니다. 설정에서 사용자 소유 클라이언트를 등록해 주세요.');
    }
    return createMicrosoftAuth({ ...config(), redirectUri, fetchImpl: deps.microsoftFetch! });
  };
  const googleAuthFor = (redirectUri: string): ReturnType<typeof createGoogleAuth> => {
    if (!googleReady()) throw new SyncError('AUTH_FAILED', 'Google Cloud OAuth 클라이언트 ID가 설정되지 않았습니다.');
    return createGoogleAuth({ ...googleConfig(), redirectUri, fetchImpl: deps.googleFetch! });
  };

  const applyGrant = async (grant: OAuthGrant, session: SessionInfo): Promise<string> => {
    const adapter = registry.get(grant.provider);
    let token: StoredToken;
    if (isRealMicrosoft(grant.provider)) {
      const auth = authFor(grant.provider, session.redirectUri);
      const exchanged = await auth.exchange({
        code: grant.code, codeVerifier: grant.codeVerifier, scopes: session.scopes,
      });
      token = { ...exchanged, obtainedAt: new Date().toISOString() };
    } else if (isRealGoogle(grant.provider)) {
      const auth = googleAuthFor(session.redirectUri);
      const exchanged = await auth.exchange({
        code: grant.code, codeVerifier: grant.codeVerifier, scopes: session.scopes,
      });
      token = { ...exchanged, obtainedAt: new Date().toISOString() };
    } else {
      token = {
        accessToken: `mock.${randomBytes(24).toString('base64url')}`,
        refreshToken: null,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        scopes: session.scopes,
        obtainedAt: new Date().toISOString(),
      };
    }
    // scope 검증: 요청한 최소 권한이 토큰에 없으면 연결을 거부한다(묵시적 승격 금지).
    if (isRealMicrosoft(grant.provider) || isRealGoogle(grant.provider)) {
      const granted = new Set(token.scopes.map((s) => s.toLowerCase()));
      if (!session.scopes.every((s) => granted.has(s.toLowerCase()))) {
        throw new SyncError('AUTH_FAILED', '요청한 최소 권한이 모두 승인되지 않았습니다.');
      }
    }
    let accountId = grant.accountId;
    if (accountId && store.getAccount(accountId)) {
      const subject = isRealGoogle(grant.provider) ? tokenStore.googleSubject(accountId) : undefined;
      if (subject) {
        const authorized = await googleAuthFor(session.redirectUri).getSubject(token);
        if (authorized !== subject) throw new SyncError('AUTH_FAILED', '기존 연결과 같은 Google 계정을 선택해 주세요.');
        tokenStore.saveGoogleAuthorization(accountId, subject, token);
      } else {
        tokenStore.save(accountId, grant.provider, token);
      }
      store.setAccountState(accountId, 'connected');
    } else {
      accountId = randomUUID();
      store.insertAccount({
        id: accountId, provider: grant.provider, label: `${adapter.displayName} 계정`,
        scopes: token.scopes, mock: !isRealMicrosoft(grant.provider) && !isRealGoogle(grant.provider),
      });
      tokenStore.save(accountId, grant.provider, token);
    }
    if (session.elevated) store.setWriteConsented(accountId);
    return accountId;
  };

  const applyGoogleBatch = async (grant: OAuthGrant, session: SessionInfo): Promise<GoogleOAuthStatus> => {
    const auth = googleAuthFor(session.redirectUri);
    const timeout = AbortSignal.timeout(30_000);
    const signal = session.controller ? AbortSignal.any([session.controller.signal, timeout]) : timeout;
    const token = await auth.exchange({ code: grant.code, codeVerifier: grant.codeVerifier, scopes: session.scopes, signal });
    const connected = GOOGLE_PROVIDER_IDS.filter((provider) =>
      GOOGLE_READ_SCOPES[provider].every((scope) => token.scopes.includes(scope)));
    if (!connected.length) throw new SyncError('AUTH_FAILED', '승인된 Google 서비스가 없습니다.');
    const subject = await auth.getSubject(token, signal);
    const accounts = store.listAccounts().filter((account) => !account.mock && connected.some((id) => id === account.provider));
    const matches = await Promise.all(accounts.map(async (account) => {
      const savedSubject = tokenStore.googleSubject(account.id);
      if (savedSubject) return savedSubject === subject ? account : null;
      // 이전에 따로 연결한 계정은 Google이 확인한 식별자가 일치할 때만 재사용한다.
      const previous = tokenStore.get(account.id);
      if (!previous) return null;
      try {
        const current = previous.expiresAt && Date.parse(previous.expiresAt) <= Date.now()
          ? await auth.refresh(previous, signal) : previous;
        return await auth.getSubject(current, signal) === subject ? account : null;
      } catch { return null; }
    }));
    matches.reverse();
    if (!sessions.has(grant.sessionId)) throw new SyncError('CANCELLED', '연결을 취소했습니다.');
    if (timeout.aborted) throw new SyncError('NETWORK', 'Google 응답 시간이 초과되었습니다. 다시 시도해 주세요.');
    deps.db.transaction(() => {
      const linkedIds = connected.map((provider) => {
        const existing = matches.find((account) => account?.provider === provider);
        if (existing?.writeConsented) {
          if (existing.state !== 'reauth-required' && tokenStore.get(existing.id)?.scopes.includes(GOOGLE_SCOPES.calendarWrite[0])) {
            // 별도로 승인한 Calendar 쓰기 토큰은 읽기 토큰으로 덮어쓰지 않는다.
            store.setAccountState(existing.id, 'connected');
            return null;
          }
          store.setWriteConsented(existing.id, false);
        }
        const accountId = existing?.id ?? randomUUID();
        if (!existing) {
          store.insertAccount({
            id: accountId, provider, label: registry.get(provider).displayName,
            scopes: [...GOOGLE_READ_SCOPES[provider]], mock: false,
          });
        }
        store.setAccountState(accountId, 'connected');
        return accountId;
      }).filter((id): id is string => id !== null);
      if (linkedIds.length) tokenStore.saveGoogleGrant(linkedIds, subject, token);
    })();
    return { state: 'completed', connected, declined: GOOGLE_PROVIDER_IDS.filter((provider) => !connected.includes(provider)) };
  };

  const oauth: OAuthCoordinator = createOAuthCoordinator({
    // openExternal은 매니저가 실제 provider URL에 대해서만 직접 호출한다.
    // 코디네이터에 넘기면 mock /authorize URL이 함께 열려 실제 콜백 세션을 소비할 수 있다.
    serverFactory: deps.oauth?.serverFactory,
    defaultLifetimeMs: deps.oauth?.defaultLifetimeMs,
    onError: (error, sessionId) => {
      if (googleRequest?.id === sessionId && googleRequest.result.state === 'pending') {
        googleRequest.result = { state: 'error', message: error.code === 'AUTH_FAILED'
          ? 'Google 권한 승인이 취소되었거나 연결을 완료하지 못했습니다.' : error.message };
      }
      sessions.delete(sessionId);
    },
    // 실제 provider는 브라우저가 도착한 루프백 콜백에서 바로 코드를 교환/저장한다.
    // Renderer는 인증 코드를 받지 않으며, 교환/저장이 성공해야 브라우저 성공 페이지가 표시된다.
    onGrant: async (grant) => {
      if (!isRealMicrosoft(grant.provider) && !isRealGoogle(grant.provider)) return;
      const session = sessions.get(grant.sessionId);
      if (!session) throw new SyncError('SESSION_EXPIRED', '연동 세션을 찾을 수 없습니다. 다시 시작해 주세요.');
      try {
        if (session.googleBatch) {
          const result = await applyGoogleBatch(grant, session);
          if (googleRequest?.id === grant.sessionId) googleRequest.result = result;
          sessions.delete(grant.sessionId);
          return;
        }
        const accountId = await applyGrant(grant, session);
        sessions.delete(grant.sessionId);
        store.setAccountState(accountId, 'connected');
        deps.onOAuthComplete?.({ accountId, provider: grant.provider });
      } catch (error) {
        // 코드가 이미 소비되었으므로 같은 세션으로 재시도할 수 없다.
        sessions.delete(grant.sessionId);
        throw error;
      }
    },
  });

  const accountIdOf = (value: unknown): string => {
    if (typeof value !== 'string' || !ACCOUNT_ID_RE.test(value)) throw new SyncError('INVALID_CALLBACK', '연동 계정 식별자가 올바르지 않습니다.');
    return value;
  };
  const providerOf = (value: unknown): ProviderId => {
    if (!isProviderId(value)) throw new SyncError('PROVIDER_ERROR', '지원하지 않는 provider입니다.');
    return value;
  };
  const withAccount = <T>(accountId: string, fn: () => Promise<T>): Promise<T> => accountContext.run(accountId, fn);

  async function startSession(provider: ProviderId, accountId: string | null, scopes: string[], elevated = false, googleBatch = false): Promise<OAuthStartResult> {
    if (!registry.has(provider)) throw new SyncError('PROVIDER_ERROR', '등록되지 않은 provider입니다.');
    const real = isRealMicrosoft(provider) || isRealGoogle(provider);
    const started = await oauth.start({ provider, scopes, accountId: accountId ?? undefined, mockRoutes: !real });
    const session: SessionInfo = { provider, accountId, scopes, redirectUri: started.redirectUri, elevated, googleBatch, controller: googleBatch ? new AbortController() : undefined };
    sessions.set(started.sessionId, session);
    if (googleBatch) googleRequest = { id: started.sessionId, result: { state: 'pending' } };
    let authorizeUrl = started.authorizeUrl;
    if (real) {
      const challenge = oauth.challenge(started.sessionId);
      if (!challenge) throw new SyncError('AUTH_FAILED', 'PKCE 세션을 찾을 수 없습니다.');
      authorizeUrl = isRealMicrosoft(provider)
        ? authFor(provider, started.redirectUri).authorizeUrl(scopes, started.state, challenge)
        : googleAuthFor(started.redirectUri).authorizeUrl(scopes, started.state, challenge);
      try {
        if (deps.oauth?.openExternal) await deps.oauth.openExternal(authorizeUrl);
      } catch (error) {
        oauth.cancel(started.sessionId);
        sessions.delete(started.sessionId);
        if (googleRequest?.id === started.sessionId) googleRequest = undefined;
        throw error;
      }
    }
    return { ...started, authorizeUrl, mock: !real };
  }

  async function completeSession(input: { sessionId: string; state: string; code: string }): Promise<{ accountId: string; provider: ProviderId }> {
    const session = sessions.get(input.sessionId);
    if (!session) throw new SyncError('SESSION_EXPIRED', '연동 세션을 찾을 수 없습니다. 다시 시작해 주세요.');
    if (session.googleBatch) throw new SyncError('INVALID_CALLBACK', '브라우저에서 Google 권한을 승인해 주세요.');
    const grant = await oauth.complete({ state: input.state, code: input.code, provider: session.provider });
    const accountId = await applyGrant(grant, session);
    sessions.delete(input.sessionId);
    store.setAccountState(accountId, 'connected');
    return { accountId, provider: session.provider };
  }

  async function invoke(request: unknown): Promise<unknown> {
    const { op, payload } = parseSyncInvoke(request);
    const input = (payload as { input?: Record<string, unknown> } | undefined)?.input ?? {};
    const record = (payload ?? {}) as Record<string, unknown>;

    switch (op) {
      case 'providers.list':
        return {
          items: registry.list().map((a) => ({
            id: a.id, label: a.displayName, scopes: a.scopes, capabilities: a.capabilities,
            connected: store.listAccounts().some((account) => account.provider === a.id),
            // 설정 여부와 무관하게 provider 종류는 실/Mock을 명확히 구분한다.
            real: isMicrosoft(a.id) || isGoogle(a.id),
            mock: !isMicrosoft(a.id) && !isGoogle(a.id),
            supportsDownload: Boolean(a.download),
            supportsExplicitWrite: Boolean(a.addTask),
            configured: isMicrosoft(a.id) ? microsoftReady() : isGoogle(a.id) ? googleReady() : true,
          })),
        };
      case 'accounts.list':
        return { items: store.listAccounts() };
      case 'oauth.google.start': {
        if (!googleReady() || !deps.googleDownloadRoot) {
          throw new SyncError('AUTH_FAILED', '이 빌드에는 Google 연결 설정이 없습니다.');
        }
        if (startingGoogle || googleRequest?.result.state === 'pending') {
          throw new SyncError('AUTH_FAILED', '이미 Google 연결을 진행 중입니다.');
        }
        startingGoogle = true;
        try {
          const scopes = GOOGLE_PROVIDER_IDS.flatMap((provider) => GOOGLE_READ_SCOPES[provider]);
          return await startSession('google-drive', null, scopes, false, true);
        } finally { startingGoogle = false; }
      }
      case 'oauth.google.status': {
        if (input.sessionId === undefined) {
          return googleRequest?.result.state === 'pending' ? { sessionId: googleRequest.id } : null;
        }
        if (googleRequest && googleRequest.id === input.sessionId) return googleRequest.result;
        return { state: 'error', message: 'Google 연결 요청이 만료되었습니다.' } satisfies GoogleOAuthStatus;
      }
      case 'oauth.start': {
        const provider = providerOf(input.provider);
        return startSession(provider, null, registry.get(provider).scopes);
      }
      case 'oauth.complete': {
        if (typeof input.sessionId !== 'string' || !SESSION_ID_RE.test(input.sessionId)) {
          throw new SyncError('INVALID_CALLBACK', '연동 세션 식별자가 올바르지 않습니다.');
        }
        return completeSession({ sessionId: input.sessionId, state: String(input.state ?? ''), code: String(input.code ?? '') });
      }
      case 'oauth.cancel': {
        if (typeof input.sessionId !== 'string') throw new SyncError('INVALID_CALLBACK', '세션 식별자가 올바르지 않습니다.');
        const pending = sessions.get(input.sessionId);
        const removed = oauth.cancel(input.sessionId);
        pending?.controller?.abort();
        sessions.delete(input.sessionId);
        if (pending?.googleBatch && googleRequest?.id === input.sessionId) googleRequest = undefined;
        return { cancelled: removed || Boolean(pending?.googleBatch) };
      }
      case 'account.reauth': {
        const accountId = accountIdOf(input.accountId ?? record.id);
        const account = store.getAccount(accountId);
        if (!account) throw new SyncError('NOT_FOUND', '연동 계정을 찾을 수 없습니다.');
        const adapter = registry.get(account.provider);
        return startSession(account.provider, accountId, adapter.scopes);
      }
      case 'account.disconnect': {
        const accountId = accountIdOf(input.accountId ?? record.id);
        const account = store.getAccount(accountId);
        if (!account) throw new SyncError('NOT_FOUND', '연동 계정을 찾을 수 없습니다.');
        if (typeof input.keepLocal !== 'boolean') throw new SyncError('INVALID_CALLBACK', '로컬 데이터 유지 선택이 필요합니다.');
        controllers.get(accountId)?.abort();
        controllers.delete(accountId);
        await registry.get(account.provider).revokeMock?.();
        if (isRealGoogle(account.provider)) {
          // Google 폐기는 같은 OAuth 클라이언트에 대한 다른 서비스 권한까지 없앨 수 있다.
          const subjectOf = (id: string) => {
            try { return tokenStore.googleSubject(id); } catch { return undefined; }
          };
          const subject = subjectOf(accountId);
          const mayShareGrant = store.listAccounts().some((candidate) => {
            if (candidate.id === accountId || candidate.mock || !isGoogle(candidate.provider)) return false;
            const otherSubject = subjectOf(candidate.id);
            return !subject || !otherSubject || otherSubject === subject;
          });
          if (!mayShareGrant) {
            try {
              const stored = tokenStore.get(accountId);
              if (stored) await googleAuthFor('').revoke(stored);
            } catch { /* 이미 사용할 수 없는 토큰도 로컬에서 삭제한다. */ }
          }
        }
        tokenStore.delete(accountId); // 로컬 암호화 자격증명 즉시 삭제
        store.removeAccount(accountId, input.keepLocal);
        return { accountId, keptLocal: input.keepLocal };
      }
      case 'sync.start': {
        const accountId = accountIdOf(input.accountId ?? record.id);
        const account = store.getAccount(accountId);
        if (!account) throw new SyncError('NOT_FOUND', '연동 계정을 찾을 수 없습니다.');
        if (!tokenStore.has(accountId)) {
          store.setAccountState(accountId, 'reauth-required');
          throw new SyncError('TOKEN_EXPIRED', '저장된 자격증명이 없습니다. 다시 연결해 주세요.');
        }
        const adapter = registry.get(account.provider);
        const controller = new AbortController();
        controllers.set(accountId, controller);
        store.setAccountState(accountId, 'syncing');
        const engine = createSyncEngine({ db: deps.db, store, onProgress: deps.onProgress });
        try {
          const synced = await withAccount(accountId, () => engine.sync(account, adapter, controller.signal));
          // Google Calendar 가져온 항목을 캘린더 화면이 읽는 calendar_events에도 반영한다.
          if (account.provider === 'google-calendar') {
            const bridge = upsertGoogleCalendarEvents(deps.db, accountId);
            deps.onProgress?.({ accountId, provider: account.provider, phase: 'done', processed: bridge.inserted + bridge.updated, total: null });
            return { ...synced, calendarBridge: bridge };
          }
          return synced;
        } catch (error) {
          const normalized = toSyncError(error);
          store.setAccountState(accountId, normalized.code === 'TOKEN_EXPIRED' || normalized.code === 'AUTH_FAILED' ? 'reauth-required' : 'error', normalized);
          deps.onProgress?.({ accountId, provider: account.provider, phase: 'error', processed: 0, total: null });
          throw normalized;
        } finally {
          controllers.delete(accountId);
        }
      }
      case 'sync.cancel': {
        const accountId = accountIdOf(input.accountId ?? record.id);
        const controller = controllers.get(accountId);
        if (!controller) return { cancelled: false };
        controller.abort();
        return { cancelled: true };
      }
      case 'conflicts.list':
        return { items: store.listConflicts(typeof record.accountId === 'string' ? record.accountId : undefined) };
      case 'conflicts.resolve': {
        const conflictId = accountIdOf(input.conflictId ?? record.id);
        const resolution = input.resolution;
        if (resolution !== 'local' && resolution !== 'remote' && resolution !== 'both') {
          throw new SyncError('PROVIDER_ERROR', '충돌 해결 방법이 올바르지 않습니다.');
        }
        createSyncEngine({ db: deps.db, store, onProgress: deps.onProgress }).resolveConflict(conflictId, resolution);
        return { conflictId, resolution };
      }
      case 'microsoft.write.consent': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'microsoft-todo') throw new SyncError('NOT_FOUND', 'To Do 계정을 찾을 수 없습니다.');
        return startSession('microsoft-todo', accountId, [...MS_SCOPES.todoWrite], true);
      }
      case 'microsoft.tasks.add': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'microsoft-todo') throw new SyncError('NOT_FOUND', 'To Do 계정을 찾을 수 없습니다.');
        if (!store.isWriteConsented(accountId)) throw new SyncError('AUTH_FAILED', '쓰기 권한(Tasks.ReadWrite)에 별도 동의가 필요합니다.');
        const title = String(input.title ?? '').trim().slice(0, 500);
        if (!title) throw new SyncError('PROVIDER_ERROR', '할 일 제목을 입력해 주세요.');
        const listId = String(input.listId ?? '').slice(0, 300);
        if (!listId) throw new SyncError('PROVIDER_ERROR', '목록을 선택해 주세요.');
        const adapter = registry.get('microsoft-todo');
        if (!adapter.addTask) throw new SyncError('PROVIDER_ERROR', '이 provider는 쓰기를 지원하지 않습니다.');
        return withAccount(accountId, () => adapter.addTask!({ listId, title, dueAt: typeof input.dueAt === 'string' ? input.dueAt : null }));
      }
      case 'microsoft.storage.usage': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'onedrive') throw new SyncError('NOT_FOUND', 'OneDrive 계정을 찾을 수 없습니다.');
        if (!deps.downloadRoot) return { accountId, files: 0, bytes: 0 } satisfies CloudStorageUsage;
        const root = resolve(deps.downloadRoot);
        const dir = resolve(join(root, accountId));
        if (!dir.startsWith(root + sep)) throw new SyncError('INVALID_CALLBACK', '승인된 다운로드 폴더 밖입니다.');
        let files = 0;
        let bytes = 0;
        try {
          const entries = await readdir(dir);
          for (const name of entries.slice(0, 500)) {
            const info = await stat(join(dir, name));
            if (info.isFile()) { files += 1; bytes += info.size; }
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        return { accountId, files, bytes } satisfies CloudStorageUsage;
      }
      case 'microsoft.folders.list': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'onedrive') throw new SyncError('NOT_FOUND', 'OneDrive 계정을 찾을 수 없습니다.');
        const adapter = registry.get('onedrive');
        if (!adapter.browse) throw new SyncError('PROVIDER_ERROR', '폴더 탐색을 지원하지 않습니다.');
        const folderId = typeof input.folderId === 'string' && input.folderId ? input.folderId : null;
        const items = await withAccount(accountId, () => adapter.browse!(folderId));
        return { items, approved: store.approvedFolders(accountId) };
      }
      case 'microsoft.folders.approve': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'onedrive') throw new SyncError('NOT_FOUND', 'OneDrive 계정을 찾을 수 없습니다.');
        store.approveFolder(accountId, String(input.folderId ?? ''), String(input.name ?? '폴더'));
        return { items: store.approvedFolders(accountId) };
      }
      case 'microsoft.folders.remove': {
        const accountId = accountIdOf(input.accountId);
        store.removeApprovedFolder(accountId, String(input.folderId ?? ''));
        return { items: store.approvedFolders(accountId) };
      }
      case 'microsoft.download': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'onedrive') throw new SyncError('NOT_FOUND', 'OneDrive 계정을 찾을 수 없습니다.');
        const adapter = registry.get('onedrive');
        if (!adapter.download) throw new SyncError('PROVIDER_ERROR', '다운로드를 지원하지 않습니다.');
        const fileId = String(input.fileId ?? '').slice(0, 300);
        const name = String(input.name ?? '').slice(0, 300);
        const size = Number(input.size ?? 0);
        if (!fileId || !name) throw new SyncError('PROVIDER_ERROR', '파일 정보가 올바르지 않습니다.');
        if (!Number.isSafeInteger(size) || size > ONEDRIVE_MAX_DOWNLOAD_BYTES) {
          throw new SyncError('TOO_LARGE', `다운로드는 파일당 ${Math.floor(ONEDRIVE_MAX_DOWNLOAD_BYTES / 1024 / 1024)}MB 이하만 지원합니다.`);
        }
        // UI 선택을 믿지 않고 DB의 승인 목록을 어댑터에 전달해 Graph 조상 폴더와 대조하게 한다.
        const approvedFolderIds = store.approvedFolders(accountId).map((f) => f.folderId);
        if (approvedFolderIds.length === 0) {
          throw new SyncError('AUTH_FAILED', '승인된 OneDrive 폴더가 없습니다. 먼저 폴더를 승인해 주세요.');
        }
        const controller = new AbortController();
        controllers.set(`${accountId}:download`, controller);
        try {
          const result = await withAccount(accountId, () => adapter.download!({
            accountId, fileId, name, size, approvedFolderIds, signal: controller.signal,
            onProgress: (bytes, total) => deps.onDownloadProgress?.(accountId, fileId, bytes, total),
          }));
          if (!store.getAccount(accountId)) throw new SyncError('NOT_FOUND', '계정이 연결 해제되었습니다.');
          return { name, size, sha256: result.sha256 };
        } finally {
          controllers.delete(`${accountId}:download`);
        }
      }
      // ---------- GOAL-6-3 Google ----------
      case 'google.gmail.messages': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'gmail') throw new SyncError('NOT_FOUND', 'Gmail 계정을 찾을 수 없습니다.');
        return { items: store.listImports(accountId, 'message', 20) };
      }
      case 'google.gmail.filters': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'gmail') throw new SyncError('NOT_FOUND', 'Gmail 계정을 찾을 수 없습니다.');
        const labels = Array.isArray(input.labelIds) ? input.labelIds : [];
        if (labels.length > 20 || !labels.every((v) => typeof v === 'string' && v.length <= 100)) {
          throw new SyncError('PROVIDER_ERROR', '라벨 필터가 올바르지 않습니다.');
        }
        const query = typeof input.query === 'string' ? input.query.slice(0, 200) : '';
        const filters = { labelIds: labels as string[], query };
        gmailFilters.set(accountId, filters);
        return filters;
      }
      case 'google.gmail.message': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'gmail') throw new SyncError('NOT_FOUND', 'Gmail 계정을 찾을 수 없습니다.');
        const adapter = registry.get('gmail');
        if (!adapter.getMessageBody) throw new SyncError('PROVIDER_ERROR', '본문 조회를 지원하지 않습니다.');
        return withAccount(accountId, () => adapter.getMessageBody!(accountId, String(input.messageId ?? '')));
      }
      case 'google.drive.download': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'google-drive') throw new SyncError('NOT_FOUND', 'Google Drive 계정을 찾을 수 없습니다.');
        const adapter = registry.get('google-drive');
        if (!adapter.download) throw new SyncError('PROVIDER_ERROR', '다운로드를 지원하지 않습니다.');
        const fileId = String(input.fileId ?? '').slice(0, 500);
        const name = String(input.name ?? '').slice(0, 300);
        const size = Number(input.size ?? 0);
        if (!fileId || !name) throw new SyncError('PROVIDER_ERROR', '파일 정보가 올바르지 않습니다.');
        if (!Number.isSafeInteger(size) || size < 0 || size > GOOGLE_MAX_DOWNLOAD_BYTES) {
          throw new SyncError('TOO_LARGE', `다운로드는 파일당 ${Math.floor(GOOGLE_MAX_DOWNLOAD_BYTES / 1024 / 1024)}MB 이하만 지원합니다.`);
        }
        const approvedFolderIds = store.approvedGoogleFolders(accountId).map((f) => f.folderId);
        if (approvedFolderIds.length === 0) throw new SyncError('AUTH_FAILED', '승인된 Google Drive 폴더가 없습니다.');
        const controller = new AbortController();
        controllers.set(`${accountId}:gdownload`, controller);
        try {
          const result = await withAccount(accountId, () => adapter.download!({
            accountId, fileId, name, size, approvedFolderIds, signal: controller.signal,
            onProgress: (bytes, total) => deps.onDownloadProgress?.(accountId, fileId, bytes, total),
          }));
          if (!store.getAccount(accountId)) throw new SyncError('NOT_FOUND', '계정이 연결 해제되었습니다.');
          return { name, size, sha256: result.sha256 };
        } finally { controllers.delete(`${accountId}:gdownload`); }
      }
      case 'google.drive.storage.usage': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'google-drive') throw new SyncError('NOT_FOUND', 'Google Drive 계정을 찾을 수 없습니다.');
        if (!deps.googleDownloadRoot) return { accountId, files: 0, bytes: 0 };
        const root = resolve(deps.googleDownloadRoot);
        const dir = resolve(join(root, accountId));
        if (!dir.startsWith(root + sep)) throw new SyncError('INVALID_CALLBACK', '승인된 다운로드 폴더 밖입니다.');
        let files = 0; let bytes = 0;
        try {
          for (const name of (await readdir(dir)).slice(0, 500)) {
            const info = await stat(join(dir, name));
            if (info.isFile()) { files += 1; bytes += info.size; }
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        return { accountId, files, bytes };
      }
      case 'google.folders.list': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'google-drive') throw new SyncError('NOT_FOUND', 'Google Drive 계정을 찾을 수 없습니다.');
        const adapter = registry.get('google-drive');
        if (!adapter.browse) throw new SyncError('PROVIDER_ERROR', '폴더 탐색을 지원하지 않습니다.');
        const folderId = typeof input.folderId === 'string' && input.folderId ? input.folderId : null;
        const items = await withAccount(accountId, () => adapter.browse!(folderId));
        return { items, approved: store.approvedGoogleFolders(accountId) };
      }
      case 'google.folders.approve': {
        const accountId = accountIdOf(input.accountId);
        store.approveGoogleFolder(accountId, String(input.folderId ?? ''), String(input.name ?? '폴더'));
        return { items: store.approvedGoogleFolders(accountId) };
      }
      case 'google.folders.remove': {
        const accountId = accountIdOf(input.accountId);
        store.removeGoogleFolder(accountId, String(input.folderId ?? ''));
        return { items: store.approvedGoogleFolders(accountId) };
      }
      case 'google.calendars.list': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'google-calendar') throw new SyncError('NOT_FOUND', 'Google Calendar 계정을 찾을 수 없습니다.');
        const adapter = registry.get('google-calendar');
        if (!adapter.listCalendars) throw new SyncError('PROVIDER_ERROR', '캘린더 목록을 지원하지 않습니다.');
        const items = await withAccount(accountId, () => adapter.listCalendars!());
        return { items, selected: store.selectedGoogleCalendars(accountId) };
      }
      case 'google.calendars.select': {
        const accountId = accountIdOf(input.accountId);
        store.selectGoogleCalendar(accountId, String(input.calendarId ?? ''), String(input.name ?? '캘린더'));
        return { items: store.selectedGoogleCalendars(accountId) };
      }
      case 'google.calendars.remove': {
        const accountId = accountIdOf(input.accountId);
        store.unselectGoogleCalendar(accountId, String(input.calendarId ?? ''));
        return { items: store.selectedGoogleCalendars(accountId) };
      }
      case 'google.calendar.write.consent': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'google-calendar') throw new SyncError('NOT_FOUND', 'Google Calendar 계정을 찾을 수 없습니다.');
        const scopes = [...GOOGLE_SCOPES.calendarRead, ...GOOGLE_SCOPES.calendarWrite];
        return startSession('google-calendar', accountId, scopes, true);
      }
      case 'google.calendar.addEvent': {
        const accountId = accountIdOf(input.accountId);
        const account = store.getAccount(accountId);
        if (!account || account.provider !== 'google-calendar') throw new SyncError('NOT_FOUND', 'Google Calendar 계정을 찾을 수 없습니다.');
        if (!store.isWriteConsented(accountId)) throw new SyncError('AUTH_FAILED', '캘린더 쓰기 권한에 별도 동의가 필요합니다.');
        const adapter = registry.get('google-calendar');
        if (!adapter.addEvent) throw new SyncError('PROVIDER_ERROR', '이 provider는 쓰기를 지원하지 않습니다.');
        const startAt = String(input.startAt ?? '');
        if (!/^\d{4}-\d{2}-\d{2}T/.test(startAt)) throw new SyncError('PROVIDER_ERROR', '일시 형식이 올바르지 않습니다.');
        return withAccount(accountId, () => adapter.addEvent!({
          calendarId: String(input.calendarId ?? ''), title: String(input.title ?? '').slice(0, 500),
          startAt, endAt: typeof input.endAt === 'string' ? input.endAt : null, allDay: input.allDay === true,
        }));
      }
      default:
        throw new SyncError('PROVIDER_ERROR', '지원하지 않는 연동 작업입니다.');
    }
  }

  return {
    invoke,
    dispose() {
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
      for (const session of sessions.values()) session.controller?.abort();
      oauth.dispose();
    },
  };
}

export type SyncManager = ReturnType<typeof createSyncManager>;

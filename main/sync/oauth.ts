/**
 * Authorization Code + PKCE(S256) + state 로컬 콜백 코디네이터 (GOAL-6-1, mock 전용).
 * - code_verifier는 Main 메모리에만 두고 Renderer/로그/DB에 노출하지 않는다.
 * - 콜백 서버는 127.0.0.1 루프백에만 바인딩하고 /callback 경로만 처리한다.
 * - state 1회성, 세션 수명, provider 일치, replay/만료/취소를 검증한다.
 * - 실제 OAuth 클라이언트 등록이나 외부 네트워크 요청은 하지 않는다 (D-08).
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ProviderId } from '../../shared/sync';
import { SyncError } from './errors';

export type Pkce = { verifier: string; challenge: string; method: 'S256' };
const UNRESERVED = /^[A-Za-z0-9\-._~]{43,128}$/;

export function createPkce(verifier?: string): Pkce {
  const value = verifier ?? randomBytes(32).toString('base64url');
  if (!UNRESERVED.test(value)) {
    throw new SyncError('PROVIDER_ERROR', 'PKCE verifier 형식이 올바르지 않습니다.');
  }
  return { verifier: value, challenge: createHash('sha256').update(value, 'ascii').digest('base64url'), method: 'S256' };
}

/** RFC 7636 Appendix B 벡터 — 테스트에서 S256 구현을 검증한다. */
export const RFC7636_VECTOR = {
  verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  challenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
};

type StartOptions = {
  provider: ProviderId;
  scopes: string[];
  clientId?: string;
  accountId?: string;
  lifetimeMs?: number;
  mockRoutes?: boolean;
  /** Supabase GoTrue가 state를 자체 관리하는 경우 true. 이때 우리 state 왕복을 요구하지 않고 PKCE로 보호한다. */
  delegatedState?: boolean;
};

type Session = {
  id: string;
  provider: ProviderId;
  accountId: string | null;
  state: string;
  pkce: Pkce;
  redirectUri: string;
  delegatedState: boolean;
  mockRoutes: boolean;
  expiresAt: number;
  used: boolean;
  /** 성공적으로 소비한 인증 코드. 동일 콜백의 중복 도착을 식별하는 데만 쓴다. */
  consumedCode: string | null;
  server: Server | null;
  timer: NodeJS.Timeout | null;
};

export type OAuthGrant = {
  sessionId: string;
  provider: ProviderId;
  accountId: string | null;
  code: string;
  codeVerifier: string;
};

export type OAuthCoordinator = {
  start(options: StartOptions): Promise<{
    sessionId: string;
    authorizeUrl: string;
    state: string;
    redirectUri: string;
    expiresAt: string;
  }>;
  complete(input: { state?: unknown; code?: unknown; provider?: unknown; error?: unknown }): Promise<OAuthGrant>;
  cancel(sessionId: string): boolean;
  /** 실제 provider의 authorize URL에 넣을 challenge만 반환(verifier는 숨김) */
  challenge(sessionId: string): string | null;
  activeCount(): number;
  dispose(): void;
};

type Deps = {
  now?: () => number;
  openExternal?: (url: string) => Promise<void>;
  serverFactory?: () => Server;
  defaultLifetimeMs?: number;
  /**
   * 인증 코드를 실제 세션으로 교환하는 콜백. Promise가 성공해야 브라우저에
   * 완료 페이지를 보낸다. 실패 시 브라우저에 실패 사유를 표시하고 성공으로 위장하지 않는다.
   */
  onGrant?: (grant: OAuthGrant) => void | Promise<void>;
  onError?: (error: SyncError, sessionId: string) => void;
};

export function createOAuthCoordinator(deps: Deps = {}): OAuthCoordinator {
  const now = deps.now ?? (() => Date.now());
  const defaultLifetime = deps.defaultLifetimeMs ?? 5 * 60 * 1000;
  const sessions = new Map<string, Session>();
  const byState = new Map<string, string>();
  const consumedStates = new Set<string>();
  const consumedCodes = new Set<string>();

  /** 세션 맵/타이머만 정리한다. HTTP 서버는 응답 전송 후 닫을 수 있도록 남겨 둔다. */
  const retire = (session: Session) => {
    if (session.timer) clearTimeout(session.timer);
    session.timer = null;
    sessions.delete(session.id);
    byState.delete(session.state);
  };

  const close = (session: Session) => {
    retire(session);
    if (session.server) {
      try { session.server.close(); } catch { /* 이미 종료됨 */ }
      session.server = null;
    }
  };

  const reject = (session: Session | undefined, code: 'STATE_MISMATCH' | 'SESSION_EXPIRED' | 'REPLAY' | 'INVALID_CALLBACK'): never => {
    if (session && (code === 'REPLAY' || code === 'SESSION_EXPIRED')) close(session);
    const messages = {
      STATE_MISMATCH: '콜백 상태값이 일치하지 않습니다.',
      SESSION_EXPIRED: '연동 세션이 만료되었습니다. 다시 시도해 주세요.',
      REPLAY: '이미 사용된 콜백입니다.',
      INVALID_CALLBACK: '콜백 요청이 올바르지 않습니다.',
    };
    throw new SyncError(code, messages[code]);
  };

  const completeImpl = (session: Session | undefined, input: {
    state?: unknown; code?: unknown; provider?: unknown; error?: unknown;
  }, keepServer = false): OAuthGrant => {
    if (!session) return reject(undefined, 'STATE_MISMATCH');
    if (session.delegatedState) {
      // Supabase GoTrue가 자체 flow-state를 검증하므로 우리 state 왕복을 요구하지 않는다.
      // 대신 임의 루프백 포트 + PKCE + 코드 1회성으로 CSRF/replay를 방지한다.
      if (input.state !== undefined && typeof input.state !== 'string') return reject(session, 'INVALID_CALLBACK');
    } else if (typeof input.state !== 'string' || input.state !== session.state) {
      return reject(session, 'STATE_MISMATCH');
    }
    if (session.used) return reject(session, 'REPLAY');
    if (now() >= session.expiresAt) return reject(session, 'SESSION_EXPIRED');
    if (input.error !== undefined && input.error !== '') {
      const message = typeof input.error === 'string' ? input.error.slice(0, 120) : 'provider_error';
      close(session);
      throw new SyncError('AUTH_FAILED', `연동이 취소되거나 거부되었습니다: ${message}`);
    }
    // 위임 모드에서는 GoTrue가 provider를 이미 바인딩한다. 구글 로그인은 코디네이터가
    // 'google-drive'를 쓰고 콜백이 'google'을 보낼 수 있어 이 비교를 적용하지 않는다.
    if (!session.delegatedState && input.provider !== undefined && input.provider !== session.provider) return reject(session, 'STATE_MISMATCH');
    if (typeof input.code !== 'string' || input.code.length === 0 || input.code.length > 500) {
      return reject(session, 'INVALID_CALLBACK');
    }
    // 일반 흐름은 state 1회성으로 replay를 막고, state를 위임한 흐름만 코드 1회성으로 보완한다.
    if (session.delegatedState && consumedCodes.has(input.code)) return reject(session, 'REPLAY');
    session.used = true;
    session.consumedCode = input.code;
    consumedStates.add(session.state);
    if (session.delegatedState) consumedCodes.add(input.code);
    const grant: OAuthGrant = {
      sessionId: session.id, provider: session.provider, accountId: session.accountId,
      code: input.code, codeVerifier: session.pkce.verifier,
    };
    // 핸들러 경로에서는 응답을 보낸 뒤 서버를 닫는다(조기 소켓 종료/브라우저 재시도 방지).
    if (keepServer) retire(session);
    else close(session);
    return grant;
  };

  const escapeHtml = (value: string) => value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const attachHandler = (session: Session, server: Server) => {
    const respond = (res: import('node:http').ServerResponse, status: number, html: string) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(html);
    };
    server.on('request', (req, res) => {
      void (async () => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (session.mockRoutes && url.pathname === '/authorize') {
          res.writeHead(302, { location: `/mock-authorize?state=${encodeURIComponent(session.state)}` });
          res.end();
          return;
        }
        if (session.mockRoutes && url.pathname === '/mock-authorize') {
          if (url.searchParams.get('state') !== session.state) {
            respond(res, 400, '<p>잘못된 모의 승인 요청입니다.</p>');
            return;
          }
          res.writeHead(302, {
            location: `/callback?code=${encodeURIComponent('mock-authorization-code')}&state=${encodeURIComponent(session.state)}&provider=${encodeURIComponent(session.provider)}`,
          });
          res.end();
          return;
        }
        if (url.pathname !== '/callback') {
          res.writeHead(404);
          res.end();
          return;
        }
        const input = {
          state: url.searchParams.get('state') ?? undefined,
          code: url.searchParams.get('code') ?? undefined,
          provider: url.searchParams.get('provider') ?? undefined,
          error: url.searchParams.get('error') ?? undefined,
        };
        // 동일 콜백이 브라우저 재시도로 한 번 더 도착한 경우(같은 코드)는 공격이 아니라
        // 중복 요청이다. 앱 상태를 오류로 덮어쓰지 않고 중립적인 안내만 보여 준다.
        const benignDuplicate = session.used
          && typeof input.code === 'string'
          && session.consumedCode === input.code;
        try {
          const grant = completeImpl(session, input, true);
          // 실제 토큰 교환 + safeStorage 저장이 끝난 뒤에만 성공 페이지를 보낸다.
          // 브라우저 성공 화면이 세션 저장을 앞서지 않도록 여기서 await 한다.
          await deps.onGrant?.(grant);
          respond(res, 200, '<p>StudyHub 로그인과 세션 저장이 완료되었습니다. 이 창을 닫고 앱으로 돌아가 주세요.</p>');
        } catch (error) {
          const normalized = error instanceof SyncError
            ? error
            : new SyncError('AUTH_FAILED', error instanceof Error ? error.message : '세션 교환에 실패했습니다.');
          if (benignDuplicate && normalized.code === 'REPLAY') {
            respond(res, 200, '<p>이미 처리된 로그인 요청입니다. 앱에서 로그인 상태를 확인해 주세요.</p>');
            return;
          }
          deps.onError?.(normalized, session.id);
          const guidanceByCode: Record<string, string> = {
            STATE_MISMATCH: '콜백 state가 일치하지 않습니다. 앱에서 다시 로그인해 주세요.',
            SESSION_EXPIRED: '인증 시간이 만료되었습니다. 앱에서 다시 로그인해 주세요.',
            REPLAY: '이미 사용된 콜백입니다. 앱에서 다시 로그인해 주세요.',
            INVALID_CALLBACK: '인증 코드가 없거나 올바르지 않습니다. 앱에서 다시 로그인해 주세요.',
            AUTH_FAILED: '구글 로그인이 취소되었거나 세션 저장에 실패했습니다. 앱에서 다시 로그인해 주세요.',
          };
          const guidance = guidanceByCode[normalized.code] ?? '콜백을 처리하지 못했습니다. 앱에서 다시 로그인해 주세요.';
          const detail = normalized.code === 'AUTH_FAILED' ? normalized.message : guidance;
          respond(res, normalized.code === 'REPLAY' ? 409 : 400, `<p>StudyHub 로그인이 완료되지 않았습니다. ${escapeHtml(detail)}</p>`);
        } finally {
          // 응답 전송 후 서버를 닫아 브라우저가 응답을 받을 때까지 소켓을 유지한다.
          if (session.server) {
            const server = session.server;
            session.server = null;
            if (res.writableFinished) server.close();
            else res.once('finish', () => server.close());
          }
        }
      })();
    });
  };

  return {
    async start(options) {
      const id = randomBytes(16).toString('hex');
      const state = randomBytes(32).toString('base64url');
      const pkce = createPkce();
      const server = deps.serverFactory?.() ?? createServer();
      const port = await new Promise<number>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
      });
      const redirectUri = `http://127.0.0.1:${port}/callback`;
      const session: Session = {
        id, provider: options.provider, accountId: options.accountId ?? null,
        state, pkce, redirectUri, delegatedState: options.delegatedState === true, mockRoutes: options.mockRoutes !== false,
        expiresAt: now() + (options.lifetimeMs ?? defaultLifetime),
        used: false, consumedCode: null, server, timer: null,
      };
      sessions.set(id, session);
      byState.set(state, id);
      attachHandler(session, server);
      session.timer = setTimeout(() => {
        const current = sessions.get(id);
        if (current && !current.used) {
          close(current);
          deps.onError?.(new SyncError('SESSION_EXPIRED', '연동 세션이 만료되었습니다. 다시 시도해 주세요.'), id);
        }
      }, options.lifetimeMs ?? defaultLifetime);

      const authorizeUrl = new URL(`http://127.0.0.1:${port}/authorize`);
      authorizeUrl.searchParams.set('response_type', 'code');
      authorizeUrl.searchParams.set('client_id', options.clientId ?? 'studyhub-mock-client');
      authorizeUrl.searchParams.set('redirect_uri', redirectUri);
      authorizeUrl.searchParams.set('scope', options.scopes.join(' '));
      authorizeUrl.searchParams.set('state', state);
      authorizeUrl.searchParams.set('code_challenge', pkce.challenge);
      authorizeUrl.searchParams.set('code_challenge_method', 'S256');
      if (deps.openExternal) await deps.openExternal(authorizeUrl.toString());
      return {
        sessionId: id, authorizeUrl: authorizeUrl.toString(), state,
        redirectUri, expiresAt: new Date(session.expiresAt).toISOString(),
      };
    },
    async complete(input) {
      if (typeof input.state === 'string' && consumedStates.has(input.state)) {
        throw new SyncError('REPLAY', '이미 사용된 콜백입니다.');
      }
      let id = typeof input.state === 'string' ? byState.get(input.state) : undefined;
      if (!id && sessions.size === 1) {
        const only = [...sessions.values()][0];
        if (only?.delegatedState) id = only.id; // Supabase가 다른 state를 보내도 단일 활성 세션은 식별 가능
      }
      return completeImpl(id ? sessions.get(id) : undefined, input);
    },
    cancel(sessionId) {
      const session = sessions.get(sessionId);
      if (!session) return false;
      close(session);
      return true;
    },
    challenge(sessionId) { return sessions.get(sessionId)?.pkce.challenge ?? null; },
    activeCount() { return sessions.size; },
    dispose() { for (const session of [...sessions.values()]) close(session); },
  };
}

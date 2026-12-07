/** Google API HTTP 계약과 공통 클라이언트 (GOAL-6-3). 토큰/응답 본문은 로그에 남기지 않는다. */
import { SyncError, toSyncError } from '../errors';

export type GoogleResponse = {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
};
export type GoogleFetch = (url: string, init?: {
  method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal;
}) => Promise<GoogleResponse>;
export type TokenResult = {
  accessToken: string; refreshToken: string | null;
  expiresAt: string | null; scopes: string[]; obtainedAt: string;
};

export function assertGoogleUrl(raw: string): void {
  let url: URL;
  try { url = new URL(raw); } catch { throw new SyncError('INVALID_CALLBACK', '잘못된 Google URL입니다.'); }
  if (url.protocol !== 'https:') throw new SyncError('INVALID_CALLBACK', 'HTTPS가 아닌 URL은 거부됩니다.');
  const host = url.hostname.toLowerCase();
  const allowed = host === 'googleapis.com' || host.endsWith('.googleapis.com') ||
    host === 'accounts.google.com' || host === 'google.com' || host.endsWith('.google.com');
  if (!allowed) throw new SyncError('INVALID_CALLBACK', '승인되지 않은 Google 호스트입니다.');
}

export function createGoogleClient(options: {
  fetchImpl: GoogleFetch;
  getToken(): TokenResult | null;
  refresh?(token: TokenResult): Promise<TokenResult>;
  onToken?(token: TokenResult): void;
  sleep?(ms: number): Promise<void>;
  maxRetries?: number;
}) {
  const maxRetries = options.maxRetries ?? 5;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function request<T>(url: string, init: {
    method?: string; body?: unknown; signal?: AbortSignal; binary?: boolean; retryOn401?: boolean;
  } = {}): Promise<T> {
    assertGoogleUrl(url);
    let refreshed = false;
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      const token = options.getToken();
      if (!token) throw new SyncError('TOKEN_EXPIRED', '연동 토큰이 없습니다. 다시 연결해 주세요.');
      const headers: Record<string, string> = {
        authorization: `Bearer ${token.accessToken}`,
        accept: init.binary ? 'application/octet-stream' : 'application/json',
      };
      if (init.body !== undefined) headers['content-type'] = 'application/json';
      let response: GoogleResponse;
      try {
        response = await options.fetchImpl(url, {
          method: init.method ?? 'GET', headers,
          body: init.body === undefined ? undefined : JSON.stringify(init.body), signal: init.signal,
        });
      } catch (error) {
        if (init.signal?.aborted) throw new SyncError('CANCELLED', '요청이 취소되었습니다.');
        if (attempt === maxRetries) throw toSyncError(error);
        await sleep(200 * 2 ** (attempt - 1));
        continue;
      }
      if (response.status === 401 && !refreshed && init.retryOn401 !== false && options.refresh) {
        refreshed = true;
        const next = await options.refresh(token);
        options.onToken?.(next);
        continue;
      }
      if (response.status === 429 || response.status >= 500) {
        if (attempt === maxRetries) throw new SyncError('RATE_LIMITED', '요청 한도 초과 또는 서버 오류가 지속됩니다.', true);
        const retryAfter = Number(response.headers['retry-after'] ?? '');
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 200 * 2 ** (attempt - 1));
        continue;
      }
      if (!response.ok) {
        if (response.status === 403) throw new SyncError('AUTH_FAILED', `권한이 부족합니다 (HTTP ${response.status}). 동의 화면을 확인해 주세요.`);
        if (response.status === 404) throw new SyncError('NOT_FOUND', '항목을 찾을 수 없습니다.');
        throw new SyncError('PROVIDER_ERROR', `Google API 요청 실패 (HTTP ${response.status})`);
      }
      return init.binary ? (response.arrayBuffer() as Promise<T>) : (response.json() as Promise<T>);
    }
    throw new SyncError('PROVIDER_ERROR', '요청을 완료하지 못했습니다.');
  }

  async function paginate<T>(path: string, query: Record<string, string> = {}, signal?: AbortSignal): Promise<T[]> {
    const url = new URL(path);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const items: T[] = [];
    let pageToken: string | null = null;
    for (let guard = 0; guard < 500; guard += 1) {
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const page = await request<{ items?: T[]; files?: T[]; nextPageToken?: string }>(url.toString(), { signal });
      items.push(...(page.items ?? page.files ?? []));
      pageToken = page.nextPageToken ?? null;
      if (!pageToken) break;
    }
    return items;
  }

  return { request, paginate };
}

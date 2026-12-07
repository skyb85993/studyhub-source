/**
 * Microsoft Graph HTTP 클라이언트 (GOAL-6-2). 실제 네트워크 호출은 주입된 fetch로만 수행하며
 * 테스트에서는 mocked HTTP 응답을 사용한다. 토큰/헤더/응답 본문은 로그에 남기지 않는다.
 */
import { toSyncError, SyncError } from '../errors';

export type GraphResponse = {
  status: number;
  ok: boolean;
  headers: Record<string, string>;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
};
export type GraphFetch = (url: string, init?: {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}) => Promise<GraphResponse>;

export type TokenResult = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scopes: string[];
  obtainedAt: string;
};

export const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

export function createGraphClient(options: {
  fetchImpl: GraphFetch;
  getToken(): TokenResult | null;
  refresh?(token: TokenResult): Promise<TokenResult>;
  onToken?(token: TokenResult): void;
  sleep?(ms: number): Promise<void>;
  maxRetries?: number;
}) {
  const maxRetries = options.maxRetries ?? 5;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function request<T>(url: string, init: {
    method?: string; body?: unknown; signal?: AbortSignal; retryOn401?: boolean;
  } = {}): Promise<T> {
    let refreshed = false;
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      const token = options.getToken();
      if (!token) throw new SyncError('TOKEN_EXPIRED', '연동 토큰이 없습니다. 다시 연결해 주세요.');
      const headers: Record<string, string> = {
        authorization: `Bearer ${token.accessToken}`,
        accept: 'application/json',
      };
      if (init.body !== undefined) headers['content-type'] = 'application/json';
      let response: GraphResponse;
      try {
        response = await options.fetchImpl(url, {
          method: init.method ?? 'GET',
          headers,
          body: init.body === undefined ? undefined : JSON.stringify(init.body),
          signal: init.signal,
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
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 300 * 2 ** (attempt - 1));
        continue;
      }
      if (!response.ok) {
        const statusText = `HTTP ${response.status}`;
        if (response.status === 403) throw new SyncError('AUTH_FAILED', `권한이 부족합니다 (${statusText}). 필요한 권한에 동의해 주세요.`);
        if (response.status === 404) throw new SyncError('NOT_FOUND', `항목을 찾을 수 없습니다 (${statusText}).`);
        throw new SyncError('PROVIDER_ERROR', `Microsoft Graph 요청 실패 (${statusText})`);
      }
      return response.json() as Promise<T>;
    }
    throw new SyncError('PROVIDER_ERROR', '요청을 완료하지 못했습니다.');
  }

  /** @odata.nextLink 기준 페이지네이션. nextLink는 신뢰할 수 있는 호스트만 허용한다. */
  async function paginate<T>(path: string, query: Record<string, string> = {}, signal?: AbortSignal): Promise<T[]> {
    const url = new URL(path.startsWith('http') ? path : `${GRAPH_BASE}${path}`);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    const items: T[] = [];
    let next: string | null = url.toString();
    let guard = 0;
    while (next && guard < 500) {
      guard += 1;
      assertGraphUrl(next);
      const page: { value?: T[]; '@odata.nextLink'?: string } =
        await request<{ value?: T[]; '@odata.nextLink'?: string }>(next, { signal });
      items.push(...(page.value ?? []));
      next = page['@odata.nextLink'] ?? null;
    }
    return items;
  }

  return { request, paginate };
}

/** nextLink/deltaLink/downlodUrl은 graph.microsoft.com 또는 Microsoft 365 저장소 호스트만 허용한다. */
export function assertGraphUrl(raw: string): void {
  let url: URL;
  try { url = new URL(raw); } catch { throw new SyncError('INVALID_CALLBACK', '잘못된 Microsoft URL입니다.'); }
  if (url.protocol !== 'https:') throw new SyncError('INVALID_CALLBACK', 'HTTPS가 아닌 URL은 거부됩니다.');
  const host = url.hostname.toLowerCase();
  const allowed =
    host === 'graph.microsoft.com' ||
    host.endsWith('.graph.microsoft.com') ||
    host === 'login.microsoftonline.com' ||
    host.endsWith('.login.microsoftonline.com') ||
    host === 'sharepoint.com' ||
    host.endsWith('.sharepoint.com') ||
    host === 'onedrive.com' ||
    host.endsWith('.onedrive.com');
  if (!allowed) throw new SyncError('INVALID_CALLBACK', '승인되지 않은 Microsoft 호스트입니다.');
}

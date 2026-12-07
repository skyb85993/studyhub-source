/** 테스트용 GoogleFetch — 실제 네트워크 호출 없음. */
import type { GoogleFetch, GoogleResponse } from './http';

export function response(status: number, body: unknown, headers: Record<string, string> = {}): GoogleResponse {
  return {
    status, ok: status >= 200 && status < 300, headers,
    json: async () => body,
    arrayBuffer: async () => new ArrayBuffer(0),
    text: async () => JSON.stringify(body),
  };
}
export function mockFetch(handler: (url: string, init?: Parameters<GoogleFetch>[1]) => GoogleResponse | Promise<GoogleResponse>): GoogleFetch {
  return async (url, init) => handler(url, init);
}
export function tokenResponse(scopes: string[], refresh = true): GoogleResponse {
  return response(200, {
    token_type: 'Bearer', expires_in: 3600, scope: scopes.join(' '),
    access_token: 'GOOGLE_ACCESS_TOKEN_SECRET',
    ...(refresh ? { refresh_token: 'GOOGLE_REFRESH_TOKEN_SECRET' } : {}),
  });
}

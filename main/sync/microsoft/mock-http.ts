/** 테스트용 GraphFetch — 실제 네트워크를 사용하지 않는다. */
import type { GraphFetch, GraphResponse } from './graph';

export function response(status: number, body: unknown, headers: Record<string, string> = {}): GraphResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers,
    json: async () => body,
    arrayBuffer: async () => new ArrayBuffer(0),
    text: async () => JSON.stringify(body),
  };
}

export function mockFetch(handler: (url: string, init?: Parameters<GraphFetch>[1]) => GraphResponse | Promise<GraphResponse>): GraphFetch {
  return async (url, init) => handler(url, init);
}

export function tokenResponse(scopes = ['offline_access', 'Tasks.Read']): GraphResponse {
  return response(200, {
    token_type: 'Bearer',
    expires_in: 3600,
    scope: scopes.join(' '),
    access_token: 'MOCK_GRAPH_ACCESS_TOKEN_SECRET',
    refresh_token: 'MOCK_GRAPH_REFRESH_TOKEN_SECRET',
  });
}

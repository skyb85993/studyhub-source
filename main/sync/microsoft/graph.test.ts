import { describe, expect, it, vi } from 'vitest';
import { assertGraphUrl, createGraphClient, GRAPH_BASE, type TokenResult } from './graph';
import { mockFetch, response } from './mock-http';

const token: TokenResult = {
  accessToken: 'a', refreshToken: 'r', expiresAt: null, scopes: [], obtainedAt: '',
};

describe('Graph 클라이언트', () => {
  it('401이면 토큰을 한 번 갱신하고 재시도한다', async () => {
    let calls = 0;
    const onToken = vi.fn();
    const client = createGraphClient({
      fetchImpl: mockFetch(() => {
        calls += 1;
        return calls === 1 ? response(401, { error: 'expired' }) : response(200, { value: [] });
      }),
      getToken: () => token,
      refresh: async () => ({ ...token, accessToken: 'new' }),
      onToken,
    });
    await client.request(`${GRAPH_BASE}/me/todo/lists`);
    expect(calls).toBe(2);
    expect(onToken).toHaveBeenCalledTimes(1);
  });

  it('429/5xx는 지수 백오프로 최대 5회까지 재시도한다', async () => {
    const sleep = vi.fn(async () => undefined);
    let calls = 0;
    const client = createGraphClient({
      fetchImpl: mockFetch(() => { calls += 1; return response(429, { error: 'throttled' }, { 'retry-after': '0' }); }),
      getToken: () => token,
      sleep,
    });
    await expect(client.request(`${GRAPH_BASE}/me`)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(calls).toBe(5);
    expect(sleep).toHaveBeenCalledTimes(4);
  });

  it('nextLink는 승인된 Microsoft 호스트만 허용한다', () => {
    expect(() => assertGraphUrl('https://graph.microsoft.com/v1.0/me')).not.toThrow();
    expect(() => assertGraphUrl('https://evil.example.com/token')).toThrow();
    expect(() => assertGraphUrl('http://graph.microsoft.com/me')).toThrow();
  });

  it('페이지네이션은 nextLink를 따라가며 항목을 누적한다', async () => {
    const client = createGraphClient({
      fetchImpl: mockFetch((url) => url.includes('page=2')
        ? response(200, { value: [2] })
        : response(200, { value: [1], '@odata.nextLink': `${GRAPH_BASE}/me?$top=1&page=2` })),
      getToken: () => token,
    });
    await expect(client.paginate<number>('/me', { '$top': '1' })).resolves.toEqual([1, 2]);
  });
});

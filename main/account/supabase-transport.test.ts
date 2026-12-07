import { describe, expect, it, vi } from 'vitest';
import { createSupabaseTransport } from './supabase-transport';
import type { CloudIdentity } from '../../shared/account';

const identity: CloudIdentity = {
  id: '11111111-1111-4111-8111-111111111111',
  provider: 'google',
  providerSubject: 'google-sub',
  email: 'student@example.com',
  displayName: '학생',
  avatarUrl: null,
  emailVerified: true,
  linkedAt: '2026-12-01T00:00:00.000Z',
};

const REMOTE_ACCOUNT = '99999999-9999-4999-8999-999999999999';
const DEVICE = '88888888-8888-4888-8888-888888888888';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('ACCOUNT-VERIFY-FINAL Supabase transport', () => {
  it('계정/기기/프로필을 멱등하게 준비하고 push/pull을 매핑한다', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    let outboxRows: Record<string, unknown>[] = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init: init ?? {} });
      if (url.includes('/studyhub_accounts')) return json([{ id: REMOTE_ACCOUNT }]);
      if (url.includes('/studyhub_devices')) return json([{ id: DEVICE }]);
      if (url.includes('/studyhub_profiles')) return new Response(null, { status: 201 });
      if (url.includes('/studyhub_notes')) return new Response(null, { status: 201 });
      if (url.includes('/studyhub_outbox') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { id: string }[];
        const created = { id: body[0].id, created_at: '2026-12-01T10:00:00.123456+00:00' };
        outboxRows = [{ ...body[0], ...created }];
        return json([created], 201);
      }
      if (url.includes('/studyhub_outbox') && init?.method === 'GET') {
        return json(outboxRows);
      }
      return json([], 201);
    }) as unknown as typeof fetch;

    const transport = createSupabaseTransport({
      supabaseUrl: 'https://example.supabase.co',
      publishableKey: 'sb_publishable_test_1234567890',
      getAccessToken: async () => 'secret-access-token',
      getIdentity: () => identity,
      getDeviceId: () => DEVICE,
      appVersion: '1.0.0-rc.8',
      fetchImpl,
    });

    const first = await transport.provision();
    const second = await transport.provision();
    expect(first).toEqual({ accountId: REMOTE_ACCOUNT, deviceId: DEVICE });
    expect(second.accountId).toBe(REMOTE_ACCOUNT);
    expect(calls.filter((c) => c.url.includes('/studyhub_accounts'))).toHaveLength(1);

    const push = await transport.push([{
      id: '77777777-7777-4777-8777-777777777777',
      kind: 'note',
      entityId: '33333333-3333-4333-8333-333333333333',
      op: 'upsert',
      payload: JSON.stringify({ id: '33333333-3333-4333-8333-333333333333', title: '원격 노트' }),
      revision: 1,
      accountId: identity.id,
    }]);
    expect(push.acceptedIds).toHaveLength(1);
    expect(push.cursor).toBe('2026-12-01T10:00:00.123456+00:00|77777777-7777-4777-8777-777777777777');
    const outboxPost = calls.find((c) => c.url.includes('/studyhub_outbox') && c.init.method === 'POST');
    const sent = JSON.parse(String(outboxPost?.init.body)) as Record<string, unknown>[];
    expect(sent[0].account_id).toBe(REMOTE_ACCOUNT);
    expect(sent[0].device_id).toBe(DEVICE);

    const pulled = await transport.pull(null);
    expect(pulled).toHaveLength(1);
    expect(pulled[0]).toMatchObject({
      kind: 'note',
      entityId: '33333333-3333-4333-8333-333333333333',
      accountId: identity.id,
      deviceId: DEVICE,
      cursor: '2026-12-01T10:00:00.123456+00:00|77777777-7777-4777-8777-777777777777',
    });

    const auth = new Headers(calls[0].init.headers);
    expect(auth.get('apikey')).toBe('sb_publishable_test_1234567890');
    expect(auth.get('Authorization')).toBe('Bearer secret-access-token');
    const pullCall = calls.find((c) => c.url.includes('/studyhub_outbox') && c.init.method === 'GET');
    expect(pullCall?.url).toContain(`device_id=neq.${DEVICE}`);
    expect(pullCall?.url).not.toContain('device_id=eq.');
  });

  it('세션이 없으면 요청하지 않고, 오류 문구에 토큰을 노출하지 않는다', async () => {
    const fetchImpl = vi.fn(async () => json({ message: 'permission denied' }, 403)) as unknown as typeof fetch;
    const noToken = createSupabaseTransport({
      supabaseUrl: 'https://example.supabase.co',
      publishableKey: 'sb_publishable_test_1234567890',
      getAccessToken: async () => null,
      getIdentity: () => identity,
      getDeviceId: () => DEVICE,
      appVersion: '1.0.0-rc.8',
      fetchImpl,
    });
    await expect(noToken.push([])).rejects.toThrow('로그인 세션이 필요합니다');
    expect(fetchImpl).not.toHaveBeenCalled();

    const denied = createSupabaseTransport({
      supabaseUrl: 'https://example.supabase.co',
      publishableKey: 'sb_publishable_test_1234567890',
      getAccessToken: async () => 'secret-access-token',
      getIdentity: () => identity,
      getDeviceId: () => DEVICE,
      appVersion: '1.0.0-rc.8',
      fetchImpl,
    });
    await expect(denied.provision()).rejects.toThrow(/HTTP 403/);
    await expect(denied.provision()).rejects.not.toThrow(/secret-access-token/);
  });
});

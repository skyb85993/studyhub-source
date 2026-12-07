import { describe, it, expect } from 'vitest';
import { createAccountAuthService } from './auth';
import type { CloudConfigStatus } from '../../shared/account';
import type { CloudConfig } from './config';

const config: CloudConfig = {
  supabaseUrl: 'https://abcdefgh.supabase.co',
  publishableKey: 'sb_publishable_0123456789abcdef',
  googleClientId: '0123456789-abc.apps.googleusercontent.com',
  storageBucket: null,
};
const ready: CloudConfigStatus = {
  ready: true, supabaseUrl: true, publishableKey: true, googleClientId: true,
  storageBucket: false, source: 'env',
};

function store() {
  const values = new Map<string, string>();
  return {
    values,
    isAvailable: () => true,
    set: (id: string, value: string) => { values.set(id, value); },
    replace: (id: string, value: string) => { values.set(id, value); },
    get: (id: string) => {
      const value = values.get(id);
      if (!value) throw new Error('NOT_FOUND');
      return value;
    },
    remove: (id: string) => values.delete(id),
    listIds: () => [...values.keys()],
    filePath: 'memory://credentials',
  };
}

const identity = {
  id: '11111111-1111-4111-8111-111111111111',
  provider: 'google' as const,
  providerSubject: 'google-sub',
  email: 'student@example.com',
  displayName: '학생',
  avatarUrl: null,
  emailVerified: true,
  linkedAt: new Date().toISOString(),
};

function make(deps: Partial<Parameters<typeof createAccountAuthService>[0]> = {}) {
  const credentialStore = store();
  const opened: string[] = [];
  const service = createAccountAuthService({
    config, status: ready, credentials: credentialStore,
    openExternal: async (url) => { opened.push(url); },
    exchange: async () => ({
      accessToken: 'access', refreshToken: 'refresh',
      expiresAt: new Date(Date.now() + 3600_000).toISOString(), identity,
    }),
    ...deps,
  });
  return { service, credentialStore, opened };
}

describe('ACCOUNT-02 Google identity flow', () => {
  it('시스템 브라우저 URL에 PKCE/state와 최소 스코프를 담는다', async () => {
    const { service, opened } = make();
    const status = await service.start();
    expect(status.state).toBe('awaiting-callback');
    expect(opened).toHaveLength(1);
    const url = new URL(opened[0]);
    expect(url.pathname).toBe('/auth/v1/authorize');
    expect(url.searchParams.get('code_challenge_method')).toBe('s256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(url.searchParams.get('scopes')).toBe('openid email profile');
    expect(url.searchParams.get('state')).toBeTruthy();
    service.dispose();
  });

  it('승인 콜백 후 공개 세션만 반환하고 토큰은 credential 저장소에만 둔다', async () => {
    const { service, credentialStore, opened } = make();
    await service.start();
    const state = new URL(opened[0]).searchParams.get('state')!;
    const status = await service.complete({ state, code: 'auth-code' });
    expect(status.state).toBe('signed-in');
    expect(status.session?.identity.email).toBe('student@example.com');
    expect(JSON.stringify(status)).not.toContain('access');
    expect(credentialStore.listIds()).toContain('account.session');
    expect(credentialStore.listIds()).toContain('account.session.11111111-1111-4111-8111-111111111111');
    expect(credentialStore.get('account.session')).toContain('refresh');
    service.dispose();
  });

  it('Supabase 제공자를 경유하며 루프백 redirect_to와 PKCE를 사용한다', async () => {
    const { service, opened } = make();
    await service.start();
    const url = new URL(opened[0]);
    expect(url.pathname).toBe('/auth/v1/authorize');
    expect(url.searchParams.get('provider')).toBe('google');
    expect(url.searchParams.get('redirect_to')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(url.searchParams.get('code_challenge_method')).toBe('s256');
    expect(url.searchParams.get('code_challenge')).toBeTruthy();
    expect(url.searchParams.get('state')).toBeTruthy();
    service.dispose();
  });

  it('루프백 콜백이 오면 브라우저 개입 없이 로그인을 완료한다', async () => {
    const { service, opened } = make();
    await service.start();
    const url = new URL(opened[0]);
    const state = url.searchParams.get('state')!;
    const redirectUri = url.searchParams.get('redirect_to')!;
    const response = await fetch(`${redirectUri}?code=callback-code&state=${encodeURIComponent(state)}`);
    expect(response.status).toBe(200);
    for (let i = 0; i < 20 && service.getStatus().state !== 'signed-in'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(service.getStatus().state).toBe('signed-in');
    expect(service.getStatus().session?.identity.email).toBe('student@example.com');
    service.dispose();
  });

  it('GoTrue가 다른 state를 보내도 루프백 콜백으로 로그인이 완료된다', async () => {
    const { service, opened } = make();
    await service.start();
    const url = new URL(opened[0]);
    const redirectUri = url.searchParams.get('redirect_to')!;
    const response = await fetch(`${redirectUri}?code=callback-code&state=gotue-own-state`);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('StudyHub 로그인과 세션 저장이 완료되었습니다');
    for (let i = 0; i < 20 && service.getStatus().state !== 'signed-in'; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    expect(service.getStatus().state).toBe('signed-in');
    service.dispose();
  });

  it('state 재사용은 거부한다', async () => {
    const { service, opened } = make();
    await service.start();
    const state = new URL(opened[0]).searchParams.get('state')!;
    await service.complete({ state, code: 'auth-code' });
    const replay = await service.complete({ state, code: 'auth-code' });
    expect(replay.state).toBe('error');
    service.dispose();
  });

  it('취소는 활성 세션을 정리하고 로그아웃은 세션 자격증명을 제거한다', async () => {
    const { service, credentialStore, opened } = make();
    await service.start();
    expect(new URL(opened[0]).searchParams.get('state')).toBeTruthy();
    expect((await service.cancel()).state).toBe('signed-out');
    expect(service.activeCount()).toBe(0);

    await service.start();
    const state = new URL(opened[1]).searchParams.get('state')!;
    await service.complete({ state, code: 'auth-code' });
    expect((await service.logout()).state).toBe('signed-out');
    expect(credentialStore.listIds()).not.toContain('account.session');
    expect(credentialStore.listIds()).not.toContain('account.session.11111111-1111-4111-8111-111111111111');
    expect(service.listAccounts()).toHaveLength(0);
    service.dispose();
  });

  it('설정이 없으면 로그인을 시작하지 않는다', async () => {
    const credentialStore = store();
    const service = createAccountAuthService({
      config, status: { ...ready, ready: false }, credentials: credentialStore,
      openExternal: async () => undefined,
    });
    await expect(service.start()).rejects.toThrow();
    expect(service.getStatus().state).toBe('error');
    service.dispose();
  });

  it('저장된 여러 계정 간에 전환할 수 있다(토큰은 노출하지 않음)', async () => {
    let n = 0;
    const other = { ...identity, id: '22222222-2222-4222-8222-222222222222', email: 'other@example.com', displayName: '다른 계정' };
    const { service, opened } = make({
      exchange: async () => {
        n += 1;
        return {
          accessToken: `access-${n}`, refreshToken: `refresh-${n}`,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          identity: n === 1 ? identity : other,
        };
      },
    });
    await service.start();
    await service.complete({ state: new URL(opened[0]).searchParams.get('state')!, code: 'c1' });
    await service.start();
    await service.complete({ state: new URL(opened[1]).searchParams.get('state')!, code: 'c2' });
    expect(service.listAccounts()).toHaveLength(2);
    const switched = await service.switchAccount(identity.id);
    expect(switched.session?.identity.email).toBe('student@example.com');
    expect(JSON.stringify(switched)).not.toContain('access-');
    const missing = await service.switchAccount('33333333-3333-4333-8333-333333333333');
    expect(missing.state).toBe('error');
    // 현재 계정(student)만 로그아웃되고, 다른 저장 계정은 유지된다.
    await service.logout();
    expect(service.listAccounts()).toHaveLength(1);
    expect(service.listAccounts()[0].email).toBe('other@example.com');
    const back = await service.switchAccount(other.id);
    expect(back.state).toBe('signed-in');
    expect(back.session?.identity.email).toBe('other@example.com');
    service.dispose();
  });

  it('갱신 주입이 있으면 새 세션으로 교체한다', async () => {
    let calls = 0;
    const { service, opened } = make({
      refresh: async () => {
        calls += 1;
        return {
          accessToken: 'new', refreshToken: 'new-r',
          expiresAt: new Date(Date.now() + 7200_000).toISOString(), identity,
        };
      },
    });
    await service.start();
    const state = new URL(opened[0]).searchParams.get('state')!;
    await service.complete({ state, code: 'auth-code' });
    const status = await service.refresh();
    expect(calls).toBe(1);
    expect(status.state).toBe('signed-in');
    service.dispose();
  });

  it('동시 getAccessToken 요청은 토큰 갱신을 한 번만 수행한다', async () => {
    const credentialStore = store();
    credentialStore.set('account.session', JSON.stringify({
      v: 1, accessToken: 'expired-access', refreshToken: 'refresh-token',
      expiresAt: new Date(Date.now() - 60_000).toISOString(), identity,
      scopes: ['openid', 'email', 'profile'],
    }));
    let calls = 0;
    let release = () => { /* 대기 해제 */ };
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const service = createAccountAuthService({
      config, status: ready, credentials: credentialStore,
      openExternal: async () => undefined,
      refresh: async () => {
        calls += 1;
        await gate;
        return {
          accessToken: 'fresh', refreshToken: 'fresh-r',
          expiresAt: new Date(Date.now() + 3600_000).toISOString(), identity,
        };
      },
    });
    const first = service.getAccessToken();
    const second = service.getAccessToken();
    release();
    await expect(Promise.all([first, second])).resolves.toEqual(['fresh', 'fresh']);
    expect(calls).toBe(1);
    service.dispose();
  });

  it('만료된 저장 세션도 오프라인에서 유지하고 getAccessToken이 갱신한다', async () => {
    const credentialStore = store();
    credentialStore.set('account.session', JSON.stringify({
      v: 1,
      accessToken: 'expired-access',
      refreshToken: 'refresh-token',
      expiresAt: new Date(Date.now() - 60_000).toISOString(),
      identity,
      scopes: ['openid', 'email', 'profile'],
    }));
    let calls = 0;
    const service = createAccountAuthService({
      config, status: ready, credentials: credentialStore,
      openExternal: async () => undefined,
      refresh: async () => {
        calls += 1;
        return {
          accessToken: 'fresh-access', refreshToken: 'fresh-refresh',
          expiresAt: new Date(Date.now() + 3600_000).toISOString(), identity,
        };
      },
    });
    expect(service.getStatus().state).toBe('signed-in');
    expect(service.getStatus().message).toContain('만료');
    await expect(service.getAccessToken()).resolves.toBe('fresh-access');
    expect(calls).toBe(1);
    expect(JSON.stringify(service.getStatus())).not.toContain('fresh-access');
    service.dispose();
  });
});

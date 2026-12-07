import { afterEach, describe, expect, it } from 'vitest';
import { createOAuthCoordinator, createPkce, RFC7636_VECTOR } from './oauth';
import { SyncError } from './errors';

const coordinators: Array<{ dispose(): void }> = [];
afterEach(() => { for (const c of coordinators.splice(0)) c.dispose(); });
function makeCoordinator(opts: Parameters<typeof createOAuthCoordinator>[0] = {}) {
  const c = createOAuthCoordinator({ defaultLifetimeMs: 60_000, ...opts });
  coordinators.push(c);
  return c;
}

describe('OAuth PKCE + state 콜백', () => {
  it('S256 챌린지는 RFC 7636 Appendix B 벡터와 일치한다', () => {
    expect(createPkce(RFC7636_VECTOR.verifier).challenge).toBe(RFC7636_VECTOR.challenge);
    expect(createPkce().verifier.length).toBeGreaterThanOrEqual(43);
  });

  it('승인 URL은 루프백이고 verifier/토큰을 포함하지 않는다', async () => {
    const c = makeCoordinator();
    const result = await c.start({ provider: 'microsoft-todo', scopes: ['Tasks.Read'] });
    const url = new URL(result.authorizeUrl);
    expect(url.hostname).toBe('127.0.0.1');
    expect(url.pathname).toBe('/authorize');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe(result.state);
    expect(result.authorizeUrl).not.toContain('code_verifier');
    expect(result.authorizeUrl).not.toContain('token');
  });

  it('올바른 state/code로 한 번만 완료되고 replay는 거부된다', async () => {
    const c = makeCoordinator();
    const started = await c.start({ provider: 'gmail', scopes: ['gmail.readonly'] });
    const grant = await c.complete({ state: started.state, code: 'mock-code', provider: 'gmail' });
    expect(grant.provider).toBe('gmail');
    expect(grant.codeVerifier).not.toBe(started.state);
    await expect(c.complete({ state: started.state, code: 'mock-code' })).rejects.toMatchObject({ code: 'REPLAY' });
    expect(c.activeCount()).toBe(0);
  });

  it('잘못된 state/provider/code/error 콜백을 거부한다', async () => {
    const c = makeCoordinator();
    const started = await c.start({ provider: 'onedrive', scopes: ['Files.Read'] });
    await expect(c.complete({ state: 'wrong', code: 'x' })).rejects.toMatchObject({ code: 'STATE_MISMATCH' });
    await expect(c.complete({ state: started.state, code: 'x', provider: 'gmail' })).rejects.toMatchObject({ code: 'STATE_MISMATCH' });
    await expect(c.complete({ state: started.state })).rejects.toMatchObject({ code: 'INVALID_CALLBACK' });
    await expect(c.complete({ state: started.state, code: 'x', error: 'access_denied' })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
  });

  it('위임 state 모드에서는 GoTrue가 보낸 다른 state도 수용하지만 코드 재사용은 거부한다', async () => {
    const c = makeCoordinator();
    await c.start({ provider: 'gmail', scopes: ['openid'], delegatedState: true });
    // Supabase GoTrue가 자체 state를 반환하는 실제 콜백을 재현한다.
    const grant = await c.complete({ state: 'gotue-generated-state', code: 'supabase-auth-code', provider: 'gmail' });
    expect(grant.codeVerifier).toBeTruthy();
    expect(grant.provider).toBe('gmail');

    await c.start({ provider: 'gmail', scopes: ['openid'], delegatedState: true });
    await expect(c.complete({ state: 'another-state', code: 'supabase-auth-code' })).rejects.toMatchObject({ code: 'REPLAY' });
  });

  it('위임 state 모드에서는 GoTrue가 보내는 다른 provider 표기도 수용한다', async () => {
    const c = makeCoordinator();
    await c.start({ provider: 'gmail', scopes: [], delegatedState: true });
    const grant = await c.complete({ state: 'x', code: 'y', provider: 'google' });
    expect(grant.provider).toBe('gmail');
  });

  it('위임 state 모드에서도 state 없이 오면 빈 코드는 거부한다', async () => {
    const c = makeCoordinator();
    await c.start({ provider: 'gmail', scopes: [], delegatedState: true });
    await expect(c.complete({ code: '' })).rejects.toMatchObject({ code: 'INVALID_CALLBACK' });
  });

  it('브라우저 성공 페이지는 토큰 교환/저장 완료 후에만 표시된다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const c = makeCoordinator({ onGrant: async () => { await gate; } });
    const started = await c.start({ provider: 'google-drive', scopes: [], delegatedState: true });
    const callback = new URL(started.redirectUri);
    callback.searchParams.set('code', 'http-callback-code');
    callback.searchParams.set('state', 'gotrue-generated-state');
    const pending = fetch(callback).then(async (response) => ({ status: response.status, text: await response.text() }));

    const early = await Promise.race([
      pending.then(() => 'responded'),
      new Promise<string>((resolve) => setTimeout(() => resolve('pending'), 150)),
    ]);
    expect(early).toBe('pending'); // 교환이 끝나기 전에는 성공 페이지가 나가지 않는다.

    release();
    const result = await pending;
    expect(result.status).toBe(200);
    expect(result.text).toContain('세션 저장이 완료');
    expect(c.activeCount()).toBe(0);
  });

  it('토큰 교환이 실패하면 성공 문구 없이 브라우저에 실패를 표시한다', async () => {
    const c = makeCoordinator({
      onGrant: async () => { throw new Error('Supabase 인증 코드 교환 실패 (HTTP 400)'); },
    });
    const started = await c.start({ provider: 'google-drive', scopes: [], delegatedState: true });
    const callback = new URL(started.redirectUri);
    callback.searchParams.set('code', 'http-failure-code');
    callback.searchParams.set('state', 'gotrue-generated-state');
    const response = await fetch(callback);
    const text = await response.text();
    expect(response.status).toBe(400);
    expect(text).toContain('완료되지 않았습니다');
    expect(text).toContain('HTTP 400');
    expect(text).not.toContain('세션 저장이 완료');
  });

  it('교환 중 동일 콜백이 중복 도착해도 앱 오류로 덮어쓰지 않는다', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let errors = 0;
    const c = makeCoordinator({ onGrant: async () => { await gate; }, onError: () => { errors += 1; } });
    const started = await c.start({ provider: 'google-drive', scopes: [], delegatedState: true });
    const callback = new URL(started.redirectUri);
    callback.searchParams.set('code', 'same-callback-code');
    callback.searchParams.set('state', 'gotrue-generated-state');

    const first = fetch(callback).then((response) => response.text());
    await new Promise((resolve) => setTimeout(resolve, 50));
    const duplicate = await fetch(callback);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.text()).toContain('이미 처리된');
    expect(errors).toBe(0);

    release();
    expect(await first).toContain('세션 저장이 완료');
  });

  it('세션 수명이 지나면 만료되고 취소하면 세션이 제거된다', async () => {
    let clock = 1_000_000;
    const c = makeCoordinator({ now: () => clock });
    const started = await c.start({ provider: 'google-drive', scopes: ['drive.readonly'], lifetimeMs: 1000 });
    clock += 2000;
    await expect(c.complete({ state: started.state, code: 'x' })).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });

    const second = await c.start({ provider: 'google-calendar', scopes: ['calendar.readonly'] });
    expect(c.activeCount()).toBe(1);
    expect(c.cancel(second.sessionId)).toBe(true);
    expect(c.activeCount()).toBe(0);
  });

  it('에러 코드는 정규화된 SyncError다', () => {
    expect(new SyncError('RATE_LIMITED', '제한', true).toDTO()).toMatchObject({ code: 'RATE_LIMITED', retryable: true });
  });
});

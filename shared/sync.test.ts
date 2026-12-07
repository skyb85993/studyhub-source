import { describe, expect, it } from 'vitest';
import { isProviderId, isSyncAccount, parseSyncInvoke, SYNC_INPUT_OPERATIONS, SYNC_OPERATIONS } from './sync';

describe('연동 공용 계약', () => {
  it('op 화이트리스트와 입력 envelope를 강제한다', () => {
    for (const op of SYNC_OPERATIONS) {
      const request = SYNC_INPUT_OPERATIONS.has(op)
        ? { op, payload: { input: {} } }
        : { op };
      expect(parseSyncInvoke(request).op).toBe(op);
    }
    expect(() => parseSyncInvoke({ op: 'oauth.start' })).toThrow();
    expect(() => parseSyncInvoke({ op: 'oauth.start', payload: { input: null } })).toThrow();
    expect(() => parseSyncInvoke({ op: 'unknown.op' })).toThrow();
    expect(() => parseSyncInvoke(null)).toThrow();
  });

  it('provider/account 계약을 검증한다', () => {
    expect(isProviderId('gmail')).toBe(true);
    expect(isProviderId('dropbox')).toBe(false);
    expect(isSyncAccount({
      id: 'a', provider: 'gmail', state: 'connected', scopes: [], lastSyncAt: null,
    })).toBe(true);
    expect(isSyncAccount({
      id: 'a', provider: 'gmail', state: 'connected', scopes: [], lastSyncAt: null, __proto__: null,
    })).toBe(true);
    expect(isSyncAccount({ provider: 'gmail', state: 'connected', scopes: [], lastSyncAt: null })).toBe(false);
  });
});

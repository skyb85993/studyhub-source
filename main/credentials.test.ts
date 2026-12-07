import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCredentialStore, isValidCredentialId, CredentialError, type SafeStorageLike } from './credentials';

const MAGIC = Buffer.from('CR-MAGIC:');

const xor = (buf: Buffer): Buffer => {
  const out = Buffer.alloc(buf.length);
  for (let i = 0; i < buf.length; i++) out[i] = buf[i] ^ 0x5a;
  return out;
};

/** magic 접두사 + XOR 암호화 — roundtrip 및 손상 감지 검증용 가짜 safeStorage */
function makeFakeSafeStorage(available = true): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain: string) => Buffer.concat([MAGIC, xor(Buffer.from(plain, 'utf8'))]),
    decryptString: (encrypted: Buffer) => {
      if (encrypted.length < MAGIC.length || !encrypted.subarray(0, MAGIC.length).equals(MAGIC)) {
        throw new Error('bad cipher');
      }
      return xor(encrypted.subarray(MAGIC.length)).toString('utf8');
    },
  };
}

describe('credential store (main/credentials)', () => {
  let dir: string;
  let filePath: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-credtest-'));
    filePath = join(dir, 'credentials.enc.json');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('저장/읽기 왕복 — 재생성된 저장소에서도 동일하게 읽힌다', () => {
    const store = createCredentialStore({ safeStorage: makeFakeSafeStorage(), filePath });
    store.set('ai.openrouter.key', 'sk-secret-value-123');
    expect(store.get('ai.openrouter.key')).toBe('sk-secret-value-123');

    const reopened = createCredentialStore({ safeStorage: makeFakeSafeStorage(), filePath });
    expect(reopened.get('ai.openrouter.key')).toBe('sk-secret-value-123');
    expect(reopened.listIds()).toEqual(['ai.openrouter.key']);
  });

  it('디스크에는 평문이 존재하지 않는다', () => {
    const store = createCredentialStore({ safeStorage: makeFakeSafeStorage(), filePath });
    store.set('service.token', 'plaintext-secret-canary-999');
    const raw = readFileSync(filePath, 'utf8');
    expect(raw).not.toContain('plaintext-secret-canary-999');
    // 값은 암호화되어 base64로만 존재해야 한다
    const parsed = JSON.parse(raw) as Record<string, { ct: string }>;
    expect(() => Buffer.from(parsed['service.token'].ct, 'base64')).not.toThrow();
  });

  it('replace는 기존 항목만, set은 새 항목만 허용한다', () => {
    const store = createCredentialStore({ safeStorage: makeFakeSafeStorage(), filePath });
    expect(() => store.replace('missing.id', 'v')).toThrow(CredentialError);
    store.set('exists.id', 'v1');
    expect(() => store.set('exists.id', 'v2')).toThrow(CredentialError);
    store.replace('exists.id', 'v2');
    expect(store.get('exists.id')).toBe('v2');
  });

  it('remove 후에는 읽을 수 없고, 없는 항목 삭제는 false를 반환한다', () => {
    const store = createCredentialStore({ safeStorage: makeFakeSafeStorage(), filePath });
    expect(store.remove('nope.id')).toBe(false);
    store.set('gone.id', 'value');
    expect(store.remove('gone.id')).toBe(true);
    expect(() => store.get('gone.id')).toThrow(CredentialError);
  });

  it('암호화 불가 환경에서는 fail-closed: 저장/읽기 모두 STORAGE_UNAVAILABLE', () => {
    const store = createCredentialStore({ safeStorage: makeFakeSafeStorage(false), filePath });
    expect(store.isAvailable()).toBe(false);
    expect(() => store.set('a.b', 'secret')).toThrow(expect.objectContaining({ code: 'STORAGE_UNAVAILABLE' }));
    expect(() => store.get('a.b')).toThrow(expect.objectContaining({ code: 'STORAGE_UNAVAILABLE' }));
    expect(existsSync(filePath)).toBe(false); // 평문 파일을 남기지 않는다
  });

  it('손상된 암호문은 DECRYPT_FAILED이며 평문을 반환하지 않는다', () => {
    const store = createCredentialStore({ safeStorage: makeFakeSafeStorage(), filePath });
    store.set('corrupt.id', 'original-secret');
    const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, { ct: string }>;
    const bytes = Buffer.from(raw['corrupt.id'].ct, 'base64');
    bytes[0] = bytes[0] ^ 0xff; // magic 파괴
    raw['corrupt.id'].ct = bytes.toString('base64');
    writeFileSync(filePath, JSON.stringify(raw));
    expect(() => store.get('corrupt.id')).toThrow(expect.objectContaining({ code: 'DECRYPT_FAILED' }));
  });

  it('식별자 형식을 검증한다', () => {
    expect(isValidCredentialId('ai.openrouter.api-key')).toBe(true);
    expect(isValidCredentialId('valid_id-123')).toBe(true);
    expect(isValidCredentialId('../evil')).toBe(false);
    expect(isValidCredentialId('Bad Id')).toBe(false);
    expect(isValidCredentialId('')).toBe(false);
    expect(isValidCredentialId('a..b')).toBe(false);
  });

  it('쓰기는 atomic하게 수행되며 tmp 파일이 남지 않는다', () => {
    const store = createCredentialStore({ safeStorage: makeFakeSafeStorage(), filePath });
    store.set('one.id', 'v');
    const leftovers = readdirSync(dir).filter((f) => f.includes('.tmp-'));
    expect(leftovers).toEqual([]);
    expect(existsSync(filePath)).toBe(true);
  });
});

/**
 * safeStorage 자격증명 저장소 (Main 전용). SPEC-SEC-004.
 * - OS 키체인(Windows DPAPI 등)으로만 암호화한다. 암호화 불가 환경에서는 실패(fail-closed)하며 평문 저장 경로는 없다.
 * - 식별자(id)는 화이트리스트 형식만 허용. 값을 렌더러/로그/내보내기에 반환하지 않는다.
 * - 파일은 atomic하게(tmp→rename) 쓴다. 손상된 항목은 읽기 시 typed error로 보고한다.
 * - Electron safeStorage는 사용자+머신 단위로 보호한다 (다른 PC/사용자/설치본으로 이관하면 복호화 불가).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export type SafeStorageLike = {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
};

export type CredentialErrorCode =
  | 'STORAGE_UNAVAILABLE'
  | 'INVALID_ID'
  | 'NOT_FOUND'
  | 'DECRYPT_FAILED'
  | 'WRITE_FAILED'
  | 'READ_FAILED';

export class CredentialError extends Error {
  readonly code: CredentialErrorCode;
  constructor(code: CredentialErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'CredentialError';
    this.code = code;
    if (options && 'cause' in options) {
      this.cause = options.cause;
    }
  }
}

const ID_RE = /^[a-z0-9][a-z0-9_.-]{0,63}$/;
const MAX_VALUE_BYTES = 16 * 1024;

export function isValidCredentialId(id: string): boolean {
  return typeof id === 'string' && ID_RE.test(id) && !id.includes('..');
}

type StoredEntry = { v: 1; ct: string };
type StoredFile = Record<string, StoredEntry>;

export type CredentialStore = {
  /** 암호화 가능 여부. false면 모든 쓰기/읽기는 STORAGE_UNAVAILABLE */
  isAvailable(): boolean;
  set(id: string, secret: string): void;
  get(id: string): string;
  replace(id: string, secret: string): void;
  remove(id: string): boolean;
  /** 식별자 목록만 반환한다 (값은 절대 반환하지 않음) */
  listIds(): string[];
  readonly filePath: string;
};

export function createCredentialStore(options: {
  safeStorage: SafeStorageLike;
  filePath: string;
}): CredentialStore {
  const { safeStorage, filePath } = options;

  const available = (): boolean => {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  };

  const readStore = (): StoredFile => {
    if (!existsSync(filePath)) return {};
    try {
      const raw = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new CredentialError('READ_FAILED', '자격증명 저장소 형식이 손상되었습니다.');
      }
      return parsed as StoredFile;
    } catch (error) {
      if (error instanceof CredentialError) throw error;
      throw new CredentialError('READ_FAILED', '자격증명 저장소를 읽을 수 없습니다.', { cause: error });
    }
  };

  const writeStore = (store: StoredFile): void => {
    const dir = join(filePath, '..');
    mkdirSync(dir, { recursive: true });
    const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
    try {
      writeFileSync(tmp, JSON.stringify(store), { encoding: 'utf8', mode: 0o600 });
      renameSync(tmp, filePath); // 같은 디렉터리 내 rename = atomic
    } catch (error) {
      rmSync(tmp, { force: true });
      throw new CredentialError('WRITE_FAILED', '자격증명을 저장하지 못했습니다.', { cause: error });
    }
  };

  const assertUsable = (id: string, secret?: string): void => {
    if (!available()) {
      throw new CredentialError(
        'STORAGE_UNAVAILABLE',
        '이 PC에서는 OS 암호화(safeStorage)를 사용할 수 없어 자격증명을 저장할 수 없습니다.',
      );
    }
    if (!isValidCredentialId(id)) {
      throw new CredentialError('INVALID_ID', '자격증명 식별자가 올바르지 않습니다.');
    }
    if (secret !== undefined && Buffer.byteLength(secret, 'utf8') > MAX_VALUE_BYTES) {
      throw new CredentialError('INVALID_ID', '자격증명 값이 너무 큽니다 (16KB 제한).');
    }
  };

  const setInternal = (id: string, secret: string, mustExist: boolean | null): void => {
    assertUsable(id, secret);
    const store = readStore();
    const exists = Object.prototype.hasOwnProperty.call(store, id);
    if (mustExist === true && !exists) {
      throw new CredentialError('NOT_FOUND', '교체할 자격증명이 존재하지 않습니다.');
    }
    if (mustExist === false && exists) {
      throw new CredentialError('INVALID_ID', '이미 존재하는 자격증명입니다. replace()를 사용하세요.');
    }
    let encrypted: Buffer;
    try {
      encrypted = safeStorage.encryptString(secret);
    } catch (error) {
      throw new CredentialError('WRITE_FAILED', '자격증명 암호화에 실패했습니다.', { cause: error });
    }
    store[id] = { v: 1, ct: encrypted.toString('base64') };
    writeStore(store);
  };

  return {
    filePath,
    isAvailable: available,
    set(id, secret) {
      setInternal(id, secret, false);
    },
    replace(id, secret) {
      setInternal(id, secret, true);
    },
    get(id) {
      assertUsable(id);
      const store = readStore();
      const entry = store[id];
      if (!entry || typeof entry.ct !== 'string') {
        throw new CredentialError('NOT_FOUND', '자격증명이 존재하지 않습니다.');
      }
      try {
        return safeStorage.decryptString(Buffer.from(entry.ct, 'base64'));
      } catch (error) {
        // 손상/위변조된 암호문 — 평문을 돌려주지 않고 오류로 보고한다
        throw new CredentialError('DECRYPT_FAILED', '자격증명을 복호화할 수 없습니다. 삭제 후 다시 저장해 주세요.', {
          cause: error,
        });
      }
    },
    remove(id) {
      if (!isValidCredentialId(id)) {
        throw new CredentialError('INVALID_ID', '자격증명 식별자가 올바르지 않습니다.');
      }
      const store = readStore();
      if (!Object.prototype.hasOwnProperty.call(store, id)) return false;
      delete store[id];
      writeStore(store);
      return true;
    },
    listIds() {
      const store = readStore();
      return Object.keys(store).filter(isValidCredentialId).sort();
    },
  };
}

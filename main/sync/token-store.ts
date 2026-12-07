/**
 * 연동 자격증명 저장 (GOAL-6-1). 기존 safeStorage 자격증명 저장소만 사용한다.
 * 토큰은 평문 DB/로그/Renderer에 절대 저장·노출하지 않는다.
 */
import { randomUUID } from 'node:crypto';
import type { CredentialStore } from '../credentials';
import { CredentialError } from '../credentials';
import type { ProviderId } from '../../shared/sync';
import { SyncError } from './errors';

export type StoredToken = {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  scopes: string[];
  obtainedAt: string;
};

export type TokenStore = {
  save(accountId: string, provider: ProviderId, token: StoredToken): void;
  get(accountId: string): StoredToken | null;
  googleSubject(accountId: string): string | undefined;
  saveGoogleGrant(accountIds: readonly string[], subject: string, token: StoredToken): void;
  saveGoogleAuthorization(accountId: string, subject: string, token: StoredToken): void;
  delete(accountId: string): boolean;
  has(accountId: string): boolean;
};

type GoogleLink = { grant: string; subject: string };
type CredentialEntry = (StoredToken & { subject?: string }) | GoogleLink;

function isGoogleLink(entry: CredentialEntry | null): entry is GoogleLink {
  return Boolean(entry && 'grant' in entry);
}

const credentialId = (accountId: string): string => `sync.${accountId}`;

export function createSyncTokenStore(store: CredentialStore): TokenStore {
  const guard = (): void => {
    if (!store.isAvailable()) {
      throw new SyncError('STORAGE_UNAVAILABLE', 'OS 암호화(safeStorage)를 사용할 수 없어 연동 자격증명을 저장할 수 없습니다.');
    }
  };
  const read = (id: string): CredentialEntry | null => {
    guard();
    try {
      const entry = JSON.parse(store.get(id)) as CredentialEntry;
      if (entry && (('grant' in entry && /^sync\.google\.[a-f0-9-]{36}$/.test(entry.grant) && typeof entry.subject === 'string')
        || ('accessToken' in entry && typeof entry.accessToken === 'string' && Array.isArray(entry.scopes)))) {
        return entry;
      }
      throw new SyncError('STORAGE_UNAVAILABLE', '저장된 자격증명 형식이 올바르지 않습니다.');
    } catch (error) {
      if (error instanceof CredentialError && error.code === 'NOT_FOUND') return null;
      if (error instanceof SyncError) throw error;
      throw new SyncError('STORAGE_UNAVAILABLE', '저장된 자격증명을 읽을 수 없습니다. 다시 연결해 주세요.');
    }
  };
  const write = (id: string, entry: CredentialEntry): void => {
    guard();
    try {
      const payload = JSON.stringify(entry);
      if (store.listIds().includes(id)) store.replace(id, payload);
      else store.set(id, payload);
    } catch {
      throw new SyncError('STORAGE_UNAVAILABLE', '자격증명을 암호화하여 저장하지 못했습니다.');
    }
  };
  const removeUnusedGrant = (entry: CredentialEntry | null): void => {
    if (!isGoogleLink(entry)) return;
    const isReferenced = store.listIds().some((id) => {
      if (!/^sync\.[a-f0-9-]+$/.test(id)) return false;
      const reference = read(id);
      return isGoogleLink(reference) && reference.grant === entry.grant;
    });
    if (!isReferenced) store.remove(entry.grant);
  };
  return {
    save(accountId, _provider, token) {
      const id = credentialId(accountId);
      const entry = read(id);
      write(isGoogleLink(entry) ? entry.grant : id, {
        ...token,
        subject: !isGoogleLink(entry) ? entry?.subject : undefined,
      });
    },
    get(accountId) {
      const entry = read(credentialId(accountId));
      const token = isGoogleLink(entry) ? read(entry.grant) : entry;
      return token && !isGoogleLink(token) ? token : null;
    },
    googleSubject(accountId) {
      return read(credentialId(accountId))?.subject;
    },
    saveGoogleGrant(accountIds, subject, token) {
      const previous = accountIds.map((accountId) => {
        const id = credentialId(accountId);
        return { id, entry: read(id) };
      });
      const grant = `sync.google.${randomUUID()}`;
      write(grant, token);
      try {
        for (const { id } of previous) write(id, { grant, subject });
      } catch (error) {
        for (const { id, entry } of previous) {
          if (entry) write(id, entry);
          else store.remove(id);
        }
        store.remove(grant);
        throw error;
      }
      for (const { entry } of previous) {
        try { removeUnusedGrant(entry); } catch { /* 연결은 저장됐으므로 이전 자격증명 정리 실패만 무시한다. */ }
      }
    },
    saveGoogleAuthorization(accountId, subject, token) {
      const id = credentialId(accountId);
      const previous = read(id);
      write(id, { ...token, subject });
      try { removeUnusedGrant(previous); } catch { /* 새 자격증명은 이미 저장되었다. */ }
    },
    delete(accountId) {
      const id = credentialId(accountId);
      let entry: CredentialEntry | null = null;
      try { entry = read(id); } catch { /* 읽을 수 없는 자격증명도 삭제할 수 있다. */ }
      const removed = store.remove(id);
      try { removeUnusedGrant(entry); } catch { /* 계정 연결은 이미 삭제되었다. */ }
      return removed;
    },
    has(accountId) {
      guard();
      return store.listIds().includes(credentialId(accountId));
    },
  };
}

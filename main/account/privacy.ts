/**
 * 계정 프라이버시/데이터 권한 (ACCOUNT-06).
 * 로컬 학습 데이터는 절대 자동 삭제하지 않는다. 계정 삭제는 명시 확인 토큰이 필요하다.
 */
import type Database from 'better-sqlite3';
import type { CredentialStore } from '../credentials';

const SESSION_ID = 'account.session';
const DELETE_CONFIRMATION = 'DELETE MY ACCOUNT';

export type PrivacyDeps = {
  db: Database.Database;
  credentials: CredentialStore;
  getAccountId: () => string;
  createBackup: () => Promise<{ fileName: string } | null>;
};

export type AccountExport = {
  version: 1;
  exportedAt: string;
  accountId: string;
  includesTokens: false;
  profile: unknown;
  devices: unknown[];
  conflicts: unknown[];
  syncState: unknown[];
  localDataNotice: string;
};

export type PrivacyService = {
  exportData: () => AccountExport;
  deleteAccount: (confirmation: string) => Promise<{ deleted: boolean; localDataPreserved: boolean }>;
  confirmationPhrase: () => string;
};

export function createPrivacyService(deps: PrivacyDeps): PrivacyService {
  const { db } = deps;
  const accountId = () => deps.getAccountId() || '';

  const exportData = (): AccountExport => {
    const aid = accountId();
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      accountId: aid,
      includesTokens: false,
      profile: db.prepare('SELECT * FROM cloud_profiles WHERE account_id=?').get(aid) ?? null,
      devices: db.prepare('SELECT id, name, arch, app_version, registered_at, last_sync_at, revoked_at FROM cloud_devices WHERE account_id=?').all(aid),
      conflicts: db.prepare('SELECT kind, entity_id, local_revision, remote_revision, detected_at, resolution FROM cloud_conflicts WHERE account_id=?').all(aid),
      syncState: db.prepare('SELECT device_id, cursor, last_sync_at, status FROM cloud_sync_state WHERE account_id=?').all(aid),
      localDataNotice: '학습 데이터(과제·노트·오답·색인)는 이 내보내기에 포함되지 않습니다.',
    };
  };

  const deleteAccount = async (confirmation: string): Promise<{ deleted: boolean; localDataPreserved: boolean }> => {
    if (confirmation !== DELETE_CONFIRMATION) throw new Error(`계정 삭제를 확인하려면 "${DELETE_CONFIRMATION}"를 정확히 입력하세요.`);
    const aid = accountId();
    if (!aid) throw new Error('삭제할 계정이 없습니다.');
    await deps.createBackup();
    const tables = ['cloud_outbox', 'cloud_tombstones', 'cloud_conflicts', 'cloud_sync_state', 'cloud_profiles', 'cloud_devices'];
    db.transaction(() => {
      for (const table of tables) db.prepare(`DELETE FROM ${table} WHERE account_id=?`).run(aid);
      db.prepare('DELETE FROM cloud_accounts WHERE id=?').run(aid);
    })();
    deps.credentials.remove(SESSION_ID);
    deps.credentials.remove(`account.session.${aid}`);
    return { deleted: true, localDataPreserved: true };
  };

  return {
    exportData,
    deleteAccount,
    confirmationPhrase: () => DELETE_CONFIRMATION,
  };
}

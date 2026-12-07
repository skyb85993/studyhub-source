/**
 * 기기·프로필 관리 (ACCOUNT-05). 로컬 DB의 cloud_devices/cloud_profiles를 사용.
 * 원시 OAuth 토큰은 다루지 않으며, 해지된 기기는 로컬에서 즉시 동기화 자격을 잃는다.
 */
import type Database from 'better-sqlite3';
import type { CloudDevice, CloudProfile } from '../../shared/account';

export type DeviceServiceDeps = {
  db: Database.Database;
  getAccountId: () => string;
  getDeviceId: () => string;
};

export type DeviceService = {
  list: () => CloudDevice[];
  current: () => CloudDevice | null;
  rename: (id: string, name: string) => CloudDevice;
  revoke: (id: string) => boolean;
  touch: () => void;
  getProfile: () => CloudProfile | null;
  saveProfile: (input: { displayName: string; theme: 'dark' | 'light' | 'system'; reducedMotion: boolean }) => CloudProfile;
};

function toDevice(row: Record<string, unknown>): CloudDevice {
  return {
    id: String(row.id), accountId: String(row.account_id), name: String(row.name),
    platform: 'win32', arch: row.arch === 'arm64' ? 'arm64' : 'x64',
    appVersion: String(row.app_version), registeredAt: String(row.registered_at),
    lastSyncAt: typeof row.last_sync_at === 'string' ? row.last_sync_at : null,
    revokedAt: typeof row.revoked_at === 'string' ? row.revoked_at : null,
  };
}

export function createDeviceService(deps: DeviceServiceDeps): DeviceService {
  const { db } = deps;
  const accountId = () => deps.getAccountId() || 'local';

  const list = (): CloudDevice[] => (db.prepare('SELECT * FROM cloud_devices WHERE account_id=? ORDER BY registered_at').all(accountId()) as Record<string, unknown>[])
    .map(toDevice);

  const current = (): CloudDevice | null => list().find((d) => d.id === deps.getDeviceId()) ?? null;

  const rename = (id: string, name: string): CloudDevice => {
    if (!name.trim() || name.length > 80) throw new Error('기기 이름은 1~80자여야 합니다.');
    db.prepare('UPDATE cloud_devices SET name=? WHERE id=? AND account_id=?').run(name.trim(), id, accountId());
    const row = db.prepare('SELECT * FROM cloud_devices WHERE id=? AND account_id=?').get(id, accountId()) as Record<string, unknown> | undefined;
    if (!row) throw new Error('기기를 찾을 수 없습니다.');
    return toDevice(row);
  };

  const revoke = (id: string): boolean => {
    if (id === deps.getDeviceId()) throw new Error('현재 기기는 해지할 수 없습니다. 로그아웃을 사용하세요.');
    const result = db.prepare('UPDATE cloud_devices SET revoked_at=? WHERE id=? AND account_id=? AND revoked_at IS NULL')
      .run(new Date().toISOString(), id, accountId());
    return result.changes > 0;
  };

  const touch = () => {
    db.prepare('UPDATE cloud_devices SET last_sync_at=? WHERE id=? AND account_id=?')
      .run(new Date().toISOString(), deps.getDeviceId(), accountId());
  };

  const getProfile = (): CloudProfile | null => {
    const row = db.prepare('SELECT * FROM cloud_profiles WHERE account_id=?').get(accountId()) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      accountId: String(row.account_id), displayName: String(row.display_name),
      theme: row.theme === 'light' || row.theme === 'dark' ? row.theme : 'system',
      locale: 'ko-KR', reducedMotion: row.reduced_motion === 1,
      updatedAt: String(row.updated_at), revision: Number(row.revision),
    };
  };

  const saveProfile = (input: { displayName: string; theme: 'dark' | 'light' | 'system'; reducedMotion: boolean }): CloudProfile => {
    if (!input.displayName.trim() || input.displayName.length > 80) throw new Error('표시 이름은 1~80자여야 합니다.');
    const previous = getProfile();
    const profile: CloudProfile = {
      accountId: accountId(), displayName: input.displayName.trim(), theme: input.theme,
      locale: 'ko-KR', reducedMotion: input.reducedMotion,
      updatedAt: new Date().toISOString(), revision: (previous?.revision ?? 0) + 1,
    };
    db.prepare(`INSERT INTO cloud_profiles (account_id, display_name, theme, locale, reduced_motion, updated_at, revision)
      VALUES (?, ?, ?, 'ko-KR', ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET display_name=excluded.display_name, theme=excluded.theme,
        reduced_motion=excluded.reduced_motion, updated_at=excluded.updated_at, revision=excluded.revision`)
      .run(profile.accountId, profile.displayName, profile.theme, profile.reducedMotion ? 1 : 0, profile.updatedAt, profile.revision);
    return profile;
  };

  return { list, current, rename, revoke, touch, getProfile, saveProfile };
}

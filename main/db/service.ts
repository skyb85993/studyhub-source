/**
 * DB 서비스 계층: 모듈 수준 핸들 소유 + IPC 핸들러가 사용하는 단일 진입점.
 * 렌더러에는 raw 핸들을 반환하지 않고, 검증된 DTO만 반환한다.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openDatabase } from './database';
import { backupDirFor, createBackup } from './backup';
import {
  migrateLegacySettings,
  readAllSettings,
  setSetting,
} from './settings';
import type { BackupEntry } from '../../shared/ipc';
import type { StudyHubSettings } from '../../shared/settings';

export type DbService = {
  readonly dbPath: string;
  readonly backupDir: string;
  getSettings(): StudyHubSettings;
  setSetting<K extends keyof StudyHubSettings>(key: K, value: StudyHubSettings[K]): void;
  migrateLegacy(legacy: {
    theme?: StudyHubSettings['theme'];
    onboardingDone?: boolean;
  }): string[];
  createBackup(): Promise<BackupEntry>;
  /** Main 전용 Raw 핸들 (IPC/렌더러에 절대 노출 금지) */
  getHandle(): import('better-sqlite3').Database;
  close(): void;
};

/** userData 아래 studyhub.db를 열고 서비스 핸들을 반환한다 */
export async function createDbService(
  userDataDir: string,
): Promise<DbService> {
  const dbPath = join(userDataDir, 'studyhub.db');
  const backupDir = backupDirFor(userDataDir);
  mkdirSync(backupDir, { recursive: true });

  const handle = await openDatabase({ path: dbPath, backupDir });

  const service: DbService = {
    dbPath,
    backupDir,
    getSettings() {
      return readAllSettings(handle);
    },
    setSetting(key, value) {
      setSetting(handle, key, value);
    },
    migrateLegacy(legacy) {
      return migrateLegacySettings(handle, legacy);
    },
    async createBackup() {
      return createBackup(handle, backupDir, 'manual');
    },
    getHandle() {
      return handle;
    },
    close() {
      try {
        handle.close();
      } catch {
        // 이미 닫힌 경우 무시
      }
    },
  };

  return service;
}



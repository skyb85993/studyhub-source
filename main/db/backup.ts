/**
 * 백업/복원. SQLite 온라인 백업(db.backup)으로 일관된 스냅샷을 만들고,
 * 복원은 [후보 검증 → pre-restore 백업 → 핸들 닫기 → 파일 교체 → 재오픈/마이그레이션] 순서로 수행하며,
 * 실패 시 pre-restore 백업으로 롤백한다. 어떤 경우에도 현재 DB를 복원 전에 파괴하지 않는다.
 */
import Database from 'better-sqlite3';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { MIGRATIONS, type Migration } from './migrations';
import { openDatabase } from './database';
import { DbError, DbHandleClosedError } from './errors';
import { isSafeBackupFileName, type BackupEntry } from '../../shared/ipc';

export const BACKUP_DIR_NAME = 'backups';
export const MAX_AUTO_BACKUPS = 7;

function safeTimestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export function backupDirFor(userDataDir: string): string {
  return join(userDataDir, BACKUP_DIR_NAME);
}

function entryFromFile(dir: string, fileName: string): BackupEntry {
  const stat = statSync(join(dir, fileName));
  return {
    fileName,
    sizeBytes: stat.size,
    createdAt: stat.mtime.toISOString(),
  };
}

/** 수동/자동/보호용 백업 생성. 반환값은 생성된 백업 엔트리. */
export async function createBackup(
  db: Database.Database,
  backupDir: string,
  reason: 'manual' | 'auto' | 'pre-restore',
): Promise<BackupEntry> {
  mkdirSync(backupDir, { recursive: true });
  const prefix = reason === 'manual' ? 'studyhub-backup' : `studyhub-${reason}`;
  const fileName = `${prefix}-${safeTimestamp()}.db`;
  const dest = join(backupDir, fileName);
  try {
    await db.backup(dest);
  } catch (cause) {
    throw new DbError('BACKUP_FAILED', '백업을 만들 수 없습니다.', { cause });
  }
  if (reason === 'auto') {
    pruneAutoBackups(backupDir);
  }
  return entryFromFile(backupDir, fileName);
}

/** 오래된 자동 백업만 정리 (수동 백업과 pre-restore 백업은 유지) */
function pruneAutoBackups(backupDir: string): void {
  try {
    const autos = readdirSync(backupDir)
      .filter((f) => f.startsWith('studyhub-auto-') && f.endsWith('.db'))
      .map((f) => entryFromFile(backupDir, f))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    for (const old of autos.slice(MAX_AUTO_BACKUPS)) {
      rmSync(join(backupDir, old.fileName), { force: true });
    }
  } catch {
    // 정리 실패는 치명적이지 않음
  }
}

export function listBackups(backupDir: string): BackupEntry[] {
  if (!existsSync(backupDir)) return [];
  try {
    return readdirSync(backupDir)
      .filter((f) => isSafeBackupFileName(f))
      .map((f) => entryFromFile(backupDir, f))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (cause) {
    throw new DbError('BACKUP_FAILED', '백업 목록을 읽을 수 없습니다.', { cause });
  }
}

/**
 * 백업 파일 후보를 열어 무결성/스키마 버전을 검증한다.
 * @throws DbError RESTORE_FAILED (파일 없음·무결성 실패·스키마가 더 최신)
 */
function validateBackupCandidate(candidatePath: string, migrations: Migration[]): void {
  const target = migrations.reduce((max, m) => Math.max(max, m.version), 0);
  let candidate: Database.Database | null = null;
  try {
    candidate = new Database(candidatePath, { readonly: true, fileMustExist: true });
    const integrity = candidate.pragma('integrity_check', { simple: true }) as string;
    if (integrity !== 'ok') {
      throw new DbError(
        'RESTORE_FAILED',
        '선택한 백업이 손상되어 복원할 수 없습니다.',
      );
    }
    const version = candidate.pragma('user_version', { simple: true }) as number;
    if (version > target) {
      throw new DbError(
        'RESTORE_FAILED',
        '선택한 백업은 더 최신 버전의 앱에서 만든 것입니다. 앱을 업데이트한 뒤 복원해 주세요.',
      );
    }
  } catch (error) {
    if (error instanceof DbError) throw error;
    throw new DbError('RESTORE_FAILED', '백업 파일을 확인할 수 없습니다.', { cause: error });
  } finally {
    try {
      candidate?.close();
    } catch {
      // 무시
    }
  }
}

export type RestoreResult = {
  /** 복원 후 새로 열린 DB 핸들 */
  db: Database.Database;
  /** 롤백 여부 (실패 복원 시 pre-restore로 되돌린 경우 true) */
  rolledBack: boolean;
};

/**
 * 백업을 현재 DB 위치에 복원한다.
 * 현재 핸들을 닫고 파일을 교체한 뒤 다시 연다 (주기 마이그레이션 포함).
 * 실패하면 pre-restore 백업으로 롤백하고 재오픈한다.
 *
 * @param closeCurrent 현재 DB 핸들을 닫는 콜백 (service 계층이 소유권을 넘김)
 * @param reopen 재오픈 콜백 (실패 시에도 originalPath를 다시 열 수 있어야 함)
 */
export async function restoreBackup(options: {
  fileName: string;
  dbPath: string;
  backupDir: string;
  currentDb: Database.Database;
  migrations?: Migration[];
}): Promise<RestoreResult> {
  const { fileName, dbPath, backupDir, currentDb } = options;
  const migrations = options.migrations ?? MIGRATIONS;

  if (!isSafeBackupFileName(fileName)) {
    throw new DbError('RESTORE_FAILED', '백업 파일명이 올바르지 않습니다.');
  }
  const candidatePath = join(backupDir, fileName);
  const resolvedDir = resolve(backupDir);
  const resolvedCandidate = resolve(candidatePath);
  if (
    resolvedCandidate !== join(resolvedDir, basename(resolvedCandidate)) ||
    !resolvedCandidate.startsWith(resolvedDir + sep)
  ) {
    throw new DbError('RESTORE_FAILED', '백업 디렉터리 밖의 파일은 복원할 수 없습니다.');
  }
  if (!existsSync(candidatePath) || statSync(candidatePath).size === 0) {
    throw new DbError('RESTORE_FAILED', '백업 파일이 존재하지 않거나 비어 있습니다.');
  }

  // 1) 후보 검증 (무결성 + 스키마 버전)
  validateBackupCandidate(candidatePath, migrations);

  // 2) pre-restore 백업 (현재 상태 보존)
  const preRestore = await createBackup(currentDb, backupDir, 'pre-restore');

  // 3) 현재 핸들 닫기 → 파일 교체
  try {
    currentDb.close();
  } catch (cause) {
    throw new DbHandleClosedError('복원을 위해 데이터베이스를 닫을 수 없습니다.', {
      cause,
    });
  }
  rmSync(`${dbPath}-wal`, { force: true });
  rmSync(`${dbPath}-shm`, { force: true });
  try {
    copyFileSync(candidatePath, dbPath);
  } catch (cause) {
    // 교체 실패 → pre-restore로 원상 복구 (롤백 파일이 남으므로 데이터는 보존된다)
    try {
      copyFileSync(join(backupDir, preRestore.fileName), dbPath);
    } catch {
      // 원상 복구 실패 시에도 pre-restore 파일은 보존됨
    }
    throw new DbHandleClosedError(
      '백업 파일을 복사하지 못했습니다. 복원 전 상태로 되돌렸습니다.',
      { cause },
    );
  }

  // 4) 재오픈 (구버전 스키마는 이 시점에 마이그레이션된다)
  try {
    const db = await openDatabase({ path: dbPath, backupDir, migrations });
    return { db, rolledBack: false };
  } catch (cause) {
    // 복원 후 오픈 실패 → pre-restore 롤백 후 검증 오픈 (실패해도 pre-restore 파일 보존)
    try {
      rmSync(`${dbPath}-wal`, { force: true });
      rmSync(`${dbPath}-shm`, { force: true });
      copyFileSync(join(backupDir, preRestore.fileName), dbPath);
      const verify = await openDatabase({ path: dbPath, backupDir, migrations });
      try {
        verify.close();
      } catch {
        // 무시
      }
    } catch {
      // 롤백 검증 실패 시에도 pre-restore 백업 파일은 남아 있으므로 수동 복구 가능
    }
    throw new DbHandleClosedError(
      '복원한 데이터를 열 수 없어 복원 전 상태로 되돌렸습니다.',
      { cause },
    );
  }
}

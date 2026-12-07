/**
 * SQLite 연결 수명주기: 열기 → PRAGMA → 무결성 검사 → (파일이면) pre-migration 백업 → 마이그레이션.
 * 손상된 파일은 절대 삭제/교체하지 않고 DbError(DB_CORRUPT)로 보고한다.
 */
import Database from 'better-sqlite3';
import { existsSync, copyFileSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CURRENT_SCHEMA_VERSION, MIGRATIONS, migrate, type Migration } from './migrations';
import { DbError } from './errors';

export type OpenDatabaseOptions = {
  /** DB 파일 경로. ':memory:' 허용 (테스트 전용) */
  path: string;
  /** pre-migration 백업을 저장할 디렉터리. 미지정 시 백업 없이 진행 (메모리 DB/테스트용) */
  backupDir?: string;
  /** 테스트에서 마이그레이션 실패를 주입하기 위한 대안 목록 */
  migrations?: Migration[];
};

function safeTimestamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function isCorruptionMessage(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /not a database|malformed|corrupt|file is encrypted|invalid database/i.test(message);
}

/**
 * DB를 열고 무결성 검사와 마이그레이션까지 마친 핸들을 반환한다.
 * @throws DbError DB_OPEN_FAILED | DB_CORRUPT | DB_TOO_NEW | DB_MIGRATION_FAILED
 */
export async function openDatabase(options: OpenDatabaseOptions): Promise<Database.Database> {
  const migrations = options.migrations ?? MIGRATIONS;
  const currentTarget = migrations.reduce((max, m) => Math.max(max, m.version), 0);
  const isMemory = options.path === ':memory:';
  const fileExisted =
    !isMemory && existsSync(options.path) && statSync(options.path).size > 0;

  let db: Database.Database;
  try {
    db = new Database(options.path);
  } catch (cause) {
    const code = isCorruptionMessage(cause) ? 'DB_CORRUPT' : 'DB_OPEN_FAILED';
    throw new DbError(code, '데이터베이스를 열 수 없습니다.', { cause });
  }

  try {
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    if (!isMemory) {
      db.pragma('journal_mode = WAL');
    }
    db.pragma('synchronous = NORMAL');

    // 무결성 검사 — 손상 시 파일을 건드리지 않고 보고만 한다.
    const integrity = db.pragma('integrity_check', { simple: true }) as string;
    if (integrity !== 'ok') {
      throw new DbError(
        'DB_CORRUPT',
        '데이터베이스 무결성 검사에 실패했습니다. 기존 파일은 삭제되지 않았습니다. 백업에서 복원해 주세요.',
      );
    }

    const currentVersion = db.pragma('user_version', { simple: true }) as number;
    if (currentVersion > currentTarget) {
      throw new DbError(
        'DB_TOO_NEW',
        `이 데이터는 더 최신 버전의 앱에서 만든 것입니다 (스키마 v${currentVersion} > v${currentTarget}). 앱을 최신 버전으로 업데이트해 주세요.`,
      );
    }

    if (currentVersion < currentTarget) {
      // 파일이 이미 존재하면 마이그레이션 전 일관 스냅샷 백업을 만든다.
      let preMigrationPath: string | null = null;
      if (fileExisted && options.backupDir) {
        mkdirSync(options.backupDir, { recursive: true });
        preMigrationPath = join(
          options.backupDir,
          `pre-migration-v${currentVersion}-to-v${currentTarget}-${safeTimestamp()}.db`,
        );
        try {
          await db.backup(preMigrationPath);
        } catch (cause) {
          throw new DbError('BACKUP_FAILED', '마이그레이션 전 백업을 만들 수 없습니다.', {
            cause,
          });
        }
      }

      try {
        migrate(db, currentVersion, migrations);
      } catch (cause) {
        // 트랜잭션은 자동 롤백되지만, 파일 전체를 원상 복구해 중간 상태를 없앤다.
        if (preMigrationPath) {
          try {
            db.close();
            copyFileSync(preMigrationPath, options.path);
          } catch {
            // 원상 복구 실패 시에도 pre-migration 백업 파일이 남아 있으므로 데이터는 보존된다.
          }
        }
        throw new DbError(
          'DB_MIGRATION_FAILED',
          '데이터베이스를 새 버전으로 변환하지 못했습니다. 기존 데이터는 백업으로 보존됩니다.',
          { cause },
        );
      }
    }

    return db;
  } catch (error) {
    try {
      db.close();
    } catch {
      // 이미 닫혔거나 손상된 경우 무시
    }
    if (error instanceof DbError) {
      throw error;
    }
    const code = isCorruptionMessage(error) ? 'DB_CORRUPT' : 'DB_OPEN_FAILED';
    throw new DbError(code, '데이터베이스를 준비하지 못했습니다.', { cause: error });
  }
}

/** 현재 스키마 버전 (테스트/진단용) */
export function currentSchemaVersion(): number {
  return CURRENT_SCHEMA_VERSION;
}

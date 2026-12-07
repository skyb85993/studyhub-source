/**
 * DB 계층 구조화 오류. 코드는 IPC 경계를 넘어 렌더러에서도 식별 가능해야 한다.
 * 메시지는 한국어(사용자 대면), 원인(cause)은 로그용이다.
 */
export type DbErrorCode =
  | 'DB_OPEN_FAILED'
  | 'DB_CORRUPT'
  | 'DB_TOO_NEW'
  | 'DB_MIGRATION_FAILED'
  | 'DB_INTEGRITY_FAILED'
  | 'BACKUP_FAILED'
  | 'RESTORE_FAILED'
  | 'SETTINGS_INVALID';

export class DbError extends Error {
  readonly code: DbErrorCode;

  constructor(code: DbErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'DbError';
    this.code = code;
    if (options && 'cause' in options) {
      this.cause = options.cause;
    }
  }
}

/** 복원 과정에서 기존 DB 핸들이 닫혀 버린 경우 던지는 RESTORE_FAILED. 서비스 계층은 이 경우에만 재오픈한다. */
export class DbHandleClosedError extends DbError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('RESTORE_FAILED', message, options);
    this.name = 'DbHandleClosedError';
  }
}

/**
 * IPC 경계를 넘어 렌더러에 보여 줄 수 있는 사용자용 메시지 전용 오류.
 * 절대 경로/SQL/드라이버 원문을 담지 말 것 (렌더러가 그대로 표시한다).
 */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserFacingError';
  }
}

/** IPC 경계로 넘길 수 있는 형태 (code + 한국어 메시지). 내부 경로/SQL 조각이 렌더러에 새지 않도록 비-DB 오류는 일반화한다 */
export function toDbErrorMessage(error: unknown): string {
  if (error instanceof DbError) {
    return `[${error.code}] ${error.message}`;
  }
  if (error instanceof UserFacingError) {
    return error.message;
  }
  // 예상 못한 오류(파일 시스템/드라이버 등)의 원문은 로그에만 남기고, 렌더러에는 일반 메시지만 보낸다.
  return '요청을 처리하지 못했습니다. 자세한 내용은 로그를 확인하세요.';
}

import type { SyncErrorCode } from '../../shared/sync';

export class SyncError extends Error {
  readonly code: SyncErrorCode;
  readonly retryable: boolean;

  constructor(code: SyncErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'SyncError';
    this.code = code;
    this.retryable = retryable;
  }

  toDTO(): { code: SyncErrorCode; message: string; retryable: boolean } {
    return { code: this.code, message: this.message, retryable: this.retryable };
  }
}

export function toSyncError(error: unknown): SyncError {
  if (error instanceof SyncError) return error;
  const code = (error as NodeJS.ErrnoException | undefined)?.code ?? '';
  if (code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'ENOTFOUND') {
    return new SyncError('NETWORK', '네트워크 연결에 실패했습니다.', true);
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/rate.?limit|429|too many requests/i.test(message)) {
    return new SyncError('RATE_LIMITED', '요청 한도에 도달했습니다. 잠시 후 다시 시도합니다.', true);
  }
  if (/token.?expired|invalid.?grant|401/i.test(message)) {
    return new SyncError('TOKEN_EXPIRED', '인증이 만료되었습니다. 다시 연결해 주세요.');
  }
  return new SyncError('PROVIDER_ERROR', message.slice(0, 300) || '연동 중 오류가 발생했습니다.');
}

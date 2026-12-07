import type { AIOperation } from '../../shared/ai';

export type AIErrorCode =
  | 'AUTH_FAILED'
  | 'RATE_LIMITED'
  | 'NETWORK'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'INVALID_REQUEST'
  | 'MODEL_NOT_FOUND'
  | 'LOCAL_ONLY'
  | 'CONSENT_REQUIRED'
  | 'TOO_LARGE'
  | 'PROVIDER_ERROR'
  | 'NOT_FOUND';

export class AIError extends Error {
  readonly code: AIErrorCode;
  readonly retryable: boolean;
  constructor(code: AIErrorCode, message: string, retryable = false) {
    super(message);
    this.name = 'AIError';
    this.code = code;
    this.retryable = retryable;
  }
}

export function toAIError(error: unknown, op?: AIOperation): AIError {
  if (error instanceof AIError) return error;
  const code = (error as NodeJS.ErrnoException | undefined)?.code ?? '';
  if (code === 'ABORT_ERR' || (error instanceof Error && error.name === 'AbortError')) {
    return new AIError('CANCELLED', '요청이 취소되었습니다.');
  }
  if (code === 'ETIMEDOUT' || code === 'ECONNRESET' || code === 'ENOTFOUND') {
    return new AIError('NETWORK', 'AI provider에 연결할 수 없습니다.', true);
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/rate.?limit|429|too many requests/i.test(message)) return new AIError('RATE_LIMITED', '요청 한도에 도달했습니다.', true);
  if (/timeout/i.test(message)) return new AIError('TIMEOUT', '응답 시간이 초과되었습니다.', true);
  return new AIError('PROVIDER_ERROR', `${op ? `${op}: ` : ''}${message.slice(0, 300)}`);
}

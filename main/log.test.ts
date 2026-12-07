import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from './log';

describe('콘솔 진단', () => {
  afterEach(() => vi.restoreAllMocks());

  it('기본 진단은 경고와 오류만 표시한다', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const logger = createLogger();

    logger.info('APP_START', '시작');
    logger.warn('START_ISSUE', '경고');
    expect(info).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[StudyHub] START_ISSUE: 경고');
  });

  it('콘솔에 출력하는 메시지와 세부정보를 마스킹한다', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    createLogger().error('AUTH_FAILED', 'authorization: Bearer disposable-secret-123456', {
      url: 'C:\\Users\\test-profile\\studyhub',
    });

    const output = JSON.stringify(error.mock.calls);
    expect(output).toContain('[REDACTED]');
    expect(output).toContain('%PROFILE%');
    expect(output).not.toContain('disposable-secret-123456');
    expect(output).not.toContain('test-profile');
  });
});

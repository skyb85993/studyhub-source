import { describe, it, expect } from 'vitest';
import { maskLogLine, maskForLog } from './redact';

describe('maskLogLine', () => {
  it('Bearer/Basic Authorization 토큰을 가린다', () => {
    expect(maskLogLine('authorization: Bearer abc123xyzToken')).not.toContain('abc123xyzToken');
    expect(maskLogLine('Authorization: Bearer abc123xyzToken')).toContain('[REDACTED]');
    expect(maskLogLine("authorization='Basic dGVzdA=='")).toContain('[REDACTED]');
  });

  it('키=값 형태의 비밀을 가린다', () => {
    expect(maskLogLine('client_secret=super-secret-value-123')).not.toContain('super-secret-value-123');
    expect(maskLogLine('password=hunter2!')).not.toContain('hunter2');
    expect(maskLogLine('{"apiKey":"abcd1234efgh5678"}')).not.toContain('abcd1234efgh5678');
    expect(maskLogLine('access_token: tok_abcdef123456')).not.toContain('tok_abcdef123456');
  });

  it('JWT/대표적 API 키 접두사를 가린다', () => {
    expect(maskLogLine('sk-abcdefghijklmnop12345678')).toContain('[REDACTED]');
    expect(maskLogLine('eyJhbGciOi.eyJzdWIiOiIxMjM0NTY3ODkw.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQss5c')).toContain(
      '[REDACTED]',
    );
    expect(maskLogLine('ghp_abcdefghij0123456789abcdefghij')).toContain('[REDACTED]');
  });

  it('이메일을 가린다', () => {
    expect(maskLogLine('user=hong.dev@example.com logged in')).not.toContain('hong.dev@example.com');
  });

  it('사용자 프로필 경로를 %PROFILE%로 치환한다', () => {
    expect(maskLogLine('경로 C:\\Users\\test-profile\\AppData\\Roaming\\StudyHub\\studyhub.db 오류')).toContain('%PROFILE%');
    expect(maskLogLine('경로 C:/Users/test-profile/AppData/studyhub.db 오류')).toContain('%PROFILE%');
    expect(maskLogLine('경로 C:\\Users\\test-profile\\AppData\\Roaming\\StudyHub 오류')).not.toContain('test-profile');
  });

  it('일반 한국어 문장은 그대로 둔다', () => {
    expect(maskLogLine('선형대수 시험 범위를 불러왔습니다')).toBe('선형대수 시험 범위를 불러왔습니다');
  });

  it('2000자를 넘으면 절단한다', () => {
    const long = 'a'.repeat(3000);
    expect(maskLogLine(long).length).toBeLessThanOrEqual(2015);
    expect(maskLogLine(long)).toContain('[TRUNCATED]');
  });
});

describe('maskForLog', () => {
  it('객체도 JSON 문자열화 후 마스킹한다', () => {
    const out = maskForLog({ apiKey: 'secretvalue12345678', note: 'ok' });
    expect(out).not.toContain('secretvalue12345678');
  });
});

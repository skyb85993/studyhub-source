import { describe, it, expect } from 'vitest';
import { isAllowedSenderUrl, isSafeExternalUrl } from './security';

describe('isAllowedSenderUrl (개발 서버)', () => {
  const dev = 'http://localhost:5173';

  it('개발 서버 오리진을 허용한다', () => {
    expect(isAllowedSenderUrl('http://localhost:5173/', dev)).toBe(true);
    expect(isAllowedSenderUrl('http://localhost:5173/src/App.tsx?t=123', dev)).toBe(true);
  });

  it('다른 포트/호스트는 거부한다', () => {
    expect(isAllowedSenderUrl('http://localhost:3000/', dev)).toBe(false);
    expect(isAllowedSenderUrl('http://127.0.0.1:5173/', dev)).toBe(false);
    expect(isAllowedSenderUrl('https://evil.example.com/', dev)).toBe(false);
  });

  it('잘못된 URL은 거부한다', () => {
    expect(isAllowedSenderUrl('not a url', dev)).toBe(false);
    expect(isAllowedSenderUrl('', dev)).toBe(false);
    expect(isAllowedSenderUrl('javascript:alert(1)', dev)).toBe(false);
  });
});

describe('isAllowedSenderUrl (프로덕션 file://)', () => {
  it('out/renderer/index.html만 허용한다', () => {
    expect(isAllowedSenderUrl('file:///C:/studyhub/out/renderer/index.html')).toBe(true);
    expect(isAllowedSenderUrl('file:///C:/STUDYHUB/OUT/RENDERER/INDEX.HTML')).toBe(true);
  });

  it('다른 file:// 경로는 거부한다', () => {
    expect(isAllowedSenderUrl('file:///C:/Windows/System32/config/system.hta')).toBe(false);
    expect(isAllowedSenderUrl('file:///C:/studyhub/out/main/index.js')).toBe(false);
    expect(isAllowedSenderUrl('file:///etc/passwd')).toBe(false);
  });

  it('원격 URL은 거부한다', () => {
    expect(isAllowedSenderUrl('https://studyhub.example.com/')).toBe(false);
    expect(isAllowedSenderUrl('http://localhost/')).toBe(false);
  });
});

describe('isSafeExternalUrl', () => {
  it('https만 허용한다', () => {
    expect(isSafeExternalUrl('https://example.com/')).toBe(true);
    expect(isSafeExternalUrl('http://example.com/')).toBe(false);
    expect(isSafeExternalUrl('file:///C:/Windows')).toBe(false);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('C:\\Windows\\System32')).toBe(false);
  });
});

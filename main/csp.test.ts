import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildCsp } from './csp';

describe('buildCsp (프로덕션)', () => {
  const csp = buildCsp(false);

  it('기본 출처를 self로 제한한다', () => {
    expect(csp).toContain("default-src 'self'");
  });

  it('인라인 스크립트를 허용하지 않는다', () => {
    expect(csp).toMatch(/script-src 'self'(;|$)/);
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
  });

  it('style 속성만 허용한다 (React/sonner)', () => {
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
  });

  it('개발 전용 완화를 포함하지 않는다', () => {
    expect(csp).not.toContain('ws:');
  });

  it('고위험 지시문을 차단한다', () => {
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('index.html의 meta CSP와 프로덕션 CSP가 일치한다', () => {
    const html = readFileSync(resolve(process.cwd(), 'renderer/index.html'), 'utf8');
    const match = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
    expect(match, 'index.html에 meta CSP가 없습니다').toBeTruthy();
    expect(match?.[1]).toBe(csp);
  });
});

describe('buildCsp (개발)', () => {
  const csp = buildCsp(true);

  it('HMR WebSocket을 허용한다', () => {
    expect(csp).toContain('ws:');
  });

  it('Vite preamble 인라인 스타일만 허용한다', () => {
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
  });
});

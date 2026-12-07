import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadCloudConfig } from './config';

const ENV_KEYS = ['STUDYHUB_SUPABASE_URL', 'STUDYHUB_SUPABASE_PUBLISHABLE_KEY', 'STUDYHUB_GOOGLE_CLIENT_ID'];
const dirs: string[] = [];
beforeEach(() => {
  // 호스트 개발 환경변수가 테스트 결과를 바꾸지 않도록 매 테스트 전에 제거한다.
  for (const k of ENV_KEYS) delete process.env[k];
});
afterEach(() => {
  for (const d of dirs.splice(0)) { try { rmSync(d, { recursive: true, force: true }); } catch { /* noop */ } }
  for (const k of ENV_KEYS) delete process.env[k];
});
function dir() { const d = mkdtempSync(join(tmpdir(), 'acct-cfg-')); dirs.push(d); return d; }

describe('ACCOUNT-01 cloud config discovery', () => {
  it('설정이 없으면 ready=false이고 비밀값을 만들지 않는다', () => {
    const { config, status } = loadCloudConfig(dir());
    expect(status.ready).toBe(false);
    expect(status.source).toBe('missing');
    expect(config.supabaseUrl).toBe('');
    expect(config.publishableKey).toBe('');
    expect(config.googleClientId).toBe('');
  });

  it('userData/cloud-config.json의 공개 값을 읽어 ready=true를 반환한다', () => {
    const d = dir();
    writeFileSync(join(d, 'cloud-config.json'), JSON.stringify({
      supabaseUrl: 'https://abcdefgh.supabase.co',
      publishableKey: 'sb_publishable_0123456789abcdef',
      googleClientId: '0123456789-abc.apps.googleusercontent.com',
      storageBucket: 'studyhub-files',
    }));
    const { status } = loadCloudConfig(d);
    expect(status).toMatchObject({ ready: true, supabaseUrl: true, publishableKey: true, googleClientId: true, source: 'userData' });
  });

  it('서비스 역할 키가 파일에 있으면 즉시 거부한다', () => {
    const d = dir();
    writeFileSync(join(d, 'cloud-config.json'), JSON.stringify({ service_role: 'secret-value', supabaseUrl: 'https://abcdefgh.supabase.co' }));
    expect(() => loadCloudConfig(d)).toThrow(/금지된 키/);
  });

  it('패키지에 포함된 공개 설정만으로 로그인 준비 상태가 된다', () => {
    const resources = dir();
    writeFileSync(join(resources, 'cloud-config.json'), JSON.stringify({
      supabaseUrl: 'https://abcdefgh.supabase.co',
      publishableKey: 'sb_publishable_0123456789abcdef',
      googleClientId: '0123456789-abc.apps.googleusercontent.com',
    }));
    const { status } = loadCloudConfig(dir(), resources);
    expect(status.ready).toBe(true);
    expect(status.source).toBe('bundled');
  });

  it('환경변수 설정을 사용할 수 있다', () => {
    process.env.STUDYHUB_SUPABASE_URL = 'https://abcdefgh.supabase.co';
    process.env.STUDYHUB_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_0123456789abcdef';
    process.env.STUDYHUB_GOOGLE_CLIENT_ID = '0123456789-abc.apps.googleusercontent.com';
    const { status } = loadCloudConfig(dir());
    expect(status.ready).toBe(true);
    expect(status.source).toBe('env');
  });
});

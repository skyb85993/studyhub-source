/**
 * 클라우드 설정 발견 (ACCOUNT-01). 비밀값은 절대 읽지 않는다.
 * 우선순위: 환경변수 → userData/cloud-config.json (공개 값만).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CloudConfigStatus } from '../../shared/account';

export type CloudConfig = {
  supabaseUrl: string;
  publishableKey: string;
  googleClientId: string;
  storageBucket: string | null;
};

const FORBIDDEN_KEYS = ['service_role', 'serviceRoleKey', 'databasePassword', 'dbPassword', 'clientSecret'];

function pick(record: Record<string, unknown>, names: string[]): string {
  for (const name of names) {
    const value = record[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

export function loadCloudConfig(userDataDir: string, resourcesDir?: string): { config: CloudConfig; status: CloudConfigStatus } {
  const userFile = join(userDataDir, 'cloud-config.json');
  const bundledFile = resourcesDir ? join(resourcesDir, 'cloud-config.json') : '';
  const readJson = (path: string): Record<string, unknown> => {
    if (!path || !existsSync(path)) return {};
    try { return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>; }
    catch { return {}; }
  };
  // 일반 사용자는 환경변수/BYO 입력 없이 패키지에 포함된 공개 설정을 사용한다.
  const fromBundled = readJson(bundledFile);
  const fromFile = readJson(userFile);
  const read = (envNames: string[], fileNames: string[]) =>
    pick(process.env as Record<string, unknown>, envNames)
    || pick(fromFile, fileNames) || pick(fromBundled, fileNames);

  const config: CloudConfig = {
    supabaseUrl: read(['STUDYHUB_SUPABASE_URL', 'SUPABASE_URL'], ['supabaseUrl', 'projectUrl']),
    publishableKey: read(['STUDYHUB_SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_PUBLISHABLE_KEY'], ['publishableKey', 'anonKey']),
    googleClientId: read(['STUDYHUB_GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_ID'], ['googleClientId']),
    storageBucket: read(['STUDYHUB_SUPABASE_STORAGE_BUCKET'], ['storageBucket']) || null,
  };

  // 설정 파일에 금지된 키가 있으면 즉시 거부한다(평문 비밀 저장 방지).
  for (const key of FORBIDDEN_KEYS) {
    if (Object.prototype.hasOwnProperty.call(fromFile, key)) {
      throw new Error(`cloud-config.json에 금지된 키(${key})가 있습니다. 비밀값은 safeStorage만 사용하세요.`);
    }
  }

  const status: CloudConfigStatus = {
    supabaseUrl: /^https:\/\/[^\s]+\.supabase\.co\/?$/.test(config.supabaseUrl),
    publishableKey: config.publishableKey.length >= 20 && !config.publishableKey.includes('service_role'),
    googleClientId: config.googleClientId.length >= 10,
    storageBucket: Boolean(config.storageBucket),
    source: Object.keys(fromFile).length ? 'userData'
      : (Object.keys(fromBundled).length ? 'bundled'
        : (config.supabaseUrl || config.publishableKey || config.googleClientId ? 'env' : 'missing')),
    ready: false,
  };
  status.ready = status.supabaseUrl && status.publishableKey && status.googleClientId;
  return { config, status };
}

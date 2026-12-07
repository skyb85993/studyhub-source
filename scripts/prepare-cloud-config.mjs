#!/usr/bin/env node
/**
 * 배포용 공개 클라우드 설정 생성 — 빌드 시점에만 실행, 환경변수에서 공개 값만 읽는다.
 * 서비스 역할 키/DB 비밀번호/OAuth secret은 절대 읽거나 쓰지 않는다.
 * 출력에는 값을 포함하지 않는다.
 */
import { Buffer } from 'node:buffer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import { join } from 'node:path';

const FORBIDDEN = ['service_role', 'serviceRoleKey', 'databasePassword', 'clientSecret'];
for (const key of FORBIDDEN) {
  if (process.env[key]) throw new Error(`금지된 환경변수가 설정되었습니다: ${key}`);
}

const publicConfig = {
  supabaseUrl: process.env.STUDYHUB_SUPABASE_URL || '',
  publishableKey: process.env.STUDYHUB_SUPABASE_PUBLISHABLE_KEY || '',
  googleClientId: process.env.STUDYHUB_GOOGLE_CLIENT_ID || '',
};
function isPublishableKey(key) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
  const parts = key.split('.');
  if (parts.length !== 3 || !parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part))) return false;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'anon';
  } catch {
    return false;
  }
}

const values = Object.values(publicConfig);
const ready = values.every(Boolean);
if (values.some(Boolean)) {
  const url = URL.parse(publicConfig.supabaseUrl);
  if (!ready || url?.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      !isPublishableKey(publicConfig.publishableKey) ||
      !/^[A-Za-z0-9-]+\.apps\.googleusercontent\.com$/.test(publicConfig.googleClientId)) {
    throw new Error('클라우드 공개 설정에는 HTTPS Supabase 주소, Publishable 또는 anon 키, Google 데스크톱 클라이언트 ID가 모두 필요합니다.');
  }
}

const outDir = 'out';
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'cloud-config.json'), JSON.stringify(ready ? publicConfig : {}, null, 2), 'utf8');
console.log('CLOUD_CONFIG_BUNDLED', ready);

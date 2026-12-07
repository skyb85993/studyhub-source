/** AI endpoint 검증/분류 (GOAL-7-1). 로컬 전용 모드와 원격 동의 정책의 기초. */
import type { EndpointScope } from '../../shared/ai';
import { SyncError } from '../sync/errors';

export function classifyEndpoint(raw: string): EndpointScope {
  let url: URL;
  try { url = new URL(raw); } catch { throw new SyncError('INVALID_CALLBACK', 'AI endpoint URL이 올바르지 않습니다.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SyncError('INVALID_CALLBACK', 'HTTP(S)만 지원합니다.');
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]') return 'localhost';
  if (host.endsWith('.localhost') || host.endsWith('.local')) return 'lan';
  const parts = host.split('.').map((p) => Number(p));
  if (parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = parts;
    if (a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31 || a === 169 && b === 254) return 'lan';
  }
  return 'remote';
}

export function validateBaseUrl(raw: string): URL {
  const scope = classifyEndpoint(raw);
  const url = new URL(raw);
  if (scope === 'remote' && url.protocol !== 'https:') {
    throw new SyncError('INVALID_CALLBACK', '원격 AI endpoint는 HTTPS만 허용합니다.');
  }
  if (url.username || url.password) {
    throw new SyncError('INVALID_CALLBACK', 'URL에 자격증명을 포함할 수 없습니다. 설정의 키 입력칸을 사용하세요.');
  }
  url.hash = '';
  return url;
}

export function assertRemoteAllowed(
  scope: EndpointScope,
  localOnly: boolean,
  consent: boolean,
  allowLan = false,
): void {
  if (scope === 'remote' && localOnly) {
    throw new SyncError('AUTH_FAILED', '로컬 전용 모드가 켜져 있어 원격 AI 요청이 차단되었습니다.');
  }
  if (scope === 'lan' && !allowLan) {
    throw new SyncError('AUTH_FAILED', 'LAN의 AI endpoint가 명시적으로 승인되지 않았습니다. 설정에서 LAN endpoint를 허용해 주세요.');
  }
  if ((scope === 'remote' || scope === 'lan') && !consent) {
    throw new SyncError('AUTH_FAILED', '민감한 컨텍스트를 로컬 밖 AI로 전송하려면 명시적으로 동의해야 합니다.');
  }
}

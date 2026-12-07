/**
 * 로그/오류 메시지 마스킹 (SPEC-SEC-009, SPEC-SEC-004).
 * 토큰·비밀번호·Authorization 헤더·인증정보·이메일·사용자 프로필 경로를 제거/대체한다.
 * 저장 전(maskLogLine)과 내보내기 전(maskForExport)에 모두 적용한다 (이중 방어).
 */

const USER_PROFILE_RE = /[A-Za-z]:[\\/](?:Users|Documents and Settings)[\\/][^\\/\s"']+/gi;
const HOME_RE = /(?:\/Users\/|\/home\/)[^/\s"']+/g;

/** Bearer/Basic 뒤의 토큰, API 키 형태, 암호 필드를 값과 함께 가린다 */
const PATTERNS: Array<{ re: RegExp; replace: string }> = [
  { re: /(authorization["']?\s*[:=]\s*["']?\s*)(bearer|basic|token)\s+[^\s"',]+/gi, replace: '$1$2 [REDACTED]' },
  { re: /((?:api[-_]?key|access[-_]?token|refresh[-_]?token|client[-_]?secret|password|passwd|pwd|secret|auth[-_]?token)["']?\s*[:=]\s*["']?)[^\s"',&]+/gi, replace: '$1[REDACTED]' },
  { re: /\bsk-[A-Za-z0-9_-]{8,}/g, replace: '[REDACTED]' },
  { re: /\bghp_[A-Za-z0-9]{20,}/g, replace: '[REDACTED]' },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}/g, replace: '[REDACTED]' },
  { re: /\beyJ[A-Za-z0-9_-]{4,}(\.[A-Za-z0-9_-]{4,}){2,}/g, replace: '[REDACTED]' }, // JWT
  { re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, replace: '[REDACTED_EMAIL]' },
];

/** 단일 라인 마스킹. 사용자 프로필 경로는 %PROFILE%로 치환한다 */
export function maskLogLine(line: string): string {
  let out = line;
  out = out.replace(USER_PROFILE_RE, '%PROFILE%');
  out = out.replace(HOME_RE, '%PROFILE%');
  for (const { re, replace } of PATTERNS) {
    out = out.replace(re, replace);
  }
  if (out.length > 2000) {
    out = `${out.slice(0, 2000)}…[TRUNCATED]`;
  }
  return out;
}

/** 임의 객체를 안전한 문자열로 (중첩 포함) — 구조 자체는 단순하게 문자열화 후 마스킹 */
export function maskForLog(value: unknown): string {
  try {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return maskLogLine(text ?? 'undefined');
  } catch {
    return maskLogLine(String(value));
  }
}

export const REDACTED = '[REDACTED]';

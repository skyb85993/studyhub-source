/**
 * 콘텐츠 보안 정책(CSP) 생성기.
 * - 프로덕션: file:// 로더만 허용, 인라인 스크립트/스타일 금지
 * - 개발(HMR): Vite preamble/HMR을 위한 최소 완화만 허용
 */
export function buildCsp(isDev: boolean): string {
  if (isDev) {
    return [
      "default-src 'self'",
      // Vite dev는 react preamble 인라인 스크립트를 주입한다 (개발 전용 완화)
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self' data:",
      // HMR WebSocket + 개발 서버
      "connect-src 'self' ws: http://localhost:* http://127.0.0.1:*",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; ');
  }

  // 프로덕션: file:// 로더. style-src만 'unsafe-inline' 허용한다.
  // (React/sonner는 style 속성을 사용하므로 필요. script-src는 'self'만 허용.)
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

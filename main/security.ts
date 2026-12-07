/**
 * IPC/내비게이션 관련 발신자 검증.
 * 렌더러에서 온 모든 IPC·내비게이션 요청은 이 함수를 통과해야 한다.
 */

export function isAllowedSenderUrl(senderUrl: string, devServerUrl?: string): boolean {
  if (!senderUrl) return false;

  // 개발 서버(HMR)에서 온 요청만 허용. 그 외 원격 오리진은 전부 거부.
  if (devServerUrl) {
    try {
      const sender = new URL(senderUrl);
      const dev = new URL(devServerUrl);
      return sender.origin === dev.origin;
    } catch {
      return false;
    }
  }

  // 프로덕션: 빌드 산출물(out/renderer/index.html)을 file://로 로드한 경우만 허용.
  // 다른 file:// 경로/원격 URL은 전부 거부.
  if (senderUrl.startsWith('file:///')) {
    try {
      const decoded = decodeURIComponent(senderUrl).replace(/\\/g, '/').toLowerCase();
      return /\/out\/renderer\/index\.html(#.*)?$/.test(decoded);
    } catch {
      return false;
    }
  }

  return false;
}

/** 외부로 열 수 있는 URL인지: https만 허용 (SPEC-SEC-007) */
export function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

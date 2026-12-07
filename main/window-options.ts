import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * BrowserWindow의 webPreferences 보안 기본값.
 * SPEC-SEC-001 ~ SPEC-SEC-003 요구사항이며 단위 테스트로 강제된다.
 */
export function buildWebPreferences(preload: string) {
  return {
    preload,
    // 컨텍스트 격리: 렌더러에서 preload 내부 스코프 접근 불가
    contextIsolation: true,
    // 렌더러 내 Node 비활성화
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    // 렌더러 샌드박스 (최소 권한)
    sandbox: true,
    // 웹 보안(동일 출처 정책 등) 유지
    webSecurity: true,
    // 혼합 콘텐츠 로드 금지
    allowRunningInsecureContent: false,
    // Electron webview 비활성화
    webviewTag: false,
  } as const;
}

/** 현재 ESM 모듈 파일의 디렉터리 */
export function dirnameOf(moduleUrl: string): string {
  return dirname(fileURLToPath(moduleUrl));
}

/** preload 절대 경로 (빌드 산출물 기준) */
export function buildPreloadPath(currentDir: string): string {
  return resolve(currentDir, '../preload/index.js');
}

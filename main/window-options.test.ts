import { describe, it, expect } from 'vitest';
import { buildWebPreferences, buildPreloadPath } from './window-options';

describe('buildWebPreferences (SPEC-SEC-001~003)', () => {
  const prefs = buildWebPreferences('C:\\studyhub\\preload\\index.js');

  it('컨텍스트 격리/샌드박스/웹보안을 강제한다', () => {
    expect(prefs.contextIsolation).toBe(true);
    expect(prefs.sandbox).toBe(true);
    expect(prefs.webSecurity).toBe(true);
  });

  it('렌더러 Node 통합을 전부 비활성화한다', () => {
    expect(prefs.nodeIntegration).toBe(false);
    expect(prefs.nodeIntegrationInWorker).toBe(false);
    expect(prefs.nodeIntegrationInSubFrames).toBe(false);
  });

  it('혼합 콘텐츠와 webview를 허용하지 않는다', () => {
    expect(prefs.allowRunningInsecureContent).toBe(false);
    expect(prefs.webviewTag).toBe(false);
  });

  it('preload 절대 경로를 그대로 사용한다', () => {
    expect(prefs.preload).toBe('C:\\studyhub\\preload\\index.js');
  });
});

describe('buildPreloadPath', () => {
  it('out/main 기준 ../preload/index.js를 가리킨다', () => {
    expect(buildPreloadPath('C:\\studyhub\\out\\main')).toBe(
      'C:\\studyhub\\out\\preload\\index.js',
    );
  });
});

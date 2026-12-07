/**
 * 개발 모드 브리지 검증: dev 서버(5173) + ELECTRON_RENDERER_URL로 실제 Electron 창을 띄워
 * React 렌더링과 IPC 브리지가 dev CSP/발신자 검증 경로를 통과하는지 확인한다.
 */
import { _electron as electron } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const devUrl = 'http://localhost:5173/';

// dev 서버가 응답할 때까지 대기
async function waitForDevServer(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(devUrl, { method: 'GET' });
      if (res.ok) return true;
    } catch {
      // 아직 준비 안 됨
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

if (!(await waitForDevServer(60000))) {
  console.error('dev 서버가 60초 안에 준비되지 않았습니다.');
  process.exit(1);
}

const app = await electron.launch({
  args: ['.'],
  cwd: root,
  env: { ...process.env, ELECTRON_RENDERER_URL: devUrl },
});

const failures = [];
const report = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

try {
  const window = await app.firstWindow();
  await window.waitForLoadState('domcontentloaded');
  await window.waitForSelector('#root h1', { timeout: 15000 });
  const text = await window.textContent('#root');
  report(Boolean(text && text.includes('StudyHub')), 'dev 모드 렌더링(StudyHub 표시)');
  const info = await window.evaluate(() => window.studyhub?.appGetInfo() ?? null);
  report(Boolean(info?.electron), `dev 모드 IPC → ${JSON.stringify(info)}`);
} catch (error) {
  console.error('예외:', error);
  failures.push('exception');
} finally {
  await app.close();
}

if (failures.length) process.exit(1);
console.log('dev 모드 브리지 테스트 통과');

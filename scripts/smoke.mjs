/**
 * Electron 실행 스모크 테스트.
 * 프로덕션 빌드(out/)를 실제 Electron으로 띄워 창/프리로드 브리지/격리/셸/테마/지속성을 검증한다.
 * userData는 STUDYHUB_USER_DATA_DIR로 격리한다.
 */
import { _electron as electron } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { Buffer } from 'node:buffer';
import { mkdtemp, rm, readFile, writeFile, mkdir, readdir } from 'node:fs/promises';

import { tmpdir } from 'node:os';
import { clearTimeout } from 'node:timers';
import { createHash } from 'node:crypto';
import { buildDocx, buildKoreanPdf, buildMixedPdf, buildPptx, buildScannedPdf, buildTextPng } from './document-fixture.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const screenshotBase = process.argv[2] ?? join(root, 'out', 'smoke-screenshot.png');

const failures = [];
const report = (ok, label) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) failures.push(label);
};

async function launchWith(userDataDir, extraArgs = [], extraEnv = {}) {
  return electron.launch({
    args: ['.', ...extraArgs],
    cwd: root,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      STUDYHUB_USER_DATA_DIR: userDataDir,
      ...extraEnv,
    },
  });
}

async function removeWithRetry(dir) {
  // Chromium이 종료 직후 파일을 잠시 잠근 채 남길 수 있다. 실패해도 테스트 결과에는 영향이 없으므로 단일 시도로 둔다.
  try {
    await rm(dir, { recursive: true, force: true });
  } catch {
    console.log(`참고: 임시 userData를 정리하지 못했습니다 (OS 임시 폴더에 남음): ${dir}`);
  }
}

async function passOnboarding(window) {
  await window.waitForSelector('text=환영합니다', { timeout: 15000 });
  await window.getByRole('button', { name: '시작하기' }).click();
  await window.waitForSelector('[aria-label="메인 내비게이션"]', { timeout: 15000 });
}

/** 온보딩이 이미 완료된 프로필에서 셸이 보일 때까지 기다린다 */
async function waitForShell(window) {
  await window.waitForSelector('[aria-label="메인 내비게이션"]', { timeout: 15000 });
}

async function main() {
  const p = (name) => screenshotBase.replace(/\.png$/i, name);

  // ===== 시나리오 1: 온보딩 → 셸 → 창 제어 → 탐색/탭/팔레트/분할 =====
  const userDataDir = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    let app = await launchWith(userDataDir);
    let window = await app.firstWindow();
    await window.waitForLoadState('domcontentloaded');

    // 온보딩이 먼저 표시된다
    await window.waitForSelector('text=환영합니다', { timeout: 15000 });
    report(true, '첫 실행 온보딩 표시');
    await window.screenshot({ path: p('-onboarding.png') });
    console.log(`스크린샷 저장: ${p('-onboarding.png')}`);

    // 격리/브리지/타이틀 기본 검증
    report((await window.title()) === 'StudyHub', 'window title = StudyHub');
    const requireType = await window.evaluate(() => typeof window.require);
    report(requireType === 'undefined', 'window.require is undefined');
    const processType = await window.evaluate(() => typeof window.process);
    report(processType === 'undefined', 'window.process is undefined');
    const bufferType = await window.evaluate(() => typeof window.Buffer);
    report(bufferType === 'undefined', 'window.Buffer is undefined');
    const info = await window.evaluate(() => window.studyhub?.appGetInfo() ?? null);
    report(
      Boolean(info?.electron) && info.appVersion === '0.1.0' && info.arch === 'arm64',
      `appGetInfo via IPC → ${JSON.stringify(info)}`,
    );

    // 시작하기 → 셸
    await window.getByRole('button', { name: '시작하기' }).click();
    await window.waitForSelector('[aria-label="메인 내비게이션"]', { timeout: 15000 });
    report(true, '온보딩 완료 후 셸 표시');
    await window.screenshot({ path: p('-shell.png') });
    console.log(`스크린샷 저장: ${p('-shell.png')}`);

    // 커스텀 타이틀바: 최소화 → (메인 프로세스에서) 복원 → 최대화 → 복원
    await window.getByRole('button', { name: '최소화' }).click();
    const minimized = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.isMinimized(),
    );
    report(minimized === true, '최소화 동작');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.restore());
    await window.getByRole('button', { name: '최대화' }).click();
    const maximized = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.isMaximized(),
    );
    report(maximized === true, '최대화 동작');
    await window.getByRole('button', { name: '복원' }).click();
    const restored = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.isMaximized(),
    );
    report(restored === false, '복원 동작');

    // 사이드바 접기/펼치기 (width 전환 애니메이션 대기)
    const widthBefore = await window.evaluate(() =>
      document.querySelector('[aria-label="메인 내비게이션"]')?.getBoundingClientRect().width,
    );
    await window.getByRole('button', { name: '사이드바 접기' }).click();
    await window.waitForTimeout(300);
    const widthAfter = await window.evaluate(() =>
      document.querySelector('[aria-label="메인 내비게이션"]')?.getBoundingClientRect().width,
    );
    report(
      Math.round(widthAfter ?? 0) < Math.round(widthBefore ?? 0),
      `사이드바 접기 (${Math.round(widthBefore ?? 0)}px → ${Math.round(widthAfter ?? 0)}px)`,
    );
    await window.getByRole('button', { name: '사이드바 펼치기' }).click();

    // 탭: 과제 화면 열기 → 탭 표시 → 더블클릭으로 이름 바꾸기 → Ctrl+W로 닫기
    await window.getByRole('navigation', { name: '메인 내비게이션' }).getByRole('button', { name: '과제/할 일', exact: true }).click();
    await window.waitForSelector('[role="tab"][aria-selected="true"]:has-text("과제/할 일")', {
      timeout: 10000,
    });
    report(true, '과제/할 일 탭 열림');
    await window.locator('[role="tab"][aria-selected="true"]').press('F2');
    const renameInput = window.locator('input[aria-label="탭 이름 바꾸기"]');
    await renameInput.waitFor({ state: 'visible', timeout: 5000 });
    await renameInput.fill('스모크 탭');
    await renameInput.press('Enter');
    await window.waitForTimeout(150);
    const renamed = await window.evaluate(() =>
      [...document.querySelectorAll('[role="tab"]')]
        .some((el) => el.textContent?.includes('스모크 탭')),
    );
    report(renamed, 'F2 인라인 탭 이름 바꾸기');
    await window.keyboard.press('Control+w');
    // popLayout 모드에서 퇴장 중인 탭이 Exit 애니메이션 동안 DOM에 남아 있을 수 있다.
    await window.waitForFunction(() => document.querySelectorAll('[role="tab"]').length === 1, null, {
      timeout: 5000,
    });
    const tabCount = await window.evaluate(() => document.querySelectorAll('[role="tab"]').length);
    report(tabCount === 1, `Ctrl+W로 활성 탭 닫힘 (남은 탭 ${tabCount}개)`);

    // Ctrl+K 팔레트로 노트 화면 이동
    await window.keyboard.press('Control+k');
    await window.waitForSelector('input[placeholder*="이동할 화면"]', { timeout: 10000 });
    report(true, 'Ctrl+K 팔레트 열림');
    await window.screenshot({ path: p('-palette.png') });
    console.log(`스크린샷 저장: ${p('-palette.png')}`);
    await window.keyboard.type('노트');
    await window.waitForTimeout(250);
    await window.getByRole('option', { name: '노트', exact: true }).click();
    await window.waitForSelector('h1:has-text("노트")', { timeout: 10000 });
    const notesH1 = await window.evaluate(() => {
      const texts = [...document.querySelectorAll('h1')].map((h) => h?.textContent ?? '');
      return texts.find((t) => t.trim() === '노트') ?? texts[0] ?? '';
    });
    report(notesH1.trim() === '노트', `팔레트로 노트 화면 이동 (h1="${notesH1}")`);

    // 팔레트로 분할 보기 켜기
    await window.keyboard.press('Control+k');
    await window.waitForSelector('input[placeholder*="이동할 화면"]', { timeout: 10000 });
    await window.keyboard.type('분할');
    await window.waitForTimeout(350);
    await window.screenshot({ path: p('-palette-split.png') });
    console.log(`스크린샷 저장: ${p('-palette-split.png')}`);
    await window.keyboard.press('Enter');
    await window.waitForTimeout(250);
    const pane2Visible = await window.evaluate(
      () => Boolean(document.querySelector('[aria-label="작업 영역 2"]')),
    );
    report(pane2Visible, '팔레트로 분할 보기 켜기');

    // 구분선 키보드 이동 (aria-valuenow 변화)
    const divider = window.getByRole('separator', { name: '패널 구분선' });
    await divider.focus();
    const before = await divider.getAttribute('aria-valuenow');
    await divider.press('ArrowLeft');
    const after = await divider.getAttribute('aria-valuenow');
    report(Number(after) < Number(before), `구분선 키보드 크기 조절 (${before} → ${after})`);

    // IME 조합 중 Ctrl+K는 팔레트를 열지 않아야 함
    await window.evaluate(() =>
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, isComposing: true })),
    );
    await window.waitForTimeout(150);
    const paletteAbsent = await window.evaluate(() => !document.querySelector('[role="dialog"]'));
    report(paletteAbsent, 'IME 조합 중 Ctrl+K 무시');

    // 설정 화면에서 테마 라이트로 전환 + 스크린샷
    await window.getByRole('navigation', { name: '메인 내비게이션' }).getByRole('button', { name: '설정', exact: true }).click();
    await window.waitForSelector('h1:has-text("설정")', { timeout: 10000 });
    await window.getByRole('radio', { name: /테마 선택: 라이트/ }).click();
    await window.waitForTimeout(250);
    const lightTheme = await window.evaluate(() => document.documentElement.dataset.theme);
    report(lightTheme === 'light', '설정에서 라이트 테마 적용');
    await window.screenshot({ path: p('-settings-light.png') });
    console.log(`스크린샷 저장: ${p('-settings-light.png')}`);

    // 닫기(X) → 창 종료
    await app.close();
    const stillRunning = await app.evaluate(() => true).catch(() => false);
    report(stillRunning === false, '닫기 시 앱 종료');
  } finally {
    await removeWithRetry(userDataDir);
  }

  // ===== 시나리오 2: 시스템 테마 추종/지속성/DPI =====
  const userDataDir2 = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    let app = await launchWith(userDataDir2);
    let window = await app.firstWindow();
    await passOnboarding(window);

    // 시스템 모드: OS(에뮬레이션) light/dark 실시간 반영
    await window.getByRole('navigation', { name: '메인 내비게이션' }).getByRole('button', { name: '설정', exact: true }).click();
    await window.waitForSelector('h1:has-text("설정")', { timeout: 10000 });
    await window.emulateMedia({ colorScheme: 'light' });
    await window.waitForTimeout(300);
    let sysTheme = await window.evaluate(() => document.documentElement.dataset.theme);
    report(sysTheme === 'light', `시스템 모드 + OS light 반영 (data-theme=${sysTheme})`);
    await window.emulateMedia({ colorScheme: 'dark' });
    await window.waitForTimeout(300);
    sysTheme = await window.evaluate(() => document.documentElement.dataset.theme);
    report(sysTheme === 'dark', `시스템 모드 + OS dark 반영 (data-theme=${sysTheme})`);
    await app.close();

    // 재실행 → 시스템 선호 지속 (권위 저장소: SQLite)
    app = await launchWith(userDataDir2);
    window = await app.firstWindow();
    await waitForShell(window);
    const persisted = await window.evaluate(() =>
      window.studyhub?.settings.getAll().then((s) => s.theme).catch(() => null),
    );
    report(persisted === 'system', `테마 선호 지속성 (DB theme=${persisted})`);

    // DPI 1.75배 강제 스케일 팩터
    await app.close();
    app = await launchWith(userDataDir2, ['--force-device-scale-factor=1.75']);
    window = await app.firstWindow();
    await waitForShell(window);
    const dpi = await window.evaluate(() => window.devicePixelRatio);
    report(dpi === 1.75, `devicePixelRatio=1.75 강제 적용 (got ${dpi})`);
    await window.screenshot({ path: p('-dpi175.png') });
    console.log(`스크린샷 저장: ${p('-dpi175.png')}`);
    await app.close();

    // 최소 크기 960×600
    app = await launchWith(userDataDir2);
    window = await app.firstWindow();
    await waitForShell(window);
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win) win.setSize(960, 600);
    });
    await window.waitForTimeout(250);
    const h1Visible = await window.locator('h1').first().isVisible();
    const noHOverflow = await window.evaluate(() => {
      const el = document.documentElement;
      return el.scrollWidth <= el.clientWidth;
    });
    report(h1Visible && noHOverflow, '최소 크기 960×600에서 레이아웃 정상');
    await window.screenshot({ path: p('-960x600.png') });
    console.log(`스크린샷 저장: ${p('-960x600.png')}`);
    await app.close();

    // 쇼케이스 라우트 (개발 전용)
    app = await launchWith(userDataDir2);
    window = await app.firstWindow();
    await waitForShell(window);
    await window.evaluate(() => {
      window.location.hash = '#/showcase';
    });
    await window.waitForSelector('text=컴포넌트 쇼케이스', { timeout: 15000 });
    report(true, '쇼케이스 라우트 렌더링');
    await app.close();
  } finally {
    await removeWithRetry(userDataDir2);
  }

  // ===== 시나리오 3: 재시작 후 탭·테마 복원 =====
  const userDataDir3 = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    let app = await launchWith(userDataDir3);
    let window = await app.firstWindow();
    await passOnboarding(window);

    // 과제 탭 열기
    await window.getByRole('navigation', { name: '메인 내비게이션' }).getByRole('button', { name: '과제/할 일', exact: true }).click();
    await window.waitForSelector('[role="tab"][aria-selected="true"]:has-text("과제/할 일")', { timeout: 10000 });

    // 설정 → 다크 테마 적용
    await window.getByRole('navigation', { name: '메인 내비게이션' }).getByRole('button', { name: '설정', exact: true }).click();
    await window.waitForSelector('h1:has-text("설정")', { timeout: 10000 });
    await window.getByRole('radio', { name: /테마 선택: 다크/ }).click();
    await window.waitForTimeout(300);

    await app.close();

    // 재실행 → 열린 탭(과제/할 일)이 복원되는지
    app = await launchWith(userDataDir3);
    window = await app.firstWindow();
    await waitForShell(window);
    const restoredTab = await window.evaluate(() =>
      [...document.querySelectorAll('[role="tab"]')].some((el) => el.textContent?.includes('과제/할 일')),
    );
    report(restoredTab, '재시작 후 열린 탭 복원');
    report(await window.evaluate(() => document.documentElement.dataset.theme === 'dark'), '다크 테마 재시작 후 유지');
    report(await window.evaluate(() => !('backup' in window.studyhub) && !('log' in window.studyhub) && !('backup' in window.studyhub.account)), '백업·로그 브리지 제거');
    const snapshots = await readdir(join(userDataDir3, 'backups'));
    report(snapshots.every((name) => !name.includes('-auto-')), '주기적 자동 백업 중단');

    // 창 크기 변경 → 종료 → 재실행으로 크기가 복원되는지
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      if (win) win.setBounds({ x: 80, y: 80, width: 1100, height: 700 });
    });
    await window.waitForTimeout(700); // 저장 디바운스(250ms) + IPC 왕복 대기
    await app.close();
    app = await launchWith(userDataDir3);
    window = await app.firstWindow();
    await waitForShell(window);
    const restoredBounds = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.getBounds(),
    );
    // 창 크기는 OS/DPI에 따라 몇 px 반올림될 수 있어 ±8px 허용 (기본값 1280x800과는 분명히 구분됨)
    const boundsOk =
      restoredBounds &&
      Math.abs(restoredBounds.width - 1100) <= 8 &&
      Math.abs(restoredBounds.height - 700) <= 8;
    report(boundsOk, `재시작 후 창 크기 복원 (${restoredBounds?.width}x${restoredBounds?.height})`);
    await app.close();
  } finally {
    await removeWithRetry(userDataDir3);
  }

  // ===== 시나리오 4: 비정상 종료 → 복구 배너 → 확인 → 재표시 안 됨 =====
  const userDataDir4 = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    let app = await launchWith(userDataDir4);
    let window = await app.firstWindow();
    await passOnboarding(window);
    // 영속화(250ms 디바운스)가 완료될 때까지 Node측 폴링으로 기다린 뒤, WAL/공유 메모리가
    // 정착할 시간을 준 다음 강제 종료한다 (종료 직후 -shm이 stale한 경우 2차 실행이 복구 실패 가능)
    const settingsDeadline = Date.now() + 10000;
    let onboardingPersisted = false;
    while (Date.now() < settingsDeadline) {
      const persisted = await window.evaluate(async () => (await window.studyhub?.settings.getAll())?.onboardingDone);
      if (persisted === true) {
        onboardingPersisted = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!onboardingPersisted) {
      throw new Error('온보딩 상태가 DB에 영속화되지 않았습니다.');
    }
    await window.waitForTimeout(500);
    // before-quit를 거치지 않는 강제 종료로 비정상 종료를 시뮬레이션한다
    await app.evaluate(({ app }) => app.exit(1));

    app = await launchWith(userDataDir4);
    window = await app.firstWindow();
    await waitForShell(window);
    const banner = window.getByRole('alert', { name: '이전 실행 복구 안내' });
    await banner.waitFor({ state: 'visible', timeout: 10000 });
    report(true, '비정상 종료 후 복구 배너 표시');
    await banner.getByRole('button', { name: '닫기' }).click();
    await window.waitForTimeout(300);
    const bannerGone = await window.evaluate(
      () => !document.querySelector('[aria-label="이전 실행 복구 안내"]'),
    );
    report(bannerGone, '배너 확인(닫기) 동작');
    await app.close();

    // 재실행 → 배너가 다시 표시되지 않아야 함
    app = await launchWith(userDataDir4);
    window = await app.firstWindow();
    await waitForShell(window);
    const bannerAgain = await window.evaluate(
      () => document.querySelectorAll('[aria-label="이전 실행 복구 안내"]').length,
    );
    report(bannerAgain === 0, '확인 후 재실행 시 배너 미표시');
    await app.close();
  } finally {
    await removeWithRetry(userDataDir4);
  }

  // ===== 시나리오 5: 실기기 safeStorage 왕복 및 로그 파일 미생성 =====
  const userDataDir5 = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    const app = await launchWith(userDataDir5, [], { STUDYHUB_DEBUG: '1' });
    const window = await app.firstWindow();
    await passOnboarding(window);

    // 실제 OS 키체인(safeStorage)으로 일회성 비밀을 암호화/복호화
    const enc = await app.evaluate(({ safeStorage }) => {
      const secret = 'disposable-smoke-secret-0123456789';
      const encrypted = safeStorage.encryptString(secret);
      const decrypted = safeStorage.decryptString(encrypted);
      return {
        available: safeStorage.isEncryptionAvailable(),
        roundtrip: decrypted === secret,
        encryptedBytes: encrypted.length,
        cipherHasSecret: !encrypted.toString('utf8').includes(secret),
      };
    });
    report(
      enc.available && enc.roundtrip && enc.cipherHasSecret,
      `safeStorage 실기기 왕복 (available=${enc.available}, roundtrip=${enc.roundtrip}, encBytes=${enc.encryptedBytes})`,
    );

    await app.close();
    const entries = await readdir(userDataDir5);
    report(!entries.includes('logs'), '앱 진단 로그 디렉터리를 만들지 않음');
  } finally {
    await removeWithRetry(userDataDir5);
  }

  // ===== 시나리오 7: 실제 인덱싱 (테스트 전용 SCAN_ROOT 픽스처) + watch 변경 감지 =====
  const fixtureRoot = await mkdtemp(join(tmpdir(), 'studyhub-fixture-'));
  const userDataDir7 = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    // 한글 파일명 픽스처 30개
    const subdir = join(fixtureRoot, '1학기');
    await mkdir(subdir, { recursive: true });
    for (let i = 0; i < 30; i++) {
      await writeFile(join(subdir, `선형대수-${i}.md`), `# 요약 ${i}`);
    }
    const app = await launchWith(userDataDir7, [], { STUDYHUB_TEST_SCAN_ROOT: fixtureRoot });
    const window = await app.firstWindow();
    await passOnboarding(window);

    // 인덱싱 완료까지 Node측 bounded 폴링 (개수가 30이 될 때까지)
    const scanDeadline = Date.now() + 30000;
    let scanDone = 0;
    while (Date.now() < scanDeadline) {
      const state = await window.evaluate(async () => {
        const roots = await window.studyhub?.index.listRoots();
        const job = await window.studyhub?.index.getStatus();
        if (!Array.isArray(roots) || roots.length !== 1) return { ok: false, count: -1, status: String(job?.status) };
        return { ok: job?.status === 'idle' && roots[0].fileCount === 30, count: roots[0].fileCount, status: String(job?.status) };
      });
      if (state.ok) {
        scanDone = state.count;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    report(scanDone === 30, `픽스처 인덱싱 완료 (${scanDone}개)`);

    // watch 변경 감지: 파일 2개 추가 → 인덱스에 반영되는지
    await writeFile(join(subdir, '새-파일-1.md'), '# 새 노트');
    await writeFile(join(subdir, '새-파일-2.md'), '# 다른 노트');
    // Node측 bounded 폴링: listRoots()를 await해서 숫자 fileCount를 직접 확인한다
    let watchSeen = false;
    const watchDeadline = Date.now() + 10000;
    while (Date.now() < watchDeadline) {
      const roots = await window.evaluate(async () => {
        const list = await window.studyhub?.index.listRoots();
        return Array.isArray(list) ? list.map((r) => r.fileCount) : [];
      });
      if (Array.isArray(roots) && roots[0] === 32) {
        watchSeen = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    report(watchSeen, 'watch 변경 감지 반영 (2개 파일 = 32개)');

    // 설정 화면에 파일 인덱스 섹션과 루트가 표시되는지
    await window.getByRole('navigation', { name: '메인 내비게이션' }).getByRole('button', { name: '설정', exact: true }).click();
    await window.waitForSelector('h2:has-text("파일 인덱스")', { timeout: 10000 });
    const fixtureShown = await window.evaluate((root) =>
      [...document.querySelectorAll('li,div')].some((el) => el.textContent?.includes(root)),
      fixtureRoot,
    );
    report(fixtureShown, '설정에 인덱스된 폴더 경로 표시');
    await window.screenshot({ path: p('-settings-index.png') });
    console.log(`스크린샷 저장: ${p('-settings-index.png')}`);
    await app.close();
  } finally {
    await removeWithRetry(userDataDir7);
    await removeWithRetry(fixtureRoot);
  }

  // ===== 시나리오 8: 통합 검색 (픽스처 → Alt+Space → 검색/하이라이트/메타/클립보드/즐겨찾기/IPC) =====
  const searchFixture = await mkdtemp(join(tmpdir(), 'studyhub-search-fixture-'));
  const userDataDir8 = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    // 한글 파일명 픽스처 (연결 앱이 없는 확장자 — Enter 열기 테스트가 외부 앱을 실행하지 않음)
    await mkdir(join(searchFixture, '1학기'), { recursive: true });
    await writeFile(join(searchFixture, '1학기', '검색테스트-회의록.studyhub'), '회의록 메모');
    await writeFile(join(searchFixture, '1학기', '검색테스트-보고서.studyhub'), '보고서 본문');
    await writeFile(join(searchFixture, '한국사-정리.txt'), '한국사 정리');
    const app = await launchWith(userDataDir8, [], { STUDYHUB_TEST_SCAN_ROOT: searchFixture });
    const window = await app.firstWindow();
    await passOnboarding(window);

    // 인덱싱 완료 대기 (3개)
    const scanDeadline = Date.now() + 30000;
    let indexed = -1;
    while (Date.now() < scanDeadline) {
      const state = await window.evaluate(async () => {
        const roots = await window.studyhub?.index.listRoots();
        const job = await window.studyhub?.index.getStatus();
        return { count: roots?.[0]?.fileCount ?? -1, status: job?.status };
      });
      if (state.count === 3 && state.status === 'idle') {
        indexed = state.count;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    report(indexed === 3, `검색 픽스처 인덱싱 완료 (${indexed}개)`);

    // Alt+Space → 통합 검색 화면 + 입력 포커스
    await window.keyboard.press('Alt+Space');
    await window.waitForSelector('input[aria-label="파일 검색"]', { timeout: 10000 });
    const focused = await window.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    report(focused === '파일 검색', 'Alt+Space로 통합 검색 이동 + 입력 포커스');

    // 한글 검색어 입력 → 2건 + 카운트/하이라이트 (해당 질의의 응답이 도착한 뒤 검사)
    await window.keyboard.type('검색테스트');
    await window.waitForFunction(
      () => document.querySelector('#search-results-listbox')?.getAttribute('data-result-query') === '검색테스트',
      null,
      { timeout: 10000 },
    );
    await window.waitForSelector('text=2 / 2개', { timeout: 10000 });
    report(true, '검색 결과 카운트 표시 (2 / 2개)');
    const markCount = await window.locator('mark').count();
    report(markCount >= 2, `검색어 하이라이트 표시 (<mark> ${markCount}개)`);
    await window.screenshot({ path: p('-search-results.png') });
    console.log(`스크린샷 저장: ${p('-search-results.png')}`);

    // 초성(ㄱㅅㅌㅅㅌ = 검색테스트) 검색도 동일하게 2건. 새 응답 키를 확인해 이전 결과로 통과하지 않게 한다.
    await window.keyboard.press('Control+a');
    await window.keyboard.type('ㄱㅅㅌㅅㅌ');
    await window.waitForFunction(
      () => document.querySelector('#search-results-listbox')?.getAttribute('data-result-query') === 'ㄱㅅㅌㅅㅌ',
      null,
      { timeout: 10000 },
    );
    await window.waitForSelector('text=2 / 2개', { timeout: 10000 });
    report(true, '초성(ㄱㅅㅌㅅㅌ) 검색 2건');
    await window.keyboard.press('Control+a');
    await window.keyboard.type('검색테스트');
    await window.waitForFunction(
      () => document.querySelector('#search-results-listbox')?.getAttribute('data-result-query') === '검색테스트',
      null,
      { timeout: 10000 },
    );
    await window.waitForSelector('text=2 / 2개', { timeout: 10000 });

    // 메타데이터 패널에 파일 정보(경로)가 표시되는지
    const metaHasPath = await window.evaluate(
      () => document.body.innerText.includes('검색테스트-보고서.studyhub') ||
            document.body.innerText.includes('검색테스트-회의록.studyhub'),
    );
    report(metaHasPath, '메타데이터 패널에 파일명/경로 표시');

    // 경로 복사 → 클립보드에 실제 경로가 들어갔는지 (Main → clipboard)
    await window.getByRole('button', { name: '경로 복사' }).first().click();
    await window.waitForTimeout(300);
    const clip = await app.evaluate(({ clipboard }) => clipboard.readText());
    report(
      typeof clip === 'string' && clip.includes('검색테스트-') && clip.includes(searchFixture),
      `경로 복사 → 클립보드 (${clip})`,
    );

    // 즐겨찾기 토글: 메타데이터 패널의 파일(별) 버튼 → IPC로 1건 확인 → 해제 → 0건
    await window.locator('aside').getByRole('button', { name: '즐겨찾기 추가' }).click();
    await window.waitForTimeout(300);
    const favoritesAdded = await window.evaluate(async () => {
      const fav = await window.studyhub?.search.favoritesList();
      return fav?.files.length ?? -1;
    });
    report(favoritesAdded === 1, `즐겨찾기 파일 추가됨 (${favoritesAdded}건)`);
    await window.locator('aside').getByRole('button', { name: '즐겨찾기 해제' }).click();
    await window.waitForTimeout(300);
    const favoritesCleared = await window.evaluate(async () => {
      const fav = await window.studyhub?.search.favoritesList();
      return fav?.files.length ?? -1;
    });
    report(favoritesCleared === 0, '즐겨찾기 해제됨 (0건)');

    // Enter 열기 경로 검증 (안전): 두 검색 대상 파일을 디스크에서 삭제한 뒤 Enter → 재확인 실패 → 오류 토스트.
    // (연결 앱이 있는 확장자는 외부 앱이 실제로 실행되므로 성공 경로는 실기에서 수동 확인)
    await rm(join(searchFixture, '1학기', '검색테스트-보고서.studyhub'), { force: true });
    await rm(join(searchFixture, '1학기', '검색테스트-회의록.studyhub'), { force: true });
    const watchDeadline = Date.now() + 10000;
    for (;;) {
      const state = await window.evaluate(async () => {
        const roots = await window.studyhub?.index.listRoots();
        return roots?.[0]?.fileCount ?? -1;
      });
      if (state === 1 || Date.now() > watchDeadline) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await window.locator('input[aria-label="파일 검색"]').click();
    await window.keyboard.press('Enter');
    await window.waitForTimeout(1500);
    const staleToast = await window.evaluate(() =>
      document.body.innerText.includes('파일을 찾을 수 없습니다'),
    );
    report(staleToast, 'Enter → 삭제된 파일 열기 시 오류 토스트 표시');

    // Enter가 검색 이력을 기록했는지 → 검색어를 지우면 최근 검색어에 표시
    await window.keyboard.press('Control+a');
    await window.keyboard.press('Backspace');
    await window.waitForSelector('h3:has-text("최근 검색어")', { timeout: 10000 });
    const historyChip = await window.evaluate(() =>
      [...document.querySelectorAll('button')].some((el) => el.textContent?.trim() === '검색테스트'),
    );
    report(historyChip, '검색 실행이 이력에 기록됨 (최근 검색어)');
    await window.screenshot({ path: p('-search-home.png') });
    console.log(`스크린샷 저장: ${p('-search-home.png')}`);

    // 이력 전체 삭제
    await window.getByRole('button', { name: '이력 전체 삭제' }).click();
    await window.waitForTimeout(300);
    const historyAfterClear = await window.evaluate(
      () => !document.body.innerText.includes('최근 검색어'),
    );
    report(historyAfterClear, '이력 전체 삭제 동작');

    // IPC 계약 거부: limit 범위 초과는 preload에서 거부되어야 한다
    const rejected = await window.evaluate(async () => {
      try {
        await window.studyhub?.search.query({ query: '검색테스트', limit: 500 });
        return false;
      } catch {
        return true;
      }
    });
    report(rejected, 'IPC 계약 거부 (limit 500 → 오류)');

    // IPC 계약 거부: 허용되지 않은 즐겨찾기 종류 거부
    const toggleRejected = await window.evaluate(async () => {
      try {
        await window.studyhub?.search.toggleFavorite({ kind: 'url', target: 'https://example.com' });
        return false;
      } catch {
        return true;
      }
    });
    report(toggleRejected, 'IPC 계약 거부 (알 수 없는 즐겨찾기 종류 → 오류)');

    await app.close();
  } finally {
    await removeWithRetry(userDataDir8);
    await removeWithRetry(searchFixture);
  }

  // ===== 시나리오 9: 문서 본문 추출 + FTS + stale 갱신 + 취소 =====
  const documentFixture = await mkdtemp(join(tmpdir(), 'studyhub-document-fixture-'));
  const userDataDir9 = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    const pdfPath = join(documentFixture, 'korean.pdf');
    const pdfBytes = buildKoreanPdf();
    const pdfSha = createHash('sha256').update(pdfBytes).digest('hex');
    await writeFile(pdfPath, pdfBytes);
    await writeFile(join(documentFixture, 'notes.txt'), '구식토큰과 고윳값');
    await writeFile(join(documentFixture, 'note.md'), '# 미적분\n도함수와 적분');
    await writeFile(join(documentFixture, 'broken.pdf'), 'not a pdf');
    const csvLines = ['번호,과목,설명', '1,선형대수,"고윳값, 고유벡터"', '2,선형대수,"행렬식, 대각화"'];
    await writeFile(join(documentFixture, 'table.csv'), csvLines.join('\r\n'));
    const app = await launchWith(userDataDir9, [], { STUDYHUB_TEST_SCAN_ROOT: documentFixture });
    const window = await app.firstWindow();
    await passOnboarding(window);

    const extractionDeadline = Date.now() + 60000;
    let extractionDone = false;
    while (Date.now() < extractionDeadline) {
      const status = await window.evaluate(async () => window.studyhub?.document.getStatus());
      if (status && status.done >= 4 && status.running === 0 && status.pending === 0) {
        extractionDone = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    console.log('DOCUMENT_STATUS_FINAL', JSON.stringify(await window.evaluate(async () => window.studyhub?.document.getStatus())));
    report(extractionDone, 'PDF/TXT/MD/CSV 본문 추출 완료 (4개)');

    const pdfSearch = await window.evaluate(async () =>
      window.studyhub?.document.search({ query: '고윳값', limit: 10 }),
    );
    report(
      pdfSearch && pdfSearch.items.some((item) => item.kind === 'page' && item.label === 'p.1' && item.snippet.includes('고윳값')),
      `PDF 본문 FTS 검색과 p.1 위치 매핑 (${JSON.stringify(pdfSearch)})`,
    );
    report(pdfSearch && !JSON.stringify(pdfSearch).includes(documentFixture), '본문 검색 응답에 원본 경로 미포함');
    const secondPageSearch = await window.evaluate(async () =>
      window.studyhub?.document.search({ query: '대각화', limit: 10 }),
    );
    report(
      secondPageSearch && secondPageSearch.items.some((item) => item.label === 'p.2'),
      'PDF 두 번째 페이지 검색 위치 (p.2)',
    );
    const csvSearch = await window.evaluate(async () =>
      window.studyhub?.document.search({ query: '선형대수', limit: 10 }),
    );
    report(
      csvSearch && csvSearch.items.some((item) => item.kind === 'row' && item.label === '행 2'),
      'CSV 행 단위 검색 위치 (행 2)',
    );
    const afterSha = createHash('sha256').update(await readFile(pdfPath)).digest('hex');
    report(afterSha === pdfSha, 'PDF 원본 SHA-256 불변');

    // watch로 내용을 바꾸면 이전 본문은 제거되고 새 본문만 검색되어야 한다.
    await writeFile(join(documentFixture, 'notes.txt'), '신식토큰과 미적분');
    let refreshed = false;
    const refreshDeadline = Date.now() + 30000;
    while (Date.now() < refreshDeadline) {
      const oldResult = await window.evaluate(async () =>
        window.studyhub?.document.search({ query: '구식토큰', limit: 5 }),
      );
      const newResult = await window.evaluate(async () =>
        window.studyhub?.document.search({ query: '신식토큰', limit: 5 }),
      );
      if (oldResult?.totalCount === 0 && newResult?.totalCount === 1) {
        refreshed = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    report(refreshed, '파일 변경 후 이전 본문 제거 + 새 본문 재인덱싱');

    // 큰 PDF는 진행 중 취소할 수 있다.
    await writeFile(join(documentFixture, 'large.pdf'), buildKoreanPdf({ pageCount: 1500 }));
    let cancelSeen = false;
    const runDeadline = Date.now() + 30000;
    while (Date.now() < runDeadline) {
      const status = await window.evaluate(async () => window.studyhub?.document.getStatus());
      if (status && status.running > 0) {
        await window.evaluate(async () => window.studyhub?.document.cancel());
        cancelSeen = true;
        break;
      }
      if (status && status.done >= 5) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    report(cancelSeen, '진행 중 본문 추출 취소 요청');

    await window.getByRole('navigation', { name: '\uBA54\uC778 \uB0B4\uBE44\uAC8C\uC774\uC158' }).getByRole('button', { name: '설정', exact: true }).click();
    await window.waitForSelector('h3:has-text("문서 본문 추출")', { timeout: 10000 });
    const errorShown = await window.evaluate(() => document.body.innerText.includes('broken.pdf'));
    report(errorShown, '설정에 본문 추출 상태/오류 목록 표시');
    await window.screenshot({ path: p('-settings-documents.png') });
    console.log(`스크린샷 저장: ${p('-settings-documents.png')}`);
    await app.close();
  } finally {
    await removeWithRetry(userDataDir9);
    await removeWithRetry(documentFixture);
  }

  // ===== 시나리오 10: 문서 뷰어 — PDF 렌더/선택/검색/이동, 간이 뷰어, 대용량/손상/정리 =====
  const viewerFixture = await mkdtemp(join(tmpdir(), 'studyhub-viewer-fixture-'));
  const userDataDir10 = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    const koreanPdfPath = join(viewerFixture, 'korean.pdf');
    const largePdfPath = join(viewerFixture, 'large-1000p.pdf');
    await writeFile(koreanPdfPath, buildKoreanPdf());
    await writeFile(
      largePdfPath,
      buildKoreanPdf({ pageCount: 1000, paddingBytes: 100 * 1024 * 1024 }),
    );
    await writeFile(join(viewerFixture, 'broken-text.pdf'), 'not a pdf');
    await writeFile(join(viewerFixture, 'broken-empty.pdf'), '');
    await writeFile(join(viewerFixture, 'broken-truncated.pdf'), buildKoreanPdf().subarray(0, 300));
    await writeFile(
      join(viewerFixture, 'report.docx'),
      await buildDocx('선형대수 보고서\n고윳값과 고유벡터를 정리한 표입니다.'),
    );
    await writeFile(
      join(viewerFixture, 'slides.pptx'),
      await buildPptx(['1장: 선형대수 개요', '2장: 고윳값과 고유벡터', '3장: 행렬식과 대각화']),
    );
    await writeFile(
      join(viewerFixture, 'table.csv'),
      ['번호,과목,설명', '1,선형대수,"고윳값, 고유벡터"', '2,선형대수,"행렬식, 대각화"'].join(
        '\r\n',
      ),
    );

    const app = await launchWith(userDataDir10, [], { STUDYHUB_TEST_SCAN_ROOT: viewerFixture });
    try {
      const window = await app.firstWindow();
      await passOnboarding(window);

      const indexDeadline = Date.now() + 60000;
      let indexed = false;
      while (Date.now() < indexDeadline) {
        const state = await window.evaluate(async () => {
          const roots = await window.studyhub?.index.listRoots();
          const extraction = await window.studyhub?.document.getStatus();
          return { fileCount: roots?.[0]?.fileCount ?? 0, extraction };
        });
        if (
          state.fileCount >= 8 &&
          state.extraction &&
          state.extraction.total >= 8 &&
          state.extraction.pending === 0 &&
          state.extraction.running === 0 &&
          state.extraction.done + state.extraction.failed >= state.extraction.total
        ) {
          indexed = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      report(indexed, '뷰어 픽스처 8개 파일 인덱싱/본문 추출 완료');
      console.log(
        'VIEWER_EXTRACTION_STATUS',
        JSON.stringify(await window.evaluate(async () => window.studyhub?.document.getStatus())),
      );

      const findFile = (query, name) =>
        window.evaluate(
          async ({ query, name }) => {
            const response = await window.studyhub?.search.query({ query, limit: 50 });
            const item = response?.items.find((entry) => entry.name === name);
            return item
              ? { fileId: item.id, name: item.name, size: item.size, mtimeMs: item.mtimeMs }
              : null;
          },
          { query, name },
        );
      const findSection = (query, name) =>
        window.evaluate(
          async ({ query, name }) => {
            const response = await window.studyhub?.document.search({ query, limit: 50 });
            const item = response?.items.find((entry) => entry.name === name);
            return item
              ? {
                  fileId: item.fileId,
                  ordinal: item.ordinal,
                  sectionId: item.sectionId,
                  label: item.label,
                  query,
                  expected: { name: item.name, size: item.size, mtimeMs: item.mtimeMs },
                }
              : null;
          },
          { query, name },
        );
      const openDocument = (detail) =>
        window.evaluate(
          (value) =>
            window.dispatchEvent(new window.CustomEvent('studyhub:open-document', { detail: value })),
          detail,
        );
      const waitHeader = (name) =>
        window.waitForFunction(
          (target) => document.querySelector('h1')?.textContent === target,
          name,
          { timeout: 20000 },
        );
      const waitDropScreen = () =>
        window.waitForSelector('input[type=file]', { state: 'attached', timeout: 20000 });

      await window
        .getByRole('navigation', { name: '메인 내비게이션' })
        .getByRole('button', { name: '문서', exact: true })
        .click();
      await waitDropScreen();
      report(true, '문서 화면 드래그 앤 드롭 안내 표시');

      // 1) 파일 선택(input) → openDroppedFile 경로로 한국어 PDF 열기
      const openStart = Date.now();
      await window.locator('input[type=file]').setInputFiles(koreanPdfPath);
      await window.waitForSelector('[data-page-count="2"]', { timeout: 30000 });
      await window.waitForSelector('[data-page-number="1"][data-rendered="true"] canvas', {
        timeout: 30000,
      });
      await window.waitForFunction(
        () => {
          const layer = document.querySelector('[data-page-text-layer="1"]');
          return Boolean(layer && layer.textContent.includes('선형대수'));
        },
        null,
        { timeout: 30000 },
      );
      const smallOpenMs = Date.now() - openStart;
      console.log(`VIEWER_SMALL_LOAD_MS=${smallOpenMs}`);
      report(smallOpenMs < 15000, `한국어 PDF 뷰어 로딩 (${smallOpenMs}ms)`);

      const canvasInk = await window.evaluate(() => {
        const canvas = document.querySelector('[data-page-number="1"] canvas');
        if (!(canvas instanceof window.HTMLCanvasElement)) return -1;
        try {
          const context = canvas.getContext('2d');
          if (!context) return -1;
          const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
          let ink = 0;
          for (let index = 0; index < data.length; index += 4) {
            if (data[index] < 200 || data[index + 1] < 200 || data[index + 2] < 200) ink += 1;
          }
          return ink;
        } catch {
          return -1;
        }
      });
      report(canvasInk > 100, `PDF 캔버스 실제 렌더링 (어두운 픽셀 ${canvasInk}개)`);
      report(
        await window.evaluate(() => {
          const layer = document.querySelector('[data-page-text-layer="1"]');
          return Boolean(layer?.textContent.includes('고윳값') && layer.textContent.includes('고유벡터'));
        }),
        'PDF 텍스트 레이어에 한국어 본문 포함',
      );

      const selectedText = await window.evaluate(() => {
        const layer = document.querySelector('[data-page-text-layer="1"]');
        const spans = layer ? [...layer.querySelectorAll('span')] : [];
        if (spans.length === 0) return '';
        const first = spans[0];
        const last = spans[spans.length - 1];
        const range = document.createRange();
        range.setStart(first.firstChild ?? first, 0);
        range.setEnd(last.firstChild ?? last, last.textContent?.length ?? 0);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
        return selection?.toString() ?? '';
      });
      report(
        selectedText.replace(/\s+/gu, '').includes('선형대수'),
        `PDF 텍스트 선택/복사 (${selectedText.slice(0, 30).replace(/\n/gu, ' ')}…)`,
      );

      // 2) Ctrl+F → 검색 포커스 → 하이라이트/매치 수
      await window.keyboard.press('Control+f');
      const focusedLabel = await window.evaluate(
        () => document.activeElement?.getAttribute('aria-label') ?? '',
      );
      report(focusedLabel.includes('찾기'), `Ctrl+F 검색 입력 포커스 (${focusedLabel})`);
      await window.keyboard.type('고윳값');
      await window.waitForSelector('[data-page-text-layer="1"] mark', { timeout: 15000 });
      await window.waitForFunction(() => document.body.innerText.includes('1/1'), null, {
        timeout: 15000,
      });
      report(true, 'PDF Ctrl+F 검색 → 하이라이트 및 1/1 매치 표시');

      // 2-1) 한 페이지에 여러 일치가 있을 때 다음 일치 항목 이동
      const findInput = window.locator('input[aria-label="문서에서 찾기 (Ctrl+F)"]');
      await findInput.fill('고유벡터');
      await window.waitForFunction(() => document.body.innerText.includes('1/2'), null, {
        timeout: 15000,
      });
      await window.getByRole('button', { name: '다음 일치 항목' }).click();
      await window.waitForFunction(() => document.body.innerText.includes('2/2'), null, {
        timeout: 15000,
      });
      report(true, 'PDF Ctrl+F 다음 일치 항목 이동 (1/2 → 2/2)');

      const pageInput = window.getByRole('spinbutton', { name: '페이지 번호' });
      await pageInput.fill('2');
      await pageInput.press('Enter');
      await window.waitForFunction(
        () =>
          document.querySelector('[data-page-count]')?.getAttribute('data-current-page') === '2',
        null,
        { timeout: 15000 },
      );
      await window.waitForFunction(
        () => {
          const layer = document.querySelector('[data-page-text-layer="2"]');
          return Boolean(layer && layer.textContent.includes('연습 문제 3'));
        },
        null,
        { timeout: 20000 },
      );
      report(true, 'PDF 페이지 번호 입력 이동 → 2페이지 렌더링');
      await window.evaluate(() => document.querySelector('[data-page-count]')?.scrollTo(0, 0));
      await window.screenshot({ path: p('-document-viewer.png') });
      console.log(`스크린샷 저장: ${p('-document-viewer.png')}`);

      // 3) 통합 검색 본문 모드에서 결과 더블클릭 → 문서 화면의 해당 페이지로 이동
      await window
        .getByRole('navigation', { name: '메인 내비게이션' })
        .getByRole('button', { name: '통합 검색', exact: true })
        .click();
      await window.locator('[aria-label="검색 대상"]').getByText('본문', { exact: true }).click();
      const searchInput = window.locator('input[aria-label="파일 검색"]');
      await searchInput.fill('대각화');
      await window.waitForFunction(
        () =>
          document.querySelector('#search-results-listbox')?.getAttribute('data-result-query') ===
          '대각화',
        null,
        { timeout: 15000 },
      );
      const pdfSection = await findSection('대각화', 'korean.pdf');
      if (!pdfSection) throw new Error('본문 검색에서 korean.pdf 페이지 결과를 찾지 못했습니다.');
      await window.waitForSelector(`#search-result-section-${pdfSection.sectionId}`, {
        timeout: 15000,
      });
      await window.locator(`#search-result-section-${pdfSection.sectionId}`).dblclick();
      try {
        await window.waitForSelector('[data-page-count="2"]', { timeout: 30000 });
        await window.waitForFunction(
          () =>
            document.querySelector('[data-page-count]')?.getAttribute('data-current-page') === '2',
          null,
          { timeout: 20000 },
        );
        await window.waitForSelector('[data-page-text-layer="2"] mark', { timeout: 20000 });
      } catch (error) {
        // 실패 원인 파악용 진단 덤프 (단언은 약화하지 않음: 덤프 후 원래 오류를 다시 던진다)
        const diag = await window
          .evaluate(() => {
            const viewer = document.querySelector('[data-page-count]');
            const layer = document.querySelector('[data-page-text-layer="2"]');
            const findInput = document.querySelector('.studyhub-pdf-toolbar input');
            return {
              hasViewer: Boolean(viewer),
              pageCount: viewer?.getAttribute('data-page-count') ?? null,
              currentPage: viewer?.getAttribute('data-current-page') ?? null,
              textLayers: Array.from(document.querySelectorAll('[data-page-text-layer]')).map((el) =>
                el.getAttribute('data-page-text-layer'),
              ),
              hasLayer2: Boolean(layer),
              layer2Children: layer?.childElementCount ?? null,
              layer2Text: layer?.textContent?.slice(0, 300) ?? null,
              marksInLayer2: layer?.querySelectorAll('mark').length ?? null,
              marksAnywhere: document.querySelectorAll('mark').length,
              pdfFindValue: findInput instanceof window.HTMLInputElement ? findInput.value : null,
            };
          })
          .catch(() => null);
        console.error('DIAG search→viewer:', JSON.stringify(diag));
        throw error;
      }
      report(true, '본문 검색 결과 더블클릭 → PDF 2페이지 + 검색어 하이라이트');
      await window.screenshot({ path: p('-document-search-result.png') });
      console.log(`스크린샷 저장: ${p('-document-search-result.png')}`);

      // 4) DOCX/PPTX/CSV 간이 뷰어 — 섹션 목록과 검색어 하이라이트
      const docxSection = await findSection('표입니다', 'report.docx');
      if (!docxSection) throw new Error('DOCX 본문 검색 결과를 찾지 못했습니다.');
      await openDocument(docxSection);
      await waitHeader('report.docx');
      await window.waitForFunction(
        () =>
          document.querySelector('[role="listbox"] [role="option"][aria-selected="true"]')
            ?.textContent === '본문',
        null,
        { timeout: 20000 },
      );
      await window.waitForFunction(
        () => document.querySelector('article mark')?.textContent === '표입니다',
        null,
        { timeout: 15000 },
      );
      report(true, 'DOCX 미리보기 — 본문 섹션 + 검색어 하이라이트');

      const pptxSection = await findSection('2장', 'slides.pptx');
      if (!pptxSection) throw new Error('PPTX 본문 검색 결과를 찾지 못했습니다.');
      await openDocument(pptxSection);
      await waitHeader('slides.pptx');
      await window.waitForFunction(
        () =>
          document.querySelector('[role="listbox"] [role="option"][aria-selected="true"]')
            ?.textContent === '슬라이드 2',
        null,
        { timeout: 20000 },
      );
      await window.waitForFunction(
        () => document.querySelector('article')?.textContent?.includes('2장: 고윳값과 고유벡터'),
        null,
        { timeout: 15000 },
      );
      const slideCount = await window.evaluate(
        () => document.querySelectorAll('[role="listbox"] [role="option"]').length,
      );
      report(slideCount === 3, `PPTX 미리보기 — 슬라이드 2 참조 이동 (${slideCount}개 목록)`);

      const csvSection = await findSection('행렬식', 'table.csv');
      if (!csvSection) throw new Error('CSV 본문 검색 결과를 찾지 못했습니다.');
      await openDocument(csvSection);
      await waitHeader('table.csv');
      await window.waitForFunction(
        (label) =>
          document.querySelector('[role="listbox"] [role="option"][aria-selected="true"]')
            ?.textContent === label,
        csvSection.label,
        { timeout: 20000 },
      );
      await window.waitForFunction(
        () => document.querySelector('article')?.textContent?.includes('행렬식, 대각화'),
        null,
        { timeout: 15000 },
      );
      report(true, `CSV 미리보기 — ${csvSection.label} 참조 이동`);
      await window.screenshot({ path: p('-document-previews.png') });
      console.log(`스크린샷 저장: ${p('-document-previews.png')}`);

      // 5) 최근 문서 위치 복원 + 즐겨찾기 + 인쇄/외부 열기 UI
      await window
        .getByRole('button', { name: '최근 문서 목록으로' })
        .click();
      await waitDropScreen();
      const recentList = await window.evaluate(async () => window.studyhub?.document.recent());
      const koreanRecent = recentList?.find((entry) => entry.name === 'korean.pdf');
      report(koreanRecent?.ordinal === 2, `최근 문서에 마지막 페이지 저장 (${koreanRecent?.ordinal})`);
      await window.getByRole('button').filter({ hasText: 'korean.pdf' }).click();
      await window.waitForSelector('[data-page-count="2"]', { timeout: 30000 });
      await window.waitForFunction(
        () =>
          document.querySelector('[data-page-count]')?.getAttribute('data-current-page') === '2',
        null,
        { timeout: 20000 },
      );
      report(true, '최근 문서 클릭 → 마지막 페이지(2)로 복원');

      const koreanFile = await findFile('korean', 'korean.pdf');
      if (!koreanFile) throw new Error('korean.pdf 파일 ID를 찾지 못했습니다.');
      const favoriteToggle = window.locator('header').getByRole('button', { name: /즐겨찾기/ });
      await favoriteToggle.click();
      await window.waitForTimeout(300);
      const favoriteOn = await window.evaluate(async (fileId) => {
        const favorites = await window.studyhub?.search.favoritesList();
        return favorites?.files.some((file) => file.fileId === fileId) ?? false;
      }, koreanFile.fileId);
      await favoriteToggle.click();
      await window.waitForTimeout(300);
      const favoriteOff = await window.evaluate(async (fileId) => {
        const favorites = await window.studyhub?.search.favoritesList();
        return favorites?.files.some((file) => file.fileId === fileId) ?? false;
      }, koreanFile.fileId);
      report(favoriteOn && !favoriteOff, '뷰어 즐겨찾기 토글 연결');
      const headerActions = await window.evaluate(() =>
        [...document.querySelectorAll('header button')].map(
          (button) => button.textContent?.trim() || button.getAttribute('aria-label') || '',
        ),
      );
      report(
        headerActions.includes('인쇄') && headerActions.includes('외부 앱으로 열기'),
        `뷰어 인쇄/외부 열기 버튼 표시 (${headerActions.join(', ')})`,
      );

      // 6) 손상 문서 3종 — 중단 없이 상태 표시 후 계속 사용 가능
      const brokenNames = ['broken-text.pdf', 'broken-empty.pdf', 'broken-truncated.pdf'];
      let corruptShown = 0;
      for (const name of brokenNames) {
        const file = await findFile('broken', name);
        if (!file) continue;
        await openDocument({ fileId: file.fileId, expected: file });
        await window.waitForFunction(
          (target) => {
            const heading = document.querySelector('h1')?.textContent;
            const alert = document.querySelector('[role="alert"]')?.textContent ?? '';
            return heading === target && alert.includes('손상');
          },
          name,
          { timeout: 20000 },
        );
        corruptShown += 1;
        await window.getByRole('button', { name: '최근 문서 목록으로' }).click();
        await waitDropScreen();
      }
      report(corruptShown === 3, `손상/빈/절단 PDF 3종 상태 표시 (${corruptShown}/3)`);
      await window.getByRole('button').filter({ hasText: 'korean.pdf' }).click();
      await window.waitForSelector('[data-page-count="2"]', { timeout: 30000 });
      report(true, '손상 문서 열기 후에도 정상 문서 계속 열림');

      // 7) 100MB/1000페이지 PDF — 로딩 시간/스크롤 FPS/메모리, 페이지 500 이동
      await window.getByRole('button', { name: '최근 문서 목록으로' }).click();
      await waitDropScreen();
      const memoryBefore = await app.evaluate(({ app }) =>
        app
          .getAppMetrics()
          .reduce((sum, metric) => sum + (metric.memory?.workingSetSize ?? 0), 0),
      );
      const largeStart = Date.now();
      await window.locator('input[type=file]').setInputFiles(largePdfPath);
      await window.waitForSelector('[data-page-count="1000"]', { timeout: 60000 });
      const largeMetaMs = Date.now() - largeStart;
      await window.waitForSelector('[data-page-number="1"][data-rendered="true"] canvas', {
        timeout: 60000,
      });
      const largeFirstPageMs = Date.now() - largeStart;
      const memoryAfter = await app.evaluate(({ app }) =>
        app
          .getAppMetrics()
          .reduce((sum, metric) => sum + (metric.memory?.workingSetSize ?? 0), 0),
      );
      console.log(
        `VIEWER_LARGE_LOAD meta=${largeMetaMs}ms firstPage=${largeFirstPageMs}ms memory=${Math.round(
          memoryBefore / 1024,
        )}MB→${Math.round(memoryAfter / 1024)}MB`,
      );
      report(largeMetaMs < 15000, `100MB/1000p PDF 메타데이터 로딩 (${largeMetaMs}ms)`);
      report(largeFirstPageMs < 30000, `100MB/1000p PDF 첫 페이지 렌더 (${largeFirstPageMs}ms)`);

      const scrollPerf = await window.evaluate(async () => {
        const scroller = document.querySelector('[data-page-count]');
        if (!scroller) return null;
        let frames = 0;
        const start = window.performance.now();
        await new Promise((resolve) => {
          const step = () => {
            frames += 1;
            scroller.scrollTop += 48;
            if (window.performance.now() - start >= 2000) resolve();
            else window.requestAnimationFrame(step);
          };
          window.requestAnimationFrame(step);
        });
        return { frames, elapsedMs: window.performance.now() - start };
      });
      const fps = scrollPerf ? scrollPerf.frames / (scrollPerf.elapsedMs / 1000) : 0;
      console.log(`VIEWER_SCROLL_FPS=${fps.toFixed(1)}`);
      report(fps >= 30, `대용량 PDF 스크롤 유지 (${fps.toFixed(1)}fps)`);
      report(fps >= 55, `대용량 PDF 스크롤 60fps 목표 근접 (${fps.toFixed(1)}fps)`);

      await pageInput.fill('500');
      await pageInput.press('Enter');
      await window.waitForFunction(
        () =>
          document.querySelector('[data-page-count]')?.getAttribute('data-current-page') === '500',
        null,
        { timeout: 20000 },
      );
      await window.waitForSelector('[data-page-number="500"][data-rendered="true"] canvas', {
        timeout: 30000,
      });
      report(true, '대용량 PDF 500페이지 직접 이동');
      await window.screenshot({ path: p('-document-large.png') });
      console.log(`스크린샷 저장: ${p('-document-large.png')}`);

      const largeRecent = await window.evaluate(async () =>
        (await window.studyhub?.document.recent())?.find(
          (entry) => entry.name === 'large-1000p.pdf',
        ),
      );
      await window.getByRole('button', { name: '최근 문서 목록으로' }).click();
      await waitDropScreen();
      // 닫기 후 뷰어 언마운트가 완료될 때까지 대기한다 (타이밍 오탐 방지.
      // 단언은 동일하게 "캔버스 0개"를 요구하며, 실제로 0이 되지 않으면 아래 report가 실패한다)
      await window
        .waitForFunction(() => document.querySelectorAll('canvas').length === 0, null, { timeout: 10000 })
        .catch(() => undefined);
      const canvasAfterClose = await window.evaluate(
        () => document.querySelectorAll('canvas').length,
      );
      report(canvasAfterClose === 0, `문서 닫기 후 캔버스/DOM 정리 (${canvasAfterClose}개)`);
      const closedRangeRejected = await window.evaluate(async (fileId) => {
        try {
          await window.studyhub?.document.readRange({ fileId, start: 0, end: 1 });
          return false;
        } catch {
          return true;
        }
      }, largeRecent?.fileId ?? 0);
      report(closedRangeRejected, '문서 닫기 후 Main 인증 참조 해제 (readRange 거부)');

      // 8) 로딩 중 닫기(취소) → 다음 문서 정상 열림
      await window.locator('input[type=file]').setInputFiles(largePdfPath);
      await waitHeader('large-1000p.pdf');
      await window.getByRole('button', { name: '최근 문서 목록으로' }).click();
      await waitDropScreen();
      await window.getByRole('button').filter({ hasText: 'korean.pdf' }).click();
      await window.waitForSelector('[data-page-count="2"]', { timeout: 30000 });
      report(true, '대용량 PDF 로딩 중 닫기(취소) 후 다음 문서 정상 열림');
      await window.getByRole('button', { name: '최근 문서 목록으로' }).click();
      await waitDropScreen();
    } finally {
      await app.close();
    }
  } finally {
    await removeWithRetry(userDataDir10);
    await removeWithRetry(viewerFixture);
  }

  // ===== 시나리오 6: 렌더러 강제 크래시 → 창 복구 =====
  const userDataDir6 = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    const app = await launchWith(userDataDir6);
    const window = await app.firstWindow();
    await passOnboarding(window);
    // 렌더러를 강제로 죽여 render-process-gone 경로를 발화시킨다
    const recovered = await app.evaluate(async ({ BrowserWindow, dialog }) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents;
      if (!contents) throw new Error('크래시 테스트 창이 없습니다.');
      await new Promise((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error('렌더러 재로딩 시간 초과')), 10000);
        dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
        contents.once('render-process-gone', () => {
          contents.once('did-finish-load', () => {
            clearTimeout(deadline);
            resolve();
          });
        });
        contents.forcefullyCrashRenderer();
      });
      const deadline = Date.now() + 7000;
      while (Date.now() < deadline) {
        if (await contents.executeJavaScript(`Boolean(document.querySelector('nav[aria-label="메인 내비게이션"]'))`)) return true;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return false;
    });
    report(recovered, '렌더러 크래시 후 앱 화면 재로딩');
    await app.close();
  } finally {
    await removeWithRetry(userDataDir6);
  }

  // ===== 시나리오 11: OCR(기본 OFF, 명시적 실행) + 태그/북마크/최근 문서 + 재시작·루트 삭제 (GOAL-4-3) =====
  const ocrFixture = await mkdtemp(join(tmpdir(), 'studyhub-ocr-fixture-'));
  const userDataDir11 = await mkdtemp(join(tmpdir(), 'studyhub-smoke-'));
  try {
    await writeFile(
      join(ocrFixture, 'scanned-kor.pdf'),
      await buildScannedPdf([
        ['스캔 문서 테스트', '고유값과 고유벡터 정리', 'eigenvector eigenvalue study'],
        ['두 번째 스캔 페이지', '대각화와 행렬식 복습', 'determinant practice page'],
      ]),
    );
    await writeFile(
      join(ocrFixture, 'mixed.pdf'),
      await buildMixedPdf(['네이티브 페이지 본문', '고유벡터 정의 Av = λv'], ['스캔 페이지만 있는 내용', 'markerocr 페이지만']),
    );
    await writeFile(join(ocrFixture, 'scan-image.png'), await buildTextPng(['이미지 OCR 테스트', '스캔이미지 키워드', '고유값과 고유벡터']));
    await writeFile(join(ocrFixture, 'broken.png'), Buffer.from('not a real png payload \x89PNG\r\n', 'utf8'));
    await writeFile(join(ocrFixture, 'notes.txt'), '일반 텍스트 파일 미적분 정리');

    const app = await launchWith(userDataDir11, [], { STUDYHUB_TEST_SCAN_ROOT: ocrFixture });
    const window = await app.firstWindow();
    await passOnboarding(window);

    const ocrStatus = () => window.evaluate(async () => window.studyhub?.document.ocrStatus());
    const searchContent = (query, tag) =>
      window.evaluate(
        async ({ query, tag }) => window.studyhub?.document.search({ query, limit: 50, ...(tag ? { tag } : {}) }),
        { query, tag },
      );
    const findFileId = (name) =>
      window.evaluate(async (n) => {
        const stem = n.replace(/\.[^.]+$/i, '');
        const res = await window.studyhub?.search.query({ query: stem, limit: 50 });
        const item = res?.items.find((e) => e.name === n);
        return item?.id ?? null;
      }, name);
    const waitOcrCondition = async (predicate, label, deadlineMs = 120000) => {
      const deadline = Date.now() + deadlineMs;
      while (Date.now() < deadline) {
        const status = await ocrStatus();
        if (status && predicate(status)) {
          report(true, label);
          return status;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      report(false, `${label} (최종 상태: ${JSON.stringify(await ocrStatus())})`);
      return null;
    };

    // 인덱싱 + 본문 추출 완료 대기
    const indexDeadline = Date.now() + 90000;
    let indexed = false;
    while (Date.now() < indexDeadline) {
      const state = await window.evaluate(async () => {
        const roots = await window.studyhub?.index.listRoots();
        const extraction = await window.studyhub?.document.getStatus();
        return { fileCount: roots?.[0]?.fileCount ?? 0, extraction };
      });
      if (
        state.fileCount >= 5 &&
        state.extraction &&
        state.extraction.pending === 0 &&
        state.extraction.running === 0 &&
        state.extraction.done + state.extraction.failed >= 3
      ) {
        indexed = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    report(indexed, 'OCR 픽스처 5개 인덱싱/추출 완료');

    // OCR 기본 OFF: 관련 작업 0건 + 설정 기본값 false
    const autoDefault = await window.evaluate(async () => (await window.studyhub?.settings.getAll())?.ocrAutoEnabled);
    report(autoDefault === false, '설정 ocrAutoEnabled 기본값 false');
    const ocrInitial = await ocrStatus();
    report(
      ocrInitial && ocrInitial.total === 0 && ocrInitial.running === 0 && ocrInitial.done === 0,
      `OCR 기본 OFF → 관련 작업 0건 (${JSON.stringify(ocrInitial)})`,
    );

    // OCR 전에는 스캔 PDF 본문 검색 불가
    const beforeOcr = await searchContent('고유값');
    report(
      beforeOcr && !beforeOcr.items.some((item) => item.name === 'scanned-kor.pdf'),
      'OCR 전 스캔 PDF 본문 검색 결과 없음',
    );

    const scannedId = await findFileId('scanned-kor.pdf');
    const mixedId = await findFileId('mixed.pdf');
    const imageId = await findFileId('scan-image.png');
    const brokenId = await findFileId('broken.png');
    report(
      [scannedId, mixedId, imageId, brokenId].every((id) => typeof id === 'number'),
      `OCR 대상 fileId 조회 (${scannedId}, ${mixedId}, ${imageId}, ${brokenId})`,
    );

    // 뷰어 open: 스캔 PDF는 'scanned' → OCR 후 'ok'
    const openScanned = await window.evaluate(async (id) => window.studyhub?.document.open(id), scannedId);
    report(openScanned?.status === 'scanned', `스캔 PDF open → status 'scanned' (${openScanned?.status})`);
    await window.evaluate(async (id) => window.studyhub?.document.close(id), scannedId);

    // 명시적 OCR 실행 → 완료 → 본문 검색 가능
    const runRes = await window.evaluate(async (id) => window.studyhub?.document.ocrRun(id), scannedId);
    report(runRes?.queued === true, '명시적 OCR 실행 큐잉 (document.ocrRun)');
    await waitOcrCondition((s) => s.done >= 1 && s.running === 0 && s.pending === 0, '스캔 PDF OCR 완료 (2페이지)');
    const afterOcr = await searchContent('고유값');
    report(
      afterOcr && afterOcr.items.some((item) => item.name === 'scanned-kor.pdf' && item.snippet.includes('고유값')),
      'OCR 후 스캔 PDF에서 고유값 본문 검색됨 (FTS 동기화)',
    );
    const afterOcrEn = await searchContent('eigenvalue');
    console.log(`OCR_EN_SEARCH eigenvalue → ${afterOcrEn?.items.some((i) => i.name === 'scanned-kor.pdf') ? 'HIT' : 'MISS'} (정확도 참고용)`);
    const openAfterOcr = await window.evaluate(async (id) => window.studyhub?.document.open(id), scannedId);
    report(openAfterOcr?.status === 'ok', `OCR 완료 후 스캔 PDF open → status 'ok' (${openAfterOcr?.status})`);
    await window.evaluate(async (id) => window.studyhub?.document.close(id), scannedId);

    // 혼합 PDF: 네이티브 페이지는 OCR가 덮어쓰지 않고 건너뜀 (중복 매칭 방지)
    await window.evaluate(async (id) => window.studyhub?.document.ocrRun(id), mixedId);
    await waitOcrCondition((s) => s.done >= 2 && s.running === 0 && s.pending === 0, '혼합 PDF OCR 완료');
    const nativeSearch = await searchContent('네이티브');
    report(
      nativeSearch && nativeSearch.items.filter((i) => i.name === 'mixed.pdf').length === 1,
      '혼합 PDF 네이티브 텍스트가 정확히 1건만 검색됨 (OCR 중복/덮어쓰기 없음)',
    );
    const mixedOcrSearch = await searchContent('markerocr');
    report(
      mixedOcrSearch && mixedOcrSearch.items.some((i) => i.name === 'mixed.pdf'),
      '혼합 PDF의 스캔 페이지만 OCR 텍스트로 검색됨',
    );

    // 이미지 OCR
    await window.evaluate(async (id) => window.studyhub?.document.ocrRun(id), imageId);
    await waitOcrCondition((s) => s.done >= 3 && s.running === 0 && s.pending === 0, '이미지 PNG OCR 완료');
    const imageSearch = await searchContent('스캔이미지');
    report(
      imageSearch && imageSearch.items.some((i) => i.name === 'scan-image.png'),
      '이미지 OCR 텍스트 본문 검색됨',
    );

    // 읽기 불가 이미지 → 실패 + 오류 목록
    await window.evaluate(async (id) => window.studyhub?.document.ocrRun(id), brokenId);
    const errStatus = await waitOcrCondition((s) => s.failed >= 1 && s.running === 0 && s.pending === 0, '읽기 불가 이미지 OCR 실패 기록', 90000);
    report(
      Boolean(errStatus?.latestErrors.some((e) => e.name === 'broken.png')),
      `OCR 오류 목록에 broken.png 표시 (${JSON.stringify(errStatus?.latestErrors ?? [])})`,
    );

    // 태그 (IPC): 추가 → 태그 필터 검색 → 전체 태그 → 제거
    const tagAdded = await window.evaluate(async (id) => window.studyhub?.document.tagAdd(id, '수학'), scannedId);
    report(tagAdded?.tags.includes('수학'), `태그 추가 (${JSON.stringify(tagAdded?.tags)})`);
    const tagSearch = await searchContent('고유값', '수학');
    report(tagSearch && tagSearch.items.some((i) => i.name === 'scanned-kor.pdf'), '태그 필터가 적용된 본문 검색 (수학)');
    const tagSearchMiss = await searchContent('고유값', '없는태그');
    report(tagSearchMiss && tagSearchMiss.totalCount === 0, '다른 태그 필터는 0건');
    const tagsAll = await window.evaluate(async () => window.studyhub?.document.tagsAll());
    report(tagsAll && tagsAll.items.some((t) => t.tag === '수학' && t.count === 1), `전체 태그 목록 (${JSON.stringify(tagsAll?.items)})`);
    const tagRemoved = await window.evaluate(async (id) => window.studyhub?.document.tagRemove(id, '수학'), scannedId);
    report(tagRemoved && tagRemoved.tags.length === 0, '태그 제거');

    // 북마크 (IPC)
    const bmAdded = await window.evaluate(async (id) => window.studyhub?.document.bookmarkAdd(id, 2, '2페이지'), scannedId);
    report(bmAdded && bmAdded.items.length === 1 && bmAdded.items[0].ordinal === 2, '북마크 추가 (p.2)');
    const bmRemoved = await window.evaluate(async (id) => window.studyhub?.document.bookmarkRemove(id, 2), scannedId);
    report(bmRemoved && bmRemoved.items.length === 0, '북마크 제거');

    // 최근 문서 관리 (IPC)
    const recentBefore = await window.evaluate(async () => window.studyhub?.document.recent());
    report(recentBefore && recentBefore.some((r) => r.name === 'scanned-kor.pdf'), '최근 문서에 스캔 PDF 포함');
    await window.evaluate(async (id) => window.studyhub?.document.recentRemove(id), scannedId);
    const recentAfter = await window.evaluate(async () => window.studyhub?.document.recent());
    report(recentAfter && !recentAfter.some((r) => r.name === 'scanned-kor.pdf'), '최근 문서에서 제거');
    await window.evaluate(async () => window.studyhub?.document.recentClear());
    const recentCleared = await window.evaluate(async () => window.studyhub?.document.recent());
    report(recentCleared && recentCleared.length === 0, '최근 문서 전체 비우기');

    // 자동 정책: 설정을 켜면 새 스캔 PDF만 자동 투입, 이미지는 자동 투입 금지
    await window.evaluate(async () => window.studyhub?.settings.set('ocrAutoEnabled', true));
    await writeFile(join(ocrFixture, 'auto-scan.pdf'), await buildScannedPdf([['자동 OCR 스캔 페이지', '자동스캔 키워드']]));
    await waitOcrCondition((s) => s.done >= 4 && s.running === 0 && s.pending === 0, 'ocrAutoEnabled=true → 새 스캔 PDF 자동 OCR 완료', 150000);
    const autoSearch = await searchContent('자동스캔');
    report(autoSearch && autoSearch.items.some((i) => i.name === 'auto-scan.pdf'), '자동 OCR 결과 본문 검색됨');
    const totalBeforeImage = (await ocrStatus())?.total ?? -1;
    await writeFile(join(ocrFixture, 'auto-image.png'), await buildTextPng(['자동 금지 이미지', 'autoimage금지 키워드']));
    const imgIndexDeadline = Date.now() + 60000;
    let imageIndexed = false;
    while (Date.now() < imgIndexDeadline) {
      const count = await window.evaluate(async () => (await window.studyhub?.index.listRoots())?.[0]?.fileCount ?? 0);
      if (count >= 7) {
        imageIndexed = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    report(imageIndexed, 'auto-image.png 인덱싱됨');
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const totalAfterImage = (await ocrStatus())?.total ?? -1;
    report(totalAfterImage === totalBeforeImage, `이미지 자동 OCR 금지 (작업 수 불변 ${totalBeforeImage} → ${totalAfterImage})`);
    await window.evaluate(async () => window.studyhub?.settings.set('ocrAutoEnabled', false));

    // 자동 OFF 상태에서 새 스캔 PDF 추가 → OCR 작업 0건 유지
    await writeFile(join(ocrFixture, 'gui-scan.pdf'), await buildScannedPdf([['GUI 스캔 페이지', 'gui스캔 키워드']]));
    const guiIndexDeadline = Date.now() + 60000;
    let guiIndexed = false;
    while (Date.now() < guiIndexDeadline) {
      const state = await window.evaluate(async () => {
        const roots = await window.studyhub?.index.listRoots();
        const extraction = await window.studyhub?.document.getStatus();
        return { fileCount: roots?.[0]?.fileCount ?? 0, extraction };
      });
      if (state.fileCount >= 8 && state.extraction && state.extraction.pending === 0 && state.extraction.running === 0) {
        guiIndexed = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    report(guiIndexed, 'gui-scan.pdf 인덱싱 완료');
    const totalAfterGui = (await ocrStatus())?.total ?? -1;
    report(totalAfterGui === totalBeforeImage, `자동 OFF → 새 스캔 PDF도 OCR 작업 없음 (${totalBeforeImage} → ${totalAfterGui})`);

    // ===== GUI E2E: 문서 화면에서 OCR 실행 + 태그 입력 + Ctrl+B 북마크 =====
    const guiScanPath = join(ocrFixture, 'gui-scan.pdf');
    await window
      .getByRole('navigation', { name: '메인 내비게이션' })
      .getByRole('button', { name: '문서', exact: true })
      .click();
    await window.waitForSelector('input[type=file]', { state: 'attached', timeout: 20000 });
    await window.locator('input[type=file]').setInputFiles(guiScanPath);
    await window.waitForFunction((t) => document.querySelector('h1')?.textContent === t, 'gui-scan.pdf', { timeout: 30000 });
    report(true, '문서 화면에서 GUI 스캔 PDF 열림');

    const doneBeforeGui = (await ocrStatus())?.done ?? 0;
    await window.getByRole('button', { name: 'OCR 실행' }).click();
    await waitOcrCondition((s) => s.done > doneBeforeGui && s.running === 0 && s.pending === 0, 'GUI에서 OCR 실행 버튼으로 OCR 완료', 150000);
    const guiSearch = await searchContent('gui스캔');
    report(guiSearch && guiSearch.items.some((i) => i.name === 'gui-scan.pdf'), 'GUI 실행 OCR 결과 본문 검색됨');

    // 태그 입력 (GUI)
    const tagInput = window.locator('input[aria-label="태그"]');
    await tagInput.fill('선형대수');
    await tagInput.press('Enter');
    await window.waitForSelector('text=선형대수', { timeout: 10000 });
    report(true, 'GUI 태그 입력 → 태그 칩 표시');
    // Ctrl+B 북마크 토글 (GUI)
    await window.keyboard.press('Control+b');
    // 북마크 토글은 비동기 IPC 이후에 반영되므로 완료 시점까지 대기한다 (단언은 동일하게 'true' 요구)
    await window
      .waitForFunction(
        () =>
          document
            .querySelector('button[aria-label="이 위치에 북마크 (Ctrl+B)"]')
            ?.getAttribute('aria-pressed') === 'true',
        null,
        { timeout: 10000 },
      )
      .catch(() => undefined);
    const bmPressed = await window.getByRole('button', { name: '이 위치에 북마크 (Ctrl+B)' }).getAttribute('aria-pressed');
    report(bmPressed === 'true', 'Ctrl+B → 현재 위치 북마크 토글 (aria-pressed=true)');
    await window.waitForSelector('text=p.1', { timeout: 10000 });
    report(true, '북마크 칩 표시 (p.1)');
    await window.screenshot({ path: p('-ocr-document-gui.png') });
    console.log(`스크린샷 저장: ${p('-ocr-document-gui.png')}`);

    // 검색 화면 태그 필터/재시작 지속성 검증용: 스캔 PDF에도 동일 태그 부여
    // (GUI 태그 입력은 위에서 gui-scan.pdf에 대해 수행했고, 아래 검색은 고유값=scanned-kor.pdf 기준)
    const tagOnScanned = await window.evaluate(async (id) => window.studyhub?.document.tagAdd(id, '선형대수'), scannedId);
    report(tagOnScanned && tagOnScanned.tags.includes('선형대수'), 'scanned-kor.pdf에 선형대수 태그 추가 (검색 필터/지속성 검증용)');
    // 재시작 후 북마크 유지 검증용: 스캔 PDF에 p.1 북마크 추가 (GUI Ctrl+B 북마크는 gui-scan.pdf에 저장됨)
    const bmOnScanned = await window.evaluate(async (id) => window.studyhub?.document.bookmarkAdd(id, 1, '1페이지 북마크'), scannedId);
    report(Boolean(bmOnScanned && bmOnScanned.items.some((b) => b.ordinal === 1)), 'scanned-kor.pdf에 p.1 북마크 추가 (재시작 지속성 검증용)');

    // 검색 화면: 본문 검색 → 태그 필터 → 결과 더블클릭 → 뷰어 이동
    await window
      .getByRole('navigation', { name: '메인 내비게이션' })
      .getByRole('button', { name: '통합 검색', exact: true })
      .click();
    await window.locator('[aria-label="검색 대상"]').getByText('본문', { exact: true }).click();
    const searchInput = window.locator('input[aria-label="파일 검색"]');
    await searchInput.fill('고유값');
    await window.waitForFunction(
      () => document.querySelector('#search-results-listbox')?.getAttribute('data-result-query') === '고유값',
      null,
      { timeout: 15000 },
    );
    const sectionId = await window.evaluate(async () => {
      const res = await window.studyhub?.document.search({ query: '고유값', limit: 50 });
      return res?.items.find((i) => i.name === 'scanned-kor.pdf')?.sectionId ?? null;
    });
    report(typeof sectionId === 'number', '검색 화면에 OCR 본문 결과 표시');
    await window.waitForSelector(`#search-result-section-${sectionId}`, { timeout: 15000 });
    await window.locator('button[aria-label="태그"]').click();
    await window.getByRole('option', { name: /^선형대수/ }).click();
    await window.waitForTimeout(500);
    const filteredHas = await window.evaluate(
      () => document.querySelector('#search-results-listbox')?.innerText.includes('scanned-kor.pdf') ?? false,
    );
    report(filteredHas, '태그 필터(선형대수) 적용 후에도 OCR 문서 결과 유지');
    await window.screenshot({ path: p('-ocr-search-tag.png') });
    console.log(`스크린샷 저장: ${p('-ocr-search-tag.png')}`);
    await window.locator(`#search-result-section-${sectionId}`).dblclick();
    await window.waitForFunction((t) => document.querySelector('h1')?.textContent === t, 'scanned-kor.pdf', { timeout: 30000 });
    await window.waitForSelector('[data-page-count="2"]', { timeout: 30000 });
    const currentPage = await window.evaluate(() => document.querySelector('[data-page-count]')?.getAttribute('data-current-page'));
    report(currentPage === '1', `OCR 검색 결과 더블클릭 → 스캔 PDF 뷰어 p.1 이동 (현재 페이지: ${currentPage})`);

    await app.close();

    // ===== 재시작 지속성: 같은 userData로 재실행 → OCR/태그/북마크/검색 유지, 루트 삭제 시 정리 =====
    const app2 = await launchWith(userDataDir11, [], { STUDYHUB_TEST_SCAN_ROOT: ocrFixture });
    const window2 = await app2.firstWindow();
    await waitForShell(window2);
    const ocrAfterRestart = await window2.evaluate(async () => window.studyhub?.document.ocrStatus());
    report(
      ocrAfterRestart && ocrAfterRestart.done >= 5 && ocrAfterRestart.failed >= 1,
      `재시작 후 OCR 상태 유지 (${JSON.stringify(ocrAfterRestart)})`,
    );
    const persistedSearch = await window2.evaluate(async () => window.studyhub?.document.search({ query: '고유값', limit: 50 }));
    report(
      persistedSearch && persistedSearch.items.some((i) => i.name === 'scanned-kor.pdf'),
      '재시작 후에도 OCR 본문 검색 가능 (FTS/상태 유지)',
    );
    const scannedId2 = await window2.evaluate(async () => {
      const res = await window.studyhub?.search.query({ query: 'scanned-kor', limit: 50 });
      return res?.items.find((e) => e.name === 'scanned-kor.pdf')?.id ?? null;
    });
    const tags2 = await window2.evaluate(async (id) => window.studyhub?.document.tagsList(id), scannedId2);
    report(tags2 && tags2.tags.includes('선형대수'), `재시작 후 태그 유지 (${JSON.stringify(tags2?.tags)})`);
    const bms2 = await window2.evaluate(async (id) => window.studyhub?.document.bookmarksList(id), scannedId2);
    report(bms2 && bms2.items.length >= 1 && bms2.items.some((b) => b.ordinal === 1), '재시작 후 북마크 유지');
    const autoAfterRestart = await window2.evaluate(async () => (await window.studyhub?.settings.getAll())?.ocrAutoEnabled);
    report(autoAfterRestart === false, '재시작 후 ocrAutoEnabled=false 유지');

    // 루트 삭제 → OCR/태그/북마크/섹션 cascade 정리
    const roots2 = await window2.evaluate(async () => window.studyhub?.index.listRoots());
    for (const root of roots2 ?? []) {
      await window2.evaluate(async (rootId) => window.studyhub?.index.removeRoot(rootId), root.id);
    }
    const purgeDeadline = Date.now() + 15000;
    let purged = false;
    while (Date.now() < purgeDeadline) {
      const st = await window2.evaluate(async () => window.studyhub?.document.ocrStatus());
      if (st && st.total === 0) {
        purged = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    report(purged, '루트 삭제 후 OCR 작업 0건으로 정리');
    const afterPurgeSearch = await window2.evaluate(async () => window.studyhub?.document.search({ query: '고유값', limit: 50 }));
    report(afterPurgeSearch && afterPurgeSearch.totalCount === 0, '루트 삭제 후 본문 검색 결과 0건');
    await app2.close();
  } finally {
    await removeWithRetry(userDataDir11);
    await removeWithRetry(ocrFixture);
  }
}

main()
  .then(() => {
    if (failures.length > 0) {
      console.error(`스모크 테스트 실패 ${failures.length}건:`, failures.join(' | '));
      process.exit(1);
    }
    console.log('스모크 테스트 통과');
  })
  .catch((error) => {
    console.error('스모크 테스트 예외:', error);
    process.exit(1);
  });

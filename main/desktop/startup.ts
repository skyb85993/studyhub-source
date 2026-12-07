/**
 * Windows 로그인 자동 시작 (GOAL-8-1).
 * - Electron의 setLoginItemSettings만 사용한다 (관리자 권한/보안 설정 변경 없음).
 * - 적용 후 실제 OS 등록 상태를 다시 읽어 반환하며, 불일치를 성공으로 보고하지 않는다.
 * - 개발 실행에서는 electron.exe + 앱 경로를 인자로 사용해 현재 프로젝트를 시작한다.
 */
export const STARTUP_MINIMIZED_FLAG = '--startup-minimized';

export type StartupTarget = {
  execPath: string;
  appPath: string;
  isPackaged: boolean;
};

export type LoginItemSettings = {
  openAtLogin: boolean;
  wasOpenedAtLogin?: boolean;
  executableWillLaunchAtLogin?: boolean;
};

export type LoginItemAdapter = {
  set(settings: { openAtLogin: boolean; path: string; args: string[] }): void;
  get(settings: { path: string; args: string[] }): LoginItemSettings;
};

export type StartupApplyResult = {
  ok: boolean;
  /** 실제 OS 상태 (읽기 실패 시 null) */
  actualEnabled: boolean | null;
  error: string | null;
};

export function startupArgs(target: StartupTarget, minimized: boolean): string[] {
  const args = target.isPackaged ? [] : [target.appPath];
  if (minimized) args.push(STARTUP_MINIMIZED_FLAG);
  return args;
}

export function applyStartupRegistration(
  adapter: LoginItemAdapter,
  target: StartupTarget,
  enabled: boolean,
  minimized: boolean,
): StartupApplyResult {
  const args = startupArgs(target, minimized);
  try {
    adapter.set({ openAtLogin: enabled, path: target.execPath, args });
  } catch (error) {
    return {
      ok: false,
      actualEnabled: readActual(adapter, target, args),
      error: error instanceof Error ? error.message : '자동 시작 설정에 실패했습니다.',
    };
  }
  const actual = readActual(adapter, target, args);
  if (actual === null) {
    return { ok: false, actualEnabled: null, error: '자동 시작 상태를 확인하지 못했습니다.' };
  }
  if (actual !== enabled) {
    return {
      ok: false,
      actualEnabled: actual,
      error: 'Windows가 자동 시작 설정을 적용하지 않았습니다.',
    };
  }
  return { ok: true, actualEnabled: actual, error: null };
}

function readActual(
  adapter: LoginItemAdapter,
  target: StartupTarget,
  args: string[],
): boolean | null {
  try {
    const settings = adapter.get({ path: target.execPath, args });
    return Boolean(settings.openAtLogin);
  } catch {
    return null;
  }
}

/** 시작 시 저장된 설정 대신 실제 OS 상태를 신뢰하기 위한 판별 */
export function reconcileStartupSetting(
  adapter: LoginItemAdapter,
  target: StartupTarget,
  minimized: boolean,
  storedEnabled: boolean,
): { enabled: boolean; changed: boolean } {
  const args = startupArgs(target, minimized);
  const actual = readActual(adapter, target, args);
  if (actual === null) return { enabled: storedEnabled, changed: false };
  return { enabled: actual, changed: actual !== storedEnabled };
}

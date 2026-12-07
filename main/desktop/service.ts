/**
 * Windows 통합 서비스 (GOAL-8-1): 트레이/전역 단축키/자동 시작의 실제 상태를 한곳에서 관리한다.
 * - 설정 저장값과 실제 OS 상태를 구분하고, 실패 시 성공으로 보고하지 않는다.
 * - Electron 의존은 어댑터로 주입해 단위 테스트가 가능하다.
 */
import type { StudyHubSettings } from '../../shared/settings';
import { DEFAULT_GLOBAL_SHORTCUT, validateAccelerator } from './accelerator';
import { createTrayManager, type TrayLike, type TrayMenuModel } from './tray';
import {
  applyStartupRegistration,
  reconcileStartupSetting,
  startupArgs,
  type LoginItemAdapter,
  type LoginItemSettings,
  type StartupTarget,
} from './startup';

export type ShortcutAdapter = {
  register(accelerator: string, callback: () => void): boolean;
  unregister(accelerator: string): void;
  isRegistered(accelerator: string): boolean;
};

export type DesktopStatus = {
  trayEnabled: boolean;
  trayActive: boolean;
  closeToTray: boolean;
  startupEnabled: boolean;
  startupRegistered: boolean;
  startupMinimized: boolean;
  wasOpenedAtLogin: boolean;
  globalShortcutEnabled: boolean;
  globalShortcut: string;
  shortcutRegistered: boolean;
  shortcutError: string | null;
  backgroundTasksEnabled: boolean;
};

export type DesktopServiceDeps = {
  getSettings(): StudyHubSettings;
  writeSetting<K extends keyof StudyHubSettings>(key: K, value: StudyHubSettings[K]): void;
  createTray(): TrayLike;
  createTrayMenu(model: TrayMenuModel[]): unknown;
  shortcut: ShortcutAdapter;
  loginItem: LoginItemAdapter & { get(settings: { path: string; args: string[] }): LoginItemSettings };
  startupTarget: StartupTarget;
  onOpen(): void;
  onQuickSearch(): void;
  onQuit(): void;
  log(message: string, error?: unknown): void;
};

export type ShortcutResult = {
  ok: boolean;
  error: string | null;
  status: DesktopStatus;
};

export type DesktopService = {
  initialize(): { startupMinimized: boolean };
  getStatus(): DesktopStatus;
  /** 일반 설정 변경 후 실제 상태를 재적용한다. */
  applySettingChange(key: keyof StudyHubSettings): void;
  setShortcut(input: unknown): ShortcutResult;
  setShortcutEnabled(enabled: boolean): ShortcutResult;
  resetShortcut(): ShortcutResult;
  applyStartup(enabled: boolean, minimized: boolean): { ok: boolean; error: string | null };
  showTray(): boolean;
  destroy(): void;
};

export function createDesktopService(deps: DesktopServiceDeps): DesktopService {
  let shortcutError: string | null = null;
  let activeShortcut: string | null = null;
  let wasOpenedAtLogin = false;

  const tray = createTrayManager({
    createTray: deps.createTray,
    createMenu: deps.createTrayMenu,
    onOpen: deps.onOpen,
    onQuickSearch: deps.onQuickSearch,
    onQuit: deps.onQuit,
    logError: (message, error) => deps.log(message, error),
  });

  const safeIsRegistered = (accelerator: string): boolean => {
    try {
      return deps.shortcut.isRegistered(accelerator);
    } catch {
      return false;
    }
  };

  const unregisterActive = (): void => {
    if (!activeShortcut) return;
    try {
      deps.shortcut.unregister(activeShortcut);
    } catch (error) {
      deps.log('SHORTCUT_UNREGISTER_FAILED', error);
    }
    activeShortcut = null;
  };

  const registerShortcut = (accelerator: string): boolean => {
    unregisterActive();
    try {
      const ok = deps.shortcut.register(accelerator, () => deps.onQuickSearch());
      if (!ok) {
        shortcutError = `${accelerator} 단축키를 등록하지 못했습니다. 다른 프로그램이 사용 중일 수 있습니다.`;
        return false;
      }
      activeShortcut = accelerator;
      shortcutError = null;
      return true;
    } catch (error) {
      shortcutError = error instanceof Error ? error.message : '단축키 등록에 실패했습니다.';
      return false;
    }
  };

  const syncShortcut = (): void => {
    const settings = deps.getSettings();
    if (!settings.globalShortcutEnabled) {
      unregisterActive();
      shortcutError = null;
      return;
    }
    const valid = validateAccelerator(settings.globalShortcut);
    if (!valid.ok) {
      shortcutError = valid.reason;
      unregisterActive();
      return;
    }
    if (activeShortcut === valid.value && safeIsRegistered(valid.value)) return;
    registerShortcut(valid.value);
  };

  const syncTray = (): void => {
    const settings = deps.getSettings();
    if (settings.trayEnabled) {
      tray.ensure();
    } else {
      tray.destroy();
    }
  };

  const startupTarget = deps.startupTarget;

  const applyStartup = (enabled: boolean, minimized: boolean): { ok: boolean; error: string | null } => {
    const result = applyStartupRegistration(deps.loginItem, startupTarget, enabled, minimized);
    if (result.ok) {
      deps.writeSetting('startupEnabled', enabled);
      deps.writeSetting('startupMinimized', minimized);
      return { ok: true, error: null };
    }
    // 실제 OS 상태가 확인되면 설정을 실제값으로 되돌린다 (거짓 성공/거짓 ON 방지).
    if (result.actualEnabled !== null) deps.writeSetting('startupEnabled', result.actualEnabled);
    return { ok: false, error: result.error ?? '자동 시작 설정에 실패했습니다.' };
  };

  const getStatus = (): DesktopStatus => {
    const settings = deps.getSettings();
    let startupRegistered = false;
    try {
      const args = startupArgs(startupTarget, settings.startupMinimized);
      startupRegistered = Boolean(
        deps.loginItem.get({ path: startupTarget.execPath, args }).openAtLogin,
      );
    } catch {
      // 초기값 false를 유지한다.
    }
    const shortcutRegistered =
      settings.globalShortcutEnabled &&
      activeShortcut === settings.globalShortcut &&
      safeIsRegistered(settings.globalShortcut);
    return {
      trayEnabled: settings.trayEnabled,
      trayActive: tray.isActive(),
      closeToTray: settings.closeToTray,
      startupEnabled: settings.startupEnabled,
      startupRegistered,
      startupMinimized: settings.startupMinimized,
      wasOpenedAtLogin,
      globalShortcutEnabled: settings.globalShortcutEnabled,
      globalShortcut: settings.globalShortcut,
      shortcutRegistered,
      shortcutError,
      backgroundTasksEnabled: settings.backgroundTasksEnabled,
    };
  };

  const setShortcut = (input: unknown): ShortcutResult => {
    const valid = validateAccelerator(input);
    if (!valid.ok) {
      return { ok: false, error: valid.reason, status: getStatus() };
    }
    const previous = deps.getSettings().globalShortcut;
    const wasEnabled = deps.getSettings().globalShortcutEnabled;
    if (wasEnabled && activeShortcut === valid.value && safeIsRegistered(valid.value)) {
      deps.writeSetting('globalShortcut', valid.value);
      return { ok: true, error: null, status: getStatus() };
    }
    if (wasEnabled) unregisterActive();
    if (!wasEnabled) shortcutError = null;
    const registered = wasEnabled ? registerShortcut(valid.value) : false;
    if (wasEnabled && !registered) {
      // 실패 사유를 보존한 뒤 기존 단축키를 복구한다. 복구 실패도 상태에 노출된다.
      const failure = shortcutError ?? '단축키를 등록하지 못했습니다.';
      registerShortcut(previous);
      return { ok: false, error: failure, status: getStatus() };
    }
    deps.writeSetting('globalShortcut', valid.value);
    return { ok: true, error: null, status: getStatus() };
  };

  const setShortcutEnabled = (enabled: boolean): ShortcutResult => {
    if (!enabled) {
      unregisterActive();
      deps.writeSetting('globalShortcutEnabled', false);
      shortcutError = null;
      return { ok: true, error: null, status: getStatus() };
    }
    const settings = deps.getSettings();
    const valid = validateAccelerator(settings.globalShortcut);
    if (!valid.ok) {
      deps.writeSetting('globalShortcutEnabled', false);
      return { ok: false, error: valid.reason, status: getStatus() };
    }
    unregisterActive();
    if (!registerShortcut(valid.value)) {
      deps.writeSetting('globalShortcutEnabled', false);
      return {
        ok: false,
        error: shortcutError ?? '단축키를 등록하지 못했습니다.',
        status: getStatus(),
      };
    }
    deps.writeSetting('globalShortcutEnabled', true);
    return { ok: true, error: null, status: getStatus() };
  };

  const initialize = (): { startupMinimized: boolean } => {
    const settings = deps.getSettings();
    try {
      const args = startupArgs(startupTarget, settings.startupMinimized);
      wasOpenedAtLogin = Boolean(
        deps.loginItem.get({ path: startupTarget.execPath, args }).wasOpenedAtLogin,
      );
    } catch (error) {
      deps.log('STARTUP_READ_FAILED', error);
    }
    const reconciled = reconcileStartupSetting(
      deps.loginItem,
      startupTarget,
      settings.startupMinimized,
      settings.startupEnabled,
    );
    if (reconciled.changed) {
      deps.writeSetting('startupEnabled', reconciled.enabled);
      deps.log(
        'STARTUP_RECONCILED',
        `저장된 자동 시작 설정과 실제 OS 상태가 달라 실제값(${reconciled.enabled})으로 갱신했습니다.`,
      );
    }
    syncTray();
    syncShortcut();
    return { startupMinimized: deps.getSettings().startupMinimized };
  };

  return {
    initialize,
    getStatus,
    applySettingChange(key): void {
      if (key === 'trayEnabled' || key === 'closeToTray' || key === 'backgroundTasksEnabled') {
        syncTray();
      }
      if (key === 'globalShortcutEnabled' || key === 'globalShortcut') {
        syncShortcut();
      }
    },
    setShortcut,
    setShortcutEnabled,
    resetShortcut(): ShortcutResult {
      return setShortcut(DEFAULT_GLOBAL_SHORTCUT);
    },
    applyStartup,
    showTray(): boolean {
      return tray.ensure();
    },
    destroy(): void {
      unregisterActive();
      tray.destroy();
      shortcutError = null;
    },
  };
}

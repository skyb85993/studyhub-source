/** GOAL-8-1 Windows 통합 단위 테스트: 단축키 검증/트레이/자동 시작/백그라운드/서비스 상태. */
import { describe, expect, it, vi } from 'vitest';
import { SETTINGS_DEFAULTS, type StudyHubSettings } from '../../shared/settings';
import {
  DEFAULT_GLOBAL_SHORTCUT,
  formatAcceleratorForDisplay,
  validateAccelerator,
} from './accelerator';
import { buildTrayMenuModel, createTrayManager, type TrayLike } from './tray';
import { applyStartupRegistration, reconcileStartupSetting, startupArgs } from './startup';
import {
  createSingleFlight,
  decideBackgroundBehavior,
  shouldBroadcastProgress,
  SYNC_AUTO_RETRY_LIMIT,
} from './background';
import { createDesktopService, type ShortcutAdapter } from './service';

function fakeTray(): TrayLike & { destroyed: boolean } {
  const tray = {
    destroyed: false,
    setToolTip: vi.fn(),
    setContextMenu: vi.fn(),
    destroy: vi.fn(() => {
      tray.destroyed = true;
    }),
    isDestroyed: () => tray.destroyed,
    on: vi.fn(),
  };
  return tray;
}

function shortcutAdapter(conflicts: string[] = []): ShortcutAdapter & { active: Set<string> } {
  const active = new Set<string>();
  return {
    active,
    register(accelerator) {
      if (conflicts.includes(accelerator)) return false;
      active.add(accelerator);
      return true;
    },
    unregister(accelerator) {
      active.delete(accelerator);
    },
    isRegistered(accelerator) {
      return active.has(accelerator);
    },
  };
}

function serviceFixture(overrides: Partial<StudyHubSettings> = {}) {
  let settings: StudyHubSettings = { ...SETTINGS_DEFAULTS, ...overrides };
  const tray = fakeTray();
  const shortcut = shortcutAdapter(['Control+Alt+K']);
  let loginEnabled = false;
  const log = vi.fn();
  const service = createDesktopService({
    getSettings: () => settings,
    writeSetting: (key, value) => {
      settings = { ...settings, [key]: value };
    },
    createTray: () => tray,
    createTrayMenu: () => ({ menu: true }),
    shortcut,
    loginItem: {
      set: (next) => {
        loginEnabled = next.openAtLogin;
      },
      get: () => ({ openAtLogin: loginEnabled, wasOpenedAtLogin: false }),
    },
    startupTarget: { execPath: 'C:\\StudyHub.exe', appPath: 'C:\\app', isPackaged: true },
    onOpen: vi.fn(),
    onQuickSearch: vi.fn(),
    onQuit: vi.fn(),
    log,
  });
  return {
    service,
    tray,
    shortcut,
    log,
    getSettings: () => settings,
    setLoginEnabled: (value: boolean) => {
      loginEnabled = value;
    },
    isLoginEnabled: () => loginEnabled,
  };
}

describe('GOAL-8-1 단축키 검증', () => {
  it('기본값과 정상 조합을 Electron 표기로 정규화한다', () => {
    expect(DEFAULT_GLOBAL_SHORTCUT).toBe('Alt+Space');
    expect(validateAccelerator('alt+space')).toEqual({ ok: true, value: 'Alt+Space' });
    expect(validateAccelerator('Ctrl+Shift+K')).toEqual({ ok: true, value: 'Control+Shift+K' });
    expect(validateAccelerator('Control+Alt+F12')).toEqual({ ok: true, value: 'Control+Alt+F12' });
    expect(validateAccelerator('CommandOrControl+Space')).toEqual({
      ok: true,
      value: 'CommandOrControl+Space',
    });
  });

  it('보조키 없는 단일 키/중복 보조키/미지원 키/빈 값을 거부한다', () => {
    for (const input of ['Space', '', 'Alt+Alt+K', 'Alt+K+J', 'Alt+F25', 'Alt+한글', 'Alt+']) {
      expect(validateAccelerator(input).ok, input).toBe(false);
    }
    expect(validateAccelerator(123 as never).ok).toBe(false);
    expect(validateAccelerator('A'.repeat(70)).ok).toBe(false);
  });

  it('화면 표기는 Ctrl/Space를 한국어 사용자에게 익숙하게 보여준다', () => {
    expect(formatAcceleratorForDisplay('Control+Alt+Space')).toBe('Ctrl+Alt+Space');
  });
});

describe('GOAL-8-1 트레이 메뉴/수명주기', () => {
  it('한국어 메뉴는 열기/빠른 검색/구분선/종료 순서다', () => {
    expect(buildTrayMenuModel()).toEqual([
      { type: 'normal', id: 'open', label: 'StudyHub 열기' },
      { type: 'normal', id: 'quick-search', label: '빠른 검색' },
      { type: 'separator' },
      { type: 'normal', id: 'quit', label: '종료' },
    ]);
  });

  it('ensure는 멱등이고 destroy 후 다시 만들 수 있다', () => {
    const created: Array<ReturnType<typeof fakeTray>> = [];
    const manager = createTrayManager({
      createTray: () => {
        const tray = fakeTray();
        created.push(tray);
        return tray;
      },
      createMenu: () => ({}),
      onOpen: vi.fn(),
      onQuickSearch: vi.fn(),
      onQuit: vi.fn(),
    });
    expect(manager.isActive()).toBe(false);
    expect(manager.ensure()).toBe(true);
    expect(manager.ensure()).toBe(true);
    expect(created).toHaveLength(1);
    expect(created[0].setToolTip).toHaveBeenCalledWith('StudyHub');
    expect(created[0].setContextMenu).toHaveBeenCalled();
    expect(created[0].on).toHaveBeenCalledWith('click', expect.any(Function));
    expect(manager.destroy()).toBe(true);
    expect(manager.destroy()).toBe(false);
    expect(manager.isActive()).toBe(false);
    expect(manager.ensure()).toBe(true);
    expect(created).toHaveLength(2);
  });

  it('생성 실패를 성공으로 보고하지 않는다', () => {
    const logError = vi.fn();
    const manager = createTrayManager({
      createTray: () => {
        throw new Error('icon missing');
      },
      createMenu: () => ({}),
      onOpen: vi.fn(),
      onQuickSearch: vi.fn(),
      onQuit: vi.fn(),
      logError,
    });
    expect(manager.ensure()).toBe(false);
    expect(manager.isActive()).toBe(false);
    expect(logError).toHaveBeenCalledWith('TRAY_CREATE_FAILED', expect.any(Error));
  });
});

describe('GOAL-8-1 자동 시작', () => {
  it('패키징/개발 실행 인자를 구분하고 최소화 플래그를 붙인다', () => {
    const packaged = { execPath: 'C:\\StudyHub.exe', appPath: 'C:\\app', isPackaged: true };
    const dev = { execPath: 'C:\\electron.exe', appPath: 'C:\\repo', isPackaged: false };
    expect(startupArgs(packaged, false)).toEqual([]);
    expect(startupArgs(packaged, true)).toEqual(['--startup-minimized']);
    expect(startupArgs(dev, true)).toEqual(['C:\\repo', '--startup-minimized']);
  });

  it('등록 후 실제 OS 상태가 일치할 때만 성공한다', () => {
    let enabled = false;
    const adapter = {
      set: (next: { openAtLogin: boolean }) => {
        enabled = next.openAtLogin;
      },
      get: () => ({ openAtLogin: enabled }),
    };
    const target = { execPath: 'C:\\StudyHub.exe', appPath: 'C:\\app', isPackaged: true };
    expect(applyStartupRegistration(adapter, target, true, true)).toMatchObject({
      ok: true,
      actualEnabled: true,
    });
    expect(applyStartupRegistration(adapter, target, false, true)).toMatchObject({
      ok: true,
      actualEnabled: false,
    });
  });

  it('OS가 적용하지 않으면 실패로 반환하고 실제값을 유지한다', () => {
    const adapter = {
      set: () => undefined,
      get: () => ({ openAtLogin: false }),
    };
    const result = applyStartupRegistration(
      adapter,
      { execPath: 'C:\\StudyHub.exe', appPath: 'C:\\app', isPackaged: true },
      true,
      false,
    );
    expect(result.ok).toBe(false);
    expect(result.actualEnabled).toBe(false);
    expect(result.error).toContain('적용하지 않았습니다');
  });

  it('저장 설정과 실제 OS 상태가 다르면 실제값으로 조정한다', () => {
    const adapter = { set: () => undefined, get: () => ({ openAtLogin: true }) };
    expect(
      reconcileStartupSetting(
        adapter,
        { execPath: 'C:\\StudyHub.exe', appPath: 'C:\\app', isPackaged: true },
        true,
        false,
      ),
    ).toEqual({ enabled: true, changed: true });
  });
});

describe('GOAL-8-1 백그라운드 정책', () => {
  const base = {
    windowVisible: false,
    indexingRunning: true,
    indexingPausedByUser: false,
    indexingAutoPaused: false,
    online: true,
  };

  it('백그라운드 작업이 꺼져 있고 숨김+스캔 중이면 자동 일시정지한다', () => {
    const decision = decideBackgroundBehavior({ backgroundTasksEnabled: false }, base);
    expect(decision.pauseIndexing).toBe(true);
    expect(decision.reasons[0]).toContain('일시정지');
  });

  it('백그라운드 작업이 켜져 있으면 숨김에서도 계속한다', () => {
    const decision = decideBackgroundBehavior({ backgroundTasksEnabled: true }, base);
    expect(decision.pauseIndexing).toBe(false);
    expect(decision.allowSyncStart).toBe(true);
  });

  it('복원 시 자동 일시정지된 경우에만 재개한다 (사용자 수동 정지는 유지)', () => {
    const auto = decideBackgroundBehavior(
      { backgroundTasksEnabled: false },
      { ...base, windowVisible: true, indexingRunning: false, indexingAutoPaused: true },
    );
    expect(auto.resumeIndexing).toBe(true);
    const manual = decideBackgroundBehavior(
      { backgroundTasksEnabled: false },
      { ...base, windowVisible: true, indexingRunning: false, indexingPausedByUser: true },
    );
    expect(manual.resumeIndexing).toBe(false);
  });

  it('오프라인이면 새 동기화만 막고 로컬 인덱싱은 막지 않는다', () => {
    const decision = decideBackgroundBehavior(
      { backgroundTasksEnabled: true },
      { ...base, online: false },
    );
    expect(decision.allowSyncStart).toBe(false);
    expect(decision.pauseIndexing).toBe(false);
    expect(decision.reasons.join(' ')).toContain('오프라인');
  });

  it('동기화 단일 실행 게이트는 중복 시작을 막고 해제 후 재시작을 허용한다', () => {
    const gate = createSingleFlight();
    const release = gate.tryStart('account-1');
    expect(release).not.toBeNull();
    expect(gate.isRunning('account-1')).toBe(true);
    expect(gate.tryStart('account-1')).toBeNull();
    const other = gate.tryStart('account-2');
    expect(other).not.toBeNull();
    release?.();
    release?.(); // 이중 해제 안전
    expect(gate.isRunning('account-1')).toBe(false);
    expect(gate.tryStart('account-1')).not.toBeNull();
    other?.();
    expect(SYNC_AUTO_RETRY_LIMIT).toBe(0);
  });

  it('숨김 상태에서는 진행률 브로드캐스트를 생략한다', () => {
    expect(shouldBroadcastProgress(true)).toBe(true);
    expect(shouldBroadcastProgress(false)).toBe(false);
  });
});

describe('GOAL-8-1 통합 서비스', () => {
  it('초기화 시 트레이/단축키를 실제로 등록하고 상태에 반영한다', () => {
    const f = serviceFixture();
    f.service.initialize();
    expect(f.tray.destroyed).toBe(false);
    expect(f.shortcut.active.has('Alt+Space')).toBe(true);
    const status = f.service.getStatus();
    expect(status.trayActive).toBe(true);
    expect(status.shortcutRegistered).toBe(true);
    expect(status.globalShortcut).toBe('Alt+Space');
  });

  it('충돌하는 단축키로 변경하면 기존 단축키를 유지하고 실패를 반환한다', () => {
    const f = serviceFixture();
    f.service.initialize();
    const result = f.service.setShortcut('Control+Alt+K');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('등록하지 못했습니다');
    expect(f.shortcut.active.has('Alt+Space')).toBe(true);
    expect(f.getSettings().globalShortcut).toBe('Alt+Space');
    expect(f.service.getStatus().shortcutRegistered).toBe(true);
  });

  it('정상 변경/기본값 복원/끄기가 실제 등록 상태와 일치한다', () => {
    const f = serviceFixture();
    f.service.initialize();
    const changed = f.service.setShortcut('Control+Shift+Space');
    expect(changed.ok).toBe(true);
    expect(f.getSettings().globalShortcut).toBe('Control+Shift+Space');
    expect(f.shortcut.active.has('Control+Shift+Space')).toBe(true);
    expect(f.shortcut.active.has('Alt+Space')).toBe(false);
    const reset = f.service.resetShortcut();
    expect(reset.ok).toBe(true);
    expect(f.getSettings().globalShortcut).toBe('Alt+Space');
    const off = f.service.setShortcutEnabled(false);
    expect(off.ok).toBe(true);
    expect(f.getSettings().globalShortcutEnabled).toBe(false);
    expect(f.shortcut.active.size).toBe(0);
    expect(f.service.getStatus().shortcutRegistered).toBe(false);
  });

  it('등록 실패 시 단축키 사용 설정을 켜진 채로 두지 않는다', () => {
    const f = serviceFixture({ globalShortcutEnabled: false, globalShortcut: 'Control+Alt+K' });
    f.service.initialize();
    const enabled = f.service.setShortcutEnabled(true);
    expect(enabled.ok).toBe(false);
    expect(f.getSettings().globalShortcutEnabled).toBe(false);
    expect(f.shortcut.active.size).toBe(0);
  });

  it('트레이 끄기는 인스턴스를 제거하고, 자동 시작은 실제 OS 상태를 반영한다', () => {
    const f = serviceFixture();
    f.service.initialize();
    f.service.applySettingChange('trayEnabled');
    expect(f.service.getStatus().trayActive).toBe(true);
    // 설정을 끄고 재적용
    (f.getSettings() as StudyHubSettings).trayEnabled = false;
    f.service.applySettingChange('trayEnabled');
    expect(f.service.getStatus().trayActive).toBe(false);

    const applied = f.service.applyStartup(true, true);
    expect(applied.ok).toBe(true);
    expect(f.isLoginEnabled()).toBe(true);
    expect(f.service.getStatus().startupRegistered).toBe(true);
    expect(f.getSettings().startupMinimized).toBe(true);
    const disabled = f.service.applyStartup(false, true);
    expect(disabled.ok).toBe(true);
    expect(f.service.getStatus().startupRegistered).toBe(false);
  });

  it('종료 시 단축키/트레이를 해제한다', () => {
    const f = serviceFixture();
    f.service.initialize();
    f.service.destroy();
    expect(f.shortcut.active.size).toBe(0);
    expect(f.tray.destroyed).toBe(true);
    expect(f.service.getStatus().trayActive).toBe(false);
  });
});

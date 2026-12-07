import { describe, it, expect } from 'vitest';
import {
  isPersistedWorkspace,
  isThemePreference,
  isWindowBounds,
  parseStudyHubSettings,
  SETTINGS_DEFAULTS,
  MAX_TABS_PER_PANE,
} from './settings';

const validWorkspace = {
  sidebarCollapsed: false,
  split: true,
  activePane: 1 as const,
  divider: 0.5,
  recentClosed: ['notes' as const],
  paneOne: { tabs: [{ id: 'a', route: 'dashboard' as const }], activeTabId: 'a' },
  paneTwo: {
    tabs: [
      { id: 'b', route: 'notes' as const, title: '제목' },
      { id: 'c', route: 'settings' as const },
    ],
    activeTabId: 'b',
  },
};

describe('shared/settings 계약', () => {
  it('유효한 workspace를 승인한다', () => {
    expect(isPersistedWorkspace(validWorkspace)).toBe(true);
  });

  it('범위를 벗어난 divider/라우트/activePane을 거부한다', () => {
    expect(isPersistedWorkspace({ ...validWorkspace, divider: 0.9 })).toBe(false);
    expect(isPersistedWorkspace({ ...validWorkspace, activePane: 2 })).toBe(false);
    expect(
      isPersistedWorkspace({
        ...validWorkspace,
        paneOne: { tabs: [{ id: 'a', route: 'evil' }], activeTabId: 'a' },
      }),
    ).toBe(false);
  });

  it('중복 탭 id와 없는 activeTabId를 거부한다', () => {
    expect(
      isPersistedWorkspace({
        ...validWorkspace,
        paneOne: {
          tabs: [
            { id: 'a', route: 'dashboard' },
            { id: 'a', route: 'notes' },
          ],
          activeTabId: 'a',
        },
      }),
    ).toBe(false);
    expect(
      isPersistedWorkspace({ ...validWorkspace, paneOne: { tabs: [{ id: 'a', route: 'notes' }], activeTabId: 'zzz' } }),
    ).toBe(false);
  });

  it('탭 수 상한을 강제한다', () => {
    const many = Array.from({ length: MAX_TABS_PER_PANE + 1 }, (_, i) => ({
      id: `t${i}`,
      route: 'notes' as const,
    }));
    expect(
      isPersistedWorkspace({
        ...validWorkspace,
        paneOne: { tabs: many, activeTabId: 't0' },
      }),
    ).toBe(false);
  });

  it('테마 선호 검증', () => {
    expect(isThemePreference('dark')).toBe(true);
    expect(isThemePreference('blue')).toBe(false);
    expect(isThemePreference(1)).toBe(false);
  });

  it('parseStudyHubSettings는 무효값을 기본값으로 대체한다', () => {
    expect(parseStudyHubSettings(null)).toEqual(SETTINGS_DEFAULTS);
    expect(parseStudyHubSettings({ theme: 'solarized' }).theme).toBe('system');
    expect(parseStudyHubSettings({ workspace: { broken: true } }).workspace).toBeNull();
    expect(parseStudyHubSettings({ theme: 'light', onboardingDone: true })).toMatchObject({
      theme: 'light',
      onboardingDone: true,
    });
  });

  it('Windows 통합 기본값은 트레이 ON/자동 시작 OFF/Alt+Space다', () => {
    expect(SETTINGS_DEFAULTS).toMatchObject({
      trayEnabled: true,
      closeToTray: true,
      startupEnabled: false,
      startupMinimized: true,
      globalShortcutEnabled: true,
      globalShortcut: 'Alt+Space',
      backgroundTasksEnabled: true,
    });
    expect(
      parseStudyHubSettings({
        trayEnabled: false,
        closeToTray: false,
        startupEnabled: true,
        startupMinimized: false,
        globalShortcutEnabled: false,
        globalShortcut: 'Control+Shift+Space',
        backgroundTasksEnabled: false,
      }),
    ).toMatchObject({
      trayEnabled: false,
      closeToTray: false,
      startupEnabled: true,
      startupMinimized: false,
      globalShortcutEnabled: false,
      globalShortcut: 'Control+Shift+Space',
      backgroundTasksEnabled: false,
    });
    expect(parseStudyHubSettings({ globalShortcut: 'not-valid' }).globalShortcut).toBe('Alt+Space');
  });

  it('창 위치는 모니터/DPI 메타데이터를 선택적으로 허용하되 범위를 검증한다', () => {
    const base = { x: 0, y: 0, width: 1280, height: 800, maximized: false };
    expect(isWindowBounds(base)).toBe(true);
    expect(isWindowBounds({ ...base, displayId: 2057034331, scaleFactor: 1.5 })).toBe(true);
    expect(isWindowBounds({ ...base, scaleFactor: 10 })).toBe(false);
    expect(isWindowBounds({ ...base, displayId: 1.5 })).toBe(false);
  });
});

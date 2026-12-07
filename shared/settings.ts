/**
 * 영속 설정 계약 (Main ↔ Preload ↔ Renderer 공용).
 * 값은 SQLite settings 테이블에 JSON으로 저장되며, 이 파일은 외부 런타임 의존성 없이 동작해야 한다.
 * 주의: 렌더러는 이 파일의 타입/검증 함수만 사용하고, DB 접근은 절대 불가하다.
 */
import { isUuid } from './account';

export const THEME_PREFERENCES = ['dark', 'light', 'system'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const UPDATE_CHANNELS = ['stable', 'beta', 'dev'] as const;
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];

export const ROUTE_IDS = [
  'dashboard',
  'search',
  'documents',
  'tasks',
  'exams',
  'calendar',
  'notes',
  'mistakes',
  'ai',
  'account',
  'settings',
] as const;
export type RouteId = (typeof ROUTE_IDS)[number];

export type PersistedTab = {
  id: string;
  route: RouteId;
  title?: string;
};

export type PersistedPane = {
  tabs: PersistedTab[];
  activeTabId: string | null;
};

export type PersistedWorkspace = {
  sidebarCollapsed: boolean;
  split: boolean;
  activePane: 0 | 1;
  /** 분할선 위치 (0.3 ~ 0.7) */
  divider: number;
  /** 최근 닫은 라우트 (Ctrl+Shift+T용, 최대 MAX_RECENT_CLOSED개) */
  recentClosed: RouteId[];
  paneOne: PersistedPane;
  paneTwo: PersistedPane;
};

export type WindowBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
  /** 마지막으로 창이 있던 디스플레이 ID (멀티모니터 복원 참고용, 없어도 안전) */
  displayId?: number;
  /** 해당 디스플레이의 DPI 배율 (해상도/DPI 변경 감지 참고용) */
  scaleFactor?: number;
};

/** 렌더러가 읽고 쓸 수 있는 설정 키 */
export const RENDERER_SETTING_KEYS = ['theme', 'onboardingDone', 'workspace', 'ocrAutoEnabled', 'onedriveHydrationEnabled', 'notificationsEnabled', 'notificationQuietHoursEnabled', 'notificationQuietHoursStart', 'notificationQuietHoursEnd', 'microsoftClientId', 'microsoftTenantId', 'googleClientId', 'aiLocalOnly', 'aiAllowLan', 'aiEmbeddingModel', 'trayEnabled', 'closeToTray', 'startupEnabled', 'startupMinimized', 'globalShortcutEnabled', 'globalShortcut', 'backgroundTasksEnabled', 'dashboardLayout', 'motionReducedEnabled', 'updateChannel', 'autoUpdateEnabled', 'updateCheckOnStartup', 'cloudDeviceId', 'cloudSyncAiOptIn'] as const;
export type RendererSettingKey = (typeof RENDERER_SETTING_KEYS)[number];

/** 앱 설정 전체 (DB의 settings 테이블 내용을 검증해 합성한 결과) */
export type StudyHubSettings = {
  theme: ThemePreference;
  /** 인앱 '모션 줄이기' 옵션 (SPEC-A11Y-004). 시스템 설정과 OR로 적용된다 */
  motionReducedEnabled: boolean;
  /** 업데이트 릴리스 채널 (RC-UX-01). 공개 피드는 아직 비활성. */
  updateChannel: UpdateChannel;
  /** 자동 업데이트 사용 여부. 기본 OFF — 사용자가 명시적으로 켜야 한다. */
  autoUpdateEnabled: boolean;
  updateCheckOnStartup: boolean;
  /** 이 기기의 UUID (ACCOUNT-01). 멀티디바이스 sync 식별자 */
  cloudDeviceId: string;
  /** AI 채팅/첨부를 클라우드 동기화에 포함할지(기본 OFF) */
  cloudSyncAiOptIn: boolean;
  onboardingDone: boolean;
  /** null이면 아직 저장된 워크스페이스 상태가 없음 (기본 레이아웃 사용) */
  workspace: PersistedWorkspace | null;
  /** 자동 백업(주 1회) 여부. D-04: 기본 켜짐, SPEC-SET-007에서 해제 가능 */
  /** 로컬 OCR 자동 실행 여부. 기본 꺼짐 — 명시적으로 켜야 스캔 PDF가 자동 OCR 대기열에 들어간다 (GOAL-4-3) */
  ocrAutoEnabled: boolean;
  /** OneDrive 온라인 전용 파일 자동 하이드레이션 여부. 기본 꺼짐 — 명시적 동의 필요 (UX-07) */
  onedriveHydrationEnabled: boolean;
  /** 로컬 리마인더 Windows 알림 여부. 기본 켜짐 (GOAL-5-2) */
  notificationsEnabled: boolean;
  /** 방해 금지 시간 사용 여부 (GOAL-8-2) */
  notificationQuietHoursEnabled: boolean;
  /** 방해 금지 시작 시각 (HH:MM, 24시간) */
  notificationQuietHoursStart: string;
  /** 방해 금지 종료 시각 (HH:MM, 24시간) */
  notificationQuietHoursEnd: string;
  /** 사용자가 직접 발급한 Entra 앱의 Client ID(공개 식별자, 비밀 아님). GOAL-6-2 */
  microsoftClientId: string;
  /** 테넌트 ID. 'common'(기본)은 개인+조직 계정 모두 허용 */
  microsoftTenantId: string;
  /** 사용자가 직접 만든 Google Cloud OAuth 클라이언트 ID(공개 식별자, 비밀 아님) */
  googleClientId: string;
  /** 로컬 전용 모드: 켜져 있으면 원격 AI endpoint 호출을 모두 차단한다. 기본 ON */
  aiLocalOnly: boolean;
  /** LAN(사설 IP) endpoint 명시 승인. 기본 OFF — 켜지 않으면 LAN 호출도 차단 */
  aiAllowLan: boolean;
  /** 다국어 임베딩 모델 ID(D-05). 자동 다운로드 없이 사용자가 지정한 provider에서만 사용 */
  aiEmbeddingModel: string;
  /** 시스템 트레이 아이콘 표시 여부 (GOAL-8-1) */
  trayEnabled: boolean;
  /** 창 닫기를 종료 대신 트레이로 숨기기. 명시적 종료는 트레이 메뉴에서만 가능 */
  closeToTray: boolean;
  /** Windows 로그인 시 자동 시작. 기본 OFF */
  startupEnabled: boolean;
  /** 자동 시작 시 최소화된 상태로 실행 */
  startupMinimized: boolean;
  /** 전역 단축키 사용 여부 */
  globalShortcutEnabled: boolean;
  /** 전역 빠른 검색 단축키(Electron Accelerator 형식) */
  globalShortcut: string;
  /** 트레이 중에서도 인덱싱/동기화 등 승인된 백그라운드 작업 계속 */
  backgroundTasksEnabled: boolean;
  /** 대시보드 위젯 표시/순서/크기 (JSON, GOAL-8-2) */
  dashboardLayout: string;
  /** Main 전용: 창 위치/크기 (렌더러 노출 불필요) */
  windowBounds: WindowBounds | null;
  /** Main 전용: 마지막 자동 백업 시각 ISO 문자열 */
};

export const SETTINGS_DEFAULTS: StudyHubSettings = {
  theme: 'system',
  motionReducedEnabled: false,
  updateChannel: 'stable',
  autoUpdateEnabled: false,
  updateCheckOnStartup: false,
  cloudDeviceId: '',
  cloudSyncAiOptIn: false,
  onboardingDone: false,
  workspace: null,
  ocrAutoEnabled: false,
  onedriveHydrationEnabled: false,
  notificationsEnabled: true,
  notificationQuietHoursEnabled: false,
  notificationQuietHoursStart: '22:00',
  notificationQuietHoursEnd: '07:00',
  microsoftClientId: '',
  microsoftTenantId: 'common',
  googleClientId: '',
  aiLocalOnly: true,
  aiAllowLan: false,
  aiEmbeddingModel: 'bge-m3',
  trayEnabled: true,
  closeToTray: true,
  startupEnabled: false,
  startupMinimized: true,
  globalShortcutEnabled: true,
  globalShortcut: 'Alt+Space',
  backgroundTasksEnabled: true,
  dashboardLayout: '{}',
  windowBounds: null,
};

export const MAX_TABS_PER_PANE = 50;
export const MAX_TAB_ID_LENGTH = 100;
export const MAX_TAB_TITLE_LENGTH = 200;
export const MAX_RECENT_CLOSED = 10;
export const DIVIDER_MIN = 0.3;
export const DIVIDER_MAX = 0.7;
export const MIN_WINDOW_WIDTH = 200;
export const MIN_WINDOW_HEIGHT = 200;
export const MAX_WINDOW_WIDTH = 10000;
export const MAX_WINDOW_HEIGHT = 10000;

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === 'string' && (THEME_PREFERENCES as readonly string[]).includes(value);
}

export function isRouteId(value: unknown): value is RouteId {
  return typeof value === 'string' && (ROUTE_IDS as readonly string[]).includes(value);
}

export function isPersistedTab(value: unknown): value is PersistedTab {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || record.id.length === 0 || record.id.length > MAX_TAB_ID_LENGTH) {
    return false;
  }
  if (!isRouteId(record.route)) return false;
  if (
    record.title !== undefined &&
    (typeof record.title !== 'string' || record.title.length > MAX_TAB_TITLE_LENGTH)
  ) {
    return false;
  }
  return true;
}

export function isPersistedPane(value: unknown): value is PersistedPane {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.tabs) || record.tabs.length > MAX_TABS_PER_PANE) return false;
  if (!record.tabs.every(isPersistedTab)) return false;
  const ids = new Set<string>();
  for (const tab of record.tabs) {
    if (ids.has(tab.id)) return false; // 중복 id 거부
    ids.add(tab.id);
  }
  if (
    record.activeTabId !== null &&
    (typeof record.activeTabId !== 'string' || !ids.has(record.activeTabId))
  ) {
    return false;
  }
  return true;
}

export function isPersistedWorkspace(value: unknown): value is PersistedWorkspace {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.sidebarCollapsed !== 'boolean') return false;
  if (typeof record.split !== 'boolean') return false;
  if (record.activePane !== 0 && record.activePane !== 1) return false;
  const divider = record.divider;
  if (typeof divider !== 'number' || Number.isNaN(divider)) return false;
  if (divider < DIVIDER_MIN || divider > DIVIDER_MAX) return false;
  if (!Array.isArray(record.recentClosed)) return false;
  if (record.recentClosed.length > MAX_RECENT_CLOSED) return false;
  if (!record.recentClosed.every(isRouteId)) return false;
  if (!isPersistedPane(record.paneOne) || !isPersistedPane(record.paneTwo)) return false;
  return true;
}

export function isISODateString(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 40) return false;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed);
}

export function isWindowBounds(value: unknown): value is WindowBounds {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const { x, y, width, height, maximized } = record;
  for (const n of [x, y, width, height]) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return false;
  }
  if (typeof width !== 'number' || typeof height !== 'number') return false;
  if (width < MIN_WINDOW_WIDTH || width > MAX_WINDOW_WIDTH) return false;
  if (height < MIN_WINDOW_HEIGHT || height > MAX_WINDOW_HEIGHT) return false;
  if (Math.abs(x as number) > MAX_WINDOW_WIDTH * 4 || Math.abs(y as number) > MAX_WINDOW_HEIGHT * 4) {
    return false;
  }
  if (typeof maximized !== 'boolean') return false;
  if (record.displayId !== undefined) {
    if (typeof record.displayId !== 'number' || !Number.isSafeInteger(record.displayId)) return false;
  }
  if (record.scaleFactor !== undefined) {
    if (
      typeof record.scaleFactor !== 'number' ||
      !Number.isFinite(record.scaleFactor) ||
      record.scaleFactor < 0.5 ||
      record.scaleFactor > 4
    ) {
      return false;
    }
  }
  return true;
}

export type RendererSettingValueMap = {
  theme: ThemePreference;
  motionReducedEnabled: boolean;
  updateChannel: UpdateChannel;
  autoUpdateEnabled: boolean;
  updateCheckOnStartup: boolean;
  /** 이 기기의 UUID (ACCOUNT-01). 멀티디바이스 sync 식별자 */
  cloudDeviceId: string;
  /** AI 채팅/첨부를 클라우드 동기화에 포함할지(기본 OFF) */
  cloudSyncAiOptIn: boolean;
  onboardingDone: boolean;
  workspace: PersistedWorkspace | null;
  ocrAutoEnabled: boolean;
  onedriveHydrationEnabled: boolean;
  notificationsEnabled: boolean;
  notificationQuietHoursEnabled: boolean;
  notificationQuietHoursStart: string;
  notificationQuietHoursEnd: string;
  dashboardLayout: string;
  microsoftClientId: string;
  microsoftTenantId: string;
  googleClientId: string;
  aiLocalOnly: boolean;
  aiAllowLan: boolean;
  aiEmbeddingModel: string;
  trayEnabled: boolean;
  closeToTray: boolean;
  startupEnabled: boolean;
  startupMinimized: boolean;
  globalShortcutEnabled: boolean;
  globalShortcut: string;
  backgroundTasksEnabled: boolean;
};

/** 설정의 키별 런타임 검증 (Main의 settings 저장 경로와 IPC 페이로드 양쪽에서 사용) */
export function isRendererSettingValue<K extends RendererSettingKey>(
  key: K,
  value: unknown,
): value is RendererSettingValueMap[K] {
  switch (key) {
    case 'theme':
      return isThemePreference(value);
    case 'motionReducedEnabled':
    case 'autoUpdateEnabled':
    case 'updateCheckOnStartup':
      return typeof value === 'boolean';
    case 'updateChannel':
      return UPDATE_CHANNELS.includes(value as UpdateChannel);
    case 'cloudDeviceId':
      return typeof value === 'string' && (value === '' || isUuid(value));
    case 'cloudSyncAiOptIn':
      return typeof value === 'boolean';
    case 'onboardingDone':
      return typeof value === 'boolean';
    case 'workspace':
      // null(저장 상태 초기화)도 허용한다.
      return value === null || isPersistedWorkspace(value);
    case 'ocrAutoEnabled':
    case 'onedriveHydrationEnabled':
    case 'notificationsEnabled':
    case 'notificationQuietHoursEnabled':
    case 'aiLocalOnly':
    case 'aiAllowLan':
    case 'trayEnabled':
    case 'closeToTray':
    case 'startupEnabled':
    case 'startupMinimized':
    case 'globalShortcutEnabled':
    case 'backgroundTasksEnabled':
      return typeof value === 'boolean';
    case 'notificationQuietHoursStart':
    case 'notificationQuietHoursEnd':
      return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
    case 'dashboardLayout':
      return typeof value === 'string' && value.length <= 20000;
    case 'globalShortcut':
      // 형식의 최종 검증은 Main의 단축키 서비스가 수행한다. 여기서는 IPC 경계의 기본 제약만 둔다.
      return typeof value === 'string' && value.length > 0 && value.length <= 64 && value.includes('+');
    case 'aiEmbeddingModel':
      return typeof value === 'string' && value.length > 0 && value.length <= 300 && /^[A-Za-z0-9._:/-]+$/.test(value);
    case 'microsoftClientId':
      return typeof value === 'string' && value.length <= 200 && /^[A-Za-z0-9._-]*$/.test(value);
    case 'microsoftTenantId':
    case 'googleClientId':
      return typeof value === 'string' && value.length <= 300 && /^[A-Za-z0-9._-]*$/.test(value);
    default:
      return false;
  }
}

export function isRendererSettingKey(value: unknown): value is RendererSettingKey {
  return (
    typeof value === 'string' &&
    (RENDERER_SETTING_KEYS as readonly string[]).includes(value)
  );
}

/** DB에서 읽은 부분 값을 기본값과 병합하고 키별로 검증한다 (무효값은 기본값으로 대체) */
export function parseStudyHubSettings(value: unknown): StudyHubSettings {
  const source =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    theme: isThemePreference(source.theme) ? source.theme : SETTINGS_DEFAULTS.theme,
    motionReducedEnabled: isRendererSettingValue('motionReducedEnabled', source.motionReducedEnabled)
      ? source.motionReducedEnabled : SETTINGS_DEFAULTS.motionReducedEnabled,
    updateChannel: isRendererSettingValue('updateChannel', source.updateChannel)
      ? source.updateChannel : SETTINGS_DEFAULTS.updateChannel,
    autoUpdateEnabled: isRendererSettingValue('autoUpdateEnabled', source.autoUpdateEnabled)
      ? source.autoUpdateEnabled : SETTINGS_DEFAULTS.autoUpdateEnabled,
    updateCheckOnStartup: isRendererSettingValue('updateCheckOnStartup', source.updateCheckOnStartup)
      ? source.updateCheckOnStartup : SETTINGS_DEFAULTS.updateCheckOnStartup,
    cloudDeviceId: isRendererSettingValue('cloudDeviceId', source.cloudDeviceId)
      ? source.cloudDeviceId : SETTINGS_DEFAULTS.cloudDeviceId,
    cloudSyncAiOptIn: isRendererSettingValue('cloudSyncAiOptIn', source.cloudSyncAiOptIn)
      ? source.cloudSyncAiOptIn : SETTINGS_DEFAULTS.cloudSyncAiOptIn,
    onboardingDone:
      typeof source.onboardingDone === 'boolean' ? source.onboardingDone : SETTINGS_DEFAULTS.onboardingDone,
    workspace: isPersistedWorkspace(source.workspace) ? source.workspace : null,
    ocrAutoEnabled:
      typeof source.ocrAutoEnabled === 'boolean' ? source.ocrAutoEnabled : SETTINGS_DEFAULTS.ocrAutoEnabled,
    onedriveHydrationEnabled:
      typeof source.onedriveHydrationEnabled === 'boolean' ? source.onedriveHydrationEnabled : SETTINGS_DEFAULTS.onedriveHydrationEnabled,
    notificationsEnabled:
      typeof source.notificationsEnabled === 'boolean' ? source.notificationsEnabled : SETTINGS_DEFAULTS.notificationsEnabled,
    notificationQuietHoursEnabled:
      typeof source.notificationQuietHoursEnabled === 'boolean' ? source.notificationQuietHoursEnabled : SETTINGS_DEFAULTS.notificationQuietHoursEnabled,
    notificationQuietHoursStart: isRendererSettingValue('notificationQuietHoursStart', source.notificationQuietHoursStart)
      ? source.notificationQuietHoursStart : SETTINGS_DEFAULTS.notificationQuietHoursStart,
    notificationQuietHoursEnd: isRendererSettingValue('notificationQuietHoursEnd', source.notificationQuietHoursEnd)
      ? source.notificationQuietHoursEnd : SETTINGS_DEFAULTS.notificationQuietHoursEnd,
    microsoftClientId: isRendererSettingValue('microsoftClientId', source.microsoftClientId)
      ? source.microsoftClientId : SETTINGS_DEFAULTS.microsoftClientId,
    microsoftTenantId: isRendererSettingValue('microsoftTenantId', source.microsoftTenantId)
      ? source.microsoftTenantId : SETTINGS_DEFAULTS.microsoftTenantId,
    googleClientId: isRendererSettingValue('googleClientId', source.googleClientId)
      ? source.googleClientId : SETTINGS_DEFAULTS.googleClientId,
    aiLocalOnly: typeof source.aiLocalOnly === 'boolean' ? source.aiLocalOnly : SETTINGS_DEFAULTS.aiLocalOnly,
    aiAllowLan: typeof source.aiAllowLan === 'boolean' ? source.aiAllowLan : SETTINGS_DEFAULTS.aiAllowLan,
    aiEmbeddingModel: isRendererSettingValue('aiEmbeddingModel', source.aiEmbeddingModel)
      ? source.aiEmbeddingModel : SETTINGS_DEFAULTS.aiEmbeddingModel,
    trayEnabled:
      typeof source.trayEnabled === 'boolean' ? source.trayEnabled : SETTINGS_DEFAULTS.trayEnabled,
    closeToTray:
      typeof source.closeToTray === 'boolean' ? source.closeToTray : SETTINGS_DEFAULTS.closeToTray,
    startupEnabled:
      typeof source.startupEnabled === 'boolean' ? source.startupEnabled : SETTINGS_DEFAULTS.startupEnabled,
    startupMinimized:
      typeof source.startupMinimized === 'boolean' ? source.startupMinimized : SETTINGS_DEFAULTS.startupMinimized,
    globalShortcutEnabled:
      typeof source.globalShortcutEnabled === 'boolean' ? source.globalShortcutEnabled : SETTINGS_DEFAULTS.globalShortcutEnabled,
    globalShortcut: isRendererSettingValue('globalShortcut', source.globalShortcut)
      ? source.globalShortcut : SETTINGS_DEFAULTS.globalShortcut,
    backgroundTasksEnabled:
      typeof source.backgroundTasksEnabled === 'boolean' ? source.backgroundTasksEnabled : SETTINGS_DEFAULTS.backgroundTasksEnabled,
    dashboardLayout: isRendererSettingValue('dashboardLayout', source.dashboardLayout)
      ? source.dashboardLayout : SETTINGS_DEFAULTS.dashboardLayout,
    windowBounds: isWindowBounds(source.windowBounds) ? source.windowBounds : null,
  };
}

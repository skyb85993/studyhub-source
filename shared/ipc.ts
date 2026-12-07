/**
 * Main ↔ Preload ↔ Renderer 공용 IPC 계약.
 * 렌더러에는 이 계약에 정의된 채널/타입만 노출한다.
 * 주의: preload는 샌드박스에서 실행되므로 이 파일은 외부 런타임 의존성 없이 동작해야 한다.
 */

import type { CloudConfigStatus } from './account';
export type { CloudConfigStatus, AccountAuthStatus, CloudConflict, CloudSyncState, SyncPreview, SyncResult } from './account';
export type { AccountExport, CloudDevice, CloudProfile, LocalAccount } from './account';
export { isAccountAuthStatus, isCloudConflict, isCloudDevice, isCloudProfile, isCloudSyncState, isSyncPreview, isSyncResult } from './account';
import type { AccountAuthStatus, AccountExport, CloudConflict, CloudDevice, CloudProfile, CloudSyncState, LocalAccount, SyncPreview, SyncResult } from './account';

import type {
  Course,
  Exam,
  ExamPrepItem,
  ExamScope,
  Lecture,
  Material,
  Subtask,
  Task,
  TaskPriority,
  TaskRecurrence,
  TaskStatus,
  Term,
  TrashedItems,
  CalendarEvent,
  Note,
  NoteFolder,
  NoteSearchResult,
  Mistake,
  MistakeAttachment,
  EntityKind,
  EntityLink,
  CourseProgress,
} from './learn';
import type { DashboardSnapshot } from './dashboard';
import type {
  AIProviderConfig, AIProviderConnection, AIModel, ChatSession, ChatMessage, ChatStreamEvent,
} from './ai';
import type { RagSearchResult, RagStatus, RagProgress } from './rag';
import type { AgentResult, ApprovalRequest, ToolDefinition, AgentAuditEntry } from './agent';
import type { StudyPlan, QuestionSet, MistakeAnalysis, ImageAnalysis, WorkflowResult, LearningEvent } from './learning';
import type {
  OAuthStartResult, ProviderId, SyncAccount, SyncConflict, SyncProgress, SyncOperation,
  CloudFolder, CloudDownloadResult, CloudStorageUsage, GmailFilters, GmailMessageBody, GoogleCalendarInfo,
} from './sync';
import {
  isPersistedWorkspace,
  isISODateString,
  isRendererSettingKey,
  isRendererSettingValue,
  isThemePreference,
  parseStudyHubSettings,
  type RendererSettingKey,
  type RendererSettingValueMap,
  type StudyHubSettings,
  type ThemePreference,
} from './settings';

export const IpcChannels = {
  /** 앱/런타임 기본 정보 요청 (인자 없음) */
  appGetInfo: 'app:get-info',
  /** 창 최소화 */
  windowMinimize: 'window:minimize',
  /** 창 최대화 ↔ 복원 토글 */
  windowToggleMaximize: 'window:toggle-maximize',
  /** 창 닫기 */
  windowClose: 'window:close',
  /** 현재 최대화 상태 조회 */
  windowIsMaximized: 'window:is-maximized',
  /** 최대화 상태 변경 푸시 (Main → Renderer) */
  windowMaximizedChanged: 'window:maximized-changed',
  /** 전역 단축키로 빠른 검색을 열었음을 알리는 푸시 (Main → Renderer, GOAL-8-1) */
  quickSearchFocus: 'search:quick-focus',
  /** 빠른 검색 세션 종료 (Esc=숨김, 결과 열기=유지) */
  quickSearchDismiss: 'search:quick-dismiss',
  /** Windows 통합 실제 상태 조회 (트레이/단축키/자동 시작) */
  systemGetStatus: 'system:get-status',
  /** 전역 단축키 변경 (충돌 시 기존 유지) */
  systemSetShortcut: 'system:set-shortcut',
  /** 전역 단축키 사용 On/Off (등록 실패 시 꺼짐 유지) */
  systemSetShortcutEnabled: 'system:set-shortcut-enabled',
  /** 전역 단축키 기본값(Alt+Space)으로 복원 */
  systemResetShortcut: 'system:reset-shortcut',
  /** 앱 설정 전체 조회 (검증된 StudyHubSettings) */
  settingsGetAll: 'settings:get-all',
  /** 앱 설정 단일 키 저장 */
  settingsSet: 'settings:set',
  /** localStorage에만 있던 레거시 값을 DB로 1회 이관 (멱등) */
  settingsMigrateLegacy: 'settings:migrate-legacy',
  /** 직전 세션의 비정상 종료 여부 조회 */
  appGetLastExit: 'app:get-last-exit',
  /** 복구 배너 확인(acknowledge) — 재표시 방지 */
  appAckRecovery: 'app:ack-recovery',
  /** 폴더 선택 다이얼로그 → 루트 추가 + 스캔 시작 */
  indexPickFolder: 'index:pick-folder',
  /** 인덱싱 루트 목록 */
  indexListRoots: 'index:list-roots',
  /** 인덱싱 루트 제거 (파일 인덱스도 함께 삭제) */
  indexRemoveRoot: 'index:remove-root',
  /** 루트 재인덱싱 */
  indexRescanRoot: 'index:rescan-root',
  /** 진행 중 스캔 일시정지 */
  indexPause: 'index:pause',
  /** 일시정지된 스캔 재개 */
  indexResume: 'index:resume',
  /** 진행 중 스캔 취소 (기록된 항목은 유지) */
  indexCancel: 'index:cancel',
  /** 현재 인덱싱 작업 상태 조회 */
  indexGetStatus: 'index:get-status',
  /** 인덱싱 진행 상태 푸시 (Main → Renderer) */
  indexProgress: 'index:progress',
  /** 파일 인덱스 검색 (파일명/경로, FTS5) */
  searchQuery: 'search:query',
  /** 인덱스된 파일을 기본 앱으로 열기 (온라인 전용 파일은 경고 후 진행) */
  searchOpenFile: 'search:open-file',
  /** 인덱스된 파일을 파일 탐색기에서 보기 */
  searchRevealFile: 'search:reveal-file',
  /** 인덱스된 파일의 전체 경로를 클립보드에 복사 */
  searchCopyPath: 'search:copy-path',
  /** 최근 검색어 목록 (최신순, 최대 20개) */
  searchHistoryList: 'search:history-list',
  /** 검색어 이력에 1건 기록 (렌더러는 Enter/실행 시점에만 호출) */
  searchHistoryRecord: 'search:history-record',
  /** 검색 이력 전체 삭제 */
  searchHistoryClear: 'search:history-clear',
  /** 즐겨찾기 목록 (검색어/폴더/파일) */
  searchFavoritesList: 'search:favorites-list',
  /** 즐겨찾기 토글 (있으면 해제, 없으면 추가) */
  searchFavoritesToggle: 'search:favorites-toggle',
  /** 문서 본문 추출 상태 */
  documentGetStatus: 'document:get-status',
  /** 진행 중인 본문 추출 취소 */
  documentCancel: 'document:cancel',
  /** 하이드레이션 동의 후 이전 실패 건 재시도 */
  documentRetryHydration: 'document:retry-hydration',
  /** 본문 추출 진행 상태 푸시 (Main → Renderer) */
  documentProgress: 'document:progress',
  /** 문서 본문 검색 (페이지/슬라이드/행 위치만 반환) */
  documentSearch: 'document:search',
  /** 문서 뷰어 열기 (fileId 또는 OS 드래그 경로) */
  documentViewerOpen: 'document:viewer-open',
  documentViewerOpenPath: 'document:viewer-open-path',
  /** 인증된 파일의 제한 범위 읽기 (최대 1MiB) */
  documentReadRange: 'document:read-range',
  /** 추출된 섹션 목록 (미리보기) */
  documentSections: 'document:sections',
  /** 최근 문서 목록 */
  documentRecent: 'document:recent',
  /** 문서 인쇄 (현재 뷰어 콘텐츠) */
  documentPrint: 'document:print',
  /** 뷰어 리소스/인증 상태 해제 */
  documentClose: 'document:close',
  /** 선택적 로컬 OCR 명시적 실행 (GOAL-4-3) */
  documentOcrRun: 'document:ocr-run',
  /** 진행 중 OCR 취소 */
  documentOcrCancel: 'document:ocr-cancel',

  /** 대시보드 실데이터 스냅샷 (읽기 전용, GOAL-5-4) */
  dashboardGet: 'dashboard:get',
  /** AI provider/채팅 단일 진입점 (GOAL-7-1) */
  aiInvoke: 'ai:invoke',
  /** AI 스트리밍 진행 푸시 (Main → Renderer) */
  aiProgress: 'ai:progress',
  /** 에이전트 내비게이션/화면 갱신 푸시 (Main → Renderer, GOAL-7-4) */
  agentNavigate: 'agent:navigate',
  agentRefresh: 'agent:refresh',
  /** 연동 프레임워크 단일 진입점 (GOAL-6-1). op 화이트리스트 + 입력 envelope 검증. */
  syncInvoke: 'sync:invoke',
  /** 연동 진행 상태 푸시 (Main → Renderer) */
  syncProgress: 'sync:progress',
  /** 실제 provider OAuth 완료(토큰 교환/저장 성공) 푸시 (Main → Renderer) */
  syncOAuthComplete: 'sync:oauth-complete',
  /** 학습 관리 단일 진입점 (GOAL-5-1). op 화이트리스트 + 서비스 계층 입력 검증. */
  learnInvoke: 'learn:invoke',
  /** 리마인더 알림 클릭 시 화면 이동 (Main → Renderer, GOAL-5-2) */
  reminderNavigate: 'reminder:navigate',
  /** OCR 작업 상태 조회 */
  documentOcrStatus: 'document:ocr-status',
  /** OCR 진행 상태 푸시 (Main → Renderer) */
  documentOcrProgress: 'document:ocr-progress',
  /** 파일 태그 목록 */
  documentTagsList: 'document:tags-list',
  /** 전체 태그 목록 (검색 필터용) */
  documentTagsAll: 'document:tags-all',
  /** 태그 추가 */
  documentTagAdd: 'document:tag-add',
  /** 태그 제거 */
  documentTagRemove: 'document:tag-remove',
  /** 파일 북마크 목록 */
  documentBookmarksList: 'document:bookmarks-list',
  /** 북마크 추가/수정 (같은 ordinal이면 라벨 갱신) */
  documentBookmarkAdd: 'document:bookmark-add',
  /** 북마크 제거 */
  documentBookmarkRemove: 'document:bookmark-remove',
  /** 최근 문서 항목 제거 */
  documentRecentRemove: 'document:recent-remove',
  /** 최근 문서 전체 비우기 */
  documentRecentClear: 'document:recent-clear',
  /** 업데이트 상태 조회/확인/다운로드/설치 (GOAL-10-1) */
  updateStatus: 'update:status',
  updateCheck: 'update:check',
  updateDownload: 'update:download',
  updateInstall: 'update:install',
  updateRestart: 'update:restart',
  /** Main → Renderer 업데이트 상태/진행 push */
  updateEvent: 'update:event',
  /** 계정/클라우드 설정 상태 (ACCOUNT-01). 비밀값은 절대 반환하지 않는다 */
  accountStatus: 'account:status',
  accountDeviceId: 'account:device-id',
  accountSignIn: 'account:sign-in',
  accountCallback: 'account:callback',
  accountCancel: 'account:cancel',
  accountIdentity: 'account:identity',
  accountRefresh: 'account:refresh',
  accountLogout: 'account:logout',
  accountEvent: 'account:event',
  accountSyncStatus: 'account:sync-status',
  accountSyncPreview: 'account:sync-preview',
  accountSync: 'account:sync',
  accountImport: 'account:sync-import',
  accountPause: 'account:sync-pause',
  accountConflicts: 'account:sync-conflicts',
  accountResolveConflict: 'account:sync-resolve',
  accountDevices: 'account:devices',
  accountRenameDevice: 'account:device-rename',
  accountRevokeDevice: 'account:device-revoke',
  accountProfile: 'account:profile',
  accountSaveProfile: 'account:profile-save',
  accountExport: 'account:export',
  accountDelete: 'account:delete',
  accountConfirmation: 'account:confirmation',
  accountAccounts: 'account:accounts',
  accountSwitch: 'account:switch',
} as const;

export type UpdateState =
  | 'disabled' | 'idle' | 'checking' | 'available'
  | 'not-available' | 'downloading' | 'downloaded' | 'error';

export type UpdateStatus = {
  state: UpdateState;
  version: string | null;
  percent: number | null;
  message: string;
  /** 공개 피드의 릴리스 노트(신뢰되지 않는 텍스트 — 렌더러가 텍스트로만 표시) */
  notes: string | null;
};

export function isUpdateStatus(value: unknown): value is UpdateStatus {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  const states: UpdateState[] = ['disabled', 'idle', 'checking', 'available', 'not-available', 'downloading', 'downloaded', 'error'];
  return states.includes(r.state as UpdateState)
    && (r.version === null || typeof r.version === 'string')
    && (r.percent === null || typeof r.percent === 'number')
    && typeof r.message === 'string'
    && (r.notes === null || typeof r.notes === 'string');
}

export type IpcChannel = (typeof IpcChannels)[keyof typeof IpcChannels];

/** 렌더러에 반환되는 앱 정보 */
export type AppInfo = {
  appName: string;
  appVersion: string;
  electron: string;
  chrome: string;
  node: string;
  arch: string;
  platform: string;
  osRelease: string;
};

const APP_INFO_KEYS = [
  'appName',
  'appVersion',
  'electron',
  'chrome',
  'node',
  'arch',
  'platform',
  'osRelease',
] as const;

/** 런타임 타입 가드 (외부 라이브러리 없이 검증) */
export function isAppInfo(value: unknown): value is AppInfo {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return APP_INFO_KEYS.every((key) => {
    const v = record[key];
    return typeof v === 'string' && v.length > 0;
  });
}

/** 직렬화 후 검증 — 계약 위반 응답은 폐기 */
export function parseAppInfo(value: unknown): AppInfo {
  if (!isAppInfo(value)) {
    throw new Error('IPC 응답이 AppInfo 계약을 만족하지 않습니다.');
  }
  // 여분의 키를 제거하고 계약 키만 복사해 반환한다.
  const record = value as Record<string, unknown>;
  const parsed = {} as Record<(typeof APP_INFO_KEYS)[number], string>;
  for (const key of APP_INFO_KEYS) {
    parsed[key] = record[key] as string;
  }
  return parsed;
}

export type WindowMaximizedChangedPayload = {
  isMaximized: boolean;
};

export type ReminderNavigatePayload = {
  route: 'tasks' | 'exams' | 'calendar';
};

export function isReminderNavigatePayload(value: unknown): value is ReminderNavigatePayload {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return record.route === 'tasks' || record.route === 'exams' || record.route === 'calendar';
}

/** Windows 통합 실제 상태 (GOAL-8-1). 저장값이 아니라 Main이 OS에서 확인한 결과를 포함한다. */
export type SystemStatus = {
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
  windowVisible: boolean;
  indexingStatus: 'idle' | 'scanning' | 'paused' | 'cancelling';
  indexingPaused: boolean;
};

export function isSystemStatus(value: unknown): value is SystemStatus {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  const booleans = [
    'trayEnabled', 'trayActive', 'closeToTray', 'startupEnabled', 'startupRegistered',
    'startupMinimized', 'wasOpenedAtLogin', 'globalShortcutEnabled', 'shortcutRegistered',
    'backgroundTasksEnabled', 'windowVisible', 'indexingPaused',
  ];
  if (!booleans.every((key) => typeof record[key] === 'boolean')) return false;
  if (typeof record.globalShortcut !== 'string' || record.globalShortcut.length > 64) return false;
  if (record.shortcutError !== null && (typeof record.shortcutError !== 'string' || record.shortcutError.length > 300)) {
    return false;
  }
  return ['idle', 'scanning', 'paused', 'cancelling'].includes(String(record.indexingStatus));
}

export type SystemShortcutResult = {
  ok: boolean;
  error: string | null;
  status: SystemStatus;
};

export function parseSystemShortcutResult(value: unknown): SystemShortcutResult {
  if (typeof value !== 'object' || value === null) {
    throw new Error('IPC 응답이 SystemShortcutResult 계약을 만족하지 않습니다.');
  }
  const record = value as Record<string, unknown>;
  if (typeof record.ok !== 'boolean') {
    throw new Error('IPC 응답이 SystemShortcutResult 계약을 만족하지 않습니다.');
  }
  if (record.error !== null && (typeof record.error !== 'string' || record.error.length > 300)) {
    throw new Error('IPC 응답이 SystemShortcutResult 계약을 만족하지 않습니다.');
  }
  if (!isSystemStatus(record.status)) {
    throw new Error('IPC 응답이 SystemStatus 계약을 만족하지 않습니다.');
  }
  return { ok: record.ok, error: record.error, status: record.status };
}

/** 전역 단축키 변경 요청 검증 (형식 상세 검증은 Main 서비스가 수행) */
export function parseShortcutPayload(value: unknown): { accelerator: string } {
  if (typeof value !== 'object' || value === null) {
    throw new Error('단축키 요청이 객체가 아닙니다.');
  }
  const record = value as Record<string, unknown>;
  if (typeof record.accelerator !== 'string') {
    throw new Error('단축키가 문자열이 아닙니다.');
  }
  const accelerator = record.accelerator.trim();
  if (accelerator.length === 0 || accelerator.length > 64 || !accelerator.includes('+')) {
    throw new Error('단축키 형식이 올바르지 않습니다.');
  }
  return { accelerator };
}

export function parseShortcutEnabledPayload(value: unknown): { enabled: boolean } {
  if (typeof value !== 'object' || value === null) {
    throw new Error('단축키 사용 설정 요청이 객체가 아닙니다.');
  }
  const record = value as Record<string, unknown>;
  if (typeof record.enabled !== 'boolean') {
    throw new Error('단축키 사용 설정이 boolean이 아닙니다.');
  }
  return { enabled: record.enabled };
}

/** Esc(숨김)와 결과 열기(유지)를 구분한다 */
export function parseQuickSearchDismissPayload(value: unknown): { mode: 'hide' | 'stay' } {
  if (typeof value !== 'object' || value === null) {
    throw new Error('빠른 검색 종료 요청이 객체가 아닙니다.');
  }
  const record = value as Record<string, unknown>;
  if (record.mode !== 'hide' && record.mode !== 'stay') {
    throw new Error('빠른 검색 종료 모드가 올바르지 않습니다.');
  }
  return { mode: record.mode };
}

/** 백업 목록 항목 (Main이 파일 시스템에서 만들어 반환) */
export type BackupEntry = {
  /** 백업 디렉터리 내 파일명 (경로 구분자 미포함) */
  fileName: string;
  sizeBytes: number;
  /** ISO 8601 생성 시각 */
  createdAt: string;
};

export function isBackupEntry(value: unknown): value is BackupEntry {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (
    typeof record.fileName !== 'string' ||
    !isSafeBackupFileName(record.fileName) ||
    typeof record.sizeBytes !== 'number' ||
    !Number.isFinite(record.sizeBytes) ||
    record.sizeBytes < 0 ||
    typeof record.createdAt !== 'string' ||
    Number.isNaN(Date.parse(record.createdAt))
  ) {
    return false;
  }
  return true;
}

export function parseBackupEntry(value: unknown): BackupEntry {
  if (!isBackupEntry(value)) {
    throw new Error('IPC 응답이 BackupEntry 계약을 만족하지 않습니다.');
  }
  return { fileName: value.fileName, sizeBytes: value.sizeBytes, createdAt: value.createdAt };
}

export function parseBackupList(value: unknown): BackupEntry[] {
  if (!Array.isArray(value) || value.length > 100) {
    throw new Error('IPC 응답이 BackupEntry[] 계약을 만족하지 않습니다.');
  }
  return value.map(parseBackupEntry);
}

/** 백업 파일명은 경로 구분자/상위 탐색 없이 단순 파일명이어야 한다 */
export function isSafeBackupFileName(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 100) return false;
  if (value.includes('/') || value.includes('\\') || value.includes('..')) return false;
  return /^[A-Za-z0-9._-]+\.db$/.test(value);
}

export function parseSettingsSetPayload(value: unknown): {
  key: RendererSettingKey;
  value: RendererSettingValueMap[RendererSettingKey];
} {
  if (typeof value !== 'object' || value === null) {
    throw new Error('settings:set 페이로드가 객체가 아닙니다.');
  }
  const record = value as Record<string, unknown>;
  if (!isRendererSettingKey(record.key)) {
    throw new Error('허용되지 않은 설정 키입니다.');
  }
  if (!isRendererSettingValue(record.key, record.value)) {
    throw new Error('설정 값이 계약을 만족하지 않습니다.');
  }
  return { key: record.key, value: record.value as RendererSettingValueMap[RendererSettingKey] };
}

export type LegacyMigrationInput = {
  theme?: ThemePreference;
  onboardingDone?: boolean;
};

export function parseLegacyMigrationInput(value: unknown): LegacyMigrationInput {
  if (typeof value !== 'object' || value === null) return {};
  const record = value as Record<string, unknown>;
  const parsed: LegacyMigrationInput = {};
  if (record.theme !== undefined && isThemePreference(record.theme)) {
    parsed.theme = record.theme;
  }
  if (typeof record.onboardingDone === 'boolean') {
    parsed.onboardingDone = record.onboardingDone;
  }
  return parsed;
}

export type LegacyMigrationResult = {
  migrated: string[];
};

export function parseLegacyMigrationResult(value: unknown): LegacyMigrationResult {
  if (typeof value !== 'object' || value === null) {
    throw new Error('IPC 응답이 LegacyMigrationResult 계약을 만족하지 않습니다.');
  }
  const record = value as Record<string, unknown>;
  const migrated = record.migrated;
  if (!Array.isArray(migrated) || !migrated.every((k) => typeof k === 'string')) {
    throw new Error('IPC 응답이 LegacyMigrationResult 계약을 만족하지 않습니다.');
  }
  return { migrated: migrated as string[] };
}

export { parseStudyHubSettings, isPersistedWorkspace };
export type { StudyHubSettings, ThemePreference };

export type LastExitPayload = {
  abnormal: boolean;
  at?: string;
};

export function isLastExitPayload(value: unknown): value is LastExitPayload {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.abnormal !== 'boolean') return false;
  if (record.at !== undefined && typeof record.at !== 'string') return false;
  return true;
}

export type IndexedRootDto = {
  id: string;
  path: string;
  displayName: string;
  status: 'idle' | 'scanning' | 'paused' | 'interrupted' | 'error';
  addedAt: string;
  lastScannedAt: string | null;
  fileCount: number;
  totalBytes: number;
  errorCount: number;
  skippedCount: number;
};

const ROOT_STATUSES = ['idle', 'scanning', 'paused', 'interrupted', 'error'] as const;
const ROOT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

export function isIndexedRootDto(value: unknown): value is IndexedRootDto {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || !ROOT_ID_RE.test(record.id)) return false;
  if (typeof record.path !== 'string' || record.path.length === 0 || record.path.length > 500) return false;
  if (typeof record.displayName !== 'string' || record.displayName.length === 0 || record.displayName.length > 300) {
    return false;
  }
  if (!ROOT_STATUSES.includes(record.status as (typeof ROOT_STATUSES)[number])) return false;
  if (typeof record.addedAt !== 'string' || Number.isNaN(Date.parse(record.addedAt))) return false;
  if (
    record.lastScannedAt !== null &&
    (typeof record.lastScannedAt !== 'string' || Number.isNaN(Date.parse(record.lastScannedAt)))
  ) {
    return false;
  }
  for (const key of ['fileCount', 'totalBytes', 'errorCount', 'skippedCount'] as const) {
    const n = record[key];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return false;
  }
  return true;
}

export function parseIndexedRootList(value: unknown): IndexedRootDto[] {
  if (!Array.isArray(value) || value.length > 200) {
    throw new Error('IPC 응답이 IndexedRootDto[] 계약을 만족하지 않습니다.');
  }
  return value.map((entry) => {
    if (!isIndexedRootDto(entry)) {
      throw new Error('IPC 응답이 IndexedRootDto[] 계약을 만족하지 않습니다.');
    }
    return entry;
  });
}

export function parseRootIdPayload(value: unknown): { rootId: string } {
  if (typeof value !== 'object' || value === null) {
    throw new Error('rootId 페이로드가 객체가 아닙니다.');
  }
  const rootId = (value as Record<string, unknown>).rootId;
  if (typeof rootId !== 'string' || !ROOT_ID_RE.test(rootId)) {
    throw new Error('rootId가 올바르지 않습니다.');
  }
  return { rootId };
}

export type IndexJobStatus = {
  status: 'idle' | 'scanning' | 'paused' | 'cancelling';
  rootId: string | null;
  processedFiles: number;
  totalBytes: number;
  filesPerSecond: number;
  errorCount: number;
  skippedCount: number;
};

const JOB_STATUSES = ['idle', 'scanning', 'paused', 'cancelling'] as const;

export function isIndexJobStatus(value: unknown): value is IndexJobStatus {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (!JOB_STATUSES.includes(record.status as (typeof JOB_STATUSES)[number])) return false;
  if (record.rootId !== null && typeof record.rootId !== 'string') return false;
  for (const key of ['processedFiles', 'totalBytes', 'filesPerSecond', 'errorCount', 'skippedCount'] as const) {
    const n = record[key];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return false;
  }
  return true;
}

export function isWindowMaximizedChangedPayload(
  value: unknown,
): value is WindowMaximizedChangedPayload {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.isMaximized === 'boolean';
}

// ---------- 검색 (GOAL-3-2) ----------

export const SEARCH_KINDS = ['document', 'image', 'other'] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];
export const SEARCH_SORTS = ['relevance', 'name', 'mtime', 'size'] as const;
export type SearchSort = (typeof SEARCH_SORTS)[number];
export const SEARCH_PERIODS = ['all', 'today', 'week', 'month', 'year'] as const;
export type SearchPeriod = (typeof SEARCH_PERIODS)[number];

/** 렌더러에 반환되는 검색 결과 항목. 경로/파일명의 표기 철자는 디스크 원문을 유지한다. */
export type SearchResultItem = {
  id: number;
  name: string;
  path: string;
  dirPath: string;
  ext: string;
  kind: SearchKind;
  size: number;
  mtimeMs: number;
  rootId: string;
  status: 'ok' | 'error';
  matchedIn: 'name' | 'path';
};

export type SearchResponse = {
  items: SearchResultItem[];
  /** 필터까지 적용한 전체 결과 수 (현재 페이지 기준이 아님) */
  totalCount: number;
  offset: number;
  limit: number;
  hasMore: boolean;
};

export type SearchRequest = {
  query: string;
  kind?: SearchKind;
  ext?: string;
  period?: SearchPeriod;
  rootId?: string;
  sort?: SearchSort;
  limit?: number;
  offset?: number;
};

export const SEARCH_MAX_QUERY_LENGTH = 200;
export const SEARCH_MAX_LIMIT = 50;
export const SEARCH_DEFAULT_LIMIT = 30;
export const SEARCH_MAX_OFFSET = 99_999;
const SEARCH_EXT_RE = /^\.[a-z0-9]{1,10}$/i;

/** 검색 요청 페이로드를 검증한다. 잘못된 값은 예외를 던진다 (렌더러는 이미 검증했지만 Main이 신뢰하지 않음). */
export function parseSearchRequestPayload(value: unknown): SearchRequest {
  if (typeof value !== 'object' || value === null) {
    throw new Error('search:query 페이로드가 객체가 아닙니다.');
  }
  const record = value as Record<string, unknown>;
  const rawQuery = record.query;
  if (typeof rawQuery !== 'string') {
    throw new Error('검색어가 문자열이 아닙니다.');
  }
  const query = rawQuery.trim();
  if (query.length > SEARCH_MAX_QUERY_LENGTH) {
    throw new Error(`검색어는 ${SEARCH_MAX_QUERY_LENGTH}자 이하여야 합니다.`);
  }
  const parsed: SearchRequest = { query };
  if (record.kind !== undefined) {
    if (typeof record.kind !== 'string' || !SEARCH_KINDS.includes(record.kind as SearchKind)) {
      throw new Error('허용되지 않은 종류 필터입니다.');
    }
    parsed.kind = record.kind as SearchKind;
  }
  if (record.ext !== undefined) {
    if (typeof record.ext !== 'string' || !SEARCH_EXT_RE.test(record.ext.trim())) {
      throw new Error('확장자 필터가 올바르지 않습니다. (예: .pdf)');
    }
    parsed.ext = record.ext.trim().toLowerCase();
  }
  if (record.period !== undefined) {
    if (
      typeof record.period !== 'string' ||
      !SEARCH_PERIODS.includes(record.period as SearchPeriod)
    ) {
      throw new Error('허용되지 않은 기간 필터입니다.');
    }
    parsed.period = record.period as SearchPeriod;
  }
  if (record.rootId !== undefined) {
    if (typeof record.rootId !== 'string' || !ROOT_ID_RE.test(record.rootId)) {
      throw new Error('rootId가 올바르지 않습니다.');
    }
    parsed.rootId = record.rootId;
  }
  if (record.sort !== undefined) {
    if (typeof record.sort !== 'string' || !SEARCH_SORTS.includes(record.sort as SearchSort)) {
      throw new Error('허용되지 않은 정렬입니다.');
    }
    parsed.sort = record.sort as SearchSort;
  }
  if (record.limit !== undefined) {
    const limit = record.limit;
    if (
      typeof limit !== 'number' ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > SEARCH_MAX_LIMIT
    ) {
      throw new Error(`limit은 1~${SEARCH_MAX_LIMIT} 사이의 정수여야 합니다.`);
    }
    parsed.limit = limit;
  }
  if (record.offset !== undefined) {
    const offset = record.offset;
    if (
      typeof offset !== 'number' ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset > SEARCH_MAX_OFFSET
    ) {
      throw new Error(`offset은 0~${SEARCH_MAX_OFFSET} 사이의 정수여야 합니다.`);
    }
    parsed.offset = offset;
  }
  return parsed;
}

/** NTFS 확장 경로를 포함한 최대 경로 길이. 인덱싱/DTO/즐겨찾기가 같은 상한을 사용한다. */
export const SEARCH_PATH_MAX = 32_767;

export function isSearchResultItem(value: unknown): value is SearchResultItem {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'number' || !Number.isSafeInteger(record.id) || record.id < 1) return false;
  if (typeof record.name !== 'string' || record.name.length === 0 || record.name.length > 500) return false;
  if (typeof record.path !== 'string' || record.path.length === 0 || record.path.length > SEARCH_PATH_MAX) return false;
  if (typeof record.dirPath !== 'string' || record.dirPath.length > SEARCH_PATH_MAX) return false;
  if (typeof record.ext !== 'string' || record.ext.length > 50) return false;
  if (typeof record.kind !== 'string' || !SEARCH_KINDS.includes(record.kind as SearchKind)) return false;
  for (const key of ['size', 'mtimeMs'] as const) {
    const n = record[key];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return false;
  }
  if (typeof record.rootId !== 'string' || !ROOT_ID_RE.test(record.rootId)) return false;
  if (record.status !== 'ok' && record.status !== 'error') return false;
  if (record.matchedIn !== 'name' && record.matchedIn !== 'path') return false;
  return true;
}

export function parseSearchResponse(value: unknown): SearchResponse {
  if (typeof value !== 'object' || value === null) {
    throw new Error('IPC 응답이 SearchResponse 계약을 만족하지 않습니다.');
  }
  const record = value as Record<string, unknown>;
  const items = record.items;
  if (!Array.isArray(items) || items.length > SEARCH_MAX_LIMIT) {
    throw new Error('IPC 응답이 SearchResultItem[] 계약을 만족하지 않습니다.');
  }
  if (!items.every(isSearchResultItem)) {
    throw new Error('IPC 응답이 SearchResultItem[] 계약을 만족하지 않습니다.');
  }
  const totalCount = record.totalCount;
  const offset = record.offset;
  const limit = record.limit;
  const hasMore = record.hasMore;
  if (
    typeof totalCount !== 'number' ||
    !Number.isSafeInteger(totalCount) ||
    totalCount < 0 ||
    typeof offset !== 'number' ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    typeof limit !== 'number' ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > SEARCH_MAX_LIMIT ||
    typeof hasMore !== 'boolean'
  ) {
    throw new Error('IPC 응답이 SearchResponse 계약을 만족하지 않습니다.');
  }
  return { items: items as SearchResultItem[], totalCount, offset, limit, hasMore };
}

/** fileId 기반 액션(열기/폴더 보기/경로 복사) 페이로드 */
export function parseFileIdPayload(value: unknown): { fileId: number } {
  if (typeof value !== 'object' || value === null) {
    throw new Error('fileId 페이로드가 객체가 아닙니다.');
  }
  const fileId = (value as Record<string, unknown>).fileId;
  if (
    typeof fileId !== 'number' ||
    !Number.isSafeInteger(fileId) ||
    fileId < 1 ||
    fileId > Number.MAX_SAFE_INTEGER
  ) {
    throw new Error('fileId가 올바르지 않습니다.');
  }
  return { fileId };
}

export type FileActionResponse = {
  ok: boolean;
  /** 실패/취소 사유 (사용자에게 보여 줄 한국어 문구) */
  reason?: string;
};

export function isFileActionResponse(value: unknown): value is FileActionResponse {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.ok !== 'boolean') return false;
  if (record.reason !== undefined && (typeof record.reason !== 'string' || record.reason.length > 300)) {
    return false;
  }
  return true;
}

export type SearchHistoryEntry = {
  query: string;
  searchedAt: string;
};

export type SearchHistoryResponse = {
  entries: SearchHistoryEntry[];
};

export function parseHistoryRecordPayload(value: unknown): { query: string } {
  if (typeof value !== 'object' || value === null) {
    throw new Error('search:history-record 페이로드가 객체가 아닙니다.');
  }
  const raw = (value as Record<string, unknown>).query;
  if (typeof raw !== 'string') {
    throw new Error('검색어가 문자열이 아닙니다.');
  }
  const query = raw.trim();
  if (query.length === 0 || query.length > SEARCH_MAX_QUERY_LENGTH) {
    throw new Error(`검색어는 1~${SEARCH_MAX_QUERY_LENGTH}자여야 합니다.`);
  }
  return { query };
}

export function parseHistoryList(value: unknown, maxEntries = 20): SearchHistoryResponse {
  if (typeof value !== 'object' || value === null) {
    throw new Error('IPC 응답이 SearchHistoryResponse 계약을 만족하지 않습니다.');
  }
  const entries = (value as Record<string, unknown>).entries;
  if (!Array.isArray(entries) || entries.length > maxEntries) {
    throw new Error('IPC 응답이 SearchHistoryResponse 계약을 만족하지 않습니다.');
  }
  const parsed: SearchHistoryEntry[] = [];
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) {
      throw new Error('IPC 응답이 SearchHistoryResponse 계약을 만족하지 않습니다.');
    }
    const record = entry as Record<string, unknown>;
    if (
      typeof record.query !== 'string' ||
      record.query.length === 0 ||
      record.query.length > SEARCH_MAX_QUERY_LENGTH ||
      typeof record.searchedAt !== 'string' ||
      Number.isNaN(Date.parse(record.searchedAt))
    ) {
      throw new Error('IPC 응답이 SearchHistoryResponse 계약을 만족하지 않습니다.');
    }
    parsed.push({ query: record.query, searchedAt: record.searchedAt });
  }
  return { entries: parsed };
}

export type FavoriteFolderEntry = {
  rootId: string;
  displayName: string;
  path: string;
  exists: boolean;
};

export type FavoriteFileEntry = {
  /** 저장된 원본 경로 (표기 보존) */
  path: string;
  name: string;
  /** 현재 인덱스에 존재할 때의 파일 id. 없으면 exists=false (재인덱싱 필요) */
  fileId: number | null;
  exists: boolean;
};

export type FavoritesResponse = {
  queries: { query: string; createdAt: string }[];
  folders: FavoriteFolderEntry[];
  files: FavoriteFileEntry[];
};

export type FavoriteToggleRequest =
  | { kind: 'query'; query: string }
  | { kind: 'file'; fileId: number }
  | { kind: 'file'; path: string }
  | { kind: 'folder'; rootId: string };

export function parseFavoriteTogglePayload(value: unknown): FavoriteToggleRequest {
  if (typeof value !== 'object' || value === null) {
    throw new Error('search:favorites-toggle 페이로드가 객체가 아닙니다.');
  }
  const record = value as Record<string, unknown>;
  if (record.kind === 'query') {
    const raw = record.query;
    if (typeof raw !== 'string') throw new Error('검색어가 문자열이 아닙니다.');
    const query = raw.trim();
    if (query.length === 0 || query.length > SEARCH_MAX_QUERY_LENGTH) {
      throw new Error(`검색어는 1~${SEARCH_MAX_QUERY_LENGTH}자여야 합니다.`);
    }
    return { kind: 'query', query };
  }
  if (record.kind === 'file') {
    if (record.fileId !== undefined) {
      const { fileId } = parseFileIdPayload(record);
      return { kind: 'file', fileId };
    }
    if (typeof record.path === 'string' && record.path.length > 0 && record.path.length <= SEARCH_PATH_MAX) {
      // 현재 인덱스에 없는 파일도 기존 즐겨찾기는 제거할 수 있어야 한다.
      return { kind: 'file', path: record.path };
    }
    throw new Error('fileId 또는 path가 올바르지 않습니다.');
  }
  if (record.kind === 'folder') {
    const rootId = record.rootId;
    if (typeof rootId !== 'string' || !ROOT_ID_RE.test(rootId)) {
      throw new Error('rootId가 올바르지 않습니다.');
    }
    return { kind: 'folder', rootId };
  }
  throw new Error('허용되지 않은 즐겨찾기 종류입니다.');
}

export function parseFavoritesList(value: unknown, maxEntries = 50): FavoritesResponse {
  if (typeof value !== 'object' || value === null) {
    throw new Error('IPC 응답이 FavoritesResponse 계약을 만족하지 않습니다.');
  }
  const record = value as Record<string, unknown>;
  const rawQueries = record.queries;
  const rawFolders = record.folders;
  const rawFiles = record.files;
  if (!Array.isArray(rawQueries) || !Array.isArray(rawFolders) || !Array.isArray(rawFiles)) {
    throw new Error('IPC 응답이 FavoritesResponse 계약을 만족하지 않습니다.');
  }
  if (rawQueries.length > maxEntries || rawFolders.length > maxEntries || rawFiles.length > maxEntries) {
    throw new Error('IPC 응답이 FavoritesResponse 계약을 만족하지 않습니다.');
  }
  const queries: FavoritesResponse['queries'] = [];
  for (const entry of rawQueries) {
    const e = entry as Record<string, unknown>;
    if (
      typeof e?.query !== 'string' ||
      e.query.length === 0 ||
      e.query.length > SEARCH_MAX_QUERY_LENGTH ||
      typeof e.createdAt !== 'string' ||
      Number.isNaN(Date.parse(e.createdAt))
    ) {
      throw new Error('IPC 응답이 FavoritesResponse 계약을 만족하지 않습니다.');
    }
    queries.push({ query: e.query, createdAt: e.createdAt });
  }
  const folders: FavoriteFolderEntry[] = [];
  for (const entry of rawFolders) {
    const e = entry as Record<string, unknown>;
    if (
      typeof e?.rootId !== 'string' ||
      !ROOT_ID_RE.test(e.rootId) ||
      typeof e.displayName !== 'string' ||
      typeof e.path !== 'string' ||
      e.path.length > SEARCH_PATH_MAX ||
      typeof e.exists !== 'boolean'
    ) {
      throw new Error('IPC 응답이 FavoritesResponse 계약을 만족하지 않습니다.');
    }
    folders.push({ rootId: e.rootId, displayName: e.displayName, path: e.path, exists: e.exists });
  }
  const files: FavoriteFileEntry[] = [];
  for (const entry of rawFiles) {
    const e = entry as Record<string, unknown>;
    if (
      typeof e?.path !== 'string' ||
      e.path.length === 0 ||
      e.path.length > SEARCH_PATH_MAX ||
      typeof e.name !== 'string' ||
      (e.fileId !== null && (typeof e.fileId !== 'number' || !Number.isSafeInteger(e.fileId) || e.fileId < 1)) ||
      typeof e.exists !== 'boolean'
    ) {
      throw new Error('IPC 응답이 FavoritesResponse 계약을 만족하지 않습니다.');
    }
    files.push({ path: e.path, name: e.name, fileId: e.fileId as number | null, exists: e.exists === true });
  }
  return { queries, folders, files };
}

export type DocumentExtractionErrorEntry = {
  fileId: number;
  name: string;
  state: string;
  message: string;
};

export type DocumentExtractionStatus = {
  total: number;
  pending: number;
  running: number;
  done: number;
  failed: number;
  latestErrors: DocumentExtractionErrorEntry[];
  activeFileId: number | null;
};

export type DocumentSearchItem = {
  fileId: number;
  sectionId: number;
  ordinal: number;
  kind: 'page' | 'slide' | 'section' | 'row';
  label: string;
  snippet: string;
  /** stale fileId 검증과 결과 표시에만 사용하며 원본 경로는 노출하지 않는다. */
  name: string;
  size: number;
  mtimeMs: number;
};

export type DocumentSearchResponse = {
  items: DocumentSearchItem[];
  totalCount: number;
  offset: number;
  limit: number;
  hasMore: boolean;
};

export type DocumentSearchRequest = {
  query: string;
  rootId?: string;
  limit?: number;
  offset?: number;
  /** 태그 필터 (선택). tag_key 기준 정확히 일치 */
  tag?: string;
};

export const TAG_MAX_LENGTH = 30;

export function isValidTag(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0) return false;
  if ([...trimmed].length > TAG_MAX_LENGTH) return false;
  // eslint-disable-next-line no-control-regex
  return !/[\x00-\x1f\x7f]/.test(trimmed);
}

export function parseDocumentSearchRequest(value: unknown): DocumentSearchRequest {
  if (typeof value !== 'object' || value === null) throw new Error('document:search 페이로드가 객체가 아닙니다.');
  const record = value as Record<string, unknown>;
  if (typeof record.query !== 'string' || record.query.length > SEARCH_MAX_QUERY_LENGTH) {
    throw new Error(`검색어는 ${SEARCH_MAX_QUERY_LENGTH}자 이하여야 합니다.`);
  }
  const parsed: DocumentSearchRequest = { query: record.query };
  if (record.rootId !== undefined) {
    if (typeof record.rootId !== 'string' || !ROOT_ID_RE.test(record.rootId)) {
      throw new Error('rootId가 올바르지 않습니다.');
    }
    parsed.rootId = record.rootId;
  }
  if (record.limit !== undefined) {
    if (typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1 || record.limit > SEARCH_MAX_LIMIT) {
      throw new Error(`limit은 1~${SEARCH_MAX_LIMIT} 사이의 정수여야 합니다.`);
    }
    parsed.limit = record.limit;
  }
  if (record.offset !== undefined) {
    if (typeof record.offset !== 'number' || !Number.isSafeInteger(record.offset) || record.offset < 0 || record.offset > SEARCH_MAX_OFFSET) {
      throw new Error(`offset은 0~${SEARCH_MAX_OFFSET} 사이의 정수여야 합니다.`);
    }
    parsed.offset = record.offset;
  }
  if (record.tag !== undefined) {
    if (!isValidTag(record.tag)) {
      throw new Error('태그 필터가 올바르지 않습니다.');
    }
    parsed.tag = record.tag.normalize('NFC').trim().replace(/\s+/g, ' ');
  }
  return parsed;
}

export function isDocumentExtractionStatus(value: unknown): value is DocumentExtractionStatus {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  for (const key of ['total', 'pending', 'running', 'done', 'failed'] as const) {
    const n = record[key];
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return false;
  }
  if (record.activeFileId !== null && (typeof record.activeFileId !== 'number' || !Number.isSafeInteger(record.activeFileId) || record.activeFileId < 1)) return false;
  if (!Array.isArray(record.latestErrors) || record.latestErrors.length > 10) return false;
  return record.latestErrors.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false;
    const e = entry as Record<string, unknown>;
    return (
      typeof e.fileId === 'number' && Number.isSafeInteger(e.fileId) && e.fileId >= 1 &&
      typeof e.name === 'string' && e.name.length > 0 && e.name.length <= 500 &&
      typeof e.state === 'string' && e.state.length > 0 && e.state.length <= 40 &&
      typeof e.message === 'string' && e.message.length <= 500
    );
  });
}

export function parseDocumentSearchResponse(value: unknown): DocumentSearchResponse {
  if (typeof value !== 'object' || value === null) throw new Error('IPC 응답이 DocumentSearchResponse 계약을 만족하지 않습니다.');
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.items) || record.items.length > SEARCH_MAX_LIMIT) {
    throw new Error('IPC 응답이 DocumentSearchItem[] 계약을 만족하지 않습니다.');
  }
  for (const item of record.items as Record<string, unknown>[]) {
    if (
      typeof item.fileId !== 'number' || !Number.isSafeInteger(item.fileId) || item.fileId < 1 ||
      typeof item.sectionId !== 'number' || !Number.isSafeInteger(item.sectionId) || item.sectionId < 1 ||
      typeof item.ordinal !== 'number' || !Number.isSafeInteger(item.ordinal) || item.ordinal < 1 ||
      !['page', 'slide', 'section', 'row'].includes(String(item.kind)) ||
      typeof item.label !== 'string' || item.label.length === 0 || item.label.length > 100 ||
      typeof item.snippet !== 'string' || item.snippet.length > 500 ||
      typeof item.name !== 'string' || item.name.length === 0 || item.name.length > 500 ||
      typeof item.size !== 'number' || !Number.isSafeInteger(item.size) || item.size < 0 ||
      typeof item.mtimeMs !== 'number' || !Number.isFinite(item.mtimeMs) || item.mtimeMs < 0
    ) {
      throw new Error('IPC 응답이 DocumentSearchItem[] 계약을 만족하지 않습니다.');
    }
  }
  if (
    typeof record.totalCount !== 'number' || !Number.isSafeInteger(record.totalCount) || record.totalCount < 0 ||
    typeof record.offset !== 'number' || !Number.isSafeInteger(record.offset) || record.offset < 0 ||
    typeof record.limit !== 'number' || !Number.isSafeInteger(record.limit) || record.limit < 1 || record.limit > SEARCH_MAX_LIMIT ||
    typeof record.hasMore !== 'boolean'
  ) {
    throw new Error('IPC 응답이 DocumentSearchResponse 계약을 만족하지 않습니다.');
  }
  return record as DocumentSearchResponse;
}

export type ViewerFileIdentity = { name: string; size: number; mtimeMs: number };

export type ViewerOpenStatus = 'ok' | 'encrypted' | 'scanned' | 'corrupt' | 'missing' | 'online-only' | 'unsupported';

export type ViewerOpenResponse = {
  status: ViewerOpenStatus;
  fileId: number;
  name: string;
  ext: string;
  size: number;
  numPages?: number;
};

export function isViewerOpenResponse(value: unknown): value is ViewerOpenResponse {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (!['ok', 'encrypted', 'scanned', 'corrupt', 'missing', 'online-only', 'unsupported'].includes(String(record.status))) return false;
  if (typeof record.fileId !== 'number' || !Number.isSafeInteger(record.fileId) || record.fileId < 1) return false;
  if (typeof record.name !== 'string' || record.name.length === 0 || record.name.length > 500) return false;
  if (typeof record.ext !== 'string' || record.ext.length > 50) return false;
  if (typeof record.size !== 'number' || !Number.isSafeInteger(record.size) || record.size < 0) return false;
  if (record.numPages !== undefined && (typeof record.numPages !== 'number' || !Number.isSafeInteger(record.numPages) || record.numPages < 1)) return false;
  return true;
}

export type ViewerSection = {
  id: number;
  ordinal: number;
  kind: 'page' | 'slide' | 'section' | 'row';
  label: string;
  text: string;
};

export type ViewerSectionsResponse = {
  items: ViewerSection[];
  totalCount: number;
  offset: number;
};

export function isViewerSectionsResponse(value: unknown): value is ViewerSectionsResponse {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.totalCount !== 'number' || !Number.isSafeInteger(record.totalCount) || record.totalCount < 0) return false;
  if (typeof record.offset !== 'number' || !Number.isSafeInteger(record.offset) || record.offset < 0) return false;
  if (!Array.isArray(record.items) || record.items.length > 100) return false;
  return record.items.every((item) => {
    if (typeof item !== 'object' || item === null) return false;
    const section = item as Record<string, unknown>;
    return (
      typeof section.id === 'number' && Number.isSafeInteger(section.id) && section.id >= 1 &&
      typeof section.ordinal === 'number' && Number.isSafeInteger(section.ordinal) && section.ordinal >= 1 &&
      ['page', 'slide', 'section', 'row'].includes(String(section.kind)) &&
      typeof section.label === 'string' && section.label.length > 0 && section.label.length <= 100 &&
      typeof section.text === 'string' && section.text.length <= 65_537
    );
  });
}

export type RecentDocumentEntry = {
  fileId: number;
  name: string;
  ext: string;
  ordinal: number;
  openedAt: string;
};

export function parseRecentDocuments(value: unknown): RecentDocumentEntry[] {
  if (!Array.isArray(value) || value.length > 12) throw new Error('IPC 응답이 RecentDocumentEntry[] 계약을 만족하지 않습니다.');
  return value.map((item) => {
    if (typeof item !== 'object' || item === null) throw new Error('IPC 응답이 RecentDocumentEntry[] 계약을 만족하지 않습니다.');
    const record = item as Record<string, unknown>;
    if (
      typeof record.fileId !== 'number' || !Number.isSafeInteger(record.fileId) || record.fileId < 1 ||
      typeof record.name !== 'string' || record.name.length === 0 || record.name.length > 500 ||
      typeof record.ext !== 'string' || record.ext.length > 50 ||
      typeof record.ordinal !== 'number' || !Number.isSafeInteger(record.ordinal) || record.ordinal < 1 ||
      typeof record.openedAt !== 'string' || !isISODateString(record.openedAt)
    ) {
      throw new Error('IPC 응답이 RecentDocumentEntry[] 계약을 만족하지 않습니다.');
    }
    return record as RecentDocumentEntry;
  });
}

export function parseReadRangeRequest(value: unknown): { fileId: number; start: number; end: number } {
  if (typeof value !== 'object' || value === null) throw new Error('document:read-range 페이로드가 객체가 아닙니다.');
  const record = value as Record<string, unknown>;
  const { fileId } = parseFileIdPayload(record);
  if (typeof record.start !== 'number' || !Number.isSafeInteger(record.start) || record.start < 0) {
    throw new Error('start가 올바르지 않습니다.');
  }
  if (typeof record.end !== 'number' || !Number.isSafeInteger(record.end) || record.end < record.start || record.end - record.start > 1024 * 1024) {
    throw new Error('읽기 범위는 0~1MiB여야 합니다.');
  }
  return { fileId, start: record.start, end: record.end };
}

export function parseSectionsRequest(value: unknown): { fileId: number; offset: number; limit: number; sectionId?: number } {
  if (typeof value !== 'object' || value === null) throw new Error('document:sections 페이로드가 객체가 아닙니다.');
  const record = value as Record<string, unknown>;
  const { fileId } = parseFileIdPayload(record);
  const offset = record.offset ?? 0;
  const limit = record.limit ?? 50;
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new Error('offset이 올바르지 않습니다.');
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error('limit은 1~100 사이의 정수여야 합니다.');
  if (record.sectionId !== undefined && (typeof record.sectionId !== 'number' || !Number.isSafeInteger(record.sectionId) || record.sectionId < 1)) {
    throw new Error('sectionId가 올바르지 않습니다.');
  }
  return { fileId, offset, limit, ...(typeof record.sectionId === 'number' ? { sectionId: record.sectionId } : {}) };
}

export function parseViewerOpenRequest(value: unknown): { fileId: number; expected?: ViewerFileIdentity } {
  if (typeof value !== 'object' || value === null) throw new Error('document:viewer-open 페이로드가 객체가 아닙니다.');
  const record = value as Record<string, unknown>;
  const { fileId } = parseFileIdPayload(record);
  if (record.expected === undefined) return { fileId };
  if (typeof record.expected !== 'object' || record.expected === null) throw new Error('문서 identity가 올바르지 않습니다.');
  const expected = record.expected as Record<string, unknown>;
  if (
    typeof expected.name !== 'string' || expected.name.length === 0 || expected.name.length > 500 ||
    typeof expected.size !== 'number' || !Number.isSafeInteger(expected.size) || expected.size < 0 ||
    typeof expected.mtimeMs !== 'number' || !Number.isFinite(expected.mtimeMs) || expected.mtimeMs < 0
  ) {
    throw new Error('문서 identity가 올바르지 않습니다.');
  }
  return { fileId, expected: expected as ViewerFileIdentity };
}

export function parseViewerCloseRequest(value: unknown): { fileId: number; ordinal?: number } {
  const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
  const { fileId } = parseFileIdPayload(record);
  if (record.ordinal === undefined) return { fileId };
  if (typeof record.ordinal !== 'number' || !Number.isSafeInteger(record.ordinal) || record.ordinal < 1 || record.ordinal > 1_000_000) {
    throw new Error('문서 위치가 올바르지 않습니다.');
  }
  return { fileId, ordinal: record.ordinal };
}

// ---------- OCR / 태그 / 북마크 (GOAL-4-3) ----------

export type OcrStatusPayload = {
  total: number;
  pending: number;
  running: number;
  done: number;
  failed: number;
  activeFileId: number | null;
  latestErrors: { fileId: number; name: string; state: string; message: string }[];
  progress: { fileId: number; pagesDone: number; pagesTotal: number } | null;
};

export function isOcrStatusPayload(value: unknown): value is OcrStatusPayload {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  for (const key of ['total', 'pending', 'running', 'done', 'failed'] as const) {
    const n = record[key];
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return false;
  }
  if (record.activeFileId !== null && (typeof record.activeFileId !== 'number' || !Number.isSafeInteger(record.activeFileId) || record.activeFileId < 1)) return false;
  if (!Array.isArray(record.latestErrors) || record.latestErrors.length > 10) return false;
  if (!record.latestErrors.every((entry) => {
    if (typeof entry !== 'object' || entry === null) return false;
    const e = entry as Record<string, unknown>;
    return (
      typeof e.fileId === 'number' && Number.isSafeInteger(e.fileId) && e.fileId >= 1 &&
      typeof e.name === 'string' && e.name.length > 0 && e.name.length <= 500 &&
      typeof e.state === 'string' && e.state.length > 0 && e.state.length <= 40 &&
      typeof e.message === 'string' && e.message.length <= 500
    );
  })) return false;
  if (record.progress !== null) {
    if (typeof record.progress !== 'object' || record.progress === null) return false;
    const p = record.progress as Record<string, unknown>;
    if (
      typeof p.fileId !== 'number' || !Number.isSafeInteger(p.fileId) || p.fileId < 1 ||
      typeof p.pagesDone !== 'number' || !Number.isSafeInteger(p.pagesDone) || p.pagesDone < 0 ||
      typeof p.pagesTotal !== 'number' || !Number.isSafeInteger(p.pagesTotal) || p.pagesTotal < 0
    ) return false;
  }
  return true;
}

export function parseOcrStatusPayload(value: unknown): OcrStatusPayload {
  if (!isOcrStatusPayload(value)) throw new Error('IPC 응답이 OcrStatusPayload 계약을 만족하지 않습니다.');
  return value;
}

export function isOcrProgressPayload(value: unknown): value is OcrStatusPayload {
  return isOcrStatusPayload(value);
}

export type TagListResponse = { tags: string[] };

export function parseTagListResponse(value: unknown): TagListResponse {
  if (typeof value !== 'object' || value === null) throw new Error('IPC 응답이 태그 목록 계약을満たしません.');
  const tags = (value as Record<string, unknown>).tags;
  if (!Array.isArray(tags) || tags.length > 100 || !tags.every((t) => isValidTag(t))) {
    throw new Error('IPC 응답이 태그 목록 계약을満たしません.');
  }
  return { tags: tags as string[] };
}

export type TagsAllResponse = { items: { tag: string; count: number }[] };

export function parseTagsAllResponse(value: unknown): TagsAllResponse {
  if (typeof value !== 'object' || value === null) throw new Error('IPC 응답이 전체 태그 계약을満たしません.');
  const items = (value as Record<string, unknown>).items;
  if (!Array.isArray(items) || items.length > 100) throw new Error('IPC 응답이 전체 태그 계약을満たしません.');
  for (const item of items) {
    if (typeof item !== 'object' || item === null) throw new Error('IPC 응답이 전체 태그 계약을満たしません.');
    const record = item as Record<string, unknown>;
    if (!isValidTag(record.tag) || typeof record.count !== 'number' || !Number.isSafeInteger(record.count) || record.count < 1) {
      throw new Error('IPC 응답이 전체 태그 계약을満たし 않습니다.');
    }
  }
  return { items: items as TagsAllResponse['items'] };
}

export function parseTagPayload(value: unknown): { fileId: number; tag: string } {
  if (typeof value !== 'object' || value === null) throw new Error('태그 페이로드가 객체가 아닙니다.');
  const record = value as Record<string, unknown>;
  const { fileId } = parseFileIdPayload(record);
  if (!isValidTag(record.tag)) throw new Error('태그가 올바르지 않습니다. (1~30자, 제어문자 불가)');
  return { fileId, tag: record.tag.normalize('NFC').trim().replace(/\s+/g, ' ') };
}

export type BookmarkEntryPayload = { fileId: number; ordinal: number; label: string; createdAt: string };

export type BookmarkListResponse = { items: BookmarkEntryPayload[] };

export function parseBookmarkListResponse(value: unknown): BookmarkListResponse {
  if (typeof value !== 'object' || value === null) throw new Error('IPC 응답이 북마크 목록 계약을満たし 않습니다.');
  const items = (value as Record<string, unknown>).items;
  if (!Array.isArray(items) || items.length > 500) throw new Error('IPC 응답이 북마크 목록 계약을満たし 않습니다.');
  for (const item of items) {
    if (typeof item !== 'object' || item === null) throw new Error('IPC 응답이 북마크 목록 계약을満たし 않습니다.');
    const record = item as Record<string, unknown>;
    if (
      typeof record.fileId !== 'number' || !Number.isSafeInteger(record.fileId) || record.fileId < 1 ||
      typeof record.ordinal !== 'number' || !Number.isSafeInteger(record.ordinal) || record.ordinal < 1 || record.ordinal > 1_000_000 ||
      typeof record.label !== 'string' || record.label.length === 0 || record.label.length > 100 ||
      typeof record.createdAt !== 'string' || !isISODateString(record.createdAt)
    ) {
      throw new Error('IPC 응답이 북마크 목록 계약을満たし 않습니다.');
    }
  }
  return { items: items as BookmarkEntryPayload[] };
}

export function parseBookmarkAddPayload(value: unknown): { fileId: number; ordinal: number; label?: string } {
  if (typeof value !== 'object' || value === null) throw new Error('북마크 페이로드가 객체가 아닙니다.');
  const record = value as Record<string, unknown>;
  const { fileId } = parseFileIdPayload(record);
  if (typeof record.ordinal !== 'number' || !Number.isSafeInteger(record.ordinal) || record.ordinal < 1 || record.ordinal > 1_000_000) {
    throw new Error('북마크 위치가 올바르지 않습니다.');
  }
  let label: string | undefined;
  if (record.label !== undefined) {
    if (typeof record.label !== 'string' || record.label.length > 100) throw new Error('북마크 라벨이 올바르지 않습니다.');
    label = record.label;
  }
  return { fileId, ordinal: record.ordinal, ...(label !== undefined ? { label } : {}) };
}

export function parseBookmarkRemovePayload(value: unknown): { fileId: number; ordinal: number } {
  if (typeof value !== 'object' || value === null) throw new Error('북마크 제거 페이로드가 객체가 아닙니다.');
  const record = value as Record<string, unknown>;
  const { fileId } = parseFileIdPayload(record);
  if (typeof record.ordinal !== 'number' || !Number.isSafeInteger(record.ordinal) || record.ordinal < 1 || record.ordinal > 1_000_000) {
    throw new Error('북마크 위치가 올바르지 않습니다.');
  }
  return { fileId, ordinal: record.ordinal };
}

export type OcrRunResponse = { queued: boolean; reason?: string };

export function isOcrRunResponse(value: unknown): value is OcrRunResponse {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.queued === 'boolean' &&
    (record.reason === undefined || (typeof record.reason === 'string' && record.reason.length <= 300))
  );
}

/** preload가 contextBridge로 노출하는 최소 API (raw ipcRenderer 노출 금지) */
export type StudyHubApi = {
  readonly appGetInfo: () => Promise<AppInfo>;
  readonly window: {
    readonly minimize: () => Promise<void>;
    readonly toggleMaximize: () => Promise<void>;
    readonly close: () => Promise<void>;
    readonly isMaximized: () => Promise<boolean>;
    /** 최대화 상태 변경 구독. 반환값으로 구독 해지. */
    readonly onMaximizedChanged: (
      callback: (payload: WindowMaximizedChangedPayload) => void,
    ) => () => void;
    /** 알림 클릭으로 해당 화면으로 이동 (GOAL-8-2). */
    readonly onReminderNavigate?: (
      callback: (payload: ReminderNavigatePayload) => void,
    ) => () => void;
    /** 전역 빠른 검색으로 창이 열렸을 때 호출된다 (GOAL-8-1). */
    readonly onQuickSearchFocus?: (callback: () => void) => () => void;
    /** 빠른 검색 세션 종료: hide=Esc(숨김), stay=결과 열기 */
    readonly dismissQuickSearch?: (mode: 'hide' | 'stay') => Promise<void>;
  };
  readonly index: {
    /** 폴더 선택 다이얼로그 → 루트 추가 + 스캔 시작 (이미 실행 중이면 대기열) */
    readonly pickFolder: () => Promise<{ added: boolean; root?: IndexedRootDto; reason?: string }>;
    readonly listRoots: () => Promise<IndexedRootDto[]>;
    readonly removeRoot: (rootId: string) => Promise<void>;
    /** 루트 재인덱싱 (인덱스를 지우고 다시 스캔 — 파생 데이터이므로 안전) */
    readonly rescanRoot: (rootId: string) => Promise<void>;
    readonly pause: () => Promise<void>;
    readonly resume: () => Promise<void>;
    /** 취소 — 기록된 항목은 유지 */
    readonly cancel: () => Promise<void>;
    readonly getStatus: () => Promise<IndexJobStatus>;
    /** 진행 상태 구독. 반환값으로 구독 해지. */
    readonly onProgress: (callback: (status: IndexJobStatus) => void) => () => void;
  };
  readonly search: {
    /** 파일명/경로 검색 (즉시). limit 생략 시 30 (최대 50) */
    readonly query: (request: SearchRequest) => Promise<SearchResponse>;
    /** 기본 앱으로 열기. 온라인 전용(클라우드 자리표) 파일이면 경고 후 사용자 확인 시에만 진행 */
    readonly openFile: (fileId: number) => Promise<FileActionResponse>;
    /** 파일 탐색기에서 폴더를 열고 파일 선택 */
    readonly revealFile: (fileId: number) => Promise<FileActionResponse>;
    /** 절대 경로를 클립보드에 복사 */
    readonly copyPath: (fileId: number) => Promise<FileActionResponse>;
    /** 최근 검색어 (최신순) */
    readonly historyList: () => Promise<SearchHistoryResponse>;
    /** 검색 이력에 기록 (검색 실행이 확정되는 시점에만 호출할 것) */
    readonly recordHistory: (query: string) => Promise<void>;
    /** 검색 이력 전체 삭제 */
    readonly clearHistory: () => Promise<void>;
    /** 즐겨찾기 목록 (검색어/폴더/파일) */
    readonly favoritesList: () => Promise<FavoritesResponse>;
    /** 즐겨찾기 토글 → 현재 즐겨찾기 상태 반환 */
    readonly toggleFavorite: (
      request: FavoriteToggleRequest,
    ) => Promise<{ favorited: boolean }>;
  };
  readonly document: {
    readonly getStatus: () => Promise<DocumentExtractionStatus>;
    readonly cancel: () => Promise<void>;
    /** 온라인 전용 실패 건을 다시 추출/하이드레이션 대기열에 넣는다. @returns 재투입 건수 */
    readonly retryHydration: () => Promise<number>;
    readonly onProgress: (callback: (status: DocumentExtractionStatus) => void) => () => void;
    /** 문서 본문 검색. 파일 경로/전체 본문이 아닌 위치와 제한된 snippet만 반환 */
    readonly search: (request: DocumentSearchRequest) => Promise<DocumentSearchResponse>;
    readonly open: (fileId: number, expected?: ViewerFileIdentity) => Promise<ViewerOpenResponse>;
    readonly openPath: (path: string) => Promise<ViewerOpenResponse>;
    /** OS 파일 드롭/파일 입력의 File을 preload webUtils로 해석한다. */
    readonly openDroppedFile: (file: File) => Promise<ViewerOpenResponse>;
    readonly readRange: (request: { fileId: number; start: number; end: number }) => Promise<Uint8Array>;
    readonly sections: (request: { fileId: number; offset?: number; limit?: number; sectionId?: number }) => Promise<ViewerSectionsResponse>;
    readonly recent: () => Promise<RecentDocumentEntry[]>;
    readonly print: (fileId: number) => Promise<void>;
    /** 닫기 전 마지막 페이지/섹션을 최근 문서에 저장한다. */
    readonly close: (fileId: number, ordinal?: number) => Promise<void>;
    /** 선택적 로컬 OCR 명시적 실행 (기본 정책: 자동 실행 없음) */
    readonly ocrRun: (fileId: number) => Promise<OcrRunResponse>;
    /** 진행 중 OCR 취소 */
    readonly ocrCancel: () => Promise<void>;
    /** OCR 작업 상태 조회 */
    readonly ocrStatus: () => Promise<OcrStatusPayload>;
    /** OCR 진행 상태 구독. 반환값으로 구독 해지. */
    readonly onOcrProgress: (callback: (status: OcrStatusPayload) => void) => () => void;
    /** 파일 태그 목록 */
    readonly tagsList: (fileId: number) => Promise<TagListResponse>;
    /** 전체 태그 목록 (검색 필터용) */
    readonly tagsAll: () => Promise<TagsAllResponse>;
    readonly tagAdd: (fileId: number, tag: string) => Promise<TagListResponse>;
    readonly tagRemove: (fileId: number, tag: string) => Promise<TagListResponse>;
    readonly bookmarksList: (fileId: number) => Promise<BookmarkListResponse>;
    readonly bookmarkAdd: (fileId: number, ordinal: number, label?: string) => Promise<BookmarkListResponse>;
    readonly bookmarkRemove: (fileId: number, ordinal: number) => Promise<BookmarkListResponse>;
    /** 최근 문서 항목 제거 */
    readonly recentRemove: (fileId: number) => Promise<void>;
    /** 최근 문서 전체 비우기 */
    readonly recentClear: () => Promise<void>;
  };
  readonly dashboard: {
    /** 로컬 DB 실데이터만으로 구성된 대시보드 스냅샷 (쓰기 없음) */
    readonly get: () => Promise<DashboardSnapshot>;
  };
  /** GOAL-7-1: AI provider/스트리밍 채팅 (도구 호출/RAG 없음) */
  readonly ai: {
    readonly onAgentNavigate: (cb: (route: string) => void) => () => void;
    readonly onAgentRefresh: (cb: () => void) => () => void;
    readonly onLearningEvent: (cb: (event: LearningEvent) => void) => () => void;
    readonly learningPlan: (input?: { sessionId?: string; days?: number; minutesPerDay?: number; adjustments?: Record<string, import('./learning').PlanAdjustment> }) => Promise<StudyPlan>;
    readonly learningQuestions: (input: { sessionId?: string; query: string; kind: 'multiple-choice' | 'short-answer' | 'descriptive'; difficulty: 'easy' | 'medium' | 'hard'; count: number; sourceIds?: string[]; consentRemote?: boolean }) => Promise<QuestionSet>;
    readonly learningMistakes: (sessionId?: string) => Promise<MistakeAnalysis>;
    readonly learningImage: (input: { fileName: string; mime: string; size: number; consentRemote?: boolean }) => Promise<ImageAnalysis>;
    readonly learningWorkflow: (input: { kind: 'exam-prep' | 'weak-topic-review' | 'weekly-plan'; query?: string; days?: number; consentRemote?: boolean; sessionId?: string }) => Promise<WorkflowResult>;
    readonly learningCancel: (sessionId?: string) => Promise<{ cancelled: boolean }>;
    readonly learningExecuteTools: (calls: Array<import('./agent').ToolCall>, sessionId?: string) => Promise<import('./agent').AgentResult>;
    readonly listProviders: () => Promise<{ items: AIProviderConfig[] }>;
    readonly saveProvider: (input: {
      id?: string; type: string; label: string; baseUrl: string;
      manualModelIds: string[]; taskModels: { chat: string | null; embedding: string | null; reasoning: string | null };
      enabled: boolean; apiKey?: string; clearKey?: boolean;
    }) => Promise<{ id: string }>;
    readonly removeProvider: (id: string) => Promise<{ removed: boolean }>;
    readonly testProvider: (id: string) => Promise<AIProviderConnection>;
    readonly listModels: (id: string) => Promise<{ items: AIModel[] }>;
    readonly listSessions: () => Promise<{ items: ChatSession[] }>;
    readonly createSession: (input: { title?: string; systemPrompt?: string; providerId?: string | null; modelId?: string | null }) => Promise<{ session: ChatSession }>;
    readonly renameSession: (id: string, title: string) => Promise<{ renamed: boolean }>;
    readonly deleteSession: (id: string) => Promise<{ deleted: boolean }>;
    readonly setSessionModel: (sessionId: string, providerId: string | null, modelId: string | null) => Promise<{ updated: boolean }>;
    readonly setSystemPrompt: (sessionId: string, systemPrompt: string) => Promise<{ updated: boolean }>;
    readonly listMessages: (sessionId: string) => Promise<{ items: ChatMessage[] }>;
    readonly sendChat: (input: { sessionId: string; text: string; consentRemote?: boolean; modelId?: string | null; providerId?: string | null; useRag?: boolean; sourceIds?: string[] }) => Promise<{ message: ChatMessage }>;
    readonly cancelChat: (sessionId: string) => Promise<{ cancelled: boolean }>;
    readonly ragStatus: () => Promise<RagStatus>;
    readonly ragSources: () => Promise<{ items: Array<{ kind: 'document' | 'note'; id: string; title: string; chunks: number }> }>;
    readonly ragReindex: (consentRemote?: boolean) => Promise<RagProgress>;
    readonly ragCancel: () => Promise<{ cancelled: boolean }>;
    readonly ragSearch: (query: string, sourceIds?: string[], consentRemote?: boolean) => Promise<RagSearchResult>;
    readonly ragSummary: (query: string, consentRemote?: boolean) => Promise<{ text: string; citations: ChatMessage['citations']; result: RagSearchResult }>;
    readonly agentTools: () => Promise<{ items: ToolDefinition[] }>;
    readonly agentStart: (input: { sessionId: string; prompt: string; consentRemote?: boolean }) => Promise<AgentResult>;
    readonly agentApprove: (approvalId: string, sessionId: string) => Promise<{ id: string; approved: boolean }>;
    readonly agentDeny: (approvalId: string, sessionId: string) => Promise<{ id: string; approved: boolean }>;
    readonly agentCancel: (sessionId: string) => Promise<{ cancelled: boolean }>;
    readonly agentPending: (sessionId?: string) => Promise<{ items: ApprovalRequest[] }>;
    readonly agentAudit: (sessionId?: string) => Promise<{ items: AgentAuditEntry[] }>;
    readonly agentUndo: (sessionId: string, token: string) => Promise<{ restored: boolean }>;
    readonly agentUndoList: (sessionId?: string) => Promise<{ items: import('./agent').UndoContract[] }>;
    readonly onProgress: (sessionId: string, callback: (event: ChatStreamEvent) => void) => () => void;
    readonly invoke: (op: string, payload?: unknown) => Promise<unknown>;
  };
  /** GOAL-6-1: 모의 provider 연동 프레임워크 (실제 서비스 연결 없음) */
  readonly sync: {
    readonly listProviders: () => Promise<{ items: Array<{
      id: ProviderId; label: string; scopes: string[];
      capabilities: { read: boolean; incremental: boolean; import: boolean; write: false; download: false };
      connected: boolean; mock: boolean; real: boolean;
      supportsDownload: boolean; supportsExplicitWrite: boolean; configured: boolean;
    }> }>;
    readonly listAccounts: () => Promise<{ items: SyncAccount[] }>;
    readonly startOAuth: (provider: ProviderId) => Promise<OAuthStartResult>;
    readonly startReauth: (accountId: string) => Promise<OAuthStartResult>;
    readonly completeOAuth: (input: { sessionId: string; state: string; code: string }) => Promise<{ accountId: string; provider: ProviderId }>;
    readonly cancelOAuth: (sessionId: string) => Promise<{ cancelled: boolean }>;
    readonly disconnect: (accountId: string, keepLocal: boolean) => Promise<{ accountId: string; keptLocal: boolean }>;
    readonly syncAccount: (accountId: string) => Promise<{ accountId: string; imported: number; updated: number; conflicts: number; cancelled?: boolean }>;
    readonly cancelSync: (accountId: string) => Promise<{ cancelled: boolean }>;
    readonly listConflicts: (accountId?: string) => Promise<{ items: SyncConflict[] }>;
    readonly microsoftConfig: () => Promise<{ clientIdConfigured: boolean; tenant: string }>;
    readonly browseFolders: (accountId: string, folderId?: string | null) => Promise<{ items: CloudFolder[]; approved: Array<{ folderId: string; name: string }> }>;
    readonly approveFolder: (accountId: string, folderId: string, name: string) => Promise<{ items: Array<{ folderId: string; name: string }> }>;
    readonly removeFolder: (accountId: string, folderId: string) => Promise<{ items: Array<{ folderId: string; name: string }> }>;
    readonly downloadFile: (input: { accountId: string; fileId: string; name: string; size: number }) => Promise<CloudDownloadResult>;
    readonly storageUsage: (accountId: string) => Promise<CloudStorageUsage>;
    readonly consentWrite: (accountId: string) => Promise<OAuthStartResult>;
    readonly addTask: (input: { accountId: string; listId: string; title: string; dueAt?: string | null }) => Promise<{ id: string }>;
    readonly googleConfig: () => Promise<{ clientIdConfigured: boolean }>;
    readonly gmailMessages: (accountId: string) => Promise<{ items: Array<{ externalId: string; title: string; payload: Record<string, unknown> }> }>;
    readonly gmailFilters: (input: { accountId: string; labelIds: string[]; query: string }) => Promise<GmailFilters>;
    readonly gmailMessage: (accountId: string, messageId: string) => Promise<GmailMessageBody>;
    readonly driveDownload: (input: { accountId: string; fileId: string; name: string; size: number }) => Promise<CloudDownloadResult>;
    readonly driveStorageUsage: (accountId: string) => Promise<CloudStorageUsage>;
    readonly googleFolders: (accountId: string, folderId?: string | null) => Promise<{ items: CloudFolder[]; approved: Array<{ folderId: string; name: string }> }>;
    readonly approveGoogleFolder: (accountId: string, folderId: string, name: string) => Promise<{ items: Array<{ folderId: string; name: string }> }>;
    readonly removeGoogleFolder: (accountId: string, folderId: string) => Promise<{ items: Array<{ folderId: string; name: string }> }>;
    readonly googleCalendars: (accountId: string) => Promise<{ items: GoogleCalendarInfo[]; selected: Array<{ calendarId: string; name: string }> }>;
    readonly selectGoogleCalendar: (accountId: string, calendarId: string, name: string) => Promise<{ items: Array<{ calendarId: string; name: string }> }>;
    readonly removeGoogleCalendar: (accountId: string, calendarId: string) => Promise<{ items: Array<{ calendarId: string; name: string }> }>;
    readonly googleCalendarConsent: (accountId: string) => Promise<OAuthStartResult>;
    readonly addGoogleEvent: (input: { accountId: string; calendarId: string; title: string; startAt: string; endAt?: string | null; allDay?: boolean }) => Promise<{ id: string }>;
    readonly resolveConflict: (conflictId: string, resolution: 'local' | 'remote' | 'both') => Promise<{ conflictId: string; resolution: 'local' | 'remote' | 'both' }>;
    readonly onProgress: (callback: (progress: SyncProgress) => void) => () => void;
    /** 실제 provider의 브라우저 OAuth가 토큰 저장까지 완료됐을 때 호출된다. */
    readonly onOAuthComplete: (callback: (event: { accountId: string; provider: ProviderId }) => void) => () => void;
    /** 검증된 op 직접 호출 (고급용). 반환값은 호출자가 좁혀야 한다. */
    readonly invoke: (op: SyncOperation, payload?: unknown) => Promise<unknown>;
  };
  readonly settings: {
    /** 검증된 앱 설정 전체 조회 */
    readonly getAll: () => Promise<StudyHubSettings>;
    /** 렌더러가 쓰기 가능한 키만 저장 */
    readonly set: <K extends RendererSettingKey>(
      key: K,
      value: RendererSettingValueMap[K],
    ) => Promise<void>;
    /** localStorage의 레거시 값을 DB로 1회 이관 (멱등, 기존 DB 값 우선) */
    readonly migrateLegacy: (input: LegacyMigrationInput) => Promise<LegacyMigrationResult>;
  };
  /** Windows 통합 실제 상태/단축키 (GOAL-8-1) */
  readonly system?: {
    readonly getStatus: () => Promise<SystemStatus>;
    readonly setShortcut: (accelerator: string) => Promise<SystemShortcutResult>;
    readonly setShortcutEnabled: (enabled: boolean) => Promise<SystemShortcutResult>;
    readonly resetShortcut: () => Promise<SystemShortcutResult>;
  };
  readonly app: {
    /** 직전 세션의 비정상 종료 여부 (복구 배너용) */
    readonly getLastExit: () => Promise<LastExitPayload>;
    /** 복구 배너를 사용자가 확인했다고 기록 */
    readonly ackRecovery: () => Promise<void>;
  };
  readonly learn: {
    readonly listTerms: () => Promise<{ items: Term[] }>;
    readonly createTerm: (input: { name: string; startsAt?: string | null; endsAt?: string | null }) => Promise<Term>;
    readonly updateTerm: (id: string, input: { name?: string; startsAt?: string | null; endsAt?: string | null }) => Promise<void>;
    readonly deleteTerm: (id: string) => Promise<void>;
    readonly restoreTerm: (id: string) => Promise<void>;
    readonly listCourses: (filters?: { termId?: string; includeArchived?: boolean }) => Promise<{ items: Course[] }>;
    readonly createCourse: (input: { termId: string; name: string; instructor?: string | null; color?: string | null; icon?: string | null }) => Promise<Course>;
    readonly updateCourse: (id: string, input: { name?: string; instructor?: string | null; color?: string | null; icon?: string | null; archived?: boolean; termId?: string }) => Promise<void>;
    readonly deleteCourse: (id: string) => Promise<void>;
    readonly restoreCourse: (id: string) => Promise<void>;
    readonly listLectures: (courseId?: string) => Promise<{ items: Lecture[] }>;
    readonly createLecture: (input: { courseId: string; title: string; week?: number | null }) => Promise<Lecture>;
    readonly updateLecture: (id: string, input: { title?: string; week?: number | null }) => Promise<void>;
    readonly deleteLecture: (id: string) => Promise<void>;
    readonly restoreLecture: (id: string) => Promise<void>;
    readonly listMaterials: (filters?: { courseId?: string; lectureId?: string }) => Promise<{ items: Material[] }>;
    readonly attachMaterial: (input: { courseId: string; lectureId?: string | null; fileId: number; title?: string }) => Promise<Material>;
    readonly deleteMaterial: (id: string) => Promise<void>;
    readonly listTasks: (filters?: {
      courseId?: string | null;
      view?: 'all' | 'today' | 'upcoming' | 'overdue';
      board?: TaskStatus;
      priority?: TaskPriority;
      sort?: 'due' | 'priority' | 'title' | 'created';
      limit?: number;
      offset?: number;
    }) => Promise<{ items: Task[] }>;
    readonly getTask: (id: string) => Promise<{ task: Task; subtasks: Subtask[] } | null>;
    readonly createTask: (input: {
      title: string; courseId?: string | null; priority?: TaskPriority; dueAt?: string | null;
      recurrence?: TaskRecurrence; status?: TaskStatus; subtasks?: Array<{ title: string }>;
    }) => Promise<Task>;
    readonly updateTask: (id: string, input: {
      title?: string; courseId?: string | null; priority?: TaskPriority; dueAt?: string | null;
      recurrence?: TaskRecurrence; status?: TaskStatus;
    }) => Promise<void>;
    readonly setTaskStatus: (id: string, status: TaskStatus) => Promise<Task | null>;
    readonly toggleTask: (id: string) => Promise<Task | null>;
    readonly deleteTask: (id: string) => Promise<void>;
    readonly restoreTask: (id: string) => Promise<void>;
    readonly addSubtask: (input: { taskId: string; title: string }) => Promise<Subtask>;
    readonly toggleSubtask: (id: string) => Promise<void>;
    readonly deleteSubtask: (id: string) => Promise<void>;
    readonly listExams: (filters?: { courseId?: string; limit?: number; offset?: number }) => Promise<{ items: Exam[] }>;
    readonly getExam: (id: string) => Promise<{ exam: Exam; scopes: ExamScope[]; prep: ExamPrepItem[] } | null>;
    readonly createExam: (input: {
      courseId: string; title: string; heldAt: string; place?: string | null; weightPct?: number | null;
      scopes?: Array<{ label: string; content?: string; lectureId?: string | null }>;
      prep?: Array<{ title: string }>;
    }) => Promise<Exam>;
    readonly updateExam: (id: string, input: {
      title?: string; courseId?: string; heldAt?: string; place?: string | null; weightPct?: number | null;
    }) => Promise<void>;
    readonly deleteExam: (id: string) => Promise<void>;
    readonly restoreExam: (id: string) => Promise<void>;
    readonly addScope: (input: { examId: string; label: string; content?: string; lectureId?: string | null }) => Promise<ExamScope>;
    readonly deleteScope: (id: string) => Promise<void>;
    readonly listPrep: (examId: string) => Promise<{ items: ExamPrepItem[] }>;
    readonly addPrep: (input: { examId: string; title: string }) => Promise<ExamPrepItem>;
    readonly togglePrep: (id: string) => Promise<void>;
    readonly deletePrep: (id: string) => Promise<void>;
    readonly listCalendarEvents: (filters?: { startAt?: string; endAt?: string }) => Promise<{ items: CalendarEvent[] }>;
    readonly getCalendarEvent: (id: string) => Promise<CalendarEvent | null>;
    readonly createCalendarEvent: (input: { title: string; startsAt: string; endsAt?: string | null; allDay?: boolean; description?: string | null; location?: string | null; color?: string | null; remindMinutes?: number }) => Promise<CalendarEvent>;
    readonly updateCalendarEvent: (id: string, input: { title?: string; startsAt?: string; endsAt?: string | null; allDay?: boolean; description?: string | null; location?: string | null; color?: string | null; remindMinutes?: number }) => Promise<void>;
    readonly deleteCalendarEvent: (id: string) => Promise<void>;
    readonly restoreCalendarEvent: (id: string) => Promise<void>;
    readonly listFolders: () => Promise<{ items: NoteFolder[] }>;
    readonly createFolder: (input: { name: string; color?: string | null; position?: number }) => Promise<NoteFolder>;
    readonly updateFolder: (id: string, input: { name?: string; color?: string | null; position?: number }) => Promise<void>;
    readonly deleteFolder: (id: string) => Promise<void>;
    readonly listNotes: (filters?: { courseId?: string; folderId?: string; bookmarked?: boolean; includeDeleted?: boolean }) => Promise<{ items: Note[] }>;
    readonly getNote: (id: string) => Promise<Note | null>;
    readonly searchNotes: (query: string, limit?: number) => Promise<{ items: NoteSearchResult[] }>;
    readonly createNote: (input: { title?: string; contentMd?: string; courseId?: string | null; folderId?: string | null; tags?: string[] }) => Promise<Note>;
    readonly updateNote: (id: string, input: { title?: string; contentMd?: string; courseId?: string | null; folderId?: string | null; bookmarked?: boolean; tags?: string[] }) => Promise<void>;
    readonly deleteNote: (id: string) => Promise<void>;
    readonly restoreNote: (id: string) => Promise<void>;
    readonly bookmarkNote: (id: string, bookmarked: boolean) => Promise<void>;
    readonly setNoteTags: (id: string, tags: string[]) => Promise<void>;
    readonly listNoteTags: () => Promise<{ items: string[] }>;
    readonly exportNotes: () => Promise<{ markdown: string }>;
    readonly importNote: (input: { name: string; contentMd: string; courseId?: string | null; folderId?: string | null }) => Promise<Note>;
    readonly listMistakes: (filters?: { courseId?: string; dueOnly?: boolean; includeDeleted?: boolean }) => Promise<{ items: Mistake[] }>;
    readonly getMistake: (id: string) => Promise<Mistake | null>;
    readonly createMistake: (input: { courseId?: string | null; source?: string; problemMd: string; userAnswerMd?: string | null; correctAnswerMd?: string | null; causeTag?: string | null }) => Promise<Mistake>;
    readonly updateMistake: (id: string, input: { courseId?: string | null; problemMd?: string; userAnswerMd?: string | null; correctAnswerMd?: string | null; causeTag?: string | null }) => Promise<void>;
    readonly deleteMistake: (id: string) => Promise<void>;
    readonly restoreMistake: (id: string) => Promise<void>;
    readonly reviewMistake: (id: string, wrongAgain?: boolean) => Promise<Mistake>;
    readonly addMistakeImage: (id: string, input: { name: string; mime: string; dataBase64: string }) => Promise<MistakeAttachment>;
    readonly getMistakeImage: (id: string) => Promise<{ mime: string; dataBase64: string }>;
    readonly removeMistakeImage: (id: string) => Promise<void>;
    readonly addLink: (input: { fromKind: EntityKind; fromId: string; toKind: EntityKind; toId: string }) => Promise<EntityLink>;
    readonly removeLink: (id: string) => Promise<void>;
    readonly listLinks: (kind: EntityKind, target: string) => Promise<{ items: EntityLink[] }>;
    readonly getCourseProgress: (courseId: string) => Promise<CourseProgress>;
    readonly listTrashed: () => Promise<TrashedItems>;
    readonly purgeTrash: () => Promise<Record<'terms' | 'courses' | 'lectures' | 'tasks' | 'exams', number>>;
  };
  /** 계정/기기/클라우드 상태 — 현재 범위는 Google만 (ACCOUNT-01) */
  readonly account: {
    readonly getStatus: () => Promise<CloudConfigStatus>;
    readonly getDeviceId: () => Promise<string>;
    readonly signIn: () => Promise<AccountAuthStatus>;
    readonly complete: (callback: { state?: unknown; code?: unknown; error?: unknown }) => Promise<AccountAuthStatus>;
    readonly cancel: () => Promise<AccountAuthStatus>;
    readonly identity: () => Promise<AccountAuthStatus>;
    readonly refresh: () => Promise<AccountAuthStatus>;
    readonly logout: () => Promise<AccountAuthStatus>;
    readonly onAuthStatus: (callback: (status: AccountAuthStatus) => void) => () => void;
    readonly syncStatus: () => Promise<CloudSyncState>;
    readonly syncPreview: () => Promise<SyncPreview>;
    readonly sync: () => Promise<SyncResult>;
    readonly importRemote: (consent: boolean) => Promise<SyncResult>;
    readonly pauseSync: (paused: boolean) => Promise<CloudSyncState>;
    readonly onSyncStatus: (callback: (status: CloudSyncState) => void) => () => void;
    readonly conflicts: () => Promise<CloudConflict[]>;
    readonly resolveConflict: (id: string, choice: 'local' | 'remote') => Promise<SyncResult>;
    readonly devices: () => Promise<CloudDevice[]>;
    readonly renameDevice: (id: string, name: string) => Promise<CloudDevice>;
    readonly revokeDevice: (id: string) => Promise<boolean>;
    readonly profile: () => Promise<CloudProfile | null>;
    readonly saveProfile: (input: { displayName: string; theme: 'dark' | 'light' | 'system'; reducedMotion: boolean }) => Promise<CloudProfile>;
    readonly exportData: () => Promise<AccountExport>;
    readonly deleteAccount: (confirmation: string) => Promise<{ deleted: boolean; localDataPreserved: boolean }>;
    readonly confirmationPhrase: () => Promise<string>;
    readonly accounts: () => Promise<LocalAccount[]>;
    readonly switchAccount: (id: string) => Promise<AccountAuthStatus>;
  };
  /** 업데이트 — 신뢰된 피드만 사용, 다운로드/재시작은 사용자 명시 동의 후 (GOAL-10-1) */
  readonly updates: {
    readonly getStatus: () => Promise<UpdateStatus>;
    readonly check: () => Promise<UpdateStatus>;
    readonly download: () => Promise<UpdateStatus>;
    readonly install: () => Promise<UpdateStatus>;
    readonly restart: () => Promise<void>;
    readonly onStatus: (callback: (status: UpdateStatus) => void) => () => void;
  };
};

declare global {
  interface Window {
    studyhub?: StudyHubApi;
  }
}

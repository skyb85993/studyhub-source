import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  session,
  shell,
  Menu,
  nativeImage,
  nativeTheme,
  screen,
  safeStorage,
  clipboard,
  Tray,
  globalShortcut,
  net,
  powerMonitor,
} from 'electron';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { buildCsp } from './csp';
import { buildWebPreferences, buildPreloadPath, dirnameOf } from './window-options';
import { isAllowedSenderUrl, isSafeExternalUrl } from './security';
import { clampWindowBounds, type Rect } from './window-bounds';
import {
  IpcChannels,
  parseAppInfo,
  parseLegacyMigrationInput,
  parseSettingsSetPayload,
  parseRootIdPayload,
  parseSearchRequestPayload,
  parseFileIdPayload,
  parseHistoryRecordPayload,
  parseFavoriteTogglePayload,
  parseDocumentSearchRequest,
  parseReadRangeRequest,
  parseSectionsRequest,
  parseViewerOpenRequest,
  parseViewerCloseRequest,
  parseTagPayload,
  parseBookmarkAddPayload,
  parseBookmarkRemovePayload,
  parseShortcutPayload,
  parseShortcutEnabledPayload,
  parseQuickSearchDismissPayload,
  type AppInfo,
  type SystemStatus,
} from '../shared/ipc';
import { parseSyncInvoke } from '../shared/sync';
import { searchFiles } from './search/search';
import { listHistory, recordHistory, clearHistory } from './search/history';
import { listFavorites, toggleFavorite } from './search/favorites';
import { createFileActions, type FileActionDeps } from './search/file-actions';
import { UserFacingError } from './db/errors';
import { SETTINGS_DEFAULTS, type StudyHubSettings } from '../shared/settings';
import { createDbService, type DbService } from './db/service';
import { DbError, toDbErrorMessage } from './db/errors';
import { createLogger } from './log';
import { createCredentialStore } from './credentials';
import { createSessionMarkerStore, type LastExitState } from './session-state';
import { createIndexingService, type IndexingService } from './indexer/manager';
import type { IndexedRoot } from './indexer/store';
import { createDocumentExtractionService, type DocumentExtractionService } from './documents/manager';
import { searchDocumentContent } from './documents/store';
import { createDocumentViewer, type DocumentViewer } from './documents/viewer';
import * as learnService from './learn/service';
import * as notesService from './learn/notes';
import { getDashboardSnapshot } from './dashboard/service';
import { createSyncManager, type SyncManager } from './sync/manager';
import { nodeGraphFetch } from './sync/microsoft/http';
import { indexDownloadedFile } from './sync/microsoft/indexing';
import { nodeGoogleFetch } from './sync/google/http-node';
import { createAIManager, type AIManager } from './ai/manager';
import { parseLearnInvoke } from '../shared/learn';
import { createReminderScheduler, type ReminderScheduler } from './calendar/reminder-scheduler';
import { createDocumentOcrService, type DocumentOcrService } from './documents/ocr-manager';
import {
  addBookmark,
  addTag,
  clearRecent,
  listAllTags,
  listBookmarks,
  listTags,
  removeBookmark,
  removeRecent,
  removeTag,
} from './documents/ocr-store';
import { readAllSettings } from './db/settings';
import { existsSync } from 'node:fs';
import { createDesktopService, type DesktopService, type DesktopStatus } from './desktop/service';
import { createUpdateService, type UpdateService } from './updates/service';
import { loadCloudConfig } from './account/config';
import { createAccountAuthService, type AccountAuthService } from './account/auth';
import { createCloudSyncService, type CloudSyncService } from './account/sync';
import { applyRemoteChange } from './account/sync-local';
import { createSupabaseTransport } from './account/supabase-transport';
import { createDeviceService, type DeviceService } from './account/devices';
import { createPrivacyService, type PrivacyService } from './account/privacy';
import { randomUUID } from 'node:crypto';
import { isUuid } from '../shared/account';
import { STARTUP_MINIMIZED_FLAG } from './desktop/startup';
import { createSingleFlight, decideBackgroundBehavior, shouldBroadcastProgress } from './desktop/background';
import { buildTrayMenuModel } from './desktop/tray';

const currentDir = dirnameOf(import.meta.url);
const devServerUrl = process.env.ELECTRON_RENDERER_URL;

// 테스트/포터블 모드용 격리된 userData 경로 (운영 기본값은 OS 기본 경로 사용)
// 운영 환경에서는 이 변수를 설정하지 말 것.
if (process.env.STUDYHUB_USER_DATA_DIR) {
  const testPath = process.env.STUDYHUB_USER_DATA_DIR;
  if (!testPath || testPath.length > 500 || /[<>"|?*]/.test(testPath)) {
    throw new Error('STUDYHUB_USER_DATA_DIR 값이 유효하지 않습니다.');
  }
  mkdirSync(testPath, { recursive: true });
  app.setPath('userData', testPath);
}
const isDev = !app.isPackaged && Boolean(devServerUrl);
const appVersion = app.getVersion();

// 단일 인스턴스: 두 번째 실행은 기존 창을 복원/포커스하고 스스로 종료한다 (중복 창/트레이 금지).
const obtainedSingleInstanceLock = app.requestSingleInstanceLock();
if (!obtainedSingleInstanceLock) {
  app.exit(0);
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
}

// 디스크에 기록하지 않는 개발 진단
const logger = createLogger({
  level: process.env.STUDYHUB_DEBUG === '1' ? 'debug' : 'warn',
});
// 비정상 종료 감지 (userData/session-state.json)
const sessionMarker = createSessionMarkerStore({
  filePath: join(app.getPath('userData'), 'session-state.json'),
});
// OS 키체인 자격증명 저장소 (Main 전용, safeStorage). 암호화 불가 환경에서는 fail-closed.
const credentialStore = createCredentialStore({
  safeStorage,
  filePath: join(app.getPath('userData'), 'credentials.enc.json'),
});
let lastExitState: LastExitState = { abnormal: false };

let mainWindow: BrowserWindow | null = null;
let desktopService: DesktopService | null = null;
let updateService: UpdateService | null = null;
let accountAuth: AccountAuthService | null = null;
let cloudSync: CloudSyncService | null = null;
let deviceService: DeviceService | null = null;
let privacyService: PrivacyService | null = null;
let isQuitting = false;
/** 전역 빠른 검색 세션: 숨김 상태에서 호출됐다면 Esc로 다시 숨긴다 */
let quickSearchSession: { wasHidden: boolean } | null = null;
/** 백그라운드 정책이 자동 일시정지한 인덱싱인지 (사용자의 수동 일시정지와 구분) */
let backgroundAutoPausedIndexing = false;
let indexingPausedByUser = false;
/** 계정별 동기화 중복 실행 방지 (워커 겹침/제어기 덮어쓰기 방지) */
const syncSingleFlight = createSingleFlight();
const launchMinimizedRequested = process.argv.includes(STARTUP_MINIMIZED_FLAG);

let dbService: DbService | null = null;
let indexingService: IndexingService | null = null;
let documentExtractionService: DocumentExtractionService | null = null;
let documentViewer: DocumentViewer | null = null;
let documentOcrService: DocumentOcrService | null = null;
let syncManager: SyncManager | null = null;
let aiManager: AIManager | null = null;
let reminderScheduler: ReminderScheduler | null = null;
/** 에이전트 nav.open 도구가 마지막으로 연 라우트 — 되돌리기 stale 검증에 사용 */
let lastAgentRoute = 'dashboard';
function broadcastAgentRoute(route: string): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(IpcChannels.agentNavigate, route);
  }
}

/**
 * OCR 언어 데이터(traineddata) 디렉터리 해석.
 * 개발: 저장소 vendor/tessdata, 패키징: resources/tessdata (extraResources). 없으면 명시적 실행만 실패로 처리.
 */
function resolveTessdataDir(): string {
  const candidates = [
    join(currentDir, '..', '..', 'vendor', 'tessdata'),
    join(process.resourcesPath ?? '', 'tessdata'),
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

/** 앱 정보는 IPC로만 제공 (값은 계약으로 검증) */
function collectAppInfo(): AppInfo {
  return parseAppInfo({
    appName: 'StudyHub',
    appVersion,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    arch: process.arch,
    platform: process.platform,
    osRelease: process.getSystemVersion(),
  });
}

function isAllowedSender(senderUrl: string | undefined): boolean {
  return isAllowedSenderUrl(senderUrl ?? '', devServerUrl);
}

/** 발신자가 우리 렌더러인지 검증 후 창 조작을 수행한다 */
function withAllowedSender(
  event: Electron.IpcMainInvokeEvent,
  action: (window: BrowserWindow) => void,
): void {
  if (!isAllowedSender(event.senderFrame?.url)) {
    throw new Error('허용되지 않은 발신자의 IPC 요청입니다.');
  }
  const window = BrowserWindow.fromWebContents(event.sender);
  if (window) action(window);
}

function requireAllowedSender(event: Electron.IpcMainInvokeEvent): void {
  if (!isAllowedSender(event.senderFrame?.url)) {
    throw new Error('허용되지 않은 발신자의 IPC 요청입니다.');
  }
}

function requireDb(): DbService {
  if (!dbService) {
    throw new DbError('DB_OPEN_FAILED', '데이터베이스가 준비되지 않았습니다.');
  }
  return dbService;
}

/** IPC 경계에서 서비스 예외를 한국어 메시지로 정규화 */
function ipc<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    // 상세 원인(경로/SQL 등)은 Main 로그에만 남긴다
    logger.error('IPC_ERROR', summarizeError(error));
    throw new Error(toDbErrorMessage(error), { cause: error });
  }
}

async function ipcAsync<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    logger.error('IPC_ERROR', summarizeError(error));
    throw new Error(toDbErrorMessage(error), { cause: error });
  }
}

/** 문서 경로/본문이 로그나 IPC 원시 오류에 포함되지 않도록 별도로 정규화한다. */
async function documentIpcAsync<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as NodeJS.ErrnoException).code) : 'FAILED';
    logger.error('DOCUMENT_IPC_ERROR', error instanceof UserFacingError ? error.message : `${error instanceof Error ? error.name : 'Error'}:${code}`);
    throw new Error(toDbErrorMessage(error), { cause: error });
  }
}

/** 오류를 로그용 짧은 문자열로 (message + code 정도만, 스택/경로는 마스킹 계층이 처리) */
function summarizeError(error: unknown): string {
  if (error instanceof DbError) return `${error.code}: ${error.message}`;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

/** 렌더러에 노출되는 설정은 필요한 키만 (내부 키 제외) */
function settingsForRenderer(all: StudyHubSettings) {
  return {
    theme: all.theme,
    motionReducedEnabled: all.motionReducedEnabled,
    updateChannel: all.updateChannel,
    autoUpdateEnabled: all.autoUpdateEnabled,
    updateCheckOnStartup: all.updateCheckOnStartup,
    cloudDeviceId: all.cloudDeviceId,
    cloudSyncAiOptIn: all.cloudSyncAiOptIn,
    onboardingDone: all.onboardingDone,
    workspace: all.workspace,
    ocrAutoEnabled: all.ocrAutoEnabled,
    onedriveHydrationEnabled: all.onedriveHydrationEnabled,
    notificationsEnabled: all.notificationsEnabled,
    notificationQuietHoursEnabled: all.notificationQuietHoursEnabled,
    notificationQuietHoursStart: all.notificationQuietHoursStart,
    notificationQuietHoursEnd: all.notificationQuietHoursEnd,
    dashboardLayout: all.dashboardLayout,
    microsoftClientId: all.microsoftClientId,
    microsoftTenantId: all.microsoftTenantId,
    googleClientId: all.googleClientId,
    aiLocalOnly: all.aiLocalOnly,
    aiAllowLan: all.aiAllowLan,
    aiEmbeddingModel: all.aiEmbeddingModel,
    trayEnabled: all.trayEnabled,
    closeToTray: all.closeToTray,
    startupEnabled: all.startupEnabled,
    startupMinimized: all.startupMinimized,
    globalShortcutEnabled: all.globalShortcutEnabled,
    globalShortcut: all.globalShortcut,
    backgroundTasksEnabled: all.backgroundTasksEnabled,
  };
}

/** 루트 DTO 변환 (내부 타입과 계약이 동일하지만 명시적으로 매핑) */
function rootToDto(root: IndexedRoot) {
  return {
    id: root.id,
    path: root.path,
    displayName: root.displayName,
    status: root.status,
    addedAt: root.addedAt,
    lastScannedAt: root.lastScannedAt,
    fileCount: root.fileCount,
    totalBytes: root.totalBytes,
    errorCount: root.errorCount,
    skippedCount: root.skippedCount,
  };
}

function requireIndexing(): IndexingService {
  if (!indexingService) {
    throw new DbError('DB_OPEN_FAILED', '인덱싱 서비스가 준비되지 않았습니다.');
  }
  return indexingService;
}

function requireDocumentExtraction(): DocumentExtractionService {
  if (!documentExtractionService) {
    throw new DbError('DB_OPEN_FAILED', '문서 추출 서비스가 준비되지 않았습니다.');
  }
  return documentExtractionService;
}

function requireSyncManager(): SyncManager {
  if (!syncManager) {
    throw new DbError('DB_OPEN_FAILED', '연동 서비스가 준비되지 않았습니다.');
  }
  return syncManager;
}

function requireDocumentViewer(): DocumentViewer {
  if (!documentViewer) {
    throw new DbError('DB_OPEN_FAILED', '문서 뷰어가 준비되지 않았습니다.');
  }
  return documentViewer;
}

function requireDocumentOcr(): DocumentOcrService {
  if (!documentOcrService) {
    throw new DbError('DB_OPEN_FAILED', 'OCR 서비스가 준비되지 않았습니다.');
  }
  return documentOcrService;
}

/** 온라인 전용 파일 열기 경고 (사용자가 명시적으로 열기를 요청한 경우에만 호출) */
async function confirmOnlineOnly(fileName: string): Promise<boolean> {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null;
  const options = {
    type: 'warning' as const,
    title: '온라인 전용 파일',
    message: '온라인 전용(클라우드 자리표) 파일입니다',
    detail: `'${fileName}'을(를) 열면 클라우드에서 다운로드가 시작될 수 있습니다. 계속할까요?`,
    buttons: ['열기', '취소'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const result = window
    ? await dialog.showMessageBox(window, options)
    : await dialog.showMessageBox(options);
  return result.response === 0;
}

let fileActions: ReturnType<typeof createFileActions> | null = null;
function requireFileActions(): ReturnType<typeof createFileActions> {
  if (!fileActions) {
    const deps: FileActionDeps = {
      getDb: () => requireDb().getHandle(),
      logger,
      openPath: (path) => shell.openPath(path),
      showItemInFolder: (path) => shell.showItemInFolder(path),
      writeClipboard: (text) => clipboard.writeText(text),
      confirmOnlineOnly,
    };
    fileActions = createFileActions(deps);
  }
  return fileActions;
}

function registerIpcHandlers(): void {
  ipcMain.handle(IpcChannels.appGetInfo, (event) => {
    requireAllowedSender(event);
    return collectAppInfo();
  });

  ipcMain.handle(IpcChannels.windowMinimize, (event) =>
    withAllowedSender(event, (window) => window.minimize()),
  );
  ipcMain.handle(IpcChannels.windowToggleMaximize, (event) =>
    withAllowedSender(event, (window) => {
      if (window.isMaximized()) {
        window.unmaximize();
      } else {
        window.maximize();
      }
    }),
  );
  ipcMain.handle(IpcChannels.windowClose, (event) =>
    withAllowedSender(event, (window) => window.close()),
  );
  ipcMain.handle(IpcChannels.windowIsMaximized, (event) => {
    requireAllowedSender(event);
    const window = BrowserWindow.fromWebContents(event.sender);
    return window?.isMaximized() ?? false;
  });

  ipcMain.handle(IpcChannels.settingsGetAll, (event) => {
    requireAllowedSender(event);
    return ipc(() => settingsForRenderer(requireDb().getSettings()));
  });

  ipcMain.handle(IpcChannels.settingsSet, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { key, value } = parseSettingsSetPayload(payload);
      const db = requireDb();

      // 자동 시작/전역 단축키는 실제 OS 적용이 성공한 경우에만 저장한다 (거짓 ON 금지).
      if (desktopService && (key === 'startupEnabled' || key === 'startupMinimized')) {
        const current = db.getSettings();
        const enabled = key === 'startupEnabled' ? Boolean(value) : current.startupEnabled;
        const minimized = key === 'startupMinimized' ? Boolean(value) : current.startupMinimized;
        const result = desktopService.applyStartup(enabled, minimized);
        if (!result.ok) throw new Error(result.error ?? '자동 시작 설정에 실패했습니다.');
        return {};
      }
      if (desktopService && key === 'globalShortcut') {
        const result = desktopService.setShortcut(value);
        if (!result.ok) throw new Error(result.error ?? '단축키를 등록하지 못했습니다.');
        return {};
      }
      if (desktopService && key === 'globalShortcutEnabled') {
        const result = desktopService.setShortcutEnabled(Boolean(value));
        if (!result.ok) throw new Error(result.error ?? '단축키를 등록하지 못했습니다.');
        return {};
      }

      db.setSetting(key, value);
      desktopService?.applySettingChange(key);
      if (key === 'backgroundTasksEnabled') applyBackgroundVisibility(!windowIsHidden());
      if (key === 'trayEnabled' && value === false && windowIsHidden()) {
        // 트레이를 끄면 숨겨진 창을 복원할 경로가 없으므로 즉시 보여 준다 (고립 방지).
        logger.info('TRAY_DISABLED_RESTORE', '트레이를 껐기 때문에 숨겨진 창을 복원했습니다.');
        showMainWindow();
      }
      // 자동 OCR 정책이 방금 켜졌으면 기존 스캔 PDF를 즉시 자동 투입
      if (key === 'ocrAutoEnabled') documentOcrService?.scheduleAuto();
      if (key === 'onedriveHydrationEnabled') {
        logger.info('ONEDRIVE_HYDRATION', `OneDrive 하이드레이션 설정 변경: ${value}`);
        // 켜는 순간 이전에 "온라인 전용/다운로드 실패"로 건너뛴 항목을 즉시 재투입한다.
        if (value === true) documentExtractionService?.retryUnavailable();
      }
      return {};
    });
  });

  ipcMain.handle(IpcChannels.settingsMigrateLegacy, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const legacy = parseLegacyMigrationInput(payload);
      const migrated = requireDb().migrateLegacy(legacy);
      return { migrated };
    });
  });

  // Windows 통합 실제 상태/전역 단축키 (GOAL-8-1). 발신자 검증 + 응답 계약은 preload에서 재검증.
  ipcMain.handle(IpcChannels.systemGetStatus, (event) => {
    requireAllowedSender(event);
    return ipc(() => getSystemStatus());
  });

  ipcMain.handle(IpcChannels.systemSetShortcut, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { accelerator } = parseShortcutPayload(payload);
      if (!desktopService) throw new Error('Windows 통합 서비스가 준비되지 않았습니다.');
      const result = desktopService.setShortcut(accelerator);
      return { ok: result.ok, error: result.error, status: getSystemStatus() };
    });
  });

  ipcMain.handle(IpcChannels.systemSetShortcutEnabled, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { enabled } = parseShortcutEnabledPayload(payload);
      if (!desktopService) throw new Error('Windows 통합 서비스가 준비되지 않았습니다.');
      const result = desktopService.setShortcutEnabled(enabled);
      return { ok: result.ok, error: result.error, status: getSystemStatus() };
    });
  });

  ipcMain.handle(IpcChannels.systemResetShortcut, (event) => {
    requireAllowedSender(event);
    return ipc(() => {
      if (!desktopService) throw new Error('Windows 통합 서비스가 준비되지 않았습니다.');
      const result = desktopService.resetShortcut();
      return { ok: result.ok, error: result.error, status: getSystemStatus() };
    });
  });

  ipcMain.handle(IpcChannels.quickSearchDismiss, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { mode } = parseQuickSearchDismissPayload(payload);
      dismissQuickSearch(mode);
      return {};
    });
  });

  // AI provider/채팅 (GOAL-7-1): 발신자 프레임 + op/envelope 검증.
  ipcMain.handle(IpcChannels.aiInvoke, (event, request: unknown) => {
    requireAllowedSender(event);
    return ipcAsync(async () => {
      if (!aiManager) throw new DbError('DB_OPEN_FAILED', 'AI 서비스가 준비되지 않았습니다.');
      return aiManager.invoke(request);
    });
  });

  // 연동 프레임워크 (GOAL-6-1): mock provider만 사용, 발신자/입력 envelope 검증 유지.
  ipcMain.handle(IpcChannels.syncInvoke, (event, request: unknown) => {
    requireAllowedSender(event);
    return ipcAsync(async () => {
      // 동기화 중복 시작 방지: 계정별 단일 실행. 실패해도 finally에서 즉시 해제한다.
      let accountKey: string | null = null;
      try {
        const parsed = parseSyncInvoke(request);
        if (parsed.op === 'sync.start') {
          const payload = parsed.payload as { input?: { accountId?: unknown; id?: unknown } } | undefined;
          const id = payload?.input?.accountId ?? payload?.input?.id;
          accountKey = typeof id === 'string' ? id : 'default';
        }
      } catch {
        // 실제 형식 오류는 SyncManager가 한국어 오류로 정규화한다.
      }
      if (accountKey !== null) {
        if (!net.isOnline()) {
          throw new Error('오프라인 상태에서는 동기화를 시작할 수 없습니다.');
        }
        const release = syncSingleFlight.tryStart(accountKey);
        if (!release) throw new Error('이미 같은 계정의 동기화가 진행 중입니다.');
        try {
          return await requireSyncManager().invoke(request);
        } finally {
          release();
        }
      }
      return requireSyncManager().invoke(request);
    });
  });

  // 대시보드 실데이터 스냅샷 (GOAL-5-4): 읽기 전용, 발신자 프레임 검증 유지.
  ipcMain.handle(IpcChannels.dashboardGet, (event) => {
    requireAllowedSender(event);
    return ipc(() => getDashboardSnapshot(requireDb().getHandle()));
  });

  // 학습 관리 IPC (GOAL-5-1): 단일 채널 + op 화이트리스트. 서비스 계층이 모든 입력을 검증한다.
  ipcMain.handle(IpcChannels.learnInvoke, (event, request: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { op, payload } = parseLearnInvoke(request);
      const db = requireDb().getHandle();
      const p = (payload ?? {}) as Record<string, unknown>;
      const input = (p.input ?? {}) as Record<string, unknown>;
      let result: unknown;
      switch (op) {
        case 'terms.list': return { items: learnService.listTerms(db) };
        case 'terms.create': result = learnService.createTerm(db, input); break;
        case 'terms.update': learnService.updateTerm(db, p.id, input); result = undefined; reminderScheduler?.refresh(); break;
        case 'terms.delete': learnService.deleteTerm(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'terms.restore': learnService.restoreTerm(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'courses.list': return {
          items: learnService.listCourses(db, {
            termId: p.termId as string | undefined,
            includeArchived: p.includeArchived as boolean | undefined,
          }),
        };
        case 'courses.create': result = learnService.createCourse(db, input); break;
        case 'courses.update': learnService.updateCourse(db, p.id, input); result = undefined; reminderScheduler?.refresh(); break;
        case 'courses.delete': learnService.deleteCourse(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'courses.restore': learnService.restoreCourse(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'lectures.list': return { items: learnService.listLectures(db, { courseId: p.courseId as string | undefined }) };
        case 'lectures.create': result = learnService.createLecture(db, input); break;
        case 'lectures.update': learnService.updateLecture(db, p.id, input); result = undefined; reminderScheduler?.refresh(); break;
        case 'lectures.delete': learnService.deleteLecture(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'lectures.restore': learnService.restoreLecture(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'materials.list': return {
          items: learnService.listMaterials(db, {
            courseId: p.courseId as string | undefined,
            lectureId: p.lectureId as string | undefined,
          }),
        };
        case 'materials.attach': return learnService.createMaterial(db, input);
        case 'materials.delete': return learnService.deleteMaterial(db, p.id);
        case 'tasks.list': return {
          items: learnService.listTasks(db, {
            courseId: p.courseId as string | undefined,
            view: p.view as 'all' | 'today' | 'upcoming' | 'overdue' | undefined,
            board: p.board as 'todo' | 'doing' | 'done' | undefined,
            priority: p.priority as 'low' | 'normal' | 'high' | undefined,
            sort: p.sort as 'due' | 'priority' | 'title' | 'created' | undefined,
            limit: p.limit as number | undefined,
            offset: p.offset as number | undefined,
          }),
        };
        case 'tasks.get': return learnService.getTaskDetail(db, p.id);
        case 'tasks.create': result = learnService.createTask(db, input); break;
        case 'tasks.update': learnService.updateTask(db, p.id, input); result = undefined; reminderScheduler?.refresh(); break;
        case 'tasks.setStatus': result = learnService.setTaskStatus(db, p.id, p.status); if (result) reminderScheduler?.refresh(); break;
        case 'tasks.toggle': result = learnService.toggleTaskComplete(db, p.id); if (result) reminderScheduler?.refresh(); break;
        case 'tasks.delete': learnService.deleteTask(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'tasks.restore': learnService.restoreTask(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'subtasks.add': result = learnService.createSubtask(db, input); break;
        case 'subtasks.toggle': learnService.toggleSubtask(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'subtasks.delete': learnService.deleteSubtask(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'exams.list': return {
          items: learnService.listExams(db, {
            courseId: p.courseId as string | undefined,
            limit: p.limit as number | undefined,
            offset: p.offset as number | undefined,
          }),
        };
        case 'exams.get': return learnService.getExamDetail(db, p.id);
        case 'exams.create': result = learnService.createExam(db, input); break;
        case 'exams.update': learnService.updateExam(db, p.id, input); result = undefined; reminderScheduler?.refresh(); break;
        case 'exams.delete': learnService.deleteExam(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'exams.restore': learnService.restoreExam(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'scopes.add': result = learnService.createExamScope(db, input); break;
        case 'scopes.delete': learnService.deleteExamScope(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'prep.list': result = { items: learnService.listExamPrep(db, p.examId) }; break;
        case 'prep.add': result = learnService.createExamPrep(db, input); break;
        case 'prep.toggle': learnService.toggleExamPrep(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'prep.delete': learnService.deleteExamPrep(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'events.list': result = {
          items: learnService.listCalendarEvents(db, {
            startAt: p.startAt as string | undefined,
            endAt: p.endAt as string | undefined,
          }),
        };
        break;
        case 'events.get': result = learnService.getCalendarEvent(db, p.id); break;
        case 'events.create': result = learnService.createCalendarEvent(db, input); break;
        case 'events.update': learnService.updateCalendarEvent(db, p.id, input); result = undefined; reminderScheduler?.refresh(); break;
        case 'events.delete': learnService.deleteCalendarEvent(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        case 'events.restore': learnService.restoreCalendarEvent(db, p.id); result = undefined; reminderScheduler?.refresh(); break;
        // ---------- GOAL-5-3: 노트 / 오답노트 / 연결 / 진도 ----------
        case 'folders.list': result = { items: notesService.listFolders(db) }; break;
        case 'folders.create': result = notesService.createFolder(db, input); break;
        case 'folders.update': notesService.updateFolder(db, p.id, input); result = undefined; break;
        case 'folders.delete': notesService.deleteFolder(db, p.id); result = undefined; break;
        case 'notes.list': result = {
          items: notesService.listNotes(db, {
            courseId: p.courseId as string | undefined,
            folderId: p.folderId as string | undefined,
            bookmarked: p.bookmarked === true,
            includeDeleted: p.includeDeleted === true,
          }),
        }; break;
        case 'notes.get': result = notesService.getNote(db, p.id); break;
        case 'notes.search': result = { items: notesService.searchNotes(db, p.query, p.limit as number | undefined) }; break;
        case 'notes.create': result = notesService.createNote(db, input); break;
        case 'notes.update': notesService.updateNote(db, p.id, input); result = undefined; break;
        case 'notes.delete': notesService.deleteNote(db, p.id); result = undefined; break;
        case 'notes.restore': notesService.restoreNote(db, p.id); result = undefined; break;
        case 'notes.bookmark': notesService.updateNote(db, p.id, { bookmarked: p.bookmarked }); result = undefined; break;
        case 'notes.setTags': notesService.updateNote(db, p.id, { tags: input.tags }); result = undefined; break;
        case 'notes.tags': result = { items: notesService.listNoteTags(db) }; break;
        case 'notes.export': result = { markdown: notesService.exportNotesMarkdown(db) }; break;
        case 'notes.import': result = notesService.importNoteMarkdown(db, input); break;
        case 'mistakes.list': result = {
          items: notesService.listMistakes(db, {
            courseId: p.courseId as string | undefined,
            dueOnly: p.dueOnly === true,
            includeDeleted: p.includeDeleted === true,
          }),
        }; break;
        case 'mistakes.get': result = notesService.getMistake(db, p.id); break;
        case 'mistakes.create': result = notesService.createMistake(db, input); break;
        case 'mistakes.update': notesService.updateMistake(db, p.id, input); result = undefined; break;
        case 'mistakes.delete': notesService.deleteMistake(db, p.id); result = undefined; break;
        case 'mistakes.restore': notesService.restoreMistake(db, p.id); result = undefined; break;
        case 'mistakes.review': result = notesService.reviewMistake(db, p.id, input); break;
        case 'mistakes.image.add': result = notesService.addMistakeImage(db, p.id, input); break;
        case 'mistakes.image.get': {
          const image = notesService.getMistakeImage(db, p.id);
          result = { mime: image.mime, dataBase64: image.data.toString('base64') };
          break;
        }
        case 'mistakes.image.remove': notesService.removeMistakeImage(db, p.id); result = undefined; break;
        case 'links.add': result = notesService.addLink(db, input); break;
        case 'links.remove': notesService.removeLink(db, p.id); result = undefined; break;
        case 'links.list': result = { items: notesService.listLinks(db, p.kind, p.id) }; break;
        case 'progress.course': result = notesService.getCourseProgress(db, p.courseId); break;
        case 'trash.list': result = learnService.listTrashed(db); break;
        case 'trash.purge': result = learnService.purgeExpired(db); reminderScheduler?.refresh(); break;
      }
      return result;
    });
  });

  ipcMain.handle(IpcChannels.appGetLastExit, (event) => {
    requireAllowedSender(event);
    return lastExitState;
  });

  ipcMain.handle(IpcChannels.appAckRecovery, (event) => {
    requireAllowedSender(event);
    sessionMarker.acknowledge();
    lastExitState = { abnormal: false };
    return {};
  });

  ipcMain.handle(IpcChannels.indexPickFolder, async (event) => {
    requireAllowedSender(event);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) {
      return { added: false, reason: '창을 찾을 수 없습니다.' };
    }
    const picked = await dialog.showOpenDialog(window, {
      title: '인덱싱할 폴더 선택',
      properties: ['openDirectory'],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { added: false };
    }
    if (!indexingService) {
      throw new DbError('DB_OPEN_FAILED', '인덱싱 서비스가 준비되지 않았습니다.');
    }
    const result = await indexingService.addAndScan(picked.filePaths[0]);
    if (!result.ok) {
      return { added: false, reason: result.reason };
    }
    return { added: true, root: rootToDto(result.root) };
  });

  ipcMain.handle(IpcChannels.indexListRoots, (event) => {
    requireAllowedSender(event);
    return ipc(() => requireIndexing().listRoots().map(rootToDto));
  });

  ipcMain.handle(IpcChannels.indexRemoveRoot, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { rootId } = parseRootIdPayload(payload);
      requireIndexing().removeRoot(rootId);
      return {};
    });
  });

  ipcMain.handle(IpcChannels.indexRescanRoot, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { rootId } = parseRootIdPayload(payload);
      const ok = requireIndexing().rescanRoot(rootId);
      if (!ok) {
        throw new DbError('DB_OPEN_FAILED', '지금은 다시 인덱싱할 수 없습니다 (다른 스캔 진행 중이거나 폴더를 찾을 수 없음).');
      }
      return {};
    });
  });

  ipcMain.handle(IpcChannels.indexPause, (event) => {
    requireAllowedSender(event);
    return ipc(() => {
      requireIndexing().pause();
      indexingPausedByUser = true;
      return {};
    });
  });

  ipcMain.handle(IpcChannels.indexResume, (event) => {
    requireAllowedSender(event);
    return ipc(() => {
      requireIndexing().resume();
      indexingPausedByUser = false;
      backgroundAutoPausedIndexing = false;
      return {};
    });
  });

  ipcMain.handle(IpcChannels.indexCancel, (event) => {
    requireAllowedSender(event);
    return ipc(() => {
      requireIndexing().cancel();
      indexingPausedByUser = false;
      backgroundAutoPausedIndexing = false;
      return {};
    });
  });

  ipcMain.handle(IpcChannels.indexGetStatus, (event) => {
    requireAllowedSender(event);
    return ipc(() => ({ ...requireIndexing().getStatus() }));
  });

  // ---------- 검색 (GOAL-3-2) ----------

  ipcMain.handle(IpcChannels.searchQuery, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => searchFiles(requireDb().getHandle(), parseSearchRequestPayload(payload)));
  });

  ipcMain.handle(IpcChannels.searchOpenFile, async (event, payload: unknown) => {
    requireAllowedSender(event);
    try {
      const { fileId } = parseFileIdPayload(payload);
      return await requireFileActions().open(fileId);
    } catch (error) {
      if (error instanceof UserFacingError) return { ok: false, reason: error.message };
      logger.error('IPC_ERROR', summarizeError(error));
      return { ok: false, reason: '파일을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.' };
    }
  });

  ipcMain.handle(IpcChannels.searchRevealFile, async (event, payload: unknown) => {
    requireAllowedSender(event);
    try {
      const { fileId } = parseFileIdPayload(payload);
      return await requireFileActions().reveal(fileId);
    } catch (error) {
      if (error instanceof UserFacingError) return { ok: false, reason: error.message };
      logger.error('IPC_ERROR', summarizeError(error));
      return { ok: false, reason: '파일을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.' };
    }
  });

  ipcMain.handle(IpcChannels.searchCopyPath, async (event, payload: unknown) => {
    requireAllowedSender(event);
    try {
      const { fileId } = parseFileIdPayload(payload);
      return await requireFileActions().copyPath(fileId);
    } catch (error) {
      if (error instanceof UserFacingError) return { ok: false, reason: error.message };
      logger.error('IPC_ERROR', summarizeError(error));
      return { ok: false, reason: '파일을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.' };
    }
  });

  ipcMain.handle(IpcChannels.searchHistoryList, (event) => {
    requireAllowedSender(event);
    return ipc(() => ({ entries: listHistory(requireDb().getHandle()) }));
  });

  ipcMain.handle(IpcChannels.searchHistoryRecord, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { query } = parseHistoryRecordPayload(payload);
      recordHistory(requireDb().getHandle(), query);
      return {};
    });
  });

  ipcMain.handle(IpcChannels.searchHistoryClear, (event) => {
    requireAllowedSender(event);
    return ipc(() => {
      clearHistory(requireDb().getHandle());
      return {};
    });
  });

  ipcMain.handle(IpcChannels.searchFavoritesList, (event) => {
    requireAllowedSender(event);
    return ipc(() => listFavorites(requireDb().getHandle()));
  });

  ipcMain.handle(IpcChannels.searchFavoritesToggle, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const request = parseFavoriteTogglePayload(payload);
      return toggleFavorite(requireDb().getHandle(), request);
    });
  });

  // ---------- 문서 본문 추출 (GOAL-4-1) ----------

  ipcMain.handle(IpcChannels.documentGetStatus, (event) => {
    requireAllowedSender(event);
    return ipc(() => requireDocumentExtraction().getStatus());
  });

  ipcMain.handle(IpcChannels.documentCancel, (event) => {
    requireAllowedSender(event);
    return ipc(() => {
      requireDocumentExtraction().cancel();
      return {};
    });
  });

  ipcMain.handle(IpcChannels.documentRetryHydration, (event) => {
    requireAllowedSender(event);
    return ipc(() => requireDocumentExtraction().retryUnavailable());
  });

  ipcMain.handle(IpcChannels.documentSearch, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const request = parseDocumentSearchRequest(payload);
      return searchDocumentContent(requireDb().getHandle(), request.query, {
        rootId: request.rootId,
        limit: request.limit,
        offset: request.offset,
        tag: request.tag,
      });
    });
  });

  ipcMain.handle(IpcChannels.documentViewerOpen, async (event, payload: unknown) => {
    requireAllowedSender(event);
    const { fileId, expected } = parseViewerOpenRequest(payload);
    return documentIpcAsync(() => requireDocumentViewer().open(fileId, expected));
  });

  ipcMain.handle(IpcChannels.documentViewerOpenPath, async (event, payload: unknown) => {
    requireAllowedSender(event);
    const rawPath = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>).path : undefined;
    if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.length > 32_767) {
      throw new Error('경로가 올바르지 않습니다.');
    }
    return documentIpcAsync(() => requireDocumentViewer().openPath(rawPath));
  });

  ipcMain.handle(IpcChannels.documentReadRange, async (event, payload: unknown) => {
    requireAllowedSender(event);
    const { fileId, start, end } = parseReadRangeRequest(payload);
    return documentIpcAsync(() => requireDocumentViewer().readRange(fileId, start, end));
  });

  ipcMain.handle(IpcChannels.documentSections, (event, payload: unknown) => {
    requireAllowedSender(event);
    const { fileId, offset, limit, sectionId } = parseSectionsRequest(payload);
    return documentIpcAsync(() => requireDocumentViewer().getSections(fileId, offset, limit, sectionId));
  });

  ipcMain.handle(IpcChannels.documentRecent, (event) => {
    requireAllowedSender(event);
    return ipc(() => requireDocumentViewer().recent());
  });

  ipcMain.handle(IpcChannels.documentPrint, async (event, payload: unknown) => {
    requireAllowedSender(event);
    const { fileId } = parseFileIdPayload(payload);
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('인쇄할 창을 찾을 수 없습니다.');
    // readRange(0,0)은 현재 열린 문서와 identity를 재검증한다. 내용은 읽지 않는다.
    await documentIpcAsync(async () => {
      await requireDocumentViewer().readRange(fileId, 0, 0);
      // 인쇄 대화상자는 사용자의 상호작용이 필요하므로 완료를 기다리지 않는다.
      void window.webContents.print({ printBackground: true });
    });
  });

  ipcMain.handle(IpcChannels.documentClose, (event, payload: unknown) => {
    requireAllowedSender(event);
    const { fileId, ordinal } = parseViewerCloseRequest(payload);
    requireDocumentViewer().close(fileId, ordinal);
    return {};
  });

  // ---------- 선택적 로컬 OCR + 태그/북마크 (GOAL-4-3) ----------

  ipcMain.handle(IpcChannels.documentOcrRun, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { fileId } = parseFileIdPayload(payload);
      return requireDocumentOcr().runFile(fileId);
    });
  });

  ipcMain.handle(IpcChannels.documentOcrCancel, (event) => {
    requireAllowedSender(event);
    return ipc(() => {
      requireDocumentOcr().cancel();
      return {};
    });
  });

  ipcMain.handle(IpcChannels.documentOcrStatus, (event) => {
    requireAllowedSender(event);
    return ipc(() => requireDocumentOcr().getStatus());
  });

  ipcMain.handle(IpcChannels.documentTagsList, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { fileId } = parseFileIdPayload(payload);
      return { tags: listTags(requireDb().getHandle(), fileId) };
    });
  });

  ipcMain.handle(IpcChannels.documentTagsAll, (event) => {
    requireAllowedSender(event);
    return ipc(() => ({ items: listAllTags(requireDb().getHandle()) }));
  });

  ipcMain.handle(IpcChannels.documentTagAdd, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { fileId, tag } = parseTagPayload(payload);
      addTag(requireDb().getHandle(), fileId, tag);
      return { tags: listTags(requireDb().getHandle(), fileId) };
    });
  });

  ipcMain.handle(IpcChannels.documentTagRemove, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { fileId, tag } = parseTagPayload(payload);
      removeTag(requireDb().getHandle(), fileId, tag);
      return { tags: listTags(requireDb().getHandle(), fileId) };
    });
  });

  ipcMain.handle(IpcChannels.documentBookmarksList, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { fileId } = parseFileIdPayload(payload);
      return { items: listBookmarks(requireDb().getHandle(), fileId) };
    });
  });

  ipcMain.handle(IpcChannels.documentBookmarkAdd, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { fileId, ordinal, label } = parseBookmarkAddPayload(payload);
      addBookmark(requireDb().getHandle(), fileId, ordinal, label);
      return { items: listBookmarks(requireDb().getHandle(), fileId) };
    });
  });

  ipcMain.handle(IpcChannels.documentBookmarkRemove, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { fileId, ordinal } = parseBookmarkRemovePayload(payload);
      removeBookmark(requireDb().getHandle(), fileId, ordinal);
      return { items: listBookmarks(requireDb().getHandle(), fileId) };
    });
  });

  ipcMain.handle(IpcChannels.documentRecentRemove, (event, payload: unknown) => {
    requireAllowedSender(event);
    return ipc(() => {
      const { fileId } = parseFileIdPayload(payload);
      removeRecent(requireDb().getHandle(), fileId);
      return {};
    });
  });

  ipcMain.handle(IpcChannels.documentRecentClear, (event) => {
    requireAllowedSender(event);
    return ipc(() => {
      clearRecent(requireDb().getHandle());
      return {};
    });
  });

  ipcMain.handle(IpcChannels.accountStatus, (event) => {
    requireAllowedSender(event);
    return loadCloudConfig(app.getPath('userData'), process.resourcesPath ?? '').status;
  });
  ipcMain.handle(IpcChannels.accountDeviceId, (event) => {
    requireAllowedSender(event);
    return requireDb().getSettings().cloudDeviceId;
  });
  ipcMain.handle(IpcChannels.accountIdentity, (event) => {
    requireAllowedSender(event);
    return accountAuth?.getStatus() ?? { state: 'signed-out', message: '계정 서비스가 준비되지 않았습니다.', session: null };
  });
  const requireDeviceService = () => deviceService ?? (() => { throw new Error('기기 서비스가 준비되지 않았습니다.'); })();
  ipcMain.handle(IpcChannels.accountDevices, (event) => {
    requireAllowedSender(event);
    return requireDeviceService().list();
  });
  ipcMain.handle(IpcChannels.accountRenameDevice, (event, payload: unknown) => {
    requireAllowedSender(event);
    const record = payload as { id?: unknown; name?: unknown } | null;
    if (!record || typeof record.id !== 'string' || typeof record.name !== 'string') throw new Error('기기 이름 변경 요청이 올바르지 않습니다.');
    return requireDeviceService().rename(record.id, record.name);
  });
  ipcMain.handle(IpcChannels.accountRevokeDevice, (event, payload: unknown) => {
    requireAllowedSender(event);
    const record = payload as { id?: unknown } | null;
    if (!record || typeof record.id !== 'string') throw new Error('기기 해지 요청이 올바르지 않습니다.');
    return requireDeviceService().revoke(record.id);
  });
  ipcMain.handle(IpcChannels.accountProfile, (event) => {
    requireAllowedSender(event);
    return requireDeviceService().getProfile();
  });
  ipcMain.handle(IpcChannels.accountSaveProfile, (event, payload: unknown) => {
    requireAllowedSender(event);
    const record = payload as { displayName?: unknown; theme?: unknown; reducedMotion?: unknown } | null;
    if (!record || typeof record.displayName !== 'string'
      || !['dark', 'light', 'system'].includes(String(record.theme)) || typeof record.reducedMotion !== 'boolean') {
      throw new Error('프로필 저장 요청이 올바르지 않습니다.');
    }
    return requireDeviceService().saveProfile({
      displayName: record.displayName, theme: record.theme as 'dark' | 'light' | 'system', reducedMotion: record.reducedMotion,
    });
  });
  ipcMain.handle(IpcChannels.accountAccounts, (event) => {
    requireAllowedSender(event);
    return accountAuth?.listAccounts() ?? [];
  });
  ipcMain.handle(IpcChannels.accountSwitch, (event, payload: unknown) => {
    requireAllowedSender(event);
    if (!accountAuth) throw new Error('계정 서비스가 준비되지 않았습니다.');
    if (typeof payload !== 'string' || !isUuid(payload)) throw new Error('전환할 계정 ID가 올바르지 않습니다.');
    return accountAuth.switchAccount(payload);
  });
  ipcMain.handle(IpcChannels.accountExport, (event) => {
    requireAllowedSender(event);
    if (!privacyService) throw new Error('프라이버시 서비스가 준비되지 않았습니다.');
    return privacyService.exportData();
  });
  ipcMain.handle(IpcChannels.accountDelete, (event, payload: unknown) => {
    requireAllowedSender(event);
    if (!privacyService) throw new Error('프라이버시 서비스가 준비되지 않았습니다.');
    if (typeof payload !== 'string') throw new Error('삭제 확인 문구가 올바르지 않습니다.');
    return privacyService.deleteAccount(payload);
  });
  ipcMain.handle(IpcChannels.accountConfirmation, (event) => {
    requireAllowedSender(event);
    return privacyService?.confirmationPhrase() ?? 'DELETE MY ACCOUNT';
  });
  ipcMain.handle(IpcChannels.accountSyncStatus, (event) => {
    requireAllowedSender(event);
    return cloudSync?.status() ?? { accountId: '', deviceId: '', cursor: null, lastSyncAt: null, pending: 0, status: 'offline', message: '동기화 서비스가 준비되지 않았습니다.' };
  });
  ipcMain.handle(IpcChannels.accountSyncPreview, (event) => {
    requireAllowedSender(event);
    return cloudSync?.preview() ?? { pending: 0, byKind: {}, backupRequired: true, aiIncluded: false };
  });
  ipcMain.handle(IpcChannels.accountSync, (event) => {
    requireAllowedSender(event);
    if (!cloudSync) throw new Error('동기화 서비스가 준비되지 않았습니다.');
    return cloudSync.sync();
  });
  ipcMain.handle(IpcChannels.accountImport, (event, payload: unknown) => {
    requireAllowedSender(event);
    if (!cloudSync) throw new Error('동기화 서비스가 준비되지 않았습니다.');
    if (typeof payload !== 'boolean') throw new Error('가져오기 동의 값이 올바르지 않습니다.');
    return cloudSync.importRemote(payload);
  });
  ipcMain.handle(IpcChannels.accountConflicts, (event) => {
    requireAllowedSender(event);
    return cloudSync?.conflicts() ?? [];
  });
  ipcMain.handle(IpcChannels.accountResolveConflict, (event, payload: unknown) => {
    requireAllowedSender(event);
    if (!cloudSync) throw new Error('동기화 서비스가 준비되지 않았습니다.');
    const record = payload as { id?: unknown; choice?: unknown } | null;
    if (!record || typeof record.id !== 'string' || (record.choice !== 'local' && record.choice !== 'remote')) {
      throw new Error('충돌 해결 요청이 올바르지 않습니다.');
    }
    return cloudSync.resolveConflict(record.id, record.choice);
  });
  ipcMain.handle(IpcChannels.accountPause, (event, payload: unknown) => {
    requireAllowedSender(event);
    if (!cloudSync) throw new Error('동기화 서비스가 준비되지 않았습니다.');
    if (typeof payload !== 'boolean') throw new Error('일시정지 값이 올바르지 않습니다.');
    return cloudSync.pause(payload);
  });
  ipcMain.handle(IpcChannels.accountSignIn, (event) => {
    requireAllowedSender(event);
    if (!accountAuth) throw new Error('계정 서비스가 준비되지 않았습니다.');
    return accountAuth.start();
  });
  ipcMain.handle(IpcChannels.accountCallback, (event, payload: unknown) => {
    requireAllowedSender(event);
    if (!accountAuth) throw new Error('계정 서비스가 준비되지 않았습니다.');
    if (typeof payload !== 'object' || payload === null) throw new Error('콜백 형식이 올바르지 않습니다.');
    const callback = payload as { state?: unknown; code?: unknown; error?: unknown };
    return accountAuth.complete(callback);
  });
  ipcMain.handle(IpcChannels.accountCancel, (event) => {
    requireAllowedSender(event);
    if (!accountAuth) throw new Error('계정 서비스가 준비되지 않았습니다.');
    return accountAuth.cancel();
  });
  ipcMain.handle(IpcChannels.accountRefresh, (event) => {
    requireAllowedSender(event);
    if (!accountAuth) throw new Error('계정 서비스가 준비되지 않았습니다.');
    return accountAuth.refresh();
  });
  ipcMain.handle(IpcChannels.accountLogout, (event) => {
    requireAllowedSender(event);
    if (!accountAuth) throw new Error('계정 서비스가 준비되지 않았습니다.');
    return accountAuth.logout();
  });

  // 업데이트: renderer는 상태/의사결정만 전달하고 피드 URL/서명 검증은 Main이 통제한다.
  ipcMain.handle(IpcChannels.updateStatus, (event) => {
    requireAllowedSender(event);
    return updateService?.getStatus() ?? {
      state: 'disabled', version: null, percent: null, notes: null, message: '업데이트 서비스가 준비되지 않았습니다.',
    };
  });
  ipcMain.handle(IpcChannels.updateCheck, (event) => {
    requireAllowedSender(event);
    if (!updateService) throw new Error('업데이트 서비스가 준비되지 않았습니다.');
    return updateService.check();
  });
  ipcMain.handle(IpcChannels.updateDownload, (event) => {
    requireAllowedSender(event);
    if (!updateService) throw new Error('업데이트 서비스가 준비되지 않았습니다.');
    return updateService.download();
  });
  ipcMain.handle(IpcChannels.updateInstall, (event) => {
    requireAllowedSender(event);
    if (!updateService) throw new Error('업데이트 서비스가 준비되지 않았습니다.');
    return updateService.install();
  });
  ipcMain.handle(IpcChannels.updateRestart, (event) => {
    requireAllowedSender(event);
    if (!updateService) throw new Error('업데이트 서비스가 준비되지 않았습니다.');
    return updateService.restart();
  });
}

/** 내비게이션/외부 창 제어: 렌더러는 자기 콘텐츠만 탐색 가능 */
function lockDownWindowContents(window: BrowserWindow): void {
  const { webContents } = window;

  webContents.setWindowOpenHandler(({ url }) => {
    // 새 창 생성 금지. https 링크만 기본 브라우저로 안전하게 연다.
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  webContents.on('will-navigate', (event, url) => {
    if (!isAllowedSender(url)) {
      event.preventDefault();
    }
  });
}

/** 세션 권한 기본 거부 (StudyHub는 카메라/마이크/위치 등 웹 권한이 필요 없음) */
function denyAllPermissions(): void {
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);
}

/** CSP를 응답 헤더로 강제 (index.html에 메타 태그를 두지 않음) */
function applyCspToSession(): void {
  const csp = buildCsp(isDev);
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = { ...(details.responseHeaders ?? {}) };
    // 우리 문서(개발 서버 또는 file:// 프로덕션 로더)에만 CSP를 적용한다.
    if (isAllowedSender(details.url)) {
      responseHeaders['Content-Security-Policy'] = [csp];
    }
    callback({ responseHeaders });
  });
}

const WINDOW_MIN_WIDTH = 960;
const WINDOW_MIN_HEIGHT = 600;

function currentDisplays(): Rect[] {
  return screen.getAllDisplays().map((d) => ({
    x: d.workArea.x,
    y: d.workArea.y,
    width: d.workArea.width,
    height: d.workArea.height,
  }));
}

/** 창 위치 저장은 250ms 디바운스로 묶고, 종료 시에는 마지막 상태를 즉시 저장한다 */
function trackWindowBounds(window: BrowserWindow): void {
  let timer: NodeJS.Timeout | null = null;
  const persist = () => {
    if (!dbService) return;
    const maximized = window.isMaximized();
    const normal = window.getNormalBounds();
    // 모니터 구성/DPI를 함께 저장해 재연결 시 보정 근거로 사용한다.
    let displayId: number | undefined;
    let scaleFactor: number | undefined;
    try {
      const display = screen.getDisplayMatching(normal);
      displayId = display.id;
      scaleFactor = display.scaleFactor;
    } catch {
      // 화면 정보를 얻지 못해도 위치 저장은 계속한다.
    }
    dbService.setSetting('windowBounds', {
      x: normal.x,
      y: normal.y,
      width: normal.width,
      height: normal.height,
      maximized,
      ...(displayId === undefined ? {} : { displayId }),
      ...(scaleFactor === undefined ? {} : { scaleFactor }),
    });
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(persist, 250);
  };
  window.on('resize', schedule);
  window.on('move', schedule);
  window.on('close', () => {
    if (timer) clearTimeout(timer);
    persist();
  });
}

/** 트레이 아이콘 후보 경로 (개발/패키징 모두 지원) */
function resolveTrayIconPath(): string {
  const candidates = [
    join(currentDir, '..', '..', 'resources', 'tray-icon.png'),
    join(app.getAppPath(), 'resources', 'tray-icon.png'),
    join(process.resourcesPath ?? '', 'tray-icon.png'),
  ];
  return candidates.find((candidate) => candidate.length > 0 && existsSync(candidate)) ?? candidates[0];
}

function createTrayImage(): Electron.NativeImage {
  const image = nativeImage.createFromPath(resolveTrayIconPath());
  if (image.isEmpty()) throw new Error('트레이 아이콘을 불러오지 못했습니다.');
  // Windows 트레이는 16px 기준. 고DPI에서는 Electron이 자동 확대한다.
  return image.resize({ width: 16, height: 16 });
}

function trayContextMenu(): Electron.Menu {
  return Menu.buildFromTemplate(
    buildTrayMenuModel().map((item) => {
      if (item.type === 'separator') return { type: 'separator' as const };
      if (item.id === 'open') return { label: item.label, click: () => showMainWindow() };
      if (item.id === 'quick-search') return { label: item.label, click: () => openQuickSearch() };
      return { label: item.label, click: () => quitApplication() };
    }),
  );
}

function windowIsHidden(): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) return true;
  return !mainWindow.isVisible();
}

function getSystemStatus(): SystemStatus {
  const fallback: DesktopStatus = {
    trayEnabled: false,
    trayActive: false,
    closeToTray: false,
    startupEnabled: false,
    startupRegistered: false,
    startupMinimized: true,
    wasOpenedAtLogin: false,
    globalShortcutEnabled: false,
    globalShortcut: 'Alt+Space',
    shortcutRegistered: false,
    shortcutError: null,
    backgroundTasksEnabled: true,
  };
  const base = desktopService?.getStatus() ?? fallback;
  const indexStatus = indexingService?.getStatus().status ?? 'idle';
  return {
    ...base,
    windowVisible: !windowIsHidden(),
    indexingStatus: indexStatus,
    indexingPaused: indexStatus === 'paused',
  };
}

/** 숨김 상태에서는 진행률 IPC를 생략해 유휴 CPU/깨우기를 줄인다. */
function broadcastIfVisible(channel: string, payload: unknown): void {
  if (!shouldBroadcastProgress(!windowIsHidden())) return;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

/** 숨김/복원 시 백그라운드 정책(자동 일시정지/재개)을 적용한다. */
function applyBackgroundVisibility(visible: boolean): void {
  if (!indexingService || !dbService) return;
  const settings = dbService.getSettings();
  const status = indexingService.getStatus();
  const decision = decideBackgroundBehavior(
    { backgroundTasksEnabled: settings.backgroundTasksEnabled },
    {
      windowVisible: visible,
      indexingRunning: status.status === 'scanning',
      indexingPausedByUser: indexingPausedByUser,
      indexingAutoPaused: backgroundAutoPausedIndexing,
      online: net.isOnline(),
    },
  );
  if (decision.pauseIndexing) {
    indexingService.pause();
    backgroundAutoPausedIndexing = true;
    logger.info('BACKGROUND_INDEX_PAUSED', decision.reasons.join(' '));
  }
  if (decision.resumeIndexing) {
    indexingService.resume();
    backgroundAutoPausedIndexing = false;
    logger.info('BACKGROUND_INDEX_RESUMED', decision.reasons.join(' '));
  }
  if (visible && status.status === 'idle') backgroundAutoPausedIndexing = false;
  if (visible && indexingService) {
    // 숨김 동안 생략한 진행률을 복원 시 한 번 동기화한다.
    mainWindow?.webContents.send(IpcChannels.indexProgress, indexingService.getStatus());
  }
}

function showMainWindow(options: { keepQuickSession?: boolean } = {}): BrowserWindow {
  // 트레이/단일 인스턴스/일반 복원은 빠른 검색 세션을 끝낸다 (Esc가 엉뚱하게 숨기지 않도록).
  if (!options.keepQuickSession) quickSearchSession = null;
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
  return mainWindow;
}

function openQuickSearch(): void {
  if (!desktopService?.getStatus().trayActive && windowIsHidden()) {
    // 트레이가 없는데 숨겨진 상태라면 복원 경로가 없으므로 일반 복원으로 처리한다.
    quickSearchSession = null;
  } else {
    quickSearchSession = { wasHidden: windowIsHidden() };
  }
  const win = showMainWindow({ keepQuickSession: true });
  const focusSearch = () => {
    if (!win.isDestroyed()) win.webContents.send(IpcChannels.quickSearchFocus);
  };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', focusSearch);
  else focusSearch();
}

/** 빠른 검색 종료: hide면 숨김 상태에서 호출된 경우에만 다시 숨긴다. */
function dismissQuickSearch(mode: 'hide' | 'stay'): void {
  const session = quickSearchSession;
  quickSearchSession = null;
  if (mode === 'hide' && session?.wasHidden && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.hide();
  }
}

function quitApplication(): void {
  isQuitting = true;
  app.quit();
}

/** 디스플레이 제거/해상도·DPI 변경 후 창이 작업 영역 밖에 남지 않도록 보정한다. */
function ensureWindowsInWorkAreas(): void {
  const displays = currentDisplays();
  if (displays.length === 0) return;
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) continue;
    const bounds = win.getBounds();
    const clamped = clampWindowBounds(bounds, displays, WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT);
    if (clamped.x !== bounds.x || clamped.y !== bounds.y || clamped.width !== bounds.width || clamped.height !== bounds.height) {
      win.setBounds(clamped);
      logger.info('WINDOW_BOUNDS_RECOVERED', `${bounds.x},${bounds.y} ${bounds.width}x${bounds.height} → ${clamped.x},${clamped.y} ${clamped.width}x${clamped.height}`);
    }
  }
}

function createMainWindow(options: { show?: boolean } = {}): BrowserWindow {
  const preload = buildPreloadPath(currentDir);
  const shouldShow = options.show !== false;

  // 저장된 창 위치를 현재 디스플레이에 맞게 보정해 복원한다
  const saved = dbService?.getSettings().windowBounds ?? SETTINGS_DEFAULTS.windowBounds;
  const restored = saved
    ? clampWindowBounds(saved, currentDisplays(), WINDOW_MIN_WIDTH, WINDOW_MIN_HEIGHT)
    : null;

  const window = new BrowserWindow({
    width: restored?.width ?? 1280,
    height: restored?.height ?? 800,
    ...(restored ? { x: restored.x, y: restored.y } : {}),
    minWidth: WINDOW_MIN_WIDTH,
    minHeight: WINDOW_MIN_HEIGHT,
    ...(saved?.maximized ? { maximized: true } : {}),
    show: false,
    title: 'StudyHub',
    // 커스텀 타이틀바는 렌더러가 그린다 (GOAL-1-3). 배경은 OS 테마에 맞춘다.
    frame: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#10151c' : '#f6f7f9',
    webPreferences: buildWebPreferences(preload),
  });

  trackWindowBounds(window);

  // 최대화 상태를 렌더러에 푸시 (아이콘/restore 상태 동기화용)
  window.on('maximize', () => {
    window.webContents.send(IpcChannels.windowMaximizedChanged, { isMaximized: true });
  });
  window.on('unmaximize', () => {
    window.webContents.send(IpcChannels.windowMaximizedChanged, { isMaximized: false });
  });

  window.once('ready-to-show', () => {
    if (shouldShow) window.show();
  });

  // 닫기 = 트레이로 숨김(설정 시) 또는 명시적 종료. 최소화는 작업 표시줄에 남기고 백그라운드 작업만 계속한다.
  window.on('close', (event) => {
    if (isQuitting) return;
    const settings = dbService?.getSettings();
    if (settings?.trayEnabled && settings.closeToTray) {
      event.preventDefault();
      window.hide();
      logger.info('WINDOW_HIDDEN_TO_TRAY', '창을 닫지 않고 트레이로 숨겼습니다.');
      return;
    }
    // 닫기로 종료를 선택한 경우: 트레이가 있어도 백그라운드에 남기지 않는다.
    isQuitting = true;
  });
  window.on('hide', () => applyBackgroundVisibility(false));
  window.on('show', () => applyBackgroundVisibility(true));
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });

  mainWindow = window;
  lockDownWindowContents(window);
  window.webContents.on('destroyed', () => documentViewer?.dispose());

  // 렌더러 프로세스가 비정상 종료하면 다시 불러올지 묻는다
  window.webContents.on('render-process-gone', (_event, details) => {
    logger.error(
      'RENDER_PROCESS_GONE',
      `reason=${String(details.reason)} exitCode=${String(details.exitCode ?? 'unknown')}`,
    );
    void dialog
      .showMessageBox(window, {
        type: 'error',
        title: 'StudyHub 오류',
        message: '화면 프로세스가 예기치 않게 종료되었습니다.',
        detail: '다시 불러오거나 앱을 종료할 수 있습니다.',
        buttons: ['다시 불러오기', '종료'],
        defaultId: 0,
        cancelId: 1,
        noLink: true,
      })
      .then(({ response }) => {
        if (response === 0) {
          window.webContents.reload();
        } else {
          app.quit();
        }
      })
      .catch((error) => logger.error('RENDER_RECOVERY_FAILED', summarizeError(error)));
  });

  if (devServerUrl) {
    void window.loadURL(devServerUrl);
  } else {
    void window.loadFile(join(currentDir, '../renderer/index.html'));
  }

  return window;
}

Menu.setApplicationMenu(null);

app.whenReady().then(async () => {
  applyCspToSession();
  denyAllPermissions();

  // 세션 marker를 가장 먼저 기록해 초기화 중 충돌도 다음 실행 때 감지한다
  lastExitState = sessionMarker.begin();

  if (process.env.STUDYHUB_USER_DATA_DIR) {
    logger.warn('USER_DATA_ISOLATED', 'STUDYHUB_USER_DATA_DIR으로 userData를 격리합니다 (테스트 전용).');
  }
  logger.info('APP_START', `StudyHub 시작 (v${appVersion}, ${process.arch})`, {
    electron: process.versions.electron,
  });
  logger.info(
    'CREDENTIALS',
    credentialStore.isAvailable() ? 'OS 암호화(safeStorage) 사용 가능' : 'OS 암호화 불가 — 자격증명 저장 비활성',
  );
  if (lastExitState.abnormal) {
    logger.warn('ABNORMAL_EXIT', `이전 세션의 비정상 종료 감지 (at=${lastExitState.at ?? 'unknown'})`);
  }
  // DB 초기화: 손상/버전 불일치 시 창을 열지 않고 원인을 알려준다 (데이터는 보존).
  try {
    dbService = await createDbService(app.getPath('userData'));
  } catch (error) {
    const message = toDbErrorMessage(error);
    logger.error('DB_INIT_FAILED', summarizeError(error));
    dialog.showErrorBox(
      'StudyHub 데이터 오류',
      `${message}\n\n기존 데이터 파일은 삭제되지 않았습니다.`,
    );
    app.exit(1);
    return;
  }

  // 기기 UUID는 설치마다 한 번만 생성하고 설정에 보관한다(계정 전환과 무관).
  if (!requireDb().getSettings().cloudDeviceId) {
    requireDb().setSetting('cloudDeviceId', randomUUID());
  }

  const cloudConfig = loadCloudConfig(app.getPath('userData'), process.resourcesPath ?? currentDir);
  accountAuth = createAccountAuthService({
    config: cloudConfig.config,
    status: cloudConfig.status,
    credentials: credentialStore,
    openExternal: async (url) => { await shell.openExternal(url); },
    onEvent: (status) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(IpcChannels.accountEvent, status);
      }
    },
  });

  // ACCOUNT-VERIFY-FINAL: Supabase PostgREST 실전송. 세션/토큰은 Main 밖으로 나가지 않는다.
  const cloudTransport = createSupabaseTransport({
    supabaseUrl: cloudConfig.config.supabaseUrl,
    publishableKey: cloudConfig.config.publishableKey,
    getAccessToken: () => accountAuth?.getAccessToken() ?? Promise.resolve(null),
    getIdentity: () => accountAuth?.getStatus().session?.identity ?? null,
    getDeviceId: () => requireDb().getSettings().cloudDeviceId,
    appVersion,
  });
  cloudSync = createCloudSyncService({
    db: requireDb().getHandle(),
    getAccountId: () => {
      // 격리 E2E에서만 계정 ID를 주입할 수 있다(운영에서는 사용하지 않음).
      const testId = (globalThis as typeof globalThis & { __studyhubAccountId?: string }).__studyhubAccountId
        ?? (process.env.STUDYHUB_USER_DATA_DIR ? process.env.STUDYHUB_TEST_ACCOUNT_ID : undefined);
      return testId ?? accountAuth?.getStatus().session?.identity.id ?? '';
    },
    getDeviceId: () => requireDb().getSettings().cloudDeviceId,
    isReady: () => cloudConfig.status.ready && Boolean(accountAuth?.getStatus().session),
    transport: cloudTransport,
    applyRemote: async (change) => applyRemoteChange(requireDb().getHandle(), change),
    createBackup: async () => requireDb().createBackup() as Promise<{ fileName: string }>,
    onStatus: (s) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(IpcChannels.accountEvent, s);
      }
    },
  });

  deviceService = createDeviceService({
    db: requireDb().getHandle(),
    getAccountId: () => accountAuth?.getStatus().session?.identity.id ?? (process.env.STUDYHUB_USER_DATA_DIR ? process.env.STUDYHUB_TEST_ACCOUNT_ID ?? '' : ''),
    getDeviceId: () => requireDb().getSettings().cloudDeviceId,
  });

  privacyService = createPrivacyService({
    db: requireDb().getHandle(),
    credentials: credentialStore,
    getAccountId: () => accountAuth?.getStatus().session?.identity.id ?? (process.env.STUDYHUB_USER_DATA_DIR ? process.env.STUDYHUB_TEST_ACCOUNT_ID ?? '' : ''),
    createBackup: async () => requireDb().createBackup() as Promise<{ fileName: string }>,
  });

  registerIpcHandlers();

  aiManager = createAIManager({
    db: requireDb().getHandle(),
    credentialStore,
    getLocalOnly: () => readAllSettings(requireDb().getHandle()).aiLocalOnly,
    getAllowLan: () => readAllSettings(requireDb().getHandle()).aiAllowLan,
    getEmbeddingModel: () => readAllSettings(requireDb().getHandle()).aiEmbeddingModel,
    onProgress: (sessionId, event) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(IpcChannels.aiProgress, { sessionId, event });
      }
    },
    agentServices: {
      getViewer: () => requireDocumentViewer(),
      getIndexing: () => requireIndexing(),
      getSync: () => requireSyncManager(),
      navigate: (route) => {
        const previous = lastAgentRoute;
        lastAgentRoute = route;
        broadcastAgentRoute(route);
        // 되돌리기: 이전 라우트로 복원. 이후 다른 내비게이션이 있었다면 verify에서 거부된다.
        return () => { lastAgentRoute = previous; broadcastAgentRoute(previous); };
      },
      currentRoute: () => lastAgentRoute,
      refresh: () => {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) win.webContents.send(IpcChannels.agentRefresh);
        }
      },
    },
  });

  // 연동 프레임워크: Microsoft는 사용자 설정 Client ID가 있을 때만 실.provider를 사용한다.
  const downloadRoot = join(app.getPath('userData'), 'sync-downloads');
  const googleDownloadRoot = join(app.getPath('userData'), 'google-downloads');
  syncManager = createSyncManager({
    db: requireDb().getHandle(),
    credentialStore,
    microsoftFetch: nodeGraphFetch,
    downloadRoot,
    getMicrosoftConfig: () => {
      const all = readAllSettings(requireDb().getHandle());
      // 개발자 소유 데스크톱 등록은 빌드/환경에서 주입한다. 사용자는 일반 화면에서 ID를 입력하지 않는다.
      return { clientId: all.microsoftClientId || process.env.STUDYHUB_DEV_MS_CLIENT_ID || '', tenant: all.microsoftTenantId || 'common' };
    },
    googleFetch: nodeGoogleFetch,
    googleDownloadRoot,
    getGoogleConfig: () => ({
      // 일반 사용자는 환경변수/BYO 입력 없이 번들 공개 설정을 사용한다.
      clientId: readAllSettings(requireDb().getHandle()).googleClientId
        || process.env.STUDYHUB_DEV_GOOGLE_CLIENT_ID
        || cloudConfig.config.googleClientId
        || '',
    }),
    onGoogleFileImported: (accountId, localPath) => {
      const rootId = indexDownloadedFile(requireDb().getHandle(), googleDownloadRoot, accountId, localPath, 'Google Drive 다운로드 (앱 전용)');
      indexingService?.rescanRoot(rootId);
      documentExtractionService?.scheduleRoot(rootId);
    },
    onFileImported: (accountId, localPath) => {
      const rootId = indexDownloadedFile(requireDb().getHandle(), downloadRoot, accountId, localPath);
      indexingService?.rescanRoot(rootId);
      documentExtractionService?.scheduleRoot(rootId);
    },
    onDownloadProgress: (accountId, _fileId, bytes, total) => {
      broadcastIfVisible(IpcChannels.syncProgress, {
        accountId, provider: 'onedrive', phase: 'fetching', processed: bytes, total,
      });
    },
    onProgress: (progress) => {
      broadcastIfVisible(IpcChannels.syncProgress, progress);
    },
    onOAuthComplete: (event) => {
      broadcastIfVisible(IpcChannels.syncOAuthComplete, event);
    },
    // manager는 실제 provider(Microsoft/Google)에서만 openExternal을 호출한다.
    // mock 흐름에서는 호출되지 않으므로 테스트/미설정 환경에서 브라우저가 열리지 않는다.
    oauth: { openExternal: (url) => shell.openExternal(url) },
  });

  // 인덱싱 서비스: 시작 시 interrupted 루트 정리 + 파일 감지 복구
  indexingService = createIndexingService({
    getDb: () => {
      if (!dbService) throw new DbError('DB_OPEN_FAILED', '데이터베이스가 준비되지 않았습니다.');
      return dbService.getHandle();
    },
    getDbPath: () => join(app.getPath('userData'), 'studyhub.db'),
    logger,
    onFilesChanged: (rootId) => {
      documentExtractionService?.scheduleRoot(rootId);
      documentOcrService?.onFilesChanged(rootId);
    },
    onRootRemoved: (rootId) => {
      documentExtractionService?.removeRoot(rootId);
      documentOcrService?.removeRoot(rootId);
    },
    currentDir,
    onProgress: (snapshot) => {
      broadcastIfVisible(IpcChannels.indexProgress, snapshot);
    },
  });
  indexingService.start();

  documentExtractionService = createDocumentExtractionService({
    getDb: () => requireDb().getHandle(),
    logger,
    currentDir,
    onOutcome: (_fileId, rootId, status) => {
      // 추출이 'scanned'로 저장 완료되면 자동 OCR 정책이 켜진 경우 해당 루트만 자동 투입
      if (status === 'scanned') documentOcrService?.scheduleAuto(rootId);
    },
    onProgress: (status) => {
      broadcastIfVisible(IpcChannels.documentProgress, status);
    },
    getHydrationEnabled: () => readAllSettings(requireDb().getHandle()).onedriveHydrationEnabled,
  });
  documentExtractionService.start();
  documentViewer = createDocumentViewer({
    getDb: () => requireDb().getHandle(),
    confirmOnlineOnly,
    logger,
  });

  const tessdataDir = resolveTessdataDir();
  documentOcrService = createDocumentOcrService({
    getDb: () => requireDb().getHandle(),
    logger,
    currentDir,
    tessdataDir,
    getOcrAutoEnabled: () => readAllSettings(requireDb().getHandle()).ocrAutoEnabled,
    onProgress: (status) => {
      broadcastIfVisible(IpcChannels.documentOcrProgress, status);
    },
  });
  documentOcrService.start();

  // 로컬 리마인더 스케줄러 (GOAL-5-2): 과제/시험/일정 알림을 Windows 알림으로 발화
  reminderScheduler = createReminderScheduler({
    getDb: () => requireDb().getHandle(),
    getNotificationsEnabled: () => readAllSettings(requireDb().getHandle()).notificationsEnabled,
    getQuietHours: () => {
      const s = readAllSettings(requireDb().getHandle());
      return { enabled: s.notificationQuietHoursEnabled, start: s.notificationQuietHoursStart, end: s.notificationQuietHoursEnd };
    },
    onNavigate: (route) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
          win.webContents.send(IpcChannels.reminderNavigate, { route });
          win.show();
          win.focus();
        }
      }
    },
    logger,
  });
  reminderScheduler.start();
  if (process.env.STUDYHUB_USER_DATA_DIR) {
    // E2E 격리 환경에서만 알림 클릭 경로를 검증할 수 있도록 노출한다.
    const testGlobals = globalThis as typeof globalThis & { __studyhubReminderScheduler?: ReminderScheduler };
    testGlobals.__studyhubReminderScheduler = reminderScheduler;
  }
  powerMonitor.on('resume', () => {
    logger.info('POWER_RESUME', '시스템 절전 복귀: 알림 스케줄러를 갱신합니다.');
    reminderScheduler?.refresh();
    applyBackgroundVisibility(!windowIsHidden());
  });

  // Windows 통합 (GOAL-8-1): 트레이/전역 단축키/자동 시작의 실제 OS 상태를 관리한다.
  desktopService = createDesktopService({
    getSettings: () => requireDb().getSettings(),
    writeSetting: (key, value) => requireDb().setSetting(key, value),
    createTray: () => new Tray(createTrayImage()),
    createTrayMenu: () => trayContextMenu(),
    shortcut: {
      register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
      unregister: (accelerator) => globalShortcut.unregister(accelerator),
      isRegistered: (accelerator) => globalShortcut.isRegistered(accelerator),
    },
    loginItem: {
      set: (settings) => app.setLoginItemSettings(settings),
      get: (settings) => app.getLoginItemSettings(settings),
    },
    startupTarget: {
      execPath: process.execPath,
      appPath: app.getAppPath(),
      isPackaged: app.isPackaged,
    },
    onOpen: () => showMainWindow(),
    onQuickSearch: () => openQuickSearch(),
    onQuit: () => quitApplication(),
    log: (message, error) => logger.warn(message, error ? summarizeError(error) : ''),
  });
  const startupState = desktopService.initialize();

  // 업데이트: 앱이 패키징되고 피드가 있을 때만 활성. 격리 E2E는 로컬 HTTP 피드만 허용.
  updateService = createUpdateService({
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath ?? currentDir,
    isolated: Boolean(process.env.STUDYHUB_USER_DATA_DIR),
    getPrefs: () => {
      const all = readAllSettings(requireDb().getHandle());
      return {
        autoUpdateEnabled: all.autoUpdateEnabled,
        updateChannel: all.updateChannel,
        updateCheckOnStartup: all.updateCheckOnStartup,
      };
    },
    logger,
    onEvent: (status) => {
      for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send(IpcChannels.updateEvent, status);
      }
    },
  });
  updateService.start();

  const startHidden =
    (launchMinimizedRequested || (startupState.startupMinimized && desktopService.getStatus().wasOpenedAtLogin)) &&
    desktopService.getStatus().trayActive;

  // 테스트 전용 훅: 격리된 userData에서만 동작하며, 운영에서는 절대 설정하지 말 것.
  // 스모크 테스트가 네이티브 폴더 다이얼로그 없이 인덱싱을 검증하기 위한 것.
  const testScanRoot = process.env.STUDYHUB_TEST_SCAN_ROOT;
  if (process.env.STUDYHUB_USER_DATA_DIR && testScanRoot && testScanRoot.length > 0 && testScanRoot.length < 500) {
    logger.warn('TEST_SCAN_ROOT', `테스트 픽스처 폴더를 인덱싱합니다: ${testScanRoot}`);
    void indexingService.addAndScan(testScanRoot);
  }

  mainWindow = createMainWindow({ show: !startHidden });
  logger.info('DESKTOP_INTEGRATION', `트레이=${desktopService.getStatus().trayActive} 시작숨김=${startHidden} 단축키=${desktopService.getStatus().globalShortcut}`);

  screen.on('display-removed', ensureWindowsInWorkAreas);
  screen.on('display-metrics-changed', ensureWindowsInWorkAreas);
  screen.on('display-added', ensureWindowsInWorkAreas);

  app.on('activate', () => {
    // Windows에서는 의미 없지만, macOS에서도 동작하도록 남겨둔다.
    if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
    else showMainWindow();
  });
});

app.on('window-all-closed', () => {
  // 닫기로 종료를 선택했거나 트레이가 없으면 고립된 프로세스를 남기지 않고 종료한다.
  // 트레이가 살아 있는 동안에는 백그라운드 작업(인덱싱/동기화/알림)을 위해 유지한다.
  if (!isQuitting && desktopService?.getStatus().trayActive) return;
  app.quit();
});

// 종료 전 인덱싱 워커/파일 감지를 정리한 뒤 DB를 닫는다 (WAL 체크포인트/잠금 해제)
app.on('before-quit', () => {
  isQuitting = true;
  desktopService?.destroy();
  desktopService = null;
  updateService?.dispose();
  updateService = null;
  accountAuth?.dispose();
  accountAuth = null;
  cloudSync?.dispose();
  cloudSync = null;
  deviceService = null;
  // 서비스가 추적하지 못한 단축키가 있어도 OS 예약을 남기지 않는다.
  globalShortcut.unregisterAll();
  sessionMarker.end();
  reminderScheduler?.stop();
  reminderScheduler = null;
  syncManager?.dispose();
  syncManager = null;
  aiManager?.dispose();
  aiManager = null;
  documentViewer?.dispose();
  documentViewer = null;
  documentOcrService?.dispose();
  documentOcrService = null;
  documentExtractionService?.dispose();
  documentExtractionService = null;
  indexingService?.dispose();
  indexingService = null;
  dbService?.close();
  dbService = null;
});

// 비정상 종료: 로그를 남기고 DB를 닫은 뒤 종료한다.
// 세션 marker는 clean으로 덮어쓰지 않는다 — 다음 실행에서 복구 안내를 표시한다 (재시작 루프 없음).
process.on('uncaughtException', (error) => {
  logger.error('UNCAUGHT_EXCEPTION', summarizeError(error), {
    stack: error instanceof Error ? error.stack ?? '' : String(error),
  });
  try {
    desktopService?.destroy();
    desktopService = null;
    globalShortcut.unregisterAll();
    documentExtractionService?.dispose();
    documentExtractionService = null;
    syncManager?.dispose();
    syncManager = null;
    aiManager?.dispose();
    aiManager = null;
    indexingService?.dispose();
    dbService?.close();
    dbService = null;
  } catch {
    // 닫기 실패는 무시 (어차피 종료)
  }
  dialog.showErrorBox(
    'StudyHub 오류',
    '예기치 않은 오류가 발생했습니다. 다음 실행 시 복구 안내를 표시하며, logs 폴더에 기록됩니다.',
  );
  app.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logger.warn('UNHANDLED_REJECTION', summarizeError(reason));
});

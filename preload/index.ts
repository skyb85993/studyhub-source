import { contextBridge, ipcRenderer, webUtils } from 'electron';
import {
  IpcChannels,
  parseAppInfo,
  parseLegacyMigrationResult,
  parseStudyHubSettings,
  isSystemStatus,
  parseSystemShortcutResult,
  parseShortcutPayload,
  parseQuickSearchDismissPayload,
  isWindowMaximizedChangedPayload,
  isReminderNavigatePayload,
  isUpdateStatus,
  isLastExitPayload,
  isIndexedRootDto,
  isIndexJobStatus,
  parseIndexedRootList,
  parseRootIdPayload,
  parseSearchRequestPayload,
  parseFileIdPayload,
  parseHistoryRecordPayload,
  parseFavoriteTogglePayload,
  parseSearchResponse,
  parseHistoryList,
  parseFavoritesList,
  isFileActionResponse,
  isDocumentExtractionStatus,
  isViewerOpenResponse,
  isViewerSectionsResponse,
  parseDocumentSearchRequest,
  parseDocumentSearchResponse,
  parseReadRangeRequest,
  parseSectionsRequest,
  parseViewerOpenRequest,
  parseViewerCloseRequest,
  parseRecentDocuments,
  parseOcrStatusPayload,
  isOcrStatusPayload,
  parseTagListResponse,
  parseTagsAllResponse,
  parseTagPayload,
  parseBookmarkListResponse,
  parseBookmarkAddPayload,
  parseBookmarkRemovePayload,
  isOcrRunResponse,
  type AppInfo,
  type StudyHubApi,
  type IndexedRootDto,
  type IndexJobStatus,
  type LastExitPayload,
  type LegacyMigrationInput,
  type LegacyMigrationResult,
  type UpdateStatus,
  type CloudConfigStatus,
  type AccountAuthStatus,
  isAccountAuthStatus,
  isCloudConflict,
  isCloudDevice,
  isCloudProfile,
  isCloudSyncState,
  isSyncPreview,
  isSyncResult,
  type AccountExport,
  type LocalAccount,
  type CloudConflict,
  type CloudDevice,
  type CloudProfile,
  type CloudSyncState,
  type SyncPreview,
  type SyncResult,
  type SearchRequest,
  type SearchResponse,
  type SearchHistoryResponse,
  type FavoritesResponse,
  type FavoriteToggleRequest,
  type FileActionResponse,
  type DocumentExtractionStatus,
  type DocumentSearchRequest,
  type DocumentSearchResponse,
  type ViewerOpenResponse,
  type ViewerFileIdentity,
  type ViewerSectionsResponse,
  type RecentDocumentEntry,
  type StudyHubSettings,
  type WindowMaximizedChangedPayload,
  type ReminderNavigatePayload,
  type SystemStatus,
  type SystemShortcutResult,
  type OcrStatusPayload,
  type TagListResponse,
  type TagsAllResponse,
  type BookmarkListResponse,
  type OcrRunResponse,
} from '../shared/ipc';
import type { RendererSettingKey, RendererSettingValueMap } from '../shared/settings';
import { isDashboardSnapshot, type DashboardSnapshot } from '../shared/dashboard';
import type { ProviderId, SyncProgress } from '../shared/sync';
import type {
  Course, Exam, ExamPrepItem, ExamScope, Lecture, Material, Subtask, Task, Term, TrashedItems,
  CalendarEvent, Note, NoteFolder, NoteSearchResult, Mistake, MistakeAttachment, EntityKind, EntityLink, CourseProgress,
} from '../shared/learn';

/**
 * 렌더러에 노출되는 최소 API.
 * - raw ipcRenderer / Node API / fs 접근은 절대 노출하지 않는다.
 * - 채널은 shared 계약에 정의된 것만 사용한다.
 */
const api = {
  async appGetInfo(): Promise<AppInfo> {
    const raw: unknown = await ipcRenderer.invoke(IpcChannels.appGetInfo);
    // 메인 프로세스 응답도 신뢰하지 않고 계약으로 검증한다.
    return parseAppInfo(raw);
  },
  window: {
    minimize(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.windowMinimize) as Promise<void>;
    },
    toggleMaximize(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.windowToggleMaximize) as Promise<void>;
    },
    close(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.windowClose) as Promise<void>;
    },
    isMaximized(): Promise<boolean> {
      return ipcRenderer.invoke(IpcChannels.windowIsMaximized) as Promise<boolean>;
    },
    onMaximizedChanged(callback: (payload: WindowMaximizedChangedPayload) => void): () => void {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (isWindowMaximizedChangedPayload(payload)) {
          callback(payload);
        }
      };
      ipcRenderer.on(IpcChannels.windowMaximizedChanged, listener);
      return () => {
        ipcRenderer.removeListener(IpcChannels.windowMaximizedChanged, listener);
      };
    },
    onQuickSearchFocus(callback: () => void): () => void {
      const listener = () => callback();
      ipcRenderer.on(IpcChannels.quickSearchFocus, listener);
      return () => {
        ipcRenderer.removeListener(IpcChannels.quickSearchFocus, listener);
      };
    },
    onReminderNavigate(callback: (payload: ReminderNavigatePayload) => void): () => void {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (isReminderNavigatePayload(payload)) callback(payload);
      };
      ipcRenderer.on(IpcChannels.reminderNavigate, listener);
      return () => {
        ipcRenderer.removeListener(IpcChannels.reminderNavigate, listener);
      };
    },
    dismissQuickSearch(mode: 'hide' | 'stay'): Promise<void> {
      const valid = parseQuickSearchDismissPayload({ mode });
      return ipcRenderer.invoke(IpcChannels.quickSearchDismiss, valid) as Promise<void>;
    },
  },
  settings: {
    async getAll(): Promise<StudyHubSettings> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.settingsGetAll);
      return parseStudyHubSettings(raw);
    },
    set<K extends RendererSettingKey>(
      key: K,
      value: RendererSettingValueMap[K],
    ): Promise<void> {
      // Main이 키/값 계약을 다시 검증한다
      return ipcRenderer.invoke(IpcChannels.settingsSet, { key, value }) as Promise<void>;
    },
    async migrateLegacy(input: LegacyMigrationInput): Promise<LegacyMigrationResult> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.settingsMigrateLegacy, input);
      return parseLegacyMigrationResult(raw);
    },
  },
  system: {
    async getStatus(): Promise<SystemStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.systemGetStatus);
      if (!isSystemStatus(raw)) {
        throw new Error('IPC 응답이 SystemStatus 계약을 만족하지 않습니다.');
      }
      return raw;
    },
    async setShortcut(accelerator: string): Promise<SystemShortcutResult> {
      const valid = parseShortcutPayload({ accelerator });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.systemSetShortcut, valid);
      return parseSystemShortcutResult(raw);
    },
    async setShortcutEnabled(enabled: boolean): Promise<SystemShortcutResult> {
      if (typeof enabled !== 'boolean') throw new Error('단축키 사용 설정이 올바르지 않습니다.');
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.systemSetShortcutEnabled, { enabled });
      return parseSystemShortcutResult(raw);
    },
    async resetShortcut(): Promise<SystemShortcutResult> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.systemResetShortcut);
      return parseSystemShortcutResult(raw);
    },
  },
  app: {
    async getLastExit(): Promise<LastExitPayload> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.appGetLastExit);
      if (!isLastExitPayload(raw)) {
        throw new Error('IPC 응답이 LastExitPayload 계약을 만족하지 않습니다.');
      }
      return raw;
    },
    async ackRecovery(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.appAckRecovery) as Promise<void>;
    },
  },
  index: {
    async pickFolder() {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.indexPickFolder);
      if (typeof raw !== 'object' || raw === null) {
        return { added: false };
      }
      const record = raw as Record<string, unknown>;
      if (record.added === true && isIndexedRootDto(record.root)) {
        return { added: true, root: record.root };
      }
      return {
        added: false,
        reason: typeof record.reason === 'string' ? record.reason : undefined,
      };
    },
    async listRoots(): Promise<IndexedRootDto[]> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.indexListRoots);
      return parseIndexedRootList(raw);
    },
    async removeRoot(rootId: string): Promise<void> {
      const { rootId: valid } = parseRootIdPayload({ rootId });
      return ipcRenderer.invoke(IpcChannels.indexRemoveRoot, { rootId: valid }) as Promise<void>;
    },
    async rescanRoot(rootId: string): Promise<void> {
      const { rootId: valid } = parseRootIdPayload({ rootId });
      return ipcRenderer.invoke(IpcChannels.indexRescanRoot, { rootId: valid }) as Promise<void>;
    },
    async pause(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.indexPause) as Promise<void>;
    },
    async resume(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.indexResume) as Promise<void>;
    },
    async cancel(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.indexCancel) as Promise<void>;
    },
    async getStatus(): Promise<IndexJobStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.indexGetStatus);
      if (!isIndexJobStatus(raw)) {
        throw new Error('IPC 응답이 IndexJobStatus 계약을 만족하지 않습니다.');
      }
      return raw;
    },
    onProgress(callback: (status: IndexJobStatus) => void): () => void {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (isIndexJobStatus(payload)) {
          callback(payload);
        }
      };
      ipcRenderer.on(IpcChannels.indexProgress, listener);
      return () => {
        ipcRenderer.removeListener(IpcChannels.indexProgress, listener);
      };
    },
  },
  search: {
    async query(request: SearchRequest): Promise<SearchResponse> {
      const valid = parseSearchRequestPayload(request);
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.searchQuery, valid);
      return parseSearchResponse(raw);
    },
    async openFile(fileId: number): Promise<FileActionResponse> {
      const { fileId: valid } = parseFileIdPayload({ fileId });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.searchOpenFile, { fileId: valid });
      if (!isFileActionResponse(raw)) {
        throw new Error('IPC 응답이 FileActionResponse 계약을 만족하지 않습니다.');
      }
      return raw;
    },
    async revealFile(fileId: number): Promise<FileActionResponse> {
      const { fileId: valid } = parseFileIdPayload({ fileId });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.searchRevealFile, { fileId: valid });
      if (!isFileActionResponse(raw)) {
        throw new Error('IPC 응답이 FileActionResponse 계약을 만족하지 않습니다.');
      }
      return raw;
    },
    async copyPath(fileId: number): Promise<FileActionResponse> {
      const { fileId: valid } = parseFileIdPayload({ fileId });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.searchCopyPath, { fileId: valid });
      if (!isFileActionResponse(raw)) {
        throw new Error('IPC 응답이 FileActionResponse 계약을 만족하지 않습니다.');
      }
      return raw;
    },
    async historyList(): Promise<SearchHistoryResponse> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.searchHistoryList);
      return parseHistoryList(raw);
    },
    async recordHistory(query: string): Promise<void> {
      const valid = parseHistoryRecordPayload({ query });
      return ipcRenderer.invoke(IpcChannels.searchHistoryRecord, valid) as Promise<void>;
    },
    async clearHistory(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.searchHistoryClear) as Promise<void>;
    },
    async favoritesList(): Promise<FavoritesResponse> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.searchFavoritesList);
      return parseFavoritesList(raw);
    },
    async toggleFavorite(request: FavoriteToggleRequest): Promise<{ favorited: boolean }> {
      const valid = parseFavoriteTogglePayload(request);
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.searchFavoritesToggle, valid);
      if (
        typeof raw !== 'object' ||
        raw === null ||
        typeof (raw as Record<string, unknown>).favorited !== 'boolean'
      ) {
        throw new Error('IPC 응답이 즐겨찾기 토글 계약을 만족하지 않습니다.');
      }
      return { favorited: (raw as Record<string, unknown>).favorited as boolean };
    },
  },
  ai: (() => {
    const call = (op: string, input?: Record<string, unknown>): Promise<unknown> =>
      ipcRenderer.invoke(IpcChannels.aiInvoke, { op, payload: input ? { input } : undefined });
    return {
      onAgentNavigate: (cb: (route: string) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, route: unknown) => {
          if (typeof route === 'string' && route.length > 0 && route.length <= 60) cb(route);
        };
        ipcRenderer.on(IpcChannels.agentNavigate, listener);
        return () => ipcRenderer.removeListener(IpcChannels.agentNavigate, listener);
      },
      onAgentRefresh: (cb: () => void) => {
        const listener = () => cb();
        ipcRenderer.on(IpcChannels.agentRefresh, listener);
        return () => ipcRenderer.removeListener(IpcChannels.agentRefresh, listener);
      },
      listProviders: () => call('providers.list') as ReturnType<NonNullable<StudyHubApi['ai']>['listProviders']>,
      saveProvider: (input: Parameters<NonNullable<StudyHubApi['ai']>['saveProvider']>[0]) =>
        call('providers.save', input) as ReturnType<NonNullable<StudyHubApi['ai']>['saveProvider']>,
      removeProvider: (id: string) => call('providers.remove', { id }) as ReturnType<NonNullable<StudyHubApi['ai']>['removeProvider']>,
      testProvider: (id: string) => call('providers.test', { id }) as ReturnType<NonNullable<StudyHubApi['ai']>['testProvider']>,
      listModels: (id: string) => call('providers.models', { id }) as ReturnType<NonNullable<StudyHubApi['ai']>['listModels']>,
      listSessions: () => call('sessions.list') as ReturnType<NonNullable<StudyHubApi['ai']>['listSessions']>,
      createSession: (input: Parameters<NonNullable<StudyHubApi['ai']>['createSession']>[0]) =>
        call('sessions.create', input) as ReturnType<NonNullable<StudyHubApi['ai']>['createSession']>,
      renameSession: (id: string, title: string) => call('sessions.rename', { id, title }) as ReturnType<NonNullable<StudyHubApi['ai']>['renameSession']>,
      deleteSession: (id: string) => call('sessions.delete', { id }) as ReturnType<NonNullable<StudyHubApi['ai']>['deleteSession']>,
      setSessionModel: (sessionId: string, providerId: string | null, modelId: string | null) =>
        call('sessions.setModel', { sessionId, providerId, modelId }) as ReturnType<NonNullable<StudyHubApi['ai']>['setSessionModel']>,
      setSystemPrompt: (sessionId: string, systemPrompt: string) =>
        call('sessions.setSystemPrompt', { sessionId, systemPrompt }) as ReturnType<NonNullable<StudyHubApi['ai']>['setSystemPrompt']>,
      listMessages: (sessionId: string) => call('messages.list', { sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['listMessages']>,
      sendChat: (input: Parameters<NonNullable<StudyHubApi['ai']>['sendChat']>[0]) =>
        call('chat.send', input) as ReturnType<NonNullable<StudyHubApi['ai']>['sendChat']>,
      cancelChat: (sessionId: string) => call('chat.cancel', { sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['cancelChat']>,
      ragStatus: () => call('rag.status') as ReturnType<NonNullable<StudyHubApi['ai']>['ragStatus']>,
      ragSources: () => call('rag.sources') as ReturnType<NonNullable<StudyHubApi['ai']>['ragSources']>,
      ragReindex: (consentRemote = false) => call('rag.reindex', { consentRemote }) as ReturnType<NonNullable<StudyHubApi['ai']>['ragReindex']>,
      ragCancel: () => call('rag.cancel') as ReturnType<NonNullable<StudyHubApi['ai']>['ragCancel']>,
      ragSearch: (query: string, sourceIds?: string[], consentRemote = false) =>
        call('rag.search', { query, sourceIds, consentRemote }) as ReturnType<NonNullable<StudyHubApi['ai']>['ragSearch']>,
      ragSummary: (query: string, consentRemote = false) =>
        call('rag.summary', { query, consentRemote }) as ReturnType<NonNullable<StudyHubApi['ai']>['ragSummary']>,
      agentTools: () => call('agent.tools') as ReturnType<NonNullable<StudyHubApi['ai']>['agentTools']>,
      agentStart: (input: { sessionId: string; prompt: string; consentRemote?: boolean }) =>
        call('agent.start', input) as ReturnType<NonNullable<StudyHubApi['ai']>['agentStart']>,
      agentApprove: (approvalId: string, sessionId: string) =>
        call('agent.approve', { approvalId, sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['agentApprove']>,
      agentDeny: (approvalId: string, sessionId: string) =>
        call('agent.deny', { approvalId, sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['agentDeny']>,
      agentCancel: (sessionId: string) => call('agent.cancel', { sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['agentCancel']>,
      agentPending: (sessionId?: string) => call('agent.pending', { sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['agentPending']>,
      agentAudit: (sessionId?: string) => call('agent.audit', { sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['agentAudit']>,
      agentUndo: (sessionId: string, token: string) => call('agent.undo', { sessionId, token }) as ReturnType<NonNullable<StudyHubApi['ai']>['agentUndo']>,
      agentUndoList: (sessionId?: string) => call('agent.undoList', { sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['agentUndoList']>,
      onLearningEvent: (cb: (event: import('../shared/learning').LearningEvent) => void) => {
        const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
          if (typeof payload !== 'object' || payload === null) return;
          const record = payload as { event?: { type?: unknown; event?: unknown } };
          if (record.event?.type === 'learning' && record.event.event) {
            cb(record.event.event as import('../shared/learning').LearningEvent);
          }
        };
        ipcRenderer.on(IpcChannels.aiProgress, listener);
        return () => ipcRenderer.removeListener(IpcChannels.aiProgress, listener);
      },
      learningPlan: (input = {}) => call('learning.plan', input) as ReturnType<NonNullable<StudyHubApi['ai']>['learningPlan']>,
      learningQuestions: (input: Parameters<NonNullable<StudyHubApi['ai']>['learningQuestions']>[0]) =>
        call('learning.questions', input) as ReturnType<NonNullable<StudyHubApi['ai']>['learningQuestions']>,
      learningMistakes: (sessionId?: string) =>
        call('learning.mistakes', { sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['learningMistakes']>,
      learningImage: (input: Parameters<NonNullable<StudyHubApi['ai']>['learningImage']>[0]) =>
        call('learning.image', input) as ReturnType<NonNullable<StudyHubApi['ai']>['learningImage']>,
      learningWorkflow: (input: Parameters<NonNullable<StudyHubApi['ai']>['learningWorkflow']>[0]) =>
        call('learning.workflow', input) as ReturnType<NonNullable<StudyHubApi['ai']>['learningWorkflow']>,
      learningCancel: (sessionId?: string) =>
        call('learning.cancel', { sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['learningCancel']>,
      learningExecuteTools: (calls: Array<import('../shared/agent').ToolCall>, sessionId?: string) =>
        call('learning.executeTools', { calls, sessionId }) as ReturnType<NonNullable<StudyHubApi['ai']>['learningExecuteTools']>,
      onProgress(sessionId: string, callback: (event: import('../shared/ai').ChatStreamEvent) => void): () => void {
        const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
          if (typeof payload !== 'object' || payload === null) return;
          const record = payload as { sessionId?: unknown; event?: unknown };
          if (record.sessionId === sessionId && record.event && typeof record.event === 'object') {
            callback(record.event as import('../shared/ai').ChatStreamEvent);
          }
        };
        ipcRenderer.on(IpcChannels.aiProgress, listener);
        return () => ipcRenderer.removeListener(IpcChannels.aiProgress, listener);
      },
      invoke: (op: string, payload?: unknown) => ipcRenderer.invoke(IpcChannels.aiInvoke, { op, payload }) as Promise<unknown>,
    };
  })(),
  sync: (() => {
    const call = (op: string, input?: Record<string, unknown>): Promise<unknown> =>
      ipcRenderer.invoke(IpcChannels.syncInvoke, { op, payload: input ? { input } : undefined });
    return {
      listProviders: () => call('providers.list') as ReturnType<NonNullable<StudyHubApi['sync']>['listProviders']>,
      listAccounts: () => call('accounts.list') as ReturnType<NonNullable<StudyHubApi['sync']>['listAccounts']>,
      startOAuth: (provider: string) => call('oauth.start', { provider }) as ReturnType<NonNullable<StudyHubApi['sync']>['startOAuth']>,
      startReauth: (accountId: string) => call('account.reauth', { accountId }) as ReturnType<NonNullable<StudyHubApi['sync']>['startReauth']>,
      completeOAuth: (input: { sessionId: string; state: string; code: string }) =>
        call('oauth.complete', input) as ReturnType<NonNullable<StudyHubApi['sync']>['completeOAuth']>,
      cancelOAuth: (sessionId: string) => call('oauth.cancel', { sessionId }) as ReturnType<NonNullable<StudyHubApi['sync']>['cancelOAuth']>,
      disconnect: (accountId: string, keepLocal: boolean) =>
        call('account.disconnect', { accountId, keepLocal }) as ReturnType<NonNullable<StudyHubApi['sync']>['disconnect']>,
      syncAccount: (accountId: string) => call('sync.start', { accountId }) as ReturnType<NonNullable<StudyHubApi['sync']>['syncAccount']>,
      cancelSync: (accountId: string) => call('sync.cancel', { accountId }) as ReturnType<NonNullable<StudyHubApi['sync']>['cancelSync']>,
      listConflicts: (accountId?: string) =>
        ipcRenderer.invoke(IpcChannels.syncInvoke, { op: 'conflicts.list', payload: accountId ? { accountId } : undefined }) as ReturnType<NonNullable<StudyHubApi['sync']>['listConflicts']>,
      microsoftConfig: async () => {
        const all = await ipcRenderer.invoke(IpcChannels.settingsGetAll) as { microsoftClientId?: string; microsoftTenantId?: string };
        return { clientIdConfigured: Boolean(all.microsoftClientId), tenant: all.microsoftTenantId || 'common' };
      },
      browseFolders: (accountId: string, folderId?: string | null) =>
        call('microsoft.folders.list', { accountId, folderId: folderId ?? null }) as ReturnType<NonNullable<StudyHubApi['sync']>['browseFolders']>,
      approveFolder: (accountId: string, folderId: string, name: string) =>
        call('microsoft.folders.approve', { accountId, folderId, name }) as ReturnType<NonNullable<StudyHubApi['sync']>['approveFolder']>,
      removeFolder: (accountId: string, folderId: string) =>
        call('microsoft.folders.remove', { accountId, folderId }) as ReturnType<NonNullable<StudyHubApi['sync']>['removeFolder']>,
      downloadFile: (input: { accountId: string; fileId: string; name: string; size: number }) =>
        call('microsoft.download', input) as ReturnType<NonNullable<StudyHubApi['sync']>['downloadFile']>,
      storageUsage: (accountId: string) =>
        call('microsoft.storage.usage', { accountId }) as ReturnType<NonNullable<StudyHubApi['sync']>['storageUsage']>,
      googleConfig: async () => {
        const all = await ipcRenderer.invoke(IpcChannels.settingsGetAll) as { googleClientId?: string };
        return { clientIdConfigured: Boolean(all.googleClientId) };
      },
      gmailMessages: (accountId: string) =>
        call('google.gmail.messages', { accountId }) as ReturnType<NonNullable<StudyHubApi['sync']>['gmailMessages']>,
      gmailFilters: (input: { accountId: string; labelIds: string[]; query: string }) =>
        call('google.gmail.filters', input) as ReturnType<NonNullable<StudyHubApi['sync']>['gmailFilters']>,
      gmailMessage: (accountId: string, messageId: string) =>
        call('google.gmail.message', { accountId, messageId }) as ReturnType<NonNullable<StudyHubApi['sync']>['gmailMessage']>,
      driveDownload: (input: { accountId: string; fileId: string; name: string; size: number }) =>
        call('google.drive.download', input) as ReturnType<NonNullable<StudyHubApi['sync']>['driveDownload']>,
      driveStorageUsage: (accountId: string) =>
        call('google.drive.storage.usage', { accountId }) as ReturnType<NonNullable<StudyHubApi['sync']>['driveStorageUsage']>,
      googleFolders: (accountId: string, folderId?: string | null) =>
        call('google.folders.list', { accountId, folderId: folderId ?? null }) as ReturnType<NonNullable<StudyHubApi['sync']>['googleFolders']>,
      approveGoogleFolder: (accountId: string, folderId: string, name: string) =>
        call('google.folders.approve', { accountId, folderId, name }) as ReturnType<NonNullable<StudyHubApi['sync']>['approveGoogleFolder']>,
      removeGoogleFolder: (accountId: string, folderId: string) =>
        call('google.folders.remove', { accountId, folderId }) as ReturnType<NonNullable<StudyHubApi['sync']>['removeGoogleFolder']>,
      googleCalendars: (accountId: string) =>
        call('google.calendars.list', { accountId }) as ReturnType<NonNullable<StudyHubApi['sync']>['googleCalendars']>,
      selectGoogleCalendar: (accountId: string, calendarId: string, name: string) =>
        call('google.calendars.select', { accountId, calendarId, name }) as ReturnType<NonNullable<StudyHubApi['sync']>['selectGoogleCalendar']>,
      removeGoogleCalendar: (accountId: string, calendarId: string) =>
        call('google.calendars.remove', { accountId, calendarId }) as ReturnType<NonNullable<StudyHubApi['sync']>['removeGoogleCalendar']>,
      googleCalendarConsent: (accountId: string) =>
        call('google.calendar.write.consent', { accountId }) as ReturnType<NonNullable<StudyHubApi['sync']>['googleCalendarConsent']>,
      addGoogleEvent: (input: { accountId: string; calendarId: string; title: string; startAt: string; endAt?: string | null; allDay?: boolean }) =>
        call('google.calendar.addEvent', input) as ReturnType<NonNullable<StudyHubApi['sync']>['addGoogleEvent']>,
      consentWrite: (accountId: string) =>
        call('microsoft.write.consent', { accountId }) as ReturnType<NonNullable<StudyHubApi['sync']>['consentWrite']>,
      addTask: (input: { accountId: string; listId: string; title: string; dueAt?: string | null }) =>
        call('microsoft.tasks.add', input) as ReturnType<NonNullable<StudyHubApi['sync']>['addTask']>,
      resolveConflict: (conflictId: string, resolution: 'local' | 'remote' | 'both') =>
        call('conflicts.resolve', { conflictId, resolution }) as ReturnType<NonNullable<StudyHubApi['sync']>['resolveConflict']>,
      onProgress(callback: (progress: SyncProgress) => void): () => void {
        const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
          if (typeof payload === 'object' && payload !== null && typeof (payload as { accountId?: unknown }).accountId === 'string') {
            callback(payload as SyncProgress);
          }
        };
        ipcRenderer.on(IpcChannels.syncProgress, listener);
        return () => ipcRenderer.removeListener(IpcChannels.syncProgress, listener);
      },
      onOAuthComplete(callback: (event: { accountId: string; provider: ProviderId }) => void): () => void {
        const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
          if (typeof payload !== 'object' || payload === null) return;
          const { accountId, provider } = payload as { accountId?: unknown; provider?: unknown };
          if (typeof accountId !== 'string' || typeof provider !== 'string') return;
          callback({ accountId, provider: provider as ProviderId });
        };
        ipcRenderer.on(IpcChannels.syncOAuthComplete, listener);
        return () => ipcRenderer.removeListener(IpcChannels.syncOAuthComplete, listener);
      },
      invoke: (op: string, payload?: unknown) => ipcRenderer.invoke(IpcChannels.syncInvoke, { op, payload }) as Promise<unknown>,
    };
  })(),
  dashboard: {
    async get(): Promise<DashboardSnapshot> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.dashboardGet);
      if (!isDashboardSnapshot(raw)) {
        throw new Error('IPC 응답이 DashboardSnapshot 계약을 만족하지 않습니다.');
      }
      return raw;
    },
  },
  learn: (() => {
    /** 단일 채널로 학습 관리 op을 전달한다. op 화이트리스트는 Main/shared에서 검증한다. */
    const call = (op: string, payload?: unknown): Promise<unknown> =>
      ipcRenderer.invoke(IpcChannels.learnInvoke, { op, payload });
    return {
      listTerms: () => call('terms.list') as Promise<{ items: Term[] }>,
      createTerm: (input: { name: string; startsAt?: string | null; endsAt?: string | null }) => call('terms.create', { input }) as Promise<Term>,
      updateTerm: (id: string, input: { name?: string; startsAt?: string | null; endsAt?: string | null }) => call('terms.update', { id, input }) as Promise<void>,
      deleteTerm: (id: string) => call('terms.delete', { id }) as Promise<void>,
      restoreTerm: (id: string) => call('terms.restore', { id }) as Promise<void>,
      listCourses: (filters?: { termId?: string; includeArchived?: boolean }) => call('courses.list', filters) as Promise<{ items: Course[] }>,
      createCourse: (input: { termId: string; name: string; instructor?: string | null; color?: string | null; icon?: string | null }) => call('courses.create', { input }) as Promise<Course>,
      updateCourse: (id: string, input: { name?: string; instructor?: string | null; color?: string | null; icon?: string | null; archived?: boolean; termId?: string }) => call('courses.update', { id, input }) as Promise<void>,
      deleteCourse: (id: string) => call('courses.delete', { id }) as Promise<void>,
      restoreCourse: (id: string) => call('courses.restore', { id }) as Promise<void>,
      listLectures: (courseId?: string) => call('lectures.list', { courseId }) as Promise<{ items: Lecture[] }>,
      createLecture: (input: { courseId: string; title: string; week?: number | null }) => call('lectures.create', { input }) as Promise<Lecture>,
      updateLecture: (id: string, input: { title?: string; week?: number | null }) => call('lectures.update', { id, input }) as Promise<void>,
      deleteLecture: (id: string) => call('lectures.delete', { id }) as Promise<void>,
      restoreLecture: (id: string) => call('lectures.restore', { id }) as Promise<void>,
      listMaterials: (filters?: { courseId?: string; lectureId?: string }) => call('materials.list', filters) as Promise<{ items: Material[] }>,
      attachMaterial: (input: { courseId: string; lectureId?: string | null; fileId: number; title?: string }) => call('materials.attach', { input }) as Promise<Material>,
      deleteMaterial: (id: string) => call('materials.delete', { id }) as Promise<void>,
      listTasks: (filters?: Record<string, unknown>) => call('tasks.list', filters) as Promise<{ items: Task[] }>,
      getTask: (id: string) => call('tasks.get', { id }) as Promise<{ task: Task; subtasks: Subtask[] } | null>,
      createTask: (input: Record<string, unknown>) => call('tasks.create', { input }) as Promise<Task>,
      updateTask: (id: string, input: Record<string, unknown>) => call('tasks.update', { id, input }) as Promise<void>,
      setTaskStatus: (id: string, next: 'todo' | 'doing' | 'done') => call('tasks.setStatus', { id, status: next }) as Promise<Task | null>,
      toggleTask: (id: string) => call('tasks.toggle', { id }) as Promise<Task | null>,
      deleteTask: (id: string) => call('tasks.delete', { id }) as Promise<void>,
      restoreTask: (id: string) => call('tasks.restore', { id }) as Promise<void>,
      addSubtask: (input: { taskId: string; title: string }) => call('subtasks.add', { input }) as Promise<Subtask>,
      toggleSubtask: (id: string) => call('subtasks.toggle', { id }) as Promise<void>,
      deleteSubtask: (id: string) => call('subtasks.delete', { id }) as Promise<void>,
      listExams: (filters?: { courseId?: string; limit?: number; offset?: number }) => call('exams.list', filters) as Promise<{ items: Exam[] }>,
      getExam: (id: string) => call('exams.get', { id }) as Promise<{ exam: Exam; scopes: ExamScope[]; prep: ExamPrepItem[] } | null>,
      createExam: (input: Record<string, unknown>) => call('exams.create', { input }) as Promise<Exam>,
      updateExam: (id: string, input: Record<string, unknown>) => call('exams.update', { id, input }) as Promise<void>,
      deleteExam: (id: string) => call('exams.delete', { id }) as Promise<void>,
      restoreExam: (id: string) => call('exams.restore', { id }) as Promise<void>,
      addScope: (input: { examId: string; label: string; content?: string; lectureId?: string | null }) => call('scopes.add', { input }) as Promise<ExamScope>,
      deleteScope: (id: string) => call('scopes.delete', { id }) as Promise<void>,
      listPrep: (examId: string) => call('prep.list', { examId }) as Promise<{ items: ExamPrepItem[] }>,
      addPrep: (input: { examId: string; title: string }) => call('prep.add', { input }) as Promise<ExamPrepItem>,
      togglePrep: (id: string) => call('prep.toggle', { id }) as Promise<void>,
      deletePrep: (id: string) => call('prep.delete', { id }) as Promise<void>,
      listCalendarEvents: (filters?: { startAt?: string; endAt?: string }) => call('events.list', filters) as Promise<{ items: CalendarEvent[] }>,
      getCalendarEvent: (id: string) => call('events.get', { id }) as Promise<CalendarEvent | null>,
      createCalendarEvent: (input: { title: string; startsAt: string; endsAt?: string | null; allDay?: boolean; description?: string | null; location?: string | null; color?: string | null; remindMinutes?: number }) => call('events.create', { input }) as Promise<CalendarEvent>,
      updateCalendarEvent: (id: string, input: { title?: string; startsAt?: string; endsAt?: string | null; allDay?: boolean; description?: string | null; location?: string | null; color?: string | null; remindMinutes?: number }) => call('events.update', { id, input }) as Promise<void>,
      deleteCalendarEvent: (id: string) => call('events.delete', { id }) as Promise<void>,
      restoreCalendarEvent: (id: string) => call('events.restore', { id }) as Promise<void>,
      listFolders: () => call('folders.list') as Promise<{ items: NoteFolder[] }>,
      createFolder: (input: { name: string; color?: string | null; position?: number }) => call('folders.create', { input }) as Promise<NoteFolder>,
      updateFolder: (id: string, input: { name?: string; color?: string | null; position?: number }) => call('folders.update', { id, input }) as Promise<void>,
      deleteFolder: (id: string) => call('folders.delete', { id }) as Promise<void>,
      listNotes: (filters?: { courseId?: string; folderId?: string; bookmarked?: boolean; includeDeleted?: boolean }) => call('notes.list', filters) as Promise<{ items: Note[] }>,
      getNote: (id: string) => call('notes.get', { id }) as Promise<Note | null>,
      searchNotes: (query: string, limit?: number) => call('notes.search', { query, limit }) as Promise<{ items: NoteSearchResult[] }>,
      createNote: (input: { title?: string; contentMd?: string; courseId?: string | null; folderId?: string | null; tags?: string[] }) => call('notes.create', { input }) as Promise<Note>,
      updateNote: (id: string, input: { title?: string; contentMd?: string; courseId?: string | null; folderId?: string | null; bookmarked?: boolean; tags?: string[] }) => call('notes.update', { id, input }) as Promise<void>,
      deleteNote: (id: string) => call('notes.delete', { id }) as Promise<void>,
      restoreNote: (id: string) => call('notes.restore', { id }) as Promise<void>,
      bookmarkNote: (id: string, bookmarked: boolean) => call('notes.bookmark', { id, bookmarked }) as Promise<void>,
      setNoteTags: (id: string, tags: string[]) => call('notes.setTags', { id, input: { tags } }) as Promise<void>,
      listNoteTags: () => call('notes.tags') as Promise<{ items: string[] }>,
      exportNotes: () => call('notes.export') as Promise<{ markdown: string }>,
      importNote: (input: { name: string; contentMd: string; courseId?: string | null; folderId?: string | null }) => call('notes.import', { input }) as Promise<Note>,
      listMistakes: (filters?: { courseId?: string; dueOnly?: boolean; includeDeleted?: boolean }) => call('mistakes.list', filters) as Promise<{ items: Mistake[] }>,
      getMistake: (id: string) => call('mistakes.get', { id }) as Promise<Mistake | null>,
      createMistake: (input: { courseId?: string | null; source?: string; problemMd: string; userAnswerMd?: string | null; correctAnswerMd?: string | null; causeTag?: string | null }) => call('mistakes.create', { input }) as Promise<Mistake>,
      updateMistake: (id: string, input: { courseId?: string | null; problemMd?: string; userAnswerMd?: string | null; correctAnswerMd?: string | null; causeTag?: string | null }) => call('mistakes.update', { id, input }) as Promise<void>,
      deleteMistake: (id: string) => call('mistakes.delete', { id }) as Promise<void>,
      restoreMistake: (id: string) => call('mistakes.restore', { id }) as Promise<void>,
      reviewMistake: (id: string, wrongAgain = false) => call('mistakes.review', { id, input: { wrongAgain } }) as Promise<Mistake>,
      addMistakeImage: (id: string, input: { name: string; mime: string; dataBase64: string }) => call('mistakes.image.add', { id, input }) as Promise<MistakeAttachment>,
      getMistakeImage: (id: string) => call('mistakes.image.get', { id }) as Promise<{ mime: string; dataBase64: string }>,
      removeMistakeImage: (id: string) => call('mistakes.image.remove', { id }) as Promise<void>,
      addLink: (input: { fromKind: EntityKind; fromId: string; toKind: EntityKind; toId: string }) => call('links.add', { input }) as Promise<EntityLink>,
      removeLink: (id: string) => call('links.remove', { id }) as Promise<void>,
      listLinks: (kind: EntityKind, target: string) => call('links.list', { kind, id: target }) as Promise<{ items: EntityLink[] }>,
      getCourseProgress: (courseId: string) => call('progress.course', { courseId }) as Promise<CourseProgress>,
      listTrashed: () => call('trash.list') as Promise<TrashedItems>,
      purgeTrash: () => call('trash.purge') as Promise<Record<'terms' | 'courses' | 'lectures' | 'tasks' | 'exams', number>>,
    };
  })(),
  document: {
    async getStatus(): Promise<DocumentExtractionStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentGetStatus);
      if (!isDocumentExtractionStatus(raw)) {
        throw new Error('IPC 응답이 DocumentExtractionStatus 계약을 만족하지 않습니다.');
      }
      return raw;
    },
    async cancel(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.documentCancel) as Promise<void>;
    },
    async retryHydration(): Promise<number> {
      return ipcRenderer.invoke(IpcChannels.documentRetryHydration) as Promise<number>;
    },
    onProgress(callback: (status: DocumentExtractionStatus) => void): () => void {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (isDocumentExtractionStatus(payload)) callback(payload);
      };
      ipcRenderer.on(IpcChannels.documentProgress, listener);
      return () => {
        ipcRenderer.removeListener(IpcChannels.documentProgress, listener);
      };
    },
    async search(request: DocumentSearchRequest): Promise<DocumentSearchResponse> {
      const valid = parseDocumentSearchRequest(request);
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentSearch, valid);
      return parseDocumentSearchResponse(raw);
    },
    async open(fileId: number, expected?: ViewerFileIdentity): Promise<ViewerOpenResponse> {
      const valid = parseViewerOpenRequest({ fileId, expected });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentViewerOpen, valid);
      if (!isViewerOpenResponse(raw)) throw new Error('IPC 응답이 ViewerOpenResponse 계약을 만족하지 않습니다.');
      return raw;
    },
    async openPath(path: string): Promise<ViewerOpenResponse> {
      if (typeof path !== 'string' || path.length === 0 || path.length > 32_767) throw new Error('경로가 올바르지 않습니다.');
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentViewerOpenPath, { path });
      if (!isViewerOpenResponse(raw)) throw new Error('IPC 응답이 ViewerOpenResponse 계약을 만족하지 않습니다.');
      return raw;
    },
    async openDroppedFile(file: File): Promise<ViewerOpenResponse> {
      // Electron 32+에서는 renderer의 File.path가 제거됐으므로 preload의 webUtils만 사용한다.
      const path = webUtils.getPathForFile(file);
      if (!path) throw new Error('드롭한 파일의 경로를 확인할 수 없습니다.');
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentViewerOpenPath, { path });
      if (!isViewerOpenResponse(raw)) throw new Error('IPC 응답이 ViewerOpenResponse 계약을 만족하지 않습니다.');
      return raw;
    },
    async readRange(request: { fileId: number; start: number; end: number }): Promise<Uint8Array> {
      const valid = parseReadRangeRequest(request);
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentReadRange, valid);
      if (!(raw instanceof Uint8Array)) throw new Error('IPC 응답이 Uint8Array 계약을 만족하지 않습니다.');
      return raw;
    },
    async sections(request: { fileId: number; offset?: number; limit?: number; sectionId?: number }): Promise<ViewerSectionsResponse> {
      const valid = parseSectionsRequest(request);
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentSections, valid);
      if (!isViewerSectionsResponse(raw)) throw new Error('IPC 응답이 ViewerSectionsResponse 계약을 만족하지 않습니다.');
      return raw;
    },
    async recent(): Promise<RecentDocumentEntry[]> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentRecent);
      return parseRecentDocuments(raw);
    },
    async print(fileId: number): Promise<void> {
      const { fileId: valid } = parseFileIdPayload({ fileId });
      return ipcRenderer.invoke(IpcChannels.documentPrint, valid) as Promise<void>;
    },
    async close(fileId: number, ordinal?: number): Promise<void> {
      const valid = parseViewerCloseRequest({ fileId, ordinal });
      return ipcRenderer.invoke(IpcChannels.documentClose, valid) as Promise<void>;
    },
    async ocrRun(fileId: number): Promise<OcrRunResponse> {
      const { fileId: valid } = parseFileIdPayload({ fileId });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentOcrRun, { fileId: valid });
      if (!isOcrRunResponse(raw)) throw new Error('IPC 응답이 OCR 실행 계약을 만족하지 않습니다.');
      return raw;
    },
    async ocrCancel(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.documentOcrCancel) as Promise<void>;
    },
    async ocrStatus(): Promise<OcrStatusPayload> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentOcrStatus);
      return parseOcrStatusPayload(raw);
    },
    onOcrProgress(callback: (status: OcrStatusPayload) => void): () => void {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (isOcrStatusPayload(payload)) callback(payload);
      };
      ipcRenderer.on(IpcChannels.documentOcrProgress, listener);
      return () => {
        ipcRenderer.removeListener(IpcChannels.documentOcrProgress, listener);
      };
    },
    async tagsList(fileId: number): Promise<TagListResponse> {
      const { fileId: valid } = parseFileIdPayload({ fileId });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentTagsList, { fileId: valid });
      return parseTagListResponse(raw);
    },
    async tagsAll(): Promise<TagsAllResponse> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentTagsAll);
      return parseTagsAllResponse(raw);
    },
    async tagAdd(fileId: number, tag: string): Promise<TagListResponse> {
      const valid = parseTagPayload({ fileId, tag });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentTagAdd, valid);
      return parseTagListResponse(raw);
    },
    async tagRemove(fileId: number, tag: string): Promise<TagListResponse> {
      const valid = parseTagPayload({ fileId, tag });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentTagRemove, valid);
      return parseTagListResponse(raw);
    },
    async bookmarksList(fileId: number): Promise<BookmarkListResponse> {
      const { fileId: valid } = parseFileIdPayload({ fileId });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentBookmarksList, { fileId: valid });
      return parseBookmarkListResponse(raw);
    },
    async bookmarkAdd(fileId: number, ordinal: number, label?: string): Promise<BookmarkListResponse> {
      const valid = parseBookmarkAddPayload({ fileId, ordinal, label });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentBookmarkAdd, valid);
      return parseBookmarkListResponse(raw);
    },
    async bookmarkRemove(fileId: number, ordinal: number): Promise<BookmarkListResponse> {
      const valid = parseBookmarkRemovePayload({ fileId, ordinal });
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.documentBookmarkRemove, valid);
      return parseBookmarkListResponse(raw);
    },
    async recentRemove(fileId: number): Promise<void> {
      const { fileId: valid } = parseFileIdPayload({ fileId });
      return ipcRenderer.invoke(IpcChannels.documentRecentRemove, { fileId: valid }) as Promise<void>;
    },
    async recentClear(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.documentRecentClear) as Promise<void>;
    },
  },
  account: {
    async getStatus(): Promise<CloudConfigStatus> {
      return ipcRenderer.invoke(IpcChannels.accountStatus) as Promise<CloudConfigStatus>;
    },
    async getDeviceId(): Promise<string> {
      return ipcRenderer.invoke(IpcChannels.accountDeviceId) as Promise<string>;
    },
    async signIn(): Promise<AccountAuthStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountSignIn);
      if (!isAccountAuthStatus(raw)) throw new Error('IPC 응답이 AccountAuthStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    async complete(callback: { state?: unknown; code?: unknown; error?: unknown }): Promise<AccountAuthStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountCallback, callback);
      if (!isAccountAuthStatus(raw)) throw new Error('IPC 응답이 AccountAuthStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    async cancel(): Promise<AccountAuthStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountCancel);
      if (!isAccountAuthStatus(raw)) throw new Error('IPC 응답이 AccountAuthStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    async identity(): Promise<AccountAuthStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountIdentity);
      if (!isAccountAuthStatus(raw)) throw new Error('IPC 응답이 AccountAuthStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    async refresh(): Promise<AccountAuthStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountRefresh);
      if (!isAccountAuthStatus(raw)) throw new Error('IPC 응답이 AccountAuthStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    async logout(): Promise<AccountAuthStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountLogout);
      if (!isAccountAuthStatus(raw)) throw new Error('IPC 응답이 AccountAuthStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    onAuthStatus(callback: (status: AccountAuthStatus) => void): () => void {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (isAccountAuthStatus(payload)) callback(payload);
      };
      ipcRenderer.on(IpcChannels.accountEvent, listener);
      return () => ipcRenderer.removeListener(IpcChannels.accountEvent, listener);
    },
    async syncStatus(): Promise<CloudSyncState> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountSyncStatus);
      if (!isCloudSyncState(raw)) throw new Error('IPC 응답이 CloudSyncState 계약을 만족하지 않습니다.');
      return raw;
    },
    async syncPreview(): Promise<SyncPreview> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountSyncPreview);
      if (!isSyncPreview(raw)) throw new Error('IPC 응답이 SyncPreview 계약을 만족하지 않습니다.');
      return raw;
    },
    async sync(): Promise<SyncResult> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountSync);
      if (!isSyncResult(raw)) throw new Error('IPC 응답이 SyncResult 계약을 만족하지 않습니다.');
      return raw;
    },
    async importRemote(consent: boolean): Promise<SyncResult> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountImport, consent);
      if (!isSyncResult(raw)) throw new Error('IPC 응답이 SyncResult 계약을 만족하지 않습니다.');
      return raw;
    },
    async pauseSync(paused: boolean): Promise<CloudSyncState> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountPause, paused);
      if (!isCloudSyncState(raw)) throw new Error('IPC 응답이 CloudSyncState 계약을 만족하지 않습니다.');
      return raw;
    },
    async conflicts(): Promise<CloudConflict[]> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountConflicts);
      if (!Array.isArray(raw) || !raw.every(isCloudConflict)) throw new Error('IPC 응답이 CloudConflict 계약을 만족하지 않습니다.');
      return raw;
    },
    async resolveConflict(id: string, choice: 'local' | 'remote'): Promise<SyncResult> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountResolveConflict, { id, choice });
      if (!isSyncResult(raw)) throw new Error('IPC 응답이 SyncResult 계약을 만족하지 않습니다.');
      return raw;
    },
    async devices(): Promise<CloudDevice[]> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountDevices);
      if (!Array.isArray(raw) || !raw.every(isCloudDevice)) throw new Error('IPC 응답이 CloudDevice 계약을 만족하지 않습니다.');
      return raw;
    },
    async renameDevice(id: string, name: string): Promise<CloudDevice> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountRenameDevice, { id, name });
      if (!isCloudDevice(raw)) throw new Error('IPC 응답이 CloudDevice 계약을 만족하지 않습니다.');
      return raw;
    },
    async revokeDevice(id: string): Promise<boolean> {
      return ipcRenderer.invoke(IpcChannels.accountRevokeDevice, { id }) as Promise<boolean>;
    },
    async profile(): Promise<CloudProfile | null> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountProfile);
      if (raw !== null && !isCloudProfile(raw)) throw new Error('IPC 응답이 CloudProfile 계약을 만족하지 않습니다.');
      return raw;
    },
    async saveProfile(input: { displayName: string; theme: 'dark' | 'light' | 'system'; reducedMotion: boolean }): Promise<CloudProfile> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountSaveProfile, input);
      if (!isCloudProfile(raw)) throw new Error('IPC 응답이 CloudProfile 계약을 만족하지 않습니다.');
      return raw;
    },
    async exportData(): Promise<AccountExport> {
      return ipcRenderer.invoke(IpcChannels.accountExport) as Promise<AccountExport>;
    },
    async deleteAccount(confirmation: string): Promise<{ deleted: boolean; localDataPreserved: boolean }> {
      return ipcRenderer.invoke(IpcChannels.accountDelete, confirmation) as Promise<{ deleted: boolean; localDataPreserved: boolean }>;
    },
    async confirmationPhrase(): Promise<string> {
      return ipcRenderer.invoke(IpcChannels.accountConfirmation) as Promise<string>;
    },
    async accounts(): Promise<LocalAccount[]> {
      return ipcRenderer.invoke(IpcChannels.accountAccounts) as Promise<LocalAccount[]>;
    },
    async switchAccount(id: string): Promise<AccountAuthStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.accountSwitch, id);
      if (!isAccountAuthStatus(raw)) throw new Error('IPC 응답이 AccountAuthStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    onSyncStatus(callback: (status: CloudSyncState) => void): () => void {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (isCloudSyncState(payload)) callback(payload);
      };
      ipcRenderer.on(IpcChannels.accountEvent, listener);
      return () => ipcRenderer.removeListener(IpcChannels.accountEvent, listener);
    },
  },
  updates: {
    async getStatus(): Promise<UpdateStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.updateStatus);
      if (!isUpdateStatus(raw)) throw new Error('IPC 응답이 UpdateStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    async check(): Promise<UpdateStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.updateCheck);
      if (!isUpdateStatus(raw)) throw new Error('IPC 응답이 UpdateStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    async download(): Promise<UpdateStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.updateDownload);
      if (!isUpdateStatus(raw)) throw new Error('IPC 응답이 UpdateStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    async install(): Promise<UpdateStatus> {
      const raw: unknown = await ipcRenderer.invoke(IpcChannels.updateInstall);
      if (!isUpdateStatus(raw)) throw new Error('IPC 응답이 UpdateStatus 계약을 만족하지 않습니다.');
      return raw;
    },
    async restart(): Promise<void> {
      return ipcRenderer.invoke(IpcChannels.updateRestart) as Promise<void>;
    },
    onStatus(callback: (status: UpdateStatus) => void): () => void {
      const listener = (_event: Electron.IpcRendererEvent, payload: unknown) => {
        if (isUpdateStatus(payload)) callback(payload);
      };
      ipcRenderer.on(IpcChannels.updateEvent, listener);
      return () => ipcRenderer.removeListener(IpcChannels.updateEvent, listener);
    },
  },
} as const;

contextBridge.exposeInMainWorld('studyhub', api);

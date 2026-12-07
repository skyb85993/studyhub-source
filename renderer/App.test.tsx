// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import App from './App';
import { ThemeProvider } from '@/lib/theme';
import { WorkspaceProvider } from '@/lib/workspace';
import type { AppInfo, SearchResponse, SearchResultItem, StudyHubApi, UpdateStatus } from '../shared/ipc';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  delete window.studyhub;
  vi.restoreAllMocks();
});

const APP_INFO: AppInfo = {
  appName: 'StudyHub',
  appVersion: '0.1.0',
  electron: '45.3.4',
  chrome: '138',
  node: '24.0.0',
  arch: 'arm64',
  platform: 'win32',
  osRelease: '10.0.26300.0',
};

/** DB 영속 설정 대신 쓰는 인메모리 브리지 목 (실제 앱에서는 SQLite가 권위 저장소다) */
function makeBridge(onboardingDone: boolean): StudyHubApi {
  const settingsStore = {
    theme: 'system' as const,
    motionReducedEnabled: false,
    updateChannel: 'stable' as const,
    autoUpdateEnabled: false,
    updateCheckOnStartup: false,
    cloudDeviceId: '',
    cloudSyncAiOptIn: false,
    onboardingDone,
    workspace: null,
    ocrAutoEnabled: false,
    onedriveHydrationEnabled: false,
    notificationsEnabled: true,
    notificationQuietHoursEnabled: false,
    notificationQuietHoursStart: '22:00',
    notificationQuietHoursEnd: '07:00',
    dashboardLayout: '{}',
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
    windowBounds: null,
  };
  return {
    appGetInfo: () => Promise.resolve(APP_INFO),
    ai: {
      onAgentNavigate: () => () => undefined,
      onAgentRefresh: () => () => undefined,
      onLearningEvent: () => () => undefined,
      learningPlan: () => Promise.resolve({ days: [], conflicts: [], decisions: [], range: { from: '', to: '' }, unverified: false }),
      learningQuestions: () => Promise.resolve({ questions: [], sourceQuery: '', retrievedSources: 0, rejected: 0, verification: 'unverified' }),
      learningMistakes: () => Promise.resolve({ total: 0, categories: { conceptual: 0, careless: 0, 'time-management': 0, memorization: 0, unknown: 0 }, weakConcepts: [], summary: '', unverified: false }),
      learningImage: () => Promise.resolve({ capability: 'unknown', recognized: [], uncertain: [], answer: '', citations: [], processedRemotely: false, fallbackReason: '비전 미지원', unverified: true }),
      learningWorkflow: () => Promise.resolve({ workflowId: '', kind: 'weekly-plan', steps: [], plan: null, questions: null, analysis: null, undoContracts: [], stopped: 'done', message: '' }),
      learningCancel: () => Promise.resolve({ cancelled: true }),
      learningExecuteTools: () => Promise.resolve({ text: '', toolCalls: [], approvals: [], undoContracts: [], budget: { tokensUsed: 0, tokenLimit: 4000, cost: null, costLimit: 0.5 }, stopped: 'done', usage: null }),
      listProviders: () => Promise.resolve({ items: [] }),
      saveProvider: () => Promise.resolve({ id: 'ai-1' }),
      removeProvider: () => Promise.resolve({ removed: true }),
      testProvider: () => Promise.resolve({ ok: true, latencyMs: 1, models: [], error: null }),
      listModels: () => Promise.resolve({ items: [] }),
      listSessions: () => Promise.resolve({ items: [] }),
      createSession: () => Promise.resolve({ session: { id: 's1', title: '새 대화', systemPrompt: '', providerId: null, modelId: null, createdAt: '', updatedAt: '' } }),
      renameSession: () => Promise.resolve({ renamed: true }),
      deleteSession: () => Promise.resolve({ deleted: true }),
      setSessionModel: () => Promise.resolve({ updated: true }),
      setSystemPrompt: () => Promise.resolve({ updated: true }),
      listMessages: () => Promise.resolve({ items: [] }),
      sendChat: () => Promise.resolve({ message: { id: 'm1', role: 'assistant', content: '', reasoning: null, createdAt: '', latencyMs: 1, usage: null } }),
      cancelChat: () => Promise.resolve({ cancelled: true }),
      ragStatus: () => Promise.resolve({ modelId: 'bge-m3', dimensions: 0, chunks: 0, documents: 0, notes: 0, stale: 0, lastIndexedAt: null, fallback: true }),
      ragSources: () => Promise.resolve({ items: [] }),
      ragReindex: () => Promise.resolve({ phase: 'done', processed: 0, total: 0 }),
      ragCancel: () => Promise.resolve({ cancelled: true }),
      ragSearch: () => Promise.resolve({ query: '', mode: 'keyword', items: [], latencyMs: 0, insufficient: true }),
      ragSummary: () => Promise.resolve({ text: '', citations: [], result: { query: '', mode: 'keyword', items: [], latencyMs: 0, insufficient: true } }),
      agentTools: () => Promise.resolve({ items: [] }),
      agentStart: () => Promise.resolve({ text: '', toolCalls: [], approvals: [], undoContracts: [], budget: { tokensUsed: 0, tokenLimit: 4000, cost: null, costLimit: 0.5 }, stopped: 'fallback', usage: null }),
      agentApprove: () => Promise.resolve({ id: 'a', approved: true }),
      agentDeny: () => Promise.resolve({ id: 'a', approved: false }),
      agentCancel: () => Promise.resolve({ cancelled: true }),
      agentPending: () => Promise.resolve({ items: [] }),
      agentAudit: () => Promise.resolve({ items: [] }),
      agentUndo: () => Promise.resolve({ restored: true }),
      agentUndoList: () => Promise.resolve({ items: [] }),
      onProgress: () => () => {},
      invoke: () => Promise.resolve(),
    },
    sync: {
      listProviders: () => Promise.resolve({ items: [] }),
      listAccounts: () => Promise.resolve({ items: [] }),
      startOAuth: () => Promise.resolve({ sessionId: 's', authorizeUrl: 'http://127.0.0.1/callback', state: 'st', redirectUri: 'http://127.0.0.1/callback', expiresAt: '', mock: true }),
      startReauth: () => Promise.resolve({ sessionId: 's', authorizeUrl: 'http://127.0.0.1/callback', state: 'st', redirectUri: 'http://127.0.0.1/callback', expiresAt: '', mock: true }),
      completeOAuth: () => Promise.resolve({ accountId: 'a', provider: 'microsoft-todo' }),
      cancelOAuth: () => Promise.resolve({ cancelled: true }),
      disconnect: () => Promise.resolve({ accountId: 'a', keptLocal: true }),
      syncAccount: () => Promise.resolve({ accountId: 'a', imported: 0, updated: 0, conflicts: 0 }),
      cancelSync: () => Promise.resolve({ cancelled: true }),
      listConflicts: () => Promise.resolve({ items: [] }),
      microsoftConfig: () => Promise.resolve({ clientIdConfigured: false, tenant: 'common' }),
      browseFolders: () => Promise.resolve({ items: [], approved: [] }),
      approveFolder: () => Promise.resolve({ items: [] }),
      removeFolder: () => Promise.resolve({ items: [] }),
      downloadFile: () => Promise.resolve({ localPath: '', name: '', size: 0, sha256: '' }),
      storageUsage: () => Promise.resolve({ accountId: 'a', files: 0, bytes: 0 }),
      googleConfig: () => Promise.resolve({ clientIdConfigured: false }),
      gmailMessages: () => Promise.resolve({ items: [] }),
      gmailFilters: () => Promise.resolve({ labelIds: [], query: '' }),
      gmailMessage: () => Promise.resolve({ text: '', candidates: [] }),
      driveDownload: () => Promise.resolve({ localPath: '', name: '', size: 0, sha256: '' }),
      driveStorageUsage: () => Promise.resolve({ accountId: 'a', files: 0, bytes: 0 }),
      googleFolders: () => Promise.resolve({ items: [], approved: [] }),
      approveGoogleFolder: () => Promise.resolve({ items: [] }),
      removeGoogleFolder: () => Promise.resolve({ items: [] }),
      googleCalendars: () => Promise.resolve({ items: [], selected: [] }),
      selectGoogleCalendar: () => Promise.resolve({ items: [] }),
      removeGoogleCalendar: () => Promise.resolve({ items: [] }),
      googleCalendarConsent: () => Promise.resolve({ sessionId: 's', authorizeUrl: '', state: 'st', redirectUri: '', expiresAt: '', mock: false }),
      addGoogleEvent: () => Promise.resolve({ id: 'ev' }),
      consentWrite: () => Promise.resolve({ sessionId: 's', authorizeUrl: '', state: 'st', redirectUri: '', expiresAt: '', mock: false }),
      addTask: () => Promise.resolve({ id: 't' }),
      resolveConflict: () => Promise.resolve({ conflictId: 'c', resolution: 'local' }),
      onProgress: () => () => {},
      onOAuthComplete: () => () => {},
      invoke: () => Promise.resolve(),
    },
    dashboard: {
      get: () => Promise.resolve({
        generatedAt: '2026-11-24T00:00:00.000Z',
        tasks: { today: [], upcoming: [], overdue: [] },
        exams: { upcoming: [], pastCount: 0 },
        events: [], progress: [], recent: { notes: [], documents: [] },
        counts: { todayTasks: 0, overdueTasks: 0, upcomingExams: 0, eventsThisWeek: 0 },
      }),
    },
    window: {
      minimize: () => Promise.resolve(),
      toggleMaximize: () => Promise.resolve(),
      close: () => Promise.resolve(),
      isMaximized: () => Promise.resolve(false),
      onMaximizedChanged: () => () => {},
    },
    settings: {
      getAll: () => Promise.resolve({ ...settingsStore }),
      set: () => Promise.resolve(),
      migrateLegacy: () => Promise.resolve({ migrated: [] }),
    },
    app: {
      getLastExit: () => Promise.resolve({ abnormal: false }),
      ackRecovery: () => Promise.resolve(),
    },
    index: {
      pickFolder: () => Promise.resolve({ added: false }),
      listRoots: () => Promise.resolve([]),
      removeRoot: () => Promise.resolve(),
      rescanRoot: () => Promise.resolve(),
      pause: () => Promise.resolve(),
      resume: () => Promise.resolve(),
      cancel: () => Promise.resolve(),
      getStatus: () =>
        Promise.resolve({
          status: 'idle' as const,
          rootId: null,
          processedFiles: 0,
          totalBytes: 0,
          filesPerSecond: 0,
          errorCount: 0,
          skippedCount: 0,
        }),
      onProgress: () => () => {},
    },
    account: {
      getStatus: () => Promise.resolve({ ready: false, supabaseUrl: false, publishableKey: false, googleClientId: false, storageBucket: false, source: 'missing' }),
      getDeviceId: () => Promise.resolve(''),
      signIn: () => Promise.resolve({ state: 'error', message: '설정 누락', session: null }),
      complete: () => Promise.resolve({ state: 'error', message: '설정 누락', session: null }),
      cancel: () => Promise.resolve({ state: 'signed-out', message: '취소', session: null }),
      identity: () => Promise.resolve({ state: 'signed-out', message: '로그아웃', session: null }),
      refresh: () => Promise.resolve({ state: 'signed-out', message: '로그아웃', session: null }),
      logout: () => Promise.resolve({ state: 'signed-out', message: '로그아웃', session: null }),
      onAuthStatus: () => () => {},
      syncStatus: () => Promise.resolve({ accountId: '', deviceId: '', cursor: null, lastSyncAt: null, pending: 0, status: 'offline', message: '오프라인' }),
      syncPreview: () => Promise.resolve({ pending: 0, byKind: {}, backupRequired: true, aiIncluded: false }),
      sync: () => Promise.resolve({ pushed: 0, pulled: 0, conflicts: 0, cursor: null, status: 'offline', message: '오프라인' }),
      importRemote: () => Promise.resolve({ pushed: 0, pulled: 0, conflicts: 0, cursor: null, status: 'error', message: '동의 필요' }),
      pauseSync: () => Promise.resolve({ accountId: '', deviceId: '', cursor: null, lastSyncAt: null, pending: 0, status: 'paused', message: '일시정지' }),
      onSyncStatus: () => () => {},
      conflicts: () => Promise.resolve([]),
      resolveConflict: () => Promise.resolve({ pushed: 0, pulled: 0, conflicts: 0, cursor: null, status: 'idle', message: '해결됨' }),
      devices: () => Promise.resolve([]),
      renameDevice: () => Promise.resolve({ id: 'd', accountId: 'a', name: 'n', platform: 'win32', arch: 'arm64', appVersion: '0', registeredAt: '', lastSyncAt: null, revokedAt: null }),
      revokeDevice: () => Promise.resolve(false),
      profile: () => Promise.resolve(null),
      saveProfile: () => Promise.resolve({ accountId: 'a', displayName: 'n', theme: 'system', locale: 'ko-KR', reducedMotion: false, updatedAt: '', revision: 1 }),
      exportData: () => Promise.resolve({ version: 1, exportedAt: '', accountId: 'a', includesTokens: false, profile: null, devices: [], conflicts: [], syncState: [], localDataNotice: '' }),
      deleteAccount: () => Promise.resolve({ deleted: false, localDataPreserved: true }),
      confirmationPhrase: () => Promise.resolve('DELETE MY ACCOUNT'),
      accounts: () => Promise.resolve([]),
      switchAccount: () => Promise.resolve({ state: 'signed-out', message: '전환불가', session: null }),
    },
    updates: {
      getStatus: () => Promise.resolve({ state: 'disabled', version: null, percent: null, notes: null, message: '비활성' }),
      check: () => Promise.resolve({ state: 'disabled', version: null, percent: null, notes: null, message: '비활성' }),
      download: () => Promise.resolve({ state: 'disabled', version: null, percent: null, notes: null, message: '비활성' }),
      install: () => Promise.resolve({ state: 'disabled', version: null, percent: null, notes: null, message: '비활성' }),
      restart: () => Promise.resolve(),
      onStatus: () => () => {},
    },
    search: {
      query: () =>
        Promise.resolve({ items: [], totalCount: 0, offset: 0, limit: 30, hasMore: false }),
      openFile: () => Promise.resolve({ ok: true }),
      revealFile: () => Promise.resolve({ ok: true }),
      copyPath: () => Promise.resolve({ ok: true }),
      historyList: () => Promise.resolve({ entries: [] }),
      recordHistory: () => Promise.resolve(),
      clearHistory: () => Promise.resolve(),
      favoritesList: () => Promise.resolve({ queries: [], folders: [], files: [] }),
      toggleFavorite: () => Promise.resolve({ favorited: true }),
    },
    document: {
      getStatus: () =>
        Promise.resolve({
          total: 0,
          pending: 0,
          running: 0,
          done: 0,
          failed: 0,
          latestErrors: [],
          activeFileId: null,
        }),
      cancel: () => Promise.resolve(),
      retryHydration: () => Promise.resolve(0),
      onProgress: () => () => {},
      search: () => Promise.resolve({ items: [], totalCount: 0, offset: 0, limit: 30, hasMore: false }),
      open: () => Promise.resolve({ status: 'ok', fileId: 1, name: 'document.pdf', ext: '.pdf', size: 100 }),
      openPath: () => Promise.resolve({ status: 'ok', fileId: 1, name: 'document.pdf', ext: '.pdf', size: 100 }),
      openDroppedFile: () => Promise.resolve({ status: 'ok', fileId: 1, name: 'document.pdf', ext: '.pdf', size: 100 }),
      readRange: () => Promise.resolve(new Uint8Array()),
      sections: () => Promise.resolve({ items: [], totalCount: 0, offset: 0 }),
      recent: () => Promise.resolve([]),
      print: () => Promise.resolve(),
      close: () => Promise.resolve(),
      ocrRun: () => Promise.resolve({ queued: true }),
      ocrCancel: () => Promise.resolve(),
      ocrStatus: () =>
        Promise.resolve({
          total: 0,
          pending: 0,
          running: 0,
          done: 0,
          failed: 0,
          activeFileId: null,
          latestErrors: [],
          progress: null,
        }),
      onOcrProgress: () => () => {},
      tagsList: () => Promise.resolve({ tags: [] }),
      tagsAll: () => Promise.resolve({ items: [] }),
      tagAdd: () => Promise.resolve({ tags: [] }),
      tagRemove: () => Promise.resolve({ tags: [] }),
      bookmarksList: () => Promise.resolve({ items: [] }),
      bookmarkAdd: () => Promise.resolve({ items: [] }),
      bookmarkRemove: () => Promise.resolve({ items: [] }),
      recentRemove: () => Promise.resolve(),
      recentClear: () => Promise.resolve(),
    },
    learn: {
      listTerms: () => Promise.resolve({ items: [] }),
      createTerm: () => Promise.resolve({ id: 't', name: '', startsAt: null, endsAt: null, createdAt: '', updatedAt: '', deletedAt: null }),
      updateTerm: () => Promise.resolve(),
      deleteTerm: () => Promise.resolve(),
      restoreTerm: () => Promise.resolve(),
      listCourses: () => Promise.resolve({ items: [] }),
      createCourse: () => Promise.resolve({ id: 'c', termId: 't', name: '', instructor: null, color: null, icon: null, archived: false, createdAt: '', updatedAt: '', deletedAt: null }),
      updateCourse: () => Promise.resolve(),
      deleteCourse: () => Promise.resolve(),
      restoreCourse: () => Promise.resolve(),
      listLectures: () => Promise.resolve({ items: [] }),
      createLecture: () => Promise.resolve({ id: 'l', courseId: 'c', week: null, title: '', createdAt: '', updatedAt: '', deletedAt: null }),
      updateLecture: () => Promise.resolve(),
      deleteLecture: () => Promise.resolve(),
      restoreLecture: () => Promise.resolve(),
      listMaterials: () => Promise.resolve({ items: [] }),
      attachMaterial: () => Promise.resolve({ id: 'm', courseId: 'c', lectureId: null, title: '', fileId: 1, filePath: '', mimeType: null, createdAt: '', updatedAt: '', deletedAt: null }),
      deleteMaterial: () => Promise.resolve(),
      listTasks: () => Promise.resolve({ items: [] }),
      getTask: () => Promise.resolve(null),
      createTask: () => Promise.resolve({ id: 'k', courseId: null, title: '', priority: 'normal', status: 'todo', dueAt: null, recurrence: 'none', remindMinutes: 0, completedAt: null, createdAt: '', updatedAt: '', deletedAt: null }),
      updateTask: () => Promise.resolve(),
      setTaskStatus: () => Promise.resolve(null),
      toggleTask: () => Promise.resolve(null),
      deleteTask: () => Promise.resolve(),
      restoreTask: () => Promise.resolve(),
      addSubtask: () => Promise.resolve({ id: 's', taskId: 'k', title: '', done: false, position: 0, createdAt: '', updatedAt: '' }),
      toggleSubtask: () => Promise.resolve(),
      deleteSubtask: () => Promise.resolve(),
      listExams: () => Promise.resolve({ items: [] }),
      getExam: () => Promise.resolve(null),
      createExam: () => Promise.resolve({ id: 'e', courseId: 'c', title: '', heldAt: '', place: null, weightPct: null, remindMinutes: 0, createdAt: '', updatedAt: '', deletedAt: null }),
      updateExam: () => Promise.resolve(),
      deleteExam: () => Promise.resolve(),
      restoreExam: () => Promise.resolve(),
      addScope: () => Promise.resolve({ id: 'sc', examId: 'e', lectureId: null, label: '', content: '', createdAt: '' }),
      deleteScope: () => Promise.resolve(),
      listPrep: () => Promise.resolve({ items: [] }),
      addPrep: () => Promise.resolve({ id: 'p', examId: 'e', title: '', done: false, position: 0, createdAt: '', updatedAt: '' }),
      togglePrep: () => Promise.resolve(),
      deletePrep: () => Promise.resolve(),
      listCalendarEvents: () => Promise.resolve({ items: [] }),
      getCalendarEvent: () => Promise.resolve(null),
      createCalendarEvent: () => Promise.resolve({ id: 'ce', source: 'local', sourceId: null, title: '', startsAt: '', endsAt: null, allDay: false, refKind: null, refId: null, description: null, location: null, color: null, remindMinutes: 0, createdAt: '', updatedAt: '', deletedAt: null }),
      updateCalendarEvent: () => Promise.resolve(),
      deleteCalendarEvent: () => Promise.resolve(),
      restoreCalendarEvent: () => Promise.resolve(),
      listFolders: () => Promise.resolve({ items: [] }),
      createFolder: () => Promise.resolve({ id: 'f', name: '', color: null, position: 0, createdAt: '', updatedAt: '', deletedAt: null }),
      updateFolder: () => Promise.resolve(),
      deleteFolder: () => Promise.resolve(),
      listNotes: () => Promise.resolve({ items: [] }),
      getNote: () => Promise.resolve(null),
      searchNotes: () => Promise.resolve({ items: [] }),
      createNote: () => Promise.resolve({ id: 'n', courseId: null, folderId: null, title: '', contentMd: '', bookmarked: false, tags: [], createdAt: '', updatedAt: '', deletedAt: null }),
      updateNote: () => Promise.resolve(),
      deleteNote: () => Promise.resolve(),
      restoreNote: () => Promise.resolve(),
      bookmarkNote: () => Promise.resolve(),
      setNoteTags: () => Promise.resolve(),
      listNoteTags: () => Promise.resolve({ items: [] }),
      exportNotes: () => Promise.resolve({ markdown: '' }),
      importNote: () => Promise.resolve({ id: 'n', courseId: null, folderId: null, title: '', contentMd: '', bookmarked: false, tags: [], createdAt: '', updatedAt: '', deletedAt: null }),
      listMistakes: () => Promise.resolve({ items: [] }),
      getMistake: () => Promise.resolve(null),
      createMistake: () => Promise.resolve({ id: 'm', courseId: null, source: 'exam', problemMd: '', userAnswerMd: null, correctAnswerMd: null, causeTag: null, dueAt: null, lastReviewedAt: null, completed: false, wrongAgainCount: 0, tags: [], attachments: [], createdAt: '', updatedAt: '', deletedAt: null }),
      updateMistake: () => Promise.resolve(),
      deleteMistake: () => Promise.resolve(),
      restoreMistake: () => Promise.resolve(),
      reviewMistake: () => Promise.resolve({ id: 'm', courseId: null, source: 'exam', problemMd: '', userAnswerMd: null, correctAnswerMd: null, causeTag: null, dueAt: null, lastReviewedAt: null, completed: false, wrongAgainCount: 0, tags: [], attachments: [], createdAt: '', updatedAt: '', deletedAt: null }),
      addMistakeImage: () => Promise.resolve({ id: 'i', name: '', mime: 'image/png', size: 0 }),
      getMistakeImage: () => Promise.resolve({ mime: 'image/png', dataBase64: '' }),
      removeMistakeImage: () => Promise.resolve(),
      addLink: () => Promise.resolve({ id: 'l', fromKind: 'note', fromId: 'n', toKind: 'task', toId: 't', createdAt: '' }),
      removeLink: () => Promise.resolve(),
      listLinks: () => Promise.resolve({ items: [] }),
      getCourseProgress: () => Promise.resolve({ courseId: 'c', lecturesTotal: 0, lecturesWithMaterials: 0, tasksTotal: 0, tasksDone: 0, examsTotal: 0, examPrepTotal: 0, examPrepDone: 0, mistakesTotal: 0, mistakesDone: 0 }),
      listTrashed: () => Promise.resolve({ terms: [], courses: [], lectures: [], tasks: [], exams: [] }),
      purgeTrash: () => Promise.resolve({ terms: 0, courses: 0, lectures: 0, tasks: 0, exams: 0 }),
    },
  };
}

async function renderApp({ onboardingDone = true }: { onboardingDone?: boolean } = {}) {
  window.localStorage.clear();
  window.studyhub = makeBridge(onboardingDone);
  let result: ReturnType<typeof render> | undefined;
  // 하이드레이션(DB 설정 로드)이 모두 끝난 뒤 검증한다
  await act(async () => {
    result = render(
      <ThemeProvider>
        <WorkspaceProvider>
          <App />
        </WorkspaceProvider>
      </ThemeProvider>,
    );
  });
  return result!;
}

function makeResult(id: number, name: string): SearchResultItem {
  return {
    id,
    name,
    path: `C:\\공부\\${name}`,
    dirPath: 'C:\\공부',
    ext: '.pdf',
    kind: 'document',
    size: 1024,
    mtimeMs: Date.UTC(2026, 10, 19, 9, 0, 0),
    rootId: 'root-1',
    status: 'ok',
    matchedIn: 'name',
  };
}

function makeSearchResponse(items: SearchResultItem[]): SearchResponse {
  return { items, totalCount: items.length, offset: 0, limit: 30, hasMore: false };
}

describe('App 셸 (jsdom)', () => {
  it('한국어 앱 셸이 렌더링된다', async () => {
    await renderApp();
    expect(screen.getByRole('navigation', { name: '메인 내비게이션' })).toBeTruthy();
    expect(screen.getByText('StudyHub')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy();
  });

  it('설정 화면으로 이동하고 테마 라디오가 동작한다', async () => {
    const user = userEvent.setup();
    await renderApp();
    const nav = screen.getByRole('navigation', { name: '메인 내비게이션' });
    await user.click(within(nav).getByRole('button', { name: '설정' }));
    expect(screen.getByRole('heading', { name: '설정' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '백업/복원' })).toBeNull();
    expect(screen.queryByRole('heading', { name: /^로그$/ })).toBeNull();
    const light = screen.getByRole('radio', { name: /테마 선택: 라이트/ });
    await user.click(light);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(light.getAttribute('aria-checked')).toBe('true');
  });

  it('업데이트 확인 창에서 저장이 끝난 뒤 설치를 시작한다', async () => {
    const user = userEvent.setup();
    await renderApp();
    const ready: UpdateStatus = { state: 'downloaded', version: '1.1.0', percent: 100, notes: null, message: '다운로드 완료' };
    const updater = window.studyhub!.updates!;
    vi.spyOn(updater, 'getStatus').mockResolvedValue(ready);
    const install = vi.spyOn(updater, 'install').mockResolvedValue(ready);
    let finishSave: (saved: boolean) => void = () => undefined;
    const pendingSave = new Promise<boolean>((resolve) => { finishSave = resolve; });
    window.addEventListener('studyhub:flush-saves', (event) => {
      (event as CustomEvent<Promise<boolean>[]>).detail.push(pendingSave);
    }, { once: true });

    const nav = screen.getByRole('navigation', { name: '메인 내비게이션' });
    await user.click(within(nav).getByRole('button', { name: '설정' }));
    await user.click(await screen.findByRole('button', { name: '재시작하여 설치' }));
    const dialog = screen.getByRole('dialog', { name: '업데이트 설치' });
    await user.click(within(dialog).getByRole('button', { name: '재시작 및 설치' }));
    expect(install).not.toHaveBeenCalled();
    await act(async () => { finishSave(true); });
    expect(install).toHaveBeenCalledTimes(1);
  });

  it('온보딩이 표시되고 시작하기를 누르면 셸이 된다', async () => {
    const user = userEvent.setup();
    await renderApp({ onboardingDone: false });
    expect(screen.getByRole('heading', { level: 1, name: /환영합니다/ })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '시작하기' }));
    expect(screen.getByRole('navigation', { name: '메인 내비게이션' })).toBeTruthy();
  });

  it('axe 접근성 검사 — 치명/심각 위반 0건', async () => {
    const { container } = await renderApp();
    const results = await axe.run(container, {
      resultTypes: ['violations'],
      rules: { 'color-contrast': { enabled: false } }, // 대비비는 contrast.test.ts에서 검증
    });
    const seriousOrCritical = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious',
    );
    if (seriousOrCritical.length > 0) {
      console.error('접근성 위반:', JSON.stringify(seriousOrCritical, null, 2));
    }
    expect(seriousOrCritical).toEqual([]);
  });

  it('통합 검색: 한국어 결과/하이라이트/접근성 검사', async () => {
    const user = userEvent.setup();
    await renderApp();
    vi.spyOn(window.studyhub!.search, 'query').mockResolvedValue(
      makeSearchResponse([
        makeResult(1, '선형대수-요약.pdf'),
        {
          ...makeResult(2, '다른문서.pdf'),
          path: 'C:\\공부\\선형대수\\다른문서.pdf',
          dirPath: 'C:\\공부\\선형대수',
          matchedIn: 'path',
        },
      ]),
    );
    const nav = screen.getByRole('navigation', { name: '메인 내비게이션' });
    await user.click(within(nav).getByRole('button', { name: '통합 검색' }));
    const input = await screen.findByRole('combobox', { name: '파일 검색' });
    expect(screen.getByText('파일명·경로로 바로 찾아보세요')).toBeTruthy();
    await user.type(input, '선형대수');
    await vi.waitFor(() => {
      expect(document.getElementById('search-result-1')?.textContent).toContain('선형대수-요약.pdf');
    });
    expect(document.querySelector('mark')?.textContent).toBe('선형대수');
    expect(screen.getByText('2 / 2개 표시')).toBeTruthy();
    expect(document.getElementById('search-result-2')?.querySelector('mark')?.textContent).toBe('선형대수');

    const results = await axe.run(document.body, {
      resultTypes: ['violations'],
      rules: { 'color-contrast': { enabled: false } },
    });
    const seriousOrCritical = results.violations.filter(
      (v) => v.impact === 'critical' || v.impact === 'serious',
    );
    if (seriousOrCritical.length > 0) {
      console.error('검색 화면 접근성 위반:', JSON.stringify(seriousOrCritical, null, 2));
    }
    expect(seriousOrCritical).toEqual([]);
  });

  it('통합 검색: 오래된 요청이 늦게 와도 최신 결과만 유지한다', async () => {
    const user = userEvent.setup();
    await renderApp();
    const pending = new Map<string, (value: SearchResponse) => void>();
    vi.spyOn(window.studyhub!.search, 'query').mockImplementation(
      (request) =>
        new Promise<SearchResponse>((resolve) => {
          pending.set(request.query, resolve);
        }),
    );
    const nav = screen.getByRole('navigation', { name: '메인 내비게이션' });
    await user.click(within(nav).getByRole('button', { name: '통합 검색' }));
    const input = await screen.findByRole('combobox', { name: '파일 검색' });

    await user.type(input, '선형');
    await vi.waitFor(() => expect(pending.has('선형')).toBe(true));
    await user.clear(input);
    await user.type(input, '미적분');
    await vi.waitFor(() => expect(pending.has('미적분')).toBe(true));

    await act(async () => {
      pending.get('미적분')!(makeSearchResponse([makeResult(2, '미적분-노트.pdf')]));
    });
    await vi.waitFor(() => {
      expect(document.getElementById('search-result-2')?.textContent).toContain('미적분-노트.pdf');
    });

    await act(async () => {
      pending.get('선형')!(makeSearchResponse([makeResult(1, '선형대수-노트.pdf')]));
    });
    expect(document.getElementById('search-result-1')).toBeNull();
    expect(document.getElementById('search-result-2')?.textContent).toContain('미적분-노트.pdf');
  });

  it('통합 검색: 새 질의 로딩 중에는 이전 결과를 열 수 없다', async () => {
    const user = userEvent.setup();
    await renderApp();
    const pending = new Map<string, (value: SearchResponse) => void>();
    vi.spyOn(window.studyhub!.search, 'query').mockImplementation(
      (request) =>
        new Promise<SearchResponse>((resolve) => {
          pending.set(request.query, resolve);
        }),
    );
    const openSpy = vi.spyOn(window.studyhub!.document, 'open');
    const nav = screen.getByRole('navigation');
    await user.click(within(nav).getByRole('button', { name: '통합 검색' }));
    const input = await screen.findByRole('combobox', { name: '파일 검색' });

    await user.type(input, '선형');
    await vi.waitFor(() => expect(pending.has('선형')).toBe(true));
    await act(async () => {
      pending.get('선형')!(makeSearchResponse([makeResult(1, '선형대수-노트.pdf')]));
    });
    await vi.waitFor(() => expect(document.getElementById('search-result-1')).not.toBeNull());

    await user.clear(input);
    await user.type(input, '미적분');
    await user.keyboard('{Enter}');
    expect(openSpy).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(pending.has('미적분')).toBe(true));
    await act(async () => {
      pending.get('미적분')!(makeSearchResponse([makeResult(2, '미적분-노트.pdf')]));
    });
    await vi.waitFor(() => expect(document.getElementById('search-result-2')).not.toBeNull());
    await user.keyboard('{Enter}');
    await vi.waitFor(() => expect(openSpy).toHaveBeenCalled(), { timeout: 3000 });
    // 내부 뷰어 경로: document.open이 호출되어야 한다
    expect(openSpy).toHaveBeenCalledWith(2, expect.anything());
  });
});

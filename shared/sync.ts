/**
 * Provider 연동 공용 계약 (GOAL-6-1). 실제 서비스 연결 없이 mock provider만 사용한다.
 * Renderer에는 토큰/자격증명/콜백 코드가 절대 노출되지 않는다.
 */

export const PROVIDER_IDS = [
  'microsoft-todo',
  'onedrive',
  'google-drive',
  'gmail',
  'google-calendar',
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

export const GOOGLE_PROVIDER_IDS = ['google-drive', 'gmail', 'google-calendar'] as const;
export type GoogleProviderId = (typeof GOOGLE_PROVIDER_IDS)[number];

export type GoogleOAuthStatus =
  | { state: 'pending' }
  | { state: 'completed'; connected: GoogleProviderId[]; declined: GoogleProviderId[] }
  | { state: 'error'; message: string };

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  'microsoft-todo': 'Microsoft To Do',
  onedrive: 'OneDrive',
  'google-drive': 'Google Drive',
  gmail: 'Gmail',
  'google-calendar': 'Google Calendar',
};

export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'syncing'
  | 'error'
  | 'reauth-required';

export type ProviderCapabilities = {
  /** 읽기/가져오기만 허용한다. 쓰기/업로드/발송/삭제는 프레임워크에서 제공하지 않는다. */
  read: boolean;
  incremental: boolean;
  import: boolean;
  write: false;
  download: false;
};

export type SyncErrorCode =
  | 'AUTH_FAILED'
  | 'TOKEN_EXPIRED'
  | 'NETWORK'
  | 'RATE_LIMITED'
  | 'CANCELLED'
  | 'INVALID_CALLBACK'
  | 'STATE_MISMATCH'
  | 'SESSION_EXPIRED'
  | 'REPLAY'
  | 'STORAGE_UNAVAILABLE'
  | 'PROVIDER_ERROR'
  | 'CONFLICT'
  | 'TOO_LARGE'
  | 'NOT_FOUND';

export type SyncError = {
  code: SyncErrorCode;
  message: string;
  retryable: boolean;
};

export type SyncAccount = {
  id: string;
  provider: ProviderId;
  label: string;
  state: ConnectionState;
  scopes: string[];
  capabilities: ProviderCapabilities;
  lastSyncAt: string | null;
  lastError: SyncError | null;
  /** 로컬로 가져온 항목 수 (실제 DB 집계) */
  importedCount: number;
  /** 실제 provider는 false, 모의 어댑터는 true */
  mock: boolean;
  /** Microsoft To Do: Tasks.ReadWrite 별도 동의 완료 여부 */
  writeConsented: boolean;
};

export type SyncConflict = {
  id: string;
  accountId: string;
  externalId: string;
  localTitle: string;
  remoteTitle: string;
  detectedAt: string;
  resolution: 'local' | 'remote' | 'both' | null;
};

export type SyncProgress = {
  accountId: string;
  provider: ProviderId;
  phase: 'starting' | 'fetching' | 'importing' | 'done' | 'error' | 'cancelled';
  processed: number;
  total: number | null;
};

export type CloudFolder = {
  id: string; name: string; isFolder: boolean; size: number | null; modifiedAt: string | null;
};
export type CloudDownloadResult = {
  localPath: string; name: string; size: number; sha256: string;
};
export type CloudStorageUsage = { accountId: string; files: number; bytes: number };
export type GmailFilters = { labelIds: string[]; query: string };
export type GmailCandidate = {
  id: string; messageId: string; kind: 'task' | 'event';
  title: string; reason: string; suggestedAt: string | null;
};
export type GmailMessageBody = { text: string; candidates: GmailCandidate[] };
export type GoogleCalendarInfo = { id: string; name: string; selected: boolean; primary: boolean };
export type MicrosoftConfigStatus = {
  clientIdConfigured: boolean;
  tenant: string;
  /** 실제 provider는 client ID 설정이 있어야 연결할 수 있다 */
  realProviders: ProviderId[];
};

export type OAuthStartResult = {
  sessionId: string;
  /** state는 authorize URL에 포함되므로 렌더러에 노출된다. code_verifier/토큰은 절대 노출하지 않는다. */
  authorizeUrl: string;
  state: string;
  redirectUri: string;
  expiresAt: string;
  /** Microsoft 실제 연결은 false, Google 모의는 true */
  mock: boolean;
};

export const SYNC_OPERATIONS = [
  'providers.list', 'accounts.list', 'oauth.start', 'oauth.complete', 'oauth.cancel', 'oauth.google.start', 'oauth.google.status',
  'account.reauth', 'account.disconnect', 'sync.start', 'sync.cancel',
  'conflicts.list', 'conflicts.resolve',
  // GOAL-6-2 Microsoft 실.provider (client ID는 공개 식별자, 비밀값 없음)
  'microsoft.folders.list', 'microsoft.folders.approve', 'microsoft.folders.remove',
  'microsoft.download', 'microsoft.write.consent', 'microsoft.tasks.add', 'microsoft.storage.usage',
  // GOAL-6-3 Google 실.provider
  'google.gmail.messages', 'google.gmail.filters', 'google.gmail.message', 'google.drive.download', 'google.drive.storage.usage',
  'google.folders.list', 'google.folders.approve', 'google.folders.remove',
  'google.calendars.list', 'google.calendars.select', 'google.calendars.remove',
  'google.calendar.write.consent', 'google.calendar.addEvent',
] as const;
export type SyncOperation = (typeof SYNC_OPERATIONS)[number];

export function isSyncOperation(value: unknown): value is SyncOperation {
  return typeof value === 'string' && (SYNC_OPERATIONS as readonly string[]).includes(value);
}

export const SYNC_INPUT_OPERATIONS = new Set<SyncOperation>([
  'oauth.start', 'oauth.complete', 'oauth.cancel', 'oauth.google.status', 'account.reauth',
  'account.disconnect', 'sync.start', 'sync.cancel', 'conflicts.resolve',
  'microsoft.folders.approve', 'microsoft.folders.remove', 'microsoft.download',
  'microsoft.write.consent', 'microsoft.tasks.add',
  'google.gmail.filters', 'google.gmail.message', 'google.drive.download',
  'google.folders.approve', 'google.folders.remove',
  'google.calendars.select', 'google.calendars.remove',
  'google.calendar.write.consent', 'google.calendar.addEvent',
]);

/** 입력 op은 payload.input 객체를 강제한다 (learn:invoke와 동일한 envelope 규칙). */
export function parseSyncInvoke(value: unknown): { op: SyncOperation; payload?: unknown } {
  if (typeof value !== 'object' || value === null) throw new Error('연동 요청이 객체가 아닙니다.');
  const record = value as Record<string, unknown>;
  if (!isSyncOperation(record.op)) throw new Error('허용되지 않은 연동 작업입니다.');
  if (SYNC_INPUT_OPERATIONS.has(record.op)) {
    const payload = record.payload;
    if (typeof payload !== 'object' || payload === null ||
        typeof (payload as Record<string, unknown>).input !== 'object' ||
        (payload as Record<string, unknown>).input === null) {
      throw new Error('연동 입력 형식이 올바르지 않습니다.');
    }
  }
  return { op: record.op, payload: record.payload };
}

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === 'string' && (PROVIDER_IDS as readonly string[]).includes(value);
}

export function isSyncAccount(value: unknown): value is SyncAccount {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'string' && isProviderId(v.provider) &&
    typeof v.state === 'string' && Array.isArray(v.scopes) &&
    (typeof v.lastSyncAt === 'string' || v.lastSyncAt === null);
}

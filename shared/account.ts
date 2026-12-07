/**
 * StudyHub 계정/멀티디바이스 공용 계약 (ACCOUNT-01).
 * Renderer에는 토큰/비밀값이 절대 노출되지 않는다. Microsoft는 현재 범위에서 제외.
 */

export const CLOUD_PROVIDERS = ['google'] as const;
export type CloudProvider = (typeof CLOUD_PROVIDERS)[number];

export type CloudConfigStatus = {
  ready: boolean;
  supabaseUrl: boolean;
  publishableKey: boolean;
  googleClientId: boolean;
  storageBucket: boolean;
  source: 'env' | 'userData' | 'bundled' | 'missing';
};

export type CloudIdentity = {
  id: string;              // StudyHub account UUID (local + cloud 동일)
  provider: CloudProvider;
  providerSubject: string; // Google sub
  email: string;
  displayName: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  linkedAt: string;
};

export type CloudDevice = {
  id: string;              // UUID
  accountId: string;
  name: string;
  platform: 'win32';
  arch: 'arm64' | 'x64';
  appVersion: string;
  registeredAt: string;
  lastSyncAt: string | null;
  revokedAt: string | null;
};

export type CloudProfile = {
  accountId: string;
  displayName: string;
  theme: 'dark' | 'light' | 'system';
  locale: 'ko-KR';
  reducedMotion: boolean;
  updatedAt: string;
  revision: number;
};

export type CloudSyncState = {
  accountId: string;
  deviceId: string;
  cursor: string | null;
  lastSyncAt: string | null;
  pending: number;
  status: 'offline' | 'idle' | 'syncing' | 'error' | 'paused';
  message: string;
};

export type OutboxKind =
  | 'semester' | 'course' | 'lecture' | 'task' | 'exam' | 'calendar_event'
  | 'note' | 'mistake' | 'tag' | 'bookmark' | 'link' | 'portable_setting';

export type SyncPreview = {
  pending: number;
  byKind: Record<string, number>;
  backupRequired: boolean;
  aiIncluded: boolean;
};

export type AccountExport = {
  version: 1;
  exportedAt: string;
  accountId: string;
  includesTokens: false;
  profile: unknown;
  devices: unknown[];
  conflicts: unknown[];
  syncState: unknown[];
  localDataNotice: string;
};

export type CloudConflict = {
  id: string;
  accountId: string;
  kind: OutboxKind;
  entityId: string;
  localPayload: string;
  remotePayload: string;
  localRevision: number;
  remoteRevision: number;
  detectedAt: string;
};

export type SyncResult = {
  pushed: number;
  pulled: number;
  conflicts: number;
  cursor: string | null;
  status: CloudSyncState['status'];
  message: string;
};

export type OutboxEntry = {
  id: string;
  accountId: string;
  deviceId: string;
  kind: OutboxKind;
  entityId: string;
  op: 'upsert' | 'delete';
  payload: string;          // JSON, 비밀값 제외
  revision: number;
  createdAt: string;
  attempts: number;
  lastError: string | null;
};

export const CLOUD_ENTITY_KINDS: OutboxKind[] = [
  'semester', 'course', 'lecture', 'task', 'exam', 'calendar_event',
  'note', 'mistake', 'tag', 'bookmark', 'link', 'portable_setting',
];

/** 렌더러에 노출되는 세션 정보 — 토큰/리프레시 토큰은 절대 포함하지 않는다 */
export type LocalAccount = {
  id: string;
  email: string;
  displayName: string;
  active: boolean;
};

export type AccountSessionView = {
  identity: CloudIdentity;
  expiresAt: string;
  scopes: string[];
};

export type AccountAuthStatus = {
  state: 'signed-out' | 'awaiting-callback' | 'signed-in' | 'error';
  message: string;
  session: AccountSessionView | null;
};

export function isAccountSessionView(value: unknown): value is AccountSessionView {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return isCloudIdentity(r.identity) && typeof r.expiresAt === 'string'
    && Array.isArray(r.scopes) && r.scopes.every((s) => typeof s === 'string');
}

export function isAccountAuthStatus(value: unknown): value is AccountAuthStatus {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return ['signed-out', 'awaiting-callback', 'signed-in', 'error'].includes(String(r.state))
    && typeof r.message === 'string'
    && (r.session === null || isAccountSessionView(r.session));
}

export function isCloudDevice(value: unknown): value is CloudDevice {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return typeof r.id === 'string' && typeof r.accountId === 'string' && typeof r.name === 'string'
    && (r.arch === 'arm64' || r.arch === 'x64') && typeof r.appVersion === 'string'
    && typeof r.registeredAt === 'string'
    && (r.lastSyncAt === null || typeof r.lastSyncAt === 'string')
    && (r.revokedAt === null || typeof r.revokedAt === 'string');
}

export function isCloudProfile(value: unknown): value is CloudProfile {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return typeof r.accountId === 'string' && typeof r.displayName === 'string'
    && ['dark', 'light', 'system'].includes(String(r.theme)) && r.locale === 'ko-KR'
    && typeof r.reducedMotion === 'boolean' && typeof r.updatedAt === 'string'
    && typeof r.revision === 'number';
}

export function isCloudConflict(value: unknown): value is CloudConflict {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return typeof r.id === 'string' && typeof r.accountId === 'string'
    && typeof r.kind === 'string' && typeof r.entityId === 'string'
    && typeof r.localPayload === 'string' && typeof r.remotePayload === 'string'
    && typeof r.localRevision === 'number' && typeof r.remoteRevision === 'number'
    && typeof r.detectedAt === 'string';
}

export function isCloudSyncState(value: unknown): value is CloudSyncState {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return typeof r.accountId === 'string' && typeof r.deviceId === 'string'
    && (r.cursor === null || typeof r.cursor === 'string')
    && (r.lastSyncAt === null || typeof r.lastSyncAt === 'string')
    && typeof r.pending === 'number'
    && ['offline', 'idle', 'syncing', 'error', 'paused'].includes(String(r.status))
    && typeof r.message === 'string';
}

export function isSyncPreview(value: unknown): value is SyncPreview {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return typeof r.pending === 'number' && typeof r.byKind === 'object' && r.byKind !== null
    && typeof r.backupRequired === 'boolean' && typeof r.aiIncluded === 'boolean';
}

export function isSyncResult(value: unknown): value is SyncResult {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return ['pushed', 'pulled', 'conflicts'].every((k) => typeof r[k] === 'number')
    && (r.cursor === null || typeof r.cursor === 'string')
    && typeof r.message === 'string';
}

export function isCloudProvider(value: unknown): value is CloudProvider {
  return CLOUD_PROVIDERS.includes(value as CloudProvider);
}

export function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export function isCloudIdentity(value: unknown): value is CloudIdentity {
  if (typeof value !== 'object' || value === null) return false;
  const r = value as Record<string, unknown>;
  return isUuid(r.id) && isCloudProvider(r.provider)
    && typeof r.providerSubject === 'string' && r.providerSubject.length > 0
    && typeof r.email === 'string' && typeof r.displayName === 'string'
    && (r.avatarUrl === null || typeof r.avatarUrl === 'string')
    && typeof r.emailVerified === 'boolean' && typeof r.linkedAt === 'string';
}

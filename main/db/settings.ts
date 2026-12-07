/**
 * settings 테이블 접근 (key-value, JSON 값).
 * 읽기는 항상 StudyHubSettings 계약으로 검증해 반환하고, 무효값은 기본값으로 대체한다.
 * 쓰기는 키별 검증을 거친 값만 저장한다.
 */
import type Database from 'better-sqlite3';
import {
  SETTINGS_DEFAULTS,
  isRendererSettingValue,
  isPersistedWorkspace,
  isThemePreference,
  isWindowBounds,
  UPDATE_CHANNELS,
  type UpdateChannel,
  parseStudyHubSettings,
  type StudyHubSettings,
  type WindowBounds,
} from '../../shared/settings';
import { isUuid } from '../../shared/account';
import { DbError } from './errors';

type SettingKey = keyof StudyHubSettings;

function readRaw(db: Database.Database, key: string): unknown {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(row.value) as unknown;
  } catch {
    return undefined;
  }
}

function writeRaw(db: Database.Database, key: string, value: unknown): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at)
     VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, JSON.stringify(value));
}

/** 키가 DB에 존재하는지 (레거시 이관 시 "없을 때만 쓰기" 판단용) */
export function hasSetting(db: Database.Database, key: SettingKey): boolean {
  const row = db.prepare('SELECT 1 FROM settings WHERE key = ?').get(key);
  return row !== undefined;
}

/** DB의 모든 설정을 검증해 합성한다. 무효값은 기본값/null로 대체 (예외 없음) */
export function readAllSettings(db: Database.Database): StudyHubSettings {
  const rawWindow = readRaw(db, 'windowBounds');
  return parseStudyHubSettings({
    theme: readRaw(db, 'theme'),
    motionReducedEnabled: readRaw(db, 'motionReducedEnabled'),
    updateChannel: readRaw(db, 'updateChannel'),
    autoUpdateEnabled: readRaw(db, 'autoUpdateEnabled'),
    updateCheckOnStartup: readRaw(db, 'updateCheckOnStartup'),
    cloudDeviceId: readRaw(db, 'cloudDeviceId'),
    cloudSyncAiOptIn: readRaw(db, 'cloudSyncAiOptIn'),
    onboardingDone: readRaw(db, 'onboardingDone'),
    workspace: isPersistedWorkspace(readRaw(db, 'workspace'))
      ? readRaw(db, 'workspace')
      : null,
    ocrAutoEnabled: readRaw(db, 'ocrAutoEnabled'),
    onedriveHydrationEnabled: readRaw(db, 'onedriveHydrationEnabled'),
    notificationsEnabled: readRaw(db, 'notificationsEnabled'),
    notificationQuietHoursEnabled: readRaw(db, 'notificationQuietHoursEnabled'),
    notificationQuietHoursStart: readRaw(db, 'notificationQuietHoursStart'),
    notificationQuietHoursEnd: readRaw(db, 'notificationQuietHoursEnd'),
    dashboardLayout: readRaw(db, 'dashboardLayout'),
    microsoftClientId: readRaw(db, 'microsoftClientId'),
    microsoftTenantId: readRaw(db, 'microsoftTenantId'),
    googleClientId: readRaw(db, 'googleClientId'),
    aiLocalOnly: readRaw(db, 'aiLocalOnly'),
    aiAllowLan: readRaw(db, 'aiAllowLan'),
    aiEmbeddingModel: readRaw(db, 'aiEmbeddingModel'),
    trayEnabled: readRaw(db, 'trayEnabled'),
    closeToTray: readRaw(db, 'closeToTray'),
    startupEnabled: readRaw(db, 'startupEnabled'),
    startupMinimized: readRaw(db, 'startupMinimized'),
    globalShortcutEnabled: readRaw(db, 'globalShortcutEnabled'),
    globalShortcut: readRaw(db, 'globalShortcut'),
    backgroundTasksEnabled: readRaw(db, 'backgroundTasksEnabled'),
    windowBounds: isWindowBounds(rawWindow) ? (rawWindow as WindowBounds) : null,
  });
}

/**
 * 설정 저장. 렌더러가 쓸 수 있는 키는 화이트리스트로 강제한다 (IPC에서 한 번 더 검증).
 * @throws DbError SETTINGS_INVALID
 */
export function setSetting<K extends SettingKey>(
  db: Database.Database,
  key: K,
  value: StudyHubSettings[K],
): void {
  switch (key) {
    case 'theme':
      if (!isThemePreference(value)) throw invalid(key);
      break;
    case 'updateChannel':
      if (!UPDATE_CHANNELS.includes(value as UpdateChannel)) throw invalid(key);
      break;
    case 'cloudDeviceId':
      if (typeof value !== 'string' || (value !== '' && !isUuid(value))) throw invalid(key);
      break;
    case 'cloudSyncAiOptIn':
      if (typeof value !== 'boolean') throw invalid(key);
      break;
    case 'motionReducedEnabled':
    case 'autoUpdateEnabled':
    case 'updateCheckOnStartup':
    case 'onboardingDone':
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
      if (typeof value !== 'boolean') throw invalid(key);
      break;
    case 'aiEmbeddingModel':
    case 'globalShortcut':
    case 'notificationQuietHoursStart':
    case 'notificationQuietHoursEnd':
    case 'dashboardLayout':
      if (!isRendererSettingValue(key, value)) throw invalid(key);
      break;
    case 'microsoftClientId':
    case 'microsoftTenantId':
    case 'googleClientId':
      if (!isRendererSettingValue(key, value)) throw invalid(key);
      break;
    case 'workspace':
      if (value !== null && !isPersistedWorkspace(value)) throw invalid(key);
      break;
    case 'windowBounds':
      if (value !== null && !isWindowBounds(value)) throw invalid(key);
      break;
    default:
      throw invalid(key);
  }
  writeRaw(db, key, value);
}

function invalid(key: string): DbError {
  return new DbError('SETTINGS_INVALID', `설정 값이 올바르지 않습니다: ${key}`);
}

/** 레거시 localStorage 이관 — DB에 키가 없을 때만 기록한다 (멱등) */
export function migrateLegacySettings(
  db: Database.Database,
  legacy: { theme?: StudyHubSettings['theme']; onboardingDone?: boolean },
): string[] {
  const migrated: string[] = [];
  if (legacy.theme !== undefined && isThemePreference(legacy.theme) && !hasSetting(db, 'theme')) {
    setSetting(db, 'theme', legacy.theme);
    migrated.push('theme');
  }
  if (
    legacy.onboardingDone === true &&
    !hasSetting(db, 'onboardingDone')
  ) {
    // legacy에는 true만 의미가 있다 ('1'이 아닌 값/부재는 이관하지 않음)
    setSetting(db, 'onboardingDone', true);
    migrated.push('onboardingDone');
  }
  return migrated;
}

export { SETTINGS_DEFAULTS };

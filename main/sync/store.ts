/** 연동 계정·커서·가져온 항목·충돌 저장소 (GOAL-6-1). 모든 변경은 트랜잭션으로 처리한다. */
import type Database from 'better-sqlite3';
import type { ConnectionState, ProviderId, SyncAccount, SyncConflict, SyncError } from '../../shared/sync';
import { SyncError as SyncFailure } from './errors';

type AnyRow = Record<string, unknown>;

export type AccountRow = {
  id: string;
  provider: ProviderId;
  label: string;
  state: ConnectionState;
  scopes: string[];
  cursor: string | null;
  lastSyncAt: string | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
};

function mapRow(row: AnyRow): AccountRow {
  let scopes: string[];
  try { scopes = JSON.parse(String(row.scopes ?? '[]')) as string[]; } catch { scopes = []; }
  return {
    id: String(row.id), provider: String(row.provider) as ProviderId, label: String(row.label),
    state: String(row.state) as ConnectionState, scopes,
    cursor: row.cursor === null || row.cursor === undefined ? null : String(row.cursor),
    lastSyncAt: row.last_sync_at === null || row.last_sync_at === undefined ? null : String(row.last_sync_at),
    lastErrorCode: row.last_error_code === null || row.last_error_code === undefined ? null : String(row.last_error_code),
    lastErrorMessage: row.last_error_message === null || row.last_error_message === undefined ? null : String(row.last_error_message),
  };
}

export function createSyncStore(db: Database.Database) {
  function getAccount(accountId: string): AccountRow | null {
    const row = db.prepare('SELECT * FROM sync_accounts WHERE id = ?').get(accountId) as AnyRow | undefined;
    return row ? mapRow(row) : null;
  }

  function listAccounts(): SyncAccount[] {
    const rows = db.prepare(`SELECT a.*, (SELECT COUNT(*) FROM sync_imports i WHERE i.account_id = a.id) AS imported
      FROM sync_accounts a WHERE a.state != 'disconnected' ORDER BY a.created_at ASC`).all() as AnyRow[];
    return rows.map((row) => {
      const account = mapRow(row);
      const lastError: SyncError | null = account.lastErrorCode
        ? { code: account.lastErrorCode as SyncError['code'], message: account.lastErrorMessage ?? '', retryable: false }
        : null;
      return {
        id: account.id, provider: account.provider, label: account.label, state: account.state,
        scopes: account.scopes,
        capabilities: { read: true, incremental: true, import: true, write: false as const, download: false as const },
        lastSyncAt: account.lastSyncAt, lastError,
        importedCount: Number(row.imported ?? 0),
        mock: Number(row.is_mock ?? 1) === 1,
        writeConsented: Number(row.write_consented ?? 0) === 1,
      };
    });
  }

  function insertAccount(input: {
    id: string; provider: ProviderId; label: string; scopes: string[]; mock: boolean;
  }): void {
    db.prepare(`INSERT INTO sync_accounts (id, provider, label, state, scopes, is_mock) VALUES (?, ?, ?, 'connected', ?, ?)`)
      .run(input.id, input.provider, input.label, JSON.stringify(input.scopes), input.mock ? 1 : 0);
  }

  function setAccountState(accountId: string, state: ConnectionState, error?: SyncError | null): void {
    db.prepare(`UPDATE sync_accounts SET state = ?, last_error_code = ?, last_error_message = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`)
      .run(state, error?.code ?? null, error?.message?.slice(0, 500) ?? null, accountId);
  }

  function setCursor(accountId: string, cursor: string | null): void {
    db.prepare("UPDATE sync_accounts SET cursor = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(cursor, accountId);
  }

  function markSynced(accountId: string, when: string): void {
    db.prepare("UPDATE sync_accounts SET state = 'connected', last_sync_at = ?, last_error_code = NULL, last_error_message = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
      .run(when, accountId);
  }

  function removeAccount(accountId: string, keepLocal: boolean): void {
    db.transaction(() => {
      if (keepLocal) {
        // FK CASCADE로 가져온 항목이 삭제되지 않도록 계정 행은 남기고 연결만 해제한다.
        db.prepare("UPDATE sync_accounts SET state = 'disconnected', cursor = NULL, last_error_code = NULL, last_error_message = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(accountId);
        return;
      }
      db.prepare('DELETE FROM sync_conflicts WHERE account_id = ?').run(accountId);
      db.prepare('DELETE FROM sync_imports WHERE account_id = ?').run(accountId);
      db.prepare('DELETE FROM sync_accounts WHERE id = ?').run(accountId);
    })();
  }

  function isWriteConsented(accountId: string): boolean {
    const row = db.prepare('SELECT write_consented FROM sync_accounts WHERE id = ?').get(accountId) as { write_consented: number } | undefined;
    return Number(row?.write_consented ?? 0) === 1;
  }

  function setWriteConsented(accountId: string, consented = true): void {
    db.prepare('UPDATE sync_accounts SET write_consented = ?, updated_at = strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\') WHERE id = ?').run(consented ? 1 : 0, accountId);
  }

  function approveFolder(accountId: string, folderId: string, name: string): void {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,300}$/.test(folderId)) {
      throw new SyncFailure('INVALID_CALLBACK', '폴더 식별자가 올바르지 않습니다.');
    }
    db.prepare('INSERT OR REPLACE INTO sync_onedrive_folders (id, account_id, folder_id, name) VALUES (?, ?, ?, ?)')
      .run(`${accountId}:${folderId}`, accountId, folderId, name.slice(0, 300));
  }

  function approvedFolders(accountId: string): Array<{ folderId: string; name: string }> {
    const rows = db.prepare('SELECT folder_id, name FROM sync_onedrive_folders WHERE account_id = ? ORDER BY approved_at').all(accountId) as Array<{ folder_id: string; name: string }>;
    return rows.map((r) => ({ folderId: r.folder_id, name: r.name }));
  }

  function removeApprovedFolder(accountId: string, folderId: string): void {
    db.prepare('DELETE FROM sync_onedrive_folders WHERE account_id = ? AND folder_id = ?').run(accountId, folderId);
  }

  function approveGoogleFolder(accountId: string, folderId: string, name: string): void {
    if (!/^[A-Za-z0-9._~-]{1,500}$/.test(folderId)) {
      throw new SyncFailure('INVALID_CALLBACK', '폴더 식별자가 올바르지 않습니다.');
    }
    db.prepare('INSERT OR REPLACE INTO sync_google_folders (id, account_id, folder_id, name) VALUES (?, ?, ?, ?)')
      .run(`${accountId}:${folderId}`, accountId, folderId, name.slice(0, 300));
  }
  function approvedGoogleFolders(accountId: string): Array<{ folderId: string; name: string }> {
    const rows = db.prepare('SELECT folder_id, name FROM sync_google_folders WHERE account_id = ? ORDER BY approved_at').all(accountId) as Array<{ folder_id: string; name: string }>;
    return rows.map((r) => ({ folderId: r.folder_id, name: r.name }));
  }
  function removeGoogleFolder(accountId: string, folderId: string): void {
    db.prepare('DELETE FROM sync_google_folders WHERE account_id = ? AND folder_id = ?').run(accountId, folderId);
  }
  function selectGoogleCalendar(accountId: string, calendarId: string, name: string): void {
    if (!/^[A-Za-z0-9._@%+-]{1,500}$/.test(calendarId)) {
      throw new SyncFailure('INVALID_CALLBACK', '캘린더 식별자가 올바르지 않습니다.');
    }
    db.prepare('INSERT OR REPLACE INTO sync_google_calendars (id, account_id, calendar_id, name) VALUES (?, ?, ?, ?)')
      .run(`${accountId}:${calendarId}`, accountId, calendarId, name.slice(0, 300));
  }
  function selectedGoogleCalendars(accountId: string): Array<{ calendarId: string; name: string }> {
    const rows = db.prepare('SELECT calendar_id, name FROM sync_google_calendars WHERE account_id = ? ORDER BY selected_at').all(accountId) as Array<{ calendar_id: string; name: string }>;
    return rows.map((r) => ({ calendarId: r.calendar_id, name: r.name }));
  }
  function unselectGoogleCalendar(accountId: string, calendarId: string): void {
    db.prepare('DELETE FROM sync_google_calendars WHERE account_id = ? AND calendar_id = ?').run(accountId, calendarId);
  }

  function listImports(accountId: string, kind: string, limit = 20): Array<{ externalId: string; title: string; payload: Record<string, unknown> }> {
    const rows = db.prepare(`SELECT external_id, title, payload FROM sync_imports
      WHERE account_id = ? AND kind = ? ORDER BY updated_at DESC LIMIT ?`).all(accountId, kind, Math.min(Math.max(limit, 1), 100)) as AnyRow[];
    return rows.map((r) => {
      let payload: Record<string, unknown>;
      try { payload = JSON.parse(String(r.payload ?? '{}')) as Record<string, unknown>; } catch { payload = {}; }
      return { externalId: String(r.external_id), title: String(r.title ?? ''), payload };
    });
  }

  function listConflicts(accountId?: string): SyncConflict[] {
    const rows = (accountId
      ? db.prepare('SELECT * FROM sync_conflicts WHERE account_id = ? ORDER BY detected_at DESC').all(accountId)
      : db.prepare('SELECT * FROM sync_conflicts ORDER BY detected_at DESC').all()) as AnyRow[];
    return rows.map((r) => ({
      id: String(r.id), accountId: String(r.account_id), externalId: String(r.external_id),
      localTitle: String(r.local_title ?? ''), remoteTitle: String(r.remote_title ?? ''),
      detectedAt: String(r.detected_at),
      resolution: r.resolution === null || r.resolution === undefined ? null : String(r.resolution) as SyncConflict['resolution'],
    }));
  }

  return {
    getAccount, listAccounts, insertAccount, setAccountState, setCursor, markSynced,
    removeAccount, listConflicts, isWriteConsented, setWriteConsented,
    approveFolder, approvedFolders, removeApprovedFolder,
    approveGoogleFolder, approvedGoogleFolders, removeGoogleFolder,
    selectGoogleCalendar, selectedGoogleCalendars, unselectGoogleCalendar, listImports,
  };
}

export type SyncStore = ReturnType<typeof createSyncStore>;

export function assertAccount(store: SyncStore, accountId: string): AccountRow {
  const account = store.getAccount(accountId);
  if (!account) throw new SyncFailure('NOT_FOUND', '연동 계정을 찾을 수 없습니다.');
  return account;
}

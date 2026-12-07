/**
 * 증분 동기화 엔진 (GOAL-6-1). 읽기 전용 어댑터에서 항목을 가져와 로컬 DB에 멱등 저장한다.
 * - 외부 ID 기준 중복 제거, 커서를 같은 트랜잭션에서 갱신
 * - 로컬 편집 항목은 덮어쓰지 않고 충돌로 기록
 * - 재시도는 지수 백오프 최대 5회, 취소 신호 지원
 */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { SyncProgress } from '../../shared/sync';
import type { ProviderAdapter } from './provider';
import { toSyncError, SyncError } from './errors';
import type { AccountRow, SyncStore } from './store';

export const MAX_RETRIES = 5;
const BASE_BACKOFF_MS = 100;

type EngineDeps = {
  db: Database.Database;
  store: SyncStore;
  sleep?: (ms: number) => Promise<void>;
  onProgress?: (progress: SyncProgress) => void;
};

export type SyncResult = {
  accountId: string;
  imported: number;
  updated: number;
  conflicts: number;
  cursor: string | null;
  cancelled?: boolean;
};

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createSyncEngine({ db, store, sleep = wait, onProgress }: EngineDeps) {
  const report = (account: AccountRow, phase: SyncProgress['phase'], processed: number, total: number | null = null) => {
    onProgress?.({ accountId: account.id, provider: account.provider, phase, processed, total });
  };

  const fetchWithRetry = async (adapter: ProviderAdapter, cursor: string | null, signal?: AbortSignal) => {
    let last: SyncError | null = null;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
      if (signal?.aborted) throw new SyncError('CANCELLED', '동기화가 취소되었습니다.');
      try {
        return await adapter.fetchPage({ accountId: '', cursor, signal });
      } catch (error) {
        last = toSyncError(error);
        if (!last.retryable || attempt === MAX_RETRIES) throw last;
        await sleep(BASE_BACKOFF_MS * 2 ** (attempt - 1));
      }
    }
    throw last ?? new SyncError('PROVIDER_ERROR', '가져오기에 실패했습니다.');
  };

  return {
    async sync(account: AccountRow, adapter: ProviderAdapter, signal?: AbortSignal): Promise<SyncResult> {
      let cursor = account.cursor;
      let imported = 0;
      let updated = 0;
      let conflicts = 0;
      report(account, 'starting', 0);

      for (;;) {
        if (signal?.aborted) {
          store.setAccountState(account.id, 'connected');
          report(account, 'cancelled', imported + updated);
          return { accountId: account.id, imported, updated, conflicts, cursor, cancelled: true };
        }
        const page = await fetchWithRetry(adapter, cursor, signal);
        const seen = new Set<string>();
        const items = page.items.filter((item) => {
          if (typeof item.externalId !== 'string' || item.externalId.length === 0 || item.externalId.length > 500) return false;
          if (seen.has(item.externalId)) return false; // 페이지 내 중복 제거
          seen.add(item.externalId);
          return true;
        });
        report(account, 'fetching', imported + updated, items.length);

        let abortedDuringPage = false;
        const transaction = db.transaction(() => {
          const find = db.prepare('SELECT * FROM sync_imports WHERE account_id = ? AND external_id = ?');
          const insert = db.prepare(`INSERT INTO sync_imports
            (id, account_id, external_id, kind, title, payload, external_updated_at, local_edited)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0)`);
          const update = db.prepare(`UPDATE sync_imports SET kind = ?, title = ?, payload = ?, external_updated_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id = ? AND local_edited = 0`);
          const conflict = db.prepare(`INSERT OR IGNORE INTO sync_conflicts
            (id, account_id, import_id, external_id, local_title, remote_title, remote_payload)
            VALUES (?, ?, ?, ?, ?, ?, ?)`);
          for (const item of items) {
            if (signal?.aborted) { abortedDuringPage = true; break; }
            const existing = find.get(account.id, item.externalId) as Record<string, unknown> | undefined;
            // 캘린더 브리지가 저장한 _bridge 스냅샷은 로컬 편집 감지용이므로 갱신 시에도 보존한다.
            let incoming = item.payload ?? {};
            let previous: Record<string, unknown>;
            try {
              previous = !existing?.payload
                ? {} : JSON.parse(String(existing.payload)) as Record<string, unknown>;
            } catch { previous = {}; }
            if (previous._bridge && typeof previous._bridge === 'object') {
              incoming = { ...incoming, _bridge: previous._bridge };
            }
            const payload = JSON.stringify(incoming);
            if (!existing) {
              insert.run(randomUUID(), account.id, item.externalId, item.kind, item.title, payload, item.updatedAt);
              imported += 1;
              continue;
            }
            if (Number(existing.local_edited ?? 0) === 1 && existing.external_updated_at !== item.updatedAt) {
              conflict.run(randomUUID(), account.id, String(existing.id), item.externalId,
                String(existing.title ?? ''), item.title, payload);
              conflicts += 1;
              continue;
            }
            update.run(item.kind, item.title, payload, item.updatedAt, String(existing.id));
            updated += 1;
          }
          cursor = page.nextCursor;
          db.prepare("UPDATE sync_accounts SET cursor = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?")
            .run(cursor, account.id);
        });
        transaction();
        report(account, 'importing', imported + updated);
        if (abortedDuringPage) {
          store.setAccountState(account.id, 'connected');
          report(account, 'cancelled', imported + updated);
          return { accountId: account.id, imported, updated, conflicts, cursor, cancelled: true };
        }

        if (!page.hasMore || !page.nextCursor) break;
      }
      const syncedAt = new Date().toISOString();
      store.markSynced(account.id, syncedAt);
      report(account, 'done', imported + updated);
      return { accountId: account.id, imported, updated, conflicts, cursor };
    },

    resolveConflict(conflictId: string, resolution: 'local' | 'remote' | 'both'): void {
      if (!['local', 'remote', 'both'].includes(resolution)) throw new SyncError('PROVIDER_ERROR', '충돌 해결 방법이 올바르지 않습니다.');
      const row = db.prepare('SELECT * FROM sync_conflicts WHERE id = ?').get(conflictId) as Record<string, unknown> | undefined;
      if (!row) throw new SyncError('NOT_FOUND', '충돌 항목을 찾을 수 없습니다.');
      db.transaction(() => {
        if (resolution === 'remote') {
          db.prepare(`UPDATE sync_imports SET title = ?, payload = ?, external_updated_at = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`)
            .run(String(row.remote_title ?? ''), String(row.remote_payload ?? '{}'), String(row.import_id));
        }
        // 'local': 원본 로컬 값 유지. 'both': 로컬을 유지하고 모두 유지로 표시(별도 복제 없음).
        db.prepare('UPDATE sync_conflicts SET resolution = ? WHERE id = ?').run(resolution, conflictId);
      })();
    },
  };
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;

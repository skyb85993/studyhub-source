/**
 * 클라우드 동기화 엔진 (ACCOUNT-03) — 로컬 우선, 증분, idempotent, 명시 동의 import.
 * 외부 전송은 주입된 transport로만 수행한다(테스트/로컬 fixture에서 네트워크 없이 검증).
 */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  CLOUD_ENTITY_KINDS, isUuid,
  type CloudConflict, type CloudSyncState, type OutboxKind, type SyncPreview, type SyncResult,
} from '../../shared/account';
import { collectLocalChanges } from './sync-local';

const SECRET_KEYS = new Set([
  'apikey', 'token', 'accesstoken', 'refreshtoken', 'password', 'secret',
  'baseurl', 'endpoint', 'clientid', 'clientscret', 'servicekey',
]);

export function sanitizePayload(payload: unknown): string {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (typeof value === 'object' && value !== null) {
      const out: Record<string, unknown> = {};
      for (const [key, v] of Object.entries(value)) {
        if (SECRET_KEYS.has(key.toLowerCase())) continue;
        out[key] = walk(v);
      }
      return out;
    }
    return value;
  };
  return JSON.stringify(walk(payload));
}

export type SyncChange = {
  id: string;
  kind: OutboxKind;
  entityId: string;
  op: 'upsert' | 'delete';
  payload: string;
  revision: number;
  accountId: string;
  /** 원격 변경 피드의 순서 토큰(선택). */
  cursor?: string;
  /** 변경을 만든 기기. 내 기기 변경은 다시 적용하지 않는다. */
  deviceId?: string;
};

export type CloudSyncTransport = {
  push: (changes: SyncChange[]) => Promise<{ acceptedIds: string[]; cursor: string }>;
  pull: (cursor: string | null) => Promise<SyncChange[]>;
};

export type CloudSyncDeps = {
  db: Database.Database;
  getAccountId: () => string | null;
  getDeviceId: () => string;
  isReady: () => boolean;
  transport: CloudSyncTransport;
  createBackup: () => Promise<{ fileName: string } | null>;
  applyRemote?: (change: SyncChange) => Promise<void>;
  onStatus?: (state: CloudSyncState) => void;
};

export type CloudSyncService = {
  status: () => CloudSyncState;
  preview: () => SyncPreview;
  enqueue: (kind: OutboxKind, entityId: string, op: 'upsert' | 'delete', payload: unknown) => void;
  /** 마지막 동기화 이후 바뀐 로컬 행을 outbox에 넣는다(수동 enqueue 없이도 동작). */
  collectLocal: () => number;
  sync: () => Promise<SyncResult>;
  conflicts: () => CloudConflict[];
  resolveConflict: (id: string, choice: 'local' | 'remote') => Promise<SyncResult>;
  importRemote: (consent: boolean) => Promise<SyncResult>;
  pause: (paused: boolean) => CloudSyncState;
  dispose: () => void;
};

export function createCloudSyncService(deps: CloudSyncDeps): CloudSyncService {
  const { db } = deps;
  const accountId = () => deps.getAccountId() ?? '';
  const deviceId = () => deps.getDeviceId() || 'local';

  const ensureLocalRows = () => {
    const now = new Date().toISOString();
    const aid = accountId() || 'local';
    db.prepare(`INSERT OR IGNORE INTO cloud_accounts
      (id, provider, provider_subject, email, display_name, linked_at) VALUES (?, 'google', ?, ?, ?, ?)`)
      .run(aid, aid, aid === 'local' ? '' : `${aid}@local`, 'StudyHub', now);
    db.prepare(`INSERT OR IGNORE INTO cloud_devices
      (id, account_id, name, platform, arch, app_version, registered_at) VALUES (?, ?, ?, 'win32', ?, ?, ?)`)
      .run(deviceId(), aid, `StudyHub (${deviceId().slice(0, 8)})`, process.arch === 'arm64' ? 'arm64' : 'x64', '1.0.0-rc.11', now);
  };

  const publish = (state: CloudSyncState) => {
    ensureLocalRows();
    db.prepare(`INSERT INTO cloud_sync_state (account_id, device_id, cursor, last_sync_at, status, message)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, device_id) DO UPDATE SET
        cursor=excluded.cursor, last_sync_at=excluded.last_sync_at,
        status=excluded.status, message=excluded.message`)
      .run(accountId() || 'local', deviceId(), state.cursor, state.lastSyncAt, state.status, state.message);
    deps.onStatus?.(state);
  };

  const status = (): CloudSyncState => {
    const allRows = db.prepare('SELECT * FROM cloud_sync_state').all() as Record<string, unknown>[];
    const row = allRows.find((r) => r.account_id === (accountId() || 'local') && r.device_id === deviceId());
    const pending = (db.prepare('SELECT account_id, COUNT(*) AS n FROM cloud_outbox GROUP BY account_id').all() as { account_id: string; n: number }[])
      .find((r) => r.account_id === accountId())?.n ?? 0;
    return {
      accountId: accountId(),
      deviceId: deviceId(),
      cursor: typeof row?.cursor === 'string' ? row.cursor : null,
      lastSyncAt: typeof row?.last_sync_at === 'string' ? row.last_sync_at : null,
      pending,
      status: (row?.status as CloudSyncState['status']) ?? 'offline',
      message: typeof row?.message === 'string' ? row.message : '오프라인 · 동기화 대기 중',
    };
  };

  const preview = (): SyncPreview => {
    const rows = db.prepare('SELECT kind, COUNT(*) AS n FROM cloud_outbox WHERE account_id=? GROUP BY kind')
      .all(accountId()) as { kind: string; n: number }[];
    const byKind: Record<string, number> = {};
    for (const r of rows) byKind[r.kind] = r.n;
    return {
      pending: rows.reduce((s, r) => s + r.n, 0),
      byKind,
      backupRequired: true,
      aiIncluded: false, // AI 채팅/첨부는 현재 동기화 대상에서 제외(opt-in도 미구현)
    };
  };

  const enqueue = (kind: OutboxKind, entityId: string, op: 'upsert' | 'delete', payload: unknown) => {
    ensureLocalRows();
    if (!CLOUD_ENTITY_KINDS.includes(kind)) throw new Error(`동기화 지원 대상이 아닙니다: ${kind}`);
    if (!isUuid(entityId)) throw new Error('엔티티 ID는 UUID여야 합니다.');
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO cloud_outbox (id, account_id, device_id, kind, entity_id, op, payload, revision, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(randomUUID(), accountId(), deviceId(), kind, entityId, op, sanitizePayload(payload), 1, now);
  };

  const collectLocal = (): number => {
    ensureLocalRows();
    const current = status();
    const existingRows = db.prepare('SELECT kind, entity_id FROM cloud_outbox WHERE account_id=?')
      .all(accountId()) as { kind: string; entity_id: string }[];
    const existing = new Set(existingRows.map((r) => `${r.kind}:${r.entity_id}`));
    const candidates = collectLocalChanges(db, {
      since: current.lastSyncAt, existing, accountId: accountId() || 'local',
    });
    let count = 0;
    for (const candidate of candidates) {
      enqueue(candidate.kind, candidate.entityId, candidate.op, candidate.payload);
      count += 1;
    }
    return count;
  };

  const doSync = async (applyRemote: boolean): Promise<SyncResult> => {
    if (!deps.isReady() || !accountId()) {
      const result: SyncResult = { pushed: 0, pulled: 0, conflicts: 0, cursor: null, status: 'error', message: '계정 로그인 또는 클라우드 설정이 필요합니다.' };
      publish({ ...status(), ...result });
      return result;
    }
    const startedAt = new Date().toISOString();
    const current = status();
    publish({ ...current, status: 'syncing', message: '동기화 중…' });
    collectLocal();

    const rows = db.prepare('SELECT * FROM cloud_outbox WHERE account_id=? ORDER BY created_at')
      .all(accountId()) as Record<string, unknown>[];
    const changes: SyncChange[] = rows.map((r) => ({
      id: String(r.id), kind: r.kind as OutboxKind, entityId: String(r.entity_id),
      op: r.op as 'upsert' | 'delete', payload: String(r.payload), revision: Number(r.revision),
      accountId: String(r.account_id),
    }));

    let pushed = 0;
    let cursor = current.cursor;
    let remoteCursor: string | null = null;
    let conflicts = 0;
    const remote = await deps.transport.pull(cursor);
    const conflictKeys = new Set<string>();
    for (const change of remote) {
      if (change.cursor) remoteCursor = change.cursor;
      if (change.accountId !== accountId()) continue;
      if (change.deviceId && change.deviceId === deviceId()) continue; // 내 변경은 이미 로컬에 있다
      const local = db.prepare('SELECT revision, payload FROM cloud_outbox WHERE account_id=? AND kind=? AND entity_id=? ORDER BY revision DESC')
        .get(accountId(), change.kind, change.entityId) as { revision: number; payload: string } | undefined;
      if (local && local.revision >= change.revision) {
        conflictKeys.add(`${change.kind}:${change.entityId}`);
        conflicts += 1;
        db.prepare(`INSERT OR IGNORE INTO cloud_conflicts
          (id, account_id, kind, entity_id, local_payload, remote_payload, local_revision, remote_revision, detected_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(randomUUID(), accountId(), change.kind, change.entityId, local.payload, change.payload,
            local.revision, change.revision, new Date().toISOString());
      }
    }

    const toPush = changes.filter((c) => !conflictKeys.has(`${c.kind}:${c.entityId}`));
    let pushCursor = '';
    if (toPush.length) {
      const result = await deps.transport.push(toPush);
      const accepted = new Set(result.acceptedIds);
      for (const id of accepted) db.prepare('DELETE FROM cloud_outbox WHERE id=? AND account_id=?').run(id, accountId());
      pushed = accepted.size;
      pushCursor = result.cursor;
    }
    // 실제 적용한 경우에만 원격 커서를 전진시킨다. push 커서로 건너뛰면
    // 동시에 도착한 다른 기기의 변경을 놓칠 수 있다.
    if (applyRemote) {
      if (remoteCursor) cursor = remoteCursor;
    } else if (!remoteCursor && pushCursor) {
      cursor = pushCursor;
    }

    let pulled = 0;
    for (const change of remote) {
      if (change.accountId !== accountId()) continue; // 계정 격리
      if (change.deviceId && change.deviceId === deviceId()) continue;
      if (conflictKeys.has(`${change.kind}:${change.entityId}`)) continue;
      if (applyRemote && deps.applyRemote) {
        await deps.applyRemote(change);
        if (change.op === 'delete') {
          db.prepare(`INSERT INTO cloud_tombstones (account_id, kind, entity_id, deleted_at, revision)
            VALUES (?, ?, ?, ?, ?) ON CONFLICT(account_id, kind, entity_id) DO UPDATE SET
            deleted_at=excluded.deleted_at, revision=excluded.revision`)
            .run(accountId(), change.kind, change.entityId, new Date().toISOString(), change.revision);
        } else {
          db.prepare('DELETE FROM cloud_tombstones WHERE account_id=? AND kind=? AND entity_id=?')
            .run(accountId(), change.kind, change.entityId);
        }
        pulled += 1;
      }
    }

    const result: SyncResult = {
      pushed, pulled, conflicts, cursor, status: 'idle',
      message: `동기화 완료 — 보냄 ${pushed}, 받음 ${pulled}, 충돌 ${conflicts}`,
    };
    publish({ ...status(), ...result, lastSyncAt: startedAt });
    return result;
  };

  const conflicts = (): CloudConflict[] => (db.prepare('SELECT * FROM cloud_conflicts WHERE resolution IS NULL ORDER BY detected_at')
    .all() as Record<string, unknown>[]).filter((r) => r.account_id === accountId()).map((r) => ({
    id: String(r.id), accountId: String(r.account_id), kind: r.kind as OutboxKind,
    entityId: String(r.entity_id), localPayload: String(r.local_payload), remotePayload: String(r.remote_payload),
    localRevision: Number(r.local_revision), remoteRevision: Number(r.remote_revision),
    detectedAt: String(r.detected_at),
  }));

  const resolveConflict = async (id: string, choice: 'local' | 'remote'): Promise<SyncResult> => {
    if (!isUuid(id)) throw new Error('충돌 ID가 올바르지 않습니다.');
    const row = db.prepare('SELECT * FROM cloud_conflicts WHERE id=? AND account_id=? AND resolution IS NULL')
      .get(id, accountId()) as Record<string, unknown> | undefined;
    if (!row) throw new Error('해결할 충돌을 찾을 수 없습니다.');
    if (choice === 'remote' && deps.applyRemote) {
      await deps.applyRemote({
        id: String(row.id), accountId: String(row.account_id), kind: row.kind as OutboxKind,
        entityId: String(row.entity_id), op: 'upsert', payload: String(row.remote_payload),
        revision: Number(row.remote_revision),
      });
      db.prepare('DELETE FROM cloud_outbox WHERE account_id=? AND kind=? AND entity_id=?')
        .run(accountId(), row.kind, row.entity_id);
    }
    db.prepare('UPDATE cloud_conflicts SET resolution=? WHERE id=?').run(choice, id);
    const result: SyncResult = {
      pushed: 0, pulled: choice === 'remote' ? 1 : 0, conflicts: conflicts().length,
      cursor: status().cursor, status: 'idle', message: `충돌을 ${choice === 'local' ? '로컬 유지' : '원격 적용'}로 해결했습니다.`,
    };
    publish({ ...status(), ...result });
    return result;
  };

  return {
    status,
    preview,
    enqueue,
    collectLocal,
    async sync() {
      try { return await doSync(Boolean(deps.applyRemote)); }
      catch (error) {
        publish({ ...status(), status: 'error', message: error instanceof Error ? error.message : '동기화 실패' });
        throw error;
      }
    },
    conflicts,
    resolveConflict,
    async importRemote(consent) {
      if (!consent) {
        const result: SyncResult = { pushed: 0, pulled: 0, conflicts: 0, cursor: status().cursor, status: 'error', message: '가져오기에는 명시적 동의가 필요합니다.' };
        publish({ ...status(), ...result });
        return result;
      }
      await deps.createBackup(); // 가져오기 전 백업 필수
      return doSync(true);
    },
    pause(paused) {
      const next: CloudSyncState = { ...status(), status: paused ? 'paused' : 'idle', message: paused ? '동기화 일시정지' : '동기화 재개' };
      publish(next);
      return next;
    },
    dispose() { /* 타이머 없음 — 이벤트 기반 호출만 사용 */ },
  };
}

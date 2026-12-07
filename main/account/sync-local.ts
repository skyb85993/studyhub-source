/**
 * 로컬 엔티티 ↔ 클라우드 동기화 매핑 (ACCOUNT-VERIFY-FINAL).
 * - 수집: 마지막 동기화 이후 변경/삭제된 로컬 행을 outbox 후보로 만든다.
 * - 적용: 원격 변경을 로컬 테이블에 반영한다(컬럼은 PRAGMA로 검증).
 * 지원 대상은 UUID 엔티티로 식별되는 로컬 테이블에 한정한다.
 */
import type Database from 'better-sqlite3';
import type { OutboxKind } from '../../shared/account';
import type { SyncChange } from './sync';

type LocalTable = {
  table: string;
  /** 변경 감지 기준 컬럼 */
  timeColumn: 'updated_at' | 'created_at';
  softDelete: boolean;
};

export const LOCAL_ENTITY_TABLES: Partial<Record<OutboxKind, LocalTable>> = {
  semester: { table: 'terms', timeColumn: 'updated_at', softDelete: true },
  course: { table: 'courses', timeColumn: 'updated_at', softDelete: true },
  lecture: { table: 'lectures', timeColumn: 'updated_at', softDelete: true },
  task: { table: 'tasks', timeColumn: 'updated_at', softDelete: true },
  exam: { table: 'exams', timeColumn: 'updated_at', softDelete: true },
  calendar_event: { table: 'calendar_events', timeColumn: 'updated_at', softDelete: true },
  note: { table: 'notes', timeColumn: 'updated_at', softDelete: true },
  mistake: { table: 'mistakes', timeColumn: 'updated_at', softDelete: true },
  tag: { table: 'tags', timeColumn: 'created_at', softDelete: false },
  link: { table: 'links', timeColumn: 'created_at', softDelete: false },
};

export type LocalChangeCandidate = {
  kind: OutboxKind;
  entityId: string;
  op: 'upsert' | 'delete';
  payload: Record<string, unknown>;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** 마지막 동기화 이후 바뀐 행을 모은다. 첫 동기화(since=null)는 삭제되지 않은 전체 행. */
export function collectLocalChanges(
  db: Database.Database,
  options: { since: string | null; existing: Set<string>; limit?: number; accountId?: string },
): LocalChangeCandidate[] {
  const limit = options.limit ?? 500;
  const out: LocalChangeCandidate[] = [];
  // 원격 적용 직후의 행은 로컬 변경이 아니므로 다시 보내지 않는다(삭제 에코 방지).
  const appliedRows = options.accountId
    ? db.prepare('SELECT kind, entity_id, row_stamp, deleted_stamp FROM cloud_applied WHERE account_id=?')
      .all(options.accountId) as { kind: string; entity_id: string; row_stamp: string | null; deleted_stamp: string | null }[]
    : [];
  const applied = new Map(appliedRows.map((r) => [`${r.kind}:${r.entity_id}`, r]));
  for (const [kind, meta] of Object.entries(LOCAL_ENTITY_TABLES) as [OutboxKind, LocalTable][]) {
    // since가 없으면 과거에 삭제된 행은 보낼 필요가 없다. 이후에는 삭제도 전파한다.
    const where = options.since
      ? `(${meta.timeColumn} > ?${meta.softDelete ? ' OR deleted_at > ?' : ''})`
      : (meta.softDelete ? 'deleted_at IS NULL' : '1=1');
    const params = options.since
      ? (meta.softDelete ? [options.since, options.since] : [options.since])
      : [];
    const rows = db.prepare(`SELECT * FROM ${meta.table} WHERE ${where} LIMIT ?`)
      .all(...params, limit) as Record<string, unknown>[];
    for (const row of rows) {
      const id = typeof row.id === 'string' ? row.id : '';
      if (!UUID_RE.test(id)) continue; // 레거시/비UUID 행은 동기화하지 않는다.
      const op = meta.softDelete && typeof row.deleted_at === 'string' && row.deleted_at
        ? 'delete' : 'upsert';
      const key = `${kind}:${id}`;
      if (options.existing.has(key)) continue;
      const mark = applied.get(key);
      if (mark) {
        const stamp = typeof row[meta.timeColumn] === 'string' ? row[meta.timeColumn] as string : null;
        const deleted = meta.softDelete && typeof row.deleted_at === 'string' ? row.deleted_at : null;
        if ((mark.row_stamp ?? null) === stamp && (mark.deleted_stamp ?? null) === deleted) continue;
      }
      let payload: Record<string, unknown> = row;
      if (kind === 'note') {
        // note_tags는 별도 동기화 대상이 아니므로 노트 payload에 태그 연결을 함께 담는다.
        const tags = db.prepare(`SELECT t.id, t.name FROM note_tags nt JOIN tags t ON t.id = nt.tag_id
          WHERE nt.note_id=? ORDER BY t.name`).all(id) as { id: string; name: string }[];
        payload = { ...row, sync_tags: tags };
      }
      out.push({ kind, entityId: id, op, payload });
    }
  }
  return out;
}

type ColumnInfo = { name: string; type: string };

function columnsOf(db: Database.Database, table: string): ColumnInfo[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string; type: string }[])
    .map((c) => ({ name: c.name, type: String(c.type).toUpperCase() }));
}

function quote(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** 노트 payload의 태그 연결을 로컬 note_tags에 반영한다(태그 행도 없으면 만든다). */
function applyNoteTags(db: Database.Database, noteId: string, value: unknown): void {
  if (!Array.isArray(value)) return;
  db.prepare('DELETE FROM note_tags WHERE note_id=?').run(noteId);
  const insert = db.prepare('INSERT OR IGNORE INTO note_tags (note_id, tag_id) VALUES (?, ?)');
  const now = new Date().toISOString();
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const tag = item as Record<string, unknown>;
    const tagId = typeof tag.id === 'string' && UUID_RE.test(tag.id) ? tag.id : '';
    const name = typeof tag.name === 'string' ? tag.name.trim() : '';
    if (!tagId || !name || name.length > 100) continue;
    const byId = db.prepare('SELECT id FROM tags WHERE id=?').get(tagId) as { id: string } | undefined;
    if (byId) insert.run(noteId, byId.id);
    else {
      const byName = db.prepare('SELECT id FROM tags WHERE name=?').get(name) as { id: string } | undefined;
      if (byName) insert.run(noteId, byName.id);
      else {
        db.prepare('INSERT OR IGNORE INTO tags (id, name, created_at) VALUES (?, ?, ?)').run(tagId, name, now);
        insert.run(noteId, tagId);
      }
    }
  }
}

/** 원격 적용 결과의 시간값을 기록해 다음 로컬 수집에서 재전송하지 않게 한다. */
function rememberApplied(db: Database.Database, change: SyncChange, meta: LocalTable): void {
  const accountId = change.accountId || 'local';
  const row = db.prepare(`SELECT ${quote(meta.timeColumn)} AS stamp${meta.softDelete ? ', deleted_at AS deleted' : ''}
    FROM ${meta.table} WHERE id=?`).get(change.entityId) as { stamp?: unknown; deleted?: unknown } | undefined;
  if (!row) {
    db.prepare('DELETE FROM cloud_applied WHERE account_id=? AND kind=? AND entity_id=?')
      .run(accountId, change.kind, change.entityId);
    return;
  }
  db.prepare(`INSERT INTO cloud_applied (account_id, kind, entity_id, row_stamp, deleted_stamp, applied_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id, kind, entity_id) DO UPDATE SET
      row_stamp=excluded.row_stamp, deleted_stamp=excluded.deleted_stamp, applied_at=excluded.applied_at`)
    .run(
      accountId, change.kind, change.entityId,
      typeof row.stamp === 'string' ? row.stamp : null,
      typeof row.deleted === 'string' ? row.deleted : null,
      new Date().toISOString(),
    );
}

function bindable(value: unknown, type: string): unknown {
  if (value === undefined) return null;
  if (value === null) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number' || typeof value === 'string') return value;
  // 배열/객체는 로컬 컬럼에 직접 넣지 않는다(비밀값/구조 오염 방지).
  if (type.includes('INT')) return 0;
  return JSON.stringify(value);
}

/** 원격 변경을 로컬 테이블에 적용한다. 지원하지 않는 kind는 건너뛰지 않고 명시적으로 거부한다. */
export function applyRemoteChange(db: Database.Database, change: SyncChange): void {
  const meta = LOCAL_ENTITY_TABLES[change.kind];
  if (!meta) throw new Error(`로컬 적용을 지원하지 않는 동기화 종류입니다: ${change.kind}`);
  let payload: unknown;
  try { payload = JSON.parse(change.payload); } catch { throw new Error('원격 payload가 올바른 JSON이 아닙니다.'); }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('원격 payload는 객체여야 합니다.');
  }
  const cols = columnsOf(db, meta.table);
  const byName = new Map(cols.map((c) => [c.name, c]));
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    if (key === 'id' || key === 'deleted_at') continue;
    if (!byName.has(key)) continue;
    values[key] = bindable(value, byName.get(key)!.type);
  }
  values.id = change.entityId;
  if (meta.softDelete) {
    if (change.op === 'delete') {
      values.deleted_at = new Date().toISOString();
      if (byName.has('updated_at')) values.updated_at = values.deleted_at;
    } else if (byName.has('deleted_at')) {
      values.deleted_at = null;
    }
  } else if (change.op === 'delete') {
    db.transaction(() => {
      db.prepare(`DELETE FROM ${meta.table} WHERE id=?`).run(change.entityId);
      db.prepare('DELETE FROM cloud_applied WHERE account_id=? AND kind=? AND entity_id=?')
        .run(change.accountId || 'local', change.kind, change.entityId);
    })();
    return;
  }
  const names = Object.keys(values).filter((name) => byName.has(name));
  if (!names.includes('id')) throw new Error('원격 payload에 적용 가능한 컬럼이 없습니다.');
  const placeholders = names.map(() => '?').join(', ');
  const updates = names.filter((n) => n !== 'id').map((n) => `${quote(n)}=excluded.${quote(n)}`).join(', ');
  const sql = `INSERT INTO ${meta.table} (${names.map(quote).join(', ')}) VALUES (${placeholders})
    ON CONFLICT(id) DO UPDATE SET ${updates || 'id=excluded.id'}`;
  try {
    db.transaction(() => {
      db.prepare(sql).run(...names.map((n) => values[n]));
      if (change.kind === 'note' && change.op !== 'delete') {
        applyNoteTags(db, change.entityId, (payload as Record<string, unknown>).sync_tags);
      }
      rememberApplied(db, change, meta);
    })();
  } catch (error) {
    throw new Error(`원격 ${change.kind} 적용 실패: ${error instanceof Error ? error.message : '알 수 없는 오류'}`, { cause: error });
  }
}

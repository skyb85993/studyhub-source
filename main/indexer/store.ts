/**
 * 파일 인덱스 DB 접근 (prepared statements).
 * 인덱스는 파생 데이터 — 언제든 재생성 가능하므로 삭제/재스캔이 안전하다.
 */
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { toPathKey, splitFileName } from './paths';
import { toSearchKey, toChosungKey, toPathSearchKey } from '../search/normalize';

export type IndexedRootStatus = 'idle' | 'scanning' | 'paused' | 'interrupted' | 'error';
export type IndexedFileKind = 'document' | 'image' | 'other';

export type IndexedRoot = {
  id: string;
  path: string;
  displayName: string;
  status: IndexedRootStatus;
  addedAt: string;
  lastScannedAt: string | null;
  fileCount: number;
  totalBytes: number;
  errorCount: number;
  skippedCount: number;
};

const DOCUMENT_EXTS = new Set(['.pdf', '.docx', '.doc', '.pptx', '.ppt', '.txt', '.md', '.csv', '.xls', '.xlsx']);
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.svg', '.ico', '.tiff']);

export function kindOf(ext: string): IndexedFileKind {
  if (DOCUMENT_EXTS.has(ext)) return 'document';
  if (IMAGE_EXTS.has(ext)) return 'image';
  return 'other';
}

type RootRow = {
  id: string;
  path: string;
  display_name: string;
  status: IndexedRootStatus;
  added_at: string;
  last_scanned_at: string | null;
  file_count: number;
  total_bytes: number;
  error_count: number;
  skipped_count: number;
};

function toRoot(row: RootRow): IndexedRoot {
  return {
    id: row.id,
    path: row.path,
    displayName: row.display_name,
    status: row.status,
    addedAt: row.added_at,
    lastScannedAt: row.last_scanned_at,
    fileCount: row.file_count,
    totalBytes: row.total_bytes,
    errorCount: row.error_count,
    skippedCount: row.skipped_count,
  };
}

export function listRoots(db: Database.Database): IndexedRoot[] {
  const rows = db
    .prepare('SELECT * FROM indexed_roots ORDER BY added_at ASC')
    .all() as RootRow[];
  return rows.map(toRoot);
}

export function getRoot(db: Database.Database, id: string): IndexedRoot | null {
  const row = db.prepare('SELECT * FROM indexed_roots WHERE id = ?').get(id) as RootRow | undefined;
  return row ? toRoot(row) : null;
}

export function addRoot(db: Database.Database, path: string, displayName: string): IndexedRoot {
  const id = randomUUID();
  db.prepare(
    `INSERT INTO indexed_roots (id, path, path_key, display_name, status)
     VALUES (?, ?, ?, ?, 'idle')`,
  ).run(id, path, toPathKey(path), displayName);
  return getRoot(db, id) as IndexedRoot;
}

export function removeRoot(db: Database.Database, id: string): boolean {
  const result = db.prepare('DELETE FROM indexed_roots WHERE id = ?').run(id);
  return result.changes > 0;
}

export function clearRootFiles(db: Database.Database, rootId: string): void {
  db.prepare('DELETE FROM indexed_files WHERE root_id = ?').run(rootId);
}

export function markRootStatus(db: Database.Database, id: string, status: IndexedRootStatus): void {
  db.prepare('UPDATE indexed_roots SET status = ? WHERE id = ?').run(status, id);
}

/** 스캔 종료 시 집계 반영. 파일 수는 실제 테이블에서 재계산한다 (부분 스캔 포함) */
export function refreshRootStats(db: Database.Database, id: string): void {
  db.prepare(
    `UPDATE indexed_roots SET
       file_count = (SELECT COUNT(*) FROM indexed_files WHERE root_id = ? AND status = 'ok'),
       total_bytes = COALESCE((SELECT SUM(size) FROM indexed_files WHERE root_id = ? AND status = 'ok'), 0),
       error_count = (SELECT COUNT(*) FROM indexed_files WHERE root_id = ? AND status = 'error')
     WHERE id = ?`,
  ).run(id, id, id, id);
}

export function finishRootScan(
  db: Database.Database,
  id: string,
  status: IndexedRootStatus,
  skippedCount: number,
  setLastScanned = true,
): void {
  if (setLastScanned) {
    db.prepare('UPDATE indexed_roots SET last_scanned_at = ?, skipped_count = ?, status = ? WHERE id = ?').run(
      new Date().toISOString(),
      skippedCount,
      status,
      id,
    );
  } else {
    db.prepare('UPDATE indexed_roots SET skipped_count = ?, status = ? WHERE id = ?').run(
      skippedCount,
      status,
      id,
    );
  }
  refreshRootStats(db, id);
}

export type IndexedFileRow = {
  path: string;
  name: string;
  size: number;
  mtimeMs: number;
  status: 'ok' | 'error';
  error?: string;
};

/** 배치 upsert. 동일 path_key+size+mtime이면 건너뛰고 변경분만 쓴다 */
export function insertFileBatch(db: Database.Database, rootId: string, rows: IndexedFileRow[]): number {
  const stmt = db.prepare(
    `INSERT INTO indexed_files (root_id, path, path_key, name, ext, kind, size, mtime_ms, status, error,
                                name_key, chosung_key, path_search_key)
     VALUES (@rootId, @path, @pathKey, @name, @ext, @kind, @size, @mtimeMs, @status, @error,
             @nameKey, @chosungKey, @pathSearchKey)
     ON CONFLICT(root_id, path_key) DO UPDATE SET
       path = excluded.path,
       name = excluded.name,
       ext = excluded.ext,
       kind = excluded.kind,
       size = excluded.size,
       mtime_ms = excluded.mtime_ms,
       status = excluded.status,
       error = excluded.error,
       name_key = excluded.name_key,
       chosung_key = excluded.chosung_key,
       path_search_key = excluded.path_search_key,
       indexed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE indexed_files.size != excluded.size
        OR indexed_files.mtime_ms != excluded.mtime_ms
        OR indexed_files.status != excluded.status
        OR indexed_files.name != excluded.name`,
  );
  const runAll = db.transaction((items: IndexedFileRow[]) => {
    let written = 0;
    for (const item of items) {
      const pathKey = toPathKey(item.path);
      const { ext } = splitFileName(item.name);
      const result = stmt.run({
        rootId,
        path: item.path,
        pathKey,
        name: item.name,
        ext,
        kind: kindOf(ext),
        size: item.size,
        mtimeMs: item.mtimeMs,
        status: item.status,
        error: item.error ?? null,
        nameKey: toSearchKey(item.name),
        chosungKey: toChosungKey(item.name),
        pathSearchKey: toPathSearchKey(item.path),
      });
      written += result.changes;
    }
    return written;
  });
  return runAll(rows);
}

export function deleteFileByPath(db: Database.Database, rootId: string, path: string): number {
  return db
    .prepare('DELETE FROM indexed_files WHERE root_id = ? AND path_key = ?')
    .run(rootId, toPathKey(path)).changes;
}

/** 디렉터리 삭제 시 하위 파일들을 일괄 제거 (경로 접두사 매칭, LIKE 이스케이프 문제 회피) */
export function deleteFilesUnderPath(db: Database.Database, rootId: string, dirPath: string): number {
  const prefix = toPathKey(dirPath) + '\\';
  const prefixLength = prefix.length;
  return db
    .prepare('DELETE FROM indexed_files WHERE root_id = ? AND substr(path_key, 1, ?) = ?')
    .run(rootId, prefixLength, prefix).changes;
}

export function getFileCount(db: Database.Database, rootId: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS c FROM indexed_files WHERE root_id = ? AND status = 'ok'")
    .get(rootId) as { c: number };
  return row.c;
}

/** 크래시로 남은 'scanning' 상태를 interrupted로 정리 (시작 시 1회) */
export function markInterruptedRoots(db: Database.Database): number {
  const result = db
    .prepare("UPDATE indexed_roots SET status = 'interrupted' WHERE status = 'scanning'")
    .run();
  return result.changes;
}

/** watch 이벤트로 단일 파일 처리: stat 결과에 따라 upsert/삭제 */
export function upsertFileFromStat(
  db: Database.Database,
  rootId: string,
  path: string,
  stat: { size: number; mtimeMs: number },
): void {
  insertFileBatch(db, rootId, [
    {
      path,
      name: path.split(/[\\/]/).pop() ?? path,
      size: stat.size,
      mtimeMs: Math.floor(stat.mtimeMs),
      status: 'ok',
    },
  ]);
}

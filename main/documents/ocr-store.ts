/**
 * OCR 실행 상태 + 태그/북마크 저장소 (GOAL-4-3, 스키마 v6).
 * 모든 변경은 prepared statement + 트랜잭션. document_ocr/extractions는 indexed_files cascade로 정리된다.
 * OCR 섹션은 document_sections에 source='ocr'로 저장되며 FTS 트리거가 자동 동기화한다.
 */
import type Database from 'better-sqlite3';
import { toSearchKey } from '../search/normalize';
import { OCR_LANGS_LABEL, type OcrJob } from './ocr';

export type OcrState = 'pending' | 'running' | 'done' | 'cancelled' | 'timeout' | 'error';

export type OcrStatusSnapshot = {
  total: number;
  pending: number;
  running: number;
  done: number;
  failed: number;
  activeFileId: number | null;
  latestErrors: { fileId: number; name: string; state: string; message: string }[];
};

export type OcrProgress = {
  fileId: number;
  pagesDone: number;
  pagesTotal: number;
};

const JOB_SELECT = `SELECT f.id AS file_id, f.root_id, r.path AS root_path, f.path, f.ext, f.size, f.mtime_ms
FROM indexed_files f JOIN indexed_roots r ON r.id = f.root_id`;

type JobRow = {
  file_id: number;
  root_id: string;
  root_path: string;
  path: string;
  ext: string;
  size: number;
  mtime_ms: number;
};

function toJob(row: JobRow): OcrJob {
  return {
    fileId: row.file_id,
    rootId: row.root_id,
    rootPath: row.root_path,
    path: row.path,
    ext: row.ext,
    size: row.size,
    mtimeMs: row.mtime_ms,
  };
}

export function getOcrJob(db: Database.Database, fileId: number): OcrJob | null {
  const row = db.prepare(`${JOB_SELECT} WHERE f.id = ?`).get(fileId) as JobRow | undefined;
  return row ? toJob(row) : null;
}

/**
 * 자동 OCR 대기열候选: PDF이면서 본문 추출 state='scanned'이고, 아직 유효한 OCR 결과가 없는 파일.
 * (이미지/기타 형식은 자동 대상이 아니다 — 명시적 실행만 허용)
 */
export function listAutoOcrJobs(db: Database.Database, rootId?: string): OcrJob[] {
  let rootFilter = '';
  const params: unknown[] = [];
  if (rootId) {
    rootFilter = ' AND f.root_id = ?';
    params.push(rootId);
  }
  const rows = db.prepare(`${JOB_SELECT}
    JOIN document_extractions e ON e.file_id = f.id
    LEFT JOIN document_ocr o ON o.file_id = f.id
    WHERE f.status = 'ok' AND f.ext = '.pdf' AND e.state = 'scanned'${rootFilter}
      AND (
        o.file_id IS NULL OR o.state IN ('pending', 'running', 'cancelled', 'timeout', 'error')
        OR o.size != f.size OR o.mtime_ms != f.mtime_ms OR o.sha256 IS NULL
      )
    ORDER BY f.id ASC`).all(...params) as JobRow[];
  return rows.map(toJob);
}

/** 명시적 OCR 실행 대기열候选: OCR 가능 확장자 + 현재 상태 pending/재시도 대상 */
export function listExplicitOcrJobs(db: Database.Database): OcrJob[] {
  const rows = db.prepare(`${JOB_SELECT}
    LEFT JOIN document_ocr o ON o.file_id = f.id
    WHERE f.status = 'ok' AND (f.ext = '.pdf' OR f.ext IN ('.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.tiff', '.tif'))
      AND (
        o.file_id IS NULL OR o.state IN ('pending', 'cancelled', 'timeout', 'error')
        OR o.size != f.size OR o.mtime_ms != f.mtime_ms
      )
    ORDER BY f.id ASC`).all() as JobRow[];
  return rows.map(toJob);
}

export function markOcrInterrupted(db: Database.Database): number {
  return db.prepare("UPDATE document_ocr SET state = 'pending' WHERE state = 'running'").run().changes;
}

export function startOcrRun(db: Database.Database, job: OcrJob, pagesTotal: number): void {
  db.prepare(`INSERT INTO document_ocr (file_id, state, source_ext, langs, pages_total, pages_done, attempts, started_at)
    VALUES (?, 'running', ?, ?, ?, 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ON CONFLICT(file_id) DO UPDATE SET
      state = 'running', source_ext = excluded.source_ext, langs = excluded.langs,
      pages_total = excluded.pages_total, pages_done = 0, attempts = attempts + 1,
      started_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
      error_code = NULL, error_message = NULL, completed_at = NULL`).run(job.fileId, job.ext, OCR_LANGS_LABEL, pagesTotal);
}

/** 이미 존재하는 ordinal(네이티브/기존 OCR)은 건너뛴다 — UNIQUE(file_id, ordinal) + OR IGNORE로 native를 절대 덮어쓰지 않음 */
export function saveOcrPage(
  db: Database.Database,
  fileId: number,
  page: { ordinal: number; label: string; text: string },
): boolean {
  const run = db.transaction(() => {
    const existing = db.prepare('SELECT 1 FROM document_sections WHERE file_id = ? AND ordinal = ?').get(fileId, page.ordinal);
    if (existing) return false;
    const cursor = db.prepare("SELECT COALESCE(MAX(char_end), 0) AS maxEnd FROM document_sections WHERE file_id = ? AND source = 'ocr'").get(fileId) as { maxEnd: number };
    const start = cursor.maxEnd > 0 ? cursor.maxEnd + 2 : 0;
    db.prepare(`INSERT INTO document_sections
      (file_id, ordinal, kind, label, text, search_key, char_start, char_end, source)
      VALUES (?, ?, 'page', ?, ?, ?, ?, ?, 'ocr')`).run(
      fileId,
      page.ordinal,
      page.label,
      page.text,
      toSearchKey(page.text),
      start,
      start + page.text.length,
    );
    db.prepare(`UPDATE document_ocr SET pages_done = pages_done + 1, ocr_text_length = ocr_text_length + ?
      WHERE file_id = ?`).run(page.text.length, fileId);
    return true;
  });
  return run() as boolean;
}

export function finishOcrRun(
  db: Database.Database,
  fileId: number,
  state: OcrState,
  extra?: { sha256?: string; size?: number; mtimeMs?: number; errorCode?: string; errorMessage?: string; engine?: string; engineVersion?: string },
): void {
  db.prepare(`UPDATE document_ocr SET
    state = ?, sha256 = COALESCE(?, sha256), size = COALESCE(?, size), mtime_ms = COALESCE(?, mtime_ms),
    engine = COALESCE(?, engine), engine_version = COALESCE(?, engine_version),
    error_code = ?, error_message = ?, completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE file_id = ?`).run(
    state,
    extra?.sha256 ?? null,
    extra?.size ?? null,
    extra?.mtimeMs ?? null,
    extra?.engine ?? null,
    extra?.engineVersion ?? null,
    extra?.errorCode ?? null,
    extra?.errorMessage ?? null,
    fileId,
  );
}

export function getOcrRun(db: Database.Database, fileId: number): {
  state: string; pagesTotal: number; pagesDone: number; size: number | null; mtimeMs: number | null; sha256: string | null; errorCode: string | null; errorMessage: string | null;
} | null {
  const row = db.prepare(`SELECT state, pages_total AS pagesTotal, pages_done AS pagesDone,
    size, mtime_ms AS mtimeMs, sha256, error_code AS errorCode, error_message AS errorMessage
    FROM document_ocr WHERE file_id = ?`).get(fileId) as Record<string, unknown> | undefined;
  return row ? (row as never) : null;
}

/** 재개용: 이미 OCR 섹션이 있는 ordinal 목록 */
export function listOcrOrdinals(db: Database.Database, fileId: number): number[] {
  const rows = db.prepare("SELECT ordinal FROM document_sections WHERE file_id = ? AND source = 'ocr' ORDER BY ordinal ASC").all(fileId) as { ordinal: number }[];
  return rows.map((row) => row.ordinal);
}

/** 파일의 모든 OCR 섹션 ordinal (네이티브 포함 전체 — OCR 계획에서 제외용) */
export function listAllOrdinals(db: Database.Database, fileId: number): number[] {
  const rows = db.prepare('SELECT ordinal FROM document_sections WHERE file_id = ? ORDER BY ordinal ASC').all(fileId) as { ordinal: number }[];
  return rows.map((row) => row.ordinal);
}

export function getOcrStatus(db: Database.Database, activeFileId: number | null): OcrStatusSnapshot {
  const rows = db.prepare('SELECT state, COUNT(*) AS count FROM document_ocr GROUP BY state').all() as { state: string; count: number }[];
  const count = (state: string) => rows.find((row) => row.state === state)?.count ?? 0;
  const latestErrors = db.prepare(`SELECT o.file_id AS fileId, f.name, o.state, o.error_message AS message
    FROM document_ocr o JOIN indexed_files f ON f.id = o.file_id
    WHERE o.state IN ('cancelled', 'timeout', 'error')
    ORDER BY o.completed_at DESC, f.id DESC LIMIT 10`).all() as OcrStatusSnapshot['latestErrors'];
  return {
    total: rows.reduce((sum, row) => sum + row.count, 0),
    pending: count('pending') + count('running'),
    running: count('running'),
    done: count('done'),
    failed: count('cancelled') + count('timeout') + count('error'),
    activeFileId,
    latestErrors,
  };
}

/** 파일 변경/삭제 시 해당 파일의 OCR 파생データ를 모두 제거한다 (네이티브 섹션은 추출 서비스가 관리) */
export function purgeOcrForFile(db: Database.Database, fileId: number): void {
  const run = db.transaction(() => {
    db.prepare("DELETE FROM document_sections WHERE file_id = ? AND source = 'ocr'").run(fileId);
    db.prepare('DELETE FROM document_ocr WHERE file_id = ?').run(fileId);
  });
  run();
}

/** 인덱스 갱신으로 identity가 어긋난 파일의 OCR 결과를 정리한다 */
export function purgeStaleOcr(db: Database.Database, rootId?: string): number {
  let rootFilter = '';
  const params: unknown[] = [];
  if (rootId) {
    rootFilter = ' AND f.root_id = ?';
    params.push(rootId);
  }
  const run = db.transaction(() => {
    const stale = db.prepare(`SELECT o.file_id AS fileId FROM document_ocr o
      JOIN indexed_files f ON f.id = o.file_id
      WHERE o.state = 'done' AND (o.size != f.size OR o.mtime_ms != f.mtime_ms OR o.sha256 IS NULL)${rootFilter}`).all(...params) as { fileId: number }[];
    for (const row of stale) {
      db.prepare("DELETE FROM document_sections WHERE file_id = ? AND source = 'ocr'").run(row.fileId);
      db.prepare('DELETE FROM document_ocr WHERE file_id = ?').run(row.fileId);
    }
    return stale.length;
  });
  return run();
}

// ---------- 태그 ----------

export const TAG_MAX_LENGTH = 30;

export function normalizeTag(raw: string): string | null {
  const trimmed = raw.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (trimmed.length === 0) return null;
  if ([...trimmed].length > TAG_MAX_LENGTH) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return null;
  return trimmed;
}

export function tagKey(tag: string): string {
  return toSearchKey(tag);
}

export function addTag(db: Database.Database, fileId: number, rawTag: string): string | null {
  const tag = normalizeTag(rawTag);
  if (!tag) return null;
  db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag, tag_key) VALUES (?, ?, ?)').run(fileId, tag, tagKey(tag));
  return tag;
}

export function removeTag(db: Database.Database, fileId: number, rawTag: string): boolean {
  const tag = normalizeTag(rawTag);
  if (!tag) return false;
  return db.prepare('DELETE FROM file_tags WHERE file_id = ? AND tag_key = ?').run(fileId, tagKey(tag)).changes > 0;
}

export function listTags(db: Database.Database, fileId: number): string[] {
  const rows = db.prepare('SELECT tag FROM file_tags WHERE file_id = ? ORDER BY created_at ASC, tag ASC').all(fileId) as { tag: string }[];
  return rows.map((row) => row.tag);
}

export function listAllTags(db: Database.Database): { tag: string; count: number }[] {
  return db.prepare(`SELECT tag, COUNT(*) AS count FROM file_tags GROUP BY tag_key ORDER BY count DESC, tag ASC LIMIT 100`).all() as { tag: string; count: number }[];
}

// ---------- 북마크 ----------

export const BOOKMARK_MAX_LABEL = 100;

export type BookmarkEntry = { fileId: number; ordinal: number; label: string; createdAt: string };

export function normalizeBookmarkLabel(raw: string | undefined): string {
  if (!raw) return '북마크';
  const trimmed = raw.normalize('NFC').trim();
  if (trimmed.length === 0) return '북마크';
  return [...trimmed].slice(0, BOOKMARK_MAX_LABEL).join('');
}

export function addBookmark(db: Database.Database, fileId: number, ordinal: number, rawLabel?: string): BookmarkEntry {
  const label = normalizeBookmarkLabel(rawLabel);
  db.prepare(`INSERT INTO file_bookmarks (file_id, ordinal, label)
    VALUES (?, ?, ?)
    ON CONFLICT(file_id, ordinal) DO UPDATE SET label = excluded.label, created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).run(fileId, ordinal, label);
  const row = db.prepare('SELECT file_id AS fileId, ordinal, label, created_at AS createdAt FROM file_bookmarks WHERE file_id = ? AND ordinal = ?').get(fileId, ordinal) as BookmarkEntry;
  return row;
}

export function removeBookmark(db: Database.Database, fileId: number, ordinal: number): boolean {
  return db.prepare('DELETE FROM file_bookmarks WHERE file_id = ? AND ordinal = ?').run(fileId, ordinal).changes > 0;
}

export function listBookmarks(db: Database.Database, fileId: number): BookmarkEntry[] {
  return db.prepare('SELECT file_id AS fileId, ordinal, label, created_at AS createdAt FROM file_bookmarks WHERE file_id = ? ORDER BY ordinal ASC').all(fileId) as BookmarkEntry[];
}

// ---------- 최근 문서 관리 ----------

export function removeRecent(db: Database.Database, fileId: number): boolean {
  return db.prepare('DELETE FROM recent_documents WHERE file_id = ?').run(fileId).changes > 0;
}

export function clearRecent(db: Database.Database): number {
  return db.prepare('DELETE FROM recent_documents').run().changes;
}

/** 문서 추출 상태/본문 FTS 저장소 (GOAL-4-1). 모든 변경은 prepared statement와 트랜잭션을 사용한다. */
import type Database from 'better-sqlite3';
import { buildMatchPhrase, codePointLength, normalizeQuery, toSearchKey } from '../search/normalize';
import { SUPPORTED_DOCUMENT_EXTS, type ExtractionResult, type ExtractionStatus } from './extract';

export type ExtractionJob = {
  fileId: number;
  rootId: string;
  rootPath: string;
  path: string;
  ext: string;
  size: number;
  mtimeMs: number;
};

export type ExtractionStatusSnapshot = {
  total: number;
  pending: number;
  running: number;
  done: number;
  failed: number;
  latestErrors: { fileId: number; name: string; state: string; message: string }[];
};

type JobRow = {
  file_id: number;
  root_id: string;
  root_path: string;
  path: string;
  ext: string;
  size: number;
  mtime_ms: number;
};

function toJob(row: JobRow): ExtractionJob {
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

const JOB_SELECT = `SELECT f.id AS file_id, f.root_id, r.path AS root_path, f.path, f.ext, f.size, f.mtime_ms
FROM indexed_files f JOIN indexed_roots r ON r.id = f.root_id`;

export function getExtractionJob(db: Database.Database, fileId: number): ExtractionJob | null {
  const row = db.prepare(`${JOB_SELECT} WHERE f.id = ?`).get(fileId) as JobRow | undefined;
  return row ? toJob(row) : null;
}

export function listPendingExtractionJobs(db: Database.Database, rootId?: string): ExtractionJob[] {
  const params: unknown[] = [];
  let rootFilter = '';
  if (rootId) {
    rootFilter = ' AND f.root_id = ?';
    params.push(rootId);
  }
  const extPlaceholders = SUPPORTED_DOCUMENT_EXTS.map(() => '?').join(', ');
  const rows = db.prepare(`${JOB_SELECT}
    LEFT JOIN document_extractions e ON e.file_id = f.id
    WHERE f.status = 'ok' AND f.ext IN (${extPlaceholders})${rootFilter}
      AND (
        e.file_id IS NULL OR e.state IN ('pending', 'running', 'cancelled', 'unavailable')
        OR e.size != f.size OR e.mtime_ms != f.mtime_ms OR e.sha256 IS NULL OR e.source_ext IS NULL OR e.source_ext != f.ext
      )
    ORDER BY f.id ASC`).all([...SUPPORTED_DOCUMENT_EXTS, ...params]) as JobRow[];
  return rows.map(toJob);
}

/** 현재까지의 추출 시도 횟수 (하이드레이션 재시도 상한 판정용) */
export function getExtractionAttempts(db: Database.Database, fileId: number): number {
  const row = db.prepare('SELECT attempts FROM document_extractions WHERE file_id = ?').get(fileId) as
    | { attempts: number }
    | undefined;
  return row?.attempts ?? 0;
}

/** 재시작 시 running은 interrupted가 아니라 재시도 대상 pending으로 되돌린다. */
export function markExtractionInterrupted(db: Database.Database): number {
  return db.prepare("UPDATE document_extractions SET state = 'pending' WHERE state = 'running'").run().changes;
}

export function markExtractionRunning(db: Database.Database, job: ExtractionJob): void {
  db.prepare(`INSERT INTO document_extractions (file_id, state, source_ext, attempts, started_at)
    VALUES (?, 'running', ?, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    ON CONFLICT(file_id) DO UPDATE SET
      state = 'running', source_ext = excluded.source_ext, attempts = attempts + 1, started_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`).run(job.fileId, job.ext);
}

/** 지원 외 형식으로 바뀐 파일의 파생 본문/FTS를 즉시 제거한다. */
export function purgeUnsupportedExtractions(db: Database.Database, rootId?: string): void {
  const placeholders = SUPPORTED_DOCUMENT_EXTS.map(() => '?').join(', ');
  const rootFilter = rootId ? ' AND f.root_id = ?' : '';
  const params: unknown[] = [...SUPPORTED_DOCUMENT_EXTS];
  if (rootId) params.push(rootId);
  const run = db.transaction(() => {
    // document_sections는 document_extractions가 아니라 indexed_files를 참조하므로 두 테이블을 함께 정리한다.
    db.prepare(`DELETE FROM document_sections WHERE file_id IN (
      SELECT e.file_id FROM document_extractions e
      JOIN indexed_files f ON f.id = e.file_id
      WHERE f.ext NOT IN (${placeholders})${rootFilter}
    )`).run(...params);
    db.prepare(`DELETE FROM document_extractions WHERE file_id IN (
      SELECT e.file_id FROM document_extractions e
      JOIN indexed_files f ON f.id = e.file_id
      WHERE f.ext NOT IN (${placeholders})${rootFilter}
    )`).run(...params);
  });
  run();
}

export function saveExtractionOutcome(
  db: Database.Database,
  job: ExtractionJob,
  sha256: string,
  result: ExtractionResult,
): void {
  const run = db.transaction(() => {
    if (result.status === 'done') {
      db.prepare('DELETE FROM document_sections WHERE file_id = ?').run(job.fileId);
      const insert = db.prepare(`INSERT INTO document_sections
        (file_id, ordinal, kind, label, text, search_key, char_start, char_end)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
      let cursor = 0;
      for (const section of result.sections) {
        const text = section.text;
        const start = cursor;
        const end = start + text.length;
        insert.run(job.fileId, section.ordinal, section.kind, section.label, text, toSearchKey(text), start, end);
        cursor = end + 2;
      }
      db.prepare(`UPDATE document_extractions SET
        state = 'done', source_ext = ?, sha256 = ?, size = ?, mtime_ms = ?, text_length = ?, section_count = ?,
        parser = ?, parser_version = ?, error_code = NULL, error_message = NULL,
        completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
        WHERE file_id = ?`).run(
        job.ext,
        sha256,
        job.size,
        job.mtimeMs,
        result.sections.reduce((sum, section) => sum + section.text.length, 0),
        result.sections.length,
        result.parser,
        result.parserVersion,
        job.fileId,
      );
      return;
    }
    db.prepare('DELETE FROM document_sections WHERE file_id = ?').run(job.fileId);
    db.prepare(`UPDATE document_extractions SET
      state = ?, source_ext = ?, sha256 = ?, size = ?, mtime_ms = ?, text_length = 0, section_count = 0,
      parser = ?, parser_version = ?, error_code = ?, error_message = ?,
      completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE file_id = ?`).run(
      result.status,
      job.ext,
      sha256,
      job.size,
      job.mtimeMs,
      result.parser,
      result.parserVersion,
      result.errorCode ?? result.status.toUpperCase(),
      result.errorMessage ?? '본문을 추출하지 못했습니다.',
      job.fileId,
    );
  });
  run();
}

export function saveExtractionState(
  db: Database.Database,
  fileId: number,
  state: ExtractionStatus | 'cancelled' | 'timeout' | 'unavailable',
  message: string,
): void {
  const run = db.transaction(() => {
    db.prepare('DELETE FROM document_sections WHERE file_id = ?').run(fileId);
    db.prepare(`UPDATE document_extractions SET
      state = ?, source_ext = (SELECT ext FROM indexed_files WHERE id = ?), error_code = ?, error_message = ?, completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE file_id = ?`).run(state, fileId, state.toUpperCase(), message, fileId);
  });
  run();
}

/**
 * 하이드레이션 설정을 켰을 때 이전에 "온라인 전용/다운로드 실패"로 건너뛴 항목을
 * 다시 대기열에 넣는다. 성공적으로 추출된 본문/FTS는 건드리지 않는다.
 */
export function resetUnavailableExtractions(db: Database.Database, rootId?: string): number {
  const rootFilter = rootId ? ' AND f.root_id = ?' : '';
  const params = rootId ? [rootId] : [];
  return db.transaction(() => {
    const ids = db
      .prepare(
        `SELECT e.file_id FROM document_extractions e
         JOIN indexed_files f ON f.id = e.file_id
         WHERE e.state = 'unavailable' AND e.error_code IN (
           'ONLINE_ONLY', 'HYDRATION_FAILED', 'OFFLINE', 'SIGNED_OUT', 'PAUSED',
           'CHECK_FAILED', 'TIMEOUT', 'STILL_ONLINE_ONLY', 'FAILED'
         )${rootFilter}`,
      )
      .all(...params) as { file_id: number }[];
    const update = db.prepare(
      `UPDATE document_extractions SET state = 'pending', error_code = NULL, error_message = NULL,
       completed_at = NULL, attempts = 0 WHERE file_id = ?`,
    );
    for (const row of ids) update.run(row.file_id);
    return ids.length;
  })();
}

export function getExtractionStatus(db: Database.Database): ExtractionStatusSnapshot {
  const rows = db.prepare('SELECT state, COUNT(*) AS count FROM document_extractions GROUP BY state').all() as {
    state: string;
    count: number;
  }[];
  const count = (state: string) => rows.find((row) => row.state === state)?.count ?? 0;
  const latestErrors = db.prepare(`SELECT f.id AS fileId, f.name, e.state, e.error_message AS message
    FROM document_extractions e JOIN indexed_files f ON f.id = e.file_id
    WHERE e.state NOT IN ('pending', 'running', 'done')
    ORDER BY e.completed_at DESC, f.id DESC LIMIT 10`).all() as ExtractionStatusSnapshot['latestErrors'];
  return {
    total: rows.reduce((sum, row) => sum + row.count, 0),
    pending: count('pending') + count('running') + count('cancelled'),
    running: count('running'),
    done: count('done'),
    failed: rows.filter((row) => !['pending', 'running', 'done'].includes(row.state)).reduce((sum, row) => sum + row.count, 0),
    latestErrors,
  };
}

export type DocumentSearchItem = {
  fileId: number;
  sectionId: number;
  ordinal: number;
  kind: 'page' | 'slide' | 'section' | 'row';
  label: string;
  snippet: string;
  name: string;
  size: number;
  mtimeMs: number;
};

export type DocumentSearchResponse = {
  items: DocumentSearchItem[];
  totalCount: number;
  offset: number;
  limit: number;
  hasMore: boolean;
};

export function searchDocumentContent(
  db: Database.Database,
  rawQuery: string,
  options: { rootId?: string; limit?: number; offset?: number; tag?: string } = {},
): DocumentSearchResponse {
  const query = normalizeQuery(rawQuery);
  const limit = Math.min(Math.max(1, options.limit ?? 30), 50);
  const offset = Math.max(0, options.offset ?? 0);
  if (!query) return { items: [], totalCount: 0, offset, limit, hasMore: false };
  const rootFilter = options.rootId ? ' AND f.root_id = ?' : '';
  const tagFilter = options.tag ? ' AND EXISTS (SELECT 1 FROM file_tags t WHERE t.file_id = f.id AND t.tag_key = ?)' : '';
  const useFts = codePointLength(query) >= 3;
  const params: unknown[] = useFts ? [buildMatchPhrase(query)] : [query];
  if (options.rootId) params.push(options.rootId);
  if (options.tag) params.push(toSearchKey(options.tag));
  const match = useFts ? 'document_fts MATCH ?' : 'instr(s.search_key, ?) > 0';
  // OCR 섹션(source='ocr)은 document_ocr이 현재 파일 identity와 일치할 때만 검색한다.
  // 네이티브 섹션은 기존처럼 document_extractions identity 일치 조건을 사용한다.
  const where = `${match} AND f.status = 'ok'
    AND (
      (s.source = 'native' AND e.state = 'done' AND e.source_ext = f.ext AND e.size = f.size AND e.mtime_ms = f.mtime_ms)
      OR (s.source = 'ocr' AND o.state = 'done' AND o.size = f.size AND o.mtime_ms = f.mtime_ms AND o.sha256 IS NOT NULL)
    )${rootFilter}${tagFilter}`;
  const from = `document_fts
    JOIN document_sections s ON s.id = document_fts.rowid
    JOIN indexed_files f ON f.id = s.file_id
    LEFT JOIN document_extractions e ON e.file_id = s.file_id
    LEFT JOIN document_ocr o ON o.file_id = s.file_id`;
  const { rows, totalCount } = db.transaction(() => {
    const selected = db.prepare(`SELECT s.file_id AS fileId, s.id AS sectionId, s.ordinal, s.kind, s.label, s.text,
        f.name, f.size, f.mtime_ms AS mtimeMs, COUNT(*) OVER () AS totalCount
      FROM ${from} WHERE ${where}
      ORDER BY s.file_id ASC, s.ordinal ASC LIMIT ? OFFSET ?`).all([...params, limit, offset]) as (DocumentSearchItem & { text: string; totalCount: number })[];
    let count = selected[0]?.totalCount ?? 0;
    if (selected.length === 0 && offset > 0) {
      const row = db.prepare(`SELECT COUNT(*) AS count FROM ${from} WHERE ${where}`).get(params) as { count: number };
      count = row.count;
    }
    return { rows: selected, totalCount: count };
  })();
  return {
    items: rows.map((row) => ({
      fileId: row.fileId,
      sectionId: row.sectionId,
      ordinal: row.ordinal,
      kind: row.kind,
      label: row.label,
      snippet: row.text.slice(0, 240),
      name: row.name,
      size: row.size,
      mtimeMs: row.mtimeMs,
    })),
    totalCount,
    offset,
    limit,
    hasMore: offset + rows.length < totalCount,
  };
}

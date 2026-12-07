/**
 * 문서 뷰어/미리보기의 인증된 파일 접근 (GOAL-4-2).
 * Renderer에는 fileId 기반 메타데이터·제한 범위 바이트·추출 섹션만 제공한다.
 */
import { promises as fs } from 'node:fs';
import { isAbsolute } from 'node:path';
import type Database from 'better-sqlite3';
import type { Logger } from '../log';
import { isInsideRoot, toPathKey } from '../indexer/paths';
import { isOnlineOnlyFile, recheckFile, resolveIndexedFile, type ResolvedFile } from '../search/file-actions';
import { SUPPORTED_DOCUMENT_EXTS } from './extract';
import type { ViewerFileIdentity, ViewerOpenResponse, ViewerSection } from '../../shared/ipc';
import { UserFacingError } from '../db/errors';

const MAX_RANGE_BYTES = 1024 * 1024;
const SUPPORTED_VIEWER_EXTS = new Set<string>(SUPPORTED_DOCUMENT_EXTS);
/** 이미지 미리보기/OCR 대상 확장자 (뷰어에서 원본 바이트 범위 읽기만 허용) */
const SUPPORTED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.tiff', '.tif']);

type AuthorizedFile = {
  path: string;
  realPath: string;
  indexedSize: number;
  indexedMtimeMs: number;
  size: number;
  mtimeMs: number;
  dev: number;
  ino: number;
  references: number;
};

function changedDocumentError(): UserFacingError {
  return new UserFacingError('문서가 변경되었습니다. 인덱스가 갱신된 후 다시 열어 주세요.');
}

export function createDocumentViewer(deps: {
  getDb: () => Database.Database;
  confirmOnlineOnly: (fileName: string) => Promise<boolean>;
  logger: Logger;
}) {
  const { getDb, confirmOnlineOnly, logger } = deps;
  const authorized = new Map<number, AuthorizedFile>();

  async function open(fileId: number, expected?: ViewerFileIdentity): Promise<ViewerOpenResponse> {
    const db = getDb();
    const file = resolveIndexedFile(db, fileId);
    if (expected && (file.name !== expected.name || file.size !== expected.size || file.mtimeMs !== expected.mtimeMs)) {
      throw new UserFacingError('검색 후 문서가 변경되었습니다. 검색을 다시 실행해 주세요.');
    }
    const { path } = await recheckFile(db, file, logger);
    if (await isOnlineOnlyFile(path, undefined, { failClosed: true })) {
      const proceed = await confirmOnlineOnly(file.name);
      if (!proceed) {
        authorized.delete(fileId);
        return { status: 'online-only', fileId, name: file.name, ext: file.ext, size: file.size };
      }
    }

    const base = { fileId, name: file.name, ext: file.ext, size: file.size };
    if (!SUPPORTED_VIEWER_EXTS.has(file.ext) && !SUPPORTED_IMAGE_EXTS.has(file.ext)) {
      authorized.delete(fileId);
      return { ...base, status: 'unsupported' };
    }
    if (file.status !== 'ok') {
      authorized.delete(fileId);
      return { ...base, status: 'corrupt' };
    }

    const realPath = await fs.realpath(path);
    const handle = await fs.open(realPath, 'r');
    let stat: import('node:fs').Stats;
    try {
      stat = await handle.stat();
    } finally {
      await handle.close();
    }
    // 인덱서는 mtimeMs를 정수(ms)로 저장하므로 같은 정밀도로 비교한다.
    if (!stat.isFile() || stat.size !== file.size || Math.floor(stat.mtimeMs) !== file.mtimeMs) {
      authorized.delete(fileId);
      throw changedDocumentError();
    }

    const extraction = db.prepare('SELECT state FROM document_extractions WHERE file_id = ?').get(fileId) as { state: string } | undefined;
    // OCR이 완료된 스캔 PDF는 뷰어에서 정상 열기 가능 (원본 page ID 유지, 섹션은 source='ocr')
    const ocr = db.prepare('SELECT state, size, mtime_ms AS mtimeMs FROM document_ocr WHERE file_id = ?').get(fileId) as { state: string; size: number | null; mtimeMs: number | null } | undefined;
    const ocrDone = ocr?.state === 'done' && ocr.size === file.size && ocr.mtimeMs === file.mtimeMs;
    if (extraction?.state === 'encrypted' || extraction?.state === 'corrupt') {
      return { ...base, status: extraction.state };
    }

    // 스캔 PDF도 뷰어에서 열 수 있으므로(OCR 실행 버튼 제공) 최근 문서에 기록한다.
    // (읽기 권한 authorized는 아래 status 'ok' 경로에서만 부여한다)
    db.prepare(`INSERT INTO recent_documents (file_id, ordinal, opened_at)
      VALUES (?, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      ON CONFLICT(file_id) DO UPDATE SET opened_at = excluded.opened_at`).run(fileId);

    if (extraction?.state === 'scanned' && !ocrDone) {
      return { ...base, status: 'scanned' };
    }
    // PDF 뷰어는 64MB 본문 추출 제한과 독립적이다. 0바이트 PDF만 손상 상태로 표시한다.
    if (file.ext === '.pdf' && (extraction?.state === 'empty' || stat.size === 0)) {
      return { ...base, status: 'corrupt' };
    }

    authorized.set(fileId, {
      path,
      realPath,
      indexedSize: file.size,
      indexedMtimeMs: file.mtimeMs,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      dev: stat.dev,
      ino: stat.ino,
      references: (authorized.get(fileId)?.references ?? 0) + 1,
    });
    return { ...base, status: 'ok' };
  }

  async function openPath(rawPath: string): Promise<ViewerOpenResponse> {
    if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.length > 32_767) {
      throw new UserFacingError('경로가 올바르지 않습니다.');
    }
    if (!isAbsolute(rawPath)) throw new UserFacingError('절대 경로가 필요합니다.');
    const db = getDb();
    const rawKey = toPathKey(rawPath);
    const roots = db.prepare('SELECT id, path, path_key FROM indexed_roots').all() as { id: string; path: string; path_key: string }[];
    const candidates = roots.filter((root) => isInsideRoot(root.path_key, rawKey));
    // 루트 밖 경로는 realpath/UNC 조회 전에 거부한다.
    if (candidates.length === 0) {
      throw new UserFacingError('현재 인덱싱 루트 밖의 파일입니다. 먼저 상위 폴더를 인덱싱하세요.');
    }
    const realFile = await fs.realpath(rawPath);
    const realKey = toPathKey(realFile);
    let contained = false;
    for (const root of candidates) {
      const realRoot = await fs.realpath(root.path);
      if (isInsideRoot(toPathKey(realRoot), realKey)) {
        contained = true;
        break;
      }
    }
    if (!contained) throw new UserFacingError('인덱싱 루트의 실제 위치 밖 파일은 열 수 없습니다.');
    const rows = db.prepare('SELECT id, root_id AS rootId FROM indexed_files WHERE path_key = ? OR path_key = ?').all(rawKey, realKey) as { id: number; rootId: string }[];
    const rootIds = new Set(candidates.map((root) => root.id));
    const row = rows.find((entry) => rootIds.has(entry.rootId));
    if (!row) {
      throw new UserFacingError('인덱스에 없는 파일입니다. 상위 폴더를 먼저 인덱싱하세요.');
    }
    return open(row.id);
  }

  async function openAuthorized(fileId: number): Promise<{ approved: AuthorizedFile; current: ResolvedFile; handle: import('node:fs/promises').FileHandle }> {
    const approved = authorized.get(fileId);
    if (!approved) throw new UserFacingError('먼저 문서를 열어야 합니다.');
    const db = getDb();
    const current = resolveIndexedFile(db, fileId);
    const { path } = await recheckFile(db, current, logger);
    if (
      path !== approved.path ||
      current.size !== approved.indexedSize ||
      current.mtimeMs !== approved.indexedMtimeMs
    ) {
      authorized.delete(fileId);
      throw changedDocumentError();
    }

    // realpath/containment 재검사 후에도 바꿔치기될 수 있으므로 연 핸들의 identity를 다시 비교한다.
    const handle = await fs.open(approved.realPath, 'r');
    try {
      const stat = await handle.stat();
      if (
        !stat.isFile() ||
        stat.size !== approved.size ||
        stat.mtimeMs !== approved.mtimeMs ||
        stat.dev !== approved.dev ||
        stat.ino !== approved.ino
      ) {
        authorized.delete(fileId);
        throw changedDocumentError();
      }
      return { approved, current, handle };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  async function readRange(fileId: number, start: number, end: number): Promise<Uint8Array> {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end - start > MAX_RANGE_BYTES) {
      throw new UserFacingError('읽기 범위가 올바르지 않습니다.');
    }
    const { current, handle } = await openAuthorized(fileId);
    try {
      const length = Math.min(end - start, Math.max(0, current.size - start));
      if (length === 0) return new Uint8Array();
      const bytes = new Uint8Array(length);
      const { bytesRead } = await handle.read(bytes, 0, length, start);
      return bytesRead === length ? bytes : bytes.slice(0, bytesRead);
    } finally {
      await handle.close();
    }
  }

  async function getSections(fileId: number, offset: number, limit: number, anchorId?: number): Promise<{ items: ViewerSection[]; totalCount: number; offset: number }> {
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(limit) || offset < 0 || limit < 1 || limit > 100) {
      throw new UserFacingError('섹션 범위가 올바르지 않습니다.');
    }
    const { current, handle } = await openAuthorized(fileId);
    await handle.close();
    const db = getDb();
    const extraction = db.prepare("SELECT state, source_ext, size, mtime_ms AS mtimeMs FROM document_extractions WHERE file_id = ?").get(fileId) as { state: string; source_ext: string; size: number | null; mtimeMs: number | null } | undefined;
    const ocr = db.prepare("SELECT state, size, mtime_ms AS mtimeMs FROM document_ocr WHERE file_id = ?").get(fileId) as { state: string; size: number | null; mtimeMs: number | null } | undefined;
    const extractionOk = extraction?.state === 'done' && extraction.source_ext === current.ext && extraction.size === current.size && extraction.mtimeMs === current.mtimeMs;
    const ocrOk = ocr?.state === 'done' && ocr.size === current.size && ocr.mtimeMs === current.mtimeMs;
    if (!extractionOk && !ocrOk) {
      return { items: [], totalCount: 0, offset: 0 };
    }
    let effectiveOffset = offset;
    if (anchorId !== undefined) {
      const anchor = db.prepare(`SELECT COUNT(*) AS count FROM document_sections
        WHERE file_id = ? AND ordinal < (SELECT ordinal FROM document_sections WHERE id = ? AND file_id = ?)`).get(fileId, anchorId, fileId) as { count: number };
      const exists = db.prepare('SELECT 1 AS found FROM document_sections WHERE id = ? AND file_id = ?').get(anchorId, fileId);
      if (!exists) throw new UserFacingError('문서 위치가 변경되었습니다. 검색을 다시 실행해 주세요.');
      effectiveOffset = Math.floor(anchor.count / limit) * limit;
    }
    const total = db.prepare('SELECT COUNT(*) AS count FROM document_sections WHERE file_id = ?').get(fileId) as { count: number };
    const rows = db.prepare(`SELECT id, ordinal, kind, label, substr(text, 1, 65537) AS text
      FROM document_sections WHERE file_id = ? ORDER BY ordinal ASC LIMIT ? OFFSET ?`).all(fileId, limit, effectiveOffset) as ViewerSection[];
    return { items: rows, totalCount: total.count, offset: effectiveOffset };
  }

  function recent() {
    return getDb().prepare(`SELECT f.id AS fileId, f.name, f.ext, r.ordinal, r.opened_at AS openedAt
      FROM recent_documents r JOIN indexed_files f ON f.id = r.file_id
      ORDER BY r.opened_at DESC, f.id DESC LIMIT 12`).all() as { fileId: number; name: string; ext: string; ordinal: number; openedAt: string }[];
  }

  function close(fileId: number, ordinal?: number): void {
    if (ordinal !== undefined && authorized.has(fileId)) {
      if (!Number.isSafeInteger(ordinal) || ordinal < 1 || ordinal > 1_000_000) {
        throw new UserFacingError('문서 위치가 올바르지 않습니다.');
      }
      getDb().prepare('UPDATE recent_documents SET ordinal = ? WHERE file_id = ?').run(ordinal, fileId);
    }
    const approved = authorized.get(fileId);
    if (approved && approved.references > 1) {
      approved.references -= 1;
    } else {
      authorized.delete(fileId);
    }
  }

  return { open, openPath, readRange, getSections, recent, close, dispose: () => authorized.clear() };
}

export type DocumentViewer = ReturnType<typeof createDocumentViewer>;

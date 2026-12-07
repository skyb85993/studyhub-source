/**
 * 검색 결과 파일 액션: 열기 / 폴더에서 보기 / 경로 복사 (GOAL-3-2).
 *
 * 안전 규칙 (SPEC-SEC, 인증된 루트 모델):
 * - 인덱스 id → 현재 인덱싱된 루트 조인으로만 경로를 해석한다. 임의 경로 IPC는 없다.
 * - 경로 키(대소문자 무시) containment 재확인 + realpath 재확인으로 점션/심볼릭 링크 탈출을 막는다.
 * - 파일 내용은 절대 읽지 않는다 (lstat만). 온라인 전용(클라우드 자리표) 파일은
 *   사용자가 명시적으로 열기를 요청했을 때만, 경고 후 진행한다. 인덱싱/검색/미리보기는 하이드레이션을 유발하지 않는다.
 * - 인덱스에만 있고 디스크에 없는(stale) 파일은 액션 시점에 인덱스에서 제거한다.
 */
import { promises as fs } from 'node:fs';
import type Database from 'better-sqlite3';
import type { Logger } from '../log';
import { isInsideRoot, toPathKey } from '../indexer/paths';
import { deleteFileByPath } from '../indexer/store';
import { UserFacingError } from '../db/errors';
import type { FileActionResponse } from '../../shared/ipc';

import { readCloudFileState } from '../onedrive/attributes';

export type ResolvedFile = {
  id: number;
  rootId: string;
  path: string;
  name: string;
  rootPath: string;
  rootPathKey: string;
  ext: string;
  size: number;
  mtimeMs: number;
  status: 'ok' | 'error';
};

type FileRow = ResolvedFile;

/** 파일 id를 인덱스+현재 루트에서 해석한다. 없으면 UserFacingError. */
export function resolveIndexedFile(db: Database.Database, fileId: number): ResolvedFile {
  const row = db
    .prepare(
      `SELECT f.id, f.root_id AS rootId, f.path, f.name, f.ext, f.size, f.mtime_ms AS mtimeMs, f.status,
              r.path AS rootPath, r.path_key AS rootPathKey
       FROM indexed_files f
       JOIN indexed_roots r ON r.id = f.root_id
       WHERE f.id = ?`,
    )
    .get(fileId) as FileRow | undefined;
  if (!row) {
    throw new UserFacingError('파일을 찾을 수 없습니다. 인덱스에서 이미 제거되었을 수 있습니다.');
  }
  return row;
}

/** path_key(소문자) 기준 containment — indexed root 내부에 있는지 확인한다. */
function assertContained(file: FileRow): void {
  const childKey = toPathKey(file.path);
  if (!isInsideRoot(file.rootPathKey, childKey)) {
    throw new UserFacingError('인덱스된 폴더 밖의 파일은 열 수 없습니다.');
  }
}

/**
 * 디스크 상태를 재확인한다 (내용 읽기 없음).
 * - lstat 실패(ENOENT): stale 인덱스 항목 → 인덱스에서 제거하고 UserFacingError
 * - realpath 기준 루트 이탈(점션 포함): 거부
 */
export async function recheckFile(
  db: Database.Database,
  file: FileRow,
  logger: Logger,
): Promise<{ path: string }> {
  assertContained(file);
  let stat: import('node:fs').Stats;
  try {
    stat = await fs.lstat(file.path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      // 파일이 사라졌다. 파생 데이터인 인덱스 항목을 정리한다.
      try {
        deleteFileByPath(db, file.rootId, file.path);
      } catch (cleanupError) {
        logger.warn('STALE_INDEX_CLEANUP_FAILED', String(cleanupError));
      }
      throw new UserFacingError('파일을 찾을 수 없습니다. 인덱스에서 제거했습니다.');
    }
    throw new UserFacingError('파일 정보를 읽을 수 없습니다. 잠시 후 다시 시도해 주세요.');
  }
  if (!stat.isFile()) {
    throw new UserFacingError('폴더나 특수 파일은 열 수 없습니다.');
  }
  // realpath 재확인 — 점션/심볼릭 링크로 루트 밖을 가리키는 경우를 차단한다.
  try {
    const [realFile, realRoot] = await Promise.all([fs.realpath(file.path), fs.realpath(file.rootPath)]);
    if (!isInsideRoot(toPathKey(realRoot), toPathKey(realFile))) {
      throw new UserFacingError('인덱스된 폴더의 실제 위치 밖을 가리키는 파일은 열 수 없습니다.');
    }
  } catch (error) {
    if (error instanceof UserFacingError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      try {
        deleteFileByPath(db, file.rootId, file.path);
      } catch (cleanupError) {
        logger.warn('STALE_INDEX_CLEANUP_FAILED', String(cleanupError));
      }
      throw new UserFacingError('파일을 찾을 수 없습니다. 인덱스에서 제거했습니다.');
    }
    // 판별 불가: 열기를 막고 로그만 남긴다 (fail-closed).
    logger.warn('REALPATH_CHECK_FAILED', String(error), { rootId: file.rootId });
    throw new UserFacingError('파일의 실제 위치를 확인할 수 없어 열 수 없습니다.');
  }
  return { path: file.path };
}

/**
 * 온라인 전용(클라우드 자리표) 파일인지 Win32 특성 비트마스크로 판별한다.
 * 단순 reparse point(점션/심볼릭 링크)는 자리표가 아니며, PowerShell이 숫자를
 * 반환하는 OneDrive 환경에서도 정확히 판별한다. 내용은 읽지 않는다.
 */
export async function isOnlineOnlyFile(
  path: string,
  logger?: Logger,
  options?: { failClosed?: boolean },
): Promise<boolean> {
  const { state } = await readCloudFileState(path);
  if (state === 'unknown') {
    logger?.warn('ONLINE_ONLY_CHECK_FAILED', `클라우드 상태 확인 실패: ${path}`);
    // 자동 추출(failClosed)에서는 확인 불가 파일을 온라인 전용으로 간주해 읽지 않는다.
    return options?.failClosed === true;
  }
  return state === 'online-only';
}

export type FileActionDeps = {
  getDb: () => Database.Database;
  logger: Logger;
  openPath: (path: string) => Promise<string>;
  showItemInFolder: (path: string) => void;
  writeClipboard: (text: string) => void;
  /** 온라인 전용 파일 열기 경고 다이얼로그. true=진행 */
  confirmOnlineOnly: (fileName: string) => Promise<boolean>;
};

export function createFileActions(deps: FileActionDeps) {
  const { getDb, logger, openPath, showItemInFolder, writeClipboard, confirmOnlineOnly } = deps;

  async function prepare(fileId: number): Promise<{ path: string; file: FileRow }> {
    const db = getDb();
    const file = resolveIndexedFile(db, fileId);
    const { path } = await recheckFile(db, file, logger);
    return { path, file };
  }

  return {
    async open(fileId: number): Promise<FileActionResponse> {
      const { path, file } = await prepare(fileId);
      if (await isOnlineOnlyFile(path, logger, { failClosed: true })) {
        const proceed = await confirmOnlineOnly(file.name);
        if (!proceed) {
          return { ok: false, reason: '사용자가 취소했습니다.' };
        }
      }
      const failure = await openPath(path);
      return failure === ''
        ? { ok: true }
        : { ok: false, reason: '파일을 열지 못했습니다. 연결된 앱을 확인해 주세요.' };
    },
    async reveal(fileId: number): Promise<FileActionResponse> {
      const { path } = await prepare(fileId);
      showItemInFolder(path);
      return { ok: true };
    },
    async copyPath(fileId: number): Promise<FileActionResponse> {
      const { path } = await prepare(fileId);
      writeClipboard(path);
      return { ok: true };
    },
  };
}

/**
 * 인덱싱 작업 관리자 (메인 프로세스). GOAL-3-1.
 * - 동시에 하나의 스캔만 실행 (스캔 큐는 루트 목록에서 순차 처리)
 * - 스캔은 utilityProcess에서 수행 (메인/UI 비블로킹, AGENTS.md 워커 규칙)
 * - 파일 변경 감지(watch)는 메인에서 fs.watch(recursive)로 처리, 이벤트는 경로별 디바운스
 * - 취소/중단돼도 기록된 항목은 유지한다
 */
import { utilityProcess, type UtilityProcess } from 'electron';
import { join, basename } from 'node:path';
import { watch, type FSWatcher } from 'node:fs';
import { promises as fs } from 'node:fs';
import type Database from 'better-sqlite3';
import type { Logger } from '../log';
import {
  addRoot,
  getRoot,
  listRoots,
  markRootStatus,
  markInterruptedRoots,
  removeRoot,
  clearRootFiles,
  finishRootScan,
  refreshRootStats,
  upsertFileFromStat,
  deleteFileByPath,
  deleteFilesUnderPath,
  type IndexedRoot,
} from './store';
import { shouldSkipDirName, shouldSkipFileName } from './exclusions';
import { validateRootPath } from './paths';

export type IndexJobSnapshot = {
  status: 'idle' | 'scanning' | 'paused' | 'cancelling';
  rootId: string | null;
  processedFiles: number;
  totalBytes: number;
  filesPerSecond: number;
  errorCount: number;
  skippedCount: number;
};

export type IndexingService = {
  /** 루트 추가+스캔 시작 (폴더 선택 다이얼로그는 main/index.ts가 처리) */
  addAndScan(rawPath: string): Promise<{ ok: true; root: IndexedRoot } | { ok: false; reason: string }>;
  listRoots(): IndexedRoot[];
  removeRoot(rootId: string): boolean;
  rescanRoot(rootId: string): boolean;
  pause(): void;
  resume(): void;
  cancel(): void;
  getStatus(): IndexJobSnapshot;
  /** 시작 시 정리 + watch 복구. whenReady에서 1회 호출 */
  start(): void;
  /** 종료 시 — 워커 취소 + watch 정리 */
  dispose(): void;
};

type WorkerMessage =
  | { type: 'progress'; rootId: string; processedFiles: number; totalBytes: number; errorCount: number; skippedCount: number; filesPerSecond: number }
  | { type: 'done'; rootId: string; result: { status: 'done' | 'cancelled'; processedFiles: number; totalBytes: number; errorCount: number; skippedCount: number } }
  | { type: 'fatal'; message: string };

const PROGRESS_THROTTLE_MS = 200;

export function createIndexingService(deps: {
  getDb: () => Database.Database;
  getDbPath: () => string;
  logger: Logger;
  /** 진행 상태를 렌더러에 푸시할 때 호출 */
  onProgress: (snapshot: IndexJobSnapshot) => void;
  /** 인덱스된 파일이 추가/수정/삭제된 후 호출 (본문 추출 큐 연동) */
  onFilesChanged?: (rootId: string) => void;
  /** 루트가 제거된 후 호출 (해당 추출 큐 폐기) */
  onRootRemoved?: (rootId: string) => void;
  currentDir: string;
}): IndexingService {
  const { getDb, getDbPath, logger, onProgress, onFilesChanged, onRootRemoved, currentDir } = deps;
  let worker: UtilityProcess | null = null;
  let activeRootId: string | null = null;
  const pendingScans: string[] = [];
  // before-quit 시 진행 중인 watch 콜백이 DB를 건드리지 않도록 차단한다
  let disposed = false;
  let state: IndexJobSnapshot = {
    status: 'idle',
    rootId: null,
    processedFiles: 0,
    totalBytes: 0,
    filesPerSecond: 0,
    errorCount: 0,
    skippedCount: 0,
  };
  let lastEmit = 0;
  const watchers = new Map<string, FSWatcher>();
  const watchTimers = new Map<string, NodeJS.Timeout>();

  const emit = (force = false) => {
    const now = Date.now();
    if (!force && now - lastEmit < PROGRESS_THROTTLE_MS) return;
    lastEmit = now;
    onProgress({ ...state });
  };

  const setState = (patch: Partial<IndexJobSnapshot>) => {
    state = { ...state, ...patch };
    emit();
  };

  const notifyFilesChanged = (rootId: string) => {
    try {
      onFilesChanged?.(rootId);
    } catch (error) {
      logger.warn('INDEX_FILES_CHANGED_HOOK_FAILED', String(error), { rootId });
    }
  };

  const notifyRootRemoved = (rootId: string) => {
    try {
      onRootRemoved?.(rootId);
    } catch (error) {
      logger.warn('INDEX_ROOT_REMOVED_HOOK_FAILED', String(error), { rootId });
    }
  };

  const spawnWorker = () => {
    if (worker) return worker;
    const entry = join(currentDir, 'indexer-worker.js');
    worker = utilityProcess.fork(entry, [], { serviceName: 'studyhub-indexer' });
    worker.on('message', (raw: unknown) => {
      const msg = raw as WorkerMessage;
      if (msg.type === 'progress' && msg.rootId === activeRootId) {
        state = {
          ...state,
          processedFiles: msg.processedFiles,
          totalBytes: msg.totalBytes,
          filesPerSecond: msg.filesPerSecond,
          errorCount: msg.errorCount,
          skippedCount: msg.skippedCount,
        };
        emit();
        return;
      }
      if (msg.type === 'done' && msg.rootId === activeRootId) {
        const wasCancelled = msg.result.status === 'cancelled';
        const rootId = activeRootId;
        try {
          finishRootScan(getDb(), rootId, 'idle', msg.result.skippedCount, !wasCancelled);
        } catch (error) {
          logger.warn('INDEX_FINISH_FAILED', String(error));
        }
        logger.info(wasCancelled ? 'INDEX_CANCELLED' : 'INDEX_DONE', `인덱싱 완료 (${msg.result.processedFiles}개 파일)`, {
          rootId,
        });
        notifyFilesChanged(rootId);
        teardownWorker();
        state = {
          status: 'idle',
          rootId: null,
          processedFiles: msg.result.processedFiles,
          totalBytes: msg.result.totalBytes,
          filesPerSecond: 0,
          errorCount: msg.result.errorCount,
          skippedCount: msg.result.skippedCount,
        };
        emit(true);
        // 대기 중인 루트가 있으면 이어서 실행
        const next = pendingScans.shift();
        if (next) startScan(next);
        return;
      }
      if (msg.type === 'fatal') {
        logger.error('INDEX_FATAL', msg.message);
        const rootId = activeRootId;
        if (rootId) {
          try {
            markRootStatus(getDb(), rootId, 'interrupted');
          } catch {
            // DB가 닫힌 경우 무시
          }
        }
        teardownWorker();
        state = { ...state, status: 'idle', rootId: null };
        emit(true);
        const next = pendingScans.shift();
        if (next) startScan(next);
      }
    });
    worker.on('exit', (code) => {
      if (worker) {
        worker = null;
        if (activeRootId && state.status !== 'idle') {
          // done/fatal 메시지 없이 워커가 종료됨 = 비정상 종료
          logger.error('INDEX_WORKER_EXIT', `인덱서 워커 비정상 종료 (code=${code})`);
          try {
            markRootStatus(getDb(), activeRootId, 'interrupted');
          } catch {
            // 무시
          }
          state = { ...state, status: 'idle', rootId: null };
          emit(true);
          const next = pendingScans.shift();
          if (next) startScan(next);
        }
      }
    });
    return worker;
  };

  const teardownWorker = () => {
    const w = worker;
    worker = null;
    activeRootId = null;
    if (w) {
      try {
        w.kill();
      } catch {
        // 이미 종료된 경우 무시
      }
    }
  };

  const startScan = (rootId: string): boolean => {
    if (activeRootId) {
      // 이미 다른 루트를 스캔 중이면 대기열에 넣는다
      if (!pendingScans.includes(rootId)) pendingScans.push(rootId);
      return true;
    }
    const db = getDb();
    const root = getRoot(db, rootId);
    if (!root) return false;
    activeRootId = rootId;
    state = {
      status: 'scanning',
      rootId,
      processedFiles: 0,
      totalBytes: 0,
      filesPerSecond: 0,
      errorCount: 0,
      skippedCount: 0,
    };
    markRootStatus(db, rootId, 'scanning');
    logger.info('INDEX_START', '인덱싱 시작', { rootId });
    spawnWorker().postMessage({ type: 'scan', rootId, rootPath: root.path, dbPath: getDbPath() });
    emit(true);
    return true;
  };

  const handleWatchEvent = (root: IndexedRoot, filename: string | null) => {
    if (!filename) return;
    if (disposed) return;
    const name = basename(filename);
    if (shouldSkipFileName(name)) return;
    // 제외 디렉터리 세그먼트가 포함되면 무시
    const segments = filename.split(/[\\/]+/);
    if (segments.some((s) => shouldSkipDirName(s))) return;

    const key = `${root.id}:${filename}`;
    const existing = watchTimers.get(key);
    if (existing) clearTimeout(existing);
    watchTimers.set(
      key,
      setTimeout(() => {
        watchTimers.delete(key);
        if (disposed) return;
        void (async () => {
          const db = getDb();
          const fullPath = join(root.path, filename);
          try {
            // lstat은 윈도우에서 파일이 방금 생성되어 AV/인덱서가 잠시 잠그면
            // EPERM/EBUSY로 실패할 수 있다. 삭제 판단은 ENOENT일 때만, 그 외는 재시도.
            let stat: import('node:fs').Stats | null = null;
            let lastError: unknown = null;
            for (let attempt = 0; attempt < 4; attempt += 1) {
              try {
                stat = await fs.lstat(fullPath);
                break;
              } catch (error) {
                lastError = error;
                const code = (error as NodeJS.ErrnoException).code;
                if (code === 'ENOENT') break; // 확정: 파일 없음
                if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 120));
              }
            }
            if (disposed) return;
            if (stat) {
              if (stat.isFile()) {
                upsertFileFromStat(db, root.id, fullPath, {
                  size: stat.size,
                  mtimeMs: stat.mtimeMs,
                });
                refreshRootStats(db, root.id);
                notifyFilesChanged(root.id);
                return;
              }
              if (stat.isDirectory()) {
                // 새 디렉터리 생성/이름 변경: 개별 파일 이벤트가 따라온다
                return;
              }
              return;
            }
            const code = (lastError as NodeJS.ErrnoException | null)?.code;
            if (String(code) !== 'ENOENT') {
              // 일시적 오류는 삭제가 아니다 — 로그만 남긴다 (원인 추적용)
              logger.warn('WATCH_STAT_FAILED', String(lastError), { rootId: root.id });
              return;
            }
            // 파일 없음이 확정된 경우에만 인덱스에서 제거
            if (disposed) return;
            deleteFileByPath(db, root.id, fullPath);
            deleteFilesUnderPath(db, root.id, fullPath);
            refreshRootStats(db, root.id);
            notifyFilesChanged(root.id);
            return;
          } catch (error) {
            logger.warn('WATCH_EVENT_FAILED', String(error), { rootId: root.id });
          }
        })().catch((error) => logger.warn('WATCH_EVENT_FAILED', String(error)));
      }, 250),
    );
  };

  const startWatcherForRoot = (root: IndexedRoot) => {
    if (watchers.has(root.id)) return;
    try {
      const watcher = watch(root.path, { recursive: true }, (_event, filename) =>
        handleWatchEvent(root, filename),
      );
      watcher.on('error', (error) => {
        logger.error('WATCH_ERROR', `파일 감지 오류: ${String(error)}`, { rootId: root.id });
        try {
          watcher.close();
        } catch {
          // 무시
        }
        watchers.delete(root.id);
      });
      watchers.set(root.id, watcher);
    } catch (error) {
      // watch 실패(EMFILE 등)는 인덱스 자체를 막지 않는다
      logger.warn('WATCH_UNAVAILABLE', `파일 감지를 시작할 수 없습니다: ${String(error)}`, {
        rootId: root.id,
      });
    }
  };

  const startWatchers = () => {
    for (const root of listRoots(getDb())) {
      startWatcherForRoot(root);
    }
  };

  return {
    async addAndScan(rawPath) {
      const validation = validateRootPath(rawPath);
      if (!validation.ok) {
        return { ok: false as const, reason: validation.reason };
      }
      const db = getDb();
      const displayName = basename(validation.path) || validation.path;
      let root: IndexedRoot;
      try {
        root = addRoot(db, validation.path, displayName);
      } catch (error) {
        const message = String(error instanceof Error ? error.message : error);
        if (message.includes('UNIQUE')) {
          return { ok: false as const, reason: '이미 추가된 폴더입니다.' };
        }
        return { ok: false as const, reason: '폴더를 추가하지 못했습니다.' };
      }
      startWatcherForRoot(root);
      startScan(root.id);
      return { ok: true as const, root };
    },
    listRoots() {
      return listRoots(getDb());
    },
    removeRoot(rootId) {
      const watcher = watchers.get(rootId);
      if (watcher) {
        try {
          watcher.close();
        } catch {
          // 무시
        }
        watchers.delete(rootId);
      }
      for (const [key, timer] of watchTimers) {
        if (key.startsWith(`${rootId}:`)) {
          clearTimeout(timer);
          watchTimers.delete(key);
        }
      }
      const removed = removeRoot(getDb(), rootId);
      if (removed) notifyRootRemoved(rootId);
      return removed;
    },
    rescanRoot(rootId) {
      const db = getDb();
      const root = getRoot(db, rootId);
      if (!root || activeRootId) return false;
      clearRootFiles(db, rootId);
      notifyFilesChanged(rootId);
      startScan(rootId);
      return true;
    },
    pause() {
      if (state.status !== 'scanning' || !worker) return;
      worker.postMessage({ type: 'pause' });
      setState({ status: 'paused' });
      if (activeRootId) markRootStatus(getDb(), activeRootId, 'paused');
    },
    resume() {
      if (state.status !== 'paused' || !worker) return;
      worker.postMessage({ type: 'resume' });
      setState({ status: 'scanning' });
      if (activeRootId) markRootStatus(getDb(), activeRootId, 'scanning');
    },
    cancel() {
      if (!worker || (state.status !== 'scanning' && state.status !== 'paused')) return;
      worker.postMessage({ type: 'cancel' });
      setState({ status: 'cancelling' });
    },
    getStatus() {
      return { ...state };
    },
    start() {
      const db = getDb();
      const interrupted = markInterruptedRoots(db);
      if (interrupted > 0) {
        logger.warn('INDEX_INTERRUPTED', `비정상 종료로 중단된 인덱싱 ${interrupted}건을 감지했습니다.`);
      }
      startWatchers();
    },
    dispose() {
      disposed = true;
      if (worker) {
        worker.postMessage({ type: 'cancel' });
        worker = null;
      }
      for (const watcher of watchers.values()) {
        try {
          watcher.close();
        } catch {
          // 무시
        }
      }
      watchers.clear();
      for (const timer of watchTimers.values()) {
        clearTimeout(timer);
      }
      watchTimers.clear();
    },
  };
}

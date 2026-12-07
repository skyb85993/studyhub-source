/**
 * 파일시스템 메타데이터 스캐너 (SPEC-SEARCH-004/012).
 * - 반복적(재귀 없는) 디렉터리 순회 + 제한된 병렬 lstat
 * - 배치 트랜잭션 쓰기, 진행률 콜백, 일시정지/재개/취소 플래그
 * - 파일 내용은 절대 읽지 않는다. 재파스 포인트(심볼릭 링크/점션)는 건너뛴다.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { shouldSkipBySize, shouldSkipDirName, shouldSkipFileName } from './exclusions';
import { insertFileBatch, refreshRootStats, type IndexedFileRow } from './store';
import { splitFileName, toPathKey } from './paths';

export type ScanProgress = {
  processedFiles: number;
  totalBytes: number;
  errorCount: number;
  skippedCount: number;
  filesPerSecond: number;
};

export type ScanControl = {
  isPaused?: () => boolean;
  isCancelled?: () => boolean;
};

export type ScanResult = {
  status: 'done' | 'paused' | 'cancelled';
  processedFiles: number;
  totalBytes: number;
  errorCount: number;
  skippedCount: number;
};

const LSTAT_CONCURRENCY = 32;
const DB_BATCH = 250;
const PROGRESS_INTERVAL_MS = 150;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * rootPath 아래를 순회하며 메타데이터를 DB에 기록한다.
 * 일시정지 시 대기 상태로 머물며 재개를 기다린다 (큐는 메모리에 유지).
 * 취소/중단돼도 이미 기록된 항목은 지우지 않는다 (SPEC-SEARCH-004).
 */
export async function scanRoot(options: {
  db: Database.Database;
  rootId: string;
  rootPath: string;
  control?: ScanControl;
  onProgress?: (progress: ScanProgress) => void;
  /** 테스트 전용: 순회 순서 결정성을 위한 정렬 여부 (기본 true) */
  sorted?: boolean;
}): Promise<ScanResult> {
  const { db, rootId, rootPath, onProgress } = options;
  const control = options.control ?? {};
  const sorted = options.sorted ?? true;

  let processedFiles = 0;
  let totalBytes = 0;
  let errorCount = 0;
  let skippedCount = 0;
  let batch: IndexedFileRow[] = [];
  const startTime = Date.now();
  let lastProgressAt = 0;

  const flush = () => {
    if (batch.length === 0) return;
    insertFileBatch(db, rootId, batch);
    batch = [];
  };

  const maybeProgress = (force = false) => {
    const now = Date.now();
    if (!force && now - lastProgressAt < PROGRESS_INTERVAL_MS) return;
    lastProgressAt = now;
    const elapsed = Math.max(1, now - startTime) / 1000;
    onProgress?.({
      processedFiles,
      totalBytes,
      errorCount,
      skippedCount,
      filesPerSecond: Math.round(processedFiles / elapsed),
    });
  };

  const waitWhilePaused = async (): Promise<'resumed' | 'cancelled'> => {
    while (control.isPaused?.()) {
      if (control.isCancelled?.()) return 'cancelled';
      await sleep(100);
    }
    return control.isCancelled?.() ? 'cancelled' : 'resumed';
  };

  // 반복적 순회 — 디렉터리 큐
  const queue: string[] = [rootPath];
  let cancelled = false;

  outer: while (queue.length > 0) {
    if (control.isCancelled?.()) {
      cancelled = true;
      break;
    }
    if (control.isPaused?.()) {
      const outcome = await waitWhilePaused();
      if (outcome === 'cancelled') {
        cancelled = true;
        break;
      }
      continue;
    }

    const dir = queue.pop() as string;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      // 읽을 수 없는 디렉터리: 오류로 기록하고 건너뜀
      errorCount += 1;
      const name = dir.split(/[\\/]/).pop() || dir;
      batch.push({
        path: dir,
        name,
        size: 0,
        mtimeMs: Date.now(),
        status: 'error',
        error: '폴더를 읽을 수 없습니다.',
      });
      if (batch.length >= DB_BATCH) flush();
      continue;
    }
    if (sorted) {
      entries.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    }

    // 파일만 모아 lstat 병렬 처리, 디렉터리는 즉시 큐에 넣는다
    const fileEntries = [];
    for (const entry of entries) {
      const name = entry.name;
      if (entry.isSymbolicLink() || (entry.isDirectory() === false && entry.isFile() === false)) {
        // 재파스 포인트 + 특수 파일(소켓/장치 등) 건너뜀
        if (entry.isSymbolicLink()) skippedCount += 1;
        continue;
      }
      if (entry.isDirectory()) {
        if (shouldSkipDirName(name)) {
          skippedCount += 1;
          continue;
        }
        queue.push(join(dir, name));
        continue;
      }
      if (shouldSkipFileName(name)) {
        skippedCount += 1;
        continue;
      }
      fileEntries.push(entry);
    }

    // 제한된 병렬 lstat
    for (let i = 0; i < fileEntries.length; i += LSTAT_CONCURRENCY) {
      if (control.isCancelled?.()) {
        cancelled = true;
        break outer;
      }
      const slice = fileEntries.slice(i, i + LSTAT_CONCURRENCY);
      const stats = await Promise.allSettled(
        slice.map((entry) => fs.lstat(join(dir, entry.name))),
      );
      for (let j = 0; j < slice.length; j++) {
        const entry = slice[j];
        const fullPath = join(dir, entry.name);
        const statResult = stats[j];
        if (statResult.status === 'rejected') {
          errorCount += 1;
          batch.push({
            path: fullPath,
            name: entry.name,
            size: 0,
            mtimeMs: Date.now(),
            status: 'error',
            error: '파일 정보를 읽을 수 없습니다.',
          });
        } else {
          const stat = statResult.value;
          if (shouldSkipBySize(stat.size)) {
            skippedCount += 1;
            continue;
          }
          totalBytes += stat.size;
          processedFiles += 1;
          batch.push({
            path: fullPath,
            name: entry.name,
            size: stat.size,
            mtimeMs: Math.floor(stat.mtimeMs),
            status: 'ok',
          });
        }
        if (batch.length >= DB_BATCH) flush();
        maybeProgress();
        // 10개마다 강제 콜백 (취소/일시정지 반응성 확보)
        if (processedFiles > 0 && processedFiles % 10 === 0) maybeProgress(true);
      }
    }
  }

  flush();
  refreshRootStats(db, rootId);
  maybeProgress(true);

  const status: ScanResult['status'] = cancelled ? 'cancelled' : 'done';
  return { status, processedFiles, totalBytes, errorCount, skippedCount };
}

/** path_key 생성은 store 계층이 담당 (WAL 병렬 접근을 위해 순수 함수) */
export { toPathKey, splitFileName };

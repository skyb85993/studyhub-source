/** 문서 본문 추출 큐 (GOAL-4-1). 동시 1개 utilityProcess, 파일당 30초 상한, 취소/재시작/stale 폐기. */
import { utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { Logger } from '../log';
import {
  getExtractionAttempts,
  getExtractionJob,
  getExtractionStatus,
  listPendingExtractionJobs,
  markExtractionInterrupted,
  markExtractionRunning,
  purgeUnsupportedExtractions,
  resetUnavailableExtractions,
  saveExtractionOutcome,
  saveExtractionState,
  type ExtractionJob,
  type ExtractionStatusSnapshot,
} from './store';
import type { ExtractionResult } from './extract';

const WORKER_TIMEOUT_MS = 30_000;
/** 하이드레이션은 네트워크 대기 시간이 길 수 있으므로 별도 상한을 둔다. */
const HYDRATION_WORKER_TIMEOUT_MS = 90_000;
const CANCEL_KILL_MS = 2_000;
/** 재시도는 최대 3회 시도(최초 포함)로 제한한다. */
const MAX_HYDRATION_ATTEMPTS = 3;
const HYDRATION_RETRY_CODES = new Set([
  'HYDRATION_FAILED', 'OFFLINE', 'SIGNED_OUT', 'PAUSED', 'CHECK_FAILED',
  'TIMEOUT', 'STILL_ONLINE_ONLY', 'FAILED',
]);

export type DocumentExtractionStatus = ExtractionStatusSnapshot & { activeFileId: number | null };

export type ExtractionWorker = Pick<UtilityProcess, 'postMessage' | 'on' | 'kill'>;

export type DocumentExtractionService = {
  start(): void;
  scheduleRoot(rootId?: string): void;
  /** 하이드레이션 동의 후 이전 실패 건을 다시 대기열에 넣는다. @returns 재투입 건수 */
  retryUnavailable(rootId?: string): number;
  removeRoot(rootId: string): void;
  cancel(): void;
  getStatus(): DocumentExtractionStatus;
  dispose(): void;
};

type WorkerResult = {
  jobId: number;
  fileId: number;
  sha256: string | null;
  result: ExtractionResult | null;
  error?: string;
};

export function createDocumentExtractionService(deps: {
  getDb: () => Database.Database;
  logger: Logger;
  currentDir: string;
  onProgress?: (status: DocumentExtractionStatus) => void;
  /** 추출 결과 저장 성공 시 호출 (예: 스캔 판정 후 자동 OCR 투입 트리거) */
  onOutcome?: (fileId: number, rootId: string, status: string) => void;
  /** OneDrive 하이드레이션 활성화 여부 조회 */
  getHydrationEnabled?: () => boolean;
  /** 테스트에서 워커를 대체할 수 있는 팩터리 (기본: Electron utilityProcess) */
  forkWorker?: (entry: string) => ExtractionWorker;
}): DocumentExtractionService {
  const { getDb, logger, currentDir, onProgress, onOutcome, getHydrationEnabled, forkWorker } = deps;
  let worker: ExtractionWorker | null = null;
  let current: { jobId: number; file: ExtractionJob } | null = null;
  let timeout: NodeJS.Timeout | null = null;
  let cancelKill: NodeJS.Timeout | null = null;
  let cancelRequested = false;
  let disposed = false;
  let nextJobId = 1;
  const queued = new Map<number, ExtractionJob>();
  const retryTimers = new Map<number, NodeJS.Timeout>();

  const status = (): DocumentExtractionStatus => ({
    ...getExtractionStatus(getDb()),
    activeFileId: current?.file.fileId ?? null,
  });
  const emit = () => onProgress?.(status());

  const scheduleRetry = (job: ExtractionJob, delayMs: number): void => {
    if (disposed || retryTimers.has(job.fileId)) return;
    const timer = setTimeout(() => {
      retryTimers.delete(job.fileId);
      if (disposed) return;
      queued.set(job.fileId, job);
      runNext();
    }, delayMs);
    retryTimers.set(job.fileId, timer);
  };

  const clearRetry = (fileId: number): void => {
    const timer = retryTimers.get(fileId);
    if (timer) clearTimeout(timer);
    retryTimers.delete(fileId);
  };

  const killWorker = () => {
    if (timeout) clearTimeout(timeout);
    if (cancelKill) clearTimeout(cancelKill);
    timeout = null;
    cancelKill = null;
    const active = worker;
    worker = null;
    if (active) {
      try {
        active.kill();
      } catch {
        // 이미 종료된 경우 무시
      }
    }
  };

  const finishCurrent = (callback: () => void) => {
    current = null;
    killWorker();
    try {
      callback();
    } catch (error) {
      logger.error('DOCUMENT_RESULT_SAVE_FAILED', String(error));
    }
    emit();
    runNext();
  };

  const runNext = (): void => {
    if (disposed || current) return;
    // 삭제된 루트/파일의 stale 작업은 재귀 없이 모두 drain한다.
    let next: ExtractionJob | undefined;
    while ((next = queued.values().next().value as ExtractionJob | undefined)) {
      queued.delete(next.fileId);
      const fresh = getExtractionJob(getDb(), next.fileId);
      if (!fresh) continue;
      const jobId = nextJobId++;
      current = { jobId, file: fresh };
      cancelRequested = false;
      try {
        markExtractionRunning(getDb(), fresh);
        const entry = join(currentDir, 'document-extraction-worker.js');
        worker = forkWorker
          ? forkWorker(entry)
          : utilityProcess.fork(entry, [], { serviceName: 'studyhub-document-extractor' });
        const sourceWorker = worker;
        sourceWorker.on('message', (raw: unknown) => {
        const msg = raw as WorkerResult & { type?: string; message?: string };
        if (msg.type === 'fatal') {
          if (sourceWorker !== worker || msg.jobId !== jobId || !current) return;
          logger.error('DOCUMENT_WORKER_FATAL', msg.message ?? '문서 추출 워커 오류', { fileId: fresh.fileId });
          finishCurrent(() => saveExtractionState(getDb(), fresh.fileId, 'error', '문서 추출 워커를 실행하지 못했습니다.'));
          return;
        }
        if (sourceWorker !== worker || msg.jobId !== jobId || msg.fileId !== fresh.fileId || !current) return;
        finishCurrent(() => {
          if (cancelRequested || disposed) {
            saveExtractionState(getDb(), fresh.fileId, 'cancelled', '사용자가 본문 추출을 취소했습니다.');
            return;
          }
          if (!msg.result) {
            saveExtractionState(getDb(), fresh.fileId, 'error', '문서 추출 결과를 받지 못했습니다.');
            return;
          }
          if (msg.result.errorCode === 'SOURCE_CHANGED') {
            // Main도 현재 identity를 다시 확인한다. 변경된 결과는 절대 저장하지 않는다.
            const latest = getExtractionJob(getDb(), fresh.fileId);
            if (latest) queued.set(latest.fileId, latest);
            return;
          }
          const latest = getExtractionJob(getDb(), fresh.fileId);
          if (!latest || latest.size !== fresh.size || latest.mtimeMs !== fresh.mtimeMs) {
            if (latest) queued.set(latest.fileId, latest);
            return;
          }
          saveExtractionOutcome(getDb(), fresh, msg.sha256 ?? '', msg.result);
          onOutcome?.(fresh.fileId, fresh.rootId, msg.result.status);
          logger.info('DOCUMENT_EXTRACTED', `본문 추출 ${msg.result.status} (${msg.result.sections.length}개 위치)`, {
            fileId: fresh.fileId,
            parser: msg.result.parser,
          });
          // 하이드레이션 실패는 네트워크/동기화 상태에 따라 회복될 수 있으므로 제한 횟수만 재시도한다.
          if (msg.result.errorCode && HYDRATION_RETRY_CODES.has(msg.result.errorCode)) {
            const attempts = getExtractionAttempts(getDb(), fresh.fileId);
            if (attempts < MAX_HYDRATION_ATTEMPTS) {
              scheduleRetry(latest ?? fresh, 500 * attempts);
              logger.warn('HYDRATION_RETRY', `하이드레이션 재시도 예약 (${attempts}/${MAX_HYDRATION_ATTEMPTS})`, {
                fileId: fresh.fileId,
              });
            }
          }
        });
      });
        sourceWorker.on('exit', () => {
          if (current?.jobId === jobId && worker === sourceWorker) {
            // done/fatal 없이 종료되면 다음 파일로 진행한다.
            finishCurrent(() => saveExtractionState(getDb(), fresh.fileId, 'error', '문서 추출 워커가 예기치 않게 종료되었습니다.'));
          }
        });
        const hydrationEnabled = getHydrationEnabled?.() ?? false;
        sourceWorker.postMessage({ type: 'extract', jobId, hydrationEnabled, file: fresh });
        timeout = setTimeout(() => {
          logger.warn('DOCUMENT_TIMEOUT', '문서 추출 시간이 초과되었습니다.', { fileId: fresh.fileId });
          finishCurrent(() =>
            saveExtractionState(
              getDb(),
              fresh.fileId,
              'timeout',
              hydrationEnabled
                ? '다운로드/추출 시간이 초과되었습니다. OneDrive 동기화 상태를 확인해 주세요.'
                : '문서 추출 시간이 초과되었습니다.',
            ),
          );
        }, hydrationEnabled ? HYDRATION_WORKER_TIMEOUT_MS : WORKER_TIMEOUT_MS);
        emit();
      } catch (error) {
        logger.error('DOCUMENT_WORKER_START_FAILED', String(error), { fileId: fresh.fileId });
        finishCurrent(() => saveExtractionState(getDb(), fresh.fileId, 'error', '문서 추출 워커를 시작하지 못했습니다.'));
      }
      return;
    }
    emit();
  };

  return {
    start() {
      const interrupted = markExtractionInterrupted(getDb());
      if (interrupted > 0) {
        logger.warn('DOCUMENT_INTERRUPTED', `이전 실행의 본문 추출 ${interrupted}건을 다시 대기열에 넣습니다.`);
      }
      this.scheduleRoot();
    },
    scheduleRoot(rootId?: string) {
      if (disposed) return;
      purgeUnsupportedExtractions(getDb(), rootId);
      for (const job of listPendingExtractionJobs(getDb(), rootId)) {
        if (current?.file.fileId === job.fileId) continue;
        queued.set(job.fileId, job);
      }
      runNext();
    },
    retryUnavailable(rootId?: string) {
      if (disposed) return 0;
      const count = resetUnavailableExtractions(getDb(), rootId);
      if (count > 0) {
        logger.info('HYDRATION_RETRY_ALL', `하이드레이션 동의으로 ${count}건을 다시 대기열에 넣습니다.`);
        this.scheduleRoot(rootId);
      }
      return count;
    },
    removeRoot(rootId: string) {
      for (const [fileId, job] of queued) {
        if (job.rootId === rootId) {
          queued.delete(fileId);
          clearRetry(fileId);
        }
      }
      purgeUnsupportedExtractions(getDb(), rootId);
    },
    cancel() {
      if (!current) return;
      cancelRequested = true;
      worker?.postMessage({ type: 'cancel' });
      if (!cancelKill) {
        cancelKill = setTimeout(() => {
          const file = current?.file;
          if (!file) return;
          finishCurrent(() => saveExtractionState(getDb(), file.fileId, 'cancelled', '사용자가 본문 추출을 취소했습니다.'));
        }, CANCEL_KILL_MS);
      }
      emit();
    },
    getStatus() {
      return status();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelRequested = true;
      for (const timer of retryTimers.values()) clearTimeout(timer);
      retryTimers.clear();
      queued.clear();
      if (worker) worker.postMessage({ type: 'cancel' });
      killWorker();
      current = null;
    },
  };
}

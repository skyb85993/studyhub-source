/**
 * OCR 작업 큐 (GOAL-4-3). 동시 1개 utilityProcess, 파일당 10분 상한, 취소/재시작/재개 지원.
 *
 * 정책:
 * - 기본 OFF. 자동 대기열은 getOcrAutoEnabled()가 true이고 PDF 추출 state='scanned'인 경우만.
 * - 이미지 등 나머지 형식은 runFile(명시적 사용자 액션)로만 실행한다.
 * - 페이지 단위 결과를 받는 즉시 저장하므로 취소/재시작 시 이미 처리된 페이지는 건너뛴다 (재개).
 * - 파일 변경/루트 삭제 시 OCR 파생 데이터를 정리한다.
 */
import { utilityProcess, type UtilityProcess } from 'electron';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import type { Logger } from '../log';
import { OCR_LIMITS, type OcrJob, type OcrPageResult } from './ocr';
import {
  finishOcrRun,
  getOcrJob,
  getOcrStatus,
  listAllOrdinals,
  listAutoOcrJobs,
  listOcrOrdinals,
  markOcrInterrupted,
  purgeOcrForFile,
  purgeStaleOcr,
  saveOcrPage,
  startOcrRun,
  type OcrStatusSnapshot,
} from './ocr-store';

const CANCEL_KILL_MS = 2_000;

export type OcrProgressEvent = {
  fileId: number;
  pagesDone: number;
  pagesTotal: number;
};

export type DocumentOcrStatus = OcrStatusSnapshot & { progress: OcrProgressEvent | null };

export type OcrWorker = Pick<UtilityProcess, 'postMessage' | 'on' | 'kill'>;

export type DocumentOcrService = {
  start(): void;
  /** 명시적 사용자 액션: 특정 파일 OCR 실행 */
  runFile(fileId: number): { queued: boolean; reason?: string };
  /** 자동 정책이 켜진 경우 스캔 PDF 대기열 투입 (이미지 자동 투입 금지) */
  scheduleAuto(rootId?: string): void;
  /** 파일 변경 감지 후 stale OCR 정리 + 자동 정책이면 재투입 */
  onFilesChanged(rootId?: string): void;
  removeRoot(rootId: string): void;
  cancel(): void;
  getStatus(): DocumentOcrStatus;
  dispose(): void;
};

type WorkerMessage =
  | { type: 'page'; jobId: number; fileId: number; page: OcrPageResult }
  | { type: 'done' | 'cancelled' | 'error'; jobId: number; fileId: number; sha256: string | null; pagesTotal: number; pagesDone: number; errorCode?: string; errorMessage?: string }
  | { type: 'fatal'; jobId: number | null; message?: string };

export function createDocumentOcrService(deps: {
  getDb: () => Database.Database;
  logger: Logger;
  currentDir: string;
  tessdataDir: string;
  getOcrAutoEnabled: () => boolean;
  onProgress?: (status: DocumentOcrStatus) => void;
  onPageProgress?: (progress: OcrProgressEvent) => void;
  forkWorker?: (entry: string) => OcrWorker;
}): DocumentOcrService {
  const { getDb, logger, currentDir, tessdataDir, getOcrAutoEnabled, onProgress, onPageProgress, forkWorker } = deps;
  let worker: OcrWorker | null = null;
  let current: { jobId: number; file: OcrJob; pagesTotal: number } | null = null;
  let timeout: NodeJS.Timeout | null = null;
  let cancelKill: NodeJS.Timeout | null = null;
  let cancelRequested = false;
  let disposed = false;
  let nextJobId = 1;
  const queued = new Map<number, OcrJob>();

  const status = (): DocumentOcrStatus => ({
    ...getOcrStatus(getDb(), current?.file.fileId ?? null),
    progress: current ? { fileId: current.file.fileId, pagesDone: 0, pagesTotal: current.pagesTotal } : null,
  });
  const emit = () => onProgress?.(status());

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
      logger.error('OCR_RESULT_SAVE_FAILED', String(error));
    }
    emit();
    runNext();
  };

  const runNext = (): void => {
    if (disposed || current) return;
    let next: OcrJob | undefined;
    while ((next = queued.values().next().value as OcrJob | undefined)) {
      queued.delete(next.fileId);
      const fresh = getOcrJob(getDb(), next.fileId);
      if (!fresh) continue;
      // 파일이 바뀌었으면 이전 OCR 파생 데이터를 정리하고 최신 파일로 다시 투입
      purgeStaleOcr(getDb());
      const job = getOcrJob(getDb(), fresh.fileId);
      if (!job) continue;
      const jobId = nextJobId++;
      // 재개: 이미 있는 섹션 ordinal은 건너뛴다 (네이티브 포함)
      const skipOrdinals = listAllOrdinals(getDb(), job.fileId);
      const isPdf = job.ext === '.pdf';
      const pagesTotal = isPdf ? OCR_LIMITS.maxPdfPages : 1; // PDF는 워커가 실제 페이지 수로 확정, 이미지는 1
      current = { jobId, file: job, pagesTotal };
      cancelRequested = false;
      try {
        startOcrRun(getDb(), job, pagesTotal);
        const entry = join(currentDir, 'document-ocr-worker.js');
        worker = forkWorker
          ? forkWorker(entry)
          : utilityProcess.fork(entry, [], { serviceName: 'studyhub-ocr' });
        const sourceWorker = worker;
        sourceWorker.on('message', (raw: unknown) => {
          const msg = raw as WorkerMessage;
          if (msg.type === 'fatal') {
            if (sourceWorker !== worker || msg.jobId !== jobId || !current) return;
            logger.error('OCR_WORKER_FATAL', msg.message ?? 'OCR 워커 오류', { fileId: job.fileId });
            finishCurrent(() => finishOcrRun(getDb(), job.fileId, 'error', { errorCode: 'WORKER_FATAL', errorMessage: 'OCR 워커를 실행하지 못했습니다.' }));
            return;
          }
          if (sourceWorker !== worker || msg.jobId !== jobId || msg.fileId !== job.fileId || !current) return;
          if (msg.type === 'page') {
            // 페이지 단위 즉시 저장 (재개/취소 지원). 네이티브 ordinal은 덮어쓰지 않는다.
            saveOcrPage(getDb(), job.fileId, { ordinal: msg.page.ordinal, label: msg.page.label, text: msg.page.text });
            if (current) current.pagesTotal = Math.max(current.pagesTotal, 0);
            onPageProgress?.({ fileId: job.fileId, pagesDone: msg.page.ordinal, pagesTotal: current?.pagesTotal ?? 0 });
            emit();
            return;
          }
          // done | cancelled | error
          finishCurrent(() => {
            if (msg.type === 'cancelled' || cancelRequested || disposed) {
              finishOcrRun(getDb(), job.fileId, 'cancelled', { sha256: msg.sha256 ?? undefined, size: job.size, mtimeMs: job.mtimeMs, errorCode: 'CANCELLED', errorMessage: '사용자가 OCR을 취소했습니다.' });
              return;
            }
            if (msg.type === 'error') {
              if (msg.errorCode === 'SOURCE_CHANGED') {
                purgeOcrForFile(getDb(), job.fileId);
                const latest = getOcrJob(getDb(), job.fileId);
                if (latest) queued.set(latest.fileId, latest);
                return;
              }
              finishOcrRun(getDb(), job.fileId, msg.errorCode === 'PAGE_FAILED' || msg.errorCode === 'PDF_FAILED' ? 'error' : msg.errorCode === 'FILE_TOO_LARGE' || msg.errorCode === 'TOO_MANY_PAGES' || msg.errorCode === 'IMAGE_TOO_LARGE' || msg.errorCode === 'IMAGE_TOO_LARGE_PIXELS' || msg.errorCode === 'IMAGE_UNREADABLE' || msg.errorCode === 'UNSUPPORTED' || msg.errorCode === 'ENCRYPTED' || msg.errorCode === 'CORRUPT' ? 'error' : 'error', {
                sha256: msg.sha256 ?? undefined,
                size: job.size,
                mtimeMs: job.mtimeMs,
                errorCode: msg.errorCode ?? 'OCR_ERROR',
                errorMessage: msg.errorMessage ?? 'OCR 처리 중 오류가 발생했습니다.',
              });
              return;
            }
            // done — Main에서도 identity를 다시 확인한다
            const latest = getOcrJob(getDb(), job.fileId);
            if (!latest || latest.size !== job.size || latest.mtimeMs !== job.mtimeMs) {
              purgeOcrForFile(getDb(), job.fileId);
              if (latest) queued.set(latest.fileId, latest);
              return;
            }
            finishOcrRun(getDb(), job.fileId, 'done', {
              sha256: msg.sha256 ?? undefined,
              size: job.size,
              mtimeMs: job.mtimeMs,
              engine: 'tesseract.js',
              engineVersion: '6',
            });
            logger.info('OCR_DONE', `OCR 완료 (${msg.pagesDone}페이지)`, { fileId: job.fileId });
            // 자동 정책이 켜져 있고 아직 스캔 PDF가 남아 있으면 계속 투입
            if (getOcrAutoEnabled()) scheduleAuto();
          });
        });
        sourceWorker.on('exit', () => {
          if (current?.jobId === jobId && worker === sourceWorker) {
            finishCurrent(() => finishOcrRun(getDb(), job.fileId, 'error', { errorCode: 'WORKER_EXIT', errorMessage: 'OCR 워커가 예기치 않게 종료되었습니다.' }));
          }
        });
        sourceWorker.postMessage({
          type: 'ocr',
          jobId,
          tessdataDir,
          skipOrdinals,
          file: job,
        });
        timeout = setTimeout(() => {
          logger.warn('OCR_TIMEOUT', 'OCR 시간이 초과되었습니다.', { fileId: job.fileId });
          finishCurrent(() => finishOcrRun(getDb(), job.fileId, 'timeout', { errorCode: 'TIMEOUT', errorMessage: 'OCR 시간이 초과되었습니다. (페이지 일부는 저장됨 — 다시 실행하면 이어집니다)' }));
        }, OCR_LIMITS.perFileTimeoutMs);
        emit();
      } catch (error) {
        logger.error('OCR_WORKER_START_FAILED', String(error), { fileId: job.fileId });
        finishCurrent(() => finishOcrRun(getDb(), job.fileId, 'error', { errorCode: 'WORKER_START_FAILED', errorMessage: 'OCR 워커를 시작하지 못했습니다.' }));
      }
      return;
    }
    emit();
  };

  const scheduleAuto = (rootId?: string): void => {
    if (disposed) return;
    if (!getOcrAutoEnabled()) return;
    purgeStaleOcr(getDb(), rootId);
    for (const job of listAutoOcrJobs(getDb(), rootId)) {
      if (current?.file.fileId === job.fileId) continue;
      queued.set(job.fileId, job);
    }
    runNext();
  };

  return {
    start() {
      const interrupted = markOcrInterrupted(getDb());
      if (interrupted > 0) {
        logger.warn('OCR_INTERRUPTED', `이전 실행의 OCR ${interrupted}건을 다시 대기열에 넣습니다.`);
        // 재시작 시 running→pending은 했지만 실제 재개는 명시적 실행/자동 정책으로만 (조용한 전체 OCR 금지)
      }
      purgeStaleOcr(getDb());
      this.scheduleAuto();
    },
    runFile(fileId) {
      if (disposed) return { queued: false, reason: '서비스가 종료되었습니다.' };
      const job = getOcrJob(getDb(), fileId);
      if (!job) return { queued: false, reason: '인덱스에서 파일을 찾을 수 없습니다.' };
      if (job.ext !== '.pdf' && !['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.tiff', '.tif'].includes(job.ext)) {
        return { queued: false, reason: 'OCR을 지원하지 않는 형식입니다. (PDF 또는 이미지)' };
      }
      // 이미 실행 중이면 중복 투입하지 않는다
      if (current?.file.fileId === fileId || queued.has(fileId)) return { queued: true };
      queued.set(fileId, job);
      runNext();
      return { queued: true };
    },
    scheduleAuto(rootId?: string) {
      scheduleAuto(rootId);
    },
    onFilesChanged(rootId?: string) {
      if (disposed) return;
      purgeStaleOcr(getDb(), rootId);
      this.scheduleAuto(rootId);
    },
    removeRoot(rootId: string) {
      for (const [fileId, job] of queued) {
        if (job.rootId === rootId) queued.delete(fileId);
      }
      // document_ocr/document_sections는 indexed_files cascade로 자동 정리된다
      purgeStaleOcr(getDb(), rootId);
    },
    cancel() {
      if (!current) return;
      cancelRequested = true;
      worker?.postMessage({ type: 'cancel' });
      if (!cancelKill) {
        cancelKill = setTimeout(() => {
          const file = current?.file;
          if (!file) return;
          finishCurrent(() => finishOcrRun(getDb(), file.fileId, 'cancelled', { errorCode: 'CANCELLED', errorMessage: '사용자가 OCR을 취소했습니다.' }));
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
      queued.clear();
      if (worker) worker.postMessage({ type: 'cancel' });
      killWorker();
      current = null;
    },
  };
}

// 재개용으로 노출 (테스트/상태 화면에서 사용)
export { listOcrOrdinals };

/**
 * OCR utilityProcess (GOAL-4-3).
 *
 * 보안 규칙 (추출 워커와 동일 incluyendo):
 * - Main이 전달한 인덱싱 파일만 처리하고, 읽기 전후로 containment·realpath·identity를 재검증한다.
 * - 온라인 전용(클라우드 자리표) 파일은 fail-closed로 읽지 않는다.
 * - 네트워크 접근 없음: traineddata는 로컬 vendor/tessdata만 사용 (cacheMethod 'none', gzip false).
 * - 문서 텍스트는 Main으로만 반환하고 로그/외부로 흘리지 않는다.
 *
 * 진행/취소:
 * - 페이지 단위로 {type:'page'} 진행 메시지를 보내 Main이 즉시 저장하게 한다 (재개/취소 지원).
 * - {type:'cancel'} 수신 시 다음 페이지부터 중단하고 {type:'cancelled'}로 종료.
 * - 페이지당 타임아웃/파일 전체 타임아웃은 상위 매니저가 워커 kill로 강제한다.
 */
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createWorker, type OEM, type Worker } from 'tesseract.js';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { isInsideRoot, toPathKey } from './indexer/paths';
import { isOnlineOnlyFile } from './search/file-actions';
import { OCR_LIMITS, isOcrImageExt, normalizeOcrText, ocrPageLabel, renderScaleForPage, type OcrPageResult } from './documents/ocr';

// Electron 유틸리티 프로세스에서는 process.versions.electron이 존재해 pdfjs가
// 브라우저(DOM) 환경으로 오판하고 page.render 시 document.createElement에서 크래시한다.
// pdfjs를 Node 경로(isNodeJS=true)로 강제하기 위해 동적 import 전에 버전 정보를 숨긴다.
// (tesseract.js 등 이 워커의 다른 의존성은 electron 여부를 검사하지 않는다.)
delete (process.versions as Record<string, string | undefined>).electron;

const require = createRequire(import.meta.url);

type OcrMessage = {
  type: 'ocr';
  jobId: number;
  tessdataDir: string;
  /** 이미 섹션이 있는 ordinal (네이티브/기존 OCR) — 절대 덮어쓰지 않는다 */
  skipOrdinals: number[];
  file: {
    fileId: number;
    rootId: string;
    rootPath: string;
    path: string;
    ext: string;
    size: number;
    mtimeMs: number;
  };
};

type PageMessage = {
  type: 'page';
  jobId: number;
  fileId: number;
  page: OcrPageResult;
};

type DoneMessage = {
  type: 'done' | 'cancelled' | 'error';
  jobId: number;
  fileId: number;
  sha256: string | null;
  pagesTotal: number;
  pagesDone: number;
  errorCode?: string;
  errorMessage?: string;
};

let cancelled = false;
let activeJobId: number | null = null;

process.parentPort.on('message', (event) => {
  const msg = event.data as { type?: string } | undefined;
  if (msg?.type === 'cancel') {
    cancelled = true;
    return;
  }
  if (msg?.type === 'ocr') {
    void run(msg as OcrMessage).catch(() => {
      process.parentPort.postMessage({
        type: 'error',
        jobId: activeJobId ?? 0,
        fileId: (msg as OcrMessage).file.fileId,
        sha256: null,
        pagesTotal: 0,
        pagesDone: 0,
        errorCode: 'WORKER_FATAL',
        errorMessage: 'OCR 워커 내부 오류',
      } satisfies DoneMessage);
      process.exit(1);
    });
  }
});

async function statFile(path: string): Promise<import('node:fs').Stats> {
  const stat = await fs.lstat(path);
  if (!stat.isFile()) throw new Error('일반 파일이 아닙니다.');
  return stat;
}

function matchesExpected(stat: import('node:fs').Stats, file: OcrMessage['file']): boolean {
  return stat.size === file.size && Math.floor(stat.mtimeMs) === Math.floor(file.mtimeMs);
}

async function validateReadPath(file: OcrMessage['file']): Promise<string> {
  const [realFile, realRoot] = await Promise.all([fs.realpath(file.path), fs.realpath(file.rootPath)]);
  if (!isInsideRoot(toPathKey(realRoot), toPathKey(realFile))) {
    throw new Error('인덱싱 루트 밖의 파일입니다.');
  }
  if (await isOnlineOnlyFile(file.path, undefined, { failClosed: true })) {
    const error = new Error('온라인 전용 파일은 하이드레이션하지 않습니다.');
    error.name = 'OnlineOnlyError';
    throw error;
  }
  return realFile;
}

function postPage(jobId: number, fileId: number, page: OcrPageResult): void {
  process.parentPort.postMessage({ type: 'page', jobId, fileId, page } satisfies PageMessage);
}

function postDone(msg: DoneMessage): void {
  process.parentPort.postMessage(msg);
}

async function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(onTimeout()), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function recognizeImage(tesseract: Worker, png: Uint8Array): Promise<{ text: string; confidence: number }> {
  const { data } = await tesseract.recognize(Buffer.from(png.buffer, png.byteOffset, png.byteLength));
  return { text: normalizeOcrText(data.text), confidence: data.confidence };
}

async function run(msg: OcrMessage): Promise<void> {
  activeJobId = msg.jobId;
  const { file } = msg;
  const skip = new Set(msg.skipOrdinals);

  // 1) 읽기 전 identity/containment 검증
  const before = await statFile(file.path);
  if (before.size > OCR_LIMITS.maxFileBytes) {
    postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256: null, pagesTotal: 0, pagesDone: 0, errorCode: 'FILE_TOO_LARGE', errorMessage: 'OCR은 64MB 이하 파일만 지원합니다.' });
    return;
  }
  if (!matchesExpected(before, file)) {
    postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256: null, pagesTotal: 0, pagesDone: 0, errorCode: 'SOURCE_CHANGED', errorMessage: '파일이 변경되었습니다.' });
    return;
  }
  const realFile = await validateReadPath(file);
  const beforeIdentity = await statFile(realFile);
  const bytes = await fs.readFile(realFile);
  const sha256 = createHash('sha256').update(bytes).digest('hex');

  // 2) tesseract 워커 생성 (로컬 traineddata만, 네트워크 차단)
  let tesseract: Worker;
  try {
    tesseract = await createWorker(['kor', 'eng'], 1 as OEM, {
      langPath: msg.tessdataDir,
      cacheMethod: 'none',
      gzip: false,
    });
  } catch {
    postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: 0, pagesDone: 0, errorCode: 'ENGINE_INIT_FAILED', errorMessage: 'OCR 엔진을 초기화하지 못했습니다. (언어 데이터 확인)' });
    return;
  }

  const pages: OcrPageResult[] = [];
  try {
    if (file.ext === '.pdf') {
      await runPdf(msg, file, bytes, sha256, skip, tesseract, pages);
    } else if (isOcrImageExt(file.ext)) {
      await runImage(msg, file, bytes, sha256, tesseract, pages);
    } else {
      postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: 0, pagesDone: 0, errorCode: 'UNSUPPORTED', errorMessage: 'OCR을 지원하지 않는 형식입니다.' });
      return;
    }
  } finally {
    await tesseract.terminate().catch(() => undefined);
  }

  // 3) 읽기 후 identity 재검증 — 변경된 파일의 결과는 폐기
  await validateReadPath(file);
  const after = await statFile(realFile);
  if (after.dev !== beforeIdentity.dev || after.ino !== beforeIdentity.ino || !matchesExpected(after, file)) {
    postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: pages.length, pagesDone: pages.length, errorCode: 'SOURCE_CHANGED', errorMessage: 'OCR 중 파일이 변경되어 결과를 폐기했습니다.' });
    return;
  }

  if (cancelled) {
    postDone({ type: 'cancelled', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: pages.length, pagesDone: pages.length });
    return;
  }
  postDone({ type: 'done', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: pages.length, pagesDone: pages.length });
}

async function runPdf(
  msg: OcrMessage,
  file: OcrMessage['file'],
  bytes: Uint8Array,
  sha256: string,
  skip: Set<number>,
  tesseract: Worker,
  pages: OcrPageResult[],
): Promise<void> {
  const { getDocument, GlobalWorkerOptions } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  GlobalWorkerOptions.workerSrc = pathToFileURL(require.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href;
  const init: Parameters<typeof getDocument>[0] = {
    data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    isEvalSupported: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    useWorkerFetch: false,
    useSystemFonts: false,
    maxImageSize: 16_000_000,
    stopAtErrors: true,
  } as Parameters<typeof getDocument>[0] & { isEvalSupported: boolean };
  const loadingTask = getDocument(init);
  try {
    const document = await loadingTask.promise;
    try {
      if (document.numPages > OCR_LIMITS.maxPdfPages) {
        postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: 0, pagesDone: pages.length, errorCode: 'TOO_MANY_PAGES', errorMessage: `OCR은 ${OCR_LIMITS.maxPdfPages}페이지 이하 PDF만 지원합니다.` });
        return;
      }
      for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
        if (cancelled) return;
        if (skip.has(pageNumber)) continue; // 네이티브 텍스트 페이지는 건너뛴다
        const page = await document.getPage(pageNumber);
        try {
          const viewport = page.getViewport({ scale: renderScaleForPage(page.getViewport({ scale: 1 }).width, page.getViewport({ scale: 1 }).height) });
          const width = Math.max(1, Math.ceil(viewport.width));
          const height = Math.max(1, Math.ceil(viewport.height));
          if (width * height > OCR_LIMITS.maxRenderPixelsPerPage * 2) {
            continue; // 렌더 상한 초과 페이지는 건너뛰고 계속 진행
          }
          const canvas = createCanvas(width, height);
          const ctx = canvas.getContext('2d');
          await page.render({
            canvas: canvas as unknown as HTMLCanvasElement,
            canvasContext: ctx as unknown as CanvasRenderingContext2D,
            viewport,
          }).promise;
          const png = await canvas.encode('png');
          const result = await withTimeout(
            recognizeImage(tesseract, png),
            OCR_LIMITS.perPageTimeoutMs,
            () => new Error(`페이지 ${pageNumber} OCR 시간 초과`),
          );
          if (cancelled) return;
          if (result.text.length > 0) {
            const trimmed = result.text.length > OCR_LIMITS.maxCharsPerPage ? result.text.slice(0, OCR_LIMITS.maxCharsPerPage) : result.text;
            const pageResult: OcrPageResult = { ordinal: pageNumber, kind: 'page', label: ocrPageLabel(pageNumber), text: trimmed, confidence: result.confidence };
            pages.push(pageResult);
            postPage(msg.jobId, file.fileId, pageResult);
          }
        } catch (error) {
          if (cancelled) return;
          postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: document.numPages, pagesDone: pages.length, errorCode: 'PAGE_FAILED', errorMessage: `페이지 ${pageNumber}에서 OCR 실패: ${error instanceof Error ? error.message : String(error)}` });
          return;
        } finally {
          page.cleanup();
        }
      }
    } finally {
      await loadingTask.destroy();
    }
  } catch (error) {
    if (cancelled) return;
    const message = error instanceof Error ? error.message : String(error);
    const code = /password|encrypt/i.test(message) ? 'ENCRYPTED' : /Invalid PDF|PDF structure/i.test(message) ? 'CORRUPT' : 'PDF_FAILED';
    postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: 0, pagesDone: pages.length, errorCode: code, errorMessage: 'PDF를 해석하지 못했습니다.' });
  }
}

async function runImage(
  msg: OcrMessage,
  file: OcrMessage['file'],
  bytes: Uint8Array,
  sha256: string,
  tesseract: Worker,
  pages: OcrPageResult[],
): Promise<void> {
  if (bytes.length > OCR_LIMITS.maxImageBytes) {
    postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: 1, pagesDone: 0, errorCode: 'IMAGE_TOO_LARGE', errorMessage: 'OCR은 32MB 이하 이미지만 지원합니다.' });
    return;
  }
  let image;
  try {
    image = await loadImage(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  } catch {
    postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: 1, pagesDone: 0, errorCode: 'IMAGE_UNREADABLE', errorMessage: '이미지를 읽을 수 없습니다. 손상되었거나 지원하지 않는 형식입니다.' });
    return;
  }
  if (image.width * image.height > OCR_LIMITS.maxImagePixels) {
    postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: 1, pagesDone: 0, errorCode: 'IMAGE_TOO_LARGE_PIXELS', errorMessage: '이미지 해상도가 너무 큽니다.' });
    return;
  }
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const png = await canvas.encode('png');
  try {
    const result = await withTimeout(
      recognizeImage(tesseract, png),
      OCR_LIMITS.perPageTimeoutMs,
      () => new Error('이미지 OCR 시간 초과'),
    );
    if (cancelled) return;
    if (result.text.length > 0) {
      const pageResult: OcrPageResult = { ordinal: 1, kind: 'page', label: ocrPageLabel(1), text: result.text, confidence: result.confidence };
      pages.push(pageResult);
      postPage(msg.jobId, file.fileId, pageResult);
    }
  } catch (error) {
    if (cancelled) return;
    postDone({ type: 'error', jobId: msg.jobId, fileId: file.fileId, sha256, pagesTotal: 1, pagesDone: 0, errorCode: 'PAGE_FAILED', errorMessage: `이미지 OCR 실패: ${error instanceof Error ? error.message : String(error)}` });
  }
}

process.on('uncaughtException', (error) => {
  process.parentPort.postMessage({
    type: 'error',
    jobId: activeJobId ?? 0,
    fileId: 0,
    sha256: null,
    pagesTotal: 0,
    pagesDone: 0,
    errorCode: 'WORKER_FATAL',
    errorMessage: error instanceof Error ? error.message : String(error),
  } satisfies DoneMessage);
  process.exit(1);
});

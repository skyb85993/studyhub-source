/**
 * 문서 본문 추출 utilityProcess (GOAL-4-1).
 * Main에서 전달한 indexed file만 처리하며, 읽기 전후로 containment·realpath·identity를 재검증한다.
 * 문서 텍스트는 Main으로만 반환하고, Renderer/로그/외부 네트워크에는 노출하지 않는다.
 */
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import { ExtractionError, extractFromBytes, EXTRACTION_LIMITS, type ExtractionResult } from './documents/extract';
import { isInsideRoot, toPathKey } from './indexer/paths';
import { isOnlineOnlyFile } from './search/file-actions';
import { HydrationError, hydrateOnlineOnlyFile } from './onedrive/hydration';

type ExtractMessage = {
  type: 'extract';
  jobId: number;
  hydrationEnabled: boolean;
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

type WorkerResult = {
  jobId: number;
  fileId: number;
  sha256: string | null;
  result: ExtractionResult | null;
  error?: string;
};

let cancelled = false;
let abortController = new AbortController();
let activeJobId: number | null = null;

process.parentPort.on('message', (event) => {
  const msg = event.data as { type?: string } | undefined;
  if (msg?.type === 'cancel') {
    cancelled = true;
    abortController.abort();
    return;
  }
  if (msg?.type === 'extract') {
    void run(msg as ExtractMessage).catch((error: unknown) => {
      process.parentPort.postMessage({
        type: 'fatal',
        jobId: activeJobId,
        message: error instanceof Error ? error.message : String(error),
      });
      process.exit(1);
    });
  }
});

async function statFile(path: string): Promise<import('node:fs').Stats> {
  const stat = await fs.lstat(path);
  if (!stat.isFile()) throw new Error('일반 파일이 아닙니다.');
  return stat;
}

/** 승인된 루트 containment 확인 + 동의 하에 온라인 전용 파일 하이드레이션. */
async function validateReadPath(
  file: ExtractMessage['file'],
  hydrationEnabled: boolean,
  signal?: AbortSignal,
): Promise<string> {
  const [realFile, realRoot] = await Promise.all([fs.realpath(file.path), fs.realpath(file.rootPath)]);
  if (!isInsideRoot(toPathKey(realRoot), toPathKey(realFile))) {
    const error = new Error('인덱싱 루트 밖의 파일입니다.');
    error.name = 'SecurityError';
    throw error;
  }
  try {
    await hydrateOnlineOnlyFile(realFile, {
      consent: hydrationEnabled,
      size: file.size,
      signal,
    });
  } catch (error) {
    if (error instanceof HydrationError) {
      const wrapped = new Error(error.message);
      wrapped.name = error.code === 'ONLINE_ONLY' || error.code === 'TOO_LARGE' ? 'OnlineOnlyError' : 'HydrationFailedError';
      Object.assign(wrapped, { hydrationCode: error.code });
      throw wrapped;
    }
    throw error;
  }
  return realFile;
}

/** 추출 후 재검증: 하이드레이션을 반복하지 않고 자리표로 되돌아갔는지만 확인한다. */
async function assertNotOnlineOnly(file: ExtractMessage['file']): Promise<void> {
  if (await isOnlineOnlyFile(file.path, undefined, { failClosed: true })) {
    const error = new Error('추출 중 파일이 온라인 전용으로 바뀌었습니다.');
    error.name = 'HydrationFailedError';
    Object.assign(error, { hydrationCode: 'STILL_ONLINE_ONLY' });
    throw error;
  }
}

function matchesExpected(stat: import('node:fs').Stats, file: ExtractMessage['file']): boolean {
  return stat.size === file.size && Math.floor(stat.mtimeMs) === Math.floor(file.mtimeMs);
}

async function run(msg: ExtractMessage): Promise<void> {
  activeJobId = msg.jobId;
  cancelled = false;
  abortController = new AbortController();
  const { file, hydrationEnabled } = msg;
  const result: WorkerResult = { jobId: msg.jobId, fileId: file.fileId, sha256: null, result: null };
  try {
    const before = await statFile(file.path);
    if (before.size > EXTRACTION_LIMITS.maxFileBytes) {
      result.result = {
        status: 'too_large',
        sections: [],
        parser: 'source',
        parserVersion: '-',
        errorCode: 'FILE_TOO_LARGE',
        errorMessage: `본문 추출은 ${Math.floor(EXTRACTION_LIMITS.maxFileBytes / 1024 / 1024)}MB 이하 파일만 지원합니다.`,
      };
      process.parentPort.postMessage(result);
      return;
    }
    if (!matchesExpected(before, file)) {
      result.result = {
        status: 'error',
        sections: [],
        parser: 'source',
        parserVersion: '-',
        errorCode: 'SOURCE_CHANGED',
        errorMessage: '파일이 변경되어 이전 추출 결과를 폐기했습니다.',
      };
      process.parentPort.postMessage(result);
      return;
    }
    const realFile = await validateReadPath(file, hydrationEnabled, abortController.signal);
    // 하이드레이션이 mtime을 갱신할 수 있으므로 최종 비교는 읽기 직전 상태를 기준으로 한다.
    const beforeIdentity = await statFile(realFile);
    const bytes = await fs.readFile(realFile);
    result.sha256 = createHash('sha256').update(bytes).digest('hex');
    const extracted = await extractFromBytes(bytes, file.ext, { isCancelled: () => cancelled });
    await assertNotOnlineOnly(file);
    const after = await statFile(realFile);
    if (after.size > EXTRACTION_LIMITS.maxFileBytes) {
      result.result = {
        status: 'too_large',
        sections: [],
        parser: extracted.parser,
        parserVersion: extracted.parserVersion,
        errorCode: 'FILE_TOO_LARGE',
        errorMessage: `본문 추출은 ${Math.floor(EXTRACTION_LIMITS.maxFileBytes / 1024 / 1024)}MB 이하 파일만 지원합니다.`,
      };
      process.parentPort.postMessage(result);
      return;
    }
    const afterBytes = await fs.readFile(realFile);
    if (afterBytes.length > EXTRACTION_LIMITS.maxFileBytes) {
      result.result = {
        status: 'too_large',
        sections: [],
        parser: extracted.parser,
        parserVersion: extracted.parserVersion,
        errorCode: 'FILE_TOO_LARGE',
        errorMessage: `본문 추출은 ${Math.floor(EXTRACTION_LIMITS.maxFileBytes / 1024 / 1024)}MB 이하 파일만 지원합니다.`,
      };
      process.parentPort.postMessage(result);
      return;
    }
    const afterSha = createHash('sha256').update(afterBytes).digest('hex');
    if (
      after.dev !== beforeIdentity.dev ||
      after.ino !== beforeIdentity.ino ||
      afterSha !== result.sha256 ||
      after.size !== beforeIdentity.size ||
      Math.floor(after.mtimeMs) !== Math.floor(beforeIdentity.mtimeMs)
    ) {
      result.result = {
        status: 'error',
        sections: [],
        parser: extracted.parser,
        parserVersion: extracted.parserVersion,
        errorCode: 'SOURCE_CHANGED',
        errorMessage: '추출 중 파일이 변경되어 결과를 폐기했습니다.',
      };
    } else {
      result.result = extracted;
    }
  } catch (error) {
    if (error instanceof ExtractionError) {
      result.result = {
        status: error.code,
        sections: [],
        parser: 'worker',
        parserVersion: '-',
        errorCode: error.code.toUpperCase(),
        errorMessage: error.message,
      };
    } else if (
      error instanceof Error &&
      (error.name === 'OnlineOnlyError' || error.name === 'HydrationFailedError')
    ) {
      const hydrationCode =
        'hydrationCode' in error && typeof error.hydrationCode === 'string'
          ? error.hydrationCode
          : error.name === 'OnlineOnlyError'
            ? 'ONLINE_ONLY'
            : 'HYDRATION_FAILED';
      result.result = {
        status: 'unavailable',
        sections: [],
        parser: 'source',
        parserVersion: '-',
        errorCode: hydrationCode,
        errorMessage: error.message,
      };
    } else if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      result.result = {
        status: 'unavailable',
        sections: [],
        parser: 'source',
        parserVersion: '-',
        errorCode: 'FILE_NOT_FOUND',
        errorMessage: '파일을 찾을 수 없습니다.',
      };
    } else if (error instanceof Error && 'code' in error && error.code === 'cancelled') {
      result.result = {
        status: 'cancelled',
        sections: [],
        parser: 'worker',
        parserVersion: '-',
        errorCode: 'CANCELLED',
        errorMessage: '사용자가 본문 추출을 취소했습니다.',
      };
    } else {
      result.error = error instanceof Error ? error.message : String(error);
      result.result = {
        status: 'error',
        sections: [],
        parser: 'worker',
        parserVersion: '-',
        errorCode: 'WORKER_ERROR',
        errorMessage: '파일을 읽거나 추출하는 중 오류가 발생했습니다.',
      };
    }
  }
  process.parentPort.postMessage(result);
}

process.on('uncaughtException', (error) => {
  process.parentPort.postMessage({
    type: 'fatal',
    jobId: activeJobId,
    message: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});

export const EXTRACTION_WORKER_LIMITS = EXTRACTION_LIMITS;

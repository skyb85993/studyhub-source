/**
 * OneDrive Files On-Demand 온라인 전용 파일 하이드레이션 (GOAL-5-3 / UX-07 수정).
 *
 * 자리표(placeholder)는 그 자체로 동기화 실패가 아니다. Windows는 자리표를 읽으면
 * Cloud Files 필터가 OneDrive에 내용을 요청해 하이드레이션한다(공식 동작).
 * 이 모듈은 사용자가 설정에서 명시적으로 동의한 경우에만, 승인된 인덱싱 루트 안의
 * 온라인 전용 파일을 제한된 비용으로 읽어 하이드레이션하고 결과를 검증한다.
 *
 * - 원본 파일은 쓰지 않는다(읽기 전용). 복사본/파생 데이터만 DB에 기록한다.
 * - 파일당 50MB, 재시도 3회, 읽기 타임아웃, 취소 신호를 지원한다.
 * - 실패 원인(오프라인/로그아웃/일시정지/권한/용량 초과)을 구분해 한국어 메시지를 제공한다.
 */
import { open } from 'node:fs/promises';
import { readCloudFileState } from './attributes';

export const HYDRATION_LIMITS = {
  /** 파일당 최대 다운로드 크기 (사용자 안내와 동일) */
  maxBytes: 50 * 1024 * 1024,
  /** 총 시도 횟수 (최초 1회 + 재시도 2회) */
  maxAttempts: 3,
  /** 파일 1회 읽기 상한 */
  timeoutMs: 60_000,
  /** 재시도 기본 지연 */
  retryDelayMs: 500,
  /** 읽기 청크 크기 */
  chunkBytes: 256 * 1024,
} as const;

export type HydrationErrorCode =
  | 'ONLINE_ONLY'
  | 'TOO_LARGE'
  | 'OFFLINE'
  | 'SIGNED_OUT'
  | 'PAUSED'
  | 'CHECK_FAILED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'STILL_ONLINE_ONLY'
  | 'FAILED';

const ERROR_MESSAGES: Record<HydrationErrorCode, string> = {
  ONLINE_ONLY: '온라인 전용 파일입니다. 자동 다운로드에 동의하면 하이드레이션합니다.',
  TOO_LARGE: '파일이 50MB를 초과하여 자동 다운로드하지 않습니다.',
  OFFLINE: 'OneDrive가 오프라인 상태입니다. 네트워크/동기화 상태를 확인해 주세요.',
  SIGNED_OUT: 'OneDrive 로그인이 필요합니다. 계정 상태를 확인해 주세요.',
  PAUSED: 'OneDrive 동기화가 일시정지되었습니다. 동기화를 재개해 주세요.',
  CHECK_FAILED: '파일의 클라우드 상태를 확인할 수 없습니다. Windows/OneDrive 환경을 확인해 주세요.',
  TIMEOUT: '다운로드 시간이 초과되었습니다. 네트워크 상태를 확인해 주세요.',
  CANCELLED: '사용자가 다운로드를 취소했습니다.',
  STILL_ONLINE_ONLY: '다운로드 후에도 온라인 전용 상태입니다. OneDrive 동기화 상태를 확인해 주세요.',
  FAILED: '파일을 다운로드하지 못했습니다. OneDrive 동기화 상태를 확인해 주세요.',
};

export class HydrationError extends Error {
  readonly code: HydrationErrorCode;

  constructor(code: HydrationErrorCode, message?: string) {
    super(message ?? ERROR_MESSAGES[code]);
    this.name = 'HydrationError';
    this.code = code;
  }
}

export type HydrateOptions = {
  /** 사용자가 설정에서 하이드레이션을 켠 경우에만 true */
  consent: boolean;
  /** 인덱스에 기록된 파일 크기 (사전 용량 검사용) */
  size?: number;
  /** 취소 신호 */
  signal?: AbortSignal;
  /** 테스트용 주입 */
  readState?: (path: string) => Promise<{ state: 'online-only' | 'local' | 'unknown'; attributes: number | null }>;
  sleep?: (ms: number) => Promise<void>;
  limits?: { maxBytes?: number; maxAttempts?: number; timeoutMs?: number; retryDelayMs?: number };
};

export type HydrateResult = {
  /** 실제로 다운로드를 수행했는지 (false면 이미 로컬 파일) */
  hydrated: boolean;
  attempts: number;
};

function classifyReadError(error: unknown): HydrationErrorCode {
  if (error instanceof HydrationError) return error.code;
  const code = (error as NodeJS.ErrnoException | undefined)?.code ?? '';
  if (code === 'ECANCELED' || code === 'ABORT_ERR') return 'CANCELLED';
  if (code === 'ENOENT') return 'FAILED';
  if (code === 'EACCES' || code === 'EPERM') return 'SIGNED_OUT';
  if (error instanceof Error && error.name === 'AbortError') return 'CANCELLED';
  const message = error instanceof Error ? error.message : String(error);
  if (/signed.?out|authentication|unauthorized|0x8004|login/i.test(message)) return 'SIGNED_OUT';
  if (/paused/i.test(message)) return 'PAUSED';
  if (/offline|network|cloud file not available|0x8007016a/i.test(message)) return 'OFFLINE';
  return 'FAILED';
}

/** 파일을 끝까지 읽어 OneDrive 하이드레이션을 트리거한다. 쓰기는 하지 않는다. */
async function readThrough(
  path: string,
  options: HydrateOptions,
  timeoutMs: number,
  maxBytes: number,
): Promise<void> {
  if (options.signal?.aborted) throw new HydrationError('CANCELLED');
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  let timer: NodeJS.Timeout | null = null;
  try {
    handle = await open(path, 'r');
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new HydrationError('TIMEOUT')), timeoutMs);
    });
    const readAll = (async () => {
      const chunk = HYDRATION_LIMITS.chunkBytes;
      const buffer = Buffer.allocUnsafe(chunk);
      const file = handle!;
      let total = 0;
      for (;;) {
        if (options.signal?.aborted) throw new HydrationError('CANCELLED');
        const { bytesRead } = await file.read(buffer, 0, chunk, total);
        if (bytesRead === 0) break;
        total += bytesRead;
        if (total > maxBytes) throw new HydrationError('TOO_LARGE');
      }
    })();
    await Promise.race([readAll, timeout]);
  } catch (error) {
    throw new HydrationError(classifyReadError(error));
  } finally {
    if (timer) clearTimeout(timer);
    await handle?.close().catch(() => undefined);
  }
}

/**
 * 온라인 전용 파일이면 동의 하에 하이드레이션한다.
 * 이미 로컬 파일이면 아무 다운로드도 하지 않는다.
 */
export async function hydrateOnlineOnlyFile(path: string, options: HydrateOptions): Promise<HydrateResult> {
  const readState = options.readState ?? readCloudFileState;
  const maxAttempts = options.limits?.maxAttempts ?? HYDRATION_LIMITS.maxAttempts;
  const maxBytes = options.limits?.maxBytes ?? HYDRATION_LIMITS.maxBytes;
  const timeoutMs = options.limits?.timeoutMs ?? HYDRATION_LIMITS.timeoutMs;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const before = await readState(path);
  if (before.state === 'unknown') {
    // 확인 불가 상태에서는 내용을 읽지 않는다 (무단 다운로드/오판 방지).
    throw new HydrationError('CHECK_FAILED');
  }
  if (before.state === 'local') return { hydrated: false, attempts: 0 };
  if (!options.consent) throw new HydrationError('ONLINE_ONLY');
  if (typeof options.size === 'number' && options.size > maxBytes) throw new HydrationError('TOO_LARGE');

  let lastError: HydrationError = new HydrationError('FAILED');
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.signal?.aborted) throw new HydrationError('CANCELLED');
    try {
      await readThrough(path, options, timeoutMs, maxBytes);
      const after = await readState(path);
      if (after.state === 'online-only' || after.state === 'unknown') {
        throw new HydrationError(after.state === 'unknown' ? 'CHECK_FAILED' : 'STILL_ONLINE_ONLY');
      }
      return { hydrated: true, attempts: attempt };
    } catch (error) {
      lastError =
        error instanceof HydrationError ? error : new HydrationError(classifyReadError(error));
      if (lastError.code === 'CANCELLED' || lastError.code === 'TOO_LARGE') throw lastError;
      if (attempt < maxAttempts) {
        await sleep((options.limits?.retryDelayMs ?? HYDRATION_LIMITS.retryDelayMs) * attempt);
      }
    }
  }
  throw lastError;
}

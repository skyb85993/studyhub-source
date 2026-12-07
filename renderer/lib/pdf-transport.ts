import { PDFDataRangeTransport } from 'pdfjs-dist';

const MAX_RANGE_BYTES = 256 * 1024;
const MAX_CACHE_BYTES = 4 * 1024 * 1024;

/** Main의 인증된 readRange IPC만 사용하는 bounded PDF.js range transport. */
export class StudyHubRangeTransport extends PDFDataRangeTransport {
  private aborted = false;
  private readonly cache = new Map<string, Uint8Array>();
  private readonly pending = new Map<string, Promise<void>>();
  private cacheBytes = 0;

  constructor(
    private readonly fileId: number,
    length: number,
    private readonly onError?: (error: Error) => void,
  ) {
    super(length, null);
  }

  private remember(key: string, bytes: Uint8Array): void {
    const copy = bytes.slice();
    this.cache.set(key, copy);
    this.cacheBytes += copy.byteLength;
    while (this.cacheBytes > MAX_CACHE_BYTES && this.cache.size > 1) {
      const oldestKey = this.cache.keys().next().value;
      if (typeof oldestKey !== 'string') break;
      const oldest = this.cache.get(oldestKey);
      this.cache.delete(oldestKey);
      this.cacheBytes -= oldest?.byteLength ?? 0;
    }
  }

  override async requestDataRange(begin: number, end: number): Promise<void> {
    if (this.aborted) return;
    if (!Number.isSafeInteger(begin) || !Number.isSafeInteger(end) || begin < 0 || end < begin || end - begin > MAX_RANGE_BYTES) {
      const error = new Error('PDF 읽기 범위가 올바르지 않습니다.');
      this.onError?.(error);
      this.onDataRange(begin, null);
      return;
    }
    const key = `${begin}:${end}`;
    const cached = this.cache.get(key);
    if (cached) {
      // PDF.js worker로 전달되는 배열은 detach되므로 캐시 원본은 전달하지 않는다.
      this.cache.delete(key);
      this.cache.set(key, cached);
      if (!this.aborted) this.onDataRange(begin, cached.slice());
      return;
    }
    const existing = this.pending.get(key);
    if (existing) return existing;

    const request = (async () => {
      try {
        const api = window.studyhub?.document;
        if (!api) throw new Error('프리로드 브리지가 없습니다.');
        const bytes = await api.readRange({ fileId: this.fileId, start: begin, end });
        if (this.aborted) return;
        this.remember(key, bytes);
        this.onDataRange(begin, bytes);
      } catch (cause) {
        if (this.aborted) return;
        const error = cause instanceof Error ? cause : new Error('PDF 범위를 읽지 못했습니다.');
        this.onError?.(error);
        // PDF.js는 requestDataRange의 Promise를 await하지 않으므로 rejection을 방치하지 않는다.
        this.onDataRange(begin, null);
      }
    })();
    this.pending.set(key, request);
    try {
      await request;
    } finally {
      if (this.pending.get(key) === request) this.pending.delete(key);
    }
  }

  override abort(): void {
    this.aborted = true;
    this.cache.clear();
    this.cacheBytes = 0;
    // Main의 최대 256KiB 읽기는 완료될 수 있으나 결과는 더 이상 PDF.js에 전달하지 않는다.
  }
}

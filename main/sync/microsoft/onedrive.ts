/**
 * OneDrive provider (GOAL-6-2): Graph 읽기 전용 탐색/증분 변경/주문형 다운로드.
 * 다운로드는 앱이 승인한 userData 하위 디렉터리에만 저장하고 기존 인덱싱/추출 파이프라인에 연결한다.
 * 계정 전체 일괄 다운로드, 원격 수정/삭제, 임의 경로 쓰기는 하지 않는다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { ProviderAdapter, ExternalItem } from '../provider';
import { SyncError } from '../errors';
import { assertGraphUrl, createGraphClient, GRAPH_BASE, type GraphFetch, type TokenResult } from './graph';

export const ONEDRIVE_MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;

type DriveItem = {
  id: string; name?: string; size?: number; lastModifiedDateTime?: string;
  file?: { mimeType?: string }; folder?: unknown; deleted?: unknown;
  parentReference?: { id?: string; name?: string; path?: string };
  '@microsoft.graph.downloadUrl'?: string;
};
const DOWNLOAD_MAX_RETRIES = 5;

const cursorEncode = (token: string): string => Buffer.from(token, 'utf8').toString('base64url');
const cursorDecode = (cursor: string | null): string | null => {
  if (!cursor) return null;
  try { return Buffer.from(cursor, 'base64url').toString('utf8').slice(0, 2000); } catch { return null; }
};
function safeFileName(raw: string): string {
  const printable = Array.from(raw).map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch)).join('');
  const name = printable.replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 200);
  if (!name || name === '.' || name === '..') throw new SyncError('INVALID_CALLBACK', '안전하지 않은 파일 이름입니다.');
  return name;
}

export function createMicrosoftOneDriveAdapter(options: {
  fetchImpl: GraphFetch;
  getToken(): TokenResult | null;
  refresh?(token: TokenResult): Promise<TokenResult>;
  onToken?(token: TokenResult): void;
  downloadRoot: string;
  onFileImported?: (rootId: string, filePath: string) => void;
  /** 테스트에서 백오프 대기를 주입한다 */
  sleep?: (ms: number) => Promise<void>;
}): ProviderAdapter {
  const graph = createGraphClient(options);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function metadata(fileId: string, signal?: AbortSignal): Promise<DriveItem> {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,300}$/.test(fileId)) {
      throw new SyncError('INVALID_CALLBACK', '파일 식별자가 올바르지 않습니다.');
    }
    return graph.request<DriveItem>(
      `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(fileId)}?$select=id,name,size,lastModifiedDateTime,file,parentReference`,
      { signal },
    );
  }

  /**
   * Main이 전달한 승인 폴더 목록과 파일의 부모/조상 폴더를 Graph로 대조한다.
   * UI 선택만 믿지 않으며 'root'는 사용자가 드라이브 루트를 명시 승인한 경우에만 허용한다.
   */
  async function assertApprovedAncestry(
    item: DriveItem,
    approvedFolderIds: string[],
    signal?: AbortSignal,
  ): Promise<void> {
    if (approvedFolderIds.includes('root')) return;
    const approved = new Set(approvedFolderIds);
    if (approved.size === 0) {
      throw new SyncError('AUTH_FAILED', '승인된 OneDrive 폴더가 없습니다. 먼저 폴더를 승인해 주세요.');
    }
    const seen = new Set<string>();
    let cursor = item.parentReference?.id ?? null;
    for (let depth = 0; depth < 20 && cursor && cursor !== 'root'; depth += 1) {
      if (approved.has(cursor)) return;
      if (seen.has(cursor)) break;
      seen.add(cursor);
      if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,300}$/.test(cursor)) break;
      const parent = await graph.request<DriveItem>(
        `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(cursor)}?$select=id,parentReference`,
        { signal },
      );
      cursor = parent.parentReference?.id ?? null;
    }
    throw new SyncError('AUTH_FAILED', '승인되지 않은 폴더의 파일은 다운로드할 수 없습니다.');
  }

  /** 일시적 오류(429/5xx/네트워크)는 지수 백오프로 재시도하고 취소 신호를 존중한다. */
  async function downloadBytes(url: string, args: {
    total: number; signal?: AbortSignal; onProgress?: (bytes: number, total: number) => void;
  }): Promise<Buffer> {
    let last: SyncError | null = null;
    for (let attempt = 1; attempt <= DOWNLOAD_MAX_RETRIES; attempt += 1) {
      if (args.signal?.aborted) throw new SyncError('CANCELLED', '다운로드가 취소되었습니다.');
      let response;
      try {
        response = await options.fetchImpl(url, {
          signal: args.signal,
          headers: { accept: 'application/octet-stream' },
        });
      } catch {
        if (args.signal?.aborted) throw new SyncError('CANCELLED', '다운로드가 취소되었습니다.');
        last = new SyncError('NETWORK', '다운로드 네트워크 오류가 발생했습니다.', true);
        if (attempt === DOWNLOAD_MAX_RETRIES) break;
        await sleep(200 * 2 ** (attempt - 1));
        continue;
      }
      if (args.signal?.aborted) throw new SyncError('CANCELLED', '다운로드가 취소되었습니다.');
      if (response.ok) {
        const bytes = Buffer.from(await response.arrayBuffer());
        args.onProgress?.(bytes.length, args.total);
        return bytes;
      }
      const retryable = response.status === 429 || response.status >= 500;
      last = new SyncError(retryable ? 'RATE_LIMITED' : 'PROVIDER_ERROR',
        retryable ? '다운로드 요청 한도/서버 오류가 발생했습니다.' : `다운로드 실패 (HTTP ${response.status})`, retryable);
      if (!retryable || attempt === DOWNLOAD_MAX_RETRIES) break;
      const retryAfter = Number(response.headers['retry-after'] ?? '');
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 200 * 2 ** (attempt - 1));
    }
    throw last ?? new SyncError('PROVIDER_ERROR', '다운로드하지 못했습니다.');
  }

  async function saveDownloadedFile(args: {
    accountId: string; fileId: string; name: string; size: number;
    approvedFolderIds: string[];
    signal?: AbortSignal; onProgress?: (bytes: number, total: number) => void;
  }): Promise<{ localPath: string; sha256: string }> {
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(args.accountId)) throw new SyncError('INVALID_CALLBACK', '계정 식별자가 올바르지 않습니다.');
    if (!Number.isSafeInteger(args.size) || args.size < 0 || args.size > ONEDRIVE_MAX_DOWNLOAD_BYTES) {
      throw new SyncError('TOO_LARGE', `다운로드는 파일당 ${Math.floor(ONEDRIVE_MAX_DOWNLOAD_BYTES / 1024 / 1024)}MB 이하만 지원합니다.`);
    }
    const item = await metadata(args.fileId, args.signal);
    if (item.id !== args.fileId) throw new SyncError('PROVIDER_ERROR', '파일 identity가 일치하지 않습니다.');
    if (item.size !== undefined && Number(item.size) !== args.size) throw new SyncError('PROVIDER_ERROR', '파일 크기가 변경되었습니다. 다시 시도해 주세요.');
    if (!item.file) throw new SyncError('PROVIDER_ERROR', '폴더는 다운로드할 수 없습니다.');
    await assertApprovedAncestry(item, args.approvedFolderIds, args.signal);

    const fresh = await graph.request<DriveItem & { '@microsoft.graph.downloadUrl'?: string }>(
      `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(args.fileId)}`, { signal: args.signal },
    );
    const downloadUrl = fresh['@microsoft.graph.downloadUrl'];
    if (!downloadUrl) throw new SyncError('PROVIDER_ERROR', '다운로드 URL을 받지 못했습니다.');
    assertGraphUrl(downloadUrl);

    const dir = resolve(join(options.downloadRoot, args.accountId));
    const root = resolve(options.downloadRoot);
    if (!dir.startsWith(root + sep)) throw new SyncError('INVALID_CALLBACK', '승인된 다운로드 폴더 밖입니다.');
    await mkdir(dir, { recursive: true });
    const fileName = safeFileName(args.name);
    const localPath = join(dir, `${args.fileId}-${fileName}`.slice(0, 240));

    const bytes = await downloadBytes(downloadUrl, { total: args.size, signal: args.signal, onProgress: args.onProgress });
    if (bytes.length > ONEDRIVE_MAX_DOWNLOAD_BYTES) throw new SyncError('TOO_LARGE', '다운로드 크기 한도를 초과했습니다.');
    if (bytes.length !== args.size) throw new SyncError('PROVIDER_ERROR', '다운로드한 파일 크기가 일치하지 않습니다.');
    if (args.signal?.aborted) throw new SyncError('CANCELLED', '다운로드가 취소되었습니다.');
    args.onProgress?.(bytes.length, args.size);
    // 임시 파일에 쓴 뒤 atomic rename — 중단/실패 시 최종 파일이 부분 저장되지 않는다.
    const tempPath = `${localPath}.tmp-${randomUUID()}`;
    try {
      await writeFile(tempPath, bytes, { mode: 0o600 });
      if (args.signal?.aborted) throw new SyncError('CANCELLED', '다운로드가 취소되었습니다.');
      await rename(tempPath, localPath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    options.onFileImported?.(args.accountId, localPath);
    return { localPath, sha256 };
  }

  return {
    id: 'onedrive',
    displayName: 'OneDrive',
    scopes: ['offline_access', 'Files.Read'],
    capabilities: { read: true, incremental: true, import: true, write: false, download: false },
    async fetchPage(args) {
      // 커서는 링크 전체를 저장한다. 다음 호출에서는 링크를 그대로 재사용해야增量 복구가 동작한다.
      // (링크를 다시 $token= 로 감싸면 Graph가 잘못된 delta 토큰으로 응답한다.)
      const storedLink = cursorDecode(args.cursor);
      let url = `${GRAPH_BASE}/me/drive/root/delta`;
      if (storedLink) {
        if (storedLink.length > 4000) throw new SyncError('INVALID_CALLBACK', '저장된 동기화 커서가 너무 깁니다.');
        assertGraphUrl(storedLink);
        url = storedLink;
      }
      const response = await graph.request<{
        value?: DriveItem[]; '@odata.deltaLink'?: string; '@odata.nextLink'?: string;
      }>(url, { signal: args.signal });
      const items: ExternalItem[] = [];
      for (const item of response.value ?? []) {
        if (!item.id || item.deleted) continue;
        if (item.folder) continue; // 폴더는 탐색 UI에서만 표시
        items.push({
          externalId: `file:${item.id}`,
          kind: 'file',
          title: String(item.name ?? '이름 없음').slice(0, 500),
          updatedAt: item.lastModifiedDateTime ?? new Date().toISOString(),
          payload: {
            provider: 'onedrive', fileId: item.id, name: String(item.name ?? ''),
            size: Number(item.size ?? 0), mimeType: String(item.file?.mimeType ?? ''),
          },
        });
      }
      // nextLink가 있으면 남은 페이지를 먼저 따라가고, 마지막에 받은 deltaLink를 다음 증분 커서로 저장한다.
      const next = response['@odata.nextLink'] ?? response['@odata.deltaLink'] ?? null;
      return {
        items,
        nextCursor: next ? cursorEncode(next) : null,
        hasMore: Boolean(response['@odata.nextLink']),
      };
    },
    async browse(folderId, signal) {
      const url = folderId
        ? `${GRAPH_BASE}/me/drive/items/${encodeURIComponent(folderId)}/children?$top=200`
        : `${GRAPH_BASE}/me/drive/root/children?$top=200`;
      const rows = await graph.paginate<DriveItem>(url, {}, signal);
      return rows.map((row) => ({
        id: String(row.id), name: String(row.name ?? ''), isFolder: Boolean(row.folder),
        size: row.size === undefined ? null : Number(row.size),
        modifiedAt: row.lastModifiedDateTime ?? null,
      }));
    },
    download: saveDownloadedFile,
  };
}

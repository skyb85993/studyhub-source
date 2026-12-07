/**
 * Google Drive provider (GOAL-6-3): 읽기 전용 탐색/변경분/주문형 다운로드.
 * 승인 폴더 계층은 Main DB 목록과 Graph 대응 API(files.get parents)로 검증하고, 업로드/수정은 하지 않는다.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { ProviderAdapter, ExternalItem } from '../provider';
import { SyncError } from '../errors';
import { createGoogleClient, type GoogleFetch, type TokenResult } from './http';
import { GOOGLE_SCOPES } from './auth';

export const GOOGLE_MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const API = 'https://www.googleapis.com/drive/v3';

type DriveFile = {
  id?: string; name?: string; mimeType?: string; size?: string | number;
  modifiedTime?: string; parents?: string[]; trashed?: boolean;
};

const EXPORT_MIME: Record<string, string> = {
  'application/vnd.google-apps.document': 'application/pdf',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
  'application/vnd.google-apps.presentation': 'application/pdf',
  'application/vnd.google-apps.drawing': 'application/pdf',
};

function safeFileName(raw: string): string {
  const printable = Array.from(raw).map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch)).join('');
  const name = printable.replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 200);
  if (!name || name === '.' || name === '..') throw new SyncError('INVALID_CALLBACK', '안전하지 않은 파일 이름입니다.');
  return name;
}

export function createGoogleDriveAdapter(options: {
  fetchImpl: GoogleFetch;
  getToken(): TokenResult | null;
  refresh?(token: TokenResult): Promise<TokenResult>;
  onToken?(token: TokenResult): void;
  downloadRoot: string;
  onFileImported?: (accountId: string, localPath: string) => void;
  sleep?: (ms: number) => Promise<void>;
}): ProviderAdapter {
  const client = createGoogleClient(options);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  async function fileMeta(fileId: string, signal?: AbortSignal): Promise<DriveFile> {
    if (!/^[A-Za-z0-9._~-]{1,500}$/.test(fileId)) throw new SyncError('INVALID_CALLBACK', '파일 식별자가 올바르지 않습니다.');
    return client.request<DriveFile>(`${API}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,size,modifiedTime,parents,trashed`, { signal });
  }

  async function assertApprovedAncestry(meta: DriveFile, approved: string[], signal?: AbortSignal): Promise<void> {
    if (approved.includes('root')) return;
    if (approved.length === 0) throw new SyncError('AUTH_FAILED', '승인된 Google Drive 폴더가 없습니다.');
    const allowed = new Set(approved);
    const seen = new Set<string>();
    let cursor = meta.parents?.[0] ?? null;
    for (let depth = 0; depth < 20 && cursor && cursor !== 'root'; depth += 1) {
      if (allowed.has(cursor)) return;
      if (seen.has(cursor)) break;
      seen.add(cursor);
      if (!/^[A-Za-z0-9._~-]{1,500}$/.test(cursor)) break;
      const parent = await client.request<DriveFile>(
        `${API}/files/${encodeURIComponent(cursor)}?fields=id,parents`, { signal },
      );
      cursor = parent.parents?.[0] ?? null;
    }
    throw new SyncError('AUTH_FAILED', '승인되지 않은 폴더의 파일은 다운로드할 수 없습니다.');
  }

  async function downloadBytes(url: string, total: number, args: {
    signal?: AbortSignal; onProgress?: (bytes: number, total: number) => void;
  }): Promise<Buffer> {
    let last: SyncError | null = null;
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      if (args.signal?.aborted) throw new SyncError('CANCELLED', '다운로드가 취소되었습니다.');
      let response;
      try {
        response = await options.fetchImpl(url, { signal: args.signal, headers: { accept: 'application/octet-stream' } });
      } catch {
        if (args.signal?.aborted) throw new SyncError('CANCELLED', '다운로드가 취소되었습니다.');
        last = new SyncError('NETWORK', '다운로드 네트워크 오류가 발생했습니다.', true);
        if (attempt === 5) break;
        await sleep(200 * 2 ** (attempt - 1));
        continue;
      }
      if (args.signal?.aborted) throw new SyncError('CANCELLED', '다운로드가 취소되었습니다.');
      if (response.ok) {
        const bytes = Buffer.from(await response.arrayBuffer());
        args.onProgress?.(bytes.length, total);
        return bytes;
      }
      const retryable = response.status === 429 || response.status >= 500;
      last = new SyncError(retryable ? 'RATE_LIMITED' : 'PROVIDER_ERROR',
        retryable ? '다운로드 요청 한도/서버 오류가 발생했습니다.' : `다운로드 실패 (HTTP ${response.status})`, retryable);
      if (!retryable || attempt === 5) break;
      const retryAfter = Number(response.headers['retry-after'] ?? '');
      await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 200 * 2 ** (attempt - 1));
    }
    throw last ?? new SyncError('PROVIDER_ERROR', '다운로드하지 못했습니다.');
  }

  return {
    id: 'google-drive',
    displayName: 'Google Drive',
    scopes: [...GOOGLE_SCOPES.driveRead],
    capabilities: { read: true, incremental: true, import: true, write: false, download: false },
    async fetchPage(args) {
      let pageToken = args.cursor;
      if (!pageToken) {
        const start = await client.request<{ startPageToken: string }>(`${API}/changes/startPageToken`);
        pageToken = start.startPageToken;
      }
      const page = await client.request<{
        changes?: Array<{ fileId?: string; file?: DriveFile; removed?: boolean }>;
        nextPageToken?: string; newStartPageToken?: string;
      }>(`${API}/changes?pageToken=${encodeURIComponent(pageToken!)}&spaces=drive&fields=nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,mimeType,size,modifiedTime,parents,trashed))`, { signal: args.signal });
      const items: ExternalItem[] = [];
      for (const change of page.changes ?? []) {
        const file = change.file;
        if (change.removed || !file?.id || file.trashed || !file.name) continue;
        items.push({
          externalId: `file:${file.id}`, kind: 'file', title: file.name.slice(0, 500),
          updatedAt: file.modifiedTime ?? new Date().toISOString(),
          payload: {
            provider: 'google-drive', fileId: file.id, name: file.name,
            mimeType: String(file.mimeType ?? ''), size: Number(file.size ?? 0),
            parents: Array.isArray(file.parents) ? file.parents : [],
          },
        });
      }
      const cursor = page.nextPageToken ?? page.newStartPageToken ?? null;
      return { items, nextCursor: cursor, hasMore: Boolean(page.nextPageToken) };
    },
    async browse(folderId, signal) {
      const parent = folderId ?? 'root';
      const q = `'${parent.replace(/'/g, "\\'")}' in parents and trashed = false`;
      const rows = await client.paginate<DriveFile>(`${API}/files`, {
        q, fields: 'files(id,name,mimeType,size,modifiedTime,parents),nextPageToken', pageSize: '200',
      }, signal);
      return rows.map((row) => ({
        id: String(row.id ?? ''), name: String(row.name ?? ''),
        isFolder: String(row.mimeType ?? '').includes('folder'),
        size: row.size === undefined ? null : Number(row.size),
        modifiedAt: row.modifiedTime ?? null,
      }));
    },
    async download(args) {
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(args.accountId)) throw new SyncError('INVALID_CALLBACK', '계정 식별자가 올바르지 않습니다.');
      if (!Number.isSafeInteger(args.size) || args.size < 0 || args.size > GOOGLE_MAX_DOWNLOAD_BYTES) {
        throw new SyncError('TOO_LARGE', `다운로드는 파일당 ${Math.floor(GOOGLE_MAX_DOWNLOAD_BYTES / 1024 / 1024)}MB 이하만 지원합니다.`);
      }
      const meta = await fileMeta(args.fileId, args.signal);
      if (!meta.id || meta.id !== args.fileId) throw new SyncError('PROVIDER_ERROR', '파일 identity가 일치하지 않습니다.');
      if (meta.size !== undefined && Number(meta.size) !== args.size) throw new SyncError('PROVIDER_ERROR', '파일 크기가 변경되었습니다. 다시 시도해 주세요.');
      await assertApprovedAncestry(meta, args.approvedFolderIds, args.signal);

      const exportMime = meta.mimeType ? EXPORT_MIME[meta.mimeType] : undefined;
      const url = exportMime
        ? `${API}/files/${encodeURIComponent(args.fileId)}/export?mimeType=${encodeURIComponent(exportMime)}`
        : `${API}/files/${encodeURIComponent(args.fileId)}?alt=media`;
      const dir = resolve(join(options.downloadRoot, args.accountId));
      const root = resolve(options.downloadRoot);
      if (!dir.startsWith(root + sep)) throw new SyncError('INVALID_CALLBACK', '승인된 다운로드 폴더 밖입니다.');
      await mkdir(dir, { recursive: true });
      const name = safeFileName(args.name);
      const finalName = exportMime ? `${name}.${exportMime === 'text/csv' ? 'csv' : 'pdf'}` : name;
      const localPath = join(dir, `${args.fileId}-${finalName}`.slice(0, 240));
      const bytes = await downloadBytes(url, args.size, args);
      if (bytes.length > GOOGLE_MAX_DOWNLOAD_BYTES) throw new SyncError('TOO_LARGE', '다운로드 크기 한도를 초과했습니다.');
      if (!exportMime && bytes.length !== args.size) throw new SyncError('PROVIDER_ERROR', '다운로드한 파일 크기가 일치하지 않습니다.');
      if (args.signal?.aborted) throw new SyncError('CANCELLED', '다운로드가 취소되었습니다.');
      const temp = `${localPath}.tmp-${randomUUID()}`;
      try {
        await writeFile(temp, bytes, { mode: 0o600 });
        if (args.signal?.aborted) throw new SyncError('CANCELLED', '다운로드가 취소되었습니다.');
        await rename(temp, localPath);
      } catch (error) {
        await rm(temp, { force: true }).catch(() => undefined);
        throw error;
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      options.onFileImported?.(args.accountId, localPath);
      return { localPath, sha256 };
    },
  };
}

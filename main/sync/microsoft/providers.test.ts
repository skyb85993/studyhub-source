import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMicrosoftTodoAdapter } from './todo';
import { createMicrosoftOneDriveAdapter, ONEDRIVE_MAX_DOWNLOAD_BYTES } from './onedrive';
import { mockFetch, response } from './mock-http';
import type { TokenResult } from './graph';
import { SyncError } from '../errors';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { try { rmSync(d, { recursive: true, force: true }); } catch { /* 잠금 허용 */ } } });
const token: TokenResult = { accessToken: 'a', refreshToken: 'r', expiresAt: null, scopes: [], obtainedAt: '' };

describe('Microsoft To Do 어댑터', () => {
  it('delta 커서로 증분 가져오기와 안정 ID/중복 제거를 지원한다', async () => {
    const task = (id: string) => ({
      id, title: `과제 ${id}`, status: 'notStarted', importance: 'high',
      dueDateTime: { dateTime: '2026-11-30T09:00:00.0000', timeZone: 'UTC' },
      lastModifiedDateTime: '2026-11-24T00:00:00Z',
    });
    const deltaLink = 'https://graph.microsoft.com/v1.0/me/todo/lists/list1/tasks/delta?$deltatoken=abc';
    const nextLink = 'https://graph.microsoft.com/v1.0/me/todo/lists/list1/tasks/delta?$deltatoken=def';
    const adapter = createMicrosoftTodoAdapter({
      getToken: () => token,
      fetchImpl: mockFetch((url) => {
        if (url.includes('/me/todo/lists?')) return response(200, { value: [{ id: 'list1', displayName: '할 일' }] });
        if (url.includes('$deltatoken=abc')) return response(200, { value: [task('t3'), task('t3')], '@odata.deltaLink': nextLink });
        if (url.includes('/tasks/delta')) return response(200, { value: [task('t1'), task('t2')], '@odata.deltaLink': deltaLink });
        return response(404, {});
      }),
    });
    const first = await adapter.fetchPage({ accountId: 'a', cursor: null });
    expect(first.items).toHaveLength(2);
    expect(first.items[0].externalId).toBe('list1:t1');
    expect(first.items[0].payload).toMatchObject({ listId: 'list1', importance: 'high' });
    expect(String(first.items[0].payload.dueAt)).toContain('2026-11-30');
    const second = await adapter.fetchPage({ accountId: 'a', cursor: first.nextCursor });
    expect(second.items.map((i) => i.externalId)).toEqual(['list1:t3']);
  });

  it('명시적 addTask는 POST로 전달되며 자동 쓰기는 없다', async () => {
    const bodies: string[] = [];
    const post = vi.fn((body: string) => { bodies.push(body); return response(201, { id: 'created-task' }); });
    const adapter = createMicrosoftTodoAdapter({
      getToken: () => token,
      fetchImpl: mockFetch((_url, init) => {
        if (init?.method === 'POST') { post(init.body ?? ''); return response(201, { id: 'created-task' }); }
        return response(200, { value: [] });
      }),
    });
    const created = await adapter.addTask!({ listId: 'list1', title: '새 할 일' });
    expect(created.id).toBe('created-task');
    expect(bodies[0]).toContain('새 할 일');
    expect(adapter.capabilities.write).toBe(false);
  });
});

describe('OneDrive 어댑터', () => {
  function fixture() {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-onedrive-'));
    dirs.push(dir);
    const bytes = Buffer.from('hello onedrive file');
    const downloadUrl = 'https://contemy.sharepoint.com/_layouts/download.aspx?doc=file1';
    const onFileImported = vi.fn();
    const fetchImpl = mockFetch((url) => {
      if (url.includes('/root/delta')) return response(200, {
        value: [
          { id: 'file1', name: 'report.txt', size: bytes.length, lastModifiedDateTime: '2026-11-24T00:00:00Z', file: { mimeType: 'text/plain' } },
          { id: 'folder1', name: '폴더', folder: {} },
        ],
        '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/me/drive/root/delta?$token=xyz',
      });
      if (url.includes('/children')) return response(200, {
        value: [
          { id: 'file1', name: 'report.txt', size: bytes.length, file: {} },
          { id: 'folder1', name: '폴더', folder: {} },
        ],
      });
      if (url.includes('download.aspx')) {
        return { status: 200, ok: true, headers: {}, json: async () => ({}), text: async () => '', arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
      }
      if (url.includes('/me/drive/items/folder1')) return response(200, { id: 'folder1', parentReference: { id: 'root' } });
      if (url.includes('/me/drive/items/file1')) return response(200, {
        id: 'file1', name: 'report.txt', size: bytes.length, file: { mimeType: 'text/plain' },
        parentReference: { id: 'folder1', name: '승인 폴더' },
        '@microsoft.graph.downloadUrl': downloadUrl,
      });
      return response(404, {});
    });
    const adapter = createMicrosoftOneDriveAdapter({ getToken: () => token, fetchImpl, downloadRoot: dir, onFileImported });
    return { adapter, dir, onFileImported, bytes, downloadUrl };
  }

  it('delta 변경분에서 파일만 가져오고 폴더는 제외한다', async () => {
    const { adapter } = fixture();
    const page = await adapter.fetchPage({ accountId: 'acct-1', cursor: null });
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({ externalId: 'file:file1', kind: 'file', title: 'report.txt' });
    expect(page.nextCursor).toBeTruthy();
  });

  it('여러 delta 페이지를 순회하고 저장된 링크로 커서 복구가 동작한다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-onedrive-pages-'));
    dirs.push(dir);
    const page2 = 'https://graph.microsoft.com/v1.0/me/drive/root/delta?$skiptoken=page2';
    const deltaLink = 'https://graph.microsoft.com/v1.0/me/drive/root/delta?$token=abc123';
    const nextDelta = 'https://graph.microsoft.com/v1.0/me/drive/root/delta?$token=def456';
    const requested: string[] = [];
    const adapter = createMicrosoftOneDriveAdapter({
      getToken: () => token,
      downloadRoot: dir,
      fetchImpl: mockFetch((url) => {
        requested.push(url);
        if (url === page2) return response(200, {
          value: [{ id: 'file2', name: 'two.txt', size: 2, file: {}, lastModifiedDateTime: '2026-11-24T00:00:01Z' }],
          '@odata.deltaLink': deltaLink,
        });
        if (url === deltaLink) return response(200, {
          value: [{ id: 'file3', name: 'three.txt', size: 3, file: {}, lastModifiedDateTime: '2026-11-24T00:00:02Z' }],
          '@odata.deltaLink': nextDelta,
        });
        return response(200, {
          value: [{ id: 'file1', name: 'one.txt', size: 1, file: {}, lastModifiedDateTime: '2026-11-24T00:00:00Z' }],
          '@odata.nextLink': page2,
        });
      }),
    });
    const first = await adapter.fetchPage({ accountId: 'acct-1', cursor: null });
    expect(first.items.map((i) => i.externalId)).toEqual(['file:file1']);
    expect(first.hasMore).toBe(true);
    const second = await adapter.fetchPage({ accountId: 'acct-1', cursor: first.nextCursor });
    expect(second.items.map((i) => i.externalId)).toEqual(['file:file2']);
    expect(second.hasMore).toBe(false);
    const third = await adapter.fetchPage({ accountId: 'acct-1', cursor: second.nextCursor });
    expect(third.items.map((i) => i.externalId)).toEqual(['file:file3']);
    // 저장된 링크를 그대로 재사용해야 한다 (링크를 $token= 으로 다시 감싸면 안 됨)
    expect(requested[1]).toBe(page2);
    expect(requested[2]).toBe(deltaLink);
    expect(third.nextCursor).toBeTruthy();
  });

  it('폴더 탐색과 주문형 다운로드가 앱 전용 경로에 저장된다', async () => {
    const { adapter, dir, onFileImported, bytes } = fixture();
    const browsing = await adapter.browse!(null);
    expect(browsing).toHaveLength(2);
    const downloaded = await adapter.download!({ accountId: 'acct-1', fileId: 'file1', name: 'report.txt', size: bytes.length, approvedFolderIds: ['folder1'] });
    expect(readFileSync(downloaded.localPath)).toEqual(bytes);
    expect(downloaded.localPath.startsWith(dir)).toBe(true);
    expect(onFileImported).toHaveBeenCalledWith('acct-1', downloaded.localPath);
  });

  it('용량 한도와 안전하지 않은 파일명을 거부한다', async () => {
    const { adapter, bytes } = fixture();
    await expect(adapter.download!({ accountId: 'acct-1', fileId: 'file1', name: 'report.txt', size: ONEDRIVE_MAX_DOWNLOAD_BYTES + 1, approvedFolderIds: ['folder1'] }))
      .rejects.toMatchObject({ code: 'TOO_LARGE' });
    const sanitized = await adapter.download!({ accountId: 'acct-1', fileId: 'file1', name: '..\\evil.txt', size: bytes.length, approvedFolderIds: ['folder1'] });
    expect(sanitized.localPath).not.toContain('\\evil.txt');
    expect(sanitized.localPath.split(/[\\/]/).pop()).toContain('evil.txt');
  });

  it('승인되지 않은 조상 폴더의 파일 다운로드를 Main 전달 목록으로 거부한다', async () => {
    const { adapter, bytes } = fixture();
    await expect(adapter.download!({
      accountId: 'acct-1', fileId: 'file1', name: 'report.txt', size: bytes.length,
      approvedFolderIds: ['다른-폴더'],
    })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    await expect(adapter.download!({
      accountId: 'acct-1', fileId: 'file1', name: 'report.txt', size: bytes.length,
      approvedFolderIds: [],
    })).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    // 'root'를 명시 승인한 경우에만 허용
    await expect(adapter.download!({
      accountId: 'acct-1', fileId: 'file1', name: 'report.txt', size: bytes.length,
      approvedFolderIds: ['root'],
    })).resolves.toMatchObject({ sha256: expect.any(String) });
  });

  it('일시적 429는 백오프로 재시도하고 실패 시 임시 파일을 남기지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-onedrive-retry-'));
    dirs.push(dir);
    const bytes = Buffer.from('retry bytes');
    const sleep = vi.fn(async () => undefined);
    let attempts = 0;
    const adapter = createMicrosoftOneDriveAdapter({
      getToken: () => token,
      downloadRoot: dir,
      sleep,
      fetchImpl: mockFetch((url) => {
        if (url.includes('/me/drive/items/file1')) return response(200, {
          id: 'file1', name: 'report.txt', size: bytes.length, file: {},
          parentReference: { id: 'root' },
          '@microsoft.graph.downloadUrl': 'https://contemy.sharepoint.com/_layouts/download.aspx?doc=file1',
        });
        if (url.includes('download.aspx')) {
          attempts += 1;
          return attempts < 3 ? response(429, { error: 'throttled' }, { 'retry-after': '0' }) : {
            status: 200, ok: true, headers: {}, json: async () => ({}), text: async () => '',
            arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
          };
        }
        return response(404, {});
      }),
    });
    const result = await adapter.download!({
      accountId: 'acct-1', fileId: 'file1', name: 'report.txt', size: bytes.length,
      approvedFolderIds: ['root'],
    });
    expect(attempts).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(readFileSync(result.localPath)).toEqual(bytes);
    expect(readdirSync(dir).some((n) => n.startsWith('.'))).toBe(false);

    // 5회 모두 실패하면 최종 파일/임시 파일이 남지 않는다
    let failAttempts = 0;
    const failing = createMicrosoftOneDriveAdapter({
      getToken: () => token,
      downloadRoot: dir,
      sleep,
      fetchImpl: mockFetch((url) => {
        if (url.includes('/me/drive/items/file1')) return response(200, {
          id: 'file1', name: 'report.txt', size: bytes.length, file: {}, parentReference: { id: 'root' },
          '@microsoft.graph.downloadUrl': 'https://contemy.sharepoint.com/_layouts/download.aspx?doc=file1',
        });
        if (url.includes('download.aspx')) { failAttempts += 1; return response(503, { error: 'down' }); }
        return response(404, {});
      }),
    });
    await expect(failing.download!({
      accountId: 'acct-1', fileId: 'file1', name: 'fail.txt', size: bytes.length,
      approvedFolderIds: ['root'],
    })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(failAttempts).toBe(5);
    expect(readdirSync(dir).filter((n) => n.includes('fail.txt'))).toHaveLength(0);
  });

  it('취소 신호가 있으면 다운로드를 중단한다', async () => {
    const { adapter, bytes } = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(adapter.download!({ accountId: 'acct-1', fileId: 'file1', name: 'report.txt', size: bytes.length, approvedFolderIds: ['folder1'], signal: controller.signal }))
      .rejects.toBeInstanceOf(SyncError);
  });
});

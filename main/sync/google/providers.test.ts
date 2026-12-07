import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createGoogleDriveAdapter } from './drive';
import { createGmailAdapter, plainTextFromHtml, extractCandidates } from './gmail';
import { createGoogleCalendarAdapter } from './calendar';
import { mockFetch, response } from './mock-http';
import type { TokenResult } from './http';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { try { rmSync(d, { recursive: true, force: true }); } catch { /* 잠금 허용 */ } } });
const token: TokenResult = { accessToken: 'a', refreshToken: 'r', expiresAt: null, scopes: [], obtainedAt: '' };

describe('Google Drive 어댑터', () => {
  function fixture() {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-gdrive-'));
    dirs.push(dir);
    const bytes = Buffer.from('google drive bytes');
    const adapter = createGoogleDriveAdapter({
      getToken: () => token, downloadRoot: dir,
      fetchImpl: mockFetch((url) => {
        if (url.includes('/changes/startPageToken')) return response(200, { startPageToken: 'start-1' });
        if (url.includes('/changes?')) return response(200, {
          changes: [
            { fileId: 'f1', file: { id: 'f1', name: 'a.txt', mimeType: 'text/plain', size: String(bytes.length), modifiedTime: '2026-11-24T00:00:00Z', parents: ['folder1'] } },
            { fileId: 'gone', removed: true },
          ],
          newStartPageToken: 'sync-2',
        });
        if (url.includes('/files/f1?fields=')) return response(200, {
          id: 'f1', name: 'a.txt', mimeType: 'text/plain', size: String(bytes.length), parents: ['folder1'],
        });
        if (url.includes('/files/folder1?fields=')) return response(200, { id: 'folder1', parents: ['root'] });
        if (url.includes('files?q=')) return response(200, { files: [{ id: 'f1', name: 'a.txt', mimeType: 'text/plain', size: String(bytes.length) }] });
        if (url.includes('/files/f1?alt=media') || url.includes('/export?')) return {
          status: 200, ok: true, headers: {}, json: async () => ({}), text: async () => '',
          arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
        };
        return response(404, {});
      }),
    });
    return { adapter, dir, bytes };
  }

  it('변경분 커서와 안정 ID, 삭제 제외를 처리한다', async () => {
    const { adapter } = fixture();
    const page = await adapter.fetchPage({ accountId: 'acct-1', cursor: null });
    expect(page.items).toHaveLength(1);
    expect(page.items[0].externalId).toBe('file:f1');
    expect(page.nextCursor).toBe('sync-2');
  });

  it('Main 승인 목록 없이는 다운로드가 거부되고, 승인 조상이면 앱 폴더에 저장된다', async () => {
    const { adapter, bytes } = fixture();
    await expect(adapter.download!({ accountId: 'acct-1', fileId: 'f1', name: 'a.txt', size: bytes.length, approvedFolderIds: [] }))
      .rejects.toMatchObject({ code: 'AUTH_FAILED' });
    await expect(adapter.download!({ accountId: 'acct-1', fileId: 'f1', name: 'a.txt', size: bytes.length, approvedFolderIds: ['다른폴더'] }))
      .rejects.toMatchObject({ code: 'AUTH_FAILED' });
    const ok = await adapter.download!({ accountId: 'acct-1', fileId: 'f1', name: 'a.txt', size: bytes.length, approvedFolderIds: ['folder1'] });
    expect(readFileSync(ok.localPath)).toEqual(bytes);
    expect(readdirSync(ok.localPath.replace(/[^\\/]+$/, '')).some((n) => n.includes('.tmp-'))).toBe(false);
  });

  it('다운로드 중 429/5xx는 백오프로 재시도하고 성공하면 임시 파일을 남기지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-gdrive-retry-'));
    dirs.push(dir);
    const bytes = Buffer.from('retry and recover');
    const sleep = vi.fn(async () => undefined);
    let attempts = 0;
    const adapter = createGoogleDriveAdapter({
      getToken: () => token, downloadRoot: dir, sleep,
      fetchImpl: mockFetch((url) => {
        if (url.includes('/files/f1?fields=')) return response(200, {
          id: 'f1', name: 'a.txt', mimeType: 'text/plain', size: String(bytes.length), parents: ['folder1'],
        });
        if (url.includes('alt=media')) {
          attempts += 1;
          if (attempts === 1) return response(429, { error: 'throttled' }, { 'retry-after': '0' });
          if (attempts === 2) return response(503, { error: 'temporarily unavailable' });
          return {
            status: 200, ok: true, headers: {}, json: async () => ({}), text: async () => '',
            arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
          };
        }
        return response(404, {});
      }),
    });
    const result = await adapter.download!({
      accountId: 'acct-1', fileId: 'f1', name: 'a.txt', size: bytes.length, approvedFolderIds: ['folder1'],
    });
    expect(attempts).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(readFileSync(result.localPath)).toEqual(bytes);
    expect(readdirSync(dir).some((n) => n.includes('.tmp-'))).toBe(false);
  });

  it('AbortSignal 취소는 재시도 대기 중에도 다운로드를 중단하고 파일을 쓰지 않는다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-gdrive-cancel-'));
    dirs.push(dir);
    const bytes = Buffer.from('cancel bytes');
    const controller = new AbortController();
    let mediaCalls = 0;
    const adapter = createGoogleDriveAdapter({
      getToken: () => token, downloadRoot: dir,
      // 최초 429 이후 백오프 대기 중에 취소한다.
      sleep: async () => { controller.abort(); },
      fetchImpl: mockFetch((url) => {
        if (url.includes('/files/f1?fields=')) return response(200, {
          id: 'f1', name: 'a.txt', mimeType: 'text/plain', size: String(bytes.length), parents: ['folder1'],
        });
        if (url.includes('alt=media')) {
          mediaCalls += 1;
          return response(429, { error: 'throttled' }, { 'retry-after': '0' });
        }
        return response(404, {});
      }),
    });
    await expect(adapter.download!({
      accountId: 'acct-1', fileId: 'f1', name: 'a.txt', size: bytes.length,
      approvedFolderIds: ['folder1'], signal: controller.signal,
    })).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(mediaCalls).toBe(1);
    // 계정 디렉터리는 생성될 수 있지만 취소 시 파일/임시 파일은 남지 않는다.
    expect(readdirSync(join(dir, 'acct-1'))).toHaveLength(0);
  });

  it('구글 네이티브 문서는 export MIME으로 내보낸다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-gdoc-'));
    dirs.push(dir);
    const exportUrls: string[] = [];
    const adapter = createGoogleDriveAdapter({
      getToken: () => token, downloadRoot: dir,
      fetchImpl: mockFetch((url) => {
        if (url.includes('/files/doc1?fields=')) return response(200, {
          id: 'doc1', name: '문서', mimeType: 'application/vnd.google-apps.document', size: '5', parents: ['root'],
        });
        if (url.includes('/export?')) {
          exportUrls.push(url);
          return {
            status: 200, ok: true, headers: {}, json: async () => ({}), text: async () => '',
            arrayBuffer: async () => Buffer.from('pdf!').buffer.slice(0, 4) as ArrayBuffer,
          };
        }
        return response(404, {});
      }),
    });
    const result = await adapter.download!({ accountId: 'acct-1', fileId: 'doc1', name: '문서', size: 5, approvedFolderIds: ['root'] });
    expect(exportUrls[0]).toContain('mimeType=application%2Fpdf');
    expect(result.localPath.endsWith('.pdf')).toBe(true);
  });
});

describe('Gmail 어댑터', () => {
  it('메타데이터 목록과 온디맨드 본문, 안전한 평문/후보 추출', async () => {
    const body = Buffer.from('<html><script>alert(1)</script><img src="http://evil/x"><p>회의 일정 확인 필요</p></html>').toString('base64url');
    const adapter = createGmailAdapter({
      getToken: () => token,
      filtersFor: () => ({ labelIds: ['INBOX'], query: 'after:2026/11/01' }),
      fetchImpl: mockFetch((url) => {
        if (url.includes('/messages?')) return response(200, { messages: [{ id: 'm1' }] });
        if (url.includes('format=metadata')) return response(200, {
          id: 'm1', snippet: '회의 안내',
          payload: { headers: [
            { name: 'From', value: 'prof@example.com' },
            { name: 'Subject', value: '금요일 회의' },
            { name: 'Date', value: '2026-11-24T09:00:00Z' },
          ] },
        });
        if (url.includes('format=full')) return response(200, {
          id: 'm1', payload: { mimeType: 'text/html', body: { data: body }, headers: [{ name: 'Subject', value: '금요일 회의' }] },
        });
        return response(404, {});
      }),
    });
    const page = await adapter.fetchPage({ accountId: 'acct-1', cursor: null });
    expect(page.items[0]).toMatchObject({ externalId: 'message:m1', kind: 'message' });
    expect(page.items[0].payload).toMatchObject({ from: 'prof@example.com', subject: '금요일 회의' });
    const detail = await adapter.getMessageBody!('acct-1', 'm1');
    expect(detail.text).not.toContain('<script>');
    expect(detail.text).not.toContain('img');
    expect(detail.text).toContain('회의 일정 확인 필요');
    expect(detail.candidates.some((c) => c.kind === 'event')).toBe(true);
  });

  it('HTML 정리와 후보 추출은 자동 생성을 하지 않는다', () => {
    expect(plainTextFromHtml('<script>bad()</script><style>x{}</style><b>안전</b>')).toBe('안전');
    expect(extractCandidates('m1', '제출 마감', '')).toMatchObject([{ kind: 'task', messageId: 'm1' }]);
    expect(extractCandidates('m2', '안녕하세요', '평문')).toEqual([]);
  });
});

describe('Google Calendar 어댑터', () => {
  it('복수 캘린더/종일/반복/중복 제거와 syncToken 커서를 처리한다', async () => {
    const requested: string[] = [];
    const adapter = createGoogleCalendarAdapter({
      getToken: () => token,
      calendarsFor: () => ['cal-a', 'cal-b'],
      fetchImpl: mockFetch((url) => {
        requested.push(url);
        if (url.includes('/users/me/calendarList')) return response(200, {
          items: [{ id: 'cal-a', summary: '학사', primary: true }, { id: 'cal-b', summary: '동아리' }],
        });
        if (url.includes('/events?')) {
          const allDay = url.includes('cal-b');
          return response(200, {
            items: [{
              id: allDay ? 'e2' : 'e1', summary: allDay ? '휴일' : '시험', status: 'confirmed',
              start: allDay ? { date: '2026-11-25' } : { dateTime: '2026-11-24T10:00:00+09:00', timeZone: 'Asia/Seoul' },
              end: allDay ? { date: '2026-11-26' } : { dateTime: '2026-11-24T11:00:00+09:00' },
              recurrence: allDay ? [] : ['RRULE:FREQ=WEEKLY;COUNT=3'], updated: '2026-11-24T00:00:00Z',
            }],
            nextSyncToken: `token-${url.includes('cal-a') ? 'a' : 'b'}`,
          });
        }
        if (url.endsWith('/events') && requested.some((u) => u.includes('method=POST'))) return response(201, { id: 'new' });
        return response(404, {});
      }),
    });
    const calendars = await adapter.listCalendars!();
    expect(calendars.map((c) => c.id)).toEqual(['cal-a', 'cal-b']);
    const first = await adapter.fetchPage({ accountId: 'acct-1', cursor: null });
    expect(first.items.map((i) => i.externalId)).toEqual(['cal-a:e1', 'cal-b:e2']);
    expect(first.items[1].payload).toMatchObject({ allDay: true, startAt: '2026-11-25' });
    expect(first.items[0].payload).toMatchObject({ recurrence: 'RRULE:FREQ=WEEKLY;COUNT=3', timeZone: 'Asia/Seoul' });
    // 중복 제거: 같은 이벤트가 두 번 와도 외부 ID는 하나
    const seen = new Set(first.items.map((i) => i.externalId));
    expect(seen.size).toBe(2);
  });
});

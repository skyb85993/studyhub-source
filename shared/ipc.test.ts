import { describe, it, expect } from 'vitest';
import {
  IpcChannels,
  isAppInfo,
  parseAppInfo,
  isWindowMaximizedChangedPayload,
  isSafeBackupFileName,
  parseSettingsSetPayload,
  parseLegacyMigrationInput,
  parseBackupList,
} from './ipc';

describe('IpcChannels', () => {
  it('채널 이름이 중복되지 않는다', () => {
    const values = Object.values(IpcChannels);
    expect(new Set(values).size).toBe(values.length);
  });

  it('채널 이름은 허용된 접두(app/window/.../ai)를 사용한다', () => {
    for (const value of Object.values(IpcChannels)) {
      expect(value).toMatch(/^(app|window|settings|index|search|document|dashboard|sync|learn|reminder|ai|agent|system|update|account):/);
    }
  });
});

describe('isAppInfo / parseAppInfo', () => {
  const valid = {
    appName: 'StudyHub',
    appVersion: '0.1.0',
    electron: '45.3.4',
    chrome: '138',
    node: '22.0.0',
    arch: 'arm64',
    platform: 'win32',
    osRelease: '10.0.26300.0',
  };

  it('올바른 페이로드를 통과시킨다', () => {
    expect(isAppInfo(valid)).toBe(true);
    expect(parseAppInfo(valid).appName).toBe('StudyHub');
  });

  it('누락된 필드/빈 문자열을 거부한다', () => {
    expect(isAppInfo({ ...valid, electron: undefined })).toBe(false);
    expect(isAppInfo({ ...valid, arch: '' })).toBe(false);
    expect(() => parseAppInfo({ ...valid, electron: undefined })).toThrow();
  });

  it('여분의 필드는 제거한다', () => {
    const parsed = parseAppInfo({ ...valid, backdoor: 'x' });
    expect('backdoor' in parsed).toBe(false);
  });
});

describe('parseSettingsSetPayload', () => {
  it('허용된 키와 값을 통과시킨다', () => {
    expect(parseSettingsSetPayload({ key: 'theme', value: 'dark' })).toEqual({
      key: 'theme',
      value: 'dark',
    });
    expect(parseSettingsSetPayload({ key: 'workspace', value: null }).value).toBeNull();
  });

  it('허용되지 않은 키(내부 키 포함)를 거부한다', () => {
    expect(() => parseSettingsSetPayload({ key: 'windowBounds', value: {} })).toThrow();
    expect(() => parseSettingsSetPayload({ key: 'lastAutoBackupAt', value: null })).toThrow();
    expect(() => parseSettingsSetPayload({ key: 'autoBackup', value: true })).toThrow();
    expect(() => parseSettingsSetPayload({ key: 'dbPath', value: 'x' })).toThrow();
  });

  it('키별 계약을 만족하지 않는 값을 거부한다', () => {
    expect(() => parseSettingsSetPayload({ key: 'theme', value: 'solarized' })).toThrow();
    expect(() => parseSettingsSetPayload({ key: 'onboardingDone', value: 'yes' })).toThrow();
    expect(() => parseSettingsSetPayload({ key: 'autoBackup', value: 1 })).toThrow();
  });
});

describe('parseLegacyMigrationInput', () => {
  it('유효한 레거시 값만 추출한다', () => {
    expect(parseLegacyMigrationInput({ theme: 'dark', onboardingDone: true })).toEqual({
      theme: 'dark',
      onboardingDone: true,
    });
    expect(parseLegacyMigrationInput({ theme: 'solarized' })).toEqual({});
    expect(parseLegacyMigrationInput('garbage')).toEqual({});
    expect(parseLegacyMigrationInput(null)).toEqual({});
  });
});

describe('isSafeBackupFileName', () => {
  it('단순 .db 파일명만 허용한다', () => {
    expect(isSafeBackupFileName('studyhub-backup-2026.db')).toBe(true);
    expect(isSafeBackupFileName('..\\evil.db')).toBe(false);
    expect(isSafeBackupFileName('a/b.db')).toBe(false);
    expect(isSafeBackupFileName('..db')).toBe(false);
    expect(isSafeBackupFileName('backup.sql')).toBe(false);
    expect(isSafeBackupFileName('')).toBe(false);
  });
});

describe('parseBackupList', () => {
  it('올바른 목록을 통과시키고 무효 항목을 거부한다', () => {
    const entry = {
      fileName: 'studyhub-backup-1.db',
      sizeBytes: 1024,
      createdAt: '2026-11-19T00:00:00.000Z',
    };
    expect(parseBackupList([entry])).toEqual([entry]);
    expect(() => parseBackupList([{ ...entry, fileName: '../x.db' }])).toThrow();
    expect(() => parseBackupList('nope')).toThrow();
  });
});

describe('isWindowMaximizedChangedPayload', () => {
  it('boolean isMaximized만 허용한다', () => {
    expect(isWindowMaximizedChangedPayload({ isMaximized: true })).toBe(true);
    expect(isWindowMaximizedChangedPayload({ isMaximized: 'yes' })).toBe(false);
    expect(isWindowMaximizedChangedPayload({})).toBe(false);
    expect(isWindowMaximizedChangedPayload(null)).toBe(false);
  });
});

describe('검색 IPC 계약 (GOAL-3-2)', () => {
  it('parseSearchRequestPayload: 올바른 페이로드를 통과시킨다', async () => {
    const { parseSearchRequestPayload } = await import('./ipc');
    const parsed = parseSearchRequestPayload({ query: ' 선형대수 ' });
    expect(parsed.query).toBe('선형대수');
    const withFilters = parseSearchRequestPayload({
      query: 'report',
      kind: 'document',
      ext: '.PDF',
      period: 'week',
      rootId: 'root-1_abc',
      sort: 'mtime',
      limit: 50,
      offset: 100,
    });
    expect(withFilters.ext).toBe('.pdf');
    expect(withFilters.limit).toBe(50);
  });

  it('parseSearchRequestPayload: 잘못된 값을 거부한다', async () => {
    const { parseSearchRequestPayload } = await import('./ipc');
    expect(() => parseSearchRequestPayload(null)).toThrow();
    expect(() => parseSearchRequestPayload({ query: 123 })).toThrow();
    expect(() => parseSearchRequestPayload({ query: 'x'.repeat(201) })).toThrow();
    expect(() => parseSearchRequestPayload({ query: 'a', kind: 'video' })).toThrow();
    expect(() => parseSearchRequestPayload({ query: 'a', ext: 'pdf' })).toThrow();
    expect(() => parseSearchRequestPayload({ query: 'a', ext: '.toolongext00' })).toThrow();
    expect(() => parseSearchRequestPayload({ query: 'a', sort: 'random' })).toThrow();
    expect(() => parseSearchRequestPayload({ query: 'a', limit: 0 })).toThrow();
    expect(() => parseSearchRequestPayload({ query: 'a', limit: 51 })).toThrow();
    expect(() => parseSearchRequestPayload({ query: 'a', limit: 1.5 })).toThrow();
    expect(() => parseSearchRequestPayload({ query: 'a', offset: -1 })).toThrow();
    expect(() => parseSearchRequestPayload({ query: 'a', rootId: 'bad id!' })).toThrow();
  });

  it('parseFileIdPayload: 정수 1 이상만 통과시킨다', async () => {
    const { parseFileIdPayload } = await import('./ipc');
    expect(parseFileIdPayload({ fileId: 42 }).fileId).toBe(42);
    expect(() => parseFileIdPayload({ fileId: 0 })).toThrow();
    expect(() => parseFileIdPayload({ fileId: -3 })).toThrow();
    expect(() => parseFileIdPayload({ fileId: 1.5 })).toThrow();
    expect(() => parseFileIdPayload({ fileId: '42' })).toThrow();
  });

  it('parseFavoriteTogglePayload: 종류별 검증', async () => {
    const { parseFavoriteTogglePayload } = await import('./ipc');
    expect(parseFavoriteTogglePayload({ kind: 'query', query: ' 검색어 ' })).toEqual({
      kind: 'query',
      query: '검색어',
    });
    expect(parseFavoriteTogglePayload({ kind: 'file', fileId: 7 })).toEqual({ kind: 'file', fileId: 7 });
    expect(parseFavoriteTogglePayload({ kind: 'file', path: 'C:\\docs\\삭제된.pdf' })).toEqual({
      kind: 'file',
      path: 'C:\\docs\\삭제된.pdf',
    });
    expect(parseFavoriteTogglePayload({ kind: 'folder', rootId: 'root-1' })).toEqual({
      kind: 'folder',
      rootId: 'root-1',
    });
    expect(() => parseFavoriteTogglePayload({ kind: 'query', query: '' })).toThrow();
    expect(() => parseFavoriteTogglePayload({ kind: 'query', query: 'q'.repeat(201) })).toThrow();
    expect(() => parseFavoriteTogglePayload({ kind: 'file', fileId: '7' })).toThrow();
    expect(() => parseFavoriteTogglePayload({ kind: 'file', path: '' })).toThrow();
    expect(() => parseFavoriteTogglePayload({ kind: 'file' })).toThrow();
    expect(() => parseFavoriteTogglePayload({ kind: 'folder', rootId: 'bad!' })).toThrow();
    expect(() => parseFavoriteTogglePayload({ kind: 'url', target: 'https://evil' })).toThrow();
  });

  it('parseHistoryRecordPayload: 트림 후 1~200자만 허용한다', async () => {
    const { parseHistoryRecordPayload } = await import('./ipc');
    expect(parseHistoryRecordPayload({ query: '  abc  ' })).toEqual({ query: 'abc' });
    expect(() => parseHistoryRecordPayload({ query: '   ' })).toThrow();
    expect(() => parseHistoryRecordPayload({ query: 'x'.repeat(201) })).toThrow();
  });

  it('parseSearchResponse: 항목 계약을 검증한다', async () => {
    const { parseSearchResponse } = await import('./ipc');
    const item = {
      id: 1,
      name: '선형대수.pdf',
      path: 'C:\\docs\\선형대수.pdf',
      dirPath: 'C:\\docs',
      ext: '.pdf',
      kind: 'document',
      size: 1024,
      mtimeMs: 1763000000000,
      rootId: 'root-1',
      status: 'ok',
      matchedIn: 'name',
    };
    const parsed = parseSearchResponse({ items: [item], totalCount: 1, offset: 0, limit: 30, hasMore: false });
    expect(parsed.items).toHaveLength(1);
    const longPath = `C:\\${'하위'.repeat(400)}\\${item.name}`;
    expect(longPath.length).toBeGreaterThan(500);
    expect(() =>
      parseSearchResponse({
        items: [{ ...item, path: longPath, dirPath: longPath.slice(0, -item.name.length - 1) }],
        totalCount: 1,
        offset: 0,
        limit: 30,
        hasMore: false,
      }),
    ).not.toThrow();
    expect(() =>
      parseSearchResponse({ items: [{ ...item, kind: 'video' }], totalCount: 1, offset: 0, limit: 30, hasMore: false }),
    ).toThrow();
    expect(() =>
      parseSearchResponse({ items: [item], totalCount: -1, offset: 0, limit: 30, hasMore: false }),
    ).toThrow();
  });
});

describe('문서 본문 검색/추출 IPC 계약 (GOAL-4-1)', () => {
  it('document:search 요청을 검증한다', async () => {
    const { parseDocumentSearchRequest } = await import('./ipc');
    expect(parseDocumentSearchRequest({ query: '고윳값', rootId: 'root-1', limit: 10, offset: 2 })).toEqual({
      query: '고윳값',
      rootId: 'root-1',
      limit: 10,
      offset: 2,
    });
    expect(() => parseDocumentSearchRequest({ query: 'x'.repeat(201) })).toThrow();
    expect(() => parseDocumentSearchRequest({ query: 'x', limit: 0 })).toThrow();
    expect(() => parseDocumentSearchRequest({ query: 'x', limit: 51 })).toThrow();
    expect(() => parseDocumentSearchRequest({ query: 'x', rootId: '../root' })).toThrow();
  });

  it('document 응답/상태는 경로 없는 위치와 제한된 snippet만 허용한다', async () => {
    const { parseDocumentSearchResponse, isDocumentExtractionStatus } = await import('./ipc');
    const item = { fileId: 1, sectionId: 2, ordinal: 1, kind: 'page', label: 'p.1', snippet: '고윳값', name: 'linear.pdf', size: 100, mtimeMs: 1000 };
    const response = parseDocumentSearchResponse({ items: [item], totalCount: 1, offset: 0, limit: 30, hasMore: false });
    expect(response.items[0]).toEqual(item);
    expect(JSON.stringify(response)).not.toContain('C:\\');
    expect(() => parseDocumentSearchResponse({ items: [{ ...item, kind: 'raw' }], totalCount: 1, offset: 0, limit: 30, hasMore: false })).toThrow();
    expect(isDocumentExtractionStatus({ total: 1, pending: 0, running: 0, done: 1, failed: 0, latestErrors: [], activeFileId: null })).toBe(true);
    expect(isDocumentExtractionStatus({ total: -1, pending: 0, running: 0, done: 1, failed: 0, latestErrors: [], activeFileId: null })).toBe(false);
  });
});

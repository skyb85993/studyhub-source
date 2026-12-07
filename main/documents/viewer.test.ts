import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { addRoot, insertFileBatch } from '../indexer/store';
import { markExtractionRunning, saveExtractionOutcome, saveExtractionState } from './store';
import type { Logger } from '../log';

const { onlineOnly } = vi.hoisted(() => ({ onlineOnly: vi.fn(async () => false) }));
vi.mock('../search/file-actions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../search/file-actions')>()),
  isOnlineOnlyFile: onlineOnly,
}));

import { createDocumentViewer } from './viewer';

const logger = {
  warn: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
} as unknown as Logger;

describe('문서 뷰어 파일 접근', () => {
  let dir: string;
  let docs: string;
  let db: Database.Database;
  let rootId: string;
  let confirmOnlineOnly: ReturnType<typeof vi.fn<(name: string) => Promise<boolean>>>;
  let viewer: ReturnType<typeof createDocumentViewer>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-viewer-'));
    docs = join(dir, 'docs');
    mkdirSync(docs);
    db = await openDatabase({ path: ':memory:' });
    rootId = addRoot(db, docs, 'docs').id;
    confirmOnlineOnly = vi.fn(async () => false);
    onlineOnly.mockReset();
    onlineOnly.mockResolvedValue(false);
    viewer = createDocumentViewer({ getDb: () => db, confirmOnlineOnly, logger });
  });

  afterEach(() => {
    viewer.dispose();
    db.close();
    rmSync(dir, { recursive: true, force: true });
    vi.clearAllMocks();
  });

  function indexFile(path: string): { id: number; size: number; mtimeMs: number } {
    const stat = statSync(path);
    const name = path.split(/[\\/]/).at(-1)!;
    // 실제 스캐너와 같이 mtimeMs를 정수로 저장한다. viewer도 같은 정밀도로 비교해야 한다.
    insertFileBatch(db, rootId, [{ path, name, size: stat.size, mtimeMs: Math.floor(stat.mtimeMs), status: 'ok' }]);
    const row = db.prepare('SELECT id, size, mtime_ms AS mtimeMs FROM indexed_files WHERE path = ?').get(path) as { id: number; size: number; mtimeMs: number };
    return row;
  }

  function makeFile(name: string, contents: Uint8Array | string): { path: string; id: number; size: number; mtimeMs: number } {
    const path = join(docs, name);
    writeFileSync(path, contents);
    return { path, ...indexFile(path) };
  }

  it('열린 문서만 bounded range를 읽고 EOF의 실제 길이를 반환한다', async () => {
    const file = makeFile('note.pdf', '0123456789');
    await expect(viewer.readRange(file.id, 0, 1)).rejects.toThrow('먼저');
    expect((await viewer.open(file.id)).status).toBe('ok');
    expect(Array.from(await viewer.readRange(file.id, 2, 5))).toEqual([50, 51, 52]);
    expect(Array.from(await viewer.readRange(file.id, 8, 100))).toEqual([56, 57]);
    await expect(viewer.readRange(file.id, 0, 1024 * 1024 + 1)).rejects.toThrow('범위');
    await viewer.readRange(file.id, 0, 0);
    viewer.close(file.id);
    await expect(viewer.readRange(file.id, 0, 1)).rejects.toThrow('먼저');
  });

  it('미지원·손상 응답에는 새 읽기 권한을 남기지 않는다', async () => {
    const unsupported = makeFile('run.exe', 'MZ');
    expect((await viewer.open(unsupported.id)).status).toBe('unsupported');
    await expect(viewer.readRange(unsupported.id, 0, 1)).rejects.toThrow('먼저');

    const broken = makeFile('broken.pdf', 'not pdf');
    markExtractionRunning(db, { fileId: broken.id, rootId, rootPath: docs, path: broken.path, ext: '.pdf', size: broken.size, mtimeMs: broken.mtimeMs });
    saveExtractionState(db, broken.id, 'corrupt', 'broken');
    expect((await viewer.open(broken.id)).status).toBe('corrupt');
    await expect(viewer.readRange(broken.id, 0, 1)).rejects.toThrow('먼저');
  });

  it('검색 결과의 기대 identity와 stale fileId를 거부한다', async () => {
    const file = makeFile('note.pdf', '0123456789');
    await expect(viewer.open(file.id, { name: 'other.pdf', size: file.size, mtimeMs: file.mtimeMs })).rejects.toThrow('검색 후');
    await expect(viewer.open(file.id, { name: 'note.pdf', size: file.size + 1, mtimeMs: file.mtimeMs })).rejects.toThrow('검색 후');
    expect((await viewer.open(file.id, { name: 'note.pdf', size: file.size, mtimeMs: file.mtimeMs })).status).toBe('ok');
  });

  it('같은 크기·mtime으로 교체된 파일 핸들의 dev/ino 변경을 거부한다', async () => {
    const file = makeFile('note.pdf', '0123456789');
    await viewer.open(file.id);
    const replacement = join(docs, 'replacement.tmp');
    writeFileSync(replacement, 'abcdefghij');
    rmSync(file.path);
    renameSync(replacement, file.path);
    utimesSync(file.path, new Date(file.mtimeMs), new Date(file.mtimeMs));
    await expect(viewer.readRange(file.id, 0, 2)).rejects.toThrow('변경');
  });

  it('같은 파일의 분할 참조가 남아 있으면 close 후에도 읽을 수 있고 위치를 저장한다', async () => {
    const file = makeFile('note.pdf', '0123456789');
    await viewer.open(file.id);
    await viewer.open(file.id);
    viewer.close(file.id, 2);
    expect(Array.from(await viewer.readRange(file.id, 0, 1))).toEqual([48]);
    expect(viewer.recent()[0]).toMatchObject({ fileId: file.id, ordinal: 2 });
    viewer.close(file.id);
    await expect(viewer.readRange(file.id, 0, 1)).rejects.toThrow('먼저');
  });

  it('비연속 ordinal의 sectionId 기준 페이지와 추출 identity를 검증한다', async () => {
    const file = makeFile('slides.pptx', 'fake zip');
    const job = { fileId: file.id, rootId, rootPath: docs, path: file.path, ext: '.pptx', size: file.size, mtimeMs: file.mtimeMs };
    markExtractionRunning(db, job);
    saveExtractionOutcome(db, job, 'hash', {
      status: 'done', parser: 'fixture', parserVersion: '1', sections: [
        { kind: 'slide', ordinal: 1, label: '슬라이드 1', text: '하나' },
        { kind: 'slide', ordinal: 3, label: '슬라이드 3', text: '셋' },
        { kind: 'slide', ordinal: 101, label: '슬라이드 101', text: '백일' },
      ],
    });
    const anchor = db.prepare('SELECT id FROM document_sections WHERE ordinal = 101').get() as { id: number };
    await viewer.open(file.id);
    const response = await viewer.getSections(file.id, 0, 2, anchor.id);
    expect(response.offset).toBe(2);
    expect(response.items.map((item) => item.ordinal)).toEqual([101]);
    db.prepare('UPDATE document_extractions SET size = size + 1 WHERE file_id = ?').run(file.id);
    expect((await viewer.getSections(file.id, 0, 2)).items).toEqual([]);
  });

  it('64MB 추출 제한을 넘는 PDF도 뷰어에서는 읽기 전용으로 연다', async () => {
    const file = makeFile('large.pdf', new Uint8Array(65 * 1024 * 1024));
    markExtractionRunning(db, { fileId: file.id, rootId, rootPath: docs, path: file.path, ext: '.pdf', size: file.size, mtimeMs: file.mtimeMs });
    saveExtractionState(db, file.id, 'too_large', '64MB 초과');
    expect((await viewer.open(file.id)).status).toBe('ok');
    expect((await viewer.readRange(file.id, file.size - 2, file.size)).byteLength).toBe(2);
  });

  it('루트 밖 openPath는 realpath 조회 전에 거부하고 루트 안은 연다', async () => {
    const file = makeFile('note.pdf', '0123456789');
    await expect(viewer.openPath(join(dir, 'outside', 'missing.pdf'))).rejects.toThrow('루트 밖');
    expect((await viewer.openPath(file.path)).status).toBe('ok');
  });

  it('온라인 전용 파일은 명시적 취소 시 읽지 않는다', async () => {
    const file = makeFile('cloud.pdf', '0123456789');
    onlineOnly.mockResolvedValue(true);
    expect((await viewer.open(file.id)).status).toBe('online-only');
    expect(confirmOnlineOnly).toHaveBeenCalledWith('cloud.pdf');
    await expect(viewer.readRange(file.id, 0, 1)).rejects.toThrow('먼저');
  });
});

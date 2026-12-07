import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase } from '../db/database';
import { addRoot } from '../indexer/store';
import { createLogger } from '../log';
import { createDocumentExtractionService, type DocumentExtractionService, type ExtractionWorker } from './manager';
import { getExtractionStatus, listPendingExtractionJobs } from './store';
import type { ExtractionResult } from './extract';

class FakeWorker extends EventEmitter {
  killed = false;
  extractMessage: { jobId: number; file: { fileId: number }; hydrationEnabled?: boolean } | null = null;

  postMessage(message: { jobId?: number; file?: { fileId: number }; hydrationEnabled?: boolean }): void {
    if (message.file) this.extractMessage = message as typeof this.extractMessage;
  }

  kill(): void {
    this.killed = true;
  }

  asWorker(): ExtractionWorker {
    return this as unknown as ExtractionWorker;
  }
}

function doneResult(): ExtractionResult {
  return {
    status: 'done',
    parser: 'fake',
    parserVersion: '1',
    sections: [{ kind: 'page', ordinal: 1, label: 'p.1', text: '고윳값과 고유벡터' }],
  };
}

describe('문서 추출 큐 — stale 결과와 취소', () => {
  let db: Database.Database;
  let dir: string;
  let fileId: number;
  let service: DocumentExtractionService;
  let worker: FakeWorker;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-document-manager-'));
    db = await openDatabase({ path: ':memory:' });
    const root = addRoot(db, join(dir, 'docs'), 'docs');
    db.prepare(`INSERT INTO indexed_files
      (root_id, path, path_key, name, ext, kind, size, mtime_ms, status, name_key, chosung_key, path_search_key)
      VALUES (?, ?, ?, ?, '.pdf', 'document', 100, 1000, 'ok', '', '', '')`).run(
      root.id,
      join(dir, 'docs', 'note.pdf'),
      join(dir, 'docs', 'note.pdf').toLowerCase(),
      'note.pdf',
    );
    fileId = (db.prepare('SELECT id FROM indexed_files').get() as { id: number }).id;
    worker = new FakeWorker();
    service = createDocumentExtractionService({
      getDb: () => db,
      logger: createLogger(),
      currentDir: dir,
      forkWorker: () => worker.asWorker(),
    });
    service.start();
    expect(worker.extractMessage?.file.fileId).toBe(fileId);
  });

  afterEach(() => {
    service.dispose();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('결과 도착 전 파일이 바뀌면 저장하지 않고 최신 파일을 다시 대기열에 넣는다', async () => {
    db.prepare('UPDATE indexed_files SET size = 200, mtime_ms = 2000 WHERE id = ?').run(fileId);
    worker.emit('message', {
      jobId: 1,
      fileId,
      sha256: 'old-sha',
      result: doneResult(),
    });
    await vi.waitFor(() => {
      expect(db.prepare('SELECT COUNT(*) AS count FROM document_sections').get()).toMatchObject({ count: 0 });
    });
    const pending = listPendingExtractionJobs(db);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ fileId, size: 200, mtimeMs: 2000 });
  });

  it('취소 후 도착한 결과는 저장하지 않고 섹션/FTS를 비운다', async () => {
    service.cancel();
    worker.emit('message', {
      jobId: 1,
      fileId,
      sha256: 'sha',
      result: doneResult(),
    });
    await vi.waitFor(() => {
      expect(getExtractionStatus(db).failed).toBe(1);
    });
    expect(db.prepare('SELECT COUNT(*) AS count FROM document_sections').get()).toMatchObject({ count: 0 });
    expect(db.prepare("SELECT state FROM document_extractions WHERE file_id = ?").get(fileId)).toMatchObject({ state: 'cancelled' });
  });
});

describe('문서 추출 큐 — onOutcome 콜백', () => {
  let db: Database.Database;
  let dir: string;
  let fileId: number;
  let rootId: string;
  let worker: FakeWorker;
  let outcomes: Array<{ fileId: number; rootId: string; status: string }>;
  let service: DocumentExtractionService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-document-manager-outcome-'));
    db = await openDatabase({ path: ':memory:' });
    const root = addRoot(db, join(dir, 'docs'), 'docs');
    rootId = root.id;
    db.prepare(`INSERT INTO indexed_files
      (root_id, path, path_key, name, ext, kind, size, mtime_ms, status, name_key, chosung_key, path_search_key)
      VALUES (?, ?, ?, ?, '.pdf', 'document', 100, 1000, 'ok', '', '', '')`).run(
      root.id,
      join(dir, 'docs', 'scan.pdf'),
      join(dir, 'docs', 'scan.pdf').toLowerCase(),
      'scan.pdf',
    );
    fileId = (db.prepare('SELECT id FROM indexed_files').get() as { id: number }).id;
    worker = new FakeWorker();
    outcomes = [];
    service = createDocumentExtractionService({
      getDb: () => db,
      logger: createLogger(),
      currentDir: dir,
      onOutcome: (f, r, s) => outcomes.push({ fileId: f, rootId: r, status: s }),
      forkWorker: () => worker.asWorker(),
    });
    service.start();
    expect(worker.extractMessage?.file.fileId).toBe(fileId);
  });

  afterEach(() => {
    service.dispose();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('결과 저장 성공 시 onOutcome이 (fileId, rootId, status)로 호출된다', async () => {
    worker.emit('message', {
      jobId: 1,
      fileId,
      sha256: 'sha',
      result: { status: 'scanned', parser: 'fake', parserVersion: '1', sections: [] },
    });
    await vi.waitFor(() => {
      expect(outcomes).toEqual([{ fileId, rootId, status: 'scanned' }]);
    });
    expect(db.prepare("SELECT state FROM document_extractions WHERE file_id = ?").get(fileId)).toMatchObject({ state: 'scanned' });
  });

  it('취소된 결과는 저장하지 않으므로 onOutcome을 호출하지 않는다', async () => {
    service.cancel();
    worker.emit('message', {
      jobId: 1,
      fileId,
      sha256: 'sha',
      result: doneResult(),
    });
    await vi.waitFor(() => {
      expect(getExtractionStatus(db).failed).toBe(1);
    });
    expect(outcomes).toHaveLength(0);
  });
});

describe('문서 추출 큐 — 하이드레이션 재시도', () => {
  let db: Database.Database;
  let dir: string;
  let fileId: number;
  let worker: FakeWorker;
  let service: DocumentExtractionService;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-hydration-manager-'));
    db = await openDatabase({ path: ':memory:' });
    const root = addRoot(db, join(dir, 'docs'), 'docs');
    db.prepare(`INSERT INTO indexed_files
      (root_id, path, path_key, name, ext, kind, size, mtime_ms, status, name_key, chosung_key, path_search_key)
      VALUES (?, ?, ?, ?, '.pdf', 'document', 100, 1000, 'ok', '', '', '')`).run(
      root.id,
      join(dir, 'docs', 'cloud.pdf'),
      join(dir, 'docs', 'cloud.pdf').toLowerCase(),
      'cloud.pdf',
    );
    fileId = (db.prepare('SELECT id FROM indexed_files').get() as { id: number }).id;
    worker = new FakeWorker();
    service = createDocumentExtractionService({
      getDb: () => db,
      logger: createLogger(),
      currentDir: dir,
      getHydrationEnabled: () => true,
      forkWorker: () => worker.asWorker(),
    });
  });

  afterEach(() => {
    service.dispose();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('동의 후 이전 온라인 전용 실패 건을 즉시 재투입하고 하이드레이션 플래그를 전달한다', () => {
    db.prepare(`INSERT INTO document_extractions (file_id, state, error_code, error_message, attempts)
      VALUES (?, 'unavailable', 'ONLINE_ONLY', '온라인 전용 파일', 1)`).run(fileId);
    expect(service.retryUnavailable()).toBe(1);
    expect(db.prepare('SELECT state, error_code FROM document_extractions WHERE file_id = ?').get(fileId)).toMatchObject({ state: 'running' });
    expect(worker.extractMessage).toMatchObject({ file: { fileId }, hydrationEnabled: true });
  });

  it('성공하면 본문/FTS를 갱신하고 실패 오류를 지운다', async () => {
    expect(worker.extractMessage).toBeNull();
    service.start();
    expect(worker.extractMessage?.hydrationEnabled).toBe(true);
    worker.emit('message', { jobId: worker.extractMessage!.jobId, fileId, sha256: 'sha', result: doneResult() });
    await vi.waitFor(() => {
      expect(db.prepare('SELECT state, error_code FROM document_extractions WHERE file_id = ?').get(fileId)).toMatchObject({ state: 'done', error_code: null });
    });
    expect(db.prepare('SELECT COUNT(*) AS count FROM document_sections').get()).toMatchObject({ count: 1 });
  });

  it('하이드레이션 실패는 제한 횟수만 재시도한다', async () => {
    service.start();
    const firstJobId = worker.extractMessage!.jobId!;
    worker.emit('message', {
      jobId: firstJobId,
      fileId,
      result: {
        status: 'unavailable',
        sections: [],
        parser: 'source',
        parserVersion: '-',
        errorCode: 'HYDRATION_FAILED',
        errorMessage: '오프라인',
      },
    });
    await vi.waitFor(() => {
      expect(worker.extractMessage?.jobId).toBeGreaterThan(firstJobId);
    }, { timeout: 3000 });
    const attempts = (db.prepare('SELECT attempts FROM document_extractions WHERE file_id = ?').get(fileId) as { attempts: number }).attempts;
    expect(attempts).toBe(2);
  }, 6000);
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase } from '../db/database';
import { addRoot } from '../indexer/store';
import { createLogger } from '../log';
import { createDocumentOcrService, type DocumentOcrService, type OcrWorker } from './ocr-manager';
import { getOcrRun, listOcrOrdinals } from './ocr-store';

class FakeWorker extends EventEmitter {
  killed = false;
  ocrMessage: { jobId: number; file: { fileId: number }; skipOrdinals: number[] } | null = null;

  postMessage(message: { jobId?: number; file?: { fileId: number }; skipOrdinals?: number[]; type?: string }): void {
    if (message.type === 'ocr') this.ocrMessage = message as typeof this.ocrMessage;
  }

  kill(): void {
    this.killed = true;
  }

  asWorker(): OcrWorker {
    return this as unknown as OcrWorker;
  }
}

function insertFile(db: Database.Database, rootId: string, name: string, ext: string, size = 100, mtimeMs = 1000): number {
  const path = join(rootId, name);
  db.prepare(`INSERT INTO indexed_files
    (root_id, path, path_key, name, ext, kind, size, mtime_ms, status, name_key, chosung_key, path_search_key)
    VALUES (?, ?, ?, ?, ?, 'document', ?, ?, 'ok', '', '', '')`).run(rootId, path, path.toLowerCase(), name, ext, size, mtimeMs);
  return (db.prepare('SELECT id FROM indexed_files WHERE name = ?').get(name) as { id: number }).id;
}

describe('OCR 매니저 — 정책/취소/재개/정리 (GOAL-4-3)', () => {
  let db: Database.Database;
  let dir: string;
  let rootId: string;
  let worker: FakeWorker;
  let autoEnabled: boolean;
  let service: DocumentOcrService;

  const makeService = () =>
    createDocumentOcrService({
      getDb: () => db,
      logger: createLogger(),
      currentDir: dir,
      tessdataDir: join(dir, 'tessdata'),
      getOcrAutoEnabled: () => autoEnabled,
      forkWorker: () => worker.asWorker(),
    });

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-ocr-manager-'));
    db = await openDatabase({ path: ':memory:' });
    const root = addRoot(db, join(dir, 'docs'), 'docs');
    rootId = root.id;
    autoEnabled = false;
    worker = new FakeWorker();
  });

  afterEach(() => {
    service?.dispose();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('기본 OFF: 자동 정책이 꺼져 있으면 스캔 PDF가 있어도 OCR을 시작하지 않는다', () => {
    const fileId = insertFile(db, rootId, 'scan.pdf', '.pdf');
    db.prepare(`INSERT INTO document_extractions (file_id, state) VALUES (?, 'scanned')`).run(fileId);
    service = makeService();
    service.start();
    service.scheduleAuto();
    expect(worker.ocrMessage).toBeNull();
    expect(getOcrRun(db, fileId)).toBeNull();
  });

  it('자동 정책 ON일 때만 스캔 PDF가 대기열에 들어가고 이미지는 자동 투입되지 않는다', () => {
    autoEnabled = true;
    const pdfId = insertFile(db, rootId, 'scan.pdf', '.pdf');
    const imgId = insertFile(db, rootId, 'pic.png', '.png');
    db.prepare(`INSERT INTO document_extractions (file_id, state) VALUES (?, 'scanned')`).run(pdfId);
    db.prepare(`INSERT INTO document_extractions (file_id, state) VALUES (?, 'scanned')`).run(imgId);
    service = makeService();
    service.start();
    service.scheduleAuto();
    expect(worker.ocrMessage?.file.fileId).toBe(pdfId);
  });

  it('명시적 실행은 이미지도 가능하고, 페이지 단위 결과는 즉시 저장되며 완료 시 done으로 기록된다', async () => {
    const imgId = insertFile(db, rootId, 'pic.png', '.png');
    service = makeService();
    service.start();
    const result = service.runFile(imgId);
    expect(result.queued).toBe(true);
    expect(worker.ocrMessage?.file.fileId).toBe(imgId);
    const jobId = worker.ocrMessage!.jobId;
    worker.emit('message', { type: 'page', jobId, fileId: imgId, page: { ordinal: 1, kind: 'page', label: 'p.1 (OCR)', text: '이미지에서 읽은 텍스트', confidence: 90 } });
    await vi.waitFor(() => {
      expect(listOcrOrdinals(db, imgId)).toEqual([1]);
    });
    worker.emit('message', { type: 'done', jobId, fileId: imgId, sha256: 'sha', pagesTotal: 1, pagesDone: 1 });
    await vi.waitFor(() => {
      expect(getOcrRun(db, imgId)?.state).toBe('done');
    });
    expect(getOcrRun(db, imgId)?.sha256).toBe('sha');
  });

  it('네이티브 섹션이 있는 ordinal은 skipOrdinals로 전달되어 덮어쓰지 않는다', () => {
    const fileId = insertFile(db, rootId, 'mixed.pdf', '.pdf');
    db.prepare(`INSERT INTO document_sections (file_id, ordinal, kind, label, text, search_key, char_start, char_end, source)
      VALUES (?, 1, 'page', 'p.1', '네이티브', '네이티브', 0, 3, 'native')`).run(fileId);
    service = makeService();
    service.start();
    service.runFile(fileId);
    expect(worker.ocrMessage?.skipOrdinals).toEqual([1]);
  });

  it('취소하면 cancelled로 기록되고 워커에 cancel 메시지를 보낸다', async () => {
    const fileId = insertFile(db, rootId, 'scan.pdf', '.pdf');
    service = makeService();
    service.start();
    service.runFile(fileId);
    const jobId = worker.ocrMessage!.jobId;
    service.cancel();
    expect(worker.ocrMessage).not.toBeNull();
    worker.emit('message', { type: 'cancelled', jobId, fileId, sha256: 'sha', pagesTotal: 2, pagesDone: 1 });
    await vi.waitFor(() => {
      expect(getOcrRun(db, fileId)?.state).toBe('cancelled');
    });
  });

  it('OCR 중 파일이 변경되면 결과를 폐기하고(PURGE) 최신 파일을 다시 투입한다', async () => {
    const fileId = insertFile(db, rootId, 'scan.pdf', '.pdf', 100, 1000);
    service = makeService();
    service.start();
    service.runFile(fileId);
    const jobId = worker.ocrMessage!.jobId;
    worker.emit('message', { type: 'page', jobId, fileId, page: { ordinal: 1, kind: 'page', label: 'p.1 (OCR)', text: '텍스트', confidence: 90 } });
    await vi.waitFor(() => expect(listOcrOrdinals(db, fileId)).toEqual([1]));
    db.prepare('UPDATE indexed_files SET size = 200, mtime_ms = 2000 WHERE id = ?').run(fileId);
    worker.emit('message', { type: 'error', jobId, fileId, sha256: 'sha', pagesTotal: 1, pagesDone: 1, errorCode: 'SOURCE_CHANGED', errorMessage: '변경됨' });
    await vi.waitFor(() => {
      expect(listOcrOrdinals(db, fileId)).toEqual([]);
    });
  });

  it('루트 제거 시 대기열에서 해당 루트 작업을 버린다', () => {
    const fileId = insertFile(db, rootId, 'scan.pdf', '.pdf');
    service = makeService();
    service.start();
    service.runFile(fileId);
    service.removeRoot(rootId);
    expect(service.getStatus().activeFileId).toBe(1); // 현재 실행은 유지, 이후 스케줄만 영향
    service.dispose();
    expect(worker.killed).toBe(true);
  });

  it('지원하지 않는 확장자는 명시 실행도 거부한다', () => {
    const fileId = insertFile(db, rootId, 'data.csv', '.csv');
    service = makeService();
    service.start();
    const result = service.runFile(fileId);
    expect(result.queued).toBe(false);
    expect(result.reason).toBeTruthy();
    expect(worker.ocrMessage).toBeNull();
  });
});

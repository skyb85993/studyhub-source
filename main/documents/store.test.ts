import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { addRoot, removeRoot } from '../indexer/store';
import {
  getExtractionStatus,
  listPendingExtractionJobs,
  markExtractionInterrupted,
  markExtractionRunning,
  saveExtractionOutcome,
  saveExtractionState,
  searchDocumentContent,
} from './store';
import type { ExtractionResult } from './extract';

function successResult(): ExtractionResult {
  return {
    status: 'done',
    parser: 'fixture',
    parserVersion: '1.0',
    sections: [
      { kind: 'page', ordinal: 1, label: 'p.1', text: '고윳값과 고유벡터' },
      { kind: 'page', ordinal: 2, label: 'p.2', text: '행렬식과 대각화' },
    ],
  };
}

describe('문서 본문 저장소와 FTS', () => {
  let db: Database.Database;
  let rootId: string;
  let fileId: number;
  let dir: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-document-store-'));
    db = await openDatabase({ path: ':memory:' });
    const root = addRoot(db, join(dir, 'docs'), 'docs');
    rootId = root.id;
    db.prepare(`INSERT INTO indexed_files
      (root_id, path, path_key, name, ext, kind, size, mtime_ms, status, name_key, chosung_key, path_search_key)
      VALUES (?, ?, ?, ?, '.pdf', 'document', 100, 1000, 'ok', '', '', '')`).run(
      rootId,
      join(dir, 'docs', 'note.pdf'),
      join(dir, 'docs', 'note.pdf').toLowerCase(),
      'note.pdf',
    );
    fileId = (db.prepare('SELECT id FROM indexed_files').get() as { id: number }).id;
    markExtractionRunning(db, { fileId, rootId, rootPath: join(dir, 'docs'), path: join(dir, 'docs', 'note.pdf'), ext: '.pdf', size: 100, mtimeMs: 1000 });
    saveExtractionOutcome(
      db,
      { fileId, rootId, rootPath: join(dir, 'docs'), path: join(dir, 'docs', 'note.pdf'), ext: '.pdf', size: 100, mtimeMs: 1000 },
      'abc123',
      successResult(),
    );
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('페이지별 텍스트/오프셋/상태/검색이 일관된다', () => {
    const sections = db.prepare('SELECT ordinal, label, char_start, char_end FROM document_sections ORDER BY ordinal').all() as { ordinal: number; label: string; char_start: number; char_end: number }[];
    expect(sections).toEqual([
      { ordinal: 1, label: 'p.1', char_start: 0, char_end: 9 },
      { ordinal: 2, label: 'p.2', char_start: 11, char_end: 19 },
    ]);
    const result = searchDocumentContent(db, '고윳값');
    expect(result.totalCount).toBe(1);
    expect(result.items[0]).toMatchObject({ fileId, ordinal: 1, kind: 'page', label: 'p.1', snippet: '고윳값과 고유벡터' });
    expect(result.hasMore).toBe(false);
    expect(searchDocumentContent(db, '없는용어').totalCount).toBe(0);
    expect(searchDocumentContent(db, '고').totalCount).toBe(1);
    expect(searchDocumentContent(db, '" OR 1=1 --').totalCount).toBe(0);
    expect(searchDocumentContent(db, '   ').totalCount).toBe(0);
    expect(getExtractionStatus(db)).toMatchObject({ total: 1, pending: 0, running: 0, done: 1, failed: 0 });
  });

  it('확장자가 바뀌면 형식 identity가 일치할 때만 검색하고 지원 외 전환은 제거한다', async () => {
    db.prepare("UPDATE indexed_files SET ext = '.txt' WHERE id = ?").run(fileId);
    expect(searchDocumentContent(db, '고윳값').totalCount).toBe(0);
    expect(listPendingExtractionJobs(db)).toHaveLength(1);
    const { purgeUnsupportedExtractions } = await import('./store');
    db.prepare("UPDATE indexed_files SET ext = '.exe' WHERE id = ?").run(fileId);
    purgeUnsupportedExtractions(db);
    expect(db.prepare('SELECT COUNT(*) AS count FROM document_extractions').get()).toMatchObject({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM document_sections').get()).toMatchObject({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM document_fts').get()).toMatchObject({ count: 0 });
    expect(searchDocumentContent(db, '고윳값').totalCount).toBe(0);
  });

  it('메타데이터가 바뀌면 이전 본문은 검색에서 제외되고 재추출 대상이 된다', () => {
    db.prepare('UPDATE indexed_files SET size = 200, mtime_ms = 2000 WHERE id = ?').run(fileId);
    expect(searchDocumentContent(db, '고윳값').totalCount).toBe(0);
    const pending = listPendingExtractionJobs(db);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ fileId, size: 200, mtimeMs: 2000 });
  });

  it('취소/실패 시 기존 섹션과 FTS가 제거된다', () => {
    saveExtractionState(db, fileId, 'cancelled', '사용자가 취소했습니다.');
    expect(db.prepare('SELECT COUNT(*) AS count FROM document_sections').get()).toMatchObject({ count: 0 });
    expect(searchDocumentContent(db, '고윳값').totalCount).toBe(0);
    expect(getExtractionStatus(db).failed).toBe(1);
  });

  it('재시작 시 running을 pending으로 되돌려 중단된 작업을 재시도한다', () => {
    markExtractionRunning(db, { fileId, rootId, rootPath: join(dir, 'docs'), path: join(dir, 'docs', 'note.pdf'), ext: '.pdf', size: 100, mtimeMs: 1000 });
    expect(markExtractionInterrupted(db)).toBe(1);
    expect(getExtractionStatus(db).pending).toBe(1);
    expect(listPendingExtractionJobs(db)).toHaveLength(1);
  });

  it('루트 제거는 문서/섹션/FTS를 cascade로 정리한다', () => {
    expect(removeRoot(db, rootId)).toBe(true);
    expect(db.prepare('SELECT COUNT(*) AS count FROM document_extractions').get()).toMatchObject({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM document_sections').get()).toMatchObject({ count: 0 });
    expect(db.prepare('SELECT COUNT(*) AS count FROM document_fts').get()).toMatchObject({ count: 0 });
  });
});

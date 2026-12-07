import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase } from '../db/database';
import { addRoot } from '../indexer/store';
import {
  addBookmark,
  addTag,
  listAllTags,
  listBookmarks,
  listOcrOrdinals,
  listTags,
  markOcrInterrupted,
  normalizeTag,
  purgeOcrForFile,
  purgeStaleOcr,
  removeBookmark,
  removeTag,
  saveOcrPage,
  startOcrRun,
  finishOcrRun,
  getOcrStatus,
  listAutoOcrJobs,
  listAllOrdinals,
  tagKey,
} from './ocr-store';
import { searchDocumentContent } from './store';

function insertFile(db: Database.Database, rootId: string, name: string, ext: string, size = 100, mtimeMs = 1000): number {
  const path = join(rootId, name);
  db.prepare(`INSERT INTO indexed_files
    (root_id, path, path_key, name, ext, kind, size, mtime_ms, status, name_key, chosung_key, path_search_key)
    VALUES (?, ?, ?, ?, ?, 'document', ?, ?, 'ok', '', '', '')`).run(rootId, path, path.toLowerCase(), name, ext, size, mtimeMs);
  return (db.prepare('SELECT id FROM indexed_files WHERE name = ?').get(name) as { id: number }).id;
}

describe('OCR/태그/북마크 저장소 (GOAL-4-3)', () => {
  let db: Database.Database;
  let dir: string;
  let rootId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-ocr-store-'));
    db = await openDatabase({ path: ':memory:' });
    const root = addRoot(db, join(dir, 'docs'), 'docs');
    rootId = root.id;
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('OCR 페이지는 source=ocr로 저장되고, 이미 있는 ordinal은 덮어쓰지 않는다', () => {
    const fileId = insertFile(db, rootId, 'scan.pdf', '.pdf');
    // 네이티브 섹션이 이미 있는 상태 시뮬레이션
    db.prepare(`INSERT INTO document_sections (file_id, ordinal, kind, label, text, search_key, char_start, char_end, source)
      VALUES (?, 1, 'page', 'p.1', '네이티브 본문', '네이티브본문', 0, 6, 'native')`).run(fileId);

    expect(saveOcrPage(db, fileId, { ordinal: 1, label: 'p.1 (OCR)', text: 'OCR 중복' })).toBe(false);
    expect(db.prepare('SELECT text FROM document_sections WHERE file_id = ? AND ordinal = 1').get(fileId)).toMatchObject({ text: '네이티브 본문' });

    expect(saveOcrPage(db, fileId, { ordinal: 2, label: 'p.2 (OCR)', text: '고유값과 고유벡터' })).toBe(true);
    const row = db.prepare('SELECT source, text FROM document_sections WHERE file_id = ? AND ordinal = 2').get(fileId) as { source: string; text: string };
    expect(row).toMatchObject({ source: 'ocr', text: '고유값과 고유벡터' });
    expect(listOcrOrdinals(db, fileId)).toEqual([2]);
    expect(listAllOrdinals(db, fileId)).toEqual([1, 2]);
  });

  it('OCR 섹션이 FTS로 검색되고 태그 필터가 동작한다', () => {
    const fileId = insertFile(db, rootId, 'scan.pdf', '.pdf');
    // scanned 상태의 추출 행 + 유효한 OCR 실행 행
    db.prepare(`INSERT INTO document_extractions (file_id, state, source_ext, sha256, size, mtime_ms)
      VALUES (?, 'scanned', '.pdf', 'sha', 100, 1000)`).run(fileId);
    startOcrRun(db, { fileId, rootId, rootPath: join(dir, 'docs'), path: join(dir, 'docs', 'scan.pdf'), ext: '.pdf', size: 100, mtimeMs: 1000 }, 2);
    saveOcrPage(db, fileId, { ordinal: 1, label: 'p.1 (OCR)', text: '스캔된 페이지의 고유벡터 정리' });
    finishOcrRun(db, fileId, 'done', { sha256: 'sha', size: 100, mtimeMs: 1000 });

    const found = searchDocumentContent(db, '고유벡터', {});
    expect(found.items.some((item) => item.fileId === fileId && item.ordinal === 1)).toBe(true);

    // 태그 필터: 태그 없는 파일은 제외
    expect(searchDocumentContent(db, '고유벡터', { tag: '중요' }).totalCount).toBe(0);
    addTag(db, fileId, '중요');
    expect(searchDocumentContent(db, '고유벡터', { tag: '중요' }).totalCount).toBe(1);
    // stale OCR (identity 불일치)는 검색되지 않는다
    db.prepare('UPDATE indexed_files SET size = 999 WHERE id = ?').run(fileId);
    expect(searchDocumentContent(db, '고유벡터', { tag: '중요' }).totalCount).toBe(0);
  });

  it('태그는 정규화/중복 제거되고 파일 cascade로 삭제된다', () => {
    const fileId = insertFile(db, rootId, 'a.pdf', '.pdf');
    expect(addTag(db, fileId, '  중요  ')).toBe('중요');
    expect(addTag(db, fileId, '중요')).toBe('중요'); // tag_key 중복 → 무시
    expect(addTag(db, fileId, '복습')).toBe('복습');
    expect(listTags(db, fileId).sort()).toEqual(['복습', '중요']);
    expect(listAllTags(db)).toContainEqual({ tag: '중요', count: 1 });
    expect(normalizeTag('a'.repeat(31))).toBeNull();
    expect(normalizeTag('정상 태그')).toBe('정상 태그');
    expect(tagKey('중요')).toBe('중요');
    expect(removeTag(db, fileId, '중요')).toBe(true);
    expect(listTags(db, fileId)).toEqual(['복습']);
    db.prepare('DELETE FROM indexed_files WHERE id = ?').run(fileId);
    expect(listTags(db, fileId)).toEqual([]);
  });

  it('북마크는 (file_id, ordinal) 유일하고 라벨을 갱신한다', () => {
    const fileId = insertFile(db, rootId, 'b.pdf', '.pdf');
    addBookmark(db, fileId, 3, '세 번째 페이지');
    addBookmark(db, fileId, 3, '수정된 라벨');
    const list = listBookmarks(db, fileId);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ ordinal: 3, label: '수정된 라벨' });
    expect(removeBookmark(db, fileId, 3)).toBe(true);
    expect(listBookmarks(db, fileId)).toEqual([]);
  });

  it('자동 OCR候选는 scanned PDF만, stale 정리와 interrupted 복구가 동작한다', () => {
    const pdfId = insertFile(db, rootId, 'scan.pdf', '.pdf');
    const imgId = insertFile(db, rootId, 'pic.png', '.png');
    db.prepare(`INSERT INTO document_extractions (file_id, state) VALUES (?, 'scanned')`).run(pdfId);
    db.prepare(`INSERT INTO document_extractions (file_id, state) VALUES (?, 'done')`).run(imgId);
    const auto = listAutoOcrJobs(db);
    expect(auto.map((j) => j.fileId)).toEqual([pdfId]); // 이미지는 자동 대상 아님

    // OCR 실행 중 재시작 시 running→pending
    startOcrRun(db, { fileId: pdfId, rootId, rootPath: '', path: '', ext: '.pdf', size: 100, mtimeMs: 1000 }, 5);
    expect(markOcrInterrupted(db)).toBe(1);
    expect(getOcrStatus(db, null).pending).toBe(1);

    // 파일 변경으로 stale된 OCR은 정리된다
    finishOcrRun(db, pdfId, 'done', { sha256: 'sha', size: 100, mtimeMs: 1000 });
    saveOcrPage(db, pdfId, { ordinal: 1, label: 'p.1 (OCR)', text: '이전 텍스트' });
    db.prepare('UPDATE indexed_files SET size = 555, mtime_ms = 2222 WHERE id = ?').run(pdfId);
    expect(purgeStaleOcr(db)).toBe(1);
    expect(listOcrOrdinals(db, pdfId)).toEqual([]);
    expect(getOcrStatus(db, null).total).toBe(0);

    // 명시 실행 후 파일 삭제 시 purge
    startOcrRun(db, { fileId: imgId, rootId, rootPath: '', path: '', ext: '.png', size: 100, mtimeMs: 1000 }, 1);
    saveOcrPage(db, imgId, { ordinal: 1, label: 'p.1 (OCR)', text: '이미지 텍스트' });
    purgeOcrForFile(db, imgId);
    expect(listOcrOrdinals(db, imgId)).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from './database';
import { CURRENT_SCHEMA_VERSION } from './migrations';
import { addRoot, insertFileBatch } from '../indexer/store';

describe('OCR/메타데이터 스키마 v6', () => {
  let dir: string;
  let filePath: string;
  let backupDir: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-db-v6-'));
    filePath = join(dir, 'studyhub.db');
    backupDir = join(dir, 'backups');
    const db = await openDatabase({ path: filePath, backupDir, migrations: (await import('./migrations')).MIGRATIONS.slice(0, 5) });
    const root = addRoot(db, join(dir, 'docs'), 'docs');
    insertFileBatch(db, root.id, [{ path: join(dir, 'docs', 'scan.pdf'), name: 'scan.pdf', size: 100, mtimeMs: 1000, status: 'ok' }]);
    db.close();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('v5 → v6에서 document_sections.source와 OCR/태그/북마크 테이블이 생기고 cascade로 정리된다', async () => {
    const db = await openDatabase({ path: filePath, backupDir });
    expect(db.pragma('user_version', { simple: true })).toBe(CURRENT_SCHEMA_VERSION);
    expect(CURRENT_SCHEMA_VERSION).toBeGreaterThanOrEqual(9);
    const fileId = (db.prepare('SELECT id FROM indexed_files').get() as { id: number }).id;

    // 기존 섹션은 source 기본값 'native'
    db.prepare(`INSERT INTO document_sections (file_id, ordinal, kind, label, text, search_key, char_start, char_end)
      VALUES (?, 1, 'page', 'p.1', '네이티브', '네이티브', 0, 3)`).run(fileId);
    expect(db.prepare('SELECT source FROM document_sections WHERE file_id = ?').get(fileId)).toMatchObject({ source: 'native' });

    // OCR 섹션 저장 + FTS 트리거 동기화 확인
    db.prepare(`INSERT INTO document_sections (file_id, ordinal, kind, label, text, search_key, char_start, char_end, source)
      VALUES (?, 2, 'page', 'p.2 (OCR)', '오씨알', '오씨알', 5, 8, 'ocr')`).run(fileId);
    const fts = db.prepare(`SELECT COUNT(*) AS count FROM document_fts JOIN document_sections s ON s.id = document_fts.rowid
      WHERE s.file_id = ? AND document_fts MATCH '"오씨알"'`).get(fileId) as { count: number };
    expect(fts.count).toBe(1);

    // OCR 실행 상태/태그/북마크 저장
    db.prepare(`INSERT INTO document_ocr (file_id, state, source_ext, sha256, size, mtime_ms, pages_total, pages_done)
      VALUES (?, 'done', '.pdf', 'sha', 100, 1000, 2, 2)`).run(fileId);
    db.prepare('INSERT INTO file_tags (file_id, tag, tag_key) VALUES (?, ?, ?)').run(fileId, '중요', '중요');
    db.prepare('INSERT INTO file_bookmarks (file_id, ordinal, label) VALUES (?, ?, ?)').run(fileId, 2, '두 번째 페이지');

    // UNIQUE(file_id, ordinal): 네이티브가 있는 ordinal에 OCR INSERT는 실패해야 한다 (덮어쓰기 방지)
    expect(() =>
      db.prepare(`INSERT INTO document_sections (file_id, ordinal, kind, label, text, search_key, char_start, char_end, source)
        VALUES (?, 1, 'page', 'p.1 (OCR)', '덮어쓰기', '덮어쓰기', 0, 4, 'ocr')`).run(fileId),
    ).toThrow();

    // 파일 삭제 시 cascade로 모두 정리
    db.prepare('DELETE FROM indexed_files WHERE id = ?').run(fileId);
    for (const table of ['document_ocr', 'file_tags', 'file_bookmarks', 'document_sections']) {
      expect(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()).toMatchObject({ count: 0 });
    }
    db.close();
  });
});

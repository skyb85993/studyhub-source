/**
 * OneDrive 주문형 다운로드 파일을 기존 인덱스/추출 파이프라인에 연결한다 (GOAL-6-2).
 * 원본 클라우드 파일은 변경하지 않고, 앱 소유 다운로드 디렉터리의 복사본만 색인한다.
 */
import type Database from 'better-sqlite3';
import { basename, extname } from 'node:path';
import { statSync } from 'node:fs';
import { addRoot } from '../../indexer/store';
import { toChosungKey, toSearchKey } from '../../search/normalize';
import { toPathKey } from '../../indexer/paths';

export function indexDownloadedFile(
  db: Database.Database, rootPath: string, accountId: string, localPath: string,
  providerLabel = 'OneDrive 다운로드 (앱 전용)',
): string {
  const rootId = `sync-${accountId}`;
  if (!db.prepare('SELECT id FROM indexed_roots WHERE id = ?').get(rootId)) {
    addRoot(db, rootPath, providerLabel);
    db.prepare('UPDATE indexed_roots SET id = ? WHERE path = ?').run(rootId, rootPath);
  }
  const stat = statSync(localPath);
  const name = basename(localPath);
  const ext = extname(name).toLowerCase().replace(/^\./, '');
  const pathKey = toPathKey(localPath);
  db.transaction(() => {
    db.prepare(`INSERT INTO indexed_files
      (root_id, path, path_key, name, ext, kind, size, mtime_ms, status, name_key, chosung_key, path_search_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ok', ?, ?, ?)
      ON CONFLICT(root_id, path_key) DO UPDATE SET size = excluded.size, mtime_ms = excluded.mtime_ms, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
      .run(rootId, localPath, pathKey, name.slice(0, 500), ext.slice(0, 50),
        ['.pdf', '.docx', '.pptx', '.txt', '.md', '.csv'].includes(`.${ext}`) ? 'document' : 'other',
        stat.size, Math.floor(stat.mtimeMs), toSearchKey(name), toChosungKey(name), toPathKey(localPath));
    const fileId = (db.prepare('SELECT id FROM indexed_files WHERE root_id = ? AND path_key = ?').get(rootId, pathKey) as { id: number }).id;
    db.prepare("INSERT OR IGNORE INTO document_extractions (file_id, state, source_ext) VALUES (?, 'pending', ?)").run(fileId, `.${ext}`);
  })();
  return rootId;
}

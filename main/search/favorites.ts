/**
 * 즐겨찾기 (GOAL-3-2, SPEC-SEARCH-009): 검색어 / 인덱싱 루트 / 파일.
 * - 파일 즐겨찾기의 target은 원본 경로(표시 철자 유지). 목록 조회 시 path_key로 현재 인덱스와 조인한다.
 * - 루트 즐겨찾기의 target은 indexed_roots.id. 루트가 제거되면 exists=false로만 표시한다.
 * - 인덱스에서 사라진 파일/루트도 기존 즐겨찾기는 제거할 수 있다. 항목 자체는 자동 삭제하지 않는다.
 */
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { toPathKey } from '../indexer/paths';
import { UserFacingError } from '../db/errors';
import type { FavoriteToggleRequest, FavoritesResponse } from '../../shared/ipc';

const FAVORITE_LIMIT = 50;

export function listFavorites(db: Database.Database): FavoritesResponse {
  const queries = db
    .prepare(
      `SELECT target AS query, created_at AS createdAt FROM search_favorites
       WHERE kind = 'query' ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(FAVORITE_LIMIT) as { query: string; createdAt: string }[];

  const folderRows = db
    .prepare(
      `SELECT target AS rootId, label, created_at FROM search_favorites
       WHERE kind = 'folder' ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(FAVORITE_LIMIT) as { rootId: string; label: string; created_at: string }[];
  const rootLookup = db.prepare('SELECT id, display_name, path FROM indexed_roots WHERE id = ?');
  const folders = folderRows.map((row) => {
    const root = rootLookup.get(row.rootId) as
      | { id: string; display_name: string; path: string }
      | undefined;
    return {
      rootId: row.rootId,
      displayName: root?.display_name ?? row.label,
      path: root?.path ?? '',
      exists: Boolean(root),
    };
  });

  const fileRows = db
    .prepare(
      `SELECT target AS path, label AS name, created_at FROM search_favorites
       WHERE kind = 'file' ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .all(FAVORITE_LIMIT) as { path: string; name: string; created_at: string }[];
  const fileLookupByKey = db.prepare(
    'SELECT id, name, path FROM indexed_files WHERE path_key = ? ORDER BY id ASC LIMIT 1',
  );
  const files = fileRows.map((row) => {
    const file = fileLookupByKey.get(toPathKey(row.path)) as
      | { id: number; name: string; path: string }
      | undefined;
    return {
      path: row.path,
      name: file?.name ?? row.name,
      fileId: file?.id ?? null,
      exists: Boolean(file),
    };
  });

  return { queries, folders, files };
}

export function toggleFavorite(
  db: Database.Database,
  request: FavoriteToggleRequest,
): { favorited: boolean } {
  switch (request.kind) {
    case 'query':
      return toggle(db, 'query', request.query, request.query);
    case 'folder': {
      const root = db
        .prepare('SELECT id, display_name FROM indexed_roots WHERE id = ?')
        .get(request.rootId) as { id: string; display_name: string } | undefined;
      if (!root) {
        const existing = db
          .prepare("SELECT label FROM search_favorites WHERE kind = 'folder' AND target = ?")
          .get(request.rootId) as { label: string } | undefined;
        if (!existing) {
          throw new UserFacingError('인덱싱되지 않은 루트입니다.');
        }
        return toggle(db, 'folder', request.rootId, existing.label);
      }
      return toggle(db, 'folder', root.id, root.display_name);
    }
    case 'file': {
      const file = 'fileId' in request
        ? (db
            .prepare('SELECT id, path, name FROM indexed_files WHERE id = ?')
            .get(request.fileId) as { id: number; path: string; name: string } | undefined)
        : (db
            .prepare('SELECT id, path, name FROM indexed_files WHERE path_key = ? ORDER BY id ASC LIMIT 1')
            .get(toPathKey(request.path)) as { id: number; path: string; name: string } | undefined);
      if (!file) {
        if ('path' in request) {
          const existing = db
            .prepare("SELECT label FROM search_favorites WHERE kind = 'file' AND target = ?")
            .get(request.path) as { label: string } | undefined;
          if (existing) {
            return toggle(db, 'file', request.path, existing.label);
          }
        }
        throw new UserFacingError('인덱스에서 파일을 찾을 수 없습니다.');
      }
      return toggle(db, 'file', file.path, file.name);
    }
  }
}

function toggle(
  db: Database.Database,
  kind: 'query' | 'folder' | 'file',
  target: string,
  label: string,
): { favorited: boolean } {
  const run = db.transaction(() => {
    const existing = db
      .prepare('SELECT id FROM search_favorites WHERE kind = ? AND target = ?')
      .get(kind, target) as { id: string } | undefined;
    if (existing) {
      db.prepare('DELETE FROM search_favorites WHERE id = ?').run(existing.id);
      return { favorited: false };
    }
    db.prepare(
      `INSERT INTO search_favorites (id, kind, target, label) VALUES (?, ?, ?, ?)
       ON CONFLICT (kind, target) DO NOTHING`,
    ).run(randomUUID(), kind, target, label.slice(0, 300));
    return { favorited: true };
  });
  return run();
}

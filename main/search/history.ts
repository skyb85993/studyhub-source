/**
 * 검색 이력 (GOAL-3-2, SPEC-SEARCH-009). 표시 철자를 유지한 채 저장한다.
 * 렌더러는 검색 실행이 확정되는 시점(Enter/결과 실행)에만 record IPC를 호출한다.
 */
import type Database from 'better-sqlite3';
import type { SearchHistoryEntry } from '../../shared/ipc';

const HISTORY_LIMIT = 20;

export function listHistory(db: Database.Database, limit = 10): SearchHistoryEntry[] {
  const bounded = Math.min(Math.max(1, Math.floor(limit)), HISTORY_LIMIT);
  const rows = db
    .prepare(
      `SELECT query, searched_at FROM search_history
       ORDER BY searched_at DESC, id DESC LIMIT ?`,
    )
    .all(bounded) as { query: string; searched_at: string }[];
  return rows.map((row) => ({ query: row.query, searchedAt: row.searched_at }));
}

/** 이력 1건 기록. 동일 검색어는 최신으로 이동시키고, 최대 HISTORY_LIMIT건만 유지한다. */
export function recordHistory(db: Database.Database, rawQuery: string): void {
  const query = rawQuery.trim();
  if (query.length === 0 || query.length > 200) return;
  const run = db.transaction(() => {
    db.prepare('DELETE FROM search_history WHERE query = ?').run(query);
    db.prepare('INSERT INTO search_history (query) VALUES (?)').run(query);
    db.prepare(
      `DELETE FROM search_history WHERE id NOT IN (
         SELECT id FROM search_history ORDER BY searched_at DESC, id DESC LIMIT ?
       )`,
    ).run(HISTORY_LIMIT);
  });
  run();
}

export function clearHistory(db: Database.Database): void {
  db.prepare('DELETE FROM search_history').run();
}

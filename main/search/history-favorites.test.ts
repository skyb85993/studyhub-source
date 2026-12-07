import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { listHistory, recordHistory, clearHistory } from './history';
import { listFavorites, toggleFavorite } from './favorites';
import { makeDb, seedRoot, FIXTURE_ROOT_A } from './search-test-helper';

let db: Database.Database;
let rootId: string;

beforeEach(async () => {
  db = await makeDb();
  rootId = seedRoot(db, FIXTURE_ROOT_A, [
    { name: '즐겨찾기대상.pdf', size: 1000 },
    { name: '다른파일.txt', size: 500 },
  ]);
});

afterEach(() => {
  db.close();
});

describe('검색 이력', () => {
  it('기록하면 최신순으로 반환한다', () => {
    recordHistory(db, '선형대수');
    recordHistory(db, '한국사');
    recordHistory(db, '미적분');
    const entries = listHistory(db);
    expect(entries.map((e) => e.query)).toEqual(['미적분', '한국사', '선형대수']);
  });

  it('같은 검색어를 다시 기록하면 최신으로 이동한다 (중복 없음)', () => {
    recordHistory(db, '선형대수');
    recordHistory(db, '한국사');
    recordHistory(db, '선형대수');
    const entries = listHistory(db);
    expect(entries.map((e) => e.query)).toEqual(['선형대수', '한국사']);
  });

  it('최대 20건만 유지한다', () => {
    for (let i = 0; i < 30; i += 1) {
      recordHistory(db, `검색-${String(i).padStart(2, '0')}`);
    }
    const entries = listHistory(db, 20);
    expect(entries).toHaveLength(20);
    expect(entries[0].query).toBe('검색-29');
    expect(entries.some((e) => e.query === '검색-00')).toBe(false);
  });

  it('공백/과도하게 긴 검색어는 기록하지 않는다', () => {
    recordHistory(db, '   ');
    recordHistory(db, 'x'.repeat(201));
    expect(listHistory(db)).toEqual([]);
  });

  it('이력을 전체 삭제할 수 있다', () => {
    recordHistory(db, '선형대수');
    clearHistory(db);
    expect(listHistory(db)).toEqual([]);
  });
});

describe('즐겨찾기', () => {
  it('검색어 즐겨찾기 토글: 추가 → 목록 → 해제', () => {
    const added = toggleFavorite(db, { kind: 'query', query: '선형대수' });
    expect(added.favorited).toBe(true);
    let favorites = listFavorites(db);
    expect(favorites.queries.map((q) => q.query)).toEqual(['선형대수']);

    const removed = toggleFavorite(db, { kind: 'query', query: '선형대수' });
    expect(removed.favorited).toBe(false);
    favorites = listFavorites(db);
    expect(favorites.queries).toEqual([]);
  });

  it('파일 즐겨찾기: 인덱스된 파일만 추가 가능하고 현재 상태를 보여 준다', () => {
    const file = db
      .prepare(`SELECT id FROM indexed_files WHERE name = '즐겨찾기대상.pdf'`)
      .get() as { id: number };
    const added = toggleFavorite(db, { kind: 'file', fileId: file.id });
    expect(added.favorited).toBe(true);
    const favorites = listFavorites(db);
    expect(favorites.files).toHaveLength(1);
    expect(favorites.files[0].exists).toBe(true);
    expect(favorites.files[0].fileId).toBe(file.id);
  });

  it('파일 즐겨찾기: 존재하지 않는 fileId는 거부된다', () => {
    expect(() => toggleFavorite(db, { kind: 'file', fileId: 99999 })).toThrow();
  });

  it('파일 즐겨찾기는 파일이 인덱스에서 사라지면 exists=false로 표시된다 (삭제하지 않음)', async () => {
    const { deleteFileByPath } = await import('../indexer/store');
    const target = `${FIXTURE_ROOT_A}\\즐겨찾기대상.pdf`;
    const file = db
      .prepare('SELECT id FROM indexed_files WHERE path_key = ?')
      .get(target.toLowerCase()) as { id: number };
    toggleFavorite(db, { kind: 'file', fileId: file.id });
    deleteFileByPath(db, rootId, target);
    const favorites = listFavorites(db);
    expect(favorites.files).toHaveLength(1);
    expect(favorites.files[0].exists).toBe(false);
    expect(favorites.files[0].fileId).toBeNull();
    const removed = toggleFavorite(db, { kind: 'file', path: target });
    expect(removed.favorited).toBe(false);
    expect(listFavorites(db).files).toEqual([]);
  });

  it('폴더 즐겨찾기: 루트를 추가하면 목록에 경로/존재 여부가 표시된다', () => {
    const added = toggleFavorite(db, { kind: 'folder', rootId });
    expect(added.favorited).toBe(true);
    const favorites = listFavorites(db);
    expect(favorites.folders).toHaveLength(1);
    expect(favorites.folders[0].exists).toBe(true);
    expect(favorites.folders[0].path).toBe(FIXTURE_ROOT_A);
  });

  it('폴더 즐겨찾기: 루트가 제거되면 exists=false로 표시된다', async () => {
    const { removeRoot } = await import('../indexer/store');
    toggleFavorite(db, { kind: 'folder', rootId });
    removeRoot(db, rootId);
    const favorites = listFavorites(db);
    expect(favorites.folders).toHaveLength(1);
    expect(favorites.folders[0].exists).toBe(false);
    const removed = toggleFavorite(db, { kind: 'folder', rootId });
    expect(removed.favorited).toBe(false);
    expect(listFavorites(db).folders).toEqual([]);
  });

  it('인덱싱되지 않은 폴더는 즐겨찾기할 수 없다', () => {
    expect(() => toggleFavorite(db, { kind: 'folder', rootId: 'nonexistent-root' })).toThrow();
  });
});

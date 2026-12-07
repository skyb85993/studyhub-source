/**
 * 파일 인덱스 검색 실행 (GOAL-3-2).
 *
 * - 질의 해석 순서: 초성 자모 포함 → chosung_key instr 폴백 / 정규화 질의 ≥3코드포인트 →
 *   FTS5 trigram phrase MATCH / 그 외(1~2글자) → name_key/path_search_key instr 폴백
 * - 빈 질의는 빈 결과를 반환한다 (SQL 오류 없음).
 * - 랭킹: name 매칭 tier(0=접두,1=부분,2=path만) → 결정적 정렬을 위해 항상 f.id를 최종 타이브레이크로 둔다.
 * - 모든 SQL은 prepared statement + 바인딩. MATCH 문자열은 buildMatchPhrase로만 만든다.
 * - 파생 데이터(FTS/키)는 indexed_files와 같은 트랜잭션의 트리거/배치로 유지된다. 쿼리 시 파일을 읽지 않는다.
 */
import type Database from 'better-sqlite3';
import {
  normalizeQuery,
  codePointLength,
  buildMatchPhrase,
  containsChosungJamo,
  toChosungQueryKey,
  toSearchKey,
  toPathSearchKey,
  dirPathOf,
} from './normalize';
import {
  SEARCH_MAX_OFFSET,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  type SearchKind,
  type SearchPeriod,
  type SearchRequest,
  type SearchResponse,
  type SearchResultItem,
  type SearchSort,
} from '../../shared/ipc';

const DAY_MS = 24 * 60 * 60 * 1000;

function periodStartMs(period: SearchPeriod, now: number): number | null {
  switch (period) {
    case 'all':
      return null;
    case 'today': {
      const d = new Date(now);
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    case 'week':
      return now - 7 * DAY_MS;
    case 'month':
      return now - 30 * DAY_MS;
    case 'year':
      return now - 365 * DAY_MS;
  }
}

type SearchRow = {
  id: number;
  name: string;
  path: string;
  ext: string;
  kind: SearchKind;
  size: number;
  mtime_ms: number;
  root_id: string;
  status: 'ok' | 'error';
  total_count: number;
};

const MATCH_MODE_FTS = 'fts';
const MATCH_MODE_INSTR = 'instr';
const MATCH_MODE_CHOSUNG = 'chosung';
type MatchMode = typeof MATCH_MODE_FTS | typeof MATCH_MODE_INSTR | typeof MATCH_MODE_CHOSUNG;

function emptyResponse(offset: number, limit: number): SearchResponse {
  return { items: [], totalCount: 0, offset, limit, hasMore: false };
}

/**
 * 검색을 실행한다. 페이로드는 shared/ipc의 parseSearchRequestPayload를 통과한 값이어야 한다.
 * (이 함수는 들어온 값만으로 바인딩하므로 SQL 주입이 불가능하다)
 */
export function searchFiles(
  db: Database.Database,
  request: SearchRequest,
  now: number = Date.now(),
): SearchResponse {
  const limit = Math.min(Math.max(1, request.limit ?? SEARCH_DEFAULT_LIMIT), SEARCH_MAX_LIMIT);
  const offset = Math.min(Math.max(0, request.offset ?? 0), SEARCH_MAX_OFFSET);
  const q = normalizeQuery(request.query);
  if (q.length === 0) {
    return emptyResponse(offset, limit);
  }

  let mode: MatchMode;
  if (containsChosungJamo(q)) {
    mode = MATCH_MODE_CHOSUNG;
  } else if (codePointLength(q) >= 3) {
    mode = MATCH_MODE_FTS;
  } else {
    mode = MATCH_MODE_INSTR;
  }

  const conditions: string[] = [];
  const whereParams: unknown[] = [];
  const filterParams: unknown[] = [];

  if (mode === MATCH_MODE_FTS) {
    // FTS5는 MATCH의 왼쪽이 테이블 이름이어야 하므로 FTS 테이블에 별칭을 쓰지 않는다
    conditions.push('indexed_files_fts MATCH ?');
    whereParams.push(buildMatchPhrase(q));
  } else if (mode === MATCH_MODE_CHOSUNG) {
    conditions.push('instr(f.chosung_key, ?) > 0');
    whereParams.push(toChosungQueryKey(q));
  } else {
    conditions.push('(instr(f.name_key, ?) > 0 OR instr(f.path_search_key, ?) > 0)');
    whereParams.push(q, q);
  }

  if (request.kind !== undefined) {
    conditions.push('f.kind = ?');
    filterParams.push(request.kind);
  }
  if (request.ext !== undefined) {
    conditions.push('f.ext = ?');
    filterParams.push(request.ext);
  }
  const since = periodStartMs(request.period ?? 'all', now);
  if (since !== null) {
    conditions.push('f.mtime_ms >= ?');
    filterParams.push(since);
  }
  if (request.rootId !== undefined) {
    conditions.push('f.root_id = ?');
    filterParams.push(request.rootId);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const tierExpr =
    mode === MATCH_MODE_CHOSUNG
      ? '2 AS tier'
      : `CASE WHEN instr(f.name_key, ?) = 1 THEN 0
              WHEN instr(f.name_key, ?) > 0 THEN 1
              ELSE 2 END AS tier`;
  const tierParams = mode === MATCH_MODE_CHOSUNG ? [] : [q, q];
  const from =
    mode === MATCH_MODE_FTS
      ? 'indexed_files_fts JOIN indexed_files f ON f.id = indexed_files_fts.rowid'
      : 'indexed_files f';

  const sort: SearchSort = request.sort ?? 'relevance';
  let orderBy: string;
  switch (sort) {
    case 'name':
      orderBy = 'f.name_key ASC, f.id ASC';
      break;
    case 'mtime':
      orderBy = 'f.mtime_ms DESC, f.id ASC';
      break;
    case 'size':
      orderBy = 'f.size DESC, f.id ASC';
      break;
    case 'relevance':
    default:
      orderBy = 'tier ASC, f.mtime_ms DESC, f.id ASC';
      break;
  }

  // COUNT(*) OVER()는 LIMIT 적용 전의 전체 일치 수다. 결과/건수를 한 번의 스캔으로 계산한다.
  const selectSql = `SELECT f.id, f.name, f.path, f.ext, f.kind, f.size, f.mtime_ms, f.root_id, f.status, ${tierExpr}, COUNT(*) OVER () AS total_count
FROM ${from}
${where}
ORDER BY ${orderBy}
LIMIT ? OFFSET ?`;
  // SELECT 목록의 tier 바인딩은 WHERE보다 먼저 등장한다
  const selectParams = [...tierParams, ...whereParams, ...filterParams, limit, offset];

  // 인덱싱 워커가 WAL로 쓰는 동안에도 결과와 fallback 건수가 같은 스냅샷을 보도록 읽기 트랜잭션을 사용한다.
  const { rows, totalCount } = db.transaction(() => {
    const selected = db.prepare(selectSql).all(selectParams) as SearchRow[];
    let count = selected[0]?.total_count ?? 0;
    if (selected.length === 0 && offset > 0) {
      // 현재 페이지가 범위를 벗어나면 반환 행이 없으므로 전체 건수만 별도로 확인한다.
      const countSql = `SELECT COUNT(*) AS c FROM ${from} ${where}`;
      const totalRow = db.prepare(countSql).get([...whereParams, ...filterParams]) as { c: number };
      count = totalRow.c;
    }
    return { rows: selected, totalCount: count };
  })();

  const items: SearchResultItem[] = rows.map((row) => {
    const matchedIn: SearchResultItem['matchedIn'] =
      mode === MATCH_MODE_CHOSUNG ||
      toSearchKey(row.name).includes(q) ||
      !toPathSearchKey(row.path).includes(q)
        ? 'name'
        : 'path';
    return {
      id: row.id,
      name: row.name,
      path: row.path,
      dirPath: dirPathOf(row.path),
      ext: row.ext,
      kind: row.kind,
      size: row.size,
      mtimeMs: row.mtime_ms,
      rootId: row.root_id,
      status: row.status,
      matchedIn,
    };
  });

  return {
    items,
    totalCount,
    offset,
    limit,
    hasMore: offset + items.length < totalCount,
  };
}

/** 하이브리드 검색 (GOAL-7-2): FTS5 키워드 + 벡터 유사도. 결과는 신뢰되지 않는 데이터다. */
import type Database from 'better-sqlite3';
import type { RagPassage, RagSearchResult } from '../../shared/rag';
import { buildMatchPhrase, codePointLength, normalizeQuery } from '../search/normalize';
import { cosine, decodeVector, type EmbeddingRow } from './store';

type AnyRow = Record<string, unknown>;

export type RagRetrieverDeps = {
  db: Database.Database;
  modelId: string;
  embedQuery(text: string): Promise<number[]>;
  limit?: number;
};

function keywordSearch(db: Database.Database, query: string, allowed?: Set<string>, limit = 30): RagPassage[] {
  const normalized = normalizeQuery(query);
  if (!normalized) return [];
  const useFts = codePointLength(normalized) >= 3;
  const results: RagPassage[] = [];

  const docParams: unknown[] = useFts ? [buildMatchPhrase(normalized)] : [normalized];
  const docMatch = useFts ? 'document_fts MATCH ?' : 'instr(s.search_key, ?) > 0';
  const docRows = db.prepare(`SELECT s.id AS section_id, s.file_id, s.ordinal, s.kind, s.label, s.text,
      f.name AS title, f.root_id
    FROM document_fts
    JOIN document_sections s ON s.id = document_fts.rowid
    JOIN indexed_files f ON f.id = s.file_id
    JOIN indexed_roots r ON r.id = f.root_id
    WHERE ${docMatch} AND f.status = 'ok'
    ORDER BY s.file_id, s.ordinal LIMIT ?`).all(...docParams, limit) as AnyRow[];
  for (const row of docRows) {
    const sourceId = String(row.file_id);
    if (allowed && !allowed.has(`document:${sourceId}`)) continue;
    results.push({
      id: `document:${sourceId}:${row.section_id}`,
      sourceKind: 'document', sourceId, sectionId: Number(row.section_id), ordinal: Number(row.ordinal),
      label: String(row.label ?? ''), location: `${String(row.label ?? '')} ${row.ordinal ?? ''}`.trim(), title: String(row.title ?? ''),
      text: String(row.text ?? '').slice(0, 2000),
      score: 0, keywordScore: 1 / (results.length + 1), vectorScore: null,
    });
  }

  const noteParams: unknown[] = [normalized];
  const noteMatch = useFts ? 'notes_fts MATCH ?' : 'instr(n.content_md, ?) > 0';
  const noteRows = db.prepare(`SELECT n.id, n.title, n.content_md FROM notes n
    JOIN notes_fts ON notes_fts.rowid = n.rowid
    WHERE ${noteMatch} AND n.deleted_at IS NULL
    ORDER BY n.updated_at DESC LIMIT ?`).all(...(useFts ? [buildMatchPhrase(normalized)] : noteParams), limit) as AnyRow[];
  for (const row of noteRows) {
    const sourceId = String(row.id);
    if (allowed && !allowed.has(`note:${sourceId}`)) continue;
    results.push({
      id: `note:${sourceId}`,
      sourceKind: 'note', sourceId, sectionId: null, ordinal: null, label: null, location: '노트',
      title: String(row.title ?? '제목 없음'), text: String(row.content_md ?? '').slice(0, 2000),
      score: 0, keywordScore: 1 / (results.length + 1), vectorScore: null,
    });
  }
  return results;
}

function toPassage(row: EmbeddingRow): RagPassage | null {
  return {
    id: `${row.sourceKind}:${row.sourceId}:${row.sectionId ?? 0}:${row.chunkIndex}`,
    sourceKind: row.sourceKind, sourceId: row.sourceId, sectionId: row.sectionId, ordinal: null,
    label: null, location: '', title: '', text: row.text.slice(0, 2000),
    score: 0, keywordScore: null, vectorScore: 0,
  };
}

export function createRagRetriever(deps: RagRetrieverDeps) {
  const limit = deps.limit ?? 8;

  async function search(query: string, sourceIds?: string[]): Promise<RagSearchResult> {
    const started = Date.now();
    const allowed = sourceIds && sourceIds.length > 0 ? new Set(sourceIds) : undefined;
    const keyword = keywordSearch(deps.db, query, allowed, limit * 3);
    const vectors = deps.db.prepare('SELECT * FROM ai_embeddings WHERE model_id = ?').all(deps.modelId) as AnyRow[];
    let vectorHits: RagPassage[] = [];
    try {
      if (vectors.length > 0) {
        const queryVector = await deps.embedQuery(query);
        vectorHits = vectors
          .map((r) => {
            const row = {
              id: String(r.id), sourceKind: String(r.source_kind) as EmbeddingRow['sourceKind'],
              sourceId: String(r.source_id), sectionId: r.section_id === null || r.section_id === undefined ? null : Number(r.section_id),
              chunkIndex: Number(r.chunk_index), hash: String(r.content_hash), modelId: String(r.model_id),
              dimensions: Number(r.dimensions), vector: decodeVector(r.vector as Buffer),
              text: String(r.chunk_text),
            };
            return { row, score: cosine(queryVector, row.vector) };
          })
          .sort((a, b) => b.score - a.score)
          .slice(0, limit * 3)
          .map(({ row }) => {
            const passage = toPassage(row);
            if (!passage) return null;
            if (row.sourceKind === 'document') {
              const info = deps.db.prepare(`SELECT s.ordinal, s.label, f.name FROM document_sections s
                JOIN indexed_files f ON f.id = s.file_id WHERE s.id = ?`).get(row.sectionId ?? -1) as AnyRow | undefined;
              passage.ordinal = info ? Number(info.ordinal) : null;
              passage.label = info ? String(info.label ?? '') : null;
              passage.title = info ? String(info.name ?? '') : '';
              passage.location = info ? `${String(info.label ?? '')} ${info.ordinal ?? ''}`.trim() : '';
            } else {
              const info = deps.db.prepare('SELECT title FROM notes WHERE id = ?').get(row.sourceId) as AnyRow | undefined;
              passage.title = info ? String(info.title ?? '제목 없음') : '';
              passage.location = '노트';
            }
            return passage;
          })
          .filter((p): p is RagPassage => p !== null && (!allowed || allowed.has(`${p.sourceKind}:${p.sourceId}`)));
        for (const hit of vectorHits) hit.vectorScore = hit.score = Number(hit.score) || 0;
      }
    } catch {
      vectorHits = []; // 임베딩 실패는 키워드 폴백으로 처리
    }

    const merged = new Map<string, RagPassage>();
    for (const p of keyword) merged.set(p.id, p);
    for (const p of vectorHits) {
      const existing = merged.get(p.id);
      if (existing) {
        existing.vectorScore = p.vectorScore;
        existing.score = 0.5 * (existing.keywordScore ?? 0) + 0.5 * (p.vectorScore ?? 0);
      } else merged.set(p.id, p);
    }
    const items = [...merged.values()]
      .map((p) => {
        if (p.score === 0) p.score = (p.keywordScore ?? 0) * 0.5 + (p.vectorScore ?? 0) * 0.5;
        return p;
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    return {
      query, mode: vectorHits.length > 0 ? 'hybrid' : 'keyword', items,
      latencyMs: Date.now() - started,
      insufficient: items.length === 0 || items.every((i) => i.score < 0.05),
    };
  }

  return { search };
}

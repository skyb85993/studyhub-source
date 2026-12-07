/** 임베딩 벡터 저장/유사도 (GOAL-7-2). 모델+차원 호환성을 강제한다. */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { RagStatus } from '../../shared/rag';

type AnyRow = Record<string, unknown>;

export function encodeVector(vector: number[]): Buffer {
  return Buffer.from(new Float32Array(vector).buffer);
}
export function decodeVector(blob: Buffer): number[] {
  const view = new Float32Array(blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength));
  return Array.from(view);
}
export function cosine(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0; let na = 0; let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export type EmbeddingRow = {
  id: string; sourceKind: 'document' | 'note'; sourceId: string; sectionId: number | null;
  chunkIndex: number; hash: string; modelId: string; dimensions: number;
  vector: number[]; text: string;
};

export function createEmbeddingStore(db: Database.Database) {
  function allVectors(modelId: string): EmbeddingRow[] {
    const rows = db.prepare('SELECT * FROM ai_embeddings WHERE model_id = ?').all(modelId) as AnyRow[];
    return rows.map((r) => ({
      id: String(r.id), sourceKind: String(r.source_kind) as EmbeddingRow['sourceKind'],
      sourceId: String(r.source_id), sectionId: r.section_id === null || r.section_id === undefined ? null : Number(r.section_id),
      chunkIndex: Number(r.chunk_index), hash: String(r.content_hash), modelId: String(r.model_id),
      dimensions: Number(r.dimensions), vector: decodeVector(r.vector as Buffer), text: String(r.chunk_text),
    }));
  }
  function upsert(input: Omit<EmbeddingRow, 'id'>): void {
    db.prepare(`INSERT INTO ai_embeddings
      (id, source_kind, source_id, section_id, chunk_index, content_hash, model_id, dimensions, vector, chunk_text)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(source_kind, source_id, chunk_index, model_id) DO UPDATE SET
        section_id = excluded.section_id, content_hash = excluded.content_hash,
        dimensions = excluded.dimensions, vector = excluded.vector, chunk_text = excluded.chunk_text,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`)
      .run(randomUUID(), input.sourceKind, input.sourceId, input.sectionId,
        input.chunkIndex, input.hash, input.modelId, input.dimensions, encodeVector(input.vector), input.text);
  }
  function deleteStale(modelId: string, sourceKind: string, sourceId: string, keepHashes: Set<string>): number {
    const rows = db.prepare('SELECT id, content_hash FROM ai_embeddings WHERE model_id = ? AND source_kind = ? AND source_id = ?')
      .all(modelId, sourceKind, sourceId) as AnyRow[];
    let removed = 0;
    for (const row of rows) {
      if (!keepHashes.has(String(row.content_hash))) {
        db.prepare('DELETE FROM ai_embeddings WHERE id = ?').run(String(row.id));
        removed += 1;
      }
    }
    return removed;
  }
  function removeOtherModels(currentModel: string): number {
    return db.prepare('DELETE FROM ai_embeddings WHERE model_id != ?').run(currentModel).changes;
  }
  function status(modelId: string): RagStatus {
    const row = db.prepare(`SELECT COUNT(*) AS chunks,
        COUNT(DISTINCT CASE WHEN source_kind = 'document' THEN source_id END) AS documents,
        COUNT(DISTINCT CASE WHEN source_kind = 'note' THEN source_id END) AS notes,
        MAX(updated_at) AS last_indexed_at
      FROM ai_embeddings WHERE model_id = ?`).get(modelId) as AnyRow;
    return {
      modelId,
      dimensions: Number((db.prepare('SELECT dimensions FROM ai_embeddings WHERE model_id = ? LIMIT 1').get(modelId) as AnyRow | undefined)?.dimensions ?? 0),
      chunks: Number(row.chunks ?? 0), documents: Number(row.documents ?? 0), notes: Number(row.notes ?? 0),
      stale: 0, lastIndexedAt: row.last_indexed_at ? String(row.last_indexed_at) : null,
      fallback: Number(row.chunks ?? 0) === 0,
    };
  }
  return { allVectors, upsert, deleteStale, removeOtherModels, status };
}

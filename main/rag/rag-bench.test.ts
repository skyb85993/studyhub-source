/**
 * GOAL-9-1: RAG 검색 앱 오버헤드 벤치마크 (RAG_BENCH=1로만 실행).
 * 모델 추론은 mock 임베딩으로 대체하고, 벡터 로딩+코사인+FTS 조합의 앱 비용만 측정한다.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { createEmbeddingStore } from './store';
import { createRagRetriever } from './retriever';

const DIM = 384;
const CHUNKS = 5_000;
function percentile(a: number[], p: number): number {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}
function vector(seed: number): number[] {
  const v = Array.from({ length: DIM }, (_, i) => Math.sin(seed * 31 + i * 7));
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

describe('RAG 검색 앱 오버헤드 벤치마크 (RAG_BENCH 전용)', () => {
  it.runIf(process.env.RAG_BENCH === '1')('벡터 5000청크 검색 latency 기록', { timeout: 900_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-ragbench-'));
    try {
      const db = await openDatabase({ path: join(dir, 'rag.db'), backupDir: join(dir, 'backups') });
      const store = createEmbeddingStore(db);
      const model = 'mock-local-384';
      const buildStart = Date.now();
      db.transaction(() => {
        for (let i = 0; i < CHUNKS; i += 1) {
          store.upsert({
            sourceKind: 'note', sourceId: `note-${i}`, sectionId: null, chunkIndex: 0,
            hash: `hash-${i}`, modelId: model, dimensions: DIM, vector: vector(i),
            text: `로컬 학습 노트 ${i} 선형대수와 미적분 요약`,
          });
        }
      })();
      console.log(`[ragbench] build ${((Date.now() - buildStart) / 1000).toFixed(1)}s chunks=${CHUNKS} dims=${DIM}`);

      const retriever = createRagRetriever({ db, modelId: model, embedQuery: async (q) => vector(q.length), limit: 8 });
      const query = '선형대수 복습 요약';
      const coldStart = performance.now();
      const cold = await retriever.search(query);
      const coldMs = performance.now() - coldStart;
      const samples: number[] = [];
      for (let i = 0; i < 20; i += 1) {
        const t = performance.now();
        await retriever.search(query);
        samples.push(performance.now() - t);
      }
      console.log(`[ragbench] ${query} cold=${coldMs.toFixed(1)}ms p50=${percentile(samples, 50).toFixed(1)}ms p95=${percentile(samples, 95).toFixed(1)}ms p99=${percentile(samples, 99).toFixed(1)}ms hits=${cold.items.length}`);
      expect(cold.items.length).toBeGreaterThan(0);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

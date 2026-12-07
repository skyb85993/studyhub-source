/** RAG 단위/평가 테스트 (GOAL-7-2) — 격리 DB + mocked fetch. */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, appendFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase } from '../db/database';
import { chunkText, contentHash } from './chunk';
import { cosine, decodeVector, encodeVector } from './store';
import { createRagManager } from './manager';
import { AIError } from '../ai/errors';
import type { AIFetch } from '../ai/providers/types';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) { try { rmSync(d, { recursive: true, force: true }); } catch { /* 잠금 허용 */ } } });

function vectorFor(text: string): number[] {
  const v = Array.from({ length: 8 }, (_, i) => (text.charCodeAt(i % text.length) % 7) + 1);
  const norm = Math.sqrt(v.reduce((s, n) => s + n * n, 0));
  return v.map((n) => n / norm);
}
const mockEmbeddingFetch: AIFetch = async (_url, init) => {
  const body = JSON.parse(init?.body ?? '{}') as { input?: string[] };
  const inputs = Array.isArray(body.input) ? body.input : [String(body.input ?? '')];
  return {
    ok: true, status: 200,
    json: async () => ({ data: inputs.map((text) => ({ embedding: vectorFor(text) })) }),
    text: async () => '{}',
  };
};

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'studyhub-rag-'));
  dirs.push(dir);
  const db = await openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups') });
  return db;
}
function addDocument(db: Database.Database, name: string, text: string) {
  const rootId = `root-${name}`;
  db.prepare("INSERT OR IGNORE INTO indexed_roots (id, path, path_key, display_name) VALUES (?, ?, ?, '문서')")
    .run(rootId, `C:/docs/${name}`, `c:/docs/${name}`);
  db.prepare(`INSERT OR IGNORE INTO indexed_files
    (id, root_id, path, path_key, name, ext, kind, size, mtime_ms, status)
    VALUES (?, ?, ?, ?, ?, '.txt', 'document', ?, 1, 'ok')`).run(
    name === 'a' ? 1 : name === 'b' ? 2 : Number(name.replace(/\D/g, '')) + 10,
    rootId, `C:/docs/${name}.txt`, `c:/docs/${name}.txt`, `${name}.txt`, text.length,
  );
  const fileId = (db.prepare('SELECT id FROM indexed_files WHERE path_key = ?').get(`c:/docs/${name}.txt`) as { id: number }).id;
  db.prepare("INSERT OR IGNORE INTO document_extractions (file_id, state, source_ext, size, mtime_ms) VALUES (?, 'done', '.txt', ?, 1)")
    .run(fileId, text.length);
  db.prepare(`INSERT INTO document_sections (file_id, ordinal, kind, label, text, search_key, char_start, char_end)
    VALUES (?, 1, 'page', 'p.1', ?, ?, 0, ?)`).run(fileId, text, text, text.length);
  return fileId;
}

function makeManager(db: Database.Database, opts: { model?: string; consent?: boolean; onProgress?: (p: { phase: string; processed: number; total: number }) => void } = {}) {
  let model = opts.model ?? 'bge-m3';
  return {
    setModel(value: string) { model = value; },
    manager: createRagManager({
      db,
      getConfig: () => ({ modelId: model, baseUrl: 'http://127.0.0.1:1234/v1', apiKey: null, type: 'openai-compatible' }),
      fetchImpl: mockEmbeddingFetch,
      assertContextAllowed: (consent) => {
        if (!consent && opts.consent === false) throw new AIError('AUTH_FAILED', '동의가 필요합니다.');
      },
      onProgress: opts.onProgress,
      generate: async (prompt, systemPrompt) => `요약: ${prompt.slice(0, 20)} / ${systemPrompt.slice(0, 10)} [S1]`,
      sleep: async () => undefined,
    }),
  };
}

describe('청크/벡터 기초', () => {
  it('결정적 청크와 해시를 만든다', () => {
    const chunks = chunkText('가'.repeat(3000));
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0].hash).toBe(contentHash(chunks[0].text));
    expect(chunkText('짧은 내용')[0].index).toBe(0);
  });
  it('벡터 인코딩/유사도가 왕복 동작한다', () => {
    const v = [0.5, 0.5, 0, 0];
    expect(decodeVector(encodeVector(v))[0]).toBeCloseTo(0.5);
    expect(cosine(v, v)).toBeCloseTo(1);
    expect(cosine(v, [0, 0, 1, 0])).toBe(0);
  });
});

describe('임베딩 색인', () => {
  it('증분 갱신/중복 방지/모델 격리가 동작한다', async () => {
    const db = await fixture();
    addDocument(db, 'a', '선형대수 고윳값과 고유벡터에 관한 문서입니다.');
    const { manager, setModel } = makeManager(db);
    const first = await manager.reindex();
    expect(first.embedded).toBe(1);
    const count = () => (db.prepare("SELECT COUNT(*) AS n FROM ai_embeddings WHERE model_id = 'bge-m3'").get() as { n: number }).n;
    expect(count()).toBe(1);
    const second = await manager.reindex();
    expect(second.embedded).toBe(0);
    expect(count()).toBe(1);
    db.prepare('UPDATE document_sections SET text = ?, search_key = ? WHERE id = 1').run('변경된 내용', '변경된 내용');
    const third = await manager.reindex();
    expect(third.embedded).toBe(1);
    expect(count()).toBe(1);
    setModel('other-model');
    await manager.reindex();
    expect(db.prepare("SELECT COUNT(*) AS n FROM ai_embeddings WHERE model_id = 'bge-m3'").get()).toMatchObject({ n: 0 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM ai_embeddings WHERE model_id = 'other-model'").get()).toMatchObject({ n: 1 });
    manager.dispose();
    db.close();
  });

  it('취소 신호가 있으면 색인을 중단한다', async () => {
    const db = await fixture();
    addDocument(db, 'a', '취소 테스트 문서');
    let cancel: (() => void) | null = null;
    const { manager } = makeManager(db, { onProgress: (p) => { if (p.phase === 'starting') cancel?.(); } });
    cancel = () => { manager.cancel(); };
    await expect(manager.reindex()).rejects.toMatchObject({ code: 'CANCELLED' });
    manager.dispose();
    db.close();
  });
});

describe('하이브리드 검색/인용/권한', () => {
  it('키워드와 벡터 결과를 중복 없이 융합하고 인용을 검증한다', async () => {
    const db = await fixture();
    addDocument(db, 'a', '고윳값과 고유벡터의 정의를 설명합니다.');
    db.prepare("INSERT INTO notes (id, title, content_md) VALUES ('n1', '선형대수 노트', '고윳값 복습 내용')").run();
    const { manager } = makeManager(db);
    await manager.reindex();
    const result = await manager.search('고윳값');
    expect(result.items.length).toBeGreaterThan(0);
    expect(new Set(result.items.map((i) => i.id)).size).toBe(result.items.length);
    const citations = manager.validateCitations('근거는 [S1]입니다. [S99]는 없어요.', result.items);
    expect(citations.map((c) => c.id)).toEqual(['S1']);
    expect(manager.validateCitations('출처 없음', result.items)).toEqual([]);
    manager.dispose();
    db.close();
  });

  it('근거가 부족하면 키워드 폴백을 명시한다', async () => {
    const db = await fixture();
    addDocument(db, 'a', '완전히 다른 주제의 문서입니다.');
    const { manager } = makeManager(db);
    const result = await manager.search('존재하지않는질의어');
    expect(result.mode).toBe('keyword');
    expect(result.insufficient).toBe(true);
    manager.dispose();
    db.close();
  });

  it('동의 없이 원격/LAN 컨텍스트 전송을 차단한다', async () => {
    const db = await fixture();
    const manager = createRagManager({
      db,
      getConfig: () => ({ modelId: 'bge-m3', baseUrl: 'https://api.example.com/v1', apiKey: null, type: 'openai-compatible' }),
      fetchImpl: mockEmbeddingFetch,
      assertContextAllowed: (consent) => { if (!consent) throw new AIError('AUTH_FAILED', '동의 필요'); },
      generate: async () => '',
      sleep: async () => undefined,
    });
    await expect(manager.search('질의')).rejects.toMatchObject({ code: 'AUTH_FAILED' });
    manager.dispose();
    db.close();
  });

  it('20개 질의 픽스처에서 관련 문단 top-3 ≥ 80% 및 지연을 측정한다', async () => {
    const db = await fixture();
    const topics = ['고윳값', '미분방정식', '행렬식', '확률분포', '회귀분석', '알고리즘', '자료구조', '운영체제',
      '네트워크', '데이터베이스', '컴파일러', '암호학', '그래프이론', '수열', '적분', '벡터공간', '통계검정', '선형계획법', '이산수학', '논리회로'];
    topics.forEach((topic, i) => addDocument(db, `d${i}`, `${topic}에 대한 학습 자료입니다. ${topic}의 정의와 예제를 포함합니다.`));
    const { manager } = makeManager(db);
    await manager.reindex();
    let hits = 0;
    const latencies: number[] = [];
    for (const topic of topics) {
      const result = await manager.search(topic);
      latencies.push(result.latencyMs);
      if (result.items.slice(0, 3).some((item) => item.text.includes(topic) || item.title.includes(topic))) hits += 1;
    }
    const accuracy = hits / topics.length;
    const median = latencies.sort((a, b) => a - b)[Math.floor(latencies.length / 2)];
    try {
      mkdirSync('out', { recursive: true });
      appendFileSync('out/rag-evaluation.txt', `FIXTURES=20 TOP3_HITS=${hits} ACCURACY=${accuracy.toFixed(2)} MEDIAN_MS=${median}\n`);
    } catch { /* 로그 실패 무시 */ }
    expect(accuracy).toBeGreaterThanOrEqual(0.8);
    manager.dispose();
    db.close();
  }, 60000);
});

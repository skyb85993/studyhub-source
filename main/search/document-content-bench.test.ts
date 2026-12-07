/**
 * GOAL-9-1: 본문(FTS5) 검색 벤치마크 (DOC_BENCH=1로만 실행).
 *   DOC_BENCH=1 npx vitest run main/search/document-content-bench.test.ts --testTimeout=900000 --silent=false
 *
 * 5,000 문서 × 4섹션 = 20,000개 본문 섹션을 DB에 직접 넣고 searchDocumentContent의
 * p50/p95를 측정한다. 실제 파일/추출 워커는 사용하지 않는다(앱 오버헤드 분리).
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { addRoot, insertFileBatch, type IndexedFileRow } from '../indexer/store';
import { toSearchKey } from './normalize';
import { searchDocumentContent } from '../documents/store';

function percentile(a: number[], p: number): number {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

describe('본문 FTS5 검색 벤치마크 (DOC_BENCH 전용)', () => {
  it.runIf(process.env.DOC_BENCH === '1')('본문 검색 latency/정확성 기록', { timeout: 900_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-docbench-'));
    try {
      const db = await openDatabase({ path: join(dir, 'doc.db'), backupDir: join(dir, 'backups') });
      const root = addRoot(db, 'C:\\bench\\docs', 'docs');
      const files = 5_000;
      const now = Date.now();
      const rows: IndexedFileRow[] = [];
      for (let i = 0; i < files; i += 1) {
        rows.push({
          path: `C:\\bench\\docs\\doc${String(i).padStart(5, '0')}.pdf`,
          name: `doc${String(i).padStart(5, '0')}.pdf`,
          size: 10_000 + i, mtimeMs: now - i * 1000, status: 'ok',
        });
      }
      insertFileBatch(db, root.id, rows);

      const ids = (db.prepare("SELECT id, name, size, mtime_ms FROM indexed_files WHERE ext = '.pdf' ORDER BY id").all() as { id: number; name: string; size: number; mtime_ms: number }[]);
      const insertExtraction = db.prepare(`INSERT OR REPLACE INTO document_extractions
        (file_id, state, source_ext, size, mtime_ms, text_length, section_count) VALUES (?, 'done', '.pdf', ?, ?, 400, 4)`);
      const insertSection = db.prepare(`INSERT INTO document_sections
        (file_id, ordinal, kind, label, text, search_key, char_start, char_end) VALUES (?, ?, 'page', ?, ?, ?, ?, ?)`);
      const paragraphs = [
        '선형대수와 미적분을 함께 복습하는 자료입니다.',
        '제2장 한국사 근대사 요약 및 중요한 연표 정리.',
        '알고리즘 시간복잡도 분석과 자료구조 구현 예제.',
        '화학 반응식과 물리 법칙을 정리한 실험 보고서.',
      ];
      const buildStart = Date.now();
      db.transaction(() => {
        for (const f of ids) {
          insertExtraction.run(f.id, f.size, f.mtime_ms);
          for (let k = 0; k < 4; k += 1) {
            const text = `${paragraphs[k]} 문서번호 ${f.name} 반복 ${k + 1}`;
            insertSection.run(f.id, k, `${k + 1}페이지`, text, toSearchKey(text), k * 100, k * 100 + text.length);
          }
        }
      })();
      console.log(`[docbench] dataset: ${files} docs · 20000 sections · build ${((Date.now() - buildStart) / 1000).toFixed(1)}s`);
      db.exec("INSERT INTO document_fts(document_fts) VALUES('integrity-check')");

      const queries = ['선형대수', '한국사', '알고리즘', '화학 반응식', '문서번호'];
      for (const query of queries) {
        const coldStart = performance.now();
        const cold = searchDocumentContent(db, query, { limit: 30 });
        const coldMs = performance.now() - coldStart;
        const samples: number[] = [];
        let last = cold;
        for (let i = 0; i < 20; i += 1) {
          const t = performance.now();
          last = searchDocumentContent(db, query, { limit: 30 });
          samples.push(performance.now() - t);
        }
        console.log(`[docbench] ${query} cold=${coldMs.toFixed(1)}ms p50=${percentile(samples, 50).toFixed(1)}ms p95=${percentile(samples, 95).toFixed(1)}ms p99=${percentile(samples, 99).toFixed(1)}ms total=${last.totalCount}`);
        expect(last.totalCount).toBeGreaterThan(0);
      }
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

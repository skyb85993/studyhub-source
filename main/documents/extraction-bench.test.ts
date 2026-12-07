/**
 * GOAL-9-1: 추출(extraction) 큐 쿼리 벤치마크 (EXTRACT_BENCH=1).
 * 10,000 문서 파일 + 추출 상태를 넣고 listPending/getStatus/getJob 쿼리를 측정한다.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { addRoot, insertFileBatch, type IndexedFileRow } from '../indexer/store';
import {
  getExtractionJob, listPendingExtractionJobs, getExtractionAttempts, getExtractionStatus,
} from './store';

function p(a: number[], q: number): number {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.ceil(q / 100 * s.length) - 1)];
}
function bench(label: string, fn: () => unknown) {
  const coldStart = performance.now();
  const cold = fn();
  const coldMs = performance.now() - coldStart;
  const samples: number[] = [];
  for (let i = 0; i < 20; i += 1) {
    const t = performance.now();
    fn();
    samples.push(performance.now() - t);
  }
  console.log(`[extractbench] ${label} cold=${coldMs.toFixed(1)}ms p50=${p(samples, 50).toFixed(1)}ms p95=${p(samples, 95).toFixed(1)}ms p99=${p(samples, 99).toFixed(1)}ms result=${Array.isArray(cold) ? cold.length : typeof cold === 'object' ? JSON.stringify(cold).slice(0, 90) : cold}`);
}

describe('추출 쿼리 벤치마크 (EXTRACT_BENCH 전용)', () => {
  it.runIf(process.env.EXTRACT_BENCH === '1')('추출 큐 조회 latency 기록', { timeout: 900_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'studyhub-extractbench-'));
    try {
      const db = await openDatabase({ path: join(dir, 'ex.db'), backupDir: join(dir, 'backups') });
      const root = addRoot(db, 'C:\\bench\\docs', 'docs');
      const count = 10_000;
      const now = Date.now();
      const rows: IndexedFileRow[] = [];
      for (let i = 0; i < count; i += 1) {
        rows.push({
          path: `C:\\bench\\docs\\doc${String(i).padStart(5, '0')}.pdf`,
          name: `doc${String(i).padStart(5, '0')}.pdf`,
          size: 1000 + i, mtimeMs: now - i * 100, status: 'ok',
        });
      }
      insertFileBatch(db, root.id, rows);
      const ids = db.prepare("SELECT id, size, mtime_ms FROM indexed_files WHERE ext='.pdf' ORDER BY id LIMIT 10").all() as { id: number; size: number; mtime_ms: number }[];
      db.transaction(() => {
        const ins = db.prepare(`INSERT INTO document_extractions (file_id,state,source_ext,sha256,size,mtime_ms,text_length,section_count)
          VALUES (?, 'done', '.pdf', ?, ?, ?, 100, 1)`);
        for (const f of ids) ins.run(f.id, `sha-${f.id}`, f.size, f.mtime_ms);
      })();
      console.log(`[extractbench] dataset: ${count} files, 10 done extractions`);
      bench('listPendingExtractionJobs(전체)', () => listPendingExtractionJobs(db));
      bench('listPendingExtractionJobs(root)', () => listPendingExtractionJobs(db, root.id));
      bench('getExtractionStatus', () => getExtractionStatus(db));
      bench('getExtractionJob', () => getExtractionJob(db, ids[0].id));
      bench('getExtractionAttempts', () => getExtractionAttempts(db, ids[0].id));
      expect(listPendingExtractionJobs(db).length).toBe(count - 10);
      db.close();
      // Windows에서 WAL 파일이 닫힌 직후 잠깐 남아 있는 경우가 있다.
      await new Promise((r) => setTimeout(r, 200));
    } finally {
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* 파일 잠금 허용 */ }
    }
  });
});

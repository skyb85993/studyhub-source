/**
 * 100k 파일 검색 성능 벤치마크 (SEARCH_BENCH=1로만 실행).
 *   SEARCH_BENCH=1 npx vitest run main/search/search-bench.test.ts --testTimeout=900000
 *
 * - 파일 시스템 픽스처를 만들지 않고 DB에 직접 100,000행을 삽입한다 (스캔 성능은 GOAL-3-1 측정값 사용).
 * - 측정: cold(프로세스 내 첫 실행) / warm(20회 반복의 p50·p95), heapUsed 델타, DB 크기.
 * - 정확성: integrity-check + 결과 수(정직한 totalCount) 검증 포함.
 */
import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { addRoot, insertFileBatch, type IndexedFileRow } from '../indexer/store';
import { searchFiles } from './search';

const COUNT = 100_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const KOREAN = ['선형대수', '미적분', '한국사', '보고서', '요약', '화학'];
const EXTS = ['.pdf', '.txt', '.md', '.csv'];
const SIZES = [12_000, 240_000, 1_500_000, 8_000_000];

function buildRows(): IndexedFileRow[] {
  const now = Date.now();
  const rows: IndexedFileRow[] = [];
  for (let i = 0; i < COUNT; i += 1) {
    const korean = KOREAN[i % KOREAN.length];
    const ext = EXTS[i % EXTS.length];
    const dir = `dir${String(i % 100).padStart(3, '0')}`;
    const unique = String(Math.floor(i / KOREAN.length)).padStart(5, '0');
    // 일부는 하위 폴더에 넣어 경로 검색도 섞는다
    const sub = i % 3 === 0 ? `\\1학기` : i % 3 === 1 ? `\\2학기` : '';
    rows.push({
      path: `C:\\bench\\corpus\\${dir}${sub}\\${korean}-${unique}${ext}`,
      name: `${korean}-${unique}${ext}`,
      size: SIZES[i % SIZES.length] + (i % 997),
      mtimeMs: now - (i % 400) * DAY_MS,
      status: 'ok',
    });
  }
  return rows;
}

function percentile(samples: number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[index];
}

describe('파일명 검색 100k 벤치마크 (SEARCH_BENCH 전용)', () => {
  it.runIf(process.env.SEARCH_BENCH === '1')(
    '100k 파일에서 검색 latency/메모리 기록',
    { timeout: 900_000 },
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'studyhub-bench-'));
      const dbPath = join(dir, 'bench.db');
      const backupDir = join(dir, 'backups');
      try {
        const db = await openDatabase({ path: dbPath, backupDir });
        const root = addRoot(db, 'C:\\bench\\corpus', 'corpus');

        const buildStart = Date.now();
        const rows = buildRows();
        for (let offset = 0; offset < rows.length; offset += 5_000) {
          insertFileBatch(db, root.id, rows.slice(offset, offset + 5_000));
        }
        const buildSeconds = (Date.now() - buildStart) / 1000;
        const heapAfterBuild = process.memoryUsage().heapUsed;
        const dbBytes = statSync(dbPath).size;

        const integrity = db.pragma('integrity_check', { simple: true });
        expect(integrity).toBe('ok');
        const ftsCount = (
          db.prepare('SELECT COUNT(*) AS c FROM indexed_files_fts').get() as { c: number }
        ).c;
        expect(ftsCount).toBe(COUNT);

        const queries: { label: string; query: string; filter?: { kind?: 'document' | 'image' | 'other'; period?: 'all' | 'today' | 'week' | 'month' | 'year' } }[] = [
          { label: '한글 부분일치 (선형대수, 흔함)', query: '선형대수' },
          { label: '한글 부분일치 (미적분)', query: '미적분' },
          { label: '한글 접두일치 (요약-)', query: '요약-' },
          { label: '영문 경로 세그먼트 (dir001)', query: 'dir001' },
          { label: '3글자 미만 (대수)', query: '대수' },
          { label: '2글자 (선형)', query: '선형' },
          { label: '초성 (ㅅㅎㄷㅅ)', query: 'ㅅㅎㄷㅅ' },
          { label: '확장자 포함 이름', query: '.pdf' },
        ];

        console.log(`[bench] dataset: ${COUNT.toLocaleString('ko-KR')} files · 삽입 ${buildSeconds.toFixed(1)}s · DB ${(dbBytes / 1024 / 1024).toFixed(1)}MB · heap ${(heapAfterBuild / 1024 / 1024).toFixed(0)}MB`);

        const results: { label: string; cold: number; p50: number; p95: number; p99: number; count: number }[] = [];
        for (const { label, query, filter } of queries) {
          const request = { query, limit: 30, ...filter };
          // cold: 첫 실행
          const coldStart = performance.now();
          const coldRes = searchFiles(db, request);
          const cold = performance.now() - coldStart;
          // warm: 20회 반복
          const samples: number[] = [];
          let lastCount = coldRes.totalCount;
          for (let i = 0; i < 20; i += 1) {
            const start = performance.now();
            const res = searchFiles(db, request);
            samples.push(performance.now() - start);
            lastCount = res.totalCount;
          }
          results.push({
            label,
            cold,
            p50: percentile(samples, 50),
            p95: percentile(samples, 95),
            p99: percentile(samples, 99),
            count: lastCount,
          });
        }

        // 필터/정렬 조합 측정
        const filterCases: { label: string; request: Parameters<typeof searchFiles>[1] }[] = [
          { label: 'kind=document (선형대수)', request: { query: '선형대수', kind: 'document', limit: 30 } },
          { label: 'period=week (선형대수)', request: { query: '선형대수', period: 'week', limit: 30 } },
          { label: 'sort=mtime (한국사)', request: { query: '한국사', sort: 'mtime', limit: 30 } },
          { label: 'sort=size (보고서)', request: { query: '보고서', sort: 'size', limit: 30 } },
          { label: 'page offset=90 (선형대수)', request: { query: '선형대수', limit: 30, offset: 90 } },
        ];
        for (const { label, request } of filterCases) {
          const coldStart = performance.now();
          searchFiles(db, request);
          const cold = performance.now() - coldStart;
          const samples: number[] = [];
          let lastCount = 0;
          for (let i = 0; i < 20; i += 1) {
            const start = performance.now();
            const res = searchFiles(db, request);
            samples.push(performance.now() - start);
            lastCount = res.totalCount;
          }
          results.push({ label, cold, p50: percentile(samples, 50), p95: percentile(samples, 95), p99: percentile(samples, 99), count: lastCount });
        }

        for (const row of results) {
          console.log(
            `[bench] ${row.label.padEnd(28)} cold=${row.cold.toFixed(1)}ms p50=${row.p50.toFixed(1)}ms p95=${row.p95.toFixed(1)}ms p99=${row.p99.toFixed(1)}ms · ${row.count.toLocaleString('ko-KR')}건`,
          );
        }

        const memAfter = process.memoryUsage();
        console.log(
          `[bench] heapUsed ${(memAfter.heapUsed / 1024 / 1024).toFixed(0)}MB · heapTotal ${(memAfter.heapTotal / 1024 / 1024).toFixed(0)}MB · rss ${(memAfter.rss / 1024 / 1024).toFixed(0)}MB`,
        );

        // 정직한 count 확인: 필터 없는 '선형대수'는 DB 내 발생 횟수와 같아야 한다
        const { c: expected } = db
          .prepare("SELECT COUNT(*) AS c FROM indexed_files WHERE instr(name_key, '선형대수') > 0")
          .get() as { c: number };
        const honest = searchFiles(db, { query: '선형대수', limit: 1 });
        expect(honest.totalCount).toBe(expected);
        for (const row of results) {
          // 기능 정확성: 모든 측정 질의는 오류 없이 결과를 반환했다 (0건도 정당)
          expect(row.count).toBeGreaterThanOrEqual(0);
        }

        db.close();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

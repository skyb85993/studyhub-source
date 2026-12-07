import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { scanRoot } from './scanner';
import { addRoot, getFileCount } from './store';

/**
 * 대용량 픽스처 테스트 (필요 시 SCALE_TEST=1로만 실행).
 *   SCALE_TEST=1 npx vitest run main/indexer/scale.test.ts --testTimeout=600000
 * 10만 파일을 임시 폴더에 생성하고 인덱싱 시간/메모리를 기록한다.
 */
describe('scanRoot 대용량 픽스처 (SCALE_TEST 전용)', () => {
  it.runIf(process.env.SCALE_TEST === '1')(
    '10만 파일 인덱싱 — 시간/메모리 기록',
    { timeout: 600_000 },
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'studyhub-scale-'));
      const rootPath = join(dir, 'corpus');
      const dbDir = join(dir, 'db');
      mkdirSync(dbDir, { recursive: true });

      const COUNT = 100_000;
      const KOREAN = ['선형대수', '미적분', '한국사', '보고서', '요약'];
      const EXTS = ['.pdf', '.txt', '.md', '.csv'];
      // 대상 디렉터리 100개를 미리 만든다
      for (let d = 0; d < 100; d += 1) {
        mkdirSync(join(rootPath, `dir${String(d).padStart(3, '0')}`), { recursive: true });
      }
      const start = Date.now();
      for (let i = 0; i < COUNT; i += 1) {
        const sub = join(rootPath, `dir${String(i % 100).padStart(3, '0')}`);
        writeFileSync(join(sub, `${KOREAN[i % 5]}-${i}${EXTS[i % 4]}`), Buffer.alloc(32, i % 251));
      }
      const generateSeconds = ((Date.now() - start) / 1000).toFixed(1);
      const memBaseline = process.memoryUsage().heapUsed;

      const db = await openDatabase({
        path: join(dbDir, 'scale.db'),
        backupDir: join(dbDir, 'backups'),
      });
      const root = addRoot(db, rootPath, 'corpus');
      const scanStart = Date.now();
      const result = await scanRoot({ db, rootId: root.id, rootPath });
      const scanSeconds = ((Date.now() - scanStart) / 1000).toFixed(1);
      const memPeak = process.memoryUsage().heapUsed;

      console.log(
        `[scale] 생성 ${generateSeconds}s · 스캔 ${scanSeconds}s · ` +
          `heap Δ ${((memPeak - memBaseline) / 1024 / 1024).toFixed(0)}MB · ` +
          `indexed=${result.processedFiles} bytes=${result.totalBytes} fps=${Math.round(result.processedFiles / (Number(scanSeconds) || 1))}`,
      );

      expect(result.status).toBe('done');
      expect(getFileCount(db, root.id)).toBe(COUNT);
      expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  );
});

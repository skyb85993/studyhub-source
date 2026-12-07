/**
 * 인덱스 스캔 utilityProcess (GOAL-3-1).
 * 메인 프로세스를 블로킹하지 않고 무거운 파일시스템 순회/DB 쓰기를 수행한다.
 * 메인과는 메시지로만 통신하며, 자체 better-sqlite3 연결로 동일 DB(WAL)에 쓴다.
 *
 * Main → Worker: { type: 'scan', rootId, rootPath, dbPath } | { type: 'pause' | 'resume' | 'cancel' }
 * Worker → Main: { type: 'progress', ... } | { type: 'done', rootId, result } | { type: 'fatal', message }
 */
import Database from 'better-sqlite3';
import { scanRoot } from './indexer/scanner';

let paused = false;
let cancelled = false;

process.parentPort.on('message', (event) => {
  const msg = event.data as
    | { type?: string; rootId?: string; rootPath?: string; dbPath?: string }
    | undefined;
  switch (msg?.type) {
    case 'pause':
      paused = true;
      break;
    case 'resume':
      paused = false;
      break;
    case 'cancel':
      cancelled = true;
      break;
    case 'scan':
      void run(msg).catch((error: unknown) => {
        process.parentPort.postMessage({
          type: 'fatal',
          message: error instanceof Error ? error.message : String(error),
        });
        process.exit(1);
      });
      break;
  }
});

async function run(msg: { rootId?: string; rootPath?: string; dbPath?: string }): Promise<void> {
  const { rootId, rootPath, dbPath } = msg;
  if (!rootId || !rootPath || !dbPath) {
    throw new Error('scan 메시지가 올바르지 않습니다.');
  }
  const db = new Database(dbPath);
  try {
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 10000');
    const result = await scanRoot({
      db,
      rootId,
      rootPath,
      control: { isPaused: () => paused, isCancelled: () => cancelled },
      onProgress: (progress) => {
        process.parentPort.postMessage({ type: 'progress', rootId, ...progress });
      },
    });
    process.parentPort.postMessage({ type: 'done', rootId, result });
  } finally {
    db.close();
  }
  process.exit(0);
}

process.on('uncaughtException', (error) => {
  process.parentPort.postMessage({
    type: 'fatal',
    message: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});

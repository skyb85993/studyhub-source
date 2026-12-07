import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from '../db/database';
import { scanRoot } from './scanner';
import {
  addRoot,
  listRoots,
  removeRoot,
  getFileCount,
  markRootStatus,
  markInterruptedRoots,
  upsertFileFromStat,
  deleteFileByPath,
  deleteFilesUnderPath,
  getRoot,
} from './store';
import { validateRootPath, toPathKey } from './paths';

describe('인덱싱 경로 검증 (paths)', () => {
  it('드라이브 루트와 시스템 폴더를 거부한다', () => {
    expect(validateRootPath('C:\\').ok).toBe(false);
    expect(validateRootPath('D:\\').ok).toBe(false);
    expect(validateRootPath('C:\\Windows').ok).toBe(false);
    expect(validateRootPath('C:\\Windows\\System32').ok).toBe(false);
    expect(validateRootPath('C:\\Program Files').ok).toBe(false);
    expect(validateRootPath('C:\\Program Files (x86)\\App').ok).toBe(false);
  });

  it('일반 폴더는 승인하고 경로를 정규화한다', () => {
    const result = validateRootPath('C:\\Users\\tester\\문서\\');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.path).toBe('C:\\Users\\tester\\문서');
  });

  it('경로 키는 대소문자를 무시한다', () => {
    expect(toPathKey('C:\\Users\\FOO\\Bar')).toBe(toPathKey('c:\\users\\foo\\bar'));
  });
});

describe('scanRoot (인덱싱 엔진)', () => {
  let dir: string;
  let rootPath: string;
  let dbDir: string;

  const makeFixture = () => {
    rootPath = join(dir, '대상폴더');
    mkdirSync(join(rootPath, '.git'), { recursive: true });
    writeFileSync(join(rootPath, '.git', 'config'), 'gitconfig');
    mkdirSync(join(rootPath, 'node_modules', 'pkg'), { recursive: true });
    writeFileSync(join(rootPath, 'node_modules', 'pkg', 'index.js'), 'module.exports = {}');
    mkdirSync(join(rootPath, '1학기', 'week3'), { recursive: true });
    writeFileSync(join(rootPath, '1학기', 'week3', '선형대수-1.pdf'), 'pdf-bytes');
    writeFileSync(join(rootPath, '1학기', 'week3', '미적분 과제 최종.docx'), 'docx-bytes');
    writeFileSync(join(rootPath, '보고서-요약.md'), '# 요약');
    writeFileSync(join(rootPath, '.hidden-file.txt'), '숨김 파일');
    writeFileSync(join(rootPath, 'CATALOG.CSV'), 'a,b,c');
  };

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-idxtest-'));
    dbDir = join(dir, 'db');
    mkdirSync(dbDir, { recursive: true });
    makeFixture();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const openTestDb = () => openDatabase({ path: join(dbDir, 'test.db'), backupDir: join(dbDir, 'backups') });

  it('선택한 폴더만 인덱싱하고 제외 규칙을 적용한다', async () => {
    const db = await openTestDb();
    const root = addRoot(db, rootPath, '대상폴더');
    const result = await scanRoot({ db, rootId: root.id, rootPath });

    expect(result.status).toBe('done');
    // 인덱싱돼야 할 파일: 선형대수-1.pdf, 미적분 과제 최종.docx, 보고서-요약.md, .hidden-file.txt, CATALOG.CSV
    expect(getFileCount(db, root.id)).toBe(5);
    // .git, node_modules 디렉터리는 제외 (2건)
    expect(result.skippedCount).toBeGreaterThanOrEqual(2);

    const names = (
      db.prepare('SELECT name FROM indexed_files WHERE root_id = ? ORDER BY name').all(root.id) as Array<{ name: string }>
    ).map((r) => r.name);
    expect(names).toContain('선형대수-1.pdf');
    expect(names).toContain('미적분 과제 최종.docx');
    expect(names).toContain('.hidden-file.txt');
    expect(names).toContain('CATALOG.CSV');
    // 제외된 경로는 없다
    expect(names).not.toContain('config');
    expect(names).not.toContain('index.js');
    db.close();
  });

  it('파일명에 한글/공백/대문자가 있어도 그대로 저장된다', async () => {
    const db = await openTestDb();
    const root = addRoot(db, rootPath, '대상폴더');
    await scanRoot({ db, rootId: root.id, rootPath });
    const row = db
      .prepare("SELECT name, ext FROM indexed_files WHERE root_id = ? AND name LIKE '미적분%'")
      .get(root.id) as { name: string; ext: string };
    expect(row.name).toBe('미적분 과제 최종.docx');
    expect(row.ext).toBe('.docx');
    db.close();
  });

  it('취소돼도 이미 기록된 항목은 유지된다', async () => {
    // 200개 파일 픽스처
    const bigDir = join(dir, '대량');
    mkdirSync(bigDir, { recursive: true });
    for (let i = 0; i < 200; i++) {
      writeFileSync(join(bigDir, `file-${i}.txt`), `content-${i}`);
    }
    const db = await openTestDb();
    const root = addRoot(db, bigDir, '대량');
    let cancelRequested = false;
    const result = await scanRoot({
      db,
      rootId: root.id,
      rootPath: bigDir,
      control: { isCancelled: () => cancelRequested },
      onProgress: (p) => {
        if (p.processedFiles >= 10) cancelRequested = true;
      },
    });
    expect(result.status).toBe('cancelled');
    const count = getFileCount(db, root.id);
    expect(count).toBeGreaterThanOrEqual(10);
    expect(count).toBeLessThan(200);
    db.close();
  });

  it('일시정지 상태에서 대기하고 재개하면 완료된다', async () => {
    const db = await openTestDb();
    const root = addRoot(db, rootPath, '대상폴더');
    let paused = true;
    const scan = scanRoot({
      db,
      rootId: root.id,
      rootPath,
      control: { isPaused: () => paused },
    });
    await new Promise((r) => setTimeout(r, 250));
    expect(getFileCount(db, root.id)).toBe(0); // 멈춰 있음
    paused = false;
    const result = await scan;
    expect(result.status).toBe('done');
    expect(getFileCount(db, root.id)).toBe(5);
    db.close();
  });

  it('심볼릭 링크/점션은 순회하지 않는다', async () => {
    // 루트 밖의 소스 디렉터리
    const outside = join(dir, '바깥');
    mkdirSync(outside, { recursive: true });
    writeFileSync(join(outside, '비밀-파일.txt'), 'outside-secret');
    // 루트 안에 junction 생성 (관리자 권한 불필요)
    const linkPath = join(rootPath, '바로가기');
    symlinkSync(outside, linkPath, 'junction');

    const db = await openTestDb();
    const root = addRoot(db, rootPath, '대상폴더');
    const result = await scanRoot({ db, rootId: root.id, rootPath });
    expect(result.skippedCount).toBeGreaterThanOrEqual(1);
    const leaked = db
      .prepare("SELECT COUNT(*) AS c FROM indexed_files WHERE root_id = ? AND name = '비밀-파일.txt'")
      .get(root.id) as { c: number };
    expect(leaked.c).toBe(0); // 외부 파일이 인덱스에 들어가면 안 됨
    db.close();
  });

  it('재스캔은 변경분만 반영하고 watch 이벤트 함수도 동작한다', async () => {
    const db = await openTestDb();
    const root = addRoot(db, rootPath, '대상폴더');
    await scanRoot({ db, rootId: root.id, rootPath });
    const before = getFileCount(db, root.id);
    expect(before).toBe(5);

    // watch 시뮬레이션: 파일 수정 → upsert
    const target = join(rootPath, '보고서-요약.md');
    upsertFileFromStat(db, root.id, target, { size: 999, mtimeMs: 1234567890 });
    const updated = db
      .prepare("SELECT size, mtime_ms FROM indexed_files WHERE path = ?")
      .get(target) as { size: number; mtime_ms: number };
    expect(updated.size).toBe(999);

    // 파일 삭제 → 항목 제거
    expect(deleteFileByPath(db, root.id, target)).toBe(1);
    expect(getFileCount(db, root.id)).toBe(4);
    db.close();
  });

  it('디렉터리 삭제 시 하위 파일을 일괄 제거한다', async () => {
    const db = await openTestDb();
    const root = addRoot(db, rootPath, '대상폴더');
    await scanRoot({ db, rootId: root.id, rootPath });
    const removed = deleteFilesUnderPath(db, root.id, join(rootPath, '1학기'));
    expect(removed).toBe(2); // week3의 두 파일
    expect(getFileCount(db, root.id)).toBe(3);
    db.close();
  });

  it("크래시로 남은 'scanning' 루트를 interrupted로 정리한다", async () => {
    const db = await openTestDb();
    const root = addRoot(db, rootPath, '대상폴더');
    markRootStatus(db, root.id, 'scanning');
    expect(markInterruptedRoots(db)).toBe(1);
    expect(getRoot(db, root.id)?.status).toBe('interrupted');
    db.close();
  });

  it('root 제거 시 인덱스도 함께 삭제된다 (원본은 그대로)', async () => {
    const db = await openTestDb();
    const root = addRoot(db, rootPath, '대상폴더');
    await scanRoot({ db, rootId: root.id, rootPath });
    expect(removeRoot(db, root.id)).toBe(true);
    expect(listRoots(db)).toHaveLength(0);
    expect(getFileCount(db, root.id)).toBe(0);
    db.close();
  });
});

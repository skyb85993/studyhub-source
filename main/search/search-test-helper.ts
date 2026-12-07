/**
 * 검색 테스트 픽스처 (테스트 전용, 스펙하지 않음).
 * openDatabase(':memory:')는 마이그레이션을 전부 적용한 v3 DB를 만든다.
 */
import type Database from 'better-sqlite3';
import { openDatabase } from '../db/database';
import { addRoot, insertFileBatch, type IndexedFileRow } from '../indexer/store';

export type FixtureFile = {
  /** 루트 기준 파일명 (NFC 또는 NFD — 그대로 저장됨) */
  name: string;
  size?: number;
  mtimeMs?: number;
  status?: 'ok' | 'error';
  /** 루트 내 하위 경로 세그먼트 (기본: 없음) */
  subDir?: string;
};

export const FIXTURE_ROOT_A = 'C:\\공부';
export const FIXTURE_ROOT_B = 'D:\\문서';

export async function makeDb(): Promise<Database.Database> {
  return openDatabase({ path: ':memory:' });
}

export function seedRoot(db: Database.Database, rootPath: string, files: FixtureFile[]): string {
  const root = addRoot(db, rootPath, rootPath.split(/[\\/]/).pop() ?? rootPath);
  const rows: IndexedFileRow[] = files.map((file, index) => {
    const name = file.name;
    const path = file.subDir ? `${rootPath}\\${file.subDir}\\${name}` : `${rootPath}\\${name}`;
    return {
      path,
      name,
      size: file.size ?? 1024 + index * 137,
      mtimeMs: file.mtimeMs ?? Date.now() - index * 60_000,
      status: file.status ?? 'ok',
    };
  });
  insertFileBatch(db, root.id, rows);
  return root.id;
}

/** NFD(자모 분해) 한글: '선형대수' */
export const NFD_LINEAR = '\u1109\u1165\u11AB\u1112\u1167\u11BC\u1103\u1162\u1109\u116E';

/** 기본 코퍼스: 2개 루트, 한글/영문/NFD/하위 폴더 혼합 */
export const DEFAULT_CORPUS_A: FixtureFile[] = [
  { name: '선형대수 요약.pdf', size: 200_000 },
  { name: `${NFD_LINEAR} 연습.pdf`, size: 150_000 }, // NFD 파일명
  { name: '고급 선형대수 노트.pdf', size: 120_000 }, // '선형대수'가 부분 문자열
  { name: '한국사 노트.md', size: 30_000 },
  { name: 'Linear Algebra.pdf', size: 180_000 },
  { name: '보고서-2024.hwp', size: 90_000 },
  { name: '사진 01.png', size: 3_000_000 },
  { name: '선형대수-과제.docx', size: 250_000, subDir: '1학기' },
];

export const DEFAULT_CORPUS_B: FixtureFile[] = [
  { name: '선형대수-시험범위.pdf', size: 100_000 },
  { name: '보고서.pdf', size: 80_000 },
];

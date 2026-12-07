import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { searchFiles } from './search';
import {
  makeDb,
  seedRoot,
  FIXTURE_ROOT_A,
  FIXTURE_ROOT_B,
  DEFAULT_CORPUS_A,
  DEFAULT_CORPUS_B,
  NFD_LINEAR,
} from './search-test-helper';

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.now();

let db: Database.Database;
let rootA: string;
let rootB: string;

beforeEach(async () => {
  db = await makeDb();
  rootA = seedRoot(db, FIXTURE_ROOT_A, DEFAULT_CORPUS_A);
  rootB = seedRoot(db, FIXTURE_ROOT_B, DEFAULT_CORPUS_B);
});

afterEach(() => {
  db.close();
});

describe('searchFiles — 기본 동작', () => {
  it('빈 검색어와 공백만 있는 검색어는 오류 없이 빈 결과를 반환한다', () => {
    for (const query of ['', '   ', '\t\n']) {
      const res = searchFiles(db, { query });
      expect(res.items).toEqual([]);
      expect(res.totalCount).toBe(0);
      expect(res.hasMore).toBe(false);
    }
  });

  it('한국어 부분 일치: "선형대수"는 이름/하위폴더의 모든 일치 파일을 찾는다', () => {
    const res = searchFiles(db, { query: '선형대수', limit: 50 });
    const names = res.items.map((item) => item.name);
    expect(names).toContain('선형대수 요약.pdf');
    expect(names).toContain(`${NFD_LINEAR} 연습.pdf`); // NFD 파일명 (표기는 원문 그대로)
    expect(names).toContain('고급 선형대수 노트.pdf');
    expect(names).toContain('선형대수-과제.docx');
    expect(names).toContain('선형대수-시험범위.pdf'); // 다른 루트
    expect(res.totalCount).toBe(5);
    expect(res.items.every((item) => item.matchedIn === 'name')).toBe(true);
  });

  it('NFD 파일명과 NFC 검색어가 서로 매칭된다', () => {
    const res = searchFiles(db, { query: '선형대수', limit: 50 });
    expect(res.items.some((item) => item.name.includes('연습'))).toBe(true);
    // NFC 파일명도 NFD 질의로 찾힌다
    const jamoQuery = '\u1109\u1165\u11AB\u1112\u1167\u11BC'; // 선형 (NFD)
    const res2 = searchFiles(db, { query: jamoQuery, limit: 50 });
    expect(res2.totalCount).toBeGreaterThanOrEqual(5);
  });

  it('띄어쓰기를 무시한다: "선형 대수" = "선형대수"', () => {
    const withSpace = searchFiles(db, { query: '선형 대수', limit: 50 });
    const without = searchFiles(db, { query: '선형대수', limit: 50 });
    expect(withSpace.totalCount).toBe(without.totalCount);
  });

  it('영문은 대소문자를 무시한다', () => {
    const res = searchFiles(db, { query: 'linear' });
    expect(res.items.map((i) => i.name)).toContain('Linear Algebra.pdf');
    const upper = searchFiles(db, { query: 'LINEAR ALGEBRA' });
    expect(upper.totalCount).toBe(1);
  });

  it('2글자/1글자 짧은 질의도 결과를 반환한다 (instr 폴백)', () => {
    const two = searchFiles(db, { query: '대수' });
    expect(two.totalCount).toBeGreaterThanOrEqual(5);
    const one = searchFiles(db, { query: '대' });
    expect(one.totalCount).toBeGreaterThanOrEqual(5);
  });

  it('초성 검색: "ㅅㅎㄷㅅ"로 선형대수 파일을 찾는다', () => {
    const res = searchFiles(db, { query: 'ㅅㅎㄷㅅ', limit: 50 });
    expect(res.totalCount).toBeGreaterThanOrEqual(5);
  });

  it('혼합 초성 검색: "ㅅ형대수"도 선형대수 파일을 찾는다', () => {
    const res = searchFiles(db, { query: 'ㅅ형대수', limit: 50 });
    expect(res.totalCount).toBeGreaterThanOrEqual(5);
  });

  it('경로(폴더명)로도 찾힌다: "1학기"', () => {
    const res = searchFiles(db, { query: '1학기' });
    expect(res.items.map((i) => i.name)).toContain('선형대수-과제.docx');
    expect(res.items[0].matchedIn).toBe('path');
  });

  it.each(['%', '_', '%%%', '"', "'", ';', '--', '/*', '\\', '^', '*', '(', ')', '[', ']'])(
    '특수문자 질의 "%s"가 오류 없이 처리된다',
    (query) => {
      expect(() => searchFiles(db, { query })).not.toThrow();
    },
  );

  it('FTS 구문 주입 시도는 오류 없이 0건 또는 부분 결과를 반환한다', () => {
    for (const query of ['" OR 1=1 --', '"; DROP TABLE indexed_files;--', 'a" OR "b', 'NOT x']) {
      expect(() => searchFiles(db, { query })).not.toThrow();
    }
    // 테이블이 살아 있는지 확인
    const res = searchFiles(db, { query: '선형대수' });
    expect(res.totalCount).toBeGreaterThanOrEqual(5);
  });
});

describe('searchFiles — 필터', () => {
  it('종류 필터: document/image/other', () => {
    const docs = searchFiles(db, { query: '선형대수', kind: 'document', limit: 50 });
    expect(docs.items.every((i) => i.kind === 'document')).toBe(true);
    const images = searchFiles(db, { query: '사진', kind: 'image' });
    expect(images.items.map((i) => i.name)).toContain('사진 01.png');
    const others = searchFiles(db, { query: '보고서', kind: 'other' });
    expect(others.items.map((i) => i.name)).toContain('보고서-2024.hwp');
    expect(others.items.map((i) => i.name)).not.toContain('보고서.pdf');
  });

  it('확장자 필터', () => {
    const pdfs = searchFiles(db, { query: '선형대수', ext: '.pdf', limit: 50 });
    expect(pdfs.items.every((i) => i.ext === '.pdf')).toBe(true);
    expect(pdfs.items.map((i) => i.name)).not.toContain('선형대수-과제.docx');
  });

  it('폴더(루트) 필터', () => {
    const onlyB = searchFiles(db, { query: '선형대수', rootId: rootB, limit: 50 });
    expect(onlyB.items.map((i) => i.name)).toEqual(['선형대수-시험범위.pdf']);
    const onlyA = searchFiles(db, { query: '선형대수', rootId: rootA, limit: 50 });
    expect(onlyA.items).toHaveLength(4);
  });

  it('기간 필터: today/week/month/year', () => {
    const recent = searchFiles(db, { query: '선형대수', period: 'year', limit: 50 });
    expect(recent.totalCount).toBeGreaterThanOrEqual(5); // 기본 픽스처는 모두 최신
    // mtime을 400일 전으로 바꾼 행은 year 필터에서 빠져야 한다
    db.prepare('UPDATE indexed_files SET mtime_ms = ?').run(NOW - 400 * DAY_MS);
    const after = searchFiles(db, { query: '선형대수', period: 'year', limit: 50 });
    expect(after.totalCount).toBe(0);
    const all = searchFiles(db, { query: '선형대수', limit: 50 });
    expect(all.totalCount).toBe(5); // 기간 무관하면 그대로
    const today = searchFiles(db, { query: '선형대수', period: 'today' });
    expect(today.totalCount).toBe(0);
  });
});

describe('searchFiles — 정렬과 페이지네이션', () => {
  beforeEach(() => {
    // 동일 이름 40건(고정 mtime/size 차이)으로 페이지네이션 검증
    const files = Array.from({ length: 40 }, (_, i) => ({
      name: `반복자료 ${String(i).padStart(2, '0')}.pdf`,
      size: (i + 1) * 1000,
      mtimeMs: NOW - i * DAY_MS,
    }));
    seedRoot(db, 'C:\\반복', files);
  });

  it('페이지네이션: 전 페이지를 순회하면 중복 없이 totalCount와 일치한다', () => {
    const first = searchFiles(db, { query: '반복자료', limit: 15, offset: 0 });
    expect(first.totalCount).toBe(40);
    expect(first.hasMore).toBe(true);
    expect(first.items).toHaveLength(15);
    const second = searchFiles(db, { query: '반복자료', limit: 15, offset: 15 });
    const third = searchFiles(db, { query: '반복자료', limit: 15, offset: 30 });
    expect(third.items).toHaveLength(10);
    expect(third.hasMore).toBe(false);
    const ids = [...first.items, ...second.items, ...third.items].map((i) => i.id);
    expect(new Set(ids).size).toBe(40);
    const beyond = searchFiles(db, { query: '반복자료', limit: 15, offset: 60 });
    expect(beyond.items).toHaveLength(0);
    expect(beyond.totalCount).toBe(40);
    expect(beyond.hasMore).toBe(false);
  });

  it('정렬: 이름/수정일/크기 — 결정적이고 중복 없다', () => {
    const byName = searchFiles(db, { query: '반복자료', sort: 'name', limit: 50 });
    const names = byName.items.map((i) => i.name);
    expect([...names].sort((a, b) => a.localeCompare(b, 'ko'))).toEqual(names);
    const byMtime = searchFiles(db, { query: '반복자료', sort: 'mtime', limit: 50 });
    for (let i = 1; i < byMtime.items.length; i += 1) {
      expect(byMtime.items[i - 1].mtimeMs).toBeGreaterThanOrEqual(byMtime.items[i].mtimeMs);
    }
    const bySize = searchFiles(db, { query: '반복자료', sort: 'size', limit: 50 });
    for (let i = 1; i < bySize.items.length; i += 1) {
      expect(bySize.items[i - 1].size).toBeGreaterThanOrEqual(bySize.items[i].size);
    }
  });

  it('관련도 랭킹: 이름 접두 일치가 부분 일치보다 먼저 온다', () => {
    const res = searchFiles(db, { query: '선형대수', sort: 'relevance', limit: 50 });
    const prefix = res.items.findIndex((i) => i.name.startsWith('선형대수'));
    const partial = res.items.findIndex((i) => i.name === '고급 선형대수 노트.pdf');
    expect(prefix).toBeGreaterThanOrEqual(0);
    expect(partial).toBeGreaterThan(prefix);
  });

  it('limit 경계값: 50 초과 질의는 파서가 거부하고, 호출은 50으로 제한된다', () => {
    const res = searchFiles(db, { query: '반복자료', limit: 10_000 });
    expect(res.limit).toBe(50);
  });
});

describe('searchFiles — FTS 일관성 (트리거)', () => {
  it('파일 추가 → 인덱스 매칭, 삭제 → 미매칭', async () => {
    const { insertFileBatch, deleteFileByPath, clearRootFiles } = await import('../indexer/store');
    insertFileBatch(db, rootA, [
      { path: 'C:\\공부\\새로운검증파일.pdf', name: '새로운검증파일.pdf', size: 100, mtimeMs: NOW, status: 'ok' },
    ]);
    expect(searchFiles(db, { query: '새로운검증파일' }).totalCount).toBe(1);
    deleteFileByPath(db, rootA, 'C:\\공부\\새로운검증파일.pdf');
    expect(searchFiles(db, { query: '새로운검증파일' }).totalCount).toBe(0);
    clearRootFiles(db, rootA);
    expect(searchFiles(db, { query: '한국사' }).totalCount).toBe(0);
  });

  it('이름 변경(rename)은 watch와 같이 삭제+추가로 반영되고 FTS도 일관된다', async () => {
    const { insertFileBatch, deleteFileByPath } = await import('../indexer/store');
    expect(searchFiles(db, { query: '리네임대상' }).totalCount).toBe(0);
    insertFileBatch(db, rootA, [
      { path: 'C:\\공부\\리네임대상.pdf', name: '리네임대상.pdf', size: 50, mtimeMs: NOW, status: 'ok' },
    ]);
    expect(searchFiles(db, { query: '리네임대상' }).totalCount).toBe(1);
    // watch rename: 옛 경로 삭제 + 새 경로 upsert
    deleteFileByPath(db, rootA, 'C:\\공부\\리네임대상.pdf');
    insertFileBatch(db, rootA, [
      { path: 'C:\\공부\\리네임완료.pdf', name: '리네임완료.pdf', size: 50, mtimeMs: NOW, status: 'ok' },
    ]);
    expect(searchFiles(db, { query: '리네임대상' }).totalCount).toBe(0);
    expect(searchFiles(db, { query: '리네임완료' }).totalCount).toBe(1);
  });

  it('루트 제거 시 소속 파일이 FTS에서도 사라진다', async () => {
    const { removeRoot } = await import('../indexer/store');
    expect(searchFiles(db, { query: '보고서' }).totalCount).toBe(2);
    removeRoot(db, rootB);
    const res = searchFiles(db, { query: '보고서' });
    expect(res.items.map((i) => i.name)).toEqual(['보고서-2024.hwp']); // A에 남은 것만
    expect(res.totalCount).toBe(1);
  });

  it('integrity-check가 항상 통과한다 (외부 콘텐츠 FTS 일치)', () => {
    expect(() =>
      db.exec(`INSERT INTO indexed_files_fts(indexed_files_fts) VALUES('integrity-check')`),
    ).not.toThrow();
  });
});

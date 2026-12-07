import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { extractFromBytes, EXTRACTION_LIMITS } from './extract';
import {
  makeCsv10000Rows,
  makeDocxWithTable,
  makeKoreanPdf,
  makePptx50Slides,
  makeTextFixtures,
} from './fixtures';

let fixtureDir: string;
const paths: Record<string, string> = {};

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), 'studyhub-doc-extract-'));
  Object.assign(paths, {
    pdf: join(fixtureDir, 'korean.pdf'),
    scanned: join(fixtureDir, 'scanned.pdf'),
    encrypted: join(fixtureDir, 'encrypted.pdf'),
    docx: join(fixtureDir, 'table.docx'),
    pptx: join(fixtureDir, 'slides.pptx'),
    csv: join(fixtureDir, 'rows.csv'),
    txt: join(fixtureDir, 'note.txt'),
    md: join(fixtureDir, 'note.md'),
  });
  await Promise.all([
    makeKoreanPdf(paths.pdf),
    makeKoreanPdf(paths.scanned, { scanned: true }),
    makeKoreanPdf(paths.encrypted, { encrypted: true }),
    makeDocxWithTable(paths.docx),
    makePptx50Slides(paths.pptx),
    makeCsv10000Rows(paths.csv),
    makeTextFixtures(paths.txt, paths.md),
  ]);
}, 120_000);

afterAll(async () => {
  if (fixtureDir) await rm(fixtureDir, { recursive: true, force: true });
});

async function sha256(path: string): Promise<string> {
  return createHash('sha256').update(await readFile(path)).digest('hex');
}

describe('문서 추출 — 표준 픽스처와 원본 보존', () => {
  it('한국어 PDF: 페이지 매핑과 텍스트가 정확하고 원본 SHA-256이 불변이다', async () => {
    const before = await sha256(paths.pdf);
    const started = performance.now();
    const result = await extractFromBytes(await readFile(paths.pdf), '.pdf');
    console.log(`[doc-extract] pdf pages=2 ${(performance.now() - started).toFixed(1)}ms heapUsed=${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1)}MB`);
    expect(result.status).toBe('done');
    expect(result.sections).toHaveLength(2);
    expect(result.sections[0].label).toBe('p.1');
    expect(result.sections[0].text).toContain('선형대수 핵심 정리');
    expect(result.sections[0].text).toContain('고윳값과 고유벡터');
    expect(result.sections[1].label).toBe('p.2');
    expect(result.sections[1].text).toContain('연습 문제 3');
    expect(await sha256(paths.pdf)).toBe(before);
  }, 60_000);

  it('스캔 PDF는 OCR 성공으로 위장하지 않고 scanned를 반환한다', async () => {
    const result = await extractFromBytes(await readFile(paths.scanned), '.pdf');
    expect(result.status).toBe('scanned');
    expect(result.sections).toEqual([]);
    expect(result.errorMessage).toContain('OCR');
  }, 60_000);

  it('암호 PDF는 encrypted를 반환한다', async () => {
    const result = await extractFromBytes(await readFile(paths.encrypted), '.pdf');
    expect(result.status).toBe('encrypted');
    expect(result.sections).toEqual([]);
  }, 60_000);

  it('DOCX: 한국어 본문과 표 셀/행 경계를 보존한다', async () => {
    const before = await sha256(paths.docx);
    const started = performance.now();
    const result = await extractFromBytes(await readFile(paths.docx), '.docx');
    console.log(`[doc-extract] docx table ${(performance.now() - started).toFixed(1)}ms heapUsed=${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1)}MB`);
    expect(result.status).toBe('done');
    const text = result.sections[0].text;
    expect(text).toContain('선형대수 보고서');
    expect(text).toContain('고윳값');
    expect(text).toContain('Av = λv');
    expect(text).toMatch(/개념\t설명/);
    expect(text).toMatch(/고윳값\tλ를 사용하는 스칼라 값/);
    expect(text).toMatch(/고유벡터\tAv = λv를 만족하는 벡터/);
    expect(text).toContain('표 다음에는 행렬식과 대각화를 복습합니다.');
    expect(await sha256(paths.docx)).toBe(before);
  });

  it('PPTX: 50개 슬라이드 순서·위치·표 경계가 정확하다', async () => {
    const before = await sha256(paths.pptx);
    const started = performance.now();
    const result = await extractFromBytes(await readFile(paths.pptx), '.pptx');
    console.log(`[doc-extract] pptx slides=50 ${(performance.now() - started).toFixed(1)}ms heapUsed=${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1)}MB`);
    expect(result.status).toBe('done');
    expect(result.sections).toHaveLength(50);
    expect(result.sections[0].label).toBe('슬라이드 1');
    expect(result.sections[11].label).toBe('슬라이드 12');
    expect(result.sections[11].text).toContain('고윳값과 고유벡터를 정의합니다.');
    expect(result.sections[11].text).toMatch(/고윳값\tλ 스칼라/);
    expect(result.sections[11].text).toMatch(/고유벡터\tAv = λv/);
    expect(result.sections[49].label).toBe('슬라이드 50');
    expect(await sha256(paths.pptx)).toBe(before);
  }, 60_000);

  it('CSV: 10,000행을 각각 매핑하고 셀 경계를 보존한다', async () => {
    const before = await sha256(paths.csv);
    const started = performance.now();
    const result = await extractFromBytes(await readFile(paths.csv), '.csv');
    console.log(`[doc-extract] csv rows=10001 ${(performance.now() - started).toFixed(1)}ms heapUsed=${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(1)}MB`);
    expect(result.status).toBe('done');
    expect(result.sections).toHaveLength(10_001);
    expect(result.sections[0].label).toBe('행 1');
    expect(result.sections[12].label).toBe('행 13');
    expect(result.sections[12].text).toBe('12\t선형대수\t고윳값, 고유벡터');
    expect(result.sections[10_000].label).toBe('행 10001');
    expect(result.sections[10_000].text).toContain('행렬식과 대각화');
    expect(await sha256(paths.csv)).toBe(before);
  }, 60_000);

  it('TXT/MD: 한국어 유니코드와 읽기 순서를 보존한다', async () => {
    const txt = await extractFromBytes(await readFile(paths.txt), '.txt');
    expect(txt.status).toBe('done');
    expect(txt.sections[0].label).toBe('본문');
    expect(txt.sections[0].text).toBe('선형대수 노트\n고윳값과 고유벡터\nAv = λv');
    const md = await extractFromBytes(await readFile(paths.md), '.md');
    expect(md.status).toBe('done');
    expect(md.sections[0].text).toContain('도함수와 적분의 관계를 설명합니다.');
  });
});

describe('문서 추출 — 실패와 리소스 한도', () => {
  it('0바이트/미지원/손상 입력을 구분한다', async () => {
    expect((await extractFromBytes(new Uint8Array(), '.pdf')).status).toBe('empty');
    expect((await extractFromBytes(new TextEncoder().encode('x'), '.doc')).status).toBe('unsupported');
    expect((await extractFromBytes(new TextEncoder().encode('not a pdf'), '.pdf')).status).toBe('corrupt');
    await expect(extractFromBytes(new TextEncoder().encode('not a docx'), '.docx')).rejects.toMatchObject({ code: 'corrupt' });
    await expect(extractFromBytes(new TextEncoder().encode('not a pptx'), '.pptx')).rejects.toMatchObject({ code: 'corrupt' });
  }, 60_000);

  it('64MB 초과 파일은 해석하지 않고 too_large를 반환한다', async () => {
    const result = await extractFromBytes(new Uint8Array(EXTRACTION_LIMITS.maxFileBytes + 1), '.pdf');
    expect(result.status).toBe('too_large');
    expect(result.sections).toEqual([]);
  });

  it('취소 플래그가 있으면 추출을 중단하고 cancelled를 반환한다', async () => {
    await expect(
      extractFromBytes(await readFile(paths.csv), '.csv', { isCancelled: () => true }),
    ).rejects.toMatchObject({ code: 'cancelled' });
  });
});

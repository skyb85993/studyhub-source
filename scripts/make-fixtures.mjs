#!/usr/bin/env node
/**
 * 인덱싱 픽스처 생성기 (GOAL-3-1). 대용량 데이터셋 테스트용 임시 폴더를 만든다.
 * 사용: node scripts/make-fixtures.mjs [개수] [대상 경로]
 *   예: node scripts/make-fixtures.mjs 100000 C:\Temp\studyhub-fixture-100k
 */
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Buffer } from 'node:buffer';

const count = Number(process.argv[2] ?? 10000);
const target = process.argv[3] ?? join(process.env.TEMP ?? '.', `studyhub-fixture-${count}`);

if (!Number.isFinite(count) || count <= 0 || count > 1_000_000) {
  console.error('파일 개수는 1~1,000,000 사이여야 합니다.');
  process.exit(1);
}

rmSync(target, { recursive: true, force: true });

const KOREAN_NAMES = ['선형대수', '미적분', '영문학', '한국사', '물리학개론', '보고서', '과제', '시험범위', '요약노트', '강의자료'];
const EXTS = ['.pdf', '.txt', '.md', '.csv', '.docx', '.png', '.pptx'];
const DIRS = ['1학기', '2학기', '참고자료', '개인', '수업'];

let written = 0;
const start = Date.now();
for (let i = 0; i < count; i++) {
  const dir = join(target, DIRS[i % DIRS.length], `week${(i % 15) + 1}`);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const name = `${KOREAN_NAMES[i % KOREAN_NAMES.length]}-${i}${EXTS[i % EXTS.length]}`;
  writeFileSync(join(dir, name), Buffer.alloc(64, i % 251));
  written += 1;
  if (written % 10000 === 0) {
    console.log(`생성 중… ${written.toLocaleString('ko-KR')}/${count.toLocaleString('ko-KR')}`);
  }
}
const seconds = ((Date.now() - start) / 1000).toFixed(1);
console.log(`완료: ${written.toLocaleString('ko-KR')}개 파일 → ${target} (${seconds}s)`);

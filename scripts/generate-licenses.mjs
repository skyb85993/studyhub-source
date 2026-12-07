/**
 * 서드파티 라이선스 목록 생성기 (빌드 산출물아님, 필요 시 실행).
 * 실행: node scripts/generate-licenses.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { format, resolveConfig } from 'prettier';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const names = [
  ...Object.keys(pkg.dependencies || {}),
  ...Object.keys(pkg.devDependencies || {}),
].sort();
const rows = names.map((name) => ({
  name,
  license: lock.packages[`node_modules/${name}`]?.license || '',
}));
const counts = {};
for (const row of rows) counts[row.license] = (counts[row.license] || 0) + 1;

let md =
  '# 서드파티 라이선스\n\n생성: `scripts/generate-licenses.mjs` · 기준 `package-lock.json`\n\n';
md += `## 직접 의존성 ${rows.length}개\n\n| 패키지 | 라이선스 |\n|---|---|\n`;
for (const row of rows) md += `| ${row.name} | ${row.license} |\n`;
md += `\n요약: ${Object.entries(counts)
  .map(([k, v]) => `${k} ${v}개`)
  .join(', ')}\n`;
md += '\n## 동봉한 OCR 언어 데이터\n\n';
md +=
  '- 영어: [Tesseract tessdata_fast](https://github.com/tesseract-ocr/tessdata_fast) · [Apache-2.0 라이선스](../vendor/tessdata/LICENSE.eng)\n';
md +=
  '- 한국어: [Tesseract tessdata_best](https://github.com/tesseract-ocr/tessdata_best) · [Apache-2.0 라이선스](../vendor/tessdata/LICENSE.kor)\n\n';
md += '각 라이선스 원문은 설치 후 `resources/tessdata` 폴더에도 있습니다.\n';
writeFileSync('docs/THIRD_PARTY_LICENSES.md', md, 'utf8');

const ts = `/** package.json/package-lock.json에서 생성한 직접 의존성 라이선스 목록 (자동 생성) */\nexport type LicenseEntry = { name: string; license: string };\nexport const OPEN_SOURCE_LICENSES: LicenseEntry[] = ${JSON.stringify(rows, null, 2)};\n`;
const output = 'shared/licenses.ts';
const options = await resolveConfig(output);
writeFileSync(output, await format(ts, { ...options, filepath: output }), 'utf8');

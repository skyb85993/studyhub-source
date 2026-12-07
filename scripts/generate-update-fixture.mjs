#!/usr/bin/env node
/** 로컬 업데이트 픽스처 생성기 — 공개 업로드 없이 채널/아키텍처별 manifest를 만든다. */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const channels = ['stable', 'beta', 'dev'];
const outRoot = join('out', 'update-fixture');

function sha(buffer, algorithm) { return createHash(algorithm).update(buffer).digest('base64'); }
function manifest(file, channel) {
  const buffer = readFileSync(file);
  const name = basename(file);
  return [
    `version: ${version}`,
    'files:',
    `  - url: ${name}`,
    `    sha512: ${sha(buffer, 'sha512')}`,
    `    size: ${buffer.length}`,
    `    blockMapUrl: ${name}.blockmap`,
    `path: ${name}`,
    `sha512: ${sha(buffer, 'sha512')}`,
    `releaseDate: '${new Date().toISOString()}'`,
    'releaseNotes: |',
    `  StudyHub ${version} (${channel} 채널 로컬 검증 픽스처)`,
  ].join('\n') + '\n';
}

mkdirSync(outRoot, { recursive: true });
const sums = [];
for (const channel of channels) {
  const dir = join(outRoot, channel);
  mkdirSync(dir, { recursive: true });
  const prefix = channel === 'stable' ? 'latest' : channel;
  const artifacts = [
    [`dist/StudyHub-Setup-${version}-x64.exe`, `${prefix}.yml`],
    [`dist/StudyHub-Setup-${version}-arm64.exe`, `${prefix}-arm64.yml`],
  ];
  for (const [file, name] of artifacts) {
    if (!existsSync(file)) throw new Error(`missing installer: ${file}`);
    const buffer = readFileSync(file);
    writeFileSync(join(dir, name), manifest(file, channel));
    copyFileSync(file, join(dir, basename(file)));
    const blockmap = `${file}.blockmap`;
    if (existsSync(blockmap)) copyFileSync(blockmap, join(dir, basename(blockmap)));
    sums.push(`${createHash('sha256').update(buffer).digest('hex')}  ${channel}/${basename(file)}`);
  }
  writeFileSync(join(dir, 'SHA256SUMS.txt'), sums.filter((s) => s.includes(`${channel}/`)).join('\n') + '\n');
}
writeFileSync(join(outRoot, 'SHA256SUMS.txt'), sums.join('\n') + '\n');
process.stdout.write(`GENERATED ${version} ${channels.join(',')} manifests ${channels.length * 2}\n`);

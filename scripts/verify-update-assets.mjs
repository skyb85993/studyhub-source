#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { URL } from 'node:url';

const require = createRequire(import.meta.url);
const { dump, load } = createRequire(require.resolve('electron-updater'))('js-yaml');
const [arch, channel, option, ...extra] = process.argv.slice(2);
const finalize = option === '--finalize';
if (
  !['arm64', 'x64'].includes(arch) ||
  !['latest', 'beta', 'dev'].includes(channel) ||
  (option !== undefined && !finalize) ||
  extra.length
) {
  throw new Error(
    'Usage: node scripts/verify-update-assets.mjs <arm64|x64> <latest|beta|dev> [--finalize]',
  );
}

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const name = `StudyHub-Setup-${version}-${arch}.exe`;
const installer = join('dist', name);
const installerStat = await stat(installer);
if (!installerStat.size) throw new Error('Installer is empty.');

const generated = join('dist', `${channel}.yml`);
const info = load(await readFile(generated, 'utf8'));
const file = info?.files?.[0];
if (info?.version !== version || info.files?.length !== 1 || file?.url !== name) {
  throw new Error(`Update manifest does not match ${name}.`);
}

const appDir = arch === 'arm64' ? 'win-arm64-unpacked' : 'win-unpacked';
const config = load(await readFile(join('dist', appDir, 'resources', 'app-update.yml'), 'utf8'));
const feed = typeof config?.url === 'string' ? URL.parse(config.url) : null;
const releaseRepository = process.env.STUDYHUB_RELEASE_REPOSITORY;
const publisher = [config?.publisherName].flat();
if (
  config?.provider !== 'generic' ||
  config.channel !== channel ||
  !releaseRepository ||
  feed?.href !== `https://github.com/${releaseRepository}/releases/download/` ||
  config.verifyUpdateCodeSignature === false ||
  !publisher.length ||
  publisher.some((name) => typeof name !== 'string' || !name.trim()) ||
  !publisher.includes(process.env.STUDYHUB_WINDOWS_PUBLISHER)
) {
  throw new Error(
    'Packaged update configuration does not match its GitHub Releases feed or Windows publisher.',
  );
}

const blockmap = `${installer}.blockmap`;
if (finalize) {
  const { buildBlockMap } = require('app-builder-lib/out/targets/blockmap/blockmap.js');
  const result = await buildBlockMap(installer, 'gzip', blockmap);
  Object.assign(file, { sha512: result.sha512, size: result.size });
  Object.assign(info, { path: name, sha512: result.sha512, releaseDate: new Date().toISOString() });
  await writeFile(generated, dump(info), 'utf8');
}

const hash = createHash('sha512');
for await (const chunk of createReadStream(installer)) hash.update(chunk);
const sha512 = hash.digest('base64');
if (
  !(await stat(blockmap)).size ||
  file.sha512 !== sha512 ||
  file.size !== installerStat.size ||
  info.path !== name ||
  info.sha512 !== sha512
) {
  throw new Error(`Update manifest or blockmap does not match ${name}.`);
}

if (arch === 'arm64') await rename(generated, join('dist', `${channel}-arm64.yml`));
process.stdout.write(`Verified signed update metadata for ${name}\n`);

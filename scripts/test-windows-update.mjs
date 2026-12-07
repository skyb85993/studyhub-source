import { Buffer } from 'node:buffer';
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { _electron as electron } from 'playwright-core';

assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
const require = createRequire(import.meta.url);
const { load, dump } = createRequire(require.resolve('electron-updater'))('js-yaml');
const { extractFile, uncache } = await import('@electron/asar');
const [sandbox, baseVersion, updateVersion, architecture, signing] = process.argv.slice(2);
assert.equal(process.arch, architecture);
const program = join(sandbox, 'installed', 'StudyHub.exe');
const asar = join(sandbox, 'installed', 'resources', 'app.asar');
assert.equal(
  JSON.parse(extractFile(asar, join('node_modules', 'electron-updater', 'package.json')).toString())
    .name,
  'electron-updater',
);
const useManifest = signing === 'Manifest';
const publicFeed = signing === 'Public';
const manifestBase = architecture === 'arm64' ? 'beta-arm64' : 'beta';
const manifestName = manifestBase + (useManifest ? '.manifest.json' : '.yml');
const installerName = (version) => `StudyHub-Setup-${version}-${architecture}.exe`;
const updateInstaller = installerName(updateVersion);
const requests = new Set();
let stage = 'older';
let server;
if (!publicFeed) {
  const manifestBytes = await readFile(join('dist', manifestName));
  const downgrade = '89.0.0-rc.1';
  const wrongFile = join(sandbox, 'wrong-publisher.exe');
  const servedVersions = new Map([
    [
      `${installerName(baseVersion)}.blockmap`,
      resolve('dist', `${installerName(baseVersion)}.blockmap`),
    ],
    [`${updateInstaller}.blockmap`, resolve('dist', `${updateInstaller}.blockmap`)],
    [updateInstaller, resolve('dist', updateInstaller)],
  ]);
  const manifests = new Map([
    ['valid', manifestBytes],
    ['tampered', manifestBytes],
  ]);
  const signatures = new Map();
  if (useManifest) {
    const metadata = JSON.parse(manifestBytes.toString('utf8'));
    const older = Buffer.from(
      JSON.stringify({
        ...metadata,
        version: downgrade,
        installer: { ...metadata.installer, name: installerName(downgrade) },
      }),
    );
    const privateKey = await readFile(join(sandbox, 'keys', 'update-private.pem'));
    const realSignature = await readFile(join('dist', manifestName + '.sig'));
    const other = generateKeyPairSync('ed25519');
    manifests.set('older', older);
    manifests.set('wrong-key', manifestBytes);
    manifests.set('missing-signature', manifestBytes);
    signatures.set('older', sign(null, older, privateKey));
    signatures.set('valid', realSignature);
    signatures.set('tampered', realSignature);
    signatures.set('wrong-key', sign(null, manifestBytes, other.privateKey));
  } else {
    const metadata = load(manifestBytes.toString('utf8'));
    const older = {
      ...metadata,
      version: downgrade,
      files: [{ ...metadata.files[0], url: installerName(downgrade) }],
    };
    const digest = createHash('sha512');
    for await (const chunk of createReadStream(wrongFile)) digest.update(chunk);
    const sha512 = digest.digest('base64');
    const wrong = {
      ...metadata,
      sha512,
      files: [{ ...metadata.files[0], sha512, size: (await stat(wrongFile)).size }],
    };
    manifests.set('older', dump(older));
    manifests.set('wrong-publisher', dump(wrong));
  }
  server = createServer(async (request, response) => {
    try {
      const asset = new URL(request.url, 'http://127.0.0.1').pathname.slice(1);
      requests.add(`${stage}:${asset}`);
      if (asset === manifestName) {
        response.end(manifests.get(stage));
        return;
      }
      if (asset === manifestName + '.sig') {
        const signature = signatures.get(stage);
        if (signature) response.end(signature);
        else response.writeHead(404).end();
        return;
      }
      if (asset === updateInstaller && stage === 'tampered') {
        response.end('tampered installer');
        return;
      }
      const path =
        stage === 'wrong-publisher'
          ? asset === updateInstaller
            ? wrongFile
            : undefined
          : servedVersions.get(asset);
      if (!path) {
        response.writeHead(404).end();
        return;
      }
      const { size } = await stat(path);
      const range = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
      const start = range ? Number(range[1]) : 0;
      const end = range ? Number(range[2]) : size - 1;
      if (start > end || end >= size) {
        response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
        return;
      }
      response.writeHead(range ? 206 : 200, {
        'Content-Length': end - start + 1,
        'Accept-Ranges': 'bytes',
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
      });
      const stream = createReadStream(path, { start, end });
      response.on('close', () => stream.destroy());
      stream.on('error', (error) => response.destroy(error));
      stream.pipe(response);
    } catch {
      response.destroy();
    }
  });
  await new Promise((done, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', done);
  });
}
const env = {
  ...process.env,
  STUDYHUB_DEBUG: '1',
  STUDYHUB_USER_DATA_DIR: join(sandbox, 'profile'),
  ...(server ? { STUDYHUB_TEST_UPDATE_FEED: `http://127.0.0.1:${server.address().port}/` } : {}),
};
if (publicFeed) delete env.STUDYHUB_TEST_UPDATE_FEED;
const launch = async () => {
  const app = await electron.launch({
    executablePath: program,
    cwd: sandbox,
    env,
    timeout: 60_000,
  });
  app
    .process()
    .stderr?.setEncoding('utf8')
    .on('data', (chunk) => {
      for (const line of chunk.split('\n')) {
        if (line.includes('UPDATE_ERROR') || line.includes('UPDATE_INIT_FAILED'))
          console.log(line.trim());
      }
    });
  return app;
};
let app;
try {
  app = await launch();
  let page = await app.firstWindow({ timeout: 60_000 });
  await page.waitForFunction(() => Boolean(window.studyhub));
  const initial = await page.evaluate(() => window.studyhub.appGetInfo());
  assert.equal(initial.appVersion, baseVersion);
  assert.equal(initial.arch, architecture);
  await page.evaluate(async () => {
    await window.studyhub.settings.set('autoUpdateEnabled', false);
    await window.studyhub.settings.set('updateChannel', 'beta');
    await window.studyhub.settings.set('theme', 'dark');
  });
  const note = await page.evaluate(() =>
    window.studyhub.learn.createNote({
      title: 'Update rehearsal note',
      contentMd: 'Preserve this study data',
    }),
  );
  assert.ok(note.id);
  if (publicFeed) {
    await page.evaluate(async () => {
      await window.studyhub.settings.set('autoUpdateEnabled', true);
      await window.studyhub.settings.set('updateCheckOnStartup', true);
    });
    await app.close();
    app = await launch();
    page = await app.firstWindow({ timeout: 60_000 });
    await page.waitForFunction(() => Boolean(window.studyhub));
    const discoveryDeadline = Date.now() + 60_000;
    let discovered;
    do {
      discovered = await page.evaluate(() => window.studyhub.updates.getStatus());
      if (['available', 'error', 'disabled', 'not-available'].includes(discovered.state)) break;
      await delay(500);
    } while (Date.now() < discoveryDeadline);
    assert.equal(discovered.state, 'available', JSON.stringify(discovered));
    assert.equal(discovered.version, updateVersion, JSON.stringify(discovered));
    console.log(
      `Discovered public GitHub release ${discovered.version} automatically on ${architecture}`,
    );
  }
  const originalPid = await app.evaluate(() => process.pid);
  const check = () => page.evaluate(() => window.studyhub.updates.check());
  const download = () => page.evaluate(() => window.studyhub.updates.download());
  if (!publicFeed) {
    assert.equal((await check()).state, 'not-available');
    if (useManifest) {
      for (const badStage of ['missing-signature', 'wrong-key']) {
        stage = badStage;
        const result = await check();
        assert.equal(result.state, 'error', JSON.stringify(result));
        assert.ok(!requests.has(`${stage}:${updateInstaller}`));
        console.log(`Rejected ${stage} metadata on ${architecture}`);
      }
    }
    for (const badStage of useManifest ? ['tampered'] : ['tampered', 'wrong-publisher']) {
      stage = badStage;
      const candidate = await check();
      assert.equal(candidate.state, 'available', JSON.stringify(candidate));
      const rejected = await download();
      assert.equal(rejected.state, 'error', JSON.stringify(rejected));
      assert.ok(requests.has(`${stage}:${updateInstaller}`));
      console.log(`Rejected ${stage} installer on ${architecture}`);
    }

    stage = 'valid';
    assert.equal((await check()).version, updateVersion);
  }
  const downloaded = await download();
  assert.equal(downloaded.state, 'downloaded', JSON.stringify(downloaded));
  if (!publicFeed) assert.ok(requests.has(`valid:${manifestName}`));
  try {
    await page.evaluate(() => window.studyhub.updates.install());
  } catch (error) {
    if (!/closed|destroyed/i.test(String(error))) throw error;
  }
  const stopAt = Date.now() + 120_000;
  let installed;
  while (Date.now() < stopAt) {
    try {
      uncache(asar);
      installed = JSON.parse(extractFile(asar, 'package.json').toString()).version;
      if (installed === updateVersion) break;
    } catch (error) {
      if (!['ENOENT', 'EBUSY', 'EPERM'].includes(error.code)) throw error;
    }
    await delay(1000);
  }
  assert.equal(installed, updateVersion, 'NSIS must replace the installed app');
  execFileSync(
    'pwsh',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        '$deadline = [DateTime]::UtcNow.AddSeconds(30);',
        'do {',
        '  $restarted = Get-Process -Name StudyHub -ErrorAction SilentlyContinue |',
        '    Where-Object { $_.Path -eq $env:STUDYHUB_REHEARSAL_EXE -and $_.Id -ne $env:STUDYHUB_OLD_PID };',
        '  if ($restarted) { $restarted | Stop-Process -ErrorAction Stop; exit 0 };',
        '  Start-Sleep -Milliseconds 500;',
        '} while ([DateTime]::UtcNow -lt $deadline);',
        "throw 'The installer did not relaunch StudyHub after the update.'",
      ].join(' '),
    ],
    {
      timeout: 40_000,
      env: { ...env, STUDYHUB_REHEARSAL_EXE: program, STUDYHUB_OLD_PID: String(originalPid) },
    },
  );
  app = await launch();
  page = await app.firstWindow({ timeout: 60_000 });
  await page.waitForFunction(() => Boolean(window.studyhub));
  const info = await page.evaluate(() => window.studyhub.appGetInfo());
  assert.equal(info.appVersion, updateVersion);
  assert.equal(info.arch, architecture);
  const settings = await page.evaluate(() => window.studyhub.settings.getAll());
  assert.equal(settings.theme, 'dark');
  assert.equal(settings.updateChannel, 'beta');
  const notes = await page.evaluate(() => window.studyhub.learn.listNotes());
  assert.ok(
    notes.items.some(
      (item) => item.id === note.id && item.contentMd === 'Preserve this study data',
    ),
  );
  console.log(
    publicFeed
      ? `PASS ${architecture}: public GitHub release auto-detected, downloaded, installed and relaunched; study data preserved`
      : `PASS ${architecture}: downgrade, tampered hash, wrong signer (${signing}), NSIS upgrade, automatic relaunch and study data persistence`,
  );
} finally {
  server?.closeAllConnections();
  server?.close();
  if (app) await app.close();
}

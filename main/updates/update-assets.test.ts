import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('../../scripts/verify-update-assets.mjs', import.meta.url));
const sha512 = (value: string) => createHash('sha512').update(value).digest('base64');

describe('finalizing Windows update assets after signing', () => {
  it.each(['x64', 'arm64'])(
    'regenerates the %s manifest and blockmap from the final installer',
    (arch) => {
      const root = mkdtempSync(join(tmpdir(), 'studyhub-update-assets-'));
      try {
        const version = '1.0.0-rc.11';
        const installer = `StudyHub-Setup-${version}-${arch}.exe`;
        const appDir = arch === 'arm64' ? 'win-arm64-unpacked' : 'win-unpacked';
        const resources = join(root, 'dist', appDir, 'resources');
        mkdirSync(resources, { recursive: true });
        writeFileSync(join(root, 'package.json'), JSON.stringify({ version }));
        writeFileSync(
          join(resources, 'app-update.yml'),
          [
            'provider: generic',
            'url: https://github.com/example/studyhub-releases/releases/download/',
            'channel: beta',
            'publisherName: [StudyHub Publisher]',
          ].join('\n'),
        );

        const unsigned = 'old installer';
        const signed = 'installer bytes returned by the signer';
        const dist = join(root, 'dist');
        writeFileSync(join(dist, installer), signed);
        writeFileSync(join(dist, `${installer}.blockmap`), 'stale blockmap');
        writeFileSync(
          join(dist, 'beta.yml'),
          JSON.stringify({
            version,
            files: [{ url: installer, sha512: sha512(unsigned), size: unsigned.length }],
            path: installer,
            sha512: sha512(unsigned),
          }),
        );

        const env = {
          ...process.env,
          STUDYHUB_RELEASE_REPOSITORY: 'example/studyhub-releases',
          STUDYHUB_WINDOWS_PUBLISHER: 'StudyHub Publisher',
        };
        expect(() =>
          execFileSync(process.execPath, [script, arch, 'beta', '--finalize'], {
            cwd: root,
            env,
            stdio: 'pipe',
          }),
        ).not.toThrow();
        const manifest = readFileSync(
          join(dist, arch === 'arm64' ? 'beta-arm64.yml' : 'beta.yml'),
          'utf8',
        );
        expect(manifest).toContain(sha512(signed));
        expect(manifest).not.toContain(sha512(unsigned));
        const blockmap = JSON.parse(
          gunzipSync(readFileSync(join(dist, `${installer}.blockmap`))).toString(),
        );
        expect(blockmap.files[0].sizes).toEqual([signed.length]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});

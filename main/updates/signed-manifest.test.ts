import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { loadSignedUpdate } from './signed-manifest';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const expected = {
  repository: 'example/studyhub-releases',
  channel: 'beta',
  architecture: 'x64',
  version: '1.0.0-rc.13',
};
const name = 'StudyHub-Setup-1.0.0-rc.13-x64.exe';
const sha512 = createHash('sha512').update('signed installer bytes').digest('base64');
function fixture(overrides: Record<string, unknown> = {}) {
  return Buffer.from(
    JSON.stringify({
      format: 'studyhub-update-v1',
      ...expected,
      installer: { name, sha512, size: 22 },
      ...overrides,
    }),
  );
}
function get(bytes: Buffer, signature: Buffer | null) {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(new Uint8Array(bytes)))
    .mockResolvedValueOnce(
      signature ? new Response(new Uint8Array(signature)) : new Response(null, { status: 404 }),
    );
  return loadSignedUpdate(
    new URL('https://github.com/example/studyhub-releases/releases/download/v1.0.0-rc.13/'),
    'beta',
    publicKey,
    expected,
    fetcher,
  );
}
describe('pinned update manifests', () => {
  it('uses the installer name and hash from a verified release manifest', async () => {
    const bytes = fixture();
    await expect(get(bytes, sign(null, bytes, privateKey))).resolves.toMatchObject({
      version: expected.version,
      files: [{ url: name, sha512, size: 22 }],
    });
  });
  it('rejects an unsigned manifest, tampering, and an unknown signer', async () => {
    const bytes = fixture();
    const { privateKey: otherKey } = generateKeyPairSync('ed25519');
    for (const [payload, signature] of [
      [bytes, null],
      [fixture({ version: '1.0.0-rc.14' }), sign(null, bytes, privateKey)],
      [bytes, sign(null, bytes, otherKey)],
    ] as const)
      await expect(get(payload, signature)).rejects.toThrow();
  });
  it.each([
    { repository: 'example/other' },
    { channel: 'dev' },
    { architecture: 'arm64' },
    { version: '1.0.0-rc.12' },
    { installer: { name: 'https://example.invalid/other.exe', sha512, size: 22 } },
  ])('rejects signed data outside the selected update target (%j)', async (change) => {
    const bytes = fixture(change);
    await expect(get(bytes, sign(null, bytes, privateKey))).rejects.toThrow();
  });
});

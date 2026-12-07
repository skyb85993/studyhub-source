import { createHash, verify, type KeyObject } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { AppUpdater, UpdateInfo } from 'electron-updater';
import { GenericProvider } from 'electron-updater/out/providers/GenericProvider';
import type { ProviderRuntimeOptions } from 'electron-updater/out/providers/Provider';

export type ManifestTarget = {
  repository: string;
  channel: string;
  architecture: string;
  version?: string;
};

async function readAsset(url: URL, limit: number, fetcher: typeof fetch): Promise<Buffer> {
  const response = await fetcher(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok || !response.body)
    throw new Error(`Update metadata request failed (${response.status}).`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) return Buffer.concat(chunks, size);
      size += part.value.byteLength;
      if (size > limit) throw new Error('Update metadata exceeds the permitted size.');
      chunks.push(part.value);
    }
  } finally {
    await reader.cancel();
  }
}

export async function loadSignedUpdate(
  base: URL,
  channelFile: string,
  key: KeyObject,
  target: ManifestTarget,
  fetcher: typeof fetch = fetch,
): Promise<UpdateInfo> {
  const manifest = new URL(`${channelFile}.manifest.json`, base);
  const [contents, signature] = await Promise.all([
    readAsset(manifest, 8192, fetcher),
    readAsset(new URL(manifest.href + '.sig'), 64, fetcher),
  ]);
  if (signature.length !== 64 || !verify(null, contents, key, signature)) {
    throw new Error('Update metadata signature is invalid.');
  }
  const data = JSON.parse(contents.toString('utf8'));
  if (
    !data ||
    data.format !== 'studyhub-update-v1' ||
    data.repository !== target.repository ||
    data.channel !== target.channel ||
    data.architecture !== target.architecture ||
    typeof data.version !== 'string' ||
    !/^\d+\.\d+\.\d+(?:-(?:rc|beta|dev)\.\d+)?$/.test(data.version) ||
    (target.version !== undefined && data.version !== target.version)
  ) {
    throw new Error('Signed metadata does not match the selected update.');
  }
  const { name, sha512, size } = data.installer ?? {};
  if (
    name !== `StudyHub-Setup-${data.version}-${target.architecture}.exe` ||
    typeof sha512 !== 'string' ||
    !/^[A-Za-z0-9+/]{86}==$/.test(sha512) ||
    !Number.isSafeInteger(size) ||
    size < 1
  ) {
    throw new Error('Signed installer information is invalid.');
  }
  return {
    version: data.version,
    files: [{ url: name, sha512, size }],
    path: name,
    sha512,
    releaseDate: '',
  };
}

export function signedManifestProvider(
  base: URL,
  channelFile: string,
  key: KeyObject,
  target: ManifestTarget,
) {
  return {
    provider: 'custom' as const,
    updateProvider: class extends GenericProvider {
      constructor(_options: unknown, updater: AppUpdater, runtime: ProviderRuntimeOptions) {
        super({ provider: 'generic', url: base.href }, updater, {
          ...runtime,
          isUseMultipleRangeRequest: false,
        });
      }

      override getLatestVersion() {
        return loadSignedUpdate(base, channelFile, key, target);
      }
    },
  };
}

export async function matchesSignedInstaller(path: string, info: UpdateInfo): Promise<boolean> {
  const expected = info.files[0];
  const hash = createHash('sha512');
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    if (expected.size === undefined || size > expected.size) return false;
    hash.update(chunk);
  }
  return size === expected.size && hash.digest('base64') === expected.sha512;
}

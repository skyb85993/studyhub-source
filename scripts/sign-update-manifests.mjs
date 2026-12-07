import { Buffer } from 'node:buffer';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
} from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const [command, directory, ...args] = process.argv.slice(2);
if (command === 'keygen' && directory && !args.length) {
  await mkdir(directory, { mode: 0o700 });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  await writeFile(
    join(directory, 'update-private.pem'),
    privateKey.export({ format: 'pem', type: 'pkcs8' }),
    {
      mode: 0o600,
      flag: 'wx',
    },
  );
  await writeFile(
    join(directory, 'update-public.der'),
    publicKey.export({ format: 'der', type: 'spki' }),
    { flag: 'wx' },
  );
  console.log('Created the update key pair. Keep update-private.pem outside the repository.');
} else if (command === 'sign' && directory) {
  const [channel, repository, version, publicKeyPath, ...architectures] = args;
  const track = {
    stable: /^\d+\.\d+\.\d+$/,
    beta: /^\d+\.\d+\.\d+-(?:rc|beta)\.\d+$/,
    dev: /^\d+\.\d+\.\d+-dev\.\d+$/,
  };
  const keyPath = process.env.STUDYHUB_UPDATE_SIGNING_KEY_FILE;
  if (
    !keyPath ||
    !publicKeyPath ||
    !Object.hasOwn(track, channel) ||
    !track[channel].test(version) ||
    !/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(repository) ||
    /\/\.{1,2}$/.test(repository) ||
    !architectures.length ||
    !architectures.every((arch) => ['arm64', 'x64'].includes(arch)) ||
    new Set(architectures).size !== architectures.length
  ) {
    throw new Error(
      'Expected channel, owner/repo, release version, public key file and one or more Windows architectures. Set STUDYHUB_UPDATE_SIGNING_KEY_FILE to the local private key path.',
    );
  }
  const key = createPrivateKey(await readFile(keyPath));
  const expectedKey = await readFile(publicKeyPath);
  if (
    key.asymmetricKeyType !== 'ed25519' ||
    !createPublicKey(key).export({ format: 'der', type: 'spki' }).equals(expectedKey)
  ) {
    throw new Error('Signing key does not match the public key packaged with StudyHub.');
  }

  for (const architecture of architectures) {
    const name = `StudyHub-Setup-${version}-${architecture}.exe`;
    const installerPath = join(directory, name);
    const { size } = await stat(installerPath);
    if (!size) throw new Error(`Installer is empty: ${name}`);
    const hash = createHash('sha512');
    for await (const chunk of createReadStream(installerPath)) hash.update(chunk);
    const manifest = Buffer.from(
      JSON.stringify({
        format: 'studyhub-update-v1',
        repository,
        channel,
        architecture,
        version,
        installer: { name, size, sha512: hash.digest('base64') },
      }) + '\n',
    );
    const base = channel === 'stable' ? 'latest' : channel;
    const manifestPath = join(
      directory,
      `${base}${architecture === 'arm64' ? '-arm64' : ''}.manifest.json`,
    );
    await writeFile(manifestPath + '.sig', sign(null, manifest, key));
    await writeFile(manifestPath, manifest);
    console.log(`Signed update metadata for ${name}`);
  }
} else {
  throw new Error(
    'Usage: node scripts/sign-update-manifests.mjs keygen <new-private-directory> | sign <artifact-directory> <stable|beta|dev> <owner/repo> <version> <public-key.der> <arm64|x64> [...]',
  );
}

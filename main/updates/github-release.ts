import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// Use the same YAML and SemVer implementations as electron-updater.
const requireUpdaterDependency = createRequire(require.resolve('electron-updater'));
const { load } = requireUpdaterDependency('js-yaml') as { load(source: string): unknown };
const { valid, compare } = requireUpdaterDependency('semver') as {
  valid(version: string): string | null;
  compare(left: string, right: string): number;
};

type RepositoryFeed = { owner: string; repo: string; downloadBase: string };
type ReleaseTarget = { version: string; url: string };

export function readGitHubReleaseFeed(configPath: string, signedManifest = false): RepositoryFeed | null {
  const config = load(readFileSync(configPath, 'utf8')) as {
    provider?: unknown;
    url?: unknown;
    publisherName?: unknown;
    verifyUpdateCodeSignature?: unknown;
  } | null;
  if (config?.provider !== 'generic' || typeof config.url !== 'string') return null;
  const url = URL.parse(config.url);
  if (url?.hostname !== 'github.com') return null;

  const match = /^\/([\w.-]+)\/([\w.-]+)\/releases\/download\/$/.exec(url.pathname);
  const publishers = Array.isArray(config.publisherName) ? config.publisherName : [config.publisherName];
  if (!match || url.origin !== 'https://github.com' || url.username || url.password || url.search || url.hash ||
    (!signedManifest && (config.verifyUpdateCodeSignature === false || !publishers.length ||
    !publishers.every((publisher) => typeof publisher === 'string' && publisher.trim().length > 0)))) {
    throw new Error('GitHub Releases 업데이트 피드나 서명 게시자가 올바르지 않습니다.');
  }
  return { owner: match[1], repo: match[2], downloadBase: url.href };
}

const releasePatterns: Record<string, RegExp> = {
  stable: /^\d+\.\d+\.\d+$/,
  beta: /^\d+\.\d+\.\d+-(?:rc|beta)\.\d+$/,
  dev: /^\d+\.\d+\.\d+-dev\.\d+$/,
};

export async function findGitHubRelease(
  feed: RepositoryFeed,
  channel: string,
  manifest: string,
  architecture: string,
  requiredAssets: string[] = [],
): Promise<ReleaseTarget | null> {
  const pattern = Object.hasOwn(releasePatterns, channel) ? releasePatterns[channel] : undefined;
  if (!pattern) return null;

  const endpoint = `https://api.github.com/repos/${feed.owner}/${feed.repo}/releases`;
  const signal = AbortSignal.timeout(12_000);
  let newest: ReleaseTarget | null = null;
  // Published versions are retained as separate tags. Bound API use for repos with long release histories.
  for (let page = 1; page <= 3; page++) {
    const response = await fetch(`${endpoint}?per_page=100&page=${page}`, {
      headers: { accept: 'application/vnd.github+json' },
      redirect: 'error',
      signal,
    });
    if (!response.ok) throw new Error(`GitHub Releases 응답 오류 (HTTP ${response.status}).`);
    const releases: unknown = await response.json();
    if (!Array.isArray(releases)) throw new Error('GitHub Releases 응답 형식이 올바르지 않습니다.');

    for (const release of releases) {
      if (release?.draft !== false || release.prerelease !== (channel !== 'stable') ||
        typeof release.tag_name !== 'string' || !release.tag_name.startsWith('v') || !Array.isArray(release.assets)) continue;
      const version = release.tag_name.slice(1);
      if (!pattern.test(version) || valid(version) !== version || (newest && compare(version, newest.version) <= 0)) continue;
      const names = new Set(release.assets.filter((asset: { state?: unknown } | null) =>
        asset?.state === 'uploaded').map((asset: { name?: unknown }) => asset.name));
      if (!names.has(manifest) || !requiredAssets.every((name) => names.has(name)) || !names.has(`StudyHub-Setup-${version}-${architecture}.exe`)) continue;
      newest = { version, url: new URL(`v${version}/`, feed.downloadBase).href };
    }

    if (releases.length !== 100) break;
  }
  return newest;
}

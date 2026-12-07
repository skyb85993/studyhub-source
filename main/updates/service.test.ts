import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUpdateService, type UpdatePrefs } from './service';

const mock = vi.hoisted(() => ({
  updater: null as MockUpdater | null,
}));

type MockUpdater = {
  channel: string | null;
  allowDowngrade: boolean;
  checkForUpdates: ReturnType<typeof vi.fn>;
  downloadUpdate: ReturnType<typeof vi.fn>;
  setFeedURL: ReturnType<typeof vi.fn>;
  quitAndInstall: ReturnType<typeof vi.fn>;
  emit: (event: string, payload: unknown) => boolean;
};

vi.mock('electron-updater', async () => {
  const { EventEmitter } = await import('node:events');
  class NsisUpdater extends EventEmitter implements MockUpdater {
    allowDowngrade = false;
    set channel(_value: string | null) {
      this.allowDowngrade = true;
      this.feedChannel = _value;
    }
    get channel() { return this.feedChannel; }
    private feedChannel: string | null = null;
    checkForUpdates = vi.fn().mockResolvedValue({});
    downloadUpdate = vi.fn().mockResolvedValue([]);
    setFeedURL = vi.fn();
    quitAndInstall = vi.fn();
    constructor() {
      super();
      mock.updater = this;
    }
  }
  return { NsisUpdater };
});

const tempDirs: string[] = [];
const services: ReturnType<typeof createUpdateService>[] = [];

function createService(withFeed = true, isolated = false, config = 'provider: generic\n') {
  const resourcesPath = mkdtempSync(join(tmpdir(), 'studyhub-updates-'));
  tempDirs.push(resourcesPath);
  if (withFeed) writeFileSync(join(resourcesPath, 'app-update.yml'), config);
  const prefs: UpdatePrefs = { autoUpdateEnabled: true, updateChannel: 'stable', updateCheckOnStartup: true };
  const service = createUpdateService({
    isPackaged: withFeed,
    resourcesPath,
    isolated,
    getPrefs: () => prefs,
    logger: { info: vi.fn(), warn: vi.fn() },
    onEvent: vi.fn(),
  });
  services.push(service);
  return { prefs, service };
}

function availableInstaller(arch: string) {
  return { version: '99.0.0', files: [{ url: `StudyHub-Setup-99.0.0-${arch}.exe` }] };
}

afterEach(() => {
  for (const service of services.splice(0)) service.dispose();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  mock.updater = null;
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('update service', () => {
  it('re-reads the selected channel before a check and keeps downgrades disabled', async () => {
    const { prefs, service } = createService();
    prefs.updateChannel = 'beta';
    await service.check();
    expect(mock.updater?.channel).toBe(process.arch === 'arm64' ? 'beta-arm64' : 'beta');
    expect(mock.updater?.allowDowngrade).toBe(false);
  });

  it('uses the newest eligible published GitHub tag as the base for the architecture manifest', async () => {
    const data = (version: string, draft = false, arch = process.arch) => ({
      tag_name: `v${version}`, draft, prerelease: version.includes('-'),
      assets: [
        { name: arch === 'arm64' ? 'beta-arm64.yml' : 'beta.yml', state: 'uploaded' },
        { name: `StudyHub-Setup-${version}-${arch}.exe`, state: 'uploaded' },
      ],
    });
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify([
      data('1.0.0-rc.12', true), data('1.0.0-rc.11', false, process.arch === 'arm64' ? 'x64' : 'arm64'),
      data('1.0.0-dev.4'), data('1.0.0-rc.9'), data('1.0.0-rc.10'),
    ])));
    vi.stubGlobal('fetch', fetch);
    const { prefs, service } = createService(true, false, [
      'provider: generic', 'url: https://github.com/example/studyhub-releases/releases/download/',
      'publisherName:', '  - StudyHub Publisher', '',
    ].join('\n'));
    prefs.updateChannel = 'beta';
    await service.check();
    expect(fetch).toHaveBeenCalledWith('https://api.github.com/repos/example/studyhub-releases/releases?per_page=100&page=1', expect.anything());
    expect(mock.updater?.setFeedURL).toHaveBeenCalledWith({
      provider: 'generic', url: 'https://github.com/example/studyhub-releases/releases/download/v1.0.0-rc.10/',
      useMultipleRangeRequest: false,
    });
  });

  it('rejects a packaged GitHub feed without a signing publisher', () => {
    const { service } = createService(true, false, [
      'provider: generic', 'url: https://github.com/example/studyhub-releases/releases/download/', '',
    ].join('\n'));
    expect(service.getStatus().state).toBe('disabled');
    expect(mock.updater).toBeNull();
  });

  it('rejects a manifest whose version differs from its published GitHub tag', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify([{
      tag_name: 'v98.0.0', draft: false, prerelease: false, assets: [
        { name: process.arch === 'arm64' ? 'latest-arm64.yml' : 'latest.yml', state: 'uploaded' },
        { name: `StudyHub-Setup-98.0.0-${process.arch}.exe`, state: 'uploaded' },
      ],
    }])));
    vi.stubGlobal('fetch', fetch);
    const { service } = createService(true, false, [
      'provider: generic', 'url: https://github.com/example/studyhub-releases/releases/download/',
      'publisherName: [StudyHub Publisher]', '',
    ].join('\n'));
    const updater = mock.updater!;
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('update-available', availableInstaller(process.arch));
      return {};
    });
    expect((await service.check()).state).toBe('error');
    await service.download();
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('refuses to download a manifest targeting another architecture', async () => {
    const { service } = createService();
    const updater = mock.updater!;
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('update-available', availableInstaller(process.arch === 'arm64' ? 'x64' : 'arm64'));
      return {};
    });
    expect((await service.check()).state).toBe('error');
    await service.download();
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('keeps prereleases out of the stable channel', async () => {
    const { service } = createService();
    const updater = mock.updater!;
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('update-available', {
        version: '99.0.0-beta.1',
        files: [{ url: `StudyHub-Setup-99.0.0-beta.1-${process.arch}.exe` }],
      });
      return {};
    });
    expect((await service.check()).state).toBe('error');
    await service.download();
    expect(updater.downloadUpdate).not.toHaveBeenCalled();
  });

  it('keeps a downloaded update available after later automatic checks', async () => {
    const { service } = createService();
    const updater = mock.updater!;
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('update-available', availableInstaller(process.arch));
      return {};
    });
    await service.check();
    expect((await service.download()).state).toBe('downloaded');
    expect((await service.check()).state).toBe('downloaded');
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1);
  });

  it('installs silently and restarts only after the user requests installation of a downloaded update', async () => {
    const { service } = createService();
    const updater = mock.updater!;
    await service.install();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('update-available', availableInstaller(process.arch));
      return {};
    });
    await service.check();
    await service.download();
    expect(updater.quitAndInstall).not.toHaveBeenCalled();
    await service.install();
    expect(updater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true);
  });

  it('does not accept a remote URL from the isolated loopback test override', async () => {
    vi.stubEnv('STUDYHUB_TEST_UPDATE_FEED', 'https://example.invalid');
    const { service } = createService(false, true);
    expect(service.getStatus().state).toBe('disabled');
    expect(mock.updater).toBeNull();
  });

  it('cancels startup checks on disposal', async () => {
    vi.useFakeTimers();
    const { service } = createService();
    const updater = mock.updater!;
    service.start();
    service.dispose();
    await vi.advanceTimersByTimeAsync(3500);
    expect(updater.checkForUpdates).not.toHaveBeenCalled();
  });
});

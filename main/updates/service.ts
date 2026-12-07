/**
 * 업데이트 파이프라인.
 * Renderer는 상태/동작만 요청하고 피드 URL을 지정할 수 없다.
 * 신뢰 피드 = 패키징된 app-update.yml 또는 격리 E2E 전용 env (STUDYHUB_TEST_UPDATE_FEED).
 * 배포 피드는 Windows 게시자 또는 내장 키로 서명된 업데이트 메타데이터를 검증한다.
 */
import { createPublicKey, type KeyObject } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NsisUpdater, type UpdateInfo } from 'electron-updater';
import type { UpdateStatus } from '../../shared/ipc';
import { findGitHubRelease, readGitHubReleaseFeed } from './github-release';
import { matchesSignedInstaller, signedManifestProvider } from './signed-manifest';
import { verifyWindowsInstaller } from './windows-signature';

export type UpdatePrefs = { autoUpdateEnabled: boolean; updateChannel: string; updateCheckOnStartup: boolean };
export type UpdateServiceDeps = {
  isPackaged: boolean;
  resourcesPath: string;
  isolated: boolean;
  getPrefs: () => UpdatePrefs;
  logger: { info: (code: string, message: string) => void; warn: (code: string, message: string) => void };
  onEvent: (status: UpdateStatus) => void;
};

export type UpdateService = {
  getStatus: () => UpdateStatus;
  start: () => void;
  check: () => Promise<UpdateStatus>;
  download: () => Promise<UpdateStatus>;
  install: () => Promise<UpdateStatus>;
  restart: () => Promise<void>;
  dispose: () => void;
};

function getLoopbackTestFeed(isolated: boolean): string | null {
  const value = isolated ? process.env.STUDYHUB_TEST_UPDATE_FEED : undefined;
  if (!value) return null;
  const url = URL.parse(value);
  return url?.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname) &&
    !url.username && !url.password ? url.href : null;
}

function matchesInstaller(info: UpdateInfo): boolean {
  const expected = `StudyHub-Setup-${info.version}-${process.arch}.exe`;
  return info.files?.length === 1 && info.files[0]?.url === expected;
}

class StudyHubUpdater extends NsisUpdater {
  get downloadedInstallerPath() { return this.installerPath; }
}

export function createUpdateService(deps: UpdateServiceDeps): UpdateService {
  const { logger, onEvent } = deps;
  const configPath = join(deps.resourcesPath, 'app-update.yml');
  const packagedFeed = deps.isPackaged && existsSync(configPath);
  const testFeed = getLoopbackTestFeed(deps.isolated);
  const enabled = packagedFeed || Boolean(testFeed);

  let status: UpdateStatus = enabled
    ? { state: 'idle', version: null, percent: null, notes: null, message: '업데이트 확인 준비가 되었습니다.' }
    : { state: 'disabled', version: null, percent: null, notes: null, message: '이 설치본에는 배포용 업데이트 피드가 없습니다.' };
  let updater: StudyHubUpdater | null = null;
  let startupTimer: NodeJS.Timeout | null = null;
  let periodicTimer: NodeJS.Timeout | null = null;
  let checkedChannel: string | null = null;
  let githubFeed: ReturnType<typeof readGitHubReleaseFeed> = null;
  let checkedReleaseVersion: string | null = null;
  let manifestKey: KeyObject | null = null;
  let checkedManifest: UpdateInfo | null = null;

  const publish = (next: UpdateStatus) => {
    status = next;
    onEvent(next);
  };
  const currentState = () => status.state;
  const publishError = (message: string) => publish({
    state: 'error', version: null, percent: null, notes: null, message,
  });

  if (enabled) {
    try {
      const keyPath = join(deps.resourcesPath, 'app.asar', 'out', 'main', 'studyhub-update-key.der');
      if (packagedFeed && existsSync(keyPath)) {
        manifestKey = createPublicKey({ key: readFileSync(keyPath), format: 'der', type: 'spki' });
        if (manifestKey.asymmetricKeyType !== 'ed25519') throw new Error('Invalid update verification key.');
      }
      githubFeed = packagedFeed && (!testFeed || manifestKey) ? readGitHubReleaseFeed(configPath, Boolean(manifestKey)) : null;
      if (manifestKey && !githubFeed) throw new Error('Signed updates require a valid GitHub Releases configuration.');
      updater = new StudyHubUpdater();
      if (packagedFeed) updater.verifyUpdateCodeSignature = verifyWindowsInstaller;
      if (manifestKey) updater.disableDifferentialDownload = true;
      updater.disableWebInstaller = true;
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      if (testFeed) {
        // A packaged rehearsal still verifies the publisher from resources/app-update.yml.
        updater.forceDevUpdateConfig = !packagedFeed;
        updater.setFeedURL({ provider: 'generic', url: testFeed, useMultipleRangeRequest: false });
      }
      updater.on('update-available', (info) => {
        if (checkedChannel === 'stable' && !/^\d+\.\d+\.\d+$/.test(info.version)) {
          publishError('안정 채널에 정식 버전 정보가 없습니다.');
          return;
        }
        if (checkedReleaseVersion && checkedReleaseVersion !== info.version) {
          publishError('릴리스 버전과 업데이트 메타데이터가 일치하지 않습니다.');
          return;
        }
        if (!matchesInstaller(info)) {
          publishError('이 PC에 맞는 업데이트 설치 파일을 찾을 수 없습니다.');
          return;
        }
        if (manifestKey) checkedManifest = info;
        publish({
          state: 'available', version: info.version, percent: null,
          notes: typeof info.releaseNotes === 'string' ? info.releaseNotes.slice(0, 2000) : null,
          message: `업데이트 ${info.version}을 다운로드할 수 있습니다.`,
        });
      });
      updater.on('update-not-available', () => publish({
        state: 'not-available', version: null, percent: null, notes: null, message: '현재 최신 버전입니다.',
      }));
      updater.on('download-progress', (progress) => publish({
        state: 'downloading', version: status.version, percent: Math.round(progress.percent),
        notes: status.notes, message: '업데이트를 다운로드하고 있습니다.',
      }));
      updater.on('update-downloaded', (info) => publish({
        state: 'downloaded', version: info.version, percent: 100,
        notes: status.notes, message: '다운로드가 완료되었습니다. 앱을 재시작하여 설치할 수 있습니다.',
      }));
      updater.on('error', (error) => {
        logger.warn('UPDATE_ERROR', error instanceof Error ? error.message : String(error));
        publishError(status.state === 'downloading'
          ? '업데이트 다운로드에 실패했습니다. 다시 확인해 주세요.'
          : '업데이트를 처리하지 못했습니다. 배포 피드와 연결 상태를 확인해 주세요.');
      });
    } catch (error) {
      logger.warn('UPDATE_INIT_FAILED', error instanceof Error ? error.message : String(error));
      updater = null;
      publish({ state: 'disabled', version: null, percent: null, notes: null, message: '업데이트 서비스를 초기화할 수 없습니다.' });
    }
  }

  const installDownloaded = async (current: StudyHubUpdater) => {
    if (manifestKey) {
      const path = current.downloadedInstallerPath;
      try {
        if (!checkedManifest || !path || !await matchesSignedInstaller(path, checkedManifest)) {
          throw new Error('Installer no longer matches signed metadata.');
        }
      } catch {
        publishError('설치 파일 검증에 실패했습니다. 업데이트를 다시 다운로드해 주세요.');
        return;
      }
    }
    current.quitAndInstall(true, true);
  };

  const scheduleCheck = () => {
    if (deps.getPrefs().autoUpdateEnabled) void service.check();
  };

  const service: UpdateService = {
    getStatus: () => status,
    start() {
      const prefs = deps.getPrefs();
      if (!updater || periodicTimer) return;
      if (prefs.autoUpdateEnabled && prefs.updateCheckOnStartup) {
        startupTimer = setTimeout(scheduleCheck, 3000);
        startupTimer.unref();
      }
      periodicTimer = setInterval(scheduleCheck, 6 * 60 * 60 * 1000);
      periodicTimer.unref();
      logger.info('UPDATE_SCHEDULE', `channel=${prefs.updateChannel} autoDownload=false`);
    },
    async check() {
      const u = updater;
      if (!u || status.state === 'checking' || status.state === 'downloading' || status.state === 'downloaded') return status;
      const channel = deps.getPrefs().updateChannel;
      const base = channel === 'stable' ? 'latest' : channel;
      u.channel = process.arch === 'arm64' ? `${base}-arm64` : base;
      u.allowPrerelease = channel !== 'stable';
      // electron-updater resets allowDowngrade when its channel changes.
      u.allowDowngrade = false;
      checkedChannel = channel;
      checkedReleaseVersion = null;
      checkedManifest = null;
      try {
        publish({ state: 'checking', version: null, percent: null, notes: null, message: '업데이트를 확인하고 있습니다.' });
        if (githubFeed && !testFeed) {
          const manifest = manifestKey ? `${u.channel}.manifest.json` : `${u.channel}.yml`;
          const release = await findGitHubRelease(
            githubFeed, channel, manifest, process.arch, manifestKey ? [manifest + '.sig'] : [],
          );
          if (!release) {
            publish({ state: 'not-available', version: null, percent: null, notes: null, message: '선택한 채널에 공개된 업데이트가 없습니다.' });
            return status;
          }
          if (channel !== deps.getPrefs().updateChannel) {
            publish({ state: 'idle', version: null, percent: null, notes: null, message: '채널이 변경되었습니다. 업데이트를 다시 확인해 주세요.' });
            return status;
          }
          checkedReleaseVersion = release.version;
          if (manifestKey) {
            u.setFeedURL(signedManifestProvider(new URL(release.url), u.channel, manifestKey, {
              repository: `${githubFeed.owner}/${githubFeed.repo}`, channel, architecture: process.arch, version: release.version,
            }));
          } else {
            u.setFeedURL({ provider: 'generic', url: release.url, useMultipleRangeRequest: false });
          }
        } else if (manifestKey && githubFeed && testFeed) {
          u.setFeedURL(signedManifestProvider(new URL(testFeed), u.channel, manifestKey, {
            repository: `${githubFeed.owner}/${githubFeed.repo}`, channel, architecture: process.arch,
          }));
        }
        const result = await u.checkForUpdates();
        logger.info('UPDATE_CHECK_RESULT', `channel=${channel} available=${Boolean(result?.isUpdateAvailable)}`);
        if (currentState() === 'checking') {
          publish({ state: 'not-available', version: null, percent: null, notes: null, message: '현재 최신 버전입니다.' });
        }
      } catch {
        if (currentState() === 'checking') publishError('업데이트 확인에 실패했습니다. 다시 시도해 주세요.');
      }
      return status;
    },
    async download() {
      const u = updater;
      if (!u || status.state !== 'available') return status;
      if (checkedChannel !== deps.getPrefs().updateChannel) {
        publish({ state: 'idle', version: null, percent: null, notes: null, message: '채널이 변경되었습니다. 업데이트를 다시 확인해 주세요.' });
        return status;
      }
      try {
        publish({ state: 'downloading', version: status.version, percent: 0, notes: status.notes, message: '업데이트를 다운로드하고 있습니다.' });
        await u.downloadUpdate();
        if (currentState() === 'downloading') {
          publish({ state: 'downloaded', version: status.version, percent: 100, notes: status.notes, message: '다운로드가 완료되었습니다.' });
        }
      } catch {
        if (currentState() === 'downloading') publishError('업데이트 다운로드에 실패했습니다. 다시 시도해 주세요.');
      }
      return status;
    },
    async install() {
      const u = updater;
      if (!u) return status;
      if (status.state !== 'downloaded') {
        publish({ state: status.state, version: status.version, percent: status.percent, notes: null, message: '다운로드가 완료된 후 설치할 수 있습니다.' });
        return status;
      }
      logger.info('UPDATE_INSTALL_REQUESTED', status.version ?? '');
      await installDownloaded(u);
      return status;
    },
    async restart() {
      if (!updater || status.state !== 'downloaded') throw new Error('설치할 업데이트가 없습니다.');
      await installDownloaded(updater);
    },
    dispose() {
      if (startupTimer) clearTimeout(startupTimer);
      if (periodicTimer) clearInterval(periodicTimer);
      startupTimer = null;
      periodicTimer = null;
      if (updater) updater.removeAllListeners();
      updater = null;
    },
  };
  return service;
}

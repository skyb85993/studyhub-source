import { useEffect, useRef, useState } from 'react';
import { Moon, Sun, Monitor, Keyboard, PlayCircle, Info, ScanText, Cloud, Bell, CloudCog, AppWindow, Bot, RefreshCw, FolderSearch } from 'lucide-react';
import { AISettingsPanel } from '@/components/ai/AISettingsPanel';
import { toast } from 'sonner';
import { Strings } from '@/lib/strings';
import { useTheme, type ThemePreference } from '@/lib/theme';
import { useWorkspace } from '@/lib/workspace';
import { IndexSection } from '@/components/IndexSection';
import { WindowsIntegrationSection } from '@/components/WindowsIntegrationSection';
import { ProvidersPanel } from '@/components/sync/ProvidersPanel';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Separator } from '@/components/ui/separator';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import type { AppInfo, UpdateStatus } from '../../shared/ipc';
import { OPEN_SOURCE_LICENSES } from '../../shared/licenses';
import { setAppMotionReduced } from '@/lib/motion';

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string; icon: typeof Moon }> = [
  { value: 'dark', label: Strings.theme.dark, icon: Moon },
  { value: 'light', label: Strings.theme.light, icon: Sun },
  { value: 'system', label: Strings.theme.system, icon: Monitor },
];

export function SettingsScreen({
  onShowShortcuts,
}: {
  onShowShortcuts: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { preference, setPreference } = useTheme();
  const { replayOnboarding } = useWorkspace();
  const [info, setInfo] = useState<AppInfo | null>(null);
  const bridgeAvailable = Boolean(window.studyhub?.settings);
  const [ocrAuto, setOcrAuto] = useState(false);
  const [onedriveHydration, setOnedriveHydration] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [motionReduced, setMotionReduced] = useState(false);
  const [updateChannel, setUpdateChannel] = useState<'stable' | 'beta' | 'dev'>('stable');
  const [autoUpdateEnabled, setAutoUpdateEnabled] = useState(false);
  const [updateCheckOnStartup, setUpdateCheckOnStartup] = useState(false);
  const [restartOpen, setRestartOpen] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({
    state: 'disabled', version: null, percent: null, notes: null, message: '업데이트 정보를 불러오는 중…',
  });
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(false);
  const [quietHoursStart, setQuietHoursStart] = useState('22:00');
  const [quietHoursEnd, setQuietHoursEnd] = useState('07:00');
  const [hydrationRetryBusy, setHydrationRetryBusy] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  useEffect(() => {
    window.studyhub
      ?.appGetInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);

  useEffect(() => {
    const settingsApi = window.studyhub?.settings;
    if (!settingsApi) return;
    let alive = true;
    settingsApi
      .getAll()
      .then((settings) => {
        if (alive) {
          setOcrAuto(settings.ocrAutoEnabled);
          setOnedriveHydration(settings.onedriveHydrationEnabled ?? false);
          setNotificationsEnabled(settings.notificationsEnabled ?? true);
          setMotionReduced(settings.motionReducedEnabled ?? false);
          setAppMotionReduced(settings.motionReducedEnabled ?? false);
          setUpdateChannel(settings.updateChannel ?? 'stable');
          setAutoUpdateEnabled(settings.autoUpdateEnabled ?? false);
          setUpdateCheckOnStartup(settings.updateCheckOnStartup ?? false);
          setQuietHoursEnabled(settings.notificationQuietHoursEnabled ?? false);
          setQuietHoursStart(settings.notificationQuietHoursStart ?? '22:00');
          setQuietHoursEnd(settings.notificationQuietHoursEnd ?? '07:00');
        }
      })
      .catch(() => {
        // 기본값 유지
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const api = window.studyhub?.updates;
    if (!api) return;
    const off = api.onStatus(setUpdateStatus);
    void api.getStatus().then(setUpdateStatus).catch(() => undefined);
    return off;
  }, []);

  const installUpdate = async () => {
    if (installing || updateStatus.state !== 'downloaded') return;
    const updater = window.studyhub?.updates;
    if (!updater) return;
    setInstalling(true);
    try {
      const saves: Promise<boolean>[] = [];
      window.dispatchEvent(new CustomEvent('studyhub:flush-saves', { detail: saves }));
      if ((await Promise.all(saves)).includes(false)) {
        toast.error('노트를 저장하지 못했습니다. 저장한 뒤 다시 시도하세요.');
        return;
      }
      setUpdateStatus(await updater.install());
      setRestartOpen(false);
    } catch {
      toast.error('업데이트를 설치하지 못했습니다. 다시 시도하세요.');
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div ref={scrollRef} className="workspace-scroll workspace-page-scroller settings-page h-full overflow-y-auto">
      <header>
        <h1 className="workspace-heading">{Strings.settings.title}</h1>
      </header>

      {/* 빠른 섹션 이동 */}
      <nav aria-label="설정 섹션" className="settings-jump-list my-5 gap-1 rounded-lg bg-[var(--sh-chrome)] p-2">
        {[
          { id: 'theme-title', label: Strings.settings.sectionTheme, icon: Moon },
          { id: 'general-title', label: Strings.settings.sectionGeneral, icon: Keyboard },
          { id: 'index-title', label: Strings.index.title, icon: FolderSearch },
          { id: 'local-ocr-title', label: Strings.settings.sectionOcr, icon: ScanText },
          { id: 'notifications-title', label: '알림', icon: Bell },
          { id: 'windows-title', label: 'Windows 통합', icon: AppWindow },
          { id: 'onedrive-title', label: 'OneDrive', icon: Cloud },
          { id: 'sync-title', label: '서비스 연동', icon: CloudCog },
          { id: 'updates-title', label: '업데이트', icon: RefreshCw },
          { id: 'ai-settings-title', label: 'AI', icon: Bot },
          { id: 'about-title', label: Strings.settings.about, icon: Info },
        ].map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
            const container = scrollRef.current;
            const target = container?.querySelector(`#${id}`);
            if (!container || !target) return;
            const containerRect = container.getBoundingClientRect();
            const targetRect = target.getBoundingClientRect();
            const offset = targetRect.top - containerRect.top + container.scrollTop - 16;
            container.scrollTo({ top: Math.max(0, offset), behavior: 'smooth' });
          }}
            className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-[var(--sh-text-muted)] hover:bg-[var(--sh-surface-2)] hover:text-[var(--sh-text)] focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)] transition-colors"
          >
            <Icon className="size-3.5" aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>

      <section aria-labelledby="theme-title" className="settings-section">
        <h2 id="theme-title" className="flex items-center gap-2 text-base font-semibold text-[var(--sh-text)]">
          <Moon className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
          {Strings.settings.sectionTheme}
        </h2>
        <div className="mt-3">
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={1}
            value={preference}
            onValueChange={(value) => {
              if (value === 'dark' || value === 'light' || value === 'system') setPreference(value);
            }}
            aria-label={Strings.theme.label}
            className="gap-2"
          >
            {THEME_OPTIONS.map(({ value, label, icon: Icon }) => (
              <ToggleGroupItem key={value} value={value} aria-label={`${Strings.theme.label}: ${label}`} className="gap-2 px-4 data-[state=on]:bg-[var(--sh-accent-solid)] data-[state=on]:text-[var(--sh-on-accent)]">
                <Icon className="size-4" aria-hidden="true" />
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <label className="mt-4 flex items-center gap-2 text-sm text-[var(--sh-text)]">
          <input
            type="checkbox"
            checked={motionReduced}
            onChange={(e) => {
              const next = e.target.checked;
              setMotionReduced(next);
              setAppMotionReduced(next);
              void window.studyhub?.settings.set('motionReducedEnabled', next).catch(() => {
                setMotionReduced(!next);
                setAppMotionReduced(!next);
              });
            }}
          />
          모션 줄이기 (시스템 설정과 함께 적용)
        </label>
      </section>

      <section aria-labelledby="general-title" className="settings-section">
        <h2 id="general-title" className="flex items-center gap-2 text-base font-semibold text-[var(--sh-text)]">
          <Keyboard className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
          {Strings.settings.sectionGeneral}
        </h2>
        <dl className="mt-3 flex items-center justify-between gap-4 text-sm">
          <div>
            <dt className="text-[var(--sh-text-muted)]">{Strings.settings.language}</dt>
            <dd className="mt-0.5 text-[var(--sh-text)]">{Strings.settings.languageValue}</dd>
          </div>
        </dl>
        <Separator className="my-4" />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={onShowShortcuts}>
            <Keyboard className="size-4" aria-hidden="true" />
            {Strings.settings.openShortcuts}
          </Button>
          <Button variant="outline" size="sm" onClick={replayOnboarding}>
            <PlayCircle className="size-4" aria-hidden="true" />
            {Strings.settings.replayOnboarding}
          </Button>
        </div>
      </section>

      <IndexSection />

      {bridgeAvailable && (
      <section aria-labelledby="local-ocr-title" className="settings-section">
        <h2 id="local-ocr-title" className="flex items-center gap-2 text-base font-semibold text-[var(--sh-text)]">
          <ScanText className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
          {Strings.settings.sectionOcr}
        </h2>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <span className="text-sm text-[var(--sh-text)]">{Strings.settings.ocrAuto}</span>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--sh-text-faint)]">{Strings.settings.ocrAutoNote}</p>
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={1}
            value={ocrAuto ? 'on' : 'off'}
            onValueChange={(value) => {
              if (value !== 'on' && value !== 'off') return;
              const next = value === 'on';
              setOcrAuto(next);
              void window.studyhub?.settings.set('ocrAutoEnabled', next).catch(() => {
                setOcrAuto(!next);
                toast.error('설정을 저장하지 못했습니다.');
              });
            }}
            aria-label={Strings.settings.ocrAuto}
            className="gap-2"
          >
            <ToggleGroupItem value="on" className="px-4 data-[state=on]:bg-[var(--sh-accent-solid)] data-[state=on]:text-[var(--sh-on-accent)]">
              켜기
            </ToggleGroupItem>
            <ToggleGroupItem value="off" className="px-4">
              끄기
            </ToggleGroupItem>
          </ToggleGroup>
        </div>
      </section>
      )}

      {typeof window !== 'undefined' && Boolean(window.studyhub?.settings) && (
      <section aria-labelledby="notifications-title" className="settings-section">
        <h2 id="notifications-title" className="flex items-center gap-2 text-base font-semibold text-[var(--sh-text)]">
          <Bell className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
          알림
        </h2>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <span className="text-sm text-[var(--sh-text)]">데스크톱 알림</span>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--sh-text-faint)]">일정, 과제, 시험 리마인더를 Windows 알림으로 표시합니다. 앱이 종료된 동안의 알림은 보장되지 않습니다.</p>
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={1}
            value={notificationsEnabled ? 'on' : 'off'}
            onValueChange={(value) => {
              if (value !== 'on' && value !== 'off') return;
              const next = value === 'on';
              setNotificationsEnabled(next);
              void window.studyhub?.settings.set('notificationsEnabled', next).catch(() => {
                setNotificationsEnabled(!next);
                toast.error('설정을 저장하지 못했습니다.');
              });
            }}
            aria-label="데스크톱 알림"
            className="gap-2"
          >
            <ToggleGroupItem value="on" className="px-4 data-[state=on]:bg-[var(--sh-accent-solid)] data-[state=on]:text-[var(--sh-on-accent)]">켜기</ToggleGroupItem>
            <ToggleGroupItem value="off" className="px-4">끄기</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <label className="flex items-center gap-2 text-sm text-[var(--sh-text)]">
            <input type="checkbox" checked={quietHoursEnabled} onChange={(e) => {
              const next = e.target.checked;
              setQuietHoursEnabled(next);
              void window.studyhub?.settings.set('notificationQuietHoursEnabled', next).catch(() => setQuietHoursEnabled(!next));
            }} />
            방해 금지 시간
          </label>
          <label className="text-sm text-[var(--sh-text)]">
            시작
            <input type="time" value={quietHoursStart} disabled={!quietHoursEnabled}
              onChange={(e) => {
                const next = e.target.value;
                setQuietHoursStart(next);
                void window.studyhub?.settings.set('notificationQuietHoursStart', next).catch(() => undefined);
              }}
              className="ml-2 rounded border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 py-1" />
          </label>
          <label className="text-sm text-[var(--sh-text)]">
            종료
            <input type="time" value={quietHoursEnd} disabled={!quietHoursEnabled}
              onChange={(e) => {
                const next = e.target.value;
                setQuietHoursEnd(next);
                void window.studyhub?.settings.set('notificationQuietHoursEnd', next).catch(() => undefined);
              }}
              className="ml-2 rounded border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 py-1" />
          </label>
        </div>
      </section>
      )}

      {bridgeAvailable && <WindowsIntegrationSection />}

      {bridgeAvailable && (
      <section aria-labelledby="onedrive-title" className="settings-section">
        <h2 id="onedrive-title" className="flex items-center gap-2 text-base font-semibold text-[var(--sh-text)]">
          <Cloud className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
          OneDrive 온라인 전용 파일
        </h2>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <span className="text-sm text-[var(--sh-text)]">온라인 전용 파일 자동 다운로드</span>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--sh-text-faint)]">
              승인한 폴더의 온라인 전용 파일을 내려받아 색인합니다. 파일당 최대 50MB입니다.
            </p>
          </div>
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={1}
            value={onedriveHydration ? 'on' : 'off'}
            onValueChange={(value) => {
              if (value !== 'on' && value !== 'off') return;
              if (value === 'on' && !onedriveHydration) {
                setConsentOpen(true);
                return;
              }
              const next = value === 'on';
              setOnedriveHydration(next);
              void window.studyhub?.settings.set('onedriveHydrationEnabled', next).catch(() => {
                setOnedriveHydration(!next);
                toast.error('설정을 저장하지 못했습니다.');
              });
            }}
            aria-label="OneDrive 자동 하이드레이션"
            className="gap-2"
          >
            <ToggleGroupItem value="on" className="px-4 data-[state=on]:bg-[var(--sh-accent-solid)] data-[state=on]:text-[var(--sh-on-accent)]">
              켜기
            </ToggleGroupItem>
            <ToggleGroupItem value="off" className="px-4">
              끄기
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        {onedriveHydration && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={hydrationRetryBusy}
              onClick={() => {
                setHydrationRetryBusy(true);
                void window.studyhub?.document.retryHydration().then((count) => {
                  toast.success(count > 0 ? `온라인 전용 파일 ${count}건을 다시 시도합니다.` : '다시 시도할 파일이 없습니다.');
                }).catch(() => toast.error('다시 시도하지 못했습니다. 잠시 후 다시 시도해 주세요.')).finally(() => setHydrationRetryBusy(false));
              }}
            >
              다운로드 실패 건 다시 시도
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void window.studyhub?.document.cancel().then(() => toast.success('진행 중 다운로드를 취소했습니다.'));
              }}
            >
              진행 중 취소
            </Button>
          </div>
        )}

        <details className="mt-3 text-xs text-[var(--sh-text-muted)]">
          <summary className="cursor-pointer font-medium">다운로드 조건</summary>
          <ul className="mt-1 list-disc pl-4 space-y-0.5">
            <li>자동 하이드레이션은 Windows/OneDrive 환경에서만 동작합니다.</li>
            <li>승인된 인덱싱 루트 안의 파일만 다운로드합니다.</li>
            <li>하이드레이션 실패 시 원인(오프라인/로그아웃/일시정지/50MB 초과)이 한국어로 표시되고 최대 3회 재시도됩니다.</li>
            <li>다운로드 성공 후 본문 추출과 FTS 색인이 다시 시도됩니다(재시작 불필요).</li>
            <li>수동으로 "항상 이 장치에 유지"를 설정한 파일은 자동으로 인덱싱됩니다.</li>
          </ul>
        </details>
      </section>
      )}

      {window.studyhub?.sync && <ProvidersPanel />}

      <Dialog open={consentOpen} onOpenChange={setConsentOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>OneDrive 자동 하이드레이션 동의</DialogTitle>
            <DialogDescription>
              승인된 인덱싱 루트 안의 OneDrive 온라인 전용 파일을 자동으로 다운로드합니다.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-sm text-[var(--sh-text-muted)]">
            <p>이 기능을 켜면 다음이 수행됩니다:</p>
            <ul className="list-disc pl-4 space-y-1">
              <li>승인된 인덱싱 루트 안의 온라인 전용 파일만 다운로드합니다.</li>
              <li>계정 전체나 승인되지 않은 폴더는 다운로드하지 않습니다.</li>
              <li>파일당 최대 50MB, 동시 1개, 재시도 3회로 제한됩니다.</li>
              <li>원본 파일은 수정하지 않습니다.</li>
              <li>네트워크와 디스크 사용량이 증가할 수 있습니다.</li>
            </ul>
            <p className="font-semibold text-[var(--sh-text)]">
              동의하지 않으면 기존처럼 온라인 전용 파일은 건너뜁니다.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConsentOpen(false)}>
              {Strings.settings.cancel}
            </Button>
            <Button
              onClick={() => {
                setConsentOpen(false);
                setOnedriveHydration(true);
                void window.studyhub?.settings.set('onedriveHydrationEnabled', true).catch(() => {
                  setOnedriveHydration(false);
                  toast.error('설정을 저장하지 못했습니다.');
                });
              }}
            >
              동의하고 켜기
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <section aria-labelledby="ai-settings-title" className="settings-section">
        <h2 id="ai-settings-title" className="flex items-center gap-2 text-base font-semibold text-[var(--sh-text)]">
          <Bot className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
          AI 공급자 및 모델
        </h2>
        <div className="mt-3">
          {window.studyhub?.ai ? <AISettingsPanel /> : <p className="text-xs text-[var(--sh-text-muted)]">브리지가 없어 AI 설정을 사용할 수 없습니다.</p>}
        </div>
      </section>

      <section aria-labelledby="updates-title" className="settings-section">
        <h2 id="updates-title" className="flex items-center gap-2 text-base font-semibold text-[var(--sh-text)]">
          <RefreshCw className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
          업데이트
        </h2>
        {updateStatus.state !== 'disabled' && (
          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1">채널
              <select aria-label="업데이트 채널" value={updateChannel}
                onChange={(e) => {
                  const next = e.target.value as 'stable' | 'beta' | 'dev';
                  setUpdateChannel(next);
                  void window.studyhub?.settings.set('updateChannel', next).catch(() => undefined);
                }}
                className="ml-1 h-8 rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2">
                <option value="stable">안정(stable)</option>
                <option value="beta">베타(beta)</option>
                <option value="dev">개발(dev)</option>
              </select>
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" checked={autoUpdateEnabled} onChange={(e) => {
                const next = e.target.checked;
                setAutoUpdateEnabled(next);
                void window.studyhub?.settings.set('autoUpdateEnabled', next).catch(() => undefined);
              }} />주기적으로 확인
            </label>
            <label className="flex items-center gap-1">
              <input type="checkbox" disabled={!autoUpdateEnabled} checked={updateCheckOnStartup} onChange={(e) => {
                const next = e.target.checked;
                setUpdateCheckOnStartup(next);
                void window.studyhub?.settings.set('updateCheckOnStartup', next).catch(() => undefined);
              }} />시작 시 확인
            </label>
          </div>
        )}
        <p role="status" className="mt-2 text-sm text-[var(--sh-text-muted)]">
          {updateStatus.message}
          {updateStatus.percent !== null && updateStatus.state === 'downloading' ? ` (${updateStatus.percent}%)` : ''}
        </p>
        {updateStatus.notes && (
          <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap rounded-md bg-[var(--sh-surface-2)] p-2 text-[11px] text-[var(--sh-text-muted)]">
            {updateStatus.notes}
          </pre>
        )}
        {updateStatus.state !== 'disabled' && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={['checking', 'downloading', 'downloaded'].includes(updateStatus.state)}
              onClick={() => { void window.studyhub?.updates?.check().then(setUpdateStatus).catch(() => undefined); }}>
              업데이트 확인
            </Button>
            {updateStatus.state === 'available' && (
              <Button size="sm" onClick={() => { void window.studyhub?.updates?.download().then(setUpdateStatus).catch(() => undefined); }}>
                다운로드
              </Button>
            )}
            {updateStatus.state === 'downloaded' && (
              <Button size="sm" onClick={() => setRestartOpen(true)}>재시작하여 설치</Button>
            )}
          </div>
        )}
      </section>

      <Dialog open={restartOpen} onOpenChange={(open) => { if (!installing) setRestartOpen(open); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>업데이트 설치</DialogTitle>
            <DialogDescription>열려 있는 노트를 저장한 뒤 StudyHub를 재시작합니다. 진행 중인 AI 응답은 종료됩니다.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={installing} onClick={() => setRestartOpen(false)}>나중에</Button>
            <Button disabled={installing} onClick={() => void installUpdate()}>
              {installing ? '저장 중…' : '재시작 및 설치'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <section aria-labelledby="about-title" className="settings-section">
        <h2 id="about-title" className="flex items-center gap-2 text-base font-semibold text-[var(--sh-text)]">
          <Info className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
          {Strings.settings.about}
        </h2>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-[11px] text-[var(--sh-text-faint)]">{Strings.appVersion}</dt>
            <dd>{info?.appVersion ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-[var(--sh-text-faint)]">Electron</dt>
            <dd>{info?.electron ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-[var(--sh-text-faint)]">Node.js</dt>
            <dd>{info?.node ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-[11px] text-[var(--sh-text-faint)]">{Strings.systemInfo.arch}</dt>
            <dd>{info?.arch ?? '—'}</dd>
          </div>
        </dl>
        <details className="mt-4 rounded-lg border border-[var(--sh-border)] bg-[var(--sh-surface-2)] p-3">
          <summary className="cursor-pointer text-xs font-medium text-[var(--sh-text)]">
            오픈소스 라이선스 ({OPEN_SOURCE_LICENSES.length}개)
          </summary>
          <ul className="mt-2 grid gap-1 text-[11px] text-[var(--sh-text-muted)] sm:grid-cols-2">
            {OPEN_SOURCE_LICENSES.map((entry) => (
              <li key={entry.name} className="flex justify-between gap-2">
                <span className="truncate">{entry.name}</span>
                <span className="shrink-0">{entry.license}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-[var(--sh-text-faint)]">전체 의존성 목록: docs/THIRD_PARTY_LICENSES.md</p>
        </details>
      </section>
    </div>
  );
}

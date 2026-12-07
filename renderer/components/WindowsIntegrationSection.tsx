/**
 * Windows 통합 설정 (GOAL-8-1): 트레이/닫기 동작/자동 시작/전역 단축키/백그라운드 작업.
 * 저장값과 실제 OS 적용 상태를 함께 보여주며, 실패 시 성공 토스트를 띄우지 않는다.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppWindow, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { StudyHubSettings } from '../../shared/settings';
import type { SystemStatus } from '../../shared/ipc';

const DEFAULT_SHORTCUT = 'Alt+Space';

function ToggleRow({
  label,
  description,
  value,
  onChange,
  disabled,
  ariaLabel,
}: {
  label: string;
  description: string;
  value: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div className="min-w-0">
        <p className="text-sm text-[var(--sh-text)]">{label}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--sh-text-faint)]">{description}</p>
      </div>
      <ToggleGroup
        type="single"
        value={value ? 'on' : 'off'}
        onValueChange={(next) => {
          if (next) onChange(next === 'on');
        }}
        disabled={disabled}
        aria-label={ariaLabel}
        className="shrink-0"
      >
        <ToggleGroupItem
          value="on"
          className="px-3 data-[state=on]:bg-[var(--sh-accent-solid)] data-[state=on]:text-[var(--sh-on-accent)]"
        >
          켬
        </ToggleGroupItem>
        <ToggleGroupItem value="off" className="px-3">
          끔
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}

export function WindowsIntegrationSection() {
  const [settings, setSettings] = useState<StudyHubSettings | null>(null);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [shortcutInput, setShortcutInput] = useState(DEFAULT_SHORTCUT);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    window.studyhub?.settings
      .getAll()
      .then((all) => {
        setSettings(all);
        setShortcutInput(all.globalShortcut);
      })
      .catch(() => setSettings(null));
    window.studyhub?.system
      ?.getStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (!settings) return null;

  const save = async (key: keyof StudyHubSettings, value: boolean | string) => {
    setBusy(true);
    try {
      await window.studyhub?.settings.set(
        key as never,
        value as never,
      );
      setSettings((current) => (current ? { ...current, [key]: value } : current));
      load();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '설정을 저장하지 못했습니다.');
      load();
    } finally {
      setBusy(false);
    }
  };

  const applyShortcut = async (accelerator: string) => {
    const api = window.studyhub?.system;
    if (!api) return;
    setBusy(true);
    try {
      const result = await api.setShortcut(accelerator);
      setStatus(result.status);
      if (!result.ok) {
        toast.error(result.error ?? '단축키를 등록하지 못했습니다.');
      } else {
        toast.success(`전역 단축키를 ${accelerator}(으)로 변경했습니다.`);
        setShortcutInput(result.status.globalShortcut);
        load();
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '단축키를 변경하지 못했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const resetShortcut = async () => {
    const api = window.studyhub?.system;
    if (!api) return;
    setBusy(true);
    try {
      const result = await api.resetShortcut();
      setStatus(result.status);
      if (!result.ok) toast.error(result.error ?? '기본 단축키를 등록하지 못했습니다.');
      else {
        toast.success('전역 단축키를 기본값(Alt+Space)으로 복원했습니다.');
        setShortcutInput(DEFAULT_SHORTCUT);
        load();
      }
    } finally {
      setBusy(false);
    }
  };

  const toggleShortcutEnabled = async (next: boolean) => {
    const api = window.studyhub?.system;
    if (!api) return;
    setBusy(true);
    try {
      const result = await api.setShortcutEnabled(next);
      setStatus(result.status);
      if (!result.ok) toast.error(result.error ?? '단축키를 등록하지 못했습니다.');
      load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="windows-title"
      className="settings-section"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="windows-title" className="flex items-center gap-2 text-sm font-semibold text-[var(--sh-text)]">
            <AppWindow className="size-4 text-[var(--sh-text-muted)]" aria-hidden="true" />
            Windows 통합
          </h2>
          <p className="mt-1 text-xs text-[var(--sh-text-faint)]">
            트레이, 전역 단축키, 자동 시작, 백그라운드 작업을 관리합니다. 표시된 상태는 실제 Windows 적용 결과입니다.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={load}
          disabled={busy}
          aria-label="Windows 통합 상태 새로고침"
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          새로고침
        </Button>
      </div>

      <div className="mt-3 divide-y divide-[var(--sh-border)]">
        <ToggleRow
          label="시스템 트레이 아이콘"
          description="트레이 메뉴에서 열기·빠른 검색·종료를 제공합니다."
          value={settings.trayEnabled}
          onChange={(next) => void save('trayEnabled', next)}
          disabled={busy}
          ariaLabel="시스템 트레이 아이콘"
        />
        <ToggleRow
          label="닫기 시 트레이로 숨기기"
          description="창을 닫아도 종료하지 않고 백그라운드에서 계속 실행합니다. 실제 종료는 트레이 메뉴에서 합니다."
          value={settings.closeToTray}
          onChange={(next) => void save('closeToTray', next)}
          disabled={busy || !settings.trayEnabled}
          ariaLabel="닫기 시 트레이로 숨기기"
        />
        <ToggleRow
          label="Windows 시작 시 자동 실행"
          description="기본은 꺼짐입니다. 관리자 권한이나 보안 설정 변경 없이 현재 사용자 로그인 항목만 사용합니다."
          value={settings.startupEnabled}
          onChange={(next) => void save('startupEnabled', next)}
          disabled={busy}
          ariaLabel="Windows 시작 시 자동 실행"
        />
        <ToggleRow
          label="자동 실행 시 최소화된 상태로 시작"
          description="트레이가 활성일 때만 창을 숨긴 채 시작합니다."
          value={settings.startupMinimized}
          onChange={(next) => void save('startupMinimized', next)}
          disabled={busy || !settings.startupEnabled}
          ariaLabel="자동 실행 시 최소화된 상태로 시작"
        />
        <ToggleRow
          label="백그라운드 작업 계속"
          description="트레이에 숨겨도 승인된 인덱싱·진행 중 동기화·알림 스케줄은 계속됩니다. 끄면 숨김 시 인덱싱을 일시정지합니다."
          value={settings.backgroundTasksEnabled}
          onChange={(next) => void save('backgroundTasksEnabled', next)}
          disabled={busy}
          ariaLabel="백그라운드 작업 계속"
        />
      </div>

      <div className="mt-4 rounded-lg border border-[var(--sh-border)] p-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1" htmlFor="global-shortcut-input">
            <span className="block text-xs font-medium text-[var(--sh-text)]">전역 빠른 검색 단축키</span>
            <Input
              id="global-shortcut-input"
              value={shortcutInput}
              onChange={(event) => setShortcutInput(event.target.value)}
              placeholder="Alt+Space"
              className="mt-1 h-8 max-w-xs"
              spellCheck={false}
              autoComplete="off"
              aria-describedby="global-shortcut-help"
            />
          </label>
          <Button size="sm" onClick={() => void applyShortcut(shortcutInput)} disabled={busy}>
            변경
          </Button>
          <Button size="sm" variant="outline" onClick={() => void resetShortcut()} disabled={busy}>
            기본값 복원
          </Button>
          <Button
            size="sm"
            variant={settings.globalShortcutEnabled ? 'outline' : 'secondary'}
            onClick={() => void toggleShortcutEnabled(!settings.globalShortcutEnabled)}
            disabled={busy}
          >
            {settings.globalShortcutEnabled ? '단축키 끄기' : '단축키 켜기'}
          </Button>
        </div>
        <p id="global-shortcut-help" className="mt-2 text-[11px] text-[var(--sh-text-faint)]">
          예: Alt+Space, Control+Shift+Space, Control+Alt+K. 다른 프로그램이 사용 중이면 기존 단축키를 유지하고 실패를 알려줍니다.
        </p>
        <dl className="mt-2 grid gap-1 text-[11px] text-[var(--sh-text-muted)]" aria-live="polite">
          <div className="flex gap-2">
            <dt className="text-[var(--sh-text-faint)]">실제 트레이:</dt>
            <dd>{status?.trayActive ? '표시 중' : '표시되지 않음'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-[var(--sh-text-faint)]">실제 자동 시작:</dt>
            <dd>{status?.startupRegistered ? 'Windows에 등록됨' : '등록되지 않음'}</dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-[var(--sh-text-faint)]">실제 단축키:</dt>
            <dd>
              {status?.shortcutRegistered
                ? `${status.globalShortcut} 등록됨`
                : settings.globalShortcutEnabled
                  ? '등록되지 않음'
                  : '사용 안 함'}
              {status?.shortcutError ? ` — ${status.shortcutError}` : ''}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt className="text-[var(--sh-text-faint)]">인덱싱:</dt>
            <dd>
              {status?.indexingStatus === 'scanning'
                ? '진행 중'
                : status?.indexingStatus === 'paused'
                  ? '일시정지'
                  : status?.indexingStatus === 'cancelling'
                    ? '취소 중'
                    : '대기'}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

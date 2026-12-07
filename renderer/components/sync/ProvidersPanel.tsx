import { useCallback, useEffect, useState } from 'react';
import {
  CloudCog, Link2, RefreshCw, Unplug, AlertTriangle, Check, X, LoaderCircle,
  FolderOpen, Download, Plus,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { GmailPanel, DrivePanel, CalendarPanel } from './GooglePanels';
import { GOOGLE_PROVIDER_IDS, PROVIDER_LABELS } from '../../../shared/sync';
import type { CloudFolder, GoogleOAuthStatus, OAuthStartResult, ProviderId, SyncAccount, SyncConflict, SyncProgress } from '../../../shared/sync';

type ProviderInfo = { id: ProviderId; configured: boolean };
type Pending =
  | { sessionId: string; googleBatch: true }
  | { sessionId: string; googleBatch: false; state: string; provider: ProviderId; accountId: string; mock: boolean };
type Approved = { folderId: string; name: string };

const googleProviders = new Set<ProviderId>(GOOGLE_PROVIDER_IDS);

const STATE_LABEL: Record<string, string> = {
  disconnected: '연결 안 됨', connecting: '연결 중', connected: '연결됨',
  syncing: '동기화 중', error: '오류', 'reauth-required': '재연결 필요',
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
function formatTime(iso: string | null): string {
  if (!iso) return '기록 없음';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '기록 없음' : new Intl.DateTimeFormat('ko-KR', { dateStyle: 'short', timeStyle: 'short' }).format(d);
}
function formatSize(bytes: number | null): string {
  if (bytes === null) return '-';
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

export function ProvidersPanel() {
  const api = window.studyhub?.sync;
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [accounts, setAccounts] = useState<SyncAccount[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [disconnectTarget, setDisconnectTarget] = useState<SyncAccount | null>(null);
  const [folders, setFolders] = useState<CloudFolder[]>([]);
  const [approved, setApproved] = useState<Approved[]>([]);
  const [usage, setUsage] = useState<{ files: number; bytes: number } | null>(null);
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const [taskForm, setTaskForm] = useState({ accountId: '', listId: '', title: '' });

  const reload = useCallback(async () => {
    if (!api) return;
    try {
      const [p, a, c] = await Promise.all([api.listProviders(), api.listAccounts(), api.listConflicts()]);
      setProviders(p.items as ProviderInfo[]);
      setAccounts(a.items);
      setConflicts(c.items.filter((item) => item.resolution === null));
      setError('');
    } catch (e) { setError(message(e)); }
  }, [api]);

  useEffect(() => {
    void (async () => { await reload(); })();
    return api?.onProgress((p) => setProgress(p));
  }, [reload, api]);

  useEffect(() => {
    let active = true;
    void api?.invoke('oauth.google.status', { input: {} }).then((current) => {
      const request = current as { sessionId: string } | null;
      if (active && request) setPending({ sessionId: request.sessionId, googleBatch: true });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [api]);

  // 실제 provider는 브라우저 루프백 콜백에서 Main이 토큰 교환/저장을 마친 뒤 알린다.
  useEffect(() => {
    if (!api?.onOAuthComplete) return;
    return api.onOAuthComplete((event) => {
      if (!pending || pending.googleBatch || pending.provider !== event.provider) return;
      if (pending.accountId && pending.accountId !== event.accountId) return;
      setPending(null);
      void reload();
      toast.success(pending.accountId ? '재연결/동의가 완료되었습니다.' : '계정이 연결되었습니다.');
    });
  }, [api, pending, reload]);

  useEffect(() => {
    if (!api || !pending?.googleBatch) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = async () => {
      try {
        const result = await api.invoke('oauth.google.status', {
          input: { sessionId: pending.sessionId },
        }) as GoogleOAuthStatus;
        if (!active) return;
        if (result.state === 'pending') {
          timer = setTimeout(() => void check(), 400);
          return;
        }
        setPending(null);
        if (result.state === 'error') {
          setError(result.message);
          return;
        }
        await reload();
        if (result.declined.length) {
          toast.info(`권한을 받지 못한 서비스: ${result.declined.map((provider) => PROVIDER_LABELS[provider]).join(', ')}`);
        } else {
          toast.success('Google 서비스가 연결되었습니다.');
        }
      } catch (error) {
        if (active) {
          setPending(null);
          setError(message(error));
        }
      }
    };
    void check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, pending, reload]);

  const connectGoogle = async () => {
    if (!api) return;
    setBusy(true);
    setError('');
    try {
      const { sessionId } = await api.invoke('oauth.google.start') as OAuthStartResult;
      setPending({ sessionId, googleBatch: true });
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  };

  const requestWriteConsent = async (provider: 'google-calendar' | 'microsoft-todo', accountId: string) => {
    if (!api) return;
    setBusy(true);
    setError('');
    try {
      const op = provider === 'google-calendar' ? 'google.calendar.write.consent' : 'microsoft.write.consent';
      const { sessionId, state, mock } = await api.invoke(op, { input: { accountId } }) as OAuthStartResult;
      setPending({ sessionId, state, provider, accountId, mock, googleBatch: false });
    } catch (error) { setError(message(error)); }
    finally { setBusy(false); }
  };

  const complete = async () => {
    if (!api || !pending || pending.googleBatch) return;
    setBusy(true);
    try {
      await api.completeOAuth({ sessionId: pending.sessionId, state: pending.state, code: 'mock-authorization-code' });
      setPending(null);
      await reload();
      toast.success(pending.accountId ? '재연결/동의가 완료되었습니다.' : '모의 계정이 연결되었습니다.');
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };

  const cancelPending = async () => {
    if (!api || !pending) return;
    try {
      await api.cancelOAuth(pending.sessionId);
      setPending(null);
    } catch (error) { setError(message(error)); }
  };

  const sync = async (accountId: string) => {
    if (!api) return;
    setBusy(true);
    try {
      const result = await api.syncAccount(accountId);
      toast.success(`가져오기 ${result.imported}건 · 갱신 ${result.updated}건 · 충돌 ${result.conflicts}건`);
      await reload();
    } catch (e) {
      setError(message(e));
      await reload();
    } finally { setBusy(false); }
  };

  const openFolder = async (accountId: string, folderId: string | null) => {
    if (!api) return;
    try {
      const result = await api.browseFolders(accountId, folderId);
      setFolders(result.items);
      setApproved(result.approved);
      setCurrentFolder(folderId);
    } catch (e) { setError(message(e)); }
  };

  const download = async (accountId: string, file: CloudFolder) => {
    if (!api || file.size === null) return;
    setBusy(true);
    try {
      const result = await api.downloadFile({ accountId, fileId: file.id, name: file.name, size: file.size });
      const current = await api.storageUsage(accountId);
      setUsage({ files: current.files, bytes: current.bytes });
      toast.success(`${result.name} 다운로드 완료 — 색인/추출을 시작합니다.`);
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };

  const disconnect = async (keepLocal: boolean) => {
    if (!api || !disconnectTarget) return;
    setBusy(true);
    try {
      await api.disconnect(disconnectTarget.id, keepLocal);
      setDisconnectTarget(null);
      await reload();
      toast.success(keepLocal ? '연결을 해제했습니다. 가져온 데이터는 유지됩니다.' : '연결을 해제하고 가져온 데이터를 삭제했습니다.');
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  };

  const resolve = async (conflictId: string, resolution: 'local' | 'remote' | 'both') => {
    if (!api) return;
    try {
      await api.resolveConflict(conflictId, resolution);
      await reload();
      toast.success('충돌을 해결했습니다.');
    } catch (e) { setError(message(e)); }
  };

  const onedrive = accounts.find((a) => a.provider === 'onedrive');
  const todo = accounts.find((a) => a.provider === 'microsoft-todo');
  const latestAccounts = [...accounts].reverse();
  const gmail = latestAccounts.find((account) => account.provider === 'gmail' && account.state !== 'reauth-required');
  const drive = latestAccounts.find((account) => account.provider === 'google-drive' && account.state !== 'reauth-required');
  const calendar = latestAccounts.find((account) => account.provider === 'google-calendar' && account.state !== 'reauth-required');
  const onedriveId = onedrive?.id;

  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!api || !onedriveId) { setUsage(null); return; }
      try {
        const current = await api.storageUsage(onedriveId);
        if (alive) setUsage({ files: current.files, bytes: current.bytes });
      } catch { /* 사용량 조회 실패는 UI를 막지 않는다 */ }
    })();
    return () => { alive = false; };
  }, [api, onedriveId]);

  const googleConfigured = providers.some((provider) => provider.configured && googleProviders.has(provider.id));
  const hasGoogleAccounts = accounts.some((account) => googleProviders.has(account.provider) && !account.mock);

  return (
    <section aria-labelledby="sync-title" className="settings-section">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="sync-title" className="flex items-center gap-2 text-base font-semibold text-[var(--sh-text)]">
            <CloudCog className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
            서비스 연동
          </h2>
          <p className="mt-2 text-sm text-[var(--sh-text-muted)]">
            Google Drive, Gmail, Calendar의 읽기 권한을 한 번에 요청합니다.
          </p>
        </div>
        <Button size="sm" disabled={busy || pending !== null || !googleConfigured} onClick={() => void connectGoogle()}>
          {hasGoogleAccounts ? 'Google 서비스 다시 연결' : 'Google 서비스 연결'}
        </Button>
      </div>
      {!googleConfigured && providers.length > 0 && (
        <p className="mt-2 text-xs text-[var(--sh-text-muted)]">이 빌드에는 Google 연결 설정이 없습니다.</p>
      )}

      {error && <p role="alert" className="mt-3 rounded-md border border-[var(--sh-danger)]/30 bg-[var(--sh-danger)]/10 px-3 py-2 text-xs text-[var(--sh-danger-text)]">{error}</p>}

      {pending && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-[var(--sh-surface-2)] px-3 py-2 text-xs" role="status">
          <span>브라우저에서 Google 권한을 승인해 주세요.</span>
          <div className="flex gap-2">
            {!pending.googleBatch && pending.mock && <Button size="xs" disabled={busy} onClick={() => void complete()}><Check className="size-3" />모의 콜백 완료</Button>}
            <Button size="xs" variant="ghost" onClick={() => void cancelPending()}><X className="size-3" />취소</Button>
          </div>
        </div>
      )}

      {progress && progress.phase !== 'done' && (
        <div className="mt-3 rounded-md border border-[var(--sh-border)] px-3 py-2 text-xs" role="status">
          동기화/다운로드 {progress.phase} · {progress.processed}건 처리
          {progress.total !== null ? ` / ${progress.total}` : ''}
          {busy && <LoaderCircle className="ml-2 inline size-3 animate-spin" aria-hidden="true" />}
        </div>
      )}

      <ul className="mt-4 divide-y divide-[var(--sh-border)]" aria-label="Google 서비스">
        {GOOGLE_PROVIDER_IDS.map((provider) => {
          const linked = accounts.filter((account) => account.provider === provider);
          return (
            <li key={provider} className="py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-sm font-medium">
                  <Link2 className="size-3.5 text-[var(--sh-text-faint)]" aria-hidden="true" />
                  {PROVIDER_LABELS[provider]}
                </span>
                {linked.length === 0 && <span className="text-xs text-[var(--sh-text-faint)]">연결 안 됨</span>}
              </div>
              {linked.map((account) => (
                <div key={account.id} className="mt-2 flex flex-wrap items-center justify-between gap-2 pl-5">
                  <span className={cn('text-xs', account.state === 'connected' ? 'text-[var(--sh-accent)]' : 'text-[var(--sh-text-muted)]')}>
                    {account.mock ? '모의 연결' : STATE_LABEL[account.state]}
                    {linked.length > 1 && ` · ${account.label}`}
                    {account.importedCount > 0 && ` · 가져온 항목 ${account.importedCount}건`}
                    {account.lastSyncAt && ` · ${formatTime(account.lastSyncAt)}`}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {account.state !== 'reauth-required' && (
                      <Button size="xs" variant="ghost" disabled={busy} onClick={() => void sync(account.id)}>
                        <RefreshCw className="size-3" aria-hidden="true" />동기화
                      </Button>
                    )}
                    {progress?.accountId === account.id && (progress.phase === 'fetching' || progress.phase === 'importing') && (
                      <Button size="xs" variant="ghost" onClick={() => void api?.cancelSync(account.id)}>취소</Button>
                    )}
                    <Button size="xs" variant="ghost" onClick={() => setDisconnectTarget(account)}>
                      <Unplug className="size-3" aria-hidden="true" />연결 해제
                    </Button>
                  </div>
                  {account.lastError && <p className="basis-full text-xs text-[var(--sh-danger-text)]">{account.lastError.message}</p>}
                </div>
              ))}
            </li>
          );
        })}
      </ul>

      {onedrive && (
        <div className="mt-4 rounded-lg border border-[var(--sh-border)] p-3">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--sh-text)]">
            <FolderOpen className="size-3" aria-hidden="true" />OneDrive 폴더·파일 (읽기 전용)
          </h3>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="xs" variant="outline" onClick={() => void openFolder(onedrive.id, null)}>내 드라이브 루트 보기</Button>
            {currentFolder && <Button size="xs" variant="ghost" onClick={() => void openFolder(onedrive.id, null)}>루트로</Button>}
          </div>
          {approved.length > 0 && (
            <p className="mt-2 text-[11px] text-[var(--sh-text-muted)]">승인된 폴더: {approved.map((a) => a.name).join(', ')}</p>
          )}
          <p className="mt-2 text-[11px] text-[var(--sh-text-muted)]" role="status">
            앱 전용 저장 사용량: {usage ? `${usage.files}개 파일 · ${(usage.bytes / 1024 / 1024).toFixed(2)}MB` : '확인 중…'}
          </p>
          <ul className="mt-2 max-h-48 space-y-1 overflow-auto text-xs">
            {folders.map((folder) => (
              <li key={folder.id} className="flex items-center gap-2 rounded border border-[var(--sh-border)] px-2 py-1.5">
                <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                <span className="text-[10px] text-[var(--sh-text-faint)]">{folder.isFolder ? '폴더' : formatSize(folder.size)}</span>
                {folder.isFolder ? (
                  <Button size="xs" variant="outline" onClick={() => void openFolder(onedrive.id, folder.id)}>열기</Button>
                ) : (
                  <>
                    <Button size="xs" variant="outline" onClick={() => void api?.approveFolder(onedrive.id, currentFolder ?? 'root', currentFolder ?? '루트').then(() => openFolder(onedrive.id, currentFolder))}>승인</Button>
                    <Button size="xs" disabled={busy || folder.size === null} onClick={() => void download(onedrive.id, folder)}>
                      <Download className="size-3" aria-hidden="true" />다운로드
                    </Button>
                  </>
                )}
              </li>
            ))}
            {folders.length === 0 && <li className="text-[11px] text-[var(--sh-text-faint)]">폴더를 열어 파일 목록을 확인하세요.</li>}
          </ul>
          <p className="mt-1 text-[10px] text-[var(--sh-text-faint)]">파일당 최대 50MB, 앱 전용 폴더에만 저장, 원격 파일은 변경하지 않습니다. Windows Files On-Demand 하이드레이션과는 별개입니다.</p>
        </div>
      )}

      {todo && (
        <div className="mt-4 rounded-lg border border-[var(--sh-border)] p-3">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--sh-text)]">
            <Plus className="size-3" aria-hidden="true" />Microsoft To Do 명시적 추가
          </h3>
          <p className="mt-1 text-[11px] text-[var(--sh-text-muted)]">
            기본은 Tasks.Read(읽기 전용)입니다. 원격 쓰기는 Tasks.ReadWrite 별도 동의 후 사용자가 직접 실행한 경우에만 수행됩니다.
          </p>
          {!todo.writeConsented ? (
            <Button size="xs" className="mt-2" disabled={busy || pending !== null} onClick={() => void requestWriteConsent('microsoft-todo', todo.id)}>
              쓰기 권한에 동의
            </Button>
          ) : (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-[11px] text-[var(--sh-text-muted)]">목록 ID
                <Input value={taskForm.listId} onChange={(e) => setTaskForm({ ...taskForm, listId: e.target.value })} placeholder="가져온 작업의 목록 ID" className="mt-1 h-8" />
              </label>
              <label className="min-w-0 flex-1 text-[11px] text-[var(--sh-text-muted)]">제목
                <Input value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} className="mt-1 h-8" />
              </label>
              <Button size="sm" disabled={busy || !taskForm.listId || !taskForm.title} onClick={() => {
                void api?.addTask({ accountId: todo.id, listId: taskForm.listId, title: taskForm.title })
                  .then(() => { setTaskForm({ ...taskForm, title: '' }); toast.success('To Do에 할 일을 추가했습니다.'); })
                  .catch((e) => setError(message(e)));
              }}>To Do에 추가</Button>
            </div>
          )}
        </div>
      )}

      {gmail && <GmailPanel key={gmail.id} accountId={gmail.id} />}
      {drive && <DrivePanel key={drive.id} accountId={drive.id} />}
      {calendar && (
        <CalendarPanel
          key={calendar.id}
          accountId={calendar.id}
          needsConsent={!calendar.writeConsented}
          onConsent={() => void requestWriteConsent('google-calendar', calendar.id)}
        />
      )}

      {conflicts.length > 0 && (
        <div className="mt-4 rounded-lg border border-[var(--sh-warn)]/40 p-3">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[var(--sh-text)]">
            <AlertTriangle className="size-3" aria-hidden="true" />충돌 {conflicts.length}건 — 로컬 수정과 원격 변경이 겹쳤습니다
          </h3>
          <ul className="mt-2 space-y-2">
            {conflicts.map((conflict) => (
              <li key={conflict.id} className="rounded-md border border-[var(--sh-border)] px-2.5 py-2 text-xs">
                <p className="truncate text-[var(--sh-text-muted)]">로컬: {conflict.localTitle}</p>
                <p className="truncate text-[var(--sh-text-muted)]">원격: {conflict.remoteTitle}</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <Button size="xs" variant="outline" onClick={() => void resolve(conflict.id, 'local')}>로컬 유지</Button>
                  <Button size="xs" variant="outline" onClick={() => void resolve(conflict.id, 'remote')}>서비스 내용 적용</Button>
                  <Button size="xs" variant="outline" onClick={() => void resolve(conflict.id, 'both')}>둘 다 유지</Button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {disconnectTarget && (
        <div className="mt-4 rounded-lg border border-[var(--sh-danger)]/30 bg-[var(--sh-danger)]/5 p-3 text-xs">
          <p className="font-semibold text-[var(--sh-text)]">{disconnectTarget.label} 연결을 해제할까요?</p>
          <p className="mt-1 text-[var(--sh-text-muted)]">암호화된 토큰은 즉시 삭제됩니다. 원격 서비스의 데이터는 변경하지 않으며 가져온 로컬 데이터는 선택에 따라 유지/삭제됩니다.</p>
          <div className="mt-2 flex gap-2">
            <Button size="xs" variant="outline" disabled={busy} onClick={() => void disconnect(true)}>토큰만 삭제하고 데이터 유지</Button>
            <Button size="xs" disabled={busy} onClick={() => void disconnect(false)}>데이터도 삭제</Button>
            <Button size="xs" variant="ghost" onClick={() => setDisconnectTarget(null)}>취소</Button>
          </div>
        </div>
      )}
    </section>
  );
}

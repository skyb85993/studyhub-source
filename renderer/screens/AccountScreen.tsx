/**
 * 계정 화면 (ACCOUNT-01). 현재 범위는 Google만. Microsoft는 숨기고 기존 코드/데이터는 보존.
 * 자격증명이 없으면 가짜 로그인 성공을 표시하지 않고 설정 요청 안내를 보여준다.
 */
import { useEffect, useState } from 'react';
import { Check, CircleUserRound, Cloud, KeyRound, LogIn, MonitorSmartphone, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useWorkspace } from '@/lib/workspace';
import type { AccountAuthStatus, CloudConfigStatus, CloudConflict, CloudDevice, CloudProfile, CloudSyncState, LocalAccount, SyncPreview } from '../../shared/account';

export function AccountScreen() {
  const { openRoute } = useWorkspace();
  const [status, setStatus] = useState<CloudConfigStatus | null>(null);
  const [deviceId, setDeviceId] = useState('');
  const [auth, setAuth] = useState<AccountAuthStatus | null>(null);
  const [sync, setSync] = useState<CloudSyncState | null>(null);
  const [preview, setPreview] = useState<SyncPreview | null>(null);
  const [consent, setConsent] = useState(false);
  const [conflicts, setConflicts] = useState<CloudConflict[]>([]);
  const [devices, setDevices] = useState<CloudDevice[]>([]);
  const [profile, setProfile] = useState<CloudProfile | null>(null);
  const [profileName, setProfileName] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [phrase, setPhrase] = useState('DELETE MY ACCOUNT');
  const [accounts, setAccounts] = useState<LocalAccount[]>([]);

  useEffect(() => {
    const api = window.studyhub?.account;
    if (!api) return;
    let alive = true;
    const off = api.onAuthStatus((next) => { if (alive) setAuth(next); });
    const offSync = api.onSyncStatus((next) => { if (alive) setSync(next); });
    void Promise.all([api.getStatus(), api.getDeviceId(), api.identity(), api.syncStatus(), api.syncPreview(), api.conflicts(), api.devices(), api.profile(), api.confirmationPhrase(), api.accounts()])
      .then(([s, d, identity, syncState, syncPreview, found, registered, savedProfile, confirmPhrase, localAccounts]) => {
        if (alive) {
          setStatus(s); setDeviceId(d); setAuth(identity); setSync(syncState); setPreview(syncPreview);
          setConflicts(found); setDevices(registered); setProfile(savedProfile);
          setProfileName(savedProfile?.displayName ?? ''); setPhrase(confirmPhrase); setAccounts(localAccounts);
        }
      }).catch(() => undefined);
    return () => { alive = false; off(); offSync(); };
  }, []);

  return (
    <div className="workspace-scroll workspace-page-scroller h-full overflow-auto bg-[var(--sh-bg)] text-[var(--sh-text)]">
      <header className="mb-6">
        <h1 className="workspace-heading">계정 및 기기</h1>
      </header>

      <div className="account-columns">
        <section className="min-w-0 space-y-5">
          <div className="rounded-xl bg-[var(--sh-chrome)] p-5">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <CircleUserRound className="size-5 text-[var(--sh-accent)]" aria-hidden="true" />
              {auth?.session ? 'StudyHub 계정' : 'StudyHub에 로그인'}
            </h2>

            {auth?.session && (
              <div className="mt-4 rounded-lg border border-[var(--sh-ok)]/40 bg-[var(--sh-ok)]/5 p-3 text-xs">
                <p className="font-semibold text-[var(--sh-ok)]">{auth.session.identity.displayName} · {auth.session.identity.email}</p>
                <p className="mt-1 text-[var(--sh-text-faint)]">
                  확인된 이메일: {auth.session.identity.emailVerified ? '예' : '아니오'} · 세션 만료 {auth.session.expiresAt.slice(0, 16)}
                </p>
                <div className="mt-2 flex gap-2">
                  <Button size="xs" variant="outline" onClick={() => { void window.studyhub?.account?.refresh().then(setAuth); }}>세션 갱신</Button>
                  <Button size="xs" variant="ghost" onClick={() => { void window.studyhub?.account?.logout().then(setAuth); }}>로그아웃</Button>
                </div>
              </div>
            )}
            {auth && !auth.session && (
              <div role="status" className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[var(--sh-text-muted)]">
                <span>{auth.message}</span>
                {auth.state === 'error' && (
                  <Button size="xs" variant="outline" onClick={() => {
                    void window.studyhub?.account?.signIn().then(setAuth);
                  }}>다시 시도</Button>
                )}
              </div>
            )}
            {accounts.length > 1 && (
              <section aria-label="계정 전환" className="mt-4 rounded-lg border border-[var(--sh-border)] p-3">
                <p className="text-xs font-semibold">저장된 계정 {accounts.length}개</p>
                <ul className="mt-2 space-y-1">
                  {accounts.map((account) => (
                    <li key={account.id} className="flex items-center gap-2 text-[11px]">
                      <span className="min-w-0 flex-1 truncate">{account.email}</span>
                      {account.active && <span className="text-[var(--sh-ok)]">현재</span>}
                      {!account.active && (
                        <Button size="xs" variant="outline" onClick={() => {
                          void window.studyhub?.account?.switchAccount(account.id).then((next) => {
                            setAuth(next);
                            setAccounts((prev) => prev.map((a) => ({ ...a, active: a.id === next.session?.identity.id })));
                          });
                        }}>전환</Button>
                      )}
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-[10px] text-[var(--sh-text-faint)]">로컬 학습 데이터는 계정과 무관하게 유지됩니다.</p>
              </section>
            )}
            <div className="mt-6 space-y-2">
              <Button size="lg" className="w-full justify-center gap-2" disabled={status?.ready === false || auth?.state === 'awaiting-callback'}
                onClick={() => { void window.studyhub?.account?.signIn().then(setAuth).catch((e) => toast.error(e instanceof Error ? e.message : '로그인 시작 실패')); }}>
                <LogIn className="size-4" />Google로 계속하기
              </Button>
              {auth?.state === 'awaiting-callback' && (
                <Button size="sm" variant="outline" className="w-full" onClick={() => { void window.studyhub?.account?.cancel().then(setAuth); }}>
                  로그인 취소
                </Button>
              )}
              <Button size="lg" variant="outline" className="w-full justify-center gap-2" onClick={() => openRoute('dashboard')}>
                <Check className="size-4" />로컬로 계속하기 (제한 없음)
              </Button>
            </div>

            {status && !status.ready && (
              <div className="mt-5 rounded-lg border border-[var(--sh-warn)]/40 bg-[var(--sh-warn)]/5 p-3 text-xs">
                <p className="flex items-center gap-1 font-semibold text-[var(--sh-warn)]">
                  <KeyRound className="size-3" />설정 대기 — 로그인은 시작되지 않습니다
                </p>
                <ul className="mt-2 space-y-1 text-[var(--sh-text-muted)]">
                  <li>Supabase Project URL: {status.supabaseUrl ? '설정됨' : '누락 (STUDYHUB_SUPABASE_URL)'}</li>
                  <li>Publishable key: {status.publishableKey ? '설정됨' : '누락 (STUDYHUB_SUPABASE_PUBLISHABLE_KEY)'}</li>
                  <li>Google desktop OAuth Client ID: {status.googleClientId ? '설정됨' : '누락 (STUDYHUB_GOOGLE_CLIENT_ID)'}</li>
                </ul>
                <p className="mt-2 text-[11px] text-[var(--sh-text-faint)]">
                  서비스 역할 키·DB 비밀번호·웹 OAuth 시크릿은 저장소에 넣지 않습니다.
                  자세한 절차는 docs/ACCOUNT_SETUP_KO.md 참조.
                </p>
              </div>
            )}
          </div>

          <section className="border-t border-[var(--sh-border)] py-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="size-4" />프라이버시</h3>
            <p className="mt-2 text-xs leading-relaxed text-[var(--sh-text-muted)]">
              계정은 선택 사항입니다. 로컬 모드에서는 모든 기능이 제한 없이 동작하며,
              클라우드 동기화는 명시적으로 설정한 경우에만 활성화됩니다. API 키·토큰은 동기화 대상에서 제외됩니다.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="xs" variant="outline" onClick={() => {
                void window.studyhub?.account?.exportData().then((data) => {
                  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url; a.download = `studyhub-account-${new Date().toISOString().slice(0, 10)}.json`;
                  a.click(); URL.revokeObjectURL(url);
                  toast.success('계정 데이터를 내보냈습니다(토큰 제외).');
                });
              }}>데이터 내보내기</Button>
            </div>
            <div className="mt-4 rounded-md border border-[var(--sh-danger)]/40 p-2">
              <p className="text-[11px] font-semibold text-[var(--sh-danger-text)]">계정 삭제 (로컬 데이터는 유지)</p>
              <p className="mt-1 text-[10px] text-[var(--sh-text-faint)]">확인하려면 아래 문구를 정확히 입력하세요: <code>{phrase}</code></p>
              <div className="mt-2 flex gap-2">
                <Input value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} placeholder={phrase} className="h-8" />
                <Button size="xs" variant="destructive" disabled={deleteConfirm !== phrase} onClick={() => {
                  void window.studyhub?.account?.deleteAccount(deleteConfirm).then((r) => {
                    if (r.deleted) { toast.success('계정 데이터를 삭제했습니다. 로컬 학습 데이터는 유지됩니다.'); setDeleteConfirm(''); }
                  }).catch((e) => toast.error(e instanceof Error ? e.message : '삭제 실패'));
                }}>삭제</Button>
              </div>
            </div>
          </section>

          {conflicts.length > 0 && (
            <section aria-label="동기화 충돌" className="rounded-xl border border-[var(--sh-warn)]/50 bg-[var(--sh-warn)]/5 p-4">
              <h3 className="text-sm font-semibold text-[var(--sh-warn)]">해결되지 않은 충돌 {conflicts.length}건</h3>
              <p className="mt-1 text-[11px] text-[var(--sh-text-muted)]">자동 덮어쓰기하지 않습니다. 로컬 또는 원격 중 직접 선택하세요.</p>
              <ul className="mt-3 space-y-2">
                {conflicts.map((c) => (
                  <li key={c.id} className="rounded-md border border-[var(--sh-border)] p-2 text-xs">
                    <p className="font-medium">{c.kind} · {c.entityId.slice(0, 8)} · 로컬 r{c.localRevision} / 원격 r{c.remoteRevision}</p>
                    <pre className="mt-1 max-h-20 overflow-auto whitespace-pre-wrap text-[10px] text-[var(--sh-text-faint)]">
                      로컬: {c.localPayload.slice(0, 160)}{'\n'}원격: {c.remotePayload.slice(0, 160)}
                    </pre>
                    <div className="mt-2 flex gap-2">
                      <Button size="xs" variant="outline" onClick={() => {
                        void window.studyhub?.account?.resolveConflict(c.id, 'local').then((r) => {
                          setConflicts((prev) => prev.filter((x) => x.id !== c.id));
                          setSync((prev) => prev ? { ...prev, message: r.message } : prev);
                        });
                      }}>로컬 유지</Button>
                      <Button size="xs" onClick={() => {
                        void window.studyhub?.account?.resolveConflict(c.id, 'remote').then((r) => {
                          setConflicts((prev) => prev.filter((x) => x.id !== c.id));
                          setSync((prev) => prev ? { ...prev, message: r.message } : prev);
                        });
                      }}>원격 적용</Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </section>

        <aside className="min-w-0 space-y-4">
          <section className="border-t border-[var(--sh-border)] py-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><MonitorSmartphone className="size-4" />등록된 기기 {devices.length}개</h3>
            <p className="mt-1 break-all font-mono text-[10px] text-[var(--sh-text-faint)]">현재 {deviceId || '생성 중…'}</p>
            <ul className="mt-2 space-y-2">
              {devices.map((device) => (
                <li key={device.id} className="border-t border-[var(--sh-border)] py-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{device.name}</span>
                    {device.id === deviceId && <span className="text-[10px] text-[var(--sh-ok)]">현재</span>}
                    {device.revokedAt && <span className="text-[10px] text-[var(--sh-danger-text)]">해지됨</span>}
                  </div>
                  <p className="mt-1 text-[10px] text-[var(--sh-text-faint)]">
                    {device.arch} · 마지막 동기화 {device.lastSyncAt ? device.lastSyncAt.slice(0, 16) : '없음'}
                  </p>
                  <div className="mt-1 flex gap-1">
                    <Button size="xs" variant="ghost" onClick={() => {
                      const name = window.prompt('기기 이름', device.name);
                      if (name) void window.studyhub?.account?.renameDevice(device.id, name).then((r) => {
                        setDevices((prev) => prev.map((d) => d.id === r.id ? r : d));
                      });
                    }}>이름 변경</Button>
                    {device.id !== deviceId && !device.revokedAt && (
                      <Button size="xs" variant="ghost" onClick={() => {
                        void window.studyhub?.account?.revokeDevice(device.id).then(() => {
                          setDevices((prev) => prev.map((d) => d.id === device.id ? { ...d, revokedAt: new Date().toISOString() } : d));
                        });
                      }}>해지</Button>
                    )}
                  </div>
                </li>
              ))}
              {devices.length === 0 && <li className="text-[11px] text-[var(--sh-text-faint)]">등록된 기기가 없습니다.</li>}
            </ul>
            <p className="mt-2 text-[10px] text-[var(--sh-text-faint)]">
              오프라인 기기의 해지는 다음 연결 시 반영됩니다.
            </p>
          </section>

          <section className="border-t border-[var(--sh-border)] py-4">
            <h3 className="text-sm font-semibold">프로필</h3>
            <label className="mt-2 block text-[11px] text-[var(--sh-text-muted)]">표시 이름
              <Input value={profileName} onChange={(e) => setProfileName(e.target.value)} className="mt-1 h-8" />
            </label>
            <p className="mt-1 text-[10px] text-[var(--sh-text-faint)]">revision {profile?.revision ?? 0} · {profile?.locale ?? 'ko-KR'}</p>
            <Button size="xs" variant="outline" className="mt-2" onClick={() => {
              void window.studyhub?.account?.saveProfile({
                displayName: profileName || 'StudyHub 사용자', theme: 'system', reducedMotion: false,
              }).then(setProfile);
            }}>프로필 저장</Button>
          </section>
          <section className="border-t border-[var(--sh-border)] py-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold"><Cloud className="size-4" />동기화 상태</h3>
            <p className="mt-2 text-xs text-[var(--sh-text-muted)]" role="status">{sync?.message ?? '상태를 불러오는 중…'}</p>
            <p className="mt-1 text-[11px] text-[var(--sh-text-faint)]">
              대기 {preview?.pending ?? 0}건 · AI/첨부 {preview?.aiIncluded ? '포함' : '제외'} · 커서 {sync?.cursor ?? '없음'}
            </p>
            <div className="mt-3 flex flex-wrap gap-1">
              <Button size="xs" variant="outline" onClick={() => { void window.studyhub?.account?.sync().then((r) => {
                setSync((prev) => prev ? { ...prev, message: r.message, status: r.status } : prev);
              }); }}>수동 동기화</Button>
              <Button size="xs" variant="outline" onClick={() => { void window.studyhub?.account?.pauseSync(sync?.status !== 'paused').then(setSync); }}>
                {sync?.status === 'paused' ? '재개' : '일시정지'}
              </Button>
            </div>
            <label className="mt-3 flex items-start gap-2 text-[11px] text-[var(--sh-text-muted)]">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
              기존 로컬 데이터 가져오기에 동의합니다(가져오기 전 백업 생성).
            </label>
            <Button size="xs" className="mt-2" disabled={!consent} onClick={() => {
              void window.studyhub?.account?.importRemote(true).then((r) => {
                setSync((prev) => prev ? { ...prev, message: r.message, status: r.status } : prev);
              });
              setConsent(false);
            }}>백업 후 가져오기</Button>
            <Button size="xs" variant="ghost" className="mt-2" onClick={() => openRoute('settings')}>설정 열기</Button>
          </section>
        </aside>
      </div>
    </div>
  );
}

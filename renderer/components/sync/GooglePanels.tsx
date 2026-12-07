/**
 * Google provider 패널 (GOAL-6-3). Gmail 본문은 평문으로만 렌더링하고 후보는 검토용으로만 표시한다.
 * 자동 할 일/일정 생성, 메일 발송/삭제, Drive 업로드는 제공하지 않는다.
 */
import { useCallback, useEffect, useState } from 'react';
import { Mail, FolderOpen, CalendarDays, Download, ShieldCheck, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

function err(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function GmailPanel({ accountId }: { accountId: string }) {
  const api = window.studyhub?.sync;
  const [messages, setMessages] = useState<Array<{ externalId: string; title: string; payload: Record<string, unknown> }>>([]);
  const [filters, setFilters] = useState({ labelIds: '', query: '' });
  const [detail, setDetail] = useState<{ text: string; candidates: Array<{ id: string; kind: string; title: string; reason: string }> } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!api) return;
    try {
      const result = await api.gmailMessages(accountId);
      setMessages(result.items);
    } catch { setMessages([]); }
  }, [api, accountId]);
  useEffect(() => { void (async () => { await load(); })(); }, [load]);

  const open = async (messageId: string) => {
    if (!api) return;
    setBusy(true);
    try { setDetail(await api.gmailMessage(accountId, messageId)); }
    catch (e) { toast.error(err(e)); }
    finally { setBusy(false); }
  };

  return (
    <section className="mt-4 rounded-lg border border-[var(--sh-border)] p-3" aria-labelledby="gmail-panel-title">
      <h3 id="gmail-panel-title" className="flex items-center gap-1.5 text-xs font-semibold text-[var(--sh-text)]">
        <Mail className="size-3" aria-hidden="true" />Gmail 읽기 전용
      </h3>
      <p className="mt-1 text-[11px] text-[var(--sh-text-muted)]">라벨/검색 필터와 날짜 기준으로 메타데이터만 가져옵니다. 본문은 선택한 메시지만 온디맨드로 읽습니다.</p>
      <div className="mt-2 flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-[11px] text-[var(--sh-text-muted)]">검색어 (q)
          <Input value={filters.query} onChange={(e) => setFilters({ ...filters, query: e.target.value })} placeholder="예: after:2026/11/01" className="mt-1 h-8" />
        </label>
        <label className="w-40 text-[11px] text-[var(--sh-text-muted)]">라벨 (쉼표 구분)
          <Input value={filters.labelIds} onChange={(e) => setFilters({ ...filters, labelIds: e.target.value })} placeholder="INBOX,IMPORTANT" className="mt-1 h-8" />
        </label>
        <Button size="sm" variant="outline" onClick={() => {
          void api?.gmailFilters({
            accountId, query: filters.query,
            labelIds: filters.labelIds.split(',').map((v) => v.trim()).filter(Boolean),
          }).then(() => load()).catch((e) => toast.error(err(e)));
        }}>필터 적용</Button>
      </div>
      <ul className="mt-2 max-h-40 space-y-1 overflow-auto text-xs">
        {messages.map((m) => (
          <li key={m.externalId}>
            <button type="button" className="w-full truncate rounded px-2 py-1 text-left hover:bg-[var(--sh-surface-2)]"
              onClick={() => void open(String(m.payload.id ?? m.externalId))}>
              {String(m.payload.from ?? '')} · {m.title}
            </button>
          </li>
        ))}
        {messages.length === 0 && <li className="text-[11px] text-[var(--sh-text-faint)]">동기화된 메시지가 없습니다.</li>}
      </ul>
      {detail && (
        <div className="mt-2 rounded-md border border-[var(--sh-border)] p-2">
          <p className="text-[11px] font-semibold">선택한 메시지 본문 (안전한 평문)</p>
          <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words text-[11px] text-[var(--sh-text-muted)]">{detail.text || '(본문 없음)'}</pre>
          {detail.candidates.length > 0 && (
            <div className="mt-2">
              <p className="text-[11px] font-semibold">검토 필요 후보 {detail.candidates.length}건 — 자동 생성되지 않습니다</p>
              <ul className="mt-1 space-y-1">
                {detail.candidates.map((c) => (
                  <li key={c.id} className="rounded border border-[var(--sh-warn)]/40 px-2 py-1 text-[11px]">
                    <span className="rounded bg-[var(--sh-warn)]/10 px-1 text-[var(--sh-warn)]">{c.kind === 'task' ? '할 일 후보' : '일정 후보'}</span>
                    <span className="ml-1">{c.title}</span> — {c.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {busy && <p className="mt-1 text-[10px] text-[var(--sh-text-faint)]">불러오는 중…</p>}
        </div>
      )}
      <p className="mt-1 text-[10px] text-[var(--sh-text-faint)]">스크립트·원격 이미지는 렌더링하지 않습니다. 발송/삭제/메일함 수정 기능은 없습니다.</p>
    </section>
  );
}

export function DrivePanel({ accountId }: { accountId: string }) {
  const api = window.studyhub?.sync;
  const [folders, setFolders] = useState<Array<{ id: string; name: string; isFolder: boolean; size: number | null }>>([]);
  const [approved, setApproved] = useState<Array<{ folderId: string; name: string }>>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [usage, setUsage] = useState<{ files: number; bytes: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const browse = useCallback(async (folderId: string | null) => {
    if (!api) return;
    try {
      const result = await api.googleFolders(accountId, folderId);
      setFolders(result.items); setApproved(result.approved); setCurrent(folderId);
    } catch (e) { toast.error(err(e)); }
  }, [api, accountId]);
  useEffect(() => { void (async () => { await browse(null); })(); }, [browse]);
  useEffect(() => {
    if (!api) return;
    void api.driveStorageUsage(accountId).then(setUsage).catch(() => undefined);
  }, [api, accountId]);

  const download = async (file: { id: string; name: string; size: number | null }) => {
    if (!api || file.size === null) return;
    setBusy(true);
    try {
      await api.driveDownload({ accountId, fileId: file.id, name: file.name, size: file.size });
      setUsage(await api.driveStorageUsage(accountId));
      toast.success(`${file.name} 다운로드 완료 — 색인/추출을 시작합니다.`);
    } catch (e) { toast.error(err(e)); }
    finally { setBusy(false); }
  };

  return (
    <section className="mt-4 rounded-lg border border-[var(--sh-border)] p-3" aria-labelledby="gdrive-panel-title">
      <h3 id="gdrive-panel-title" className="flex items-center gap-1.5 text-xs font-semibold text-[var(--sh-text)]">
        <FolderOpen className="size-3" aria-hidden="true" />Google Drive 폴더·파일 (읽기 전용)
      </h3>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="xs" variant="outline" onClick={() => void browse(null)}>내 드라이브 루트</Button>
        {current && <Button size="xs" variant="ghost" onClick={() => void browse(null)}>루트로</Button>}
      </div>
      {approved.length > 0 && <p className="mt-2 text-[11px] text-[var(--sh-text-muted)]">승인 폴더: {approved.map((a) => a.name).join(', ')}</p>}
      <p className="mt-1 text-[11px] text-[var(--sh-text-muted)]" role="status">
        앱 전용 저장 사용량: {usage ? `${usage.files}개 · ${(usage.bytes / 1024 / 1024).toFixed(2)}MB` : '확인 중…'}
      </p>
      <ul className="mt-2 max-h-40 space-y-1 overflow-auto text-xs">
        {folders.map((f) => (
          <li key={f.id} className="flex items-center gap-2 rounded border border-[var(--sh-border)] px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
            <span className="text-[10px] text-[var(--sh-text-faint)]">{f.isFolder ? '폴더' : `${Math.round((f.size ?? 0) / 1024)}KB`}</span>
            {f.isFolder ? (
              <Button size="xs" variant="outline" onClick={() => void browse(f.id)}>열기</Button>
            ) : (
              <>
                <Button size="xs" variant="outline" onClick={() => void api?.approveGoogleFolder(accountId, current ?? 'root', current ?? '루트').then(() => browse(current))}>승인</Button>
                <Button size="xs" disabled={busy || f.size === null} onClick={() => void download(f)}><Download className="size-3" />다운로드</Button>
              </>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[10px] text-[var(--sh-text-faint)]">
        구글 네이티브 문서는 PDF/CSV로 내보내 색인합니다. 파일당 50MB, 승인된 폴더 계층의 Main 검증, 업로드/원격 수정 없음.
      </p>
    </section>
  );
}

export function CalendarPanel({ accountId, needsConsent, onConsent }: {
  accountId: string; needsConsent: boolean; onConsent: () => void;
}) {
  const api = window.studyhub?.sync;
  const [calendars, setCalendars] = useState<Array<{ id: string; name: string; primary: boolean }>>([]);
  const [selected, setSelected] = useState<Array<{ calendarId: string; name: string }>>([]);
  const [form, setForm] = useState({ calendarId: '', title: '', startAt: '', allDay: false });

  const load = useCallback(async () => {
    if (!api) return;
    try {
      const result = await api.googleCalendars(accountId);
      setCalendars(result.items); setSelected(result.selected);
      if (!form.calendarId) setForm((f) => ({ ...f, calendarId: result.items.find((c) => c.primary)?.id ?? result.items[0]?.id ?? '' }));
    } catch { setCalendars([]); }
  }, [api, accountId, form.calendarId]);
  useEffect(() => { void (async () => { await load(); })(); }, [load]);

  return (
    <section className="mt-4 rounded-lg border border-[var(--sh-border)] p-3" aria-labelledby="gcal-panel-title">
      <h3 id="gcal-panel-title" className="flex items-center gap-1.5 text-xs font-semibold text-[var(--sh-text)]">
        <CalendarDays className="size-3" aria-hidden="true" />Google Calendar (복수 선택)
      </h3>
      <ul className="mt-2 max-h-32 space-y-1 overflow-auto text-xs">
        {calendars.map((c) => {
          const active = selected.some((s) => s.calendarId === c.id);
          return (
            <li key={c.id} className="flex items-center gap-2 rounded border border-[var(--sh-border)] px-2 py-1.5">
              <span className="min-w-0 flex-1 truncate">{c.name}{c.primary ? ' (기본)' : ''}</span>
              <Button size="xs" variant={active ? 'outline' : 'default'} onClick={() => {
                const action = active ? api?.removeGoogleCalendar(accountId, c.id) : api?.selectGoogleCalendar(accountId, c.id, c.name);
                void action?.then(() => load());
              }}>{active ? '선택 해제' : '선택'}</Button>
            </li>
          );
        })}
      </ul>
      <p className="mt-1 text-[10px] text-[var(--sh-text-faint)]">선택한 캘린더만 증분 가져오며, 종일·반복·시간대 정보를 보존하고 기존 캘린더 화면과 충돌 해결을 사용합니다.</p>
      {needsConsent ? (
        <Button size="xs" className="mt-2" onClick={onConsent}><ShieldCheck className="size-3" />캘린더 쓰기 권한에 동의</Button>
      ) : (
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 text-[11px] text-[var(--sh-text-muted)]">캘린더
            <Input value={form.calendarId} onChange={(e) => setForm({ ...form, calendarId: e.target.value })} className="mt-1 h-8" />
          </label>
          <label className="min-w-0 flex-1 text-[11px] text-[var(--sh-text-muted)]">제목
            <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-1 h-8" />
          </label>
          <label className="w-52 text-[11px] text-[var(--sh-text-muted)]">시작 (datetime-local)
            <Input type="datetime-local" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} className="mt-1 h-8" />
          </label>
          <Button size="sm" disabled={!form.calendarId || !form.title || !form.startAt} onClick={() => {
            void api?.addGoogleEvent({
              accountId, calendarId: form.calendarId, title: form.title,
              startAt: new Date(form.startAt).toISOString(), allDay: form.allDay,
            }).then(() => { toast.success('Google Calendar에 일정을 추가했습니다.'); setForm({ ...form, title: '', startAt: '' }); })
              .catch((e) => toast.error(err(e)));
          }}>캘린더에 추가</Button>
        </div>
      )}
      <p className="mt-1 flex items-center gap-1 text-[10px] text-[var(--sh-warn)]">
        <AlertTriangle className="size-3" />원격 생성은 별도 동의 후 위 명시적 버튼을 누를 때만 수행되며 자동 수정/삭제는 없습니다.
      </p>
    </section>
  );
}

/**
 * AI 채팅/설정 화면 (GOAL-7-1). 스트리밍·취소·세션·모델 선택·로컬 전용·원격 동의 제공.
 * RAG/도구 호출은 아직 구현하지 않는다.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Bot, Plus, Trash2, Send, Square, Settings2, MessageSquare, RefreshCw, PanelLeftClose, PanelLeftOpen, Paperclip, Search, ChevronDown,
} from 'lucide-react';
import { toast } from 'sonner';
import { LearningAIPanel } from './LearningAIPanel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { renderMarkdown } from '@/lib/markdown';
import { useWorkspace } from '@/lib/workspace';
import { cn } from '@/lib/utils';
import type {
  AIProviderConfig, AIModel, ChatMessage, ChatSession, ChatStreamEvent,
} from '../../shared/ai';
import { AI_PROVIDER_LABELS } from '../../shared/ai';
import type { RagStatus, RagCitation } from '../../shared/rag';
import type { ToolDefinition, ApprovalRequest, ToolResult, AgentResult } from '../../shared/agent';

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function AIScreen() {
  const api = window.studyhub?.ai;
  const settings = window.studyhub?.settings;
  const { openRoute } = useWorkspace();
  const [tab, setTab] = useState<'chat' | 'study' | 'providers'>('chat');
  const [providers, setProviders] = useState<AIProviderConfig[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [stream, setStream] = useState('');
  const [reasoning, setReasoning] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [lastLatency, setLastLatency] = useState<number | null>(null);
  const [localOnly, setLocalOnly] = useState(true);
  const [consentRemote, setConsentRemote] = useState(false);
  const [sessionTitle, setSessionTitle] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [sessionSettingsOpen, setSessionSettingsOpen] = useState(false);
  const [modelId, setModelId] = useState('');
  const [models, setModels] = useState<AIModel[]>([]);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [modelQuery, setModelQuery] = useState('');
  const [useRag, setUseRag] = useState(false);
  const [ragStatus, setRagStatus] = useState<RagStatus | null>(null);
  const [ragSources, setRagSources] = useState<Array<{ kind: 'document' | 'note'; id: string; title: string; chunks: number }>>([]);
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [attachmentsOpen, setAttachmentsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [agentMode, setAgentMode] = useState(false);
  const [agentTools, setAgentTools] = useState<ToolDefinition[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [toolResults, setToolResults] = useState<ToolResult[]>([]);
  const [agentResult, setAgentResult] = useState<AgentResult | null>(null);
  const [undoContracts, setUndoContracts] = useState<import('../../shared/agent').UndoContract[]>([]);
  const [agentBusy, setAgentBusy] = useState(false);

  useEffect(() => {
    if (!api || !sessionId) return;
    let active = true;
    void api.agentUndoList(sessionId)
      .then((result) => { if (active) setUndoContracts(result.items); })
      .catch(() => { if (active) setUndoContracts([]); });
    return () => { active = false; };
  }, [api, sessionId]);

  const reload = useCallback(async () => {
    if (!api) return;
    try {
      const [p, s, rs, src, tools, pending] = await Promise.all([
        api.listProviders(), api.listSessions(), api.ragStatus(), api.ragSources(), api.agentTools(), api.agentPending(),
      ]);
      setProviders(p.items);
      setSessions(s.items);
      setRagStatus(rs);
      setRagSources(src.items);
      setAgentTools(tools.items);
      setApprovals(pending.items.filter((a) => a.status === 'pending' || a.status === 'approved'));
      setError('');
    } catch (e) { setError(errorText(e)); }
  }, [api]);

  useEffect(() => { void (async () => { await reload(); })(); }, [reload]);
  useEffect(() => {
    if (!settings) return;
    void settings.getAll().then((all) => {
      setLocalOnly(all.aiLocalOnly);
    }).catch(() => undefined);
  }, [settings]);

  const loadMessages = useCallback(async (id: string) => {
    if (!api) return;
    try { setMessages((await api.listMessages(id)).items); }
    catch (e) { setError(errorText(e)); }
  }, [api]);

  useEffect(() => {
    void (async () => {
      if (!api || !sessionId) { setMessages([]); return; }
      await loadMessages(sessionId);
    })();
    if (!api || !sessionId) return;
    return api.onProgress(sessionId, (event: ChatStreamEvent) => {
      if (event.type === 'delta') setStream((s) => s + event.text);
      else if (event.type === 'reasoning') setReasoning((s) => s + event.text);
      else if (event.type === 'status') setStatus(event.status);
      else if (event.type === 'error') setError(event.message);
      else if (event.type === 'agent') {
        const e = event.event;
        if (e.type === 'approval') setApprovals((prev) => [...prev.filter((a) => a.id !== e.request.id), e.request]);
        else if (e.type === 'tool') setToolResults((prev) => [...prev, e.result]);
        else if (e.type === 'error') setError(e.message);
      }
      else if (event.type === 'message') {
        setLastLatency(event.message.latencyMs);
        setStream(''); setReasoning('');
        void loadMessages(sessionId);
      }
    });
  }, [api, sessionId, loadMessages]);

  const openCitation = (citation: RagCitation) => {
    if (citation.sourceKind === 'document') {
      openRoute('documents');
      window.setTimeout(() => window.dispatchEvent(new CustomEvent('studyhub:open-document', {
        detail: { fileId: Number(citation.sourceId), ordinal: citation.ordinal ?? 1 },
      })), 250);
    } else {
      openRoute('notes');
      window.setTimeout(() => window.dispatchEvent(new CustomEvent('studyhub:open-note', { detail: { id: citation.sourceId } })), 250);
    }
  };

  const selectSession = (session: ChatSession) => {
    setSessionId(session.id);
    setSessionTitle(session.title);
    setSystemPrompt(session.systemPrompt);
    setSessionSettingsOpen(false);
  };

  const saveSessionSettings = async () => {
    if (!api || !sessionId) return;
    try {
      await api.renameSession(sessionId, sessionTitle.trim() || '새 대화');
      await api.setSystemPrompt(sessionId, systemPrompt);
      await reload();
      toast.success('대화 설정을 저장했습니다.');
    } catch (e) { setError(errorText(e)); }
  };

  const createSession = async () => {
    if (!api) return;
    try {
      const created = await api.createSession({ title: '새 대화' });
      selectSession(created.session);
      setMessages([]);
      await reload();
    } catch (e) { setError(errorText(e)); }
  };

  const send = async () => {
    if (!api || !input.trim()) return;
    let target = sessionId;
    if (!target) {
      try {
        const created = await api.createSession({ title: input.trim().slice(0, 40) });
        target = created.session.id;
        setSessionId(target);
        await reload();
      } catch (e) { setError(errorText(e)); return; }
    }
    const text = input.trim();
    setStream(''); setReasoning(''); setError(''); setInput('');
    try {
      if (agentMode) {
        setAgentBusy(true); setToolResults([]);
        const result = await api.agentStart({ sessionId: target, prompt: text, consentRemote });
        setAgentResult(result);
        setUndoContracts((prev) => [...prev.filter((u) => !result.undoContracts.some((n) => n.token === u.token)), ...result.undoContracts]);
        setStream(result.text);
        if (result.stopped === 'denied' || result.stopped === 'cancelled') toast.info(`에이전트 실행이 ${result.stopped === 'denied' ? '거부' : '취소'}되었습니다.`);
      } else {
        const result = await api.sendChat({
          sessionId: target, text, consentRemote,
          modelId: modelId || null,
          useRag, sourceIds: selectedSources.length ? selectedSources : undefined,
        });
        setLastLatency(result.message.latencyMs);
      }
    } catch (e) { setError(errorText(e)); }
    finally { setAgentBusy(false); }
  };

  const loadModels = async (id: string) => {
    if (!api) return;
    try {
      const result = await api.listModels(id);
      setModels(result.items);
      toast.success(`모델 ${result.items.length}개를 불러왔습니다.`);
    } catch (e) { setError(errorText(e)); }
  };

  const selectedProvider = providers.find((p) => p.id === sessions.find((s) => s.id === sessionId)?.providerId) ?? providers[0];

  return (
    <div className="flex h-full min-h-0 flex-col bg-[var(--sh-bg)] text-[var(--sh-text)]">
      <header className="flex shrink-0 items-center gap-3 border-b border-[var(--sh-border)] px-5 py-3">
        <Bot className="size-5 text-[var(--sh-accent)]" aria-hidden="true" />
        <h1 className="text-base font-bold">AI 어시스턴트</h1>
        <nav className="ml-3 flex gap-1" aria-label="AI 섹션">
          <Button size="xs" variant={tab === 'chat' ? 'default' : 'ghost'} onClick={() => setTab('chat')}>채팅</Button>
          <Button size="xs" variant={tab === 'study' ? 'default' : 'ghost'} onClick={() => setTab('study')}>학습 AI</Button>
          <Button size="xs" variant={tab === 'providers' ? 'default' : 'ghost'} onClick={() => setTab('providers')}>provider 설정</Button>
        </nav>
        <span className={cn('ml-auto rounded-full px-2 py-0.5 text-[10px]',
          localOnly ? 'bg-[var(--sh-ok)]/10 text-[var(--sh-ok)]' : 'bg-[var(--sh-warn)]/10 text-[var(--sh-warn)]')}
          role="status">
          {localOnly ? '로컬 전용' : '원격 허용'}
        </span>
      </header>

      {error && <p role="alert" className="shrink-0 border-b border-[var(--sh-danger)]/30 bg-[var(--sh-danger)]/10 px-4 py-1.5 text-xs text-[var(--sh-danger-text)]">{error}</p>}

      {tab === 'chat' ? (
        <div className="flex min-h-0 flex-1">
          <aside className={cn('flex shrink-0 flex-col border-r border-[var(--sh-border)] transition-[width]', sidebarCollapsed ? 'w-12' : 'w-44')}>
            <div className="flex gap-1 p-2">
              <Button size="xs" className={cn('min-w-0', sidebarCollapsed ? 'w-full px-0' : 'flex-1')} aria-label="새 대화" onClick={() => void createSession()}>
                <Plus className="size-3" />{!sidebarCollapsed && '새 대화'}
              </Button>
              <Button size="xs" variant="ghost" className="px-1" aria-label={sidebarCollapsed ? '대화 목록 펼치기' : '대화 목록 접기'}
                onClick={() => setSidebarCollapsed((v) => !v)}>
                {sidebarCollapsed ? <PanelLeftOpen className="size-3.5" /> : <PanelLeftClose className="size-3.5" />}
              </Button>
            </div>
            <ul className="min-h-0 flex-1 overflow-auto px-2 text-xs" aria-label="AI 대화 목록">
              {sessions.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => selectSession(s)}
                    className={cn('mb-1 flex w-full items-center gap-1 rounded-md px-2 py-1.5 text-left',
                      sessionId === s.id ? 'bg-[var(--sh-accent-solid)] text-[var(--sh-on-accent)]' : 'hover:bg-[var(--sh-surface-2)]')}>
                    <MessageSquare className="size-3 shrink-0" aria-hidden="true" />
                    {!sidebarCollapsed && <span className="min-w-0 flex-1 truncate">{s.title}</span>}
                    <span role="button" aria-label={`${s.title} 삭제`} tabIndex={0}
                      onClick={(e) => { e.stopPropagation(); void api?.deleteSession(s.id).then(() => { if (sessionId === s.id) setSessionId(null); return reload(); }); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.click(); }}>
                      <Trash2 className="size-3" />
                    </span>
                  </button>
                </li>
              ))}
              {sessions.length === 0 && <li className="px-2 py-3 text-[var(--sh-text-faint)]">대화 없음</li>}
            </ul>
          </aside>

          <section className="flex min-w-0 flex-1 flex-col" aria-label="AI 채팅">
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--sh-border)] px-3 py-2 text-xs">
              <span className="text-[var(--sh-text-muted)]">{selectedProvider ? AI_PROVIDER_LABELS[selectedProvider.type] : '공급자 미선택'}</span>
              <span aria-hidden="true">·</span>
              <span className="text-[var(--sh-text-muted)]">{modelId || '기본 모델'}</span>
              {sessionId && <Button size="xs" variant="ghost" onClick={() => setSessionSettingsOpen((v) => !v)}>대화 설정</Button>}
              <div className="ml-auto flex items-center gap-2">
                {lastLatency !== null && <span className="text-[var(--sh-text-faint)]">응답 {lastLatency}ms</span>}
                <span className="text-[var(--sh-text-faint)]" role="status">{status || '준비'}</span>
              </div>
            </div>
            {sessionSettingsOpen && sessionId && (
              <div className="shrink-0 space-y-2 border-b border-[var(--sh-border)] bg-[var(--sh-surface)]/60 px-3 py-2">
                <label className="block text-xs text-[var(--sh-text-muted)]">대화 제목
                  <Input value={sessionTitle} onChange={(e) => setSessionTitle(e.target.value)} className="mt-1 h-8" />
                </label>
                <label className="block text-xs text-[var(--sh-text-muted)]">시스템 프롬프트 (모든 요청에 앞서 전달)
                  <textarea aria-label="시스템 프롬프트" value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)}
                    className="mt-1 min-h-16 w-full resize-none rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] p-2 text-sm outline-none" />
                </label>
                <div className="flex gap-2">
                  <Button size="xs" onClick={() => void saveSessionSettings()}>저장</Button>
                  <Button size="xs" variant="ghost" onClick={() => setSessionSettingsOpen(false)}>닫기</Button>
                </div>
              </div>
            )}

            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-4 py-5" role="log" aria-live="polite">
              {messages.map((m) => (
                <article key={m.id} className={cn('min-w-0 shrink-0 wrap-break-word text-sm',
                  m.role === 'user' ? 'w-fit max-w-[min(90%,64ch)] self-end rounded-xl bg-[var(--sh-surface-2)] px-4 py-3' : 'w-full max-w-[72ch] self-center px-2 py-2')}>
                  <p className="mb-1 text-[10px] uppercase tracking-wide text-[var(--sh-text-faint)]">
                    {m.role === 'user' ? '나' : 'AI'}{m.latencyMs !== null ? ` · ${m.latencyMs}ms` : ''}
                  </p>
                  {m.reasoning && <details className="mb-2 text-xs text-[var(--sh-text-muted)]"><summary>추론 과정</summary><pre className="whitespace-pre-wrap">{m.reasoning}</pre></details>}
                  <div className="space-y-1 text-[13px] leading-relaxed">{renderMarkdown(m.content)}</div>
                  {m.usage && (m.usage.promptTokens !== null || m.usage.completionTokens !== null) && (
                    <p className="mt-2 text-[10px] text-[var(--sh-text-faint)]">
                      토큰 {m.usage.promptTokens ?? '-'} / {m.usage.completionTokens ?? '-'}
                      {m.usage.cost !== null ? ` · 비용 ${m.usage.cost}` : ''}
                    </p>
                  )}
                  {m.citations && m.citations.length > 0 && (
                    <div className="mt-2 border-t border-[var(--sh-border)] pt-2">
                      <p className="text-[10px] font-semibold text-[var(--sh-text-faint)]">출처 {m.citations.length}건</p>
                      <ul className="mt-1 space-y-1">
                        {m.citations.map((c) => (
                          <li key={c.id}>
                            <button type="button" onClick={() => openCitation(c)}
                              className="w-full rounded border border-[var(--sh-border)] px-2 py-1 text-left text-[11px] hover:bg-[var(--sh-surface-2)]">
                              <span className="font-semibold text-[var(--sh-accent)]">{c.id}</span> {c.title} · {c.location || '위치 정보 없음'}
                              <span className="mt-0.5 block truncate text-[var(--sh-text-faint)]">{c.excerpt}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {useRag && m.role === 'assistant' && (!m.citations || m.citations.length === 0) && (
                    <p className="mt-2 text-[10px] text-[var(--sh-warn)]">근거가 부족하거나 인용이 확인되지 않았습니다.</p>
                  )}
                </article>
              ))}
              {(stream || reasoning) && (
                <article className="w-full max-w-[72ch] shrink-0 self-center wrap-break-word px-2 py-2 text-sm" aria-live="polite">
                  {reasoning && <details className="mb-2 text-xs text-[var(--sh-text-muted)]"><summary>추론 과정</summary><pre className="whitespace-pre-wrap">{reasoning}</pre></details>}
                  <div className="space-y-1 text-[13px] leading-relaxed">{renderMarkdown(stream)}</div>
                </article>
              )}
              {messages.length === 0 && !stream && (
                <p className="m-auto text-center text-2xl font-semibold tracking-tight">무엇을 공부할까요?</p>
              )}
            </div>

            {(agentMode || toolResults.length > 0 || approvals.length > 0 || undoContracts.length > 0) && (
              <div className="max-h-52 shrink-0 space-y-2 overflow-auto border-t border-[var(--sh-border)] bg-[var(--sh-surface)]/50 px-3 py-2">
                <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold text-[var(--sh-text-faint)]">
                  <span>프로덕션 도구 {toolResults.length}건 {agentResult ? `· ${agentResult.stopped}` : agentBusy ? '· 실행 중' : ''}</span>
                  {agentResult && (
                    <span aria-label="예산 사용량">
                      · 토큰 {agentResult.budget.tokensUsed}/{agentResult.budget.tokenLimit}
                      {agentResult.budget.costLimit !== null && ` · 비용 ${agentResult.budget.cost ?? 0}/${agentResult.budget.costLimit}`}
                    </span>
                  )}
                </div>
                {agentTools.map((tool) => (
                  <p key={tool.name} className="text-[10px] text-[var(--sh-text-faint)]">
                    · {tool.name} ({tool.risk}) — {tool.description}
                  </p>
                ))}
                {toolResults.map((result) => (
                  <div key={result.callId} className={cn('rounded border px-2 py-1 text-[11px]',
                    result.ok ? 'border-[var(--sh-ok)]/40' : 'border-[var(--sh-danger)]/40 text-[var(--sh-danger-text)]')}>
                    <span className="font-semibold">{result.tool}</span> · {result.risk} · {result.durationMs}ms · {result.ok ? `성공${result.verification === 'verified' ? '(재확인)' : '(미확인)'}` : result.error?.message}
                    <span className="mt-0.5 block text-[10px] text-[var(--sh-text-faint)]">인자: {JSON.stringify(result.arguments)}</span>
                    {result.affected && result.affected.length > 0 && (
                      <span className="mt-0.5 block text-[10px] text-[var(--sh-text-faint)]">영향: {result.affected.map((a) => `${a.kind}:${a.id}${a.label ? `(${a.label})` : ''}`).join(', ')}</span>
                    )}
                    {result.data && <pre className="mt-0.5 max-h-24 overflow-auto whitespace-pre-wrap text-[var(--sh-text-muted)]">{JSON.stringify(result.data)}</pre>}
                  </div>
                ))}
                {undoContracts.map((undo) => (
                  <div key={undo.token} className="flex items-center justify-between gap-2 rounded border border-[var(--sh-accent)]/40 px-2 py-1 text-[11px]">
                    <span className="min-w-0 truncate text-[var(--sh-text-muted)]" title={undo.description}>
                      되돌리기 · {undo.tool} · {undo.target}
                    </span>
                    <Button size="xs" variant="outline" onClick={() => void api?.agentUndo(sessionId ?? '', undo.token)
                      .then(() => { setUndoContracts((prev) => prev.filter((u) => u.token !== undo.token)); toast.success('이전 상태로 되돌렸습니다.'); })
                      .catch((e) => toast.error(errorText(e)))}>되돌리기</Button>
                  </div>
                ))}
                {approvals.map((approval) => (
                  <div key={approval.id} role="dialog" aria-label="도구 승인 요청"
                    className="rounded-md border border-[var(--sh-warn)]/50 bg-[var(--sh-warn)]/5 p-2 text-xs">
                    <p className="font-semibold text-[var(--sh-warn)]">승인 필요 · {approval.risk} · {approval.tool}</p>
                    <p className="mt-1 text-[var(--sh-text-muted)]">{approval.description}</p>
                    <p className="mt-1 text-[10px] text-[var(--sh-text-faint)]">대상: {approval.target}</p>
                    {approval.affected && approval.affected.length > 0 && (
                      <p className="mt-1 text-[10px] text-[var(--sh-text-faint)]">영향 레코드: {approval.affected.map((a) => `${a.kind}:${a.id}${a.label ? `(${a.label})` : ''}`).join(', ')}</p>
                    )}
                    <p className="mt-1 break-all font-mono text-[10px] text-[var(--sh-text-faint)]">{approval.argumentsHash}</p>
                    <div className="mt-2 flex gap-2">
                      <Button size="xs" onClick={() => void api?.agentApprove(approval.id, approval.sessionId).then(reload)}>승인</Button>
                      <Button size="xs" variant="outline" onClick={() => void api?.agentDeny(approval.id, approval.sessionId).then(reload)}>거부</Button>
                      <Button size="xs" variant="ghost" onClick={() => void api?.agentCancel(approval.sessionId).then(reload)}>실행 취소</Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="relative shrink-0 p-3 pb-4">
              {modelPickerOpen && (
                <div role="listbox" aria-label="모델 선택" className="absolute bottom-full left-3 right-3 z-20 mb-2 max-h-72 overflow-auto rounded-xl border border-[var(--sh-border-strong)] bg-[var(--sh-overlay)] p-2 shadow-lg">
                  <label className="flex items-center gap-2 rounded-md border border-[var(--sh-border)] px-2">
                    <Search className="size-3.5 text-[var(--sh-text-faint)]" aria-hidden="true" />
                    <input aria-label="모델 검색" value={modelQuery} onChange={(e) => setModelQuery(e.target.value)}
                      placeholder="모델 또는 공급자 검색" className="h-8 w-full bg-transparent text-xs outline-none" />
                  </label>
                  {providers.filter((p) => `${p.label} ${p.type}`.toLowerCase().includes(modelQuery.toLowerCase())).map((p) => (
                    <div key={p.id} className="mt-2">
                      <h4 className="px-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--sh-text-faint)]">{p.label} · {p.type}</h4>
                      {Array.from(new Set([
                        ...p.manualModelIds,
                        ...(selectedProvider?.id === p.id ? models.map((m) => m.id) : []),
                      ])).filter((id) => id.toLowerCase().includes(modelQuery.toLowerCase())).map((id) => (
                        <button key={id} type="button" role="option" aria-selected={modelId === id}
                          onClick={() => { setModelId(id); setModelPickerOpen(false); }}
                          className={cn('mt-0.5 w-full rounded-md px-2 py-1 text-left text-xs',
                            modelId === id ? 'bg-[var(--sh-accent-solid)] text-[var(--sh-on-accent)]' : 'hover:bg-[var(--sh-surface-2)]')}>
                          {id}
                        </button>
                      ))}
                    </div>
                  ))}
                  <Button size="xs" variant="ghost" className="mt-2" onClick={() => { setModelId(''); setModelPickerOpen(false); }}>기본 모델 사용</Button>
                </div>
              )}
              {attachmentsOpen && (
                <div className="absolute bottom-full right-3 z-20 mb-2 max-h-56 w-72 overflow-auto rounded-xl border border-[var(--sh-border-strong)] bg-[var(--sh-overlay)] p-2 shadow-lg">
                  <p className="text-[10px] text-[var(--sh-text-faint)]">답변에 사용할 문서·노트 근거</p>
                  {ragSources.length === 0 && <p className="mt-2 text-xs text-[var(--sh-text-faint)]">색인된 출처가 없습니다.</p>}
                  {ragSources.map((s) => {
                    const key = `${s.kind}:${s.id}`;
                    return (
                      <label key={key} className="mt-1 flex items-center gap-2 text-[11px]">
                        <input type="checkbox" checked={selectedSources.includes(key)} onChange={(e) => setSelectedSources((prev) =>
                          e.target.checked ? [...prev, key] : prev.filter((v) => v !== key))} />
                        <span className="min-w-0 flex-1 truncate">{s.title}</span>
                        <span className="text-[var(--sh-text-faint)]">{s.chunks}</span>
                      </label>
                    );
                  })}
                </div>
              )}
              {!localOnly && (
                <label className="mx-auto mb-2 flex max-w-3xl items-center gap-2 text-xs text-[var(--sh-warn)]">
                  <input type="checkbox" checked={consentRemote} onChange={(e) => setConsentRemote(e.target.checked)} />
                  민감한 대화 내용을 로컬 밖(원격/LAN) AI로 전송하는 데 동의합니다
                </label>
              )}
              <div className="mx-auto max-w-3xl rounded-xl border border-[var(--sh-border-strong)] bg-[var(--sh-overlay)] p-2 shadow-lg">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <Button size="xs" variant="ghost" aria-label="모델 선택" onClick={() => setModelPickerOpen((v) => !v)}>
                    <Bot className="size-3" />{modelId || '기본 모델'}<ChevronDown className="size-3" />
                  </Button>
                  {selectedProvider && <Button size="xs" variant="ghost" aria-label="모델 목록 새로고침" onClick={() => void loadModels(selectedProvider.id)}>
                    <RefreshCw className="size-3" />
                  </Button>}
                  <label className="flex items-center gap-1 text-[var(--sh-text-muted)]" title="인덱싱된 문서/노트를 근거로 답변합니다">
                    <input type="checkbox" checked={useRag} onChange={(e) => setUseRag(e.target.checked)} />근거 사용
                    {ragStatus && <span className="text-[var(--sh-text-faint)]">({ragStatus.chunks})</span>}
                  </label>
                  <Button size="xs" variant="ghost" aria-label="근거 첨부" onClick={() => setAttachmentsOpen((v) => !v)}>
                    <Paperclip className="size-3" />근거 {selectedSources.length || ''}
                  </Button>
                  <label className="flex items-center gap-1 text-[var(--sh-accent)]">
                    <input type="checkbox" checked={agentMode} onChange={(e) => { setAgentMode(e.target.checked); setAgentResult(null); setToolResults([]); }} />에이전트
                  </label>
                </div>
                <textarea aria-label="AI 메시지 입력" value={input} onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
                  placeholder="메시지 입력…"
                  className="mt-2 min-h-16 w-full resize-none bg-transparent p-1 text-sm outline-none placeholder:text-[var(--sh-text-faint)] focus-visible:ring-1 focus-visible:ring-[var(--sh-focus)]" />
                <div className="mt-1 flex justify-end gap-2">
                  <Button aria-label="전송" disabled={!input.trim()} onClick={() => void send()}><Send className="size-4" /></Button>
                  <Button variant="outline" aria-label="응답 취소" disabled={agentMode ? !agentBusy : status !== 'streaming' && status !== 'retrying'}
                    onClick={() => void (agentMode ? api?.agentCancel(sessionId ?? '') : api?.cancelChat(sessionId ?? ''))}><Square className="size-4" /></Button>
                </div>
              </div>
            </div>
          </section>
        </div>
      ) : tab === 'study' ? (
        <LearningAIPanel />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <Settings2 className="size-8 text-[var(--sh-text-faint)]" aria-hidden="true" />
          <p className="text-sm font-semibold">API 키·엔드포인트·고급 파라미터는 설정에서 관리합니다</p>
          <Button size="sm" onClick={() => openRoute('settings')}>설정으로 이동</Button>
        </div>
      )}
    </div>
  );
}

/** 학습 AI 패널 (GOAL-7-5) — 계획·문제·오답·이미지·다단계 워크플로를 한국어로 제공한다. */
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import type {
  ImageAnalysis, MistakeAnalysis, QuestionSet, StudyPlan, WorkflowResult, PlanAdjustment,
} from '../../shared/learning';
import type { ApprovalRequest, UndoContract, AgentResult } from '../../shared/agent';

const WORKFLOW_LABELS = {
  'weekly-plan': '주간 학습 계획',
  'exam-prep': '시험 대비',
  'weak-topic-review': '취약 개념 복습',
} as const;

const CATEGORY_LABELS = {
  conceptual: '개념 오류', careless: '부주의', 'time-management': '시간 관리',
  memorization: '암기 부족', unknown: '미분류',
} as const;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 300) : String(error);
}

export function LearningAIPanel() {
  const api = window.studyhub?.ai;
  const [tab, setTab] = useState<'workflow' | 'questions' | 'mistakes' | 'image'>('workflow');
  const [query, setQuery] = useState('');
  const [days, setDays] = useState(7);
  const [kind, setKind] = useState<'multiple-choice' | 'short-answer' | 'descriptive'>('multiple-choice');
  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium');
  const [count, setCount] = useState(5);
  const [plan, setPlan] = useState<StudyPlan | null>(null);
  const [questions, setQuestions] = useState<QuestionSet | null>(null);
  const [analysis, setAnalysis] = useState<MistakeAnalysis | null>(null);
  const [image, setImage] = useState<ImageAnalysis | null>(null);
  const [workflow, setWorkflow] = useState<WorkflowResult | null>(null);
  const [events, setEvents] = useState<Array<{ type: string; detail?: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [confirmPlan, setConfirmPlan] = useState<string | null>(null);
  const [confirmQuestion, setConfirmQuestion] = useState<string | null>(null);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [undoContracts, setUndoContracts] = useState<UndoContract[]>([]);
  const [adjustments, setAdjustments] = useState<Record<string, PlanAdjustment>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!api?.onLearningEvent) return;
    return api.onLearningEvent((event) => {
      setEvents((prev) => [...prev.slice(-40), event]);
      if (event.type === 'workflow') {
        setWorkflow((prev) => prev ? {
          ...prev,
          steps: prev.steps.map((step) => step.id === event.step.id ? event.step : step),
        } : prev);
      }
      if (event.type === 'result') setUndoContracts((prev) => [...prev, ...event.undoContracts]);
    });
  }, [api]);

  // 학습 작업도 기존 에이전트 승인 경로를 사용하므로 승인 카드를 표시한다.
  useEffect(() => {
    if (!api?.onProgress) return;
    return api.onProgress('learning', (event) => {
      if (event.type !== 'agent') return;
      const e = event.event;
      if (e.type === 'approval') setApprovals((prev) => [...prev.filter((a) => a.id !== e.request.id), e.request]);
      else if (e.type === 'tool') setEvents((prev) => [...prev.slice(-40), { type: '도구', detail: `${e.result.tool}: ${e.result.ok ? '성공' : '실패'}` }]);
    });
  }, [api]);

  const runWorkflow = async (workflowKind: WorkflowResult['kind']) => {
    if (!api) return;
    setBusy(true); setEvents([]);
    try {
      const result = await api.learningWorkflow({
        kind: workflowKind, query: query || undefined, days, consentRemote: false, sessionId: 'learning',
      });
      setWorkflow(result);
      if (result.plan) setPlan(result.plan);
      if (result.questions) setQuestions(result.questions);
      if (result.analysis) setAnalysis(result.analysis);
      if (result.stopped === 'cancelled') toast.info('워크플로가 취소되었습니다.');
      else if (result.stopped === 'error') toast.error(result.message);
    } catch (error) { toast.error(errorText(error)); }
    finally { setBusy(false); }
  };

  /** 모든 학습 쓰기는 Main의 도구 레지스트리/승인/되돌리기 경로를 통과한다. */
  const applyAdjustments = async () => {
    if (!api) return;
    setBusy(true);
    try { setPlan(await api.learningPlan({ sessionId: 'learning', days, adjustments })); }
    catch (error) { toast.error(errorText(error)); }
    finally { setBusy(false); }
  };

  const runApprovedTool = async (call: { id: string; name: string; arguments: Record<string, unknown> }): Promise<AgentResult | null> => {
    if (!api) return null;
    setBusy(true);
    try {
      const result = await api.learningExecuteTools([call], 'learning');
      setUndoContracts((prev) => [...prev.filter((u) => !result.undoContracts.some((n) => n.token === u.token)), ...result.undoContracts]);
      if (result.stopped === 'cancelled' || result.stopped === 'denied') toast.info('승인이 거부되거나 취소되었습니다.');
      else if (result.stopped === 'error') toast.error('도구 실행에 실패했습니다.');
      return result;
    } catch (error) { toast.error(errorText(error)); return null; }
    finally { setBusy(false); }
  };

  const generateQuestions = async () => {
    if (!api || !query.trim()) { toast.error('문제 생성 주제를 입력해 주세요.'); return; }
    setBusy(true);
    try {
      setQuestions(await api.learningQuestions({ query, kind, difficulty, count, consentRemote: false }));
    } catch (error) { toast.error(errorText(error)); }
    finally { setBusy(false); }
  };

  const addPlanTask = async (itemKey: string) => {
    if (!plan) return;
    const item = plan.days.flatMap((d) => d.items).find((i) => `${i.id}:${i.day}` === itemKey);
    if (!item) return;
    const result = await runApprovedTool({
      id: `plan-task-${item.id}`, name: 'tasks.create',
      arguments: { title: item.title, priority: item.priority, dueAt: `${item.day}T23:59:00` },
    });
    if (result?.stopped === 'done') {
      toast.success(`'${item.title}'을 할 일로 추가했습니다.`);
      setConfirmPlan(null);
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    }
  };

  const saveQuestionAsNote = async (questionId: string) => {
    if (!questions) return;
    const question = questions.questions.find((q) => q.id === questionId);
    if (!question) return;
    const body = [
      `유형: ${question.kind} · 난이도: ${question.difficulty}`,
      '', '**문제**', question.prompt,
      ...(question.options ?? []).map((o) => `- ${o.key}. ${o.text}`),
      '', '**정답**', question.answer, '', '**해설**', question.explanation,
      '', '**근거**', ...question.citations.map((c) => `- [${c.id}] ${c.title} · ${c.location}`),
    ].join('\n');
    const result = await runApprovedTool({
      id: `question-${question.id}`, name: 'notes.create',
      arguments: { title: `학습 문제 ${question.id}`, contentMd: body },
    });
    if (result?.stopped === 'done') {
      toast.success(`${question.id} 문제를 노트로 저장했습니다.`);
      setConfirmQuestion(null);
    }
  };

  const reviewMistake = async (mistakeId: string) => {
    const result = await runApprovedTool({
      id: `mistake-review-${mistakeId}`, name: 'mistakes.review',
      arguments: { id: mistakeId, wrongAgain: false },
    });
    if (result?.stopped === 'done') {
      toast.success('복습 기록을 갱신했습니다. 1/3/7/30일 주기는 유지됩니다.');
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    }
  };

  const exportQuestionsMarkdown = () => {
    if (!questions || questions.questions.length === 0) return;
    const body = [
      `# 학습 문제 (${questions.sourceQuery})`,
      `근거 ${questions.retrievedSources}건 · 검증 ${questions.verification}`,
      ...questions.questions.flatMap((q) => [
        '', `## ${q.id} · ${q.difficulty}`,
        q.prompt,
        ...(q.options ?? []).map((o) => `- ${o.key}. ${o.text}`),
        `**정답:** ${q.answer}`,
        `**해설:** ${q.explanation}`,
        `**근거:** ${q.citations.map((c) => `[${c.id}] ${c.title} ${c.location}`).join(', ')}`,
      ]),
    ].join('\n');
    const url = URL.createObjectURL(new Blob([body], { type: 'text/markdown;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url; anchor.download = 'studyhub-questions.md'; anchor.click();
    URL.revokeObjectURL(url);
    toast.success('문제를 Markdown으로 내보냈습니다.');
  };

  const analyzeSelectedImage = async (file: File) => {
    if (!api) return;
    setBusy(true); setImage(null);
    try {
      setImage(await api.learningImage({
        fileName: file.name, mime: file.type, size: file.size, consentRemote: false,
      }));
    } catch (error) { toast.error(errorText(error)); }
    finally { setBusy(false); }
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-5" aria-label="학습 AI">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="xs" variant={tab === 'workflow' ? 'default' : 'ghost'} onClick={() => setTab('workflow')}>워크플로·계획</Button>
        <Button size="xs" variant={tab === 'questions' ? 'default' : 'ghost'} onClick={() => setTab('questions')}>문제 생성</Button>
        <Button size="xs" variant={tab === 'mistakes' ? 'default' : 'ghost'} onClick={() => setTab('mistakes')}>오답 분석</Button>
        <Button size="xs" variant={tab === 'image' ? 'default' : 'ghost'} onClick={() => setTab('image')}>이미지 분석</Button>
      </div>

      {tab === 'workflow' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-[var(--sh-border)] bg-[var(--sh-surface)] p-3">
            <label className="flex flex-col gap-1 text-xs">주제/목표
              <input aria-label="학습 워크플로 주제" value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder="예: 선형대수 기말 대비" className="w-56 rounded-md border border-[var(--sh-border)] bg-[var(--sh-bg)] px-2 py-1.5 text-sm outline-none focus-visible:border-[var(--sh-focus)]" />
            </label>
            <label className="flex flex-col gap-1 text-xs">기간(일)
              <input aria-label="계획 기간" type="number" min={1} max={14} value={days} onChange={(e) => setDays(Number(e.target.value))}
                className="w-20 rounded-md border border-[var(--sh-border)] bg-[var(--sh-bg)] px-2 py-1.5 text-sm" />
            </label>
            {(Object.keys(WORKFLOW_LABELS) as Array<keyof typeof WORKFLOW_LABELS>).map((key) => (
              <Button key={key} size="xs" disabled={busy} onClick={() => void runWorkflow(key)}>{WORKFLOW_LABELS[key]}</Button>
            ))}
            <Button size="xs" variant="outline" disabled={!busy} onClick={() => void api?.learningCancel('learning')}>취소</Button>
          </div>

          {workflow && (
            <div className="rounded-lg border border-[var(--sh-border)] p-3 text-xs">
              <p className="font-semibold">진행 상태 · {workflow.stopped}</p>
              <ul className="mt-2 space-y-1" aria-label="워크플로 단계">
                {workflow.steps.map((step) => (
                  <li key={step.id}>· {step.title} — {step.status}{step.detail ? ` · ${step.detail}` : ''}</li>
                ))}
              </ul>
              <p className="mt-2 text-[var(--sh-text-muted)]">{workflow.message}</p>
            </div>
          )}

          {plan && (
            <div className="space-y-2" aria-label="학습 계획 결과">
              <div className="flex items-center gap-2">
                <p className="text-sm font-semibold">학습 계획 ({plan.range.from} ~ {plan.range.to})</p>
                <Button size="xs" variant="outline" disabled={busy} onClick={() => void applyAdjustments()}>조정 다시 계산</Button>
              </div>
              {plan.conflicts.map((conflict) => (
                <p key={`${conflict.day}-${conflict.kind}`} role="status" className="rounded border border-[var(--sh-warn)]/40 bg-[var(--sh-warn)]/5 px-2 py-1 text-xs text-[var(--sh-warn)]">
                  {conflict.day} · {conflict.message}
                </p>
              ))}
              {plan.days.map((day) => (
                <div key={day.day} className="rounded-lg border border-[var(--sh-border)] p-2 text-xs">
                  <p className="font-semibold">{day.day} · 총 {day.totalMinutes}분</p>
                  <ul className="mt-1 space-y-1">
                    {day.items.map((item) => {
                      const key = `${item.id}:${item.day}`;
                      const change = adjustments[item.id] ?? {};
                      return (
                        <li key={key} className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sh-border)]/50 py-1">
                          <span className="min-w-0 flex-1">
                            {item.title} · {change.minutes ?? item.minutes}분 · {item.reason}
                            {change.skip && <span className="ml-1 text-[var(--sh-warn)]">(제외 예정)</span>}
                          </span>
                          <span className="flex items-center gap-1">
                            <label className="sr-only" htmlFor={`minutes-${key}`}>분 조정</label>
                            <input id={`minutes-${key}`} aria-label={`${item.title} 소요 시간`} type="number" min={10} max={480}
                              value={change.minutes ?? item.minutes}
                              onChange={(e) => setAdjustments((prev) => ({ ...prev, [item.id]: { ...prev[item.id], minutes: Number(e.target.value) } }))}
                              className="w-16 rounded border border-[var(--sh-border)] bg-[var(--sh-bg)] px-1 text-xs" />
                            <select aria-label={`${item.title} 우선순위`} value={change.priority ?? item.priority}
                              onChange={(e) => setAdjustments((prev) => ({ ...prev, [item.id]: { ...prev[item.id], priority: e.target.value as PlanAdjustment['priority'] } }))}
                              className="rounded border border-[var(--sh-border)] bg-[var(--sh-bg)] px-1 text-xs">
                              <option value="high">높음</option><option value="normal">보통</option><option value="low">낮음</option>
                            </select>
                            <Button size="xs" variant="ghost" aria-label={`${item.title} 계획에서 제외`}
                              onClick={() => setAdjustments((prev) => ({ ...prev, [item.id]: { ...prev[item.id], skip: !prev[item.id]?.skip } }))}>
                              {change.skip ? '복원' : '제외'}
                            </Button>
                            {confirmPlan === key ? (
                              <>
                                <Button size="xs" onClick={() => void addPlanTask(key)}>확인 추가</Button>
                                <Button size="xs" variant="ghost" onClick={() => setConfirmPlan(null)}>취소</Button>
                              </>
                            ) : (
                              <Button size="xs" variant="outline" disabled={busy || change.skip} onClick={() => setConfirmPlan(key)}>할 일로 추가</Button>
                            )}
                          </span>
                        </li>
                      );
                    })}
                    {day.items.length === 0 && <li className="text-[var(--sh-text-faint)]">배정된 항목 없음</li>}
                  </ul>
                </div>
              ))}
              <ul className="text-[11px] text-[var(--sh-text-muted)]">
                {plan.decisions.slice(0, 10).map((decision) => <li key={`${decision.day}-${decision.message}`}>· {decision.message}</li>)}
              </ul>
            </div>
          )}
        </div>
      )}

      {tab === 'questions' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-[var(--sh-border)] bg-[var(--sh-surface)] p-3">
            <label className="flex flex-col gap-1 text-xs">자료 검색 주제
              <input aria-label="문제 생성 주제" value={query} onChange={(e) => setQuery(e.target.value)} className="w-56 rounded-md border border-[var(--sh-border)] bg-[var(--sh-bg)] px-2 py-1.5 text-sm" />
            </label>
            <label className="flex flex-col gap-1 text-xs">유형
              <select aria-label="문제 유형" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="rounded-md border border-[var(--sh-border)] bg-[var(--sh-bg)] px-2 py-1.5 text-sm">
                <option value="multiple-choice">객관식</option>
                <option value="short-answer">단답형</option>
                <option value="descriptive">서술형</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">난이도
              <select aria-label="문제 난이도" value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)} className="rounded-md border border-[var(--sh-border)] bg-[var(--sh-bg)] px-2 py-1.5 text-sm">
                <option value="easy">쉬움</option>
                <option value="medium">보통</option>
                <option value="hard">어려움</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs">개수
              <input aria-label="문제 개수" type="number" min={1} max={10} value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-16 rounded-md border border-[var(--sh-border)] bg-[var(--sh-bg)] px-2 py-1.5 text-sm" />
            </label>
            <Button size="xs" disabled={busy} onClick={() => void generateQuestions()}>문제 생성</Button>
          </div>
          {questions && (
            <div className="space-y-2" aria-label="생성된 문제">
              <div className="flex items-center gap-2">
                <p className="text-xs text-[var(--sh-text-muted)]">
                  근거 {questions.retrievedSources}건 · 검증 {questions.verification} · 기각 {questions.rejected}건
                </p>
                <Button size="xs" variant="outline" disabled={questions.questions.length === 0} onClick={exportQuestionsMarkdown}>MD로 내보내기</Button>
              </div>
              {questions.questions.map((question) => (
                <article key={question.id} className="rounded-lg border border-[var(--sh-border)] p-3 text-xs">
                  <p className="font-semibold">{question.id} · {question.difficulty} · 근거 검증 완료</p>
                  <p className="mt-1">{question.prompt}</p>
                  {question.options && <ul className="mt-1 space-y-0.5">{question.options.map((o) => <li key={o.key}>- {o.key}. {o.text}</li>)}</ul>}
                  <p className="mt-1"><span className="font-semibold">정답:</span> {question.answer}</p>
                  <p className="mt-1"><span className="font-semibold">해설:</span> {question.explanation}</p>
                  <ul className="mt-1 text-[var(--sh-text-faint)]">
                    {question.citations.map((c) => <li key={c.id}>[{c.id}] {c.title} · {c.location}</li>)}
                  </ul>
                  {confirmQuestion === question.id ? (
                    <div className="mt-2 flex gap-2">
                      <Button size="xs" onClick={() => void saveQuestionAsNote(question.id)}>확인 저장</Button>
                      <Button size="xs" variant="ghost" onClick={() => setConfirmQuestion(null)}>취소</Button>
                    </div>
                  ) : (
                    <Button size="xs" variant="outline" className="mt-2" onClick={() => setConfirmQuestion(question.id)}>노트로 저장</Button>
                  )}
                </article>
              ))}
              {questions.questions.length === 0 && <p role="status" className="text-xs text-[var(--sh-warn)]">검증된 근거가 없어 생성된 문제가 없습니다.</p>}
            </div>
          )}
        </div>
      )}

      {tab === 'mistakes' && (
        <div className="space-y-3">
          <Button size="xs" disabled={busy} onClick={() => {
            if (!api) return;
            void api.learningMistakes('learning').then(setAnalysis).catch((e) => toast.error(errorText(e)));
          }}>오답 분석 실행</Button>
          {analysis && (
            <div className="space-y-2 text-xs" aria-label="오답 분석 결과">
              <p>{analysis.summary}</p>
              <ul className="flex flex-wrap gap-2">
                {(Object.keys(analysis.categories) as Array<keyof typeof analysis.categories>).map((key) => (
                  <li key={key} className="rounded border border-[var(--sh-border)] px-2 py-1">{CATEGORY_LABELS[key]} {analysis.categories[key]}건</li>
                ))}
              </ul>
              {analysis.weakConcepts.map((concept) => (
                <div key={concept.label} className="rounded-lg border border-[var(--sh-border)] p-2">
                  <p className="font-semibold">{concept.label} · {concept.count}회 · {CATEGORY_LABELS[concept.category]}</p>
                  <p className="text-[var(--sh-text-muted)]">추천 강의 {concept.recommendedLectureIds.length}건 · 추천 노트 {concept.recommendedNoteIds.length}건</p>
                  <Button size="xs" variant="outline" className="mt-1" disabled={busy || concept.mistakeIds.length === 0}
                    onClick={() => void reviewMistake(concept.mistakeIds[0])}>복습 완료 기록 (승인 필요)</Button>
                </div>
              ))}
              <p className="text-[11px] text-[var(--sh-text-faint)]">기존 1/3/7/30일 복습 일정은 변경하지 않습니다. 기록 수정은 별도 승인이 필요합니다.</p>
            </div>
          )}
        </div>
      )}

      {tab === 'image' && (
        <div className="space-y-3 text-xs">
          <div className="rounded-lg border border-[var(--sh-border)] p-3">
            <p className="font-semibold">문제 사진·손글씨 분석</p>
            <p className="mt-1 text-[var(--sh-text-muted)]">비전 모델이 아닌 경우 이미지를 전송하지 않고 텍스트 폴백 안내를 표시합니다.</p>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="문제 이미지 선택"
              onChange={(e) => { const file = e.target.files?.[0]; if (file) void analyzeSelectedImage(file); }}
              className="mt-2 block text-xs" />
          </div>
          {image && (
            <div className="space-y-2 rounded-lg border border-[var(--sh-border)] p-3" aria-label="이미지 분석 결과">
              <p>비전 지원: {image.capability === 'supported' ? '지원' : image.capability === 'unsupported' ? '미지원' : '확인 불가'}</p>
              {image.fallbackReason && <p role="status" className="text-[var(--sh-warn)]">{image.fallbackReason}</p>}
              {image.recognized.length > 0 && (
                <div><p className="font-semibold">인식된 내용</p>
                  <ul>{image.recognized.map((o, i) => <li key={`r-${i}`}>· {o.text}</li>)}</ul></div>
              )}
              {image.uncertain.length > 0 && (
                <div><p className="font-semibold">불확실한 해석</p>
                  <ul>{image.uncertain.map((o, i) => <li key={`u-${i}`}>· {o.text} {o.note}</li>)}</ul></div>
              )}
              {image.answer && <p><span className="font-semibold">답변:</span> {image.answer}</p>}
              <p className="text-[var(--sh-text-faint)]">원격 처리: {image.processedRemotely ? '예' : '아니오'}</p>
            </div>
          )}
        </div>
      )}

      {(approvals.length > 0 || undoContracts.length > 0) && (
        <div className="space-y-2 rounded-lg border border-[var(--sh-border)] p-2 text-xs" aria-label="학습 승인 및 되돌리기">
          {approvals.map((approval) => (
            <div key={approval.id} role="dialog" aria-label="학습 작업 승인" className="rounded border border-[var(--sh-warn)]/50 bg-[var(--sh-warn)]/5 p-2">
              <p className="font-semibold text-[var(--sh-warn)]">승인 필요 · {approval.risk} · {approval.tool}</p>
              <p className="mt-1">{approval.description}</p>
              <p className="mt-1 text-[11px]">대상: {approval.target}</p>
              {approval.affected && approval.affected.length > 0 && (
                <p className="text-[11px]">영향 레코드: {approval.affected.map((a) => `${a.kind}:${a.id}${a.label ? `(${a.label})` : ''}`).join(', ')}</p>
              )}
              <div className="mt-2 flex gap-2">
                <Button size="xs" onClick={() => void api?.agentApprove(approval.id, approval.sessionId).then(() => setApprovals((prev) => prev.filter((a) => a.id !== approval.id)))}>승인</Button>
                <Button size="xs" variant="outline" onClick={() => void api?.agentDeny(approval.id, approval.sessionId).then(() => setApprovals((prev) => prev.filter((a) => a.id !== approval.id)))}>거부</Button>
              </div>
            </div>
          ))}
          {undoContracts.map((undo) => (
            <div key={undo.token} className="flex items-center justify-between gap-2 rounded border border-[var(--sh-accent)]/40 px-2 py-1">
              <span className="min-w-0 truncate" title={undo.description}>되돌리기 · {undo.tool} · {undo.target}</span>
              <Button size="xs" variant="outline" onClick={() => void api?.agentUndo('learning', undo.token)
                .then(() => { setUndoContracts((prev) => prev.filter((u) => u.token !== undo.token)); toast.success('이전 상태로 되돌렸습니다.'); })
                .catch((e) => toast.error(errorText(e)))}>되돌리기</Button>
            </div>
          ))}
        </div>
      )}

      {events.length > 0 && (
        <div className="shrink-0 rounded-lg border border-[var(--sh-border)] p-2 text-[11px] text-[var(--sh-text-muted)]" aria-label="학습 이벤트">
          <p className="font-semibold">최근 이벤트</p>
          <ul className="max-h-20 overflow-auto">{events.slice(-8).map((event, i) => <li key={`${i}-${event.type}`}>· {event.type}{event.detail ? ` ${event.detail}` : ''}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

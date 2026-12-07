/**
 * 학습 AI 서비스 (GOAL-7-5). 기존 서비스/RAG를 조합해 계획·문제·오답 분석·이미지·다단계 워크플로를 제공한다.
 * 실제 쓰기는 에이전트 도구(승인/되돌리기)를 통해서만 수행하며 여기서는 제안만 만든다.
 */
import type Database from 'better-sqlite3';
import type {
  ImageAnalysis, LearningEvent, MistakeAnalysis, PlanAdjustment, QuestionSet, StudyPlan, WorkflowResult,
} from '../../shared/learning';
import type { AgentResult, ToolCall } from '../../shared/agent';
import type { ModelCapabilities } from '../../shared/ai';
import type { RagManager } from '../rag/manager';
import * as learn from '../learn/service';
import * as notes from '../learn/notes';
import { buildStudyPlan, type PlannerSource } from './study-planner';
import { analyzeMistakes } from './mistake-analysis';
import { generateQuestions } from './question-generator';
import { analyzeImage } from './image-learning';

export type LearningDeps = {
  db: Database.Database;
  rag: RagManager;
  onEvent(sessionId: string, event: LearningEvent): void;
  /** 기존 에이전트 오케스트레이터의 승인·검증·감사·되돌리기 경로로 도구를 실행한다. */
  runTools(calls: ToolCall[]): Promise<AgentResult>;
  callModel(prompt: string): Promise<string>;
  getModelCapabilities(): ModelCapabilities | null;
  getLocalOnly(): boolean;
  getEndpointScope(): 'localhost' | 'lan' | 'remote';
};

const STEP_TITLES = {
  plan: '학습 계획 수립', questions: '문제 생성', mistakes: '오답 분석',
  image: '이미지 분석', tool: '데이터 조회', 'note-save': '노트 저장 제안',
} as const;

export function createLearningService(deps: LearningDeps) {
  const emit = (sessionId: string, event: LearningEvent) => deps.onEvent(sessionId, event);

  function loadPlanningSources(now: Date): PlannerSource[] {
    const sources: PlannerSource[] = [];
    for (const course of learn.listCourses(deps.db)) {
      sources.push({ id: course.id, kind: 'course', title: `과목 복습: ${course.name}`, dueAt: null, priority: 'low', minutes: 30 });
    }
    for (const lecture of learn.listLectures(deps.db)) {
      sources.push({ id: lecture.id, kind: 'lecture', title: `강의 복습: ${lecture.title}`, dueAt: null, priority: 'low' });
    }
    for (const note of notes.listNotes(deps.db)) {
      sources.push({ id: note.id, kind: 'note', title: `노트 검토: ${note.title}`, dueAt: null, priority: 'low' });
    }
    for (const task of learn.listTasks(deps.db, { limit: 500 })) {
      sources.push({ id: task.id, kind: 'task', title: task.title, dueAt: task.dueAt, priority: task.priority });
    }
    for (const exam of learn.listExams(deps.db, { limit: 100 })) {
      sources.push({ id: exam.id, kind: 'exam', title: exam.title, dueAt: exam.heldAt, priority: 'high' });
    }
    for (const event of learn.listCalendarEvents(deps.db, {
      startAt: now.toISOString(), endAt: new Date(now.getTime() + 14 * 86400000).toISOString(),
    })) {
      sources.push({ id: event.id, kind: 'calendar', title: event.title, dueAt: event.startsAt, priority: 'normal', minutes: 30 });
    }
    for (const mistake of notes.listMistakes(deps.db, { dueOnly: true })) {
      sources.push({ id: mistake.id, kind: 'mistake', title: `오답 복습: ${mistake.problemMd.slice(0, 40)}`, dueAt: mistake.dueAt, priority: 'normal' });
    }
    return sources;
  }

  function plan(input: { sessionId: string; days?: number; minutesPerDay?: number; now?: Date; adjustments?: Record<string, PlanAdjustment> }): StudyPlan {
    const sources = loadPlanningSources(input.now ?? new Date());
    const result = buildStudyPlan(sources, {
      now: input.now, days: input.days, minutesPerDay: input.minutesPerDay, adjustments: input.adjustments,
    });
    emit(input.sessionId, { type: 'progress', processed: sources.length, total: sources.length });
    return result;
  }

  async function questions(input: {
    sessionId: string; query: string; kind: 'multiple-choice' | 'short-answer' | 'descriptive';
    difficulty: 'easy' | 'medium' | 'hard'; count: number; sourceIds?: string[]; consentRemote?: boolean;
  }): Promise<QuestionSet> {
    // RAG 검색의 컨텍스트 동의 검사는 deps.rag.search 내부 assertContextAllowed가 수행한다.
    let result;
    try {
      result = await deps.rag.search(input.query, input.sourceIds, input.consentRemote === true);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      // 권한/동의 오류는 숨기지 않고 전달한다(로컬 전용 위반 등).
      if (code === 'AUTH_FAILED' || code === 'TOKEN_EXPIRED') throw error;
      // 검색 인프라/설정 오류는 성공으로 보고하지 않고 '근거 없음'으로 표시한다.
      return {
        questions: [], sourceQuery: input.query, retrievedSources: 0, rejected: 0,
        verification: 'unverified' as const,
      };
    }
    return generateQuestions({
      query: input.query,
      passages: result.items,
      kind: input.kind,
      difficulty: input.difficulty,
      count: input.count,
      callModel: deps.callModel,
      validateCitations: (text, passages) => deps.rag.validateCitations(text, passages),
      buildContext: (passages) => deps.rag.buildContext(passages),
    });
  }

  function mistakes(input: { sessionId: string }): MistakeAnalysis {
    const all = notes.listMistakes(deps.db);
    emit(input.sessionId, { type: 'progress', processed: all.length, total: all.length });
    const lectures = learn.listLectures(deps.db).map((l) => ({ id: l.id, courseId: l.courseId, title: l.title, content: l.title }));
    const noteSources = notes.listNotes(deps.db).map((n) => ({ id: n.id, courseId: n.courseId ?? null, title: n.title, content: n.contentMd }));
    return analyzeMistakes(all, lectures, noteSources);
  }

  async function image(input: {
    sessionId: string; fileName: string; mime: string; size: number; consentRemote?: boolean;
  }): Promise<ImageAnalysis> {
    return analyzeImage({
      capabilities: deps.getModelCapabilities(),
      localOnly: deps.getLocalOnly(),
      endpointScope: deps.getEndpointScope(),
      consentRemote: input.consentRemote === true,
      fileName: input.fileName, mime: input.mime, size: input.size,
      // 실제 비전 어댑터가 연결되지 않았으므로 callVision은 주입하지 않는다 — 명확한 폴백 반환.
    });
  }

  async function workflow(
    sessionId: string,
    kind: 'exam-prep' | 'weak-topic-review' | 'weekly-plan',
    input: { query?: string; days?: number; consentRemote?: boolean },
    signal?: AbortSignal,
  ): Promise<WorkflowResult> {
    const workflowId = `wf-${Date.now()}`;
    const step = (id: string, name: WorkflowResult['steps'][number]['kind'], title: string, status: WorkflowResult['steps'][number]['status'], detail?: string) => {
      const value = { id, kind: name, title, status, detail };
      emit(sessionId, { type: 'workflow', workflowId, step: value });
      return value;
    };
    const steps: WorkflowResult['steps'] = [];
    const result: WorkflowResult = {
      workflowId, kind, steps, plan: null, questions: null, analysis: null,
      undoContracts: [], stopped: 'done', message: '',
    };
    const checkCancel = () => { if (signal?.aborted) { result.stopped = 'cancelled'; result.message = '워크플로가 취소되었습니다.'; throw new Error('CANCELLED'); } };

    try {
      if (kind === 'weekly-plan') {
        steps.push(step('s1', 'tool', '할 일·시험·캘린더 조회', 'running'));
        checkCancel();
        result.plan = plan({ sessionId, days: input.days ?? 7 });
        steps[steps.length - 1].status = 'done';
        steps.push(step('s2', 'plan', STEP_TITLES.plan, 'done', `${result.plan.days.length}일 · 충돌 ${result.plan.conflicts.length}건`));
      } else if (kind === 'weak-topic-review') {
        steps.push(step('s1', 'tool', '오답 레코드 조회', 'running'));
        checkCancel();
        result.analysis = mistakes({ sessionId });
        steps[steps.length - 1].status = 'done';
        steps.push(step('s2', 'mistakes', STEP_TITLES.mistakes, 'done', result.analysis.summary.slice(0, 160)));
        if (result.analysis.weakConcepts.length > 0 && input.query) {
          steps.push(step('s3', 'questions', '취약 개념 문제 생성', 'running'));
          result.questions = await questions({
            sessionId, query: input.query, kind: 'short-answer', difficulty: 'medium',
            count: 3, consentRemote: input.consentRemote,
          });
          steps[steps.length - 1].status = result.questions.verification === 'verified' ? 'done' : 'skipped';
        }
      } else {
        steps.push(step('s1', 'tool', '시험/학습 자료 조회', 'running'));
        checkCancel();
        result.plan = plan({ sessionId, days: input.days ?? 7 });
        steps[steps.length - 1].status = 'done';
        steps.push(step('s2', 'plan', STEP_TITLES.plan, 'done', `${result.plan.conflicts.length}건 충돌 확인`));
        steps.push(step('s3', 'questions', STEP_TITLES.questions, 'running'));
        result.questions = await questions({
          sessionId, query: input.query ?? '시험 대비 핵심 개념', kind: 'multiple-choice',
          difficulty: 'medium', count: 5, consentRemote: input.consentRemote,
        });
        steps[steps.length - 1].status = result.questions.verification === 'verified' ? 'done' : 'skipped';
        const firstQuestion = result.questions?.questions[0];
        if (firstQuestion) {
          steps.push(step('s4', 'note-save', '문제 노트 저장 (승인 필요)', 'running'));
          const saved = await deps.runTools([{
            id: 'learning-save-note', name: 'notes.create',
            arguments: {
              title: `학습 문제 ${firstQuestion.id}`,
              contentMd: [firstQuestion.prompt, `정답: ${firstQuestion.answer}`, `해설: ${firstQuestion.explanation}`,
                ...firstQuestion.citations.map((c) => `[${c.id}] ${c.title} ${c.location}`)].join('\n'),
            },
          }]);
          result.undoContracts.push(...saved.undoContracts);
          const last = steps[steps.length - 1];
          if (saved.stopped === 'done' && saved.toolCalls[0]?.ok) {
            last.status = 'done';
            last.detail = '승인 후 노트 저장 완료 · 되돌리기 사용 가능';
          } else {
            last.status = saved.stopped === 'cancelled' ? 'cancelled' : 'failed';
            last.detail = '승인이 거부되거나 저장에 실패했습니다(자동 저장 없음).';
            result.stopped = 'partial';
          }
        } else {
          steps.push(step('s4', 'note-save', '문제 저장', 'skipped', '검증된 문제가 없어 자동 저장하지 않았습니다.'));
        }
      }
      result.message = result.stopped === 'cancelled' ? result.message : '워크플로가 완료되었습니다. 변경은 사용자 승인 후 적용됩니다.';
      emit(sessionId, { type: 'progress', processed: steps.length, total: steps.length });
    } catch (error) {
      if (error instanceof Error && error.message === 'CANCELLED') return result;
      result.stopped = 'error';
      result.message = error instanceof Error ? error.message.slice(0, 300) : '워크플로 실행에 실패했습니다.';
      emit(sessionId, { type: 'error', code: 'WORKFLOW_FAILED', message: result.message });
    }
    return result;
  }

  /** UI에서 확인한 학습 작업을 기존 에이전트 승인/되돌리기 경로로 실행한다. */
  function executeTools(calls: ToolCall[]): Promise<AgentResult> {
    return deps.runTools(calls);
  }

  return { plan, questions, mistakes, image, workflow, executeTools };
}

export type LearningService = ReturnType<typeof createLearningService>;

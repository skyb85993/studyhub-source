/** 학습 AI 공용 계약 (GOAL-7-5). 모든 생성 결과는 근거/검증 정보를 함께 전달한다. */
import type { RagCitation } from './rag';

export type PlanSourceKind = 'task' | 'exam' | 'calendar' | 'mistake' | 'lecture' | 'course' | 'note';

/** 사용자가 계획에 가한 조정 — 원본 레코드는 변경하지 않고 계획에만 반영한다. */
export type PlanAdjustment = { minutes?: number; priority?: 'low' | 'normal' | 'high'; skip?: boolean };

export type PlanItem = {
  id: string;
  sourceKind: PlanSourceKind;
  sourceId: string;
  title: string;
  day: string;               // YYYY-MM-DD
  minutes: number;
  priority: 'low' | 'normal' | 'high';
  reason: string;
  citations?: RagCitation[];
};

export type ScheduleConflict = {
  day: string;
  kind: 'overloaded' | 'deadline-collision' | 'past-deadline';
  message: string;
  sourceIds: string[];
};

export type PlanningDecision = { day: string; message: string };

export type StudyPlan = {
  days: Array<{ day: string; items: PlanItem[]; totalMinutes: number }>;
  conflicts: ScheduleConflict[];
  decisions: PlanningDecision[];
  range: { from: string; to: string };
  unverified: boolean;
};

export type QuestionKind = 'multiple-choice' | 'short-answer' | 'descriptive';

export type GeneratedQuestion = {
  id: string;
  kind: QuestionKind;
  difficulty: 'easy' | 'medium' | 'hard';
  prompt: string;
  options?: Array<{ key: string; text: string }>;
  answer: string;
  explanation: string;
  citations: RagCitation[];
  /** 근거가 부족해 생성된 질문 — 사용자 검토 전까지 신뢰하지 않는다 */
  grounded: boolean;
};

export type QuestionSet = {
  questions: GeneratedQuestion[];
  sourceQuery: string;
  retrievedSources: number;
  rejected: number;
  verification: 'verified' | 'unverified';
};

export type MistakeCategory = 'conceptual' | 'careless' | 'time-management' | 'memorization' | 'unknown';

export type WeakConcept = {
  label: string;
  count: number;
  category: MistakeCategory;
  mistakeIds: string[];
  recommendedLectureIds: string[];
  recommendedNoteIds: string[];
};

export type MistakeAnalysis = {
  total: number;
  categories: Record<MistakeCategory, number>;
  weakConcepts: WeakConcept[];
  summary: string;
  unverified: boolean;
};

export type VisionCapability = 'supported' | 'unsupported' | 'unknown';

export type ImageObservation = {
  text: string;
  confidence: 'recognized' | 'uncertain';
  note?: string;
};

export type ImageAnalysis = {
  capability: VisionCapability;
  recognized: ImageObservation[];
  uncertain: ImageObservation[];
  answer: string;
  citations: RagCitation[];
  /** 원격 처리 여부 — 로컬 전용이면 false여야 한다 */
  processedRemotely: boolean;
  fallbackReason: string | null;
  unverified: boolean;
};

export type WorkflowStep = {
  id: string;
  kind: 'plan' | 'questions' | 'mistakes' | 'image' | 'tool' | 'note-save';
  status: 'pending' | 'running' | 'done' | 'failed' | 'skipped' | 'cancelled';
  title: string;
  detail?: string;
  sourceIds?: string[];
};

export type WorkflowResult = {
  workflowId: string;
  kind: 'exam-prep' | 'weak-topic-review' | 'weekly-plan';
  steps: WorkflowStep[];
  plan: StudyPlan | null;
  questions: QuestionSet | null;
  analysis: MistakeAnalysis | null;
  /** 승인된 쓰기의 되돌리기 계약(에이전트와 동일한 토큰 저장소) */
  undoContracts: import('./agent').UndoContract[];
  stopped: 'done' | 'cancelled' | 'limit' | 'error' | 'partial';
  message: string;
};

export type LearningEvent =
  | { type: 'result'; undoContracts: import('./agent').UndoContract[] }
  | { type: 'workflow'; workflowId: string; step: WorkflowStep }
  | { type: 'progress'; processed: number; total: number }
  | { type: 'error'; code: string; message: string };

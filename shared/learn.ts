/**
 * 학습 관리 공용 계약 (Main ↔ Preload ↔ Renderer, GOAL-5-1).
 * 엔티티 타입과 IPC op 화이트리스트를 한 곳에서 관리한다.
 */

export type Term = {
  id: string;
  name: string;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type Course = {
  id: string;
  termId: string;
  name: string;
  instructor: string | null;
  color: string | null;
  icon: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type Lecture = {
  id: string;
  courseId: string;
  week: number | null;
  title: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type Material = {
  id: string;
  courseId: string;
  lectureId: string | null;
  title: string;
  fileId: number | null;
  filePath: string | null;
  mimeType: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type TaskStatus = 'todo' | 'doing' | 'done';
export type TaskPriority = 'low' | 'normal' | 'high';
export type TaskRecurrence = 'none' | 'daily' | 'weekly' | 'monthly';
export type Task = {
  id: string;
  courseId: string | null;
  title: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueAt: string | null;
  recurrence: TaskRecurrence;
  remindMinutes: number;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type Subtask = {
  id: string;
  taskId: string;
  title: string;
  done: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
};
export type Exam = {
  id: string;
  courseId: string;
  title: string;
  heldAt: string;
  place: string | null;
  weightPct: number | null;
  remindMinutes: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type ExamScope = {
  id: string;
  examId: string;
  lectureId: string | null;
  label: string;
  content: string;
  createdAt: string;
};
export type ExamPrepItem = {
  id: string;
  examId: string;
  title: string;
  done: boolean;
  position: number;
  createdAt: string;
  updatedAt: string;
};
export type CalendarEventSource = 'local' | 'microsoft-todo' | 'google-calendar';

export type CalendarEvent = {
  id: string;
  source: CalendarEventSource;
  sourceId: string | null;
  title: string;
  startsAt: string;
  endsAt: string | null;
  allDay: boolean;
  refKind: 'exam' | 'task' | null;
  refId: string | null;
  description: string | null;
  location: string | null;
  color: string | null;
  remindMinutes: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
/** GOAL-5-3: 노트/오답노트/엔티티 연결 */
export type NoteFolder = {
  id: string;
  name: string;
  color: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type Note = {
  id: string;
  courseId: string | null;
  folderId: string | null;
  title: string;
  contentMd: string;
  bookmarked: boolean;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type NoteSearchResult = {
  id: string;
  title: string;
  snippet: string;
  updatedAt: string;
};
export type CauseTag = 'concept' | 'careless' | 'time' | 'memory';
export type MistakeAttachment = { id: string; name: string; mime: string; size: number };
export type Mistake = {
  id: string;
  courseId: string | null;
  source: 'exam' | 'task' | 'other';
  problemMd: string;
  userAnswerMd: string | null;
  correctAnswerMd: string | null;
  causeTag: CauseTag | null;
  dueAt: string | null;
  lastReviewedAt: string | null;
  completed: boolean;
  wrongAgainCount: number;
  tags: string[];
  attachments: MistakeAttachment[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};
export type EntityKind = 'course' | 'lecture' | 'material' | 'task' | 'exam' | 'note' | 'mistake' | 'document';
export type EntityLink = {
  id: string;
  fromKind: EntityKind;
  fromId: string;
  toKind: EntityKind;
  toId: string;
  createdAt: string;
};
export type CourseProgress = {
  courseId: string;
  lecturesTotal: number;
  lecturesWithMaterials: number;
  tasksTotal: number;
  tasksDone: number;
  examsTotal: number;
  examPrepTotal: number;
  examPrepDone: number;
  mistakesTotal: number;
  mistakesDone: number;
};

export type TrashedItems = {
  terms: Term[];
  courses: Course[];
  lectures: Lecture[];
  tasks: Task[];
  exams: Exam[];
};

export const LEARN_OPERATIONS = [
  'terms.list', 'terms.create', 'terms.update', 'terms.delete', 'terms.restore',
  'courses.list', 'courses.create', 'courses.update', 'courses.delete', 'courses.restore',
  'lectures.list', 'lectures.create', 'lectures.update', 'lectures.delete', 'lectures.restore',
  'materials.list', 'materials.attach', 'materials.delete',
  'tasks.list', 'tasks.get', 'tasks.create', 'tasks.update', 'tasks.setStatus', 'tasks.toggle', 'tasks.delete', 'tasks.restore',
  'subtasks.add', 'subtasks.toggle', 'subtasks.delete',
  'exams.list', 'exams.get', 'exams.create', 'exams.update', 'exams.delete', 'exams.restore',
  'scopes.add', 'scopes.delete',
  'prep.list', 'prep.add', 'prep.toggle', 'prep.delete',
  'events.list', 'events.get', 'events.create', 'events.update', 'events.delete', 'events.restore',
  'folders.list', 'folders.create', 'folders.update', 'folders.delete',
  'notes.list', 'notes.get', 'notes.search', 'notes.create', 'notes.update', 'notes.delete', 'notes.restore',
  'notes.bookmark', 'notes.setTags', 'notes.tags', 'notes.export', 'notes.import',
  'mistakes.list', 'mistakes.get', 'mistakes.create', 'mistakes.update', 'mistakes.delete', 'mistakes.restore',
  'mistakes.review', 'mistakes.image.add', 'mistakes.image.get', 'mistakes.image.remove',
  'links.add', 'links.remove', 'links.list',
  'progress.course',
  'trash.list', 'trash.purge',
] as const;

export type LearnOperation = (typeof LEARN_OPERATIONS)[number];

export function isLearnOperation(value: unknown): value is LearnOperation {
  return typeof value === 'string' && (LEARN_OPERATIONS as readonly string[]).includes(value);
}

export type LearnInvokePayload = { op: LearnOperation; payload?: unknown };

/** 입력 객체를 받는 op. payload는 반드시 { input } 형태여야 한다 (그 외 op은 필터/식별자를 직접 전달). */
export const LEARN_INPUT_OPERATIONS = new Set<LearnOperation>([
  'terms.create', 'terms.update',
  'courses.create', 'courses.update',
  'lectures.create', 'lectures.update',
  'materials.attach',
  'tasks.create', 'tasks.update',
  'subtasks.add',
  'exams.create', 'exams.update',
  'scopes.add', 'prep.add',
  'events.create', 'events.update',
  'folders.create', 'folders.update',
  'notes.create', 'notes.update', 'notes.setTags', 'notes.import',
  'mistakes.create', 'mistakes.update', 'mistakes.review', 'mistakes.image.add',
  'links.add',
]);

export function parseLearnInvoke(value: unknown): LearnInvokePayload {
  if (typeof value !== 'object' || value === null) throw new Error('학습 관리 요청이 객체가 아닙니다.');
  const record = value as Record<string, unknown>;
  if (!isLearnOperation(record.op)) throw new Error('허용되지 않은 학습 관리 작업입니다.');
  if (LEARN_INPUT_OPERATIONS.has(record.op)) {
    const payload = record.payload;
    if (typeof payload !== 'object' || payload === null ||
        typeof (payload as Record<string, unknown>).input !== 'object' ||
        (payload as Record<string, unknown>).input === null) {
      throw new Error('학습 관리 입력 형식이 올바르지 않습니다.');
    }
  }
  return { op: record.op, payload: record.payload };
}

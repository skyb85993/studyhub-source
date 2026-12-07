/** 대시보드 읽기 전용 스냅샷 계약 (GOAL-5-4). 모든 값은 로컬 DB 실데이터에서만 유도한다. */

export type DashboardTask = {
  id: string;
  title: string;
  courseId: string | null;
  courseName: string | null;
  priority: 'low' | 'normal' | 'high';
  status: 'todo' | 'doing' | 'done';
  dueAt: string | null;
  recurrence: 'none' | 'daily' | 'weekly' | 'monthly';
};

export type DashboardExam = {
  id: string;
  title: string;
  courseId: string;
  courseName: string;
  heldAt: string | null;
  place: string | null;
  dDay: number | null;
  prepDone: number;
  prepTotal: number;
};

export type DashboardEvent = {
  /** 화면 간 중복 제거용 고유 키 */
  key: string;
  kind: 'event' | 'task' | 'exam';
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  courseName: string | null;
};

export type DashboardCourseProgress = {
  courseId: string;
  name: string;
  color: string | null;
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

export type DashboardNote = { id: string; title: string; updatedAt: string };
export type DashboardDocument = {
  fileId: number;
  name: string;
  ext: string;
  ordinal: number;
  openedAt: string;
};

/** preload→renderer 경계에서 응답 형태를 검증한다. */
export function isDashboardSnapshot(value: unknown): value is DashboardSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.generatedAt === 'string' &&
    typeof v.tasks === 'object' && v.tasks !== null &&
    typeof v.exams === 'object' && v.exams !== null &&
    Array.isArray(v.events) && Array.isArray(v.progress) &&
    typeof v.recent === 'object' && v.recent !== null &&
    Array.isArray((v.recent as Record<string, unknown>).notes) &&
    Array.isArray((v.recent as Record<string, unknown>).documents) &&
    typeof v.counts === 'object' && v.counts !== null
  );
}

export type DashboardSnapshot = {
  generatedAt: string;
  tasks: {
    today: DashboardTask[];
    upcoming: DashboardTask[];
    overdue: DashboardTask[];
  };
  exams: {
    upcoming: DashboardExam[];
    pastCount: number;
  };
  events: DashboardEvent[];
  progress: DashboardCourseProgress[];
  recent: {
    notes: DashboardNote[];
    documents: DashboardDocument[];
  };
  counts: {
    todayTasks: number;
    overdueTasks: number;
    upcomingExams: number;
    eventsThisWeek: number;
  };
};

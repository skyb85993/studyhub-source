/**
 * 대시보드 (GOAL-5-4): DB 스냅샷을 표시한다.
 * GOAL-8-2: 위젯 표시/순서/크기를 사용자화하고 재시작 후에도 유지한다.
 */
import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  CheckSquare, GraduationCap, CalendarDays, BookOpen, History, FileText,
  ArrowUpRight, Pencil, Plus, Search, RefreshCw, AlertCircle,
  GripVertical, Eye, EyeOff, ChevronUp, ChevronDown, Maximize2, Minimize2, RotateCcw,
} from 'lucide-react';
import { toast } from 'sonner';
import { useWorkspace, type RouteId } from '@/lib/workspace';
import { staggerContainer, staggerItem, useReducedMotionSafe } from '@/lib/motion';
import { Button } from '@/components/ui/button';
import { ContextMenu, type ContextMenuState } from '@/components/ContextMenu';
import { cn } from '@/lib/utils';
import type { DashboardSnapshot } from '../../shared/dashboard';

type Props = { onOpenPalette: () => void };

type WidgetId = 'tasks' | 'exams' | 'calendar' | 'progress' | 'recent';
type WidgetSize = 'normal' | 'wide';
type DashboardLayout = { order: WidgetId[]; hidden: WidgetId[]; sizes: Partial<Record<WidgetId, WidgetSize>> };
const WIDGET_IDS: WidgetId[] = ['tasks', 'exams', 'calendar', 'progress', 'recent'];
const WIDGET_TITLES: Record<WidgetId, string> = {
  tasks: '오늘의 할 일',
  exams: '다가오는 시험',
  calendar: '이번 주 일정',
  progress: '과목 진행률',
  recent: '최근 활동',
};
const DEFAULT_LAYOUT: DashboardLayout = { order: [...WIDGET_IDS], hidden: [], sizes: {} };

function parseLayout(raw: string | undefined): DashboardLayout {
  try {
    const parsed = JSON.parse(raw ?? '{}') as Partial<DashboardLayout>;
    const order = Array.isArray(parsed.order) ? parsed.order.filter((id): id is WidgetId => WIDGET_IDS.includes(id as WidgetId)) : [];
    const uniqueOrder = [...new Set([...order, ...WIDGET_IDS])];
    const hidden = Array.isArray(parsed.hidden) ? parsed.hidden.filter((id): id is WidgetId => WIDGET_IDS.includes(id as WidgetId)) : [];
    const sizes = (parsed.sizes && typeof parsed.sizes === 'object') ? parsed.sizes as Partial<Record<WidgetId, WidgetSize>> : {};
    return { order: uniqueOrder, hidden, sizes };
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

const PRIORITY_LABEL = { high: '높음', normal: '보통', low: '낮음' } as const;
const STATUS_LABEL = { todo: '할 일', doing: '진행 중', done: '완료' } as const;

function formatWhen(iso: string | null): string {
  if (!iso) return '날짜 없음';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '날짜 없음';
  return new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
}
function dDayLabel(dDay: number | null): string {
  if (dDay === null) return '일정 없음';
  if (dDay < 0) return Math.abs(dDay) + '일 지남';
  if (dDay === 0) return '오늘';
  return 'D-' + dDay;
}

function Widget({
  title, icon: Icon, count, children, onAction, actionLabel, controls,
}: {
  title: string;
  icon: typeof CheckSquare;
  count?: number;
  children: React.ReactNode;
  onAction?: () => void;
  actionLabel?: string;
  controls?: React.ReactNode;
}) {
  return (
    <motion.section
      variants={staggerItem(useReducedMotionSafe())}
      className="flex min-h-0 flex-col border-t border-[var(--sh-border-strong)] pt-3"
    >
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <Icon className="size-4 text-[var(--sh-accent)]" aria-hidden="true" />
        <h2 className="text-base font-semibold tracking-tight text-[var(--sh-text)]">{title}</h2>
        {count !== undefined && count > 0 && (
          <span className="text-xs font-medium tabular-nums text-[var(--sh-text-muted)]">{count}</span>
        )}
        {onAction && (
          <Button variant="ghost" size="xs" className="ml-auto" onClick={onAction}>{actionLabel ?? '전체 보기'}<ArrowUpRight className="size-3" aria-hidden="true" /></Button>
        )}
      </div>
      {controls}
      <div className="min-h-0 flex-1 overflow-auto">{children}</div>
    </motion.section>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-4 text-sm text-[var(--sh-text-faint)]">{children}</p>;
}

export function DashboardScreen({ onOpenPalette }: Props) {
  const today = new Intl.DateTimeFormat('ko-KR', { dateStyle: 'full' }).format(new Date());
  const { openRoute } = useWorkspace();
  const reduced = useReducedMotionSafe();
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [layout, setLayout] = useState<DashboardLayout>(() => DEFAULT_LAYOUT);
  const [editingLayout, setEditingLayout] = useState(false);
  const [dragging, setDragging] = useState<WidgetId | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState & { taskId?: string }>({ open: false, x: 0, y: 0 });

  useEffect(() => {
    const bridge = window.studyhub?.settings;
    if (!bridge) return;
    bridge.getAll().then((s) => setLayout(parseLayout(s.dashboardLayout))).catch(() => undefined);
  }, []);

  const persistLayout = useCallback((next: DashboardLayout) => {
    setLayout(next);
    void window.studyhub?.settings?.set('dashboardLayout', JSON.stringify(next)).catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    const bridge = window.studyhub?.dashboard;
    if (!bridge) { setError('대시보드 데이터를 불러올 수 없습니다.'); setLoading(false); return; }
    setLoading(true);
    try {
      setSnapshot(await bridge.get());
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : '대시보드를 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void (async () => { await load(); })();
    const refresh = () => void load();
    window.addEventListener('focus', refresh);
    window.addEventListener('studyhub:dashboard-refresh', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('studyhub:dashboard-refresh', refresh);
    };
  }, [load]);

  const go = (route: RouteId, event?: string, detail?: Record<string, unknown>) => {
    openRoute(route);
    if (event) {
      window.requestAnimationFrame(() => window.dispatchEvent(new CustomEvent(event, { detail })));
    }
  };
  const completeTask = async (id: string) => {
    try {
      await window.studyhub?.learn.setTaskStatus(id, 'done');
      await load();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
      toast.success('할 일 완료');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '완료하지 못했습니다.');
    }
  };

  const moveWidget = (id: WidgetId, delta: -1 | 1) => {
    const idx = layout.order.indexOf(id);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= layout.order.length) return;
    const nextOrder = [...layout.order];
    [nextOrder[idx], nextOrder[nextIdx]] = [nextOrder[nextIdx], nextOrder[idx]];
    persistLayout({ ...layout, order: nextOrder });
  };
  const toggleHidden = (id: WidgetId) => {
    const hidden = layout.hidden.includes(id)
      ? layout.hidden.filter((x) => x !== id)
      : [...layout.hidden, id];
    persistLayout({ ...layout, hidden });
  };
  const toggleSize = (id: WidgetId) => {
    const sizes = { ...layout.sizes };
    sizes[id] = sizes[id] === 'wide' ? 'normal' : 'wide';
    persistLayout({ ...layout, sizes });
  };
  const onDrop = (target: WidgetId) => {
    if (!dragging || dragging === target) { setDragging(null); return; }
    const nextOrder = layout.order.filter((id) => id !== dragging);
    const targetIdx = nextOrder.indexOf(target);
    nextOrder.splice(targetIdx, 0, dragging);
    persistLayout({ ...layout, order: nextOrder });
    setDragging(null);
  };

  const controlsFor = (id: WidgetId) => editingLayout && (
    <div className="mb-2 flex flex-wrap items-center gap-0.5 rounded-md bg-[var(--sh-surface-2)] p-1">
      <button type="button" draggable onDragStart={() => setDragging(id)} onDragEnd={() => setDragging(null)}
        aria-label={WIDGET_TITLES[id] + ' 위젯 끌어 이동'} className="rounded p-1 text-[var(--sh-text-faint)] hover:bg-[var(--sh-surface-2)] cursor-grab">
        <GripVertical className="size-3.5" aria-hidden="true" />
      </button>
      <Button variant="ghost" size="xs" onClick={() => moveWidget(id, -1)} aria-label={WIDGET_TITLES[id] + ' 위로 이동'}><ChevronUp className="size-3.5" /></Button>
      <Button variant="ghost" size="xs" onClick={() => moveWidget(id, 1)} aria-label={WIDGET_TITLES[id] + ' 아래로 이동'}><ChevronDown className="size-3.5" /></Button>
      <Button variant="ghost" size="xs" onClick={() => toggleSize(id)} aria-label={WIDGET_TITLES[id] + ' 크기 전환'}>
        {layout.sizes[id] === 'wide' ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
      </Button>
      <Button variant="ghost" size="xs" onClick={() => toggleHidden(id)} aria-label={WIDGET_TITLES[id] + ' 위젯 숨기기'}><EyeOff className="size-3.5" /></Button>
    </div>
  );

  const data = snapshot;
  const counts = data?.counts;
  const widgetMap: Partial<Record<WidgetId, React.ReactNode>> = data ? {
    tasks: (
      <Widget title={WIDGET_TITLES.tasks} icon={CheckSquare} count={counts?.todayTasks} onAction={() => go('tasks')} controls={controlsFor('tasks')}>
        {data.tasks.today.length === 0 ? <Empty>오늘 마감인 할 일이 없습니다.</Empty> : (
          <ul className="space-y-1.5">
            {data.tasks.today.map((task) => (
              <li key={task.id + (task.dueAt ?? '')} className="flex items-center gap-2 rounded-md px-2 py-2">
                <button type="button" aria-label={task.title + ' 완료'} onClick={() => void completeTask(task.id)}
                  className="size-4 shrink-0 rounded border border-[var(--sh-border-strong)] hover:border-[var(--sh-accent)] focus-visible:outline-2 focus-visible:outline-[var(--sh-focus)]" />
                <button type="button" className="min-w-0 flex-1 text-left" onClick={() => go('tasks', 'studyhub:open-task', { id: task.id })}
                  onContextMenu={(e) => { e.preventDefault(); setContextMenu({ open: true, x: e.clientX, y: e.clientY, taskId: task.id }); }}>
                  <span className="block truncate text-[13px] text-[var(--sh-text)]">{task.title}</span>
                  <span className="block truncate text-[11px] text-[var(--sh-text-faint)]">
                    {task.courseName ?? '과목 없음'} · {STATUS_LABEL[task.status]} · {PRIORITY_LABEL[task.priority]} · {formatWhen(task.dueAt)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {(data.tasks.upcoming.length > 0 || data.tasks.overdue.length > 0) && (
          <div className="mt-3 grid grid-cols-2 gap-2 border-t border-[var(--sh-border)] pt-2 text-[11px]">
            <button type="button" onClick={() => go('tasks')} className="rounded px-1 py-1 text-left text-[var(--sh-text-muted)] hover:bg-[var(--sh-surface-2)]">
              예정 {data.tasks.upcoming.length}개
            </button>
            <button type="button" onClick={() => go('tasks')} className="rounded px-1 py-1 text-left text-[var(--sh-danger-text)] hover:bg-[var(--sh-surface-2)]">
              기한 초과 {data.tasks.overdue.length}건
            </button>
          </div>
        )}
      </Widget>
    ),
    exams: (
      <Widget title={WIDGET_TITLES.exams} icon={GraduationCap} count={counts?.upcomingExams} onAction={() => go('exams')} controls={controlsFor('exams')}>
        {data.exams.upcoming.length === 0 ? <Empty>예정된 시험이 없습니다.{data.exams.pastCount > 0 && ` 지난 시험 ${data.exams.pastCount}건`}</Empty> : (
          <ul className="space-y-1.5">
            {data.exams.upcoming.map((exam) => (
              <li key={exam.id}>
                <button type="button" className="flex w-full items-center gap-2 rounded-md border border-[var(--sh-border)] px-2.5 py-2 text-left hover:bg-[var(--sh-surface-2)]"
                  onClick={() => go('exams', 'studyhub:open-exam', { id: exam.id })}>
                  <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold',
                    (exam.dDay ?? 99) <= 3 ? 'bg-[var(--sh-danger)]/10 text-[var(--sh-danger-text)]' : 'bg-[var(--sh-surface-2)] text-[var(--sh-text-muted)]')}>
                    {dDayLabel(exam.dDay)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-[var(--sh-text)]">{exam.title}</span>
                    <span className="block truncate text-[11px] text-[var(--sh-text-faint)]">
                      {exam.courseName} · {formatWhen(exam.heldAt)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Widget>
    ),
    calendar: (
      <Widget title={WIDGET_TITLES.calendar} icon={CalendarDays} count={counts?.eventsThisWeek} onAction={() => go('calendar')} controls={controlsFor('calendar')}>
        {data.events.length === 0 ? <Empty>이번 주 일정이 없습니다.</Empty> : (
          <ul className="space-y-1">
            {data.events.slice(0, 12).map((event) => (
              <li key={event.key}>
                <button type="button" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-[var(--sh-surface-2)]"
                  onClick={() => {
                    if (event.kind === 'task') go('tasks', 'studyhub:open-task', { id: event.id });
                    else if (event.kind === 'exam') go('exams', 'studyhub:open-exam', { id: event.id });
                    else go('calendar', 'studyhub:open-calendar-event', { id: event.id, date: event.startAt });
                  }}>
                  <span className="w-20 shrink-0 text-[11px] text-[var(--sh-text-faint)]">{formatWhen(event.startAt)}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--sh-text)]">{event.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Widget>
    ),
    progress: (
      <Widget title={WIDGET_TITLES.progress} icon={BookOpen} onAction={() => go('tasks')} actionLabel="학습 화면" controls={controlsFor('progress')}>
        {data.progress.length === 0 ? <Empty>활성 과목이 없습니다.</Empty> : (
          <ul className="space-y-2">
            {data.progress.map((course) => (
              <li key={course.courseId} className="rounded-md px-2 py-2">
                <p className="mb-1 truncate text-[13px] font-medium text-[var(--sh-text)]">{course.name}</p>
                <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-[var(--sh-text-muted)]">
                  {[
                    ['강의 자료', course.lecturesWithMaterials, course.lecturesTotal],
                    ['할 일', course.tasksDone, course.tasksTotal],
                    ['시험 준비', course.examPrepDone, course.examPrepTotal],
                    ['오답 복습', course.mistakesDone, course.mistakesTotal],
                  ].map(([label, done, total]) => (
                    <div key={String(label)} aria-label={course.name + ' ' + label + ' ' + done + '/' + total}>
                      {label} {done}/{total}
                      <div className="mt-0.5 h-1 overflow-hidden rounded bg-[var(--sh-surface-2)]">
                        <div className="h-full bg-[var(--sh-accent-solid)]" style={{ width: (total as number) > 0 ? Math.round((done as number) / (total as number) * 100) + '%' : '0%' }} />
                      </div>
                    </div>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Widget>
    ),
    recent: (
      <Widget title={WIDGET_TITLES.recent} icon={History} onAction={() => go('documents')} actionLabel="문서 화면" controls={controlsFor('recent')}>
        {data.recent.notes.length === 0 && data.recent.documents.length === 0 ? <Empty>최근 노트·문서가 없습니다.</Empty> : (
          <ul className="space-y-1">
            {data.recent.notes.map((note) => (
              <li key={note.id}>
                <button type="button" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-[var(--sh-surface-2)]"
                  onClick={() => go('notes', 'studyhub:open-note', { id: note.id })}>
                  <BookOpen className="size-3 text-[var(--sh-text-faint)]" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-[13px]">{note.title}</span>
                  <span className="text-[10px] text-[var(--sh-text-faint)]">{formatWhen(note.updatedAt)}</span>
                </button>
              </li>
            ))}
            {data.recent.documents.map((doc) => (
              <li key={doc.fileId}>
                <button type="button" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-[var(--sh-surface-2)]"
                  onClick={() => {
                    go('documents');
                    window.requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('studyhub:open-document', { detail: { fileId: doc.fileId, ordinal: doc.ordinal } })));
                  }}>
                  <FileText className="size-3 text-[var(--sh-text-faint)]" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-[13px]">{doc.name}</span>
                  <span className="text-[10px] text-[var(--sh-text-faint)]">{doc.ext}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Widget>
    ),
  } : {};

  const visible = layout.order.filter((id) => !layout.hidden.includes(id));

  return (
    <div className="workspace-scroll h-full overflow-y-auto">
      <div className="workspace-page flex flex-col gap-5">
        <header>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="workspace-heading">학습 대시보드</h1>
              <p className="mt-2 text-sm text-[var(--sh-text-muted)]">{today}</p>
            </div>
            <Button variant="outline" size="sm" onClick={onOpenPalette}>
              <Search className="size-4" aria-hidden="true" />명령 검색
              <kbd className="ml-2 rounded bg-[var(--sh-chrome)] px-1.5 py-0.5 text-[11px] text-[var(--sh-text-muted)]">Ctrl K</kbd>
            </Button>
          </div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              <Button size="sm" onClick={() => go('tasks', 'studyhub:new-task')}><Plus className="size-4" />새 할 일</Button>
              <Button size="sm" variant="ghost" onClick={() => go('notes', 'studyhub:new-note')}><Plus className="size-4" />새 노트</Button>
              <Button size="sm" variant="ghost" onClick={() => go('calendar', 'studyhub:new-event')}><Plus className="size-4" />새 일정</Button>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <Button size="icon-sm" variant="ghost" aria-label="대시보드 새로고침" title="새로고침"
                onClick={() => void load()} disabled={loading}>
                <RefreshCw className={cn('size-4', loading && 'animate-spin')} />
              </Button>
              <Button size="sm" variant={editingLayout ? 'secondary' : 'ghost'} aria-pressed={editingLayout}
                onClick={() => setEditingLayout(!editingLayout)}>
                <Pencil className="size-3.5" />레이아웃 편집
              </Button>
              {editingLayout && (
                <Button size="sm" variant="ghost" onClick={() => persistLayout(DEFAULT_LAYOUT)} aria-label="레이아웃 초기화">
                  <RotateCcw className="size-3.5" />초기화
                </Button>
              )}
            </div>
          </div>
        </header>

        {error && (
          <div role="alert" className="flex items-center gap-2 rounded-lg border border-[var(--sh-danger)]/30 bg-[var(--sh-danger)]/10 px-3 py-2 text-sm text-[var(--sh-danger-text)]">
            <AlertCircle className="size-4" aria-hidden="true" />
            <span className="flex-1">{error}</span>
            <Button size="xs" variant="outline" onClick={() => void load()}>다시 시도</Button>
          </div>
        )}

        {loading && !data ? (
          <div role="status" className="rounded-xl border border-[var(--sh-border)] bg-[var(--sh-surface)] p-6 text-sm text-[var(--sh-text-muted)]">
            데이터를 불러오는 중…
          </div>
        ) : data ? (
          <>
            <motion.div
              className="dashboard-widgets"
              initial="initial"
              animate="animate"
              variants={staggerContainer(reduced)}
            >
              {visible.map((id) => (
                <div key={id}
                  className={cn('min-w-0', layout.sizes[id] === 'wide' && 'dashboard-widget-wide')}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => onDrop(id)}>
                  {widgetMap[id]}
                </div>
              ))}
            </motion.div>
            {(editingLayout || visible.length === 0) && layout.hidden.length > 0 && (
              <section className="border-t border-[var(--sh-border)] pt-4">
                <h2 className="mb-2 text-sm font-semibold text-[var(--sh-text)]">숨긴 위젯</h2>
                <div className="flex flex-wrap gap-2">
                  {layout.hidden.map((id) => (
                    <Button key={id} variant="outline" size="sm" aria-label={WIDGET_TITLES[id] + ' 위젯 복원'} onClick={() => toggleHidden(id)}>
                      <Eye className="size-4" />{WIDGET_TITLES[id]}
                    </Button>
                  ))}
                </div>
              </section>
            )}
          </>
        ) : null}
      </div>
      <ContextMenu
        state={contextMenu}
        ariaLabel="할 일 컨텍스트 메뉴"
        onClose={() => setContextMenu({ open: false, x: 0, y: 0 })}
        items={[
          { id: 'open', label: '상세 보기', onSelect: () => { if (contextMenu.taskId) go('tasks', 'studyhub:open-task', { id: contextMenu.taskId }); } },
          { id: 'done', label: '완료', onSelect: () => { if (contextMenu.taskId) void completeTask(contextMenu.taskId); } },
        ]}
      />
    </div>
  );
}
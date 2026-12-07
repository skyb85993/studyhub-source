/**
 * 과제/할 일 관리 패널 (GOAL-5-1).
 * 리스트/칸반 보기, 스마트 뷰(오늘/예정/기한 초과), 정렬·필터,
 * 우선순위·마감·반복·서브태스크와 완료 상태를 영속化管理한다.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Plus, Pencil, Trash2, Flag, CalendarClock, List, Columns3, CheckSquare, Square, Repeat,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { Course, Subtask, Task, TaskPriority, TaskRecurrence, TaskStatus } from '../../../shared/learn';
import { EmptyState, errorMessage, formatDateTime, fromDateTimeLocal, toDateTimeLocal } from './common';

type SmartView = 'all' | 'today' | 'upcoming' | 'overdue';
type SortKey = 'due' | 'priority' | 'title' | 'created';
type Mode = 'list' | 'board';

const PRIORITY_LABEL: Record<TaskPriority, string> = { low: '낮음', normal: '보통', high: '높음' };
const RECURRENCE_LABEL: Record<TaskRecurrence, string> = {
  none: '안 함', daily: '매일', weekly: '매주', monthly: '매월',
};
const STATUS_LABEL: Record<TaskStatus, string> = { todo: '할 일', doing: '진행 중', done: '완료' };
const COLUMNS: TaskStatus[] = ['todo', 'doing', 'done'];
const REMIND_OPTIONS = [
  { value: 0, label: '알림 없음' },
  { value: 15, label: '15분 전' },
  { value: 30, label: '30분 전' },
  { value: 60, label: '1시간 전' },
  { value: 120, label: '2시간 전' },
  { value: 1440, label: '1일 전' },
];

const emptyDraft = () => ({
  title: '', courseId: '', priority: 'normal' as TaskPriority, dueAt: '',
  recurrence: 'none' as TaskRecurrence, status: 'todo' as TaskStatus, remindMinutes: 0,
});

export function TasksPanel({ initialCourseId }: { initialCourseId?: string }) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<Mode>('list');
  const [view, setView] = useState<SmartView>('all');
  const [sort, setSort] = useState<SortKey>('due');
  const [courseFilter, setCourseFilter] = useState(initialCourseId ?? '');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | ''>('');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [draft, setDraft] = useState(emptyDraft());
  const [draftOpen, setDraftOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const loadCourses = useCallback(async () => {
    const res = await window.studyhub?.learn.listCourses({ includeArchived: true });
    setCourses(res?.items ?? []);
  }, []);

  const loadTasks = useCallback(async () => {
    const res = await window.studyhub?.learn.listTasks({
      view,
      sort,
      courseId: courseFilter || null,
      priority: priorityFilter || undefined,
      limit: 5000,
    });
    setTasks(res?.items ?? []);
  }, [view, sort, courseFilter, priorityFilter]);

  useEffect(() => {
    let active = true;
    void (async () => {
      setLoading(true);
      try {
        await Promise.all([loadCourses(), loadTasks()]);
      } catch (error) {
        if (active) toast.error(errorMessage(error, '할 일을 불러오지 못했습니다.'));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [loadCourses, loadTasks]);

  const reload = useCallback(async () => {
    await Promise.all([loadTasks(), loadCourses()]);
  }, [loadTasks, loadCourses]);

  const openCreate = () => {
    setDraft({ ...emptyDraft(), courseId: courseFilter || '' });
    setDraftOpen(true);
  };

  const openEdit = (task: Task) => {
    setDraft({
      title: task.title,
      courseId: task.courseId ?? '',
      priority: task.priority,
      dueAt: toDateTimeLocal(task.dueAt),
      recurrence: task.recurrence,
      status: task.status,
      remindMinutes: task.remindMinutes ?? 0,
    });
    setDetailId(task.id);
    setDraftOpen(true);
  };

  useEffect(() => {
    const onNew = () => openCreate();
    const onOpen = (event: Event) => {
      const taskId = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!taskId) return;
      void window.studyhub?.learn.getTask(taskId).then((detail) => {
        if (detail?.task) openEdit(detail.task);
      });
    };
    window.addEventListener('studyhub:new-task', onNew);
    window.addEventListener('studyhub:open-task', onOpen);
    return () => {
      window.removeEventListener('studyhub:new-task', onNew);
      window.removeEventListener('studyhub:open-task', onOpen);
    };
    // openCreate/openEdit는 매 렌더마다 새 함수이지만 최신 tasks/courseFilter를 쓰므로 의도적으로 제외
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, courseFilter]);

  const saveDraft = async () => {
    if (!draft.title.trim() || saving) return;
    setSaving(true);
    const payload = {
      title: draft.title.trim(),
      courseId: draft.courseId || null,
      priority: draft.priority,
      dueAt: fromDateTimeLocal(draft.dueAt),
      recurrence: draft.recurrence,
      status: draft.status,
      remindMinutes: draft.remindMinutes,
    };
    try {
      if (detailId) await window.studyhub?.learn.updateTask(detailId, payload);
      else await window.studyhub?.learn.createTask(payload);
      setDraftOpen(false);
      setDetailId(null);
      await reload();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
      toast.success(detailId ? '할 일을 수정했습니다.' : '할 일을 추가했습니다.');
    } catch (error) {
      toast.error(errorMessage(error, '할 일을 저장하지 못했습니다.'));
    } finally {
      setSaving(false);
    }
  };

  const setStatus = async (task: Task, next: TaskStatus) => {
    try {
      await window.studyhub?.learn.setTaskStatus(task.id, next);
      await reload();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    } catch (error) {
      toast.error(errorMessage(error, '상태를 변경하지 못했습니다.'));
    }
  };

  const toggle = async (task: Task) => {
    try {
      await window.studyhub?.learn.toggleTask(task.id);
      await reload();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    } catch (error) {
      toast.error(errorMessage(error, '완료 상태를 변경하지 못했습니다.'));
    }
  };

  const remove = async (task: Task) => {
    try {
      await window.studyhub?.learn.deleteTask(task.id);
      if (detailId === task.id) setDetailId(null);
      await reload();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
      toast.success('할 일을 삭제했습니다. 휴지통에서 복원할 수 있습니다.');
    } catch (error) {
      toast.error(errorMessage(error, '삭제하지 못했습니다.'));
    }
  };

  const courseName = (id: string | null) => courses.find((c) => c.id === id)?.name ?? '과목 없음';

  if (loading) {
    return <div className="flex h-full items-center justify-center text-sm text-[var(--sh-text-muted)]">불러오는 중…</div>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--sh-border)] px-4 py-2.5">
        <Button size="sm" onClick={openCreate}><Plus /> 할 일 추가</Button>
        <div className="flex items-center gap-0.5 rounded-md bg-[var(--sh-surface-2)] p-0.5" role="group" aria-label="보기 방식">
          <Button size="icon-xs" variant={mode === 'list' ? 'secondary' : 'ghost'} aria-label="리스트 보기" aria-pressed={mode === 'list'} onClick={() => setMode('list')}><List /></Button>
          <Button size="icon-xs" variant={mode === 'board' ? 'secondary' : 'ghost'} aria-label="칸반 보기" aria-pressed={mode === 'board'} onClick={() => setMode('board')}><Columns3 /></Button>
        </div>
        <div className="flex items-center gap-0.5 rounded-md bg-[var(--sh-surface-2)] p-0.5" role="group" aria-label="기간 보기">
          {([
            { id: 'all' as SmartView, label: '전체' },
            { id: 'today' as SmartView, label: '오늘' },
            { id: 'upcoming' as SmartView, label: '예정' },
            { id: 'overdue' as SmartView, label: '기한 초과' },
          ]).map((item) => (
            <button key={item.id} type="button" aria-pressed={view === item.id} onClick={() => setView(item.id)}
              className={cn('rounded px-2 py-1 text-xs', view === item.id ? 'bg-[var(--sh-surface)] font-medium text-[var(--sh-text)] shadow-sm' : 'text-[var(--sh-text-muted)] hover:text-[var(--sh-text)]')}>
              {item.label}
            </button>
          ))}
        </div>
        <select aria-label="과목 필터" value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)}
          className="h-7 rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-xs text-[var(--sh-text)]">
          <option value="">전체 과목</option>
          {courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
        </select>
        <select aria-label="우선순위 필터" value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | '')}
          className="h-7 rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-xs text-[var(--sh-text)]">
          <option value="">모든 우선순위</option>
          {(Object.keys(PRIORITY_LABEL) as TaskPriority[]).map((key) => <option key={key} value={key}>{PRIORITY_LABEL[key]}</option>)}
        </select>
        <select aria-label="정렬 기준" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}
          className="h-7 rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-xs text-[var(--sh-text)]">
          <option value="due">마감일순</option>
          <option value="priority">우선순위순</option>
          <option value="title">제목순</option>
          <option value="created">최근 생성순</option>
        </select>
        <span className="ml-auto text-[11px] text-[var(--sh-text-faint)]">{tasks.length}개</span>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {tasks.length === 0 ? (
          <EmptyState icon={<CheckSquare className="size-7" />} title="표시할 할 일이 없습니다"
            description="할 일을 추가하거나 필터를 변경해 보세요." />
        ) : mode === 'list' ? (
          <ul className="h-full overflow-y-auto p-3">
            {tasks.map((task) => (
              <li key={task.id} className={cn('group mb-1.5 flex items-start gap-3 rounded-lg border border-[var(--sh-border)] px-3 py-2.5', task.status === 'done' && 'opacity-60')}>
                <button type="button" aria-label={task.status === 'done' ? '완료 취소' : '완료 처리'} onClick={() => void toggle(task)}
                  className="mt-0.5 shrink-0 rounded text-[var(--sh-accent)] hover:text-[var(--sh-accent)]/80">
                  {task.status === 'done' ? <CheckSquare className="size-5" /> : <Square className="size-5 text-[var(--sh-text-faint)]" />}
                </button>
                <div className="min-w-0 flex-1">
                  <button type="button" onClick={() => openEdit(task)} className={cn('block max-w-full truncate text-left text-sm text-[var(--sh-text)] hover:underline', task.status === 'done' && 'line-through')}>
                    {task.title}
                  </button>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--sh-text-faint)]">
                    <span>{courseName(task.courseId)}</span>
                    <span className={cn('inline-flex items-center gap-0.5', task.priority === 'high' && 'text-[var(--sh-danger-text)]')}>
                      <Flag className="size-3" aria-hidden="true" />{PRIORITY_LABEL[task.priority]}
                    </span>
                    <span className="inline-flex items-center gap-0.5"><CalendarClock className="size-3" aria-hidden="true" />{formatDateTime(task.dueAt)}</span>
                    {task.recurrence !== 'none' && <span className="inline-flex items-center gap-0.5"><Repeat className="size-3" aria-hidden="true" />{RECURRENCE_LABEL[task.recurrence]}</span>}
                    <span>{STATUS_LABEL[task.status]}</span>
                  </div>
                </div>
                <Button size="icon-xs" variant="ghost" aria-label={`${task.title} 수정`} className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => openEdit(task)}><Pencil /></Button>
                <Button size="icon-xs" variant="ghost" aria-label={`${task.title} 삭제`} onClick={() => void remove(task)}><Trash2 /></Button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="grid h-full grid-cols-3 gap-3 overflow-hidden p-3">
            {COLUMNS.map((column) => {
              const columnTasks = tasks.filter((task) => task.status === column);
              return (
                <section key={column} className="flex min-h-0 flex-col rounded-lg bg-[var(--sh-surface-2)]" aria-label={STATUS_LABEL[column]}>
                  <header className="flex shrink-0 items-center justify-between px-3 py-2">
                    <h3 className="text-xs font-semibold text-[var(--sh-text)]">{STATUS_LABEL[column]}</h3>
                    <span className="text-[11px] text-[var(--sh-text-faint)]">{columnTasks.length}</span>
                  </header>
                  <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2 pb-2">
                    {columnTasks.length === 0 && <p className="px-1 py-4 text-center text-[11px] text-[var(--sh-text-faint)]">항목이 없습니다.</p>}
                    {columnTasks.map((task) => (
                      <article key={task.id} className="group rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] p-2.5">
                        <div className="flex items-start gap-1">
                          <button type="button" onClick={() => openEdit(task)} className="min-w-0 flex-1 truncate text-left text-xs text-[var(--sh-text)] hover:underline">{task.title}</button>
                          <Button size="icon-xs" variant="ghost" aria-label={`${task.title} 삭제`} className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => void remove(task)}><Trash2 /></Button>
                        </div>
                        <p className="mt-1 truncate text-[11px] text-[var(--sh-text-faint)]">{courseName(task.courseId)} · {formatDateTime(task.dueAt)}</p>
                        <div className="mt-2 flex items-center gap-1" role="group" aria-label={`${task.title} 상태 변경`}>
                          {COLUMNS.filter((c) => c !== column).map((next) => (
                            <Button key={next} size="xs" variant="ghost" onClick={() => void setStatus(task, next)}>{STATUS_LABEL[next]}로</Button>
                          ))}
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      <TaskDialog
        open={draftOpen}
        editingId={detailId}
        draft={draft}
        courses={courses}
        saving={saving}
        onDraftChange={setDraft}
        onClose={() => { setDraftOpen(false); setDetailId(null); }}
        onSave={() => void saveDraft()}
        onDeleted={() => { setDetailId(null); setDraftOpen(false); void reload(); }}
      />
    </div>
  );
}

/** 상세/편집 다이얼로그: 서브태스크와 진행률을 함께 관리한다. */
function TaskDialog({
  open, editingId, draft, courses, saving, onDraftChange, onClose, onSave, onDeleted,
}: {
  open: boolean;
  editingId: string | null;
  draft: ReturnType<typeof emptyDraft>;
  courses: Course[];
  saving: boolean;
  onDraftChange: (next: ReturnType<typeof emptyDraft>) => void;
  onClose: () => void;
  onSave: () => void;
  onDeleted: () => void;
}) {
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [subTitle, setSubTitle] = useState('');

  const loadSubtasks = useCallback(async () => {
    if (!editingId) { setSubtasks([]); return; }
    const res = await window.studyhub?.learn.getTask(editingId);
    setSubtasks(res?.subtasks ?? []);
  }, [editingId]);

  useEffect(() => {
    if (open) queueMicrotask(() => { void loadSubtasks().catch(() => setSubtasks([])); });
  }, [open, loadSubtasks]);

  const addSubtask = async () => {
    if (!editingId || !subTitle.trim()) return;
    try {
      await window.studyhub?.learn.addSubtask({ taskId: editingId, title: subTitle.trim() });
      setSubTitle('');
      await loadSubtasks();
    } catch (error) {
      toast.error(errorMessage(error, '서브태스크를 추가하지 못했습니다.'));
    }
  };

  const toggleSubtask = async (id: string) => {
    try {
      await window.studyhub?.learn.toggleSubtask(id);
      await loadSubtasks();
    } catch (error) {
      toast.error(errorMessage(error, '서브태스크 상태를 변경하지 못했습니다.'));
    }
  };

  const removeSubtask = async (id: string) => {
    try {
      await window.studyhub?.learn.deleteSubtask(id);
      await loadSubtasks();
    } catch (error) {
      toast.error(errorMessage(error, '서브태스크를 삭제하지 못했습니다.'));
    }
  };

  const doneCount = subtasks.filter((item) => item.done).length;
  const progress = subtasks.length === 0 ? 0 : Math.round((doneCount / subtasks.length) * 100);
  const isDone = draft.status === 'done' || (subtasks.length > 0 && doneCount === subtasks.length);

  const removeTask = async () => {
    if (!editingId) return;
    try {
      await window.studyhub?.learn.deleteTask(editingId);
      onDeleted();
      toast.success('할 일을 삭제했습니다.');
    } catch (error) {
      toast.error(errorMessage(error, '삭제하지 못했습니다.'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{editingId ? '할 일 수정' : '새 할 일'}</DialogTitle>
          <DialogDescription>과목, 마감일, 우선순위와 반복 설정을 지정할 수 있습니다.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="task-title">제목</Label>
            <Input id="task-title" value={draft.title} onChange={(e) => onDraftChange({ ...draft, title: e.target.value })} placeholder="할 일 제목" autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="task-course">과목</Label>
              <select id="task-course" value={draft.courseId} onChange={(e) => onDraftChange({ ...draft, courseId: e.target.value })}
                className="h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm text-[var(--sh-text)]">
                <option value="">과목 없음</option>
                {courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-priority">우선순위</Label>
              <select id="task-priority" value={draft.priority} onChange={(e) => onDraftChange({ ...draft, priority: e.target.value as TaskPriority })}
                className="h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm text-[var(--sh-text)]">
                {(Object.keys(PRIORITY_LABEL) as TaskPriority[]).map((key) => <option key={key} value={key}>{PRIORITY_LABEL[key]}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="task-due">마감일시</Label>
              <Input id="task-due" type="datetime-local" value={draft.dueAt} onChange={(e) => onDraftChange({ ...draft, dueAt: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-recurrence">반복</Label>
              <select id="task-recurrence" value={draft.recurrence} onChange={(e) => onDraftChange({ ...draft, recurrence: e.target.value as TaskRecurrence })}
                className="h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm text-[var(--sh-text)]">
                {(Object.keys(RECURRENCE_LABEL) as TaskRecurrence[]).map((key) => <option key={key} value={key}>{RECURRENCE_LABEL[key]}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="task-status">상태</Label>
              <select id="task-status" value={draft.status} onChange={(e) => onDraftChange({ ...draft, status: e.target.value as TaskStatus })}
                className="h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm text-[var(--sh-text)]">
                {COLUMNS.map((key) => <option key={key} value={key}>{STATUS_LABEL[key]}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="task-remind">알림</Label>
              <select id="task-remind" value={String(draft.remindMinutes)} onChange={(e) => onDraftChange({ ...draft, remindMinutes: Number(e.target.value) })}
                className="h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm text-[var(--sh-text)]">
                {REMIND_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          </div>

          {editingId && (
            <section className="rounded-lg border border-[var(--sh-border)] p-3" aria-label="서브태스크">
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-xs font-semibold text-[var(--sh-text)]">서브태스크 · 진행률 {progress}%</h4>
                <span className="text-[11px] text-[var(--sh-text-faint)]">{doneCount}/{subtasks.length} 완료</span>
              </div>
              <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-[var(--sh-surface-2)]" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="할 일 진행률">
                <div className="h-full rounded-full bg-[var(--sh-accent)] transition-all" style={{ width: `${progress}%` }} />
              </div>
              {isDone && <p className="mb-2 text-[11px] text-[var(--sh-accent)]">모든 서브태스크를 완료했습니다.</p>}
              <ul className="mb-2 space-y-1">
                {subtasks.map((sub) => (
                  <li key={sub.id} className="group flex items-center gap-2 rounded px-1 py-1 hover:bg-[var(--sh-surface-2)]">
                    <button type="button" aria-label={sub.done ? `${sub.title} 완료 취소` : `${sub.title} 완료`} onClick={() => void toggleSubtask(sub.id)}>
                      {sub.done ? <CheckSquare className="size-4 text-[var(--sh-accent)]" /> : <Square className="size-4 text-[var(--sh-text-faint)]" />}
                    </button>
                    <span className={cn('min-w-0 flex-1 truncate text-xs text-[var(--sh-text)]', sub.done && 'line-through opacity-60')}>{sub.title}</span>
                    <Button size="icon-xs" variant="ghost" aria-label={`${sub.title} 삭제`} onClick={() => void removeSubtask(sub.id)} className="opacity-0 group-hover:opacity-100 focus:opacity-100"><Trash2 /></Button>
                  </li>
                ))}
              </ul>
              <div className="flex gap-1.5">
                <Input value={subTitle} onChange={(e) => setSubTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void addSubtask()} placeholder="서브태스크 추가" className="h-8 text-xs" aria-label="서브태스크 제목" />
                <Button size="sm" variant="outline" disabled={!subTitle.trim()} onClick={() => void addSubtask()}>추가</Button>
              </div>
            </section>
          )}
        </div>
        <DialogFooter>
          {editingId && <Button variant="destructive" className="mr-auto" onClick={() => void removeTask()}><Trash2 /> 삭제</Button>}
          <Button variant="outline" onClick={onClose}>취소</Button>
          <Button disabled={!draft.title.trim() || saving} onClick={onSave}>저장</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

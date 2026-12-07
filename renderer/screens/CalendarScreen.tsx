/**
 * 캘린더 화면 (GOAL-5-2).
 * 월/주/일 보기, 할 일/시험/로컬 이벤트 통합 표시, 이벤트 CRUD, 드래그 이동/리사이즈.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  ChevronLeft, ChevronRight, Plus, LayoutGrid, CalendarRange, CalendarDays,
  Trash2, Edit3, MapPin, X, CalendarCheck, ExternalLink,
} from 'lucide-react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { toDateTimeLocal, fromDateTimeLocal, useCourses, courseName } from '@/components/learn/common';
import { toast } from 'sonner';
import { ColorPicker } from '@/components/ColorPicker';
import type { CalendarEvent, Task, Exam, Course } from '../../shared/learn';
import { expandRecurring } from '../../shared/calendar';

type CalendarView = 'month' | 'week' | 'day';

/** 캘린더에 표시할 통합 항목. local=로컬 이벤트, task=과제 마감, exam=시험. */
type DisplayItem = {
  key: string;
  kind: 'event' | 'task' | 'exam';
  id: string;
  title: string;
  startAt: string;
  endAt: string;
  allDay: boolean;
  color: string | null;
  courseId: string | null;
  remindMinutes: number;
  event?: CalendarEvent;
  task?: Task;
  exam?: Exam;
};

type LayoutItem = { item: DisplayItem; col: number; cols: number };

const REMIND_OPTIONS = [
  { value: 0, label: '알림 없음' },
  { value: 15, label: '15분 전' },
  { value: 30, label: '30분 전' },
  { value: 60, label: '1시간 전' },
  { value: 120, label: '2시간 전' },
  { value: 1440, label: '1일 전' },
];
const DEFAULT_COLORS = ['#6366f1', '#0ea5e9', '#22c55e', '#eab308', '#f97316', '#ef4444', '#ec4899', '#a855f7'];
const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];
const HOUR_HEIGHT_REM = 3.5;
const MAX_RECURRENCE_INSTANCES = 120;

function startOfWeek(date: Date): Date {
  const d = new Date(date);
  d.setDate(d.getDate() - d.getDay());
  d.setHours(0, 0, 0, 0);
  return d;
}
function startOfMonth(date: Date): Date { return new Date(date.getFullYear(), date.getMonth(), 1); }
function addDays(date: Date, days: number): Date { const d = new Date(date); d.setDate(d.getDate() + days); return d; }
function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
}
function itemColor(item: DisplayItem, courses: Course[]): string {
  if (item.color) return item.color;
  if (item.courseId) {
    const c = courses.find((x) => x.id === item.courseId);
    if (c?.color) return c.color;
  }
  if (item.kind === 'exam') return '#ef4444';
  if (item.kind === 'task') return '#6366f1';
  return DEFAULT_COLORS[0];
}
function clamp(n: number, min: number, max: number) { return Math.max(min, Math.min(max, n)); }


/** 겹치는 시간 블록에 열 배치를 계산한다. */
function layoutOverlaps(items: DisplayItem[]): LayoutItem[] {
  const sorted = [...items].sort((a, b) => {
    const d = a.startAt.localeCompare(b.startAt);
    return d !== 0 ? d : a.endAt.localeCompare(b.endAt);
  });
  const clusters: DisplayItem[][] = [];
  let cluster: DisplayItem[] = [];
  let clusterEnd = -1;
  for (const it of sorted) {
    const s = new Date(it.startAt).getTime();
    const e = Math.max(new Date(it.endAt).getTime(), s + 30 * 60_000);
    if (cluster.length === 0 || s < clusterEnd) {
      cluster.push(it);
      clusterEnd = Math.max(clusterEnd, e);
    } else {
      clusters.push(cluster);
      cluster = [it];
      clusterEnd = e;
    }
  }
  if (cluster.length) clusters.push(cluster);

  const result: LayoutItem[] = [];
  for (const group of clusters) {
    const colEnds: number[] = [];
    const placed: Array<{ item: DisplayItem; col: number }> = [];
    for (const it of group) {
      const s = new Date(it.startAt).getTime();
      const e = Math.max(new Date(it.endAt).getTime(), s + 30 * 60_000);
      let col = colEnds.findIndex((ce) => ce <= s);
      if (col === -1) { col = colEnds.length; colEnds.push(e); }
      else colEnds[col] = e;
      placed.push({ item: it, col });
    }
    const cols = Math.max(1, colEnds.length);
    for (const p of placed) result.push({ ...p, cols });
  }
  return result;
}

export function CalendarScreen({ onNavigate }: { onNavigate?: (route: 'tasks' | 'exams') => void }) {
  const { courses } = useCourses();
  const [view, setView] = useState<CalendarView>('month');
  const [currentDate, setCurrentDate] = useState(new Date());
  const [items, setItems] = useState<DisplayItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<CalendarEvent | null>(null);
  const [detailItem, setDetailItem] = useState<DisplayItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [editDate, setEditDate] = useState('');
  const [form, setForm] = useState({ title: '', startAt: '', endAt: '', allDay: false, description: '', location: '', color: '', remindMinutes: 0 });

  const range = useCallback((): { start: Date; end: Date } => {
    if (view === 'month') {
      const s = startOfWeek(startOfMonth(currentDate));
      return { start: s, end: addDays(s, 41) };
    }
    if (view === 'week') {
      const s = startOfWeek(currentDate);
      return { start: s, end: addDays(s, 6) };
    }
    const s = new Date(currentDate); s.setHours(0, 0, 0, 0);
    const e = new Date(currentDate); e.setHours(23, 59, 59, 999);
    return { start: s, end: e };
  }, [view, currentDate]);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { start, end } = range();
      const [evRes, taskRes, examRes] = await Promise.all([
        window.studyhub?.learn.listCalendarEvents({ startAt: start.toISOString(), endAt: end.toISOString() }),
        window.studyhub?.learn.listTasks({ limit: 500 }),
        window.studyhub?.learn.listExams({ limit: 500 }),
      ]);
      const merged: DisplayItem[] = [];
      for (const ev of evRes?.items ?? []) {
        merged.push({ key: `event-${ev.id}`, kind: 'event', id: ev.id, title: ev.title, startAt: ev.startsAt, endAt: ev.endsAt ?? ev.startsAt, allDay: ev.allDay, color: ev.color, courseId: null, remindMinutes: ev.remindMinutes, event: ev });
      }
      for (const rawTask of (taskRes?.items ?? []) as Task[]) {
        if (rawTask.status === 'done' || !rawTask.dueAt) continue;
        for (const t of expandRecurring(rawTask, start, end, MAX_RECURRENCE_INSTANCES)) {
          if (!t.dueAt) continue;
          const d = new Date(t.dueAt);
          if (d < start || d > end) continue;
          merged.push({ key: `task-${t.id}-${t.dueAt}`, kind: 'task', id: t.id, title: t.title, startAt: t.dueAt, endAt: t.dueAt, allDay: false, color: null, courseId: t.courseId, remindMinutes: (rawTask as Task & { remindMinutes?: number }).remindMinutes ?? 0, task: rawTask });
        }
      }
      for (const ex of (examRes?.items ?? []) as Exam[]) {
        const d = new Date(ex.heldAt);
        if (d < start || d > end) continue;
        merged.push({ key: `exam-${ex.id}`, kind: 'exam', id: ex.id, title: ex.title, startAt: ex.heldAt, endAt: ex.heldAt, allDay: false, color: null, courseId: ex.courseId, remindMinutes: (ex as Exam & { remindMinutes?: number }).remindMinutes ?? 0, exam: ex });
      }
      merged.sort((a, b) => a.startAt.localeCompare(b.startAt));
      setItems(merged);
    } catch (e) {
      setError(e instanceof Error ? e.message : '일정을 불러오지 못했습니다.');
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => { queueMicrotask(() => { void loadItems(); }); }, [loadItems]);

  const navigate = (delta: number) => {
    setCurrentDate((prev) => {
      const d = new Date(prev);
      if (view === 'month') d.setMonth(d.getMonth() + delta);
      else if (view === 'week') d.setDate(d.getDate() + delta * 7);
      else d.setDate(d.getDate() + delta);
      return d;
    });
  };

  const itemsForDay = useCallback((date: Date) => items.filter((it) => {
    const s = new Date(it.startAt); const e = new Date(it.endAt);
    const dayStart = new Date(date); dayStart.setHours(0, 0, 0, 0);
    const dayEnd = new Date(date); dayEnd.setHours(23, 59, 59, 999);
    return s <= dayEnd && e >= dayStart;
  }), [items]);

  const openCreate = (date?: Date, hour?: number) => {
    const d = date ?? currentDate;
    const start = new Date(d);
    start.setHours(hour ?? 9, 0, 0, 0);
    const end = new Date(start); end.setHours(start.getHours() + 1);
    setEditingEvent(null);
    setForm({ title: '', startAt: toDateTimeLocal(start.toISOString()), endAt: toDateTimeLocal(end.toISOString()), allDay: false, description: '', location: '', color: '', remindMinutes: 0 });
    setDialogOpen(true);
  };

  const openEdit = (ev: CalendarEvent) => {
    setEditingEvent(ev);
    setForm({ title: ev.title, startAt: toDateTimeLocal(ev.startsAt), endAt: toDateTimeLocal(ev.endsAt), allDay: ev.allDay, description: ev.description ?? '', location: ev.location ?? '', color: ev.color ?? '', remindMinutes: ev.remindMinutes });
    setDialogOpen(true);
  };

  useEffect(() => {
    const onNew = () => openCreate();
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; date?: string }>).detail;
      if (!detail?.id) return;
      if (detail.date) {
        setCurrentDate(new Date(detail.date));
        setView('day');
      }
      void window.studyhub?.learn.getCalendarEvent(detail.id).then((ev) => { if (ev) openEdit(ev); });
    };
    window.addEventListener('studyhub:new-event', onNew);
    window.addEventListener('studyhub:open-calendar-event', onOpen);
    return () => {
      window.removeEventListener('studyhub:new-event', onNew);
      window.removeEventListener('studyhub:open-calendar-event', onOpen);
    };
    // openCreate/openEdit는 최신 currentDate/items를 사용하므로 의도적으로 제외
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDate]);

  const saveEvent = async () => {
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      const startAt = fromDateTimeLocal(form.startAt);
      const endAt = fromDateTimeLocal(form.endAt);
      if (!startAt || !endAt) throw new Error('일시 형식이 올바르지 않습니다.');
      if (!form.allDay && new Date(startAt) >= new Date(endAt)) throw new Error('종료 일시는 시작 일시보다 이후여야 합니다.');
      const payload = { title: form.title.trim(), startsAt: startAt, endsAt: endAt, allDay: form.allDay, description: form.description.trim() || null, location: form.location.trim() || null, color: form.color || null, remindMinutes: form.remindMinutes };
      if (editingEvent) {
        await window.studyhub?.learn.updateCalendarEvent(editingEvent.id, payload);
        toast.success('일정을 수정했습니다.');
      } else {
        await window.studyhub?.learn.createCalendarEvent(payload);
        toast.success('일정을 추가했습니다.');
      }
      setDialogOpen(false);
      await loadItems();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '일정을 저장하지 못했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const deleteEvent = async (ev: CalendarEvent) => {
    try {
      await window.studyhub?.learn.deleteCalendarEvent(ev.id);
      toast.success('일정을 삭제했습니다.');
      setDetailItem(null);
      await loadItems();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '일정을 삭제하지 못했습니다.');
    }
  };

  const handleDrop = async (item: DisplayItem, targetDate: Date) => {
    if (item.kind !== 'event' || !item.event) return;
    const ev = item.event;
    const oldStart = new Date(ev.startsAt);
    const duration = ev.endsAt ? new Date(ev.endsAt).getTime() - oldStart.getTime() : 3600000;
    const newStart = new Date(targetDate);
    newStart.setHours(oldStart.getHours(), oldStart.getMinutes(), 0, 0);
    const newEnd = new Date(newStart.getTime() + Math.max(duration, 30 * 60_000));
    try {
      await window.studyhub?.learn.updateCalendarEvent(ev.id, { startsAt: newStart.toISOString(), endsAt: newEnd.toISOString() });
      toast.success('일정을 이동했습니다.');
      await loadItems();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '일정을 이동하지 못했습니다.');
    }
  };

  const handleResize = async (item: DisplayItem, newEnd: Date) => {
    if (item.kind !== 'event' || !item.event) return;
    const start = new Date(item.event.startsAt);
    if (newEnd <= start) newEnd = new Date(start.getTime() + 30 * 60_000);
    try {
      await window.studyhub?.learn.updateCalendarEvent(item.event.id, { endsAt: newEnd.toISOString() });
      toast.success('일정 시간을 변경했습니다.');
      await loadItems();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '일정 시간을 변경하지 못했습니다.');
    }
  };

  const saveTaskOrExamDate = async () => {
    if (!detailItem) return;
    const iso = fromDateTimeLocal(editDate);
    if (!iso) { toast.error('일시 형식이 올바르지 않습니다.'); return; }
    try {
      if (detailItem.kind === 'task' && detailItem.task) {
        await window.studyhub?.learn.updateTask(detailItem.task.id, { dueAt: iso });
        toast.success('과제 마감일을 수정했습니다.');
      } else if (detailItem.kind === 'exam' && detailItem.exam) {
        await window.studyhub?.learn.updateExam(detailItem.exam.id, { heldAt: iso });
        toast.success('시험 일시를 수정했습니다.');
      } else return;
      setDetailItem(null);
      await loadItems();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '날짜를 수정하지 못했습니다.');
    }
  };

  const openDetail = (item: DisplayItem) => {
    setDetailItem(item);
    const d = item.kind === 'exam' ? item.exam?.heldAt : item.kind === 'task' ? item.task?.dueAt : item.startAt;
    setEditDate(toDateTimeLocal(d ?? item.startAt));
  };

  const today = new Date();
  const periodLabel = view === 'month'
    ? `${currentDate.getFullYear()}년 ${currentDate.getMonth() + 1}월`
    : view === 'week'
      ? `${startOfWeek(currentDate).getMonth() + 1}월 ${startOfWeek(currentDate).getDate()}일 ~ ${addDays(startOfWeek(currentDate), 6).getDate()}일`
      : `${currentDate.getFullYear()}년 ${currentDate.getMonth() + 1}월 ${currentDate.getDate()}일`;

  return (
    <div className="flex h-full flex-col bg-[var(--sh-bg)]">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--sh-border)] px-4 py-2.5">
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-xs" onClick={() => navigate(-1)} aria-label="이전 기간"><ChevronLeft className="size-4" /></Button>
          <div className="w-44 text-center text-sm font-semibold text-[var(--sh-text)]">{periodLabel}</div>
          <Button variant="ghost" size="icon-xs" onClick={() => navigate(1)} aria-label="다음 기간"><ChevronRight className="size-4" /></Button>
        </div>
        <Button variant="outline" size="xs" onClick={() => setCurrentDate(new Date())}><CalendarCheck className="size-3.5" /> 오늘</Button>
        <div className="ml-auto flex items-center gap-0.5 rounded-md bg-[var(--sh-surface-2)] p-0.5" role="group" aria-label="캘린더 보기">
          {(['month', 'week', 'day'] as CalendarView[]).map((v) => (
            <Button key={v} variant={view === v ? 'secondary' : 'ghost'} size="icon-xs" aria-pressed={view === v} onClick={() => setView(v)} aria-label={`${v === 'month' ? '월' : v === 'week' ? '주' : '일'} 보기`}>
              {v === 'month' ? <LayoutGrid className="size-4" /> : v === 'week' ? <CalendarRange className="size-4" /> : <CalendarDays className="size-4" />}
            </Button>
          ))}
        </div>
        <Button size="xs" onClick={() => openCreate()}><Plus className="size-3.5" /> 일정 추가</Button>
      </header>

      <div className="min-h-0 flex-1 overflow-hidden">
        {loading ? (
          <div className="flex h-full items-center justify-center text-sm text-[var(--sh-text-muted)]">불러오는 중…</div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <p className="text-sm text-[var(--sh-danger-text)]">{error}</p>
            <Button variant="outline" size="xs" onClick={() => void loadItems()}>다시 시도</Button>
          </div>
        ) : view === 'month' ? (
          <MonthView currentDate={currentDate} itemsForDay={itemsForDay} courses={courses} today={today} onDayClick={openCreate} onItemClick={openDetail} onDrop={handleDrop} />
        ) : view === 'week' ? (
          <WeekView currentDate={currentDate} itemsForDay={itemsForDay} courses={courses} today={today} onSlotClick={openCreate} onItemClick={openDetail} onResize={handleResize} />
        ) : (
          <DayView currentDate={currentDate} itemsForDay={itemsForDay} courses={courses} today={today} onSlotClick={openCreate} onItemClick={openDetail} onResize={handleResize} />
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingEvent ? '일정 수정' : '새 일정'}</DialogTitle>
            <DialogDescription>일정 정보를 입력하고 저장하세요.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid gap-1.5">
              <Label htmlFor="event-title">제목</Label>
              <Input id="event-title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="예: 팀 회의" autoFocus />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="event-start">시작</Label>
                <Input id="event-start" type="datetime-local" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="event-end">종료</Label>
                <Input id="event-end" type="datetime-local" value={form.endAt} onChange={(e) => setForm({ ...form, endAt: e.target.value })} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-[var(--sh-text)]">
              <input id="event-all-day" type="checkbox" checked={form.allDay} onChange={(e) => setForm({ ...form, allDay: e.target.checked })} className="size-4 accent-[var(--sh-accent)]" />
              종일 일정
            </label>
            <div className="grid gap-1.5">
              <Label htmlFor="event-location">장소</Label>
              <Input id="event-location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="예: 회의실 A" />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="event-description">설명</Label>
              <Textarea id="event-description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="선택 사항" rows={2} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label>색상</Label>
                <ColorPicker value={form.color} onChange={(c) => setForm({ ...form, color: c })} colors={DEFAULT_COLORS} />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="event-remind">알림</Label>
                <Select value={String(form.remindMinutes)} onValueChange={(v) => setForm({ ...form, remindMinutes: Number(v) })}>
                  <SelectTrigger id="event-remind"><SelectValue /></SelectTrigger>
                  <SelectContent>{REMIND_OPTIONS.map((o) => <SelectItem key={o.value} value={String(o.value)}>{o.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>취소</Button>
            <Button disabled={saving || !form.title.trim()} onClick={() => void saveEvent()}>{saving ? '저장 중…' : '저장'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!detailItem} onOpenChange={(o) => !o && setDetailItem(null)}>
        <DialogContent className="sm:max-w-md">
          {detailItem && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <span className="size-3 shrink-0 rounded-full" style={{ backgroundColor: itemColor(detailItem, courses) }} />
                  <span className="truncate">{detailItem.title}</span>
                </DialogTitle>
                <DialogDescription>
                  {detailItem.kind === 'task' ? '과제 마감' : detailItem.kind === 'exam' ? '시험' : '로컬 일정'}
                  {detailItem.courseId ? ` · ${courseName(courses, detailItem.courseId)}` : ''}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2 py-2 text-sm text-[var(--sh-text)]">
                <p>{detailItem.allDay ? '종일' : `${formatTime(detailItem.startAt)}${detailItem.kind === 'event' ? ` ~ ${formatTime(detailItem.endAt)}` : ''}`}</p>
                <p className="text-[var(--sh-text-muted)]">{new Date(detailItem.startAt).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })}</p>
                {detailItem.event?.location && <p className="flex items-center gap-1 text-[var(--sh-text-muted)]"><MapPin className="size-3.5" />{detailItem.event.location}</p>}
                {detailItem.event?.description && <p className="text-[var(--sh-text-muted)]">{detailItem.event.description}</p>}
                {(detailItem.kind === 'task' || detailItem.kind === 'exam') && (
                  <div className="grid gap-1.5 pt-1">
                    <Label htmlFor="detail-date">{detailItem.kind === 'task' ? '마감 일시 수정' : '시험 일시 수정'}</Label>
                    <div className="flex gap-2">
                      <Input id="detail-date" type="datetime-local" value={editDate} onChange={(e) => setEditDate(e.target.value)} />
                      <Button size="sm" variant="outline" onClick={() => void saveTaskOrExamDate()}>저장</Button>
                    </div>
                  </div>
                )}
              </div>
              <DialogFooter className="gap-2 sm:gap-0">
                {detailItem.kind === 'event' && detailItem.event ? (
                  <>
                    <Button variant="outline" onClick={() => { openEdit(detailItem.event!); setDetailItem(null); }}><Edit3 className="size-3.5" /> 수정</Button>
                    <Button variant="destructive" onClick={() => void deleteEvent(detailItem.event!)}><Trash2 className="size-3.5" /> 삭제</Button>
                  </>
                ) : (
                  <>
                    {onNavigate && (detailItem.kind === 'task' || detailItem.kind === 'exam') && (
                      <Button variant="outline" onClick={() => { onNavigate(detailItem.kind === 'task' ? 'tasks' : 'exams'); setDetailItem(null); }}>
                        <ExternalLink className="size-3.5" /> {detailItem.kind === 'task' ? '과제 화면 열기' : '시험 화면 열기'}
                      </Button>
                    )}
                    <Button variant="outline" onClick={() => setDetailItem(null)}><X className="size-3.5" /> 닫기</Button>
                  </>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---------- 월 보기 ---------- */
function MonthView({ currentDate, itemsForDay, courses, today, onDayClick, onItemClick, onDrop }: {
  currentDate: Date; itemsForDay: (d: Date) => DisplayItem[]; courses: Course[]; today: Date;
  onDayClick: (d: Date) => void; onItemClick: (i: DisplayItem) => void; onDrop: (i: DisplayItem, d: Date) => void;
}) {
  const monthStart = startOfMonth(currentDate);
  const gridStart = startOfWeek(monthStart);
  const weeks: Date[][] = [];
  for (let w = 0; w < 6; w++) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(gridStart, w * 7 + i)));
  const [dragItem, setDragItem] = useState<DisplayItem | null>(null);

  return (
    <div className="flex h-full flex-col p-2">
      <div className="grid grid-cols-7 gap-1 pb-1">
        {WEEKDAY_LABELS.map((d, i) => (
          <div key={d} className={cn('text-center text-xs font-medium', i === 0 ? 'text-[var(--sh-danger-text)]' : i === 6 ? 'text-[var(--sh-accent-text)]' : 'text-[var(--sh-text-muted)]')}>{d}</div>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 gap-1">
        {weeks.flat().map((date) => {
          const dayItems = itemsForDay(date);
          const inMonth = date.getMonth() === currentDate.getMonth();
          const isToday = isSameDay(date, today);
          return (
            <div
              key={date.toISOString()}
              role="button"
              tabIndex={0}
              className={cn('flex min-h-0 flex-col rounded-md border border-[var(--sh-border)] p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--sh-accent)]', !inMonth && 'opacity-50', isToday && 'border-[var(--sh-accent)] bg-[var(--sh-accent)]/5')}
              onClick={() => onDayClick(date)}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDayClick(date); } }}
              onDragOver={(e) => { if (dragItem) e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); if (dragItem) { onDrop(dragItem, date); setDragItem(null); } }}
              aria-label={`${date.getMonth() + 1}월 ${date.getDate()}일`}
            >
              <div className={cn('text-xs font-medium', isToday ? 'text-[var(--sh-accent)]' : 'text-[var(--sh-text-muted)]')}>{date.getDate()}</div>
              <div className="mt-0.5 min-h-0 flex-1 space-y-0.5 overflow-y-auto">
                {dayItems.slice(0, 3).map((it) => (
                  <div
                    key={it.key}
                    role="button"
                    tabIndex={0}
                    draggable={it.kind === 'event'}
                    onDragStart={() => setDragItem(it)}
                    onDragEnd={() => setDragItem(null)}
                    className="cursor-pointer truncate rounded px-1 py-0.5 text-[10px] text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
                    style={{ backgroundColor: itemColor(it, courses) }}
                    onClick={(e) => { e.stopPropagation(); onItemClick(it); }}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onItemClick(it); } }}
                    aria-label={`${it.title} 상세 보기`}
                  >
                    {it.kind === 'exam' ? '📝 ' : it.kind === 'task' ? '✓ ' : ''}{it.title}
                  </div>
                ))}
                {dayItems.length > 3 && <div className="text-center text-[9px] text-[var(--sh-text-faint)]">+{dayItems.length - 3}개</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TimedBlock({ layout, courses, onItemClick, onResize }: {
  layout: LayoutItem; courses: Course[]; onItemClick: (i: DisplayItem) => void; onResize: (i: DisplayItem, end: Date) => void;
}) {
  const { item: it, col, cols } = layout;
  const start = new Date(it.startAt);
  const end = new Date(it.endAt);
  const startMin = start.getHours() * 60 + start.getMinutes();
  const endMin = Math.max(end.getHours() * 60 + end.getMinutes(), startMin + 30);
  const top = (startMin / 60) * HOUR_HEIGHT_REM;
  const height = Math.max(((endMin - startMin) / 60) * HOUR_HEIGHT_REM, 1.25);
  const width = 100 / cols;
  const left = col * width;
  const resizing = useRef<{ y: number; endMin: number } | null>(null);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (it.kind !== 'event') return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    resizing.current = { y: e.clientY, endMin };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizing.current || it.kind !== 'event') return;
    const remPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const deltaRem = (e.clientY - resizing.current.y) / remPx;
    const deltaMin = (deltaRem / HOUR_HEIGHT_REM) * 60;
    const nextMin = clamp(Math.round((resizing.current.endMin + deltaMin) / 15) * 15, startMin + 30, 24 * 60);
    const nextEnd = new Date(start);
    nextEnd.setHours(0, nextMin, 0, 0);
    (e.currentTarget.parentElement as HTMLElement).dataset.previewEnd = nextEnd.toISOString();
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizing.current || it.kind !== 'event') return;
    const preview = (e.currentTarget.parentElement as HTMLElement).dataset.previewEnd;
    resizing.current = null;
    delete (e.currentTarget.parentElement as HTMLElement).dataset.previewEnd;
    if (preview) onResize(it, new Date(preview));
  };

  return (
    <div
      className="absolute overflow-hidden rounded px-1 py-0.5 text-[10px] text-white"
      style={{ top: `${top}rem`, height: `${height}rem`, left: `calc(${left}% + 2px)`, width: `calc(${width}% - 4px)`, backgroundColor: itemColor(it, courses), zIndex: 5 + col }}
    >
      <button type="button" className="block w-full truncate text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70" onClick={(e) => { e.stopPropagation(); onItemClick(it); }}>
        {it.title}
      </button>
      {!it.allDay && <div className="truncate text-[9px] opacity-90">{formatTime(it.startAt)}–{formatTime(it.endAt)}</div>}
      {it.kind === 'event' && (
        <div
          role="separator"
          aria-label="기간 조절"
          className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize bg-black/10"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        />
      )}
    </div>
  );
}

/* ---------- 주 보기 ---------- */
function WeekView({ currentDate, itemsForDay, courses, today, onSlotClick, onItemClick, onResize }: {
  currentDate: Date; itemsForDay: (d: Date) => DisplayItem[]; courses: Course[]; today: Date;
  onSlotClick: (d: Date, h: number) => void; onItemClick: (i: DisplayItem) => void; onResize: (i: DisplayItem, end: Date) => void;
}) {
  const weekStart = startOfWeek(currentDate);
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const hours = Array.from({ length: 24 }, (_, i) => i);
  return (
    <div className="flex h-full overflow-auto">
      <div className="w-14 shrink-0 border-r border-[var(--sh-border)]">
        <div className="h-10" />
        {hours.map((h) => <div key={h} className="flex h-14 items-start justify-end pr-1 text-[10px] text-[var(--sh-text-faint)]">{h}:00</div>)}
      </div>
      <div className="grid min-w-0 flex-1 grid-cols-7">
        {days.map((d, di) => {
          const dayItems = itemsForDay(d);
          const isToday = isSameDay(d, today);
          const allDay = dayItems.filter((it) => it.allDay);
          const timedLayouts = layoutOverlaps(dayItems.filter((it) => !it.allDay));
          return (
            <div key={d.toISOString()} className="min-w-0 border-r border-[var(--sh-border)]/50">
              <div className={cn('sticky top-0 z-20 border-b border-[var(--sh-border)] bg-[var(--sh-bg)] px-1 py-1 text-center text-xs', isToday && 'text-[var(--sh-accent)]', di === 0 && 'text-[var(--sh-danger-text)]', di === 6 && 'text-[var(--sh-accent-text)]')}>
                <div>{WEEKDAY_LABELS[di]}</div>
                <div className="font-semibold">{d.getDate()}</div>
                {allDay.length > 0 && (
                  <div className="mt-1 space-y-0.5">
                    {allDay.slice(0, 2).map((it) => (
                      <button key={it.key} type="button" className="block w-full truncate rounded px-1 text-[9px] text-white" style={{ backgroundColor: itemColor(it, courses) }} onClick={() => onItemClick(it)}>{it.title}</button>
                    ))}
                  </div>
                )}
              </div>
              <div className="relative">
                {hours.map((h) => (
                  <button key={h} type="button" className="block h-14 w-full border-b border-[var(--sh-border)]/30 text-left" aria-label={`${d.getMonth() + 1}월 ${d.getDate()}일 ${h}시 일정 추가`} onClick={() => onSlotClick(d, h)} />
                ))}
                {timedLayouts.map((l) => <TimedBlock key={l.item.key} layout={l} courses={courses} onItemClick={onItemClick} onResize={onResize} />)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- 일 보기 ---------- */
function DayView({ currentDate, itemsForDay, courses, today, onSlotClick, onItemClick, onResize }: {
  currentDate: Date; itemsForDay: (d: Date) => DisplayItem[]; courses: Course[]; today: Date;
  onSlotClick: (d: Date, h: number) => void; onItemClick: (i: DisplayItem) => void; onResize: (i: DisplayItem, end: Date) => void;
}) {
  const dayItems = itemsForDay(currentDate);
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const isToday = isSameDay(currentDate, today);
  const allDay = dayItems.filter((it) => it.allDay);
  const timedLayouts = layoutOverlaps(dayItems.filter((it) => !it.allDay));
  return (
    <div className="flex h-full overflow-auto">
      <div className="w-14 shrink-0 border-r border-[var(--sh-border)]">
        <div className="h-10" />
        {hours.map((h) => <div key={h} className="flex h-14 items-start justify-end pr-1 text-[10px] text-[var(--sh-text-faint)]">{h}:00</div>)}
      </div>
      <div className="min-w-0 flex-1">
        <div className={cn('sticky top-0 z-20 border-b border-[var(--sh-border)] bg-[var(--sh-bg)] px-3 py-2 text-sm font-semibold', isToday && 'text-[var(--sh-accent)]')}>
          {WEEKDAY_LABELS[currentDate.getDay()]}요일 · {currentDate.getMonth() + 1}월 {currentDate.getDate()}일
          {isToday && <span className="ml-2 rounded bg-[var(--sh-accent)] px-1.5 py-0.5 text-[10px] text-[var(--sh-on-accent)]">오늘</span>}
          {allDay.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{allDay.map((it) => <button key={it.key} type="button" className="rounded px-1.5 py-0.5 text-[10px] font-normal text-white" style={{ backgroundColor: itemColor(it, courses) }} onClick={() => onItemClick(it)}>{it.title}</button>)}</div>}
        </div>
        <div className="relative">
          {hours.map((h) => <button key={h} type="button" className="block h-14 w-full border-b border-[var(--sh-border)]/30 text-left" aria-label={`${h}시 일정 추가`} onClick={() => onSlotClick(currentDate, h)} />)}
          {timedLayouts.map((l) => <TimedBlock key={l.item.key} layout={l} courses={courses} onItemClick={onItemClick} onResize={onResize} />)}
        </div>
      </div>
    </div>
  );
}

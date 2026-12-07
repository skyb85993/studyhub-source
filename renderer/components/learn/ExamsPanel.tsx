/**
 * 시험 관리 패널 (GOAL-5-1).
 * 과목/일시/장소/배점, 강의 연결 또는 텍스트 범위, 준비 체크리스트, D-day와 상세 화면을 제공한다.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Plus, Pencil, Trash2, GraduationCap, MapPin, ClipboardList, CheckSquare, Square, BookMarked,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { Course, Exam, ExamPrepItem, ExamScope, Lecture } from '../../../shared/learn';
import { dDay, EmptyState, errorMessage, formatDateTime, fromDateTimeLocal, toDateTimeLocal } from './common';

type Draft = {
  courseId: string; title: string; heldAt: string; place: string; weightPct: string; remindMinutes: number;
};
const REMIND_OPTIONS = [
  { value: 0, label: '알림 없음' },
  { value: 15, label: '15분 전' },
  { value: 30, label: '30분 전' },
  { value: 60, label: '1시간 전' },
  { value: 120, label: '2시간 전' },
  { value: 1440, label: '1일 전' },
];
const emptyDraft = (courseId = ''): Draft => ({ courseId, title: '', heldAt: '', place: '', weightPct: '', remindMinutes: 0 });

export function ExamsPanel({ initialCourseId }: { initialCourseId?: string }) {
  const [exams, setExams] = useState<Exam[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [lectures, setLectures] = useState<Lecture[]>([]);
  const [loading, setLoading] = useState(true);
  const [courseFilter, setCourseFilter] = useState(initialCourseId ?? '');
  const [draft, setDraft] = useState<Draft>(emptyDraft(initialCourseId ?? ''));
  const [draftOpen, setDraftOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadCourses = useCallback(async () => {
    const res = await window.studyhub?.learn.listCourses({ includeArchived: true });
    setCourses(res?.items ?? []);
  }, []);

  const loadLectures = useCallback(async (courseId: string) => {
    const res = await window.studyhub?.learn.listLectures(courseId);
    setLectures(res?.items ?? []);
  }, []);

  const loadExams = useCallback(async () => {
    const res = await window.studyhub?.learn.listExams({ courseId: courseFilter || undefined, limit: 5000 });
    setExams(res?.items ?? []);
  }, [courseFilter]);

  useEffect(() => {
    let active = true;
    void (async () => {
      setLoading(true);
      try {
        await Promise.all([loadCourses(), loadExams()]);
      } catch (error) {
        if (active) toast.error(errorMessage(error, '시험 정보를 불러오지 못했습니다.'));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [loadCourses, loadExams]);

  const reload = useCallback(async () => {
    await Promise.all([loadExams(), loadCourses()]);
  }, [loadExams, loadCourses]);

  useEffect(() => {
    if (draft.courseId) queueMicrotask(() => { void loadLectures(draft.courseId).catch(() => setLectures([])); });
    else queueMicrotask(() => setLectures([]));
  }, [draft.courseId, loadLectures]);

  const openCreate = () => {
    setDraft(emptyDraft(courseFilter || courses[0]?.id || ''));
    setDetailId(null);
    setDraftOpen(true);
  };

  const openEdit = (exam: Exam) => {
    setDraft({
      courseId: exam.courseId, title: exam.title,
      heldAt: toDateTimeLocal(exam.heldAt), place: exam.place ?? '',
      weightPct: exam.weightPct === null ? '' : String(exam.weightPct),
      remindMinutes: exam.remindMinutes ?? 0,
    });
    setDetailId(exam.id);
    setDraftOpen(true);
  };

  useEffect(() => {
    const onNew = () => openCreate();
    const onOpen = (event: Event) => {
      const examId = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (!examId) return;
      void window.studyhub?.learn.getExam(examId).then((detail) => {
        if (detail?.exam) openEdit(detail.exam);
      });
    };
    window.addEventListener('studyhub:new-exam', onNew);
    window.addEventListener('studyhub:open-exam', onOpen);
    return () => {
      window.removeEventListener('studyhub:new-exam', onNew);
      window.removeEventListener('studyhub:open-exam', onOpen);
    };
    // openCreate/openEdit는 최신 courses/courseFilter를 사용하므로 의도적으로 제외
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courses, courseFilter]);

  const saveDraft = async () => {
    if (!draft.title.trim() || !draft.courseId || !draft.heldAt || saving) return;
    setSaving(true);
    const payload = {
      courseId: draft.courseId,
      title: draft.title.trim(),
      heldAt: fromDateTimeLocal(draft.heldAt)!,
      place: draft.place.trim() || null,
      weightPct: draft.weightPct.trim() ? Number(draft.weightPct) : null,
      remindMinutes: draft.remindMinutes,
    };
    try {
      if (detailId) await window.studyhub?.learn.updateExam(detailId, payload);
      else await window.studyhub?.learn.createExam(payload);
      setDraftOpen(false);
      setDetailId(null);
      await reload();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
      toast.success(detailId ? '시험을 수정했습니다.' : '시험을 추가했습니다.');
    } catch (error) {
      toast.error(errorMessage(error, '시험을 저장하지 못했습니다.'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (exam: Exam) => {
    try {
      await window.studyhub?.learn.deleteExam(exam.id);
      if (detailId === exam.id) setDetailId(null);
      await reload();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
      toast.success('시험을 삭제했습니다. 휴지통에서 복원할 수 있습니다.');
    } catch (error) {
      toast.error(errorMessage(error, '삭제하지 못했습니다.'));
    }
  };

  const sortedExams = useMemo(() => [...exams].sort((a, b) => a.heldAt.localeCompare(b.heldAt)), [exams]);
  const courseName = (id: string) => courses.find((c) => c.id === id)?.name ?? '삭제된 과목';

  if (loading) {
    return <div className="flex h-full items-center justify-center text-sm text-[var(--sh-text-muted)]">불러오는 중…</div>;
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-[var(--sh-border)] px-4 py-2.5">
        <Button size="sm" onClick={openCreate}><Plus /> 시험 추가</Button>
        <select aria-label="과목 필터" value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)}
          className="h-7 rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-xs text-[var(--sh-text)]">
          <option value="">전체 과목</option>
          {courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
        </select>
        <span className="ml-auto text-[11px] text-[var(--sh-text-faint)]">{exams.length}개</span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {sortedExams.length === 0 ? (
          <EmptyState icon={<GraduationCap className="size-7" />} title="등록된 시험이 없습니다"
            description="시험을 추가하고 범위와 준비 체크리스트를 관리해 보세요." />
        ) : (
          <ul className="space-y-2">
            {sortedExams.map((exam) => {
              const label = dDay(exam.heldAt);
              const past = label.startsWith('D+');
              return (
                <li key={exam.id} className="group flex items-center gap-3 rounded-lg border border-[var(--sh-border)] px-4 py-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-[var(--sh-surface-2)]">
                    <GraduationCap className="size-5 text-[var(--sh-accent)]" aria-hidden="true" />
                  </div>
                  <button type="button" onClick={() => openEdit(exam)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-sm font-medium text-[var(--sh-text)] hover:underline">{exam.title}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--sh-text-faint)]">
                      <span>{courseName(exam.courseId)}</span>
                      <span>{formatDateTime(exam.heldAt)}</span>
                      {exam.place && <span className="inline-flex items-center gap-0.5"><MapPin className="size-3" aria-hidden="true" />{exam.place}</span>}
                      {exam.weightPct !== null && <span>배점 {exam.weightPct}%</span>}
                    </span>
                  </button>
                  <span className={cn('shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold',
                    past ? 'bg-[var(--sh-surface-2)] text-[var(--sh-text-faint)]' : 'bg-[var(--sh-accent)]/10 text-[var(--sh-accent)]')}>
                    {label}
                  </span>
                  <Button size="icon-xs" variant="ghost" aria-label={`${exam.title} 수정`} className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => openEdit(exam)}><Pencil /></Button>
                  <Button size="icon-xs" variant="ghost" aria-label={`${exam.title} 삭제`} onClick={() => void remove(exam)}><Trash2 /></Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ExamDialog
        open={draftOpen}
        editingId={detailId}
        draft={draft}
        courses={courses}
        lectures={lectures}
        saving={saving}
        onDraftChange={setDraft}
        onClose={() => { setDraftOpen(false); setDetailId(null); }}
        onSave={() => void saveDraft()}
      />
    </div>
  );
}

/** 시험 상세/편집 다이얼로그: 범위(강의 연결/텍스트)와 준비 체크리스트를 관리한다. */
function ExamDialog({
  open, editingId, draft, courses, lectures, saving, onDraftChange, onClose, onSave,
}: {
  open: boolean;
  editingId: string | null;
  draft: Draft;
  courses: Course[];
  lectures: Lecture[];
  saving: boolean;
  onDraftChange: (next: Draft) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  const [scopes, setScopes] = useState<ExamScope[]>([]);
  const [prep, setPrep] = useState<ExamPrepItem[]>([]);
  const [scopeLabel, setScopeLabel] = useState('');
  const [scopeContent, setScopeContent] = useState('');
  const [scopeLecture, setScopeLecture] = useState('');
  const [prepTitle, setPrepTitle] = useState('');

  const loadDetail = useCallback(async () => {
    if (!editingId) { setScopes([]); setPrep([]); return; }
    const res = await window.studyhub?.learn.getExam(editingId);
    setScopes(res?.scopes ?? []);
    setPrep(res?.prep ?? []);
  }, [editingId]);

  useEffect(() => {
    if (open) queueMicrotask(() => { void loadDetail().catch(() => { setScopes([]); setPrep([]); }); });
  }, [open, loadDetail]);

  const addScope = async () => {
    if (!editingId || !scopeLabel.trim()) return;
    try {
      await window.studyhub?.learn.addScope({
        examId: editingId,
        label: scopeLabel.trim(),
        content: scopeContent.trim() || undefined,
        lectureId: scopeLecture || null,
      });
      setScopeLabel(''); setScopeContent(''); setScopeLecture('');
      await loadDetail();
    } catch (error) {
      toast.error(errorMessage(error, '시험 범위를 추가하지 못했습니다.'));
    }
  };

  const removeScope = async (id: string) => {
    try {
      await window.studyhub?.learn.deleteScope(id);
      await loadDetail();
    } catch (error) {
      toast.error(errorMessage(error, '범위를 삭제하지 못했습니다.'));
    }
  };

  const addPrep = async () => {
    if (!editingId || !prepTitle.trim()) return;
    try {
      await window.studyhub?.learn.addPrep({ examId: editingId, title: prepTitle.trim() });
      setPrepTitle('');
      await loadDetail();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    } catch (error) {
      toast.error(errorMessage(error, '준비 항목을 추가하지 못했습니다.'));
    }
  };

  const togglePrep = async (id: string) => {
    try {
      await window.studyhub?.learn.togglePrep(id);
      await loadDetail();
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    } catch (error) {
      toast.error(errorMessage(error, '체크 상태를 변경하지 못했습니다.'));
    }
  };

  const removePrep = async (id: string) => {
    try {
      await window.studyhub?.learn.deletePrep(id);
      await loadDetail();
    } catch (error) {
      toast.error(errorMessage(error, '준비 항목을 삭제하지 못했습니다.'));
    }
  };

  const prepDone = prep.filter((item) => item.done).length;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editingId ? '시험 상세 · 수정' : '새 시험'}</DialogTitle>
          <DialogDescription>일시와 장소, 배점을 입력하고 범위와 준비 체크리스트를 관리합니다.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="exam-title">시험 제목</Label>
              <Input id="exam-title" value={draft.title} onChange={(e) => onDraftChange({ ...draft, title: e.target.value })} placeholder="예: 중간고사" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exam-course">과목</Label>
              <select id="exam-course" value={draft.courseId} onChange={(e) => onDraftChange({ ...draft, courseId: e.target.value })}
                className="h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm text-[var(--sh-text)]">
                <option value="">과목 선택</option>
                {courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="exam-datetime">일시</Label>
              <Input id="exam-datetime" type="datetime-local" value={draft.heldAt} onChange={(e) => onDraftChange({ ...draft, heldAt: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exam-place">장소</Label>
              <Input id="exam-place" value={draft.place} onChange={(e) => onDraftChange({ ...draft, place: e.target.value })} placeholder="예: 본관 301호" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exam-weight">배점 (%)</Label>
              <Input id="exam-weight" type="number" min={0} max={100} value={draft.weightPct} onChange={(e) => onDraftChange({ ...draft, weightPct: e.target.value })} placeholder="선택" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="exam-remind">알림</Label>
              <select id="exam-remind" value={String(draft.remindMinutes)} onChange={(e) => onDraftChange({ ...draft, remindMinutes: Number(e.target.value) })}
                className="h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm text-[var(--sh-text)]">
                {REMIND_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
          </div>

          {editingId && (
            <>
              <section className="rounded-lg border border-[var(--sh-border)] p-3" aria-label="시험 범위">
                <div className="mb-2 flex items-center gap-1.5">
                  <BookMarked className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
                  <h4 className="text-xs font-semibold text-[var(--sh-text)]">시험 범위</h4>
                </div>
                <ul className="mb-2 max-h-28 space-y-1 overflow-y-auto">
                  {scopes.length === 0 && <li className="py-1 text-[11px] text-[var(--sh-text-faint)]">등록된 범위가 없습니다.</li>}
                  {scopes.map((scope) => (
                    <li key={scope.id} className="group flex items-start gap-2 rounded px-1 py-1 hover:bg-[var(--sh-surface-2)]">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs text-[var(--sh-text)]">{scope.label}</p>
                        <p className="truncate text-[11px] text-[var(--sh-text-faint)]">
                          {scope.lectureId ? `강의: ${lectures.find((l) => l.id === scope.lectureId)?.title ?? '연결된 강의'}` : scope.content || '직접 입력 범위'}
                        </p>
                      </div>
                      <Button size="icon-xs" variant="ghost" aria-label={`${scope.label} 삭제`} className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => void removeScope(scope.id)}><Trash2 /></Button>
                    </li>
                  ))}
                </ul>
                <div className="grid grid-cols-2 gap-2">
                  <Input value={scopeLabel} onChange={(e) => setScopeLabel(e.target.value)} placeholder="범위 이름" className="h-8 text-xs" aria-label="범위 이름" />
                  <select value={scopeLecture} onChange={(e) => setScopeLecture(e.target.value)} aria-label="연결할 강의"
                    className="h-8 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-xs text-[var(--sh-text)]">
                    <option value="">강의 연결 없음 (텍스트 입력)</option>
                    {lectures.map((lecture) => <option key={lecture.id} value={lecture.id}>{lecture.week ? `${lecture.week}주차 · ` : ''}{lecture.title}</option>)}
                  </select>
                </div>
                <div className="mt-2 flex gap-1.5">
                  <Input value={scopeContent} onChange={(e) => setScopeContent(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void addScope()}
                    placeholder={scopeLecture ? '범위 메모 (선택)' : '범위 내용 (예: 3장~5장)'} className="h-8 text-xs" aria-label="범위 내용" />
                  <Button size="sm" variant="outline" disabled={!scopeLabel.trim()} onClick={() => void addScope()}>추가</Button>
                </div>
              </section>

              <section className="rounded-lg border border-[var(--sh-border)] p-3" aria-label="준비 체크리스트">
                <div className="mb-2 flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <ClipboardList className="size-4 text-[var(--sh-text-faint)]" aria-hidden="true" />
                    <h4 className="text-xs font-semibold text-[var(--sh-text)]">준비 체크리스트</h4>
                  </div>
                  <span className="text-[11px] text-[var(--sh-text-faint)]">{prepDone}/{prep.length} 완료</span>
                </div>
                <ul className="mb-2 max-h-28 space-y-1 overflow-y-auto">
                  {prep.length === 0 && <li className="py-1 text-[11px] text-[var(--sh-text-faint)]">준비 항목이 없습니다.</li>}
                  {prep.map((item) => (
                    <li key={item.id} className="group flex items-center gap-2 rounded px-1 py-1 hover:bg-[var(--sh-surface-2)]">
                      <button type="button" aria-label={item.done ? `${item.title} 완료 취소` : `${item.title} 완료`} onClick={() => void togglePrep(item.id)}>
                        {item.done ? <CheckSquare className="size-4 text-[var(--sh-accent)]" /> : <Square className="size-4 text-[var(--sh-text-faint)]" />}
                      </button>
                      <span className={cn('min-w-0 flex-1 truncate text-xs text-[var(--sh-text)]', item.done && 'line-through opacity-60')}>{item.title}</span>
                      <Button size="icon-xs" variant="ghost" aria-label={`${item.title} 삭제`} className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => void removePrep(item.id)}><Trash2 /></Button>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-1.5">
                  <Input value={prepTitle} onChange={(e) => setPrepTitle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void addPrep()}
                    placeholder="준비 항목 추가" className="h-8 text-xs" aria-label="준비 항목 제목" />
                  <Button size="sm" variant="outline" disabled={!prepTitle.trim()} onClick={() => void addPrep()}>추가</Button>
                </div>
              </section>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>취소</Button>
          <Button disabled={!draft.title.trim() || !draft.courseId || !draft.heldAt || saving} onClick={onSave}>저장</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

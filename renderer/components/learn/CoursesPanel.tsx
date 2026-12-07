/**
 * 학기/과목/강의/자료 관리 패널 (GOAL-5-1).
 * 과목 색상·아이콘·보관, 강의 주차별 그룹화, 인덱스 파일 연결을 제공한다.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen, Plus, Pencil, Trash2, Archive, ArchiveRestore, Link2, GraduationCap, FolderOpen,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import type { Course, Lecture, Material, Term } from '../../../shared/learn';
import type { SearchResultItem } from '../../../shared/ipc';
import { EmptyState, errorMessage, formatDateTime } from './common';

const COLORS = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#a855f7', '#64748b'];
const ICONS = ['📘', '📗', '📕', '📙', '🧮', '🔬', '📝', '🎯'];

export function CoursesPanel() {
  const [terms, setTerms] = useState<Term[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [lectures, setLectures] = useState<Lecture[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [selectedTerm, setSelectedTerm] = useState<string | null>(null);
  const [selectedCourse, setSelectedCourse] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [termDialog, setTermDialog] = useState<{ term?: Term } | null>(null);
  const [courseDialog, setCourseDialog] = useState<{ course?: Course } | null>(null);
  const [lectureDialog, setLectureDialog] = useState<{ lecture?: Lecture } | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [termName, setTermName] = useState('');
  const [courseDraft, setCourseDraft] = useState({ name: '', instructor: '', color: COLORS[0], icon: ICONS[0] });
  const [lectureDraft, setLectureDraft] = useState({ title: '', week: '' });
  const [fileQuery, setFileQuery] = useState('');
  const [fileResults, setFileResults] = useState<SearchResultItem[]>([]);
  const [attachLecture, setAttachLecture] = useState('');
  const [saving, setSaving] = useState(false);

  const loadTerms = useCallback(async () => {
    const res = await window.studyhub?.learn.listTerms();
    setTerms(res?.items ?? []);
    setSelectedTerm((current) => current ?? res?.items[0]?.id ?? null);
  }, []);

  const loadCourses = useCallback(async () => {
    const res = await window.studyhub?.learn.listCourses({ includeArchived: true });
    setCourses(res?.items ?? []);
  }, []);

  const loadLectures = useCallback(async (courseId: string) => {
    const res = await window.studyhub?.learn.listLectures(courseId);
    setLectures(res?.items ?? []);
  }, []);

  const loadMaterials = useCallback(async (courseId: string) => {
    const res = await window.studyhub?.learn.listMaterials({ courseId });
    setMaterials(res?.items ?? []);
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      setLoading(true);
      try {
        await Promise.all([loadTerms(), loadCourses()]);
      } catch (error) {
        if (active) toast.error(errorMessage(error, '학습 정보를 불러오지 못했습니다.'));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [loadTerms, loadCourses]);

  useEffect(() => {
    if (selectedCourse) {
      queueMicrotask(() => {
        void loadLectures(selectedCourse).catch(() => toast.error('강의 목록을 불러오지 못했습니다.'));
        void loadMaterials(selectedCourse).catch(() => toast.error('자료 목록을 불러오지 못했습니다.'));
      });
    } else {
      queueMicrotask(() => {
        setLectures([]);
        setMaterials([]);
      });
    }
  }, [selectedCourse, loadLectures, loadMaterials]);

  const visibleCourses = useMemo(
    () => courses.filter((course) => !selectedTerm || course.termId === selectedTerm),
    [courses, selectedTerm],
  );
  const course = courses.find((c) => c.id === selectedCourse) ?? null;
  const groupedLectures = useMemo(() => {
    const groups = new Map<string, Lecture[]>();
    for (const lecture of lectures) {
      const key = lecture.week ? `${lecture.week}주차` : '주차 미지정';
      const list = groups.get(key) ?? [];
      list.push(lecture);
      groups.set(key, list);
    }
    return [...groups.entries()];
  }, [lectures]);

  const saveTerm = async () => {
    if (!termName.trim()) return;
    setSaving(true);
    try {
      if (termDialog?.term) {
        await window.studyhub?.learn.updateTerm(termDialog.term.id, { name: termName.trim() });
      } else {
        await window.studyhub?.learn.createTerm({ name: termName.trim() });
      }
      setTermDialog(null);
      setTermName('');
      await loadTerms();
      toast.success('학기를 저장했습니다.');
    } catch (error) {
      toast.error(errorMessage(error, '학기를 저장하지 못했습니다.'));
    } finally {
      setSaving(false);
    }
  };

  const saveCourse = async () => {
    if (!courseDraft.name.trim() || !selectedTerm) return;
    setSaving(true);
    try {
      if (courseDialog?.course) {
        await window.studyhub?.learn.updateCourse(courseDialog.course.id, {
          name: courseDraft.name, instructor: courseDraft.instructor || null,
          color: courseDraft.color, icon: courseDraft.icon,
        });
      } else {
        await window.studyhub?.learn.createCourse({
          termId: selectedTerm, name: courseDraft.name,
          instructor: courseDraft.instructor || null, color: courseDraft.color, icon: courseDraft.icon,
        });
      }
      setCourseDialog(null);
      await loadCourses();
      toast.success('과목을 저장했습니다.');
    } catch (error) {
      toast.error(errorMessage(error, '과목을 저장하지 못했습니다.'));
    } finally {
      setSaving(false);
    }
  };

  const saveLecture = async () => {
    if (!lectureDraft.title.trim() || !selectedCourse) return;
    setSaving(true);
    try {
      const week = lectureDraft.week.trim() ? Number(lectureDraft.week) : null;
      if (lectureDialog?.lecture) {
        await window.studyhub?.learn.updateLecture(lectureDialog.lecture.id, { title: lectureDraft.title, week });
      } else {
        await window.studyhub?.learn.createLecture({ courseId: selectedCourse, title: lectureDraft.title, week });
      }
      setLectureDialog(null);
      await loadLectures(selectedCourse);
      toast.success('강의를 저장했습니다.');
    } catch (error) {
      toast.error(errorMessage(error, '강의를 저장하지 못했습니다.'));
    } finally {
      setSaving(false);
    }
  };

  const searchFiles = async (query: string) => {
    setFileQuery(query);
    if (query.trim().length < 2) { setFileResults([]); return; }
    try {
      const res = await window.studyhub?.search.query({ query, limit: 12 });
      setFileResults(res?.items ?? []);
    } catch {
      setFileResults([]);
    }
  };

  const attachFile = async (file: SearchResultItem) => {
    if (!selectedCourse) return;
    try {
      await window.studyhub?.learn.attachMaterial({
        courseId: selectedCourse,
        lectureId: attachLecture || null,
        fileId: file.id,
        title: file.name,
      });
      setAttachOpen(false);
      setFileQuery('');
      setFileResults([]);
      await loadMaterials(selectedCourse);
      toast.success('자료를 연결했습니다.');
    } catch (error) {
      toast.error(errorMessage(error, '파일을 연결하지 못했습니다.'));
    }
  };

  if (loading) {
    return <div className="flex h-full items-center justify-center text-sm text-[var(--sh-text-muted)]">불러오는 중…</div>;
  }

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-64 shrink-0 flex-col border-r border-[var(--sh-border)]" aria-label="학기 및 과목 목록">
        <div className="flex items-center justify-between border-b border-[var(--sh-border)] px-3 py-2">
          <span className="text-xs font-semibold text-[var(--sh-text-muted)]">학기 / 과목</span>
          <Button size="icon-xs" variant="ghost" aria-label="학기 추가" onClick={() => { setTermName(''); setTermDialog({}); }}>
            <Plus />
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {terms.length === 0 && (
            <EmptyState icon={<GraduationCap className="size-6" />} title="학기가 없습니다" description="학기를 추가한 뒤 과목을 등록해 주세요." />
          )}
          {terms.map((term) => (
            <section key={term.id} className="mb-3">
              <div className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSelectedTerm(term.id === selectedTerm ? null : term.id)}
                  className={cn(
                    'min-w-0 flex-1 truncate rounded px-2 py-1 text-left text-xs font-semibold',
                    term.id === selectedTerm ? 'bg-[var(--sh-surface-2)] text-[var(--sh-text)]' : 'text-[var(--sh-text-muted)] hover:bg-[var(--sh-surface-2)]',
                  )}
                >
                  {term.name}
                </button>
                <Button size="icon-xs" variant="ghost" aria-label={`${term.name} 수정`} className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => { setTermName(term.name); setTermDialog({ term }); }}>
                  <Pencil />
                </Button>
              </div>
              {term.id === selectedTerm && (
                <div className="mt-1 space-y-0.5 pl-2">
                  {visibleCourses.map((item) => (
                    <div key={item.id} className="group flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedCourse(item.id)}
                        aria-current={item.id === selectedCourse}
                        className={cn(
                          'flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1 text-left text-xs',
                          item.id === selectedCourse ? 'bg-[var(--sh-accent)]/10 text-[var(--sh-text)]' : 'text-[var(--sh-text-muted)] hover:bg-[var(--sh-surface-2)]',
                        )}
                      >
                        <span aria-hidden="true">{item.icon ?? '📘'}</span>
                        <span className="truncate">{item.name}</span>
                        {item.archived && <Archive className="size-3 shrink-0" aria-label="보관됨" />}
                      </button>
                      <Button size="icon-xs" variant="ghost" aria-label={`${item.name} 수정`} className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => {
                        setCourseDraft({ name: item.name, instructor: item.instructor ?? '', color: item.color ?? COLORS[0], icon: item.icon ?? ICONS[0] });
                        setCourseDialog({ course: item });
                      }}>
                        <Pencil />
                      </Button>
                    </div>
                  ))}
                  <Button size="xs" variant="ghost" className="w-full justify-start" onClick={() => {
                    setCourseDraft({ name: '', instructor: '', color: COLORS[0], icon: ICONS[0] });
                    setCourseDialog({});
                  }}>
                    <Plus /> 과목 추가
                  </Button>
                </div>
              )}
            </section>
          ))}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col" aria-label="과목 상세">
        {!course ? (
          <EmptyState icon={<BookOpen className="size-7" />} title="과목을 선택해 주세요" description="왼쪽에서 과목을 선택하면 강의와 자료를 관리할 수 있습니다." />
        ) : (
          <>
            <header className="flex shrink-0 items-center gap-3 border-b border-[var(--sh-border)] px-4 py-3">
              <span className="text-xl" aria-hidden="true">{course.icon ?? '📘'}</span>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-base font-semibold text-[var(--sh-text)]">{course.name}</h2>
                <p className="text-xs text-[var(--sh-text-faint)]">
                  {course.instructor ?? '교수 미지정'}
                  <span className="mx-1.5">·</span>
                  <span className="inline-block size-2 rounded-full align-middle" style={{ backgroundColor: course.color ?? 'var(--sh-text-faint)' }} aria-hidden="true" />
                  {' '}{course.archived ? '보관 중' : '진행 중'}
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={() => void window.studyhub?.learn.updateCourse(course.id, { archived: !course.archived }).then(loadCourses)}>
                {course.archived ? <ArchiveRestore /> : <Archive />}
                {course.archived ? '복원' : '보관'}
              </Button>
              <Button size="sm" variant="outline" onClick={() => void window.studyhub?.learn.deleteCourse(course.id).then(() => {
                setSelectedCourse(null);
                return loadCourses();
              })}>
                <Trash2 /> 삭제
              </Button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--sh-text)]">강의</h3>
                <Button size="sm" onClick={() => { setLectureDraft({ title: '', week: '' }); setLectureDialog({}); }}>
                  <Plus /> 강의 추가
                </Button>
              </div>
              {groupedLectures.length === 0 ? (
                <EmptyState icon={<BookOpen className="size-6" />} title="등록된 강의가 없습니다" description="주차별로 강의를 추가해 주세요." />
              ) : (
                <div className="space-y-4">
                  {groupedLectures.map(([week, items]) => (
                    <section key={week}>
                      <h4 className="mb-1.5 text-xs font-medium text-[var(--sh-text-faint)]">{week}</h4>
                      <div className="space-y-1">
                        {items.map((lecture) => (
                          <div key={lecture.id} className="group flex items-center gap-2 rounded-md border border-[var(--sh-border)] px-3 py-2">
                            <BookOpen className="size-4 shrink-0 text-[var(--sh-text-faint)]" aria-hidden="true" />
                            <span className="min-w-0 flex-1 truncate text-sm text-[var(--sh-text)]">{lecture.title}</span>
                            <Button size="icon-xs" variant="ghost" aria-label={`${lecture.title} 수정`} className="opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => {
                              setLectureDraft({ title: lecture.title, week: lecture.week ? String(lecture.week) : '' });
                              setLectureDialog({ lecture });
                            }}>
                              <Pencil />
                            </Button>
                            <Button size="icon-xs" variant="ghost" aria-label={`${lecture.title} 삭제`} onClick={() => void window.studyhub?.learn.deleteLecture(lecture.id).then(() => loadLectures(course.id))}>
                              <Trash2 />
                            </Button>
                          </div>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}

              <div className="mb-2 mt-6 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--sh-text)]">연결된 자료</h3>
                <Button size="sm" variant="outline" onClick={() => { setAttachLecture(''); setAttachOpen(true); }}>
                  <Link2 /> 인덱스 파일 연결
                </Button>
              </div>
              {materials.length === 0 ? (
                <p className="rounded-md border border-dashed border-[var(--sh-border)] p-4 text-center text-xs text-[var(--sh-text-faint)]">
                  연결된 자료가 없습니다. 인덱싱된 파일을 과목이나 강의에 연결할 수 있습니다.
                </p>
              ) : (
                <ul className="space-y-1">
                  {materials.map((material) => (
                    <li key={material.id} className="flex items-center gap-2 rounded-md border border-[var(--sh-border)] px-3 py-2">
                      <FolderOpen className="size-4 shrink-0 text-[var(--sh-text-faint)]" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs text-[var(--sh-text)]">{material.title}</p>
                        <p className="truncate text-[11px] text-[var(--sh-text-faint)]">{material.filePath}</p>
                      </div>
                      <span className="text-[11px] text-[var(--sh-text-faint)]">{formatDateTime(material.createdAt)}</span>
                      <Button size="icon-xs" variant="ghost" aria-label={`${material.title} 연결 해제`} onClick={() => void window.studyhub?.learn.deleteMaterial(material.id).then(() => loadMaterials(course.id))}>
                        <Trash2 />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </section>

      <Dialog open={termDialog !== null} onOpenChange={(open) => !open && setTermDialog(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{termDialog?.term ? '학기 수정' : '학기 추가'}</DialogTitle>
            <DialogDescription>학기 이름을 입력해 주세요.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="term-name">학기 이름</Label>
            <Input id="term-name" value={termName} onChange={(e) => setTermName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void saveTerm()} placeholder="예: 2026학년도 1학기" autoFocus />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTermDialog(null)}>취소</Button>
            <Button disabled={!termName.trim() || saving} onClick={() => void saveTerm()}>저장</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={courseDialog !== null} onOpenChange={(open) => !open && setCourseDialog(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{courseDialog?.course ? '과목 수정' : '과목 추가'}</DialogTitle>
            <DialogDescription>과목 정보와 색상·아이콘을 설정합니다.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="course-name">과목 이름</Label>
              <Input id="course-name" value={courseDraft.name} onChange={(e) => setCourseDraft({ ...courseDraft, name: e.target.value })} placeholder="예: 자료구조" autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="course-instructor">교수명</Label>
              <Input id="course-instructor" value={courseDraft.instructor} onChange={(e) => setCourseDraft({ ...courseDraft, instructor: e.target.value })} placeholder="선택 사항" />
            </div>
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-medium text-[var(--sh-text-muted)]">색상</legend>
              <div className="flex flex-wrap gap-2">
                {COLORS.map((color) => (
                  <button key={color} type="button" aria-label={`색상 ${color}`} aria-pressed={courseDraft.color === color}
                    onClick={() => setCourseDraft({ ...courseDraft, color })}
                    className={cn('size-6 rounded-full border-2', courseDraft.color === color ? 'border-[var(--sh-text)]' : 'border-transparent')}
                    style={{ backgroundColor: color }} />
                ))}
              </div>
            </fieldset>
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-medium text-[var(--sh-text-muted)]">아이콘</legend>
              <div className="flex flex-wrap gap-1">
                {ICONS.map((icon) => (
                  <button key={icon} type="button" aria-label={`아이콘 ${icon}`} aria-pressed={courseDraft.icon === icon}
                    onClick={() => setCourseDraft({ ...courseDraft, icon })}
                    className={cn('rounded-md border px-2 py-1 text-lg', courseDraft.icon === icon ? 'border-[var(--sh-accent)] bg-[var(--sh-accent)]/10' : 'border-[var(--sh-border)]')}>
                    {icon}
                  </button>
                ))}
              </div>
            </fieldset>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCourseDialog(null)}>취소</Button>
            <Button disabled={!courseDraft.name.trim() || saving} onClick={() => void saveCourse()}>저장</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={lectureDialog !== null} onOpenChange={(open) => !open && setLectureDialog(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{lectureDialog?.lecture ? '강의 수정' : '강의 추가'}</DialogTitle>
            <DialogDescription>강의 제목과 주차를 입력해 주세요.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="lecture-title">강의 제목</Label>
              <Input id="lecture-title" value={lectureDraft.title} onChange={(e) => setLectureDraft({ ...lectureDraft, title: e.target.value })} autoFocus />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lecture-week">주차 (선택)</Label>
              <Input id="lecture-week" type="number" min={1} max={100} value={lectureDraft.week} onChange={(e) => setLectureDraft({ ...lectureDraft, week: e.target.value })} placeholder="예: 3" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLectureDialog(null)}>취소</Button>
            <Button disabled={!lectureDraft.title.trim() || saving} onClick={() => void saveLecture()}>저장</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={attachOpen} onOpenChange={(open) => !open && setAttachOpen(false)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>인덱스 파일 연결</DialogTitle>
            <DialogDescription>승인된 인덱싱 폴더 안의 파일만 연결할 수 있습니다. 원본 파일은 수정되지 않습니다.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="attach-lecture">강의 (선택)</Label>
              <select id="attach-lecture" value={attachLecture} onChange={(e) => setAttachLecture(e.target.value)}
                className="h-9 w-full rounded-md border border-[var(--sh-border)] bg-[var(--sh-surface)] px-2 text-sm text-[var(--sh-text)]">
                <option value="">과목에 직접 연결</option>
                {lectures.map((lecture) => <option key={lecture.id} value={lecture.id}>{lecture.week ? `${lecture.week}주차 · ` : ''}{lecture.title}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="attach-search">파일 검색</Label>
              <Input id="attach-search" value={fileQuery} onChange={(e) => void searchFiles(e.target.value)} placeholder="파일 이름으로 검색 (2자 이상)" autoFocus />
            </div>
            <div className="max-h-56 overflow-y-auto rounded-md border border-[var(--sh-border)]">
              {fileResults.length === 0 ? (
                <p className="p-3 text-center text-xs text-[var(--sh-text-faint)]">검색 결과가 없습니다.</p>
              ) : fileResults.map((file) => (
                <button key={file.id} type="button" onClick={() => void attachFile(file)}
                  className="flex w-full items-center gap-2 border-b border-[var(--sh-border)] px-3 py-2 text-left last:border-0 hover:bg-[var(--sh-surface-2)]">
                  <FolderOpen className="size-4 shrink-0 text-[var(--sh-text-faint)]" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-xs text-[var(--sh-text)]">{file.name}</span>
                  <span className="shrink-0 text-[11px] text-[var(--sh-text-faint)]">{file.ext}</span>
                </button>
              ))}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAttachOpen(false)}>닫기</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

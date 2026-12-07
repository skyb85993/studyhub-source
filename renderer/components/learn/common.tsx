import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import type { Course, TrashedItems } from '../../../shared/learn';

export function useCourses() {
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await window.studyhub?.learn.listCourses({ includeArchived: true });
      setCourses(res?.items ?? []);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { queueMicrotask(() => { void reload(); }); }, [reload]);
  return { courses, loading, reload };
}

export function courseName(courses: Course[], id: string | null): string {
  if (!id) return '과목 없음';
  return courses.find((c) => c.id === id)?.name ?? '삭제된 과목';
}

export function courseColor(courses: Course[], id: string | null): string {
  return courses.find((c) => c.id === id)?.color ?? 'var(--sh-text-faint)';
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '기한 없음';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '기한 없음';
  return new Intl.DateTimeFormat('ko-KR', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

export function formatDate(iso: string | null): string {
  if (!iso) return '일정 미정';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '일정 미정';
  return new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }).format(date);
}

export function dDay(iso: string): string {
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return '—';
  const diff = Math.ceil((target - Date.now()) / 86_400_000);
  if (diff < 0) return `D+${Math.abs(diff)}`;
  if (diff === 0) return 'D-Day';
  return `D-${diff}`;
}

export function EmptyState({ icon, title, description }: { icon: ReactNode; title: string; description: string }) {
  return (
    <div className="flex h-full min-h-32 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      <div className="text-[var(--sh-text-faint)]">{icon}</div>
      <p className="text-sm font-medium text-[var(--sh-text-muted)]">{title}</p>
      <p className="max-w-sm text-xs leading-relaxed text-[var(--sh-text-faint)]">{description}</p>
    </div>
  );
}

/** 오류 메시지를 UserFacingError/일반 Error에서 안전하게 추출한다. */
export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** ISO 문자열을 datetime-local 입력값(로컬 시간)으로 변환한다. */
export function toDateTimeLocal(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

/** datetime-local 입력값을 ISO 문자열로 변환한다. 빈 값은 null. */
export function fromDateTimeLocal(value: string): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

type TrashRow = { id: string; label: string };

/** 소프트 삭제 항목은 엔티티별로 이름 필드가 달라 라벨을 안전하게 추출한다. */
function trashLabel(row: { name?: string; title?: string }): string {
  return row.name ?? row.title ?? '(이름 없음)';
}

/** 소프트 삭제 항목 복원/영구 삭제 다이얼로그. 이미 삭제된 데이터만 조작한다. */
export function TrashDialog({
  open, onOpenChange, onRestored,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRestored: () => void;
}) {
  const [items, setItems] = useState<TrashedItems | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await window.studyhub?.learn.listTrashed();
    setItems(res ?? { terms: [], courses: [], lectures: [], tasks: [], exams: [] });
  }, []);

  useEffect(() => {
    if (open) queueMicrotask(() => { void load().catch(() => setItems(null)); });
  }, [open, load]);

  const groups: Array<{ key: keyof TrashedItems; title: string; restore: (id: string) => Promise<void> }> = [
    { key: 'terms', title: '학기', restore: (id) => window.studyhub!.learn.restoreTerm(id) },
    { key: 'courses', title: '과목', restore: (id) => window.studyhub!.learn.restoreCourse(id) },
    { key: 'lectures', title: '강의', restore: (id) => window.studyhub!.learn.restoreLecture(id) },
    { key: 'tasks', title: '과제/할 일', restore: (id) => window.studyhub!.learn.restoreTask(id) },
    { key: 'exams', title: '시험', restore: (id) => window.studyhub!.learn.restoreExam(id) },
  ];

  const restore = async (fn: (id: string) => Promise<void>, row: TrashRow) => {
    setBusy(true);
    try {
      await fn(row.id);
      await load();
      onRestored();
    } finally {
      setBusy(false);
    }
  };

  const purge = async () => {
    setBusy(true);
    try {
      await window.studyhub?.learn.purgeTrash();
      await load();
      onRestored();
    } finally {
      setBusy(false);
    }
  };

  const total = items ? groups.reduce((sum, group) => sum + items[group.key].length, 0) : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>휴지통</DialogTitle>
          <DialogDescription>삭제한 항목은 30일간 보관되며 그동안 복원할 수 있습니다.</DialogDescription>
        </DialogHeader>
        <div className="max-h-80 space-y-3 overflow-y-auto">
          {items === null && <p className="py-6 text-center text-xs text-[var(--sh-text-faint)]">불러오는 중…</p>}
          {items && total === 0 && <p className="py-6 text-center text-xs text-[var(--sh-text-faint)]">복원할 항목이 없습니다.</p>}
          {items && groups.map((group) => items[group.key].length === 0 ? null : (
            <section key={group.key}>
              <h4 className="mb-1 text-[11px] font-semibold text-[var(--sh-text-faint)]">{group.title}</h4>
              <div className="space-y-1">
                {items[group.key].map((row) => (
                  <div key={row.id} className="flex items-center gap-2 rounded-md border border-[var(--sh-border)] px-2 py-1.5">
                    <Trash2 className="size-3.5 shrink-0 text-[var(--sh-text-faint)]" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-xs text-[var(--sh-text)]">{trashLabel(row)}</span>
                    <Button size="xs" variant="ghost" disabled={busy} onClick={() => void restore(group.restore, { id: row.id, label: trashLabel(row) })}>
                      <RotateCcw /> 복원
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
        <div className="flex justify-end border-t border-[var(--sh-border)] pt-3">
          <Button size="sm" variant="outline" disabled={busy || total === 0} onClick={() => void purge()}>
            30일 지난 항목 영구 삭제
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

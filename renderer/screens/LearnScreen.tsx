/**
 * 학습 관리 화면 (GOAL-5-1).
 * 과목/강의, 과제/할 일, 시험 탭을 제공한다. 라우터에서 시작 탭을 지정할 수 있다.
 */
import { useState } from 'react';
import { BookOpen, CheckSquare, GraduationCap, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { CoursesPanel } from '@/components/learn/CoursesPanel';
import { TasksPanel } from '@/components/learn/TasksPanel';
import { ExamsPanel } from '@/components/learn/ExamsPanel';
import { TrashDialog } from '@/components/learn/common';

export type LearnTab = 'courses' | 'tasks' | 'exams';

export function LearnScreen({ initialTab = 'courses' }: { initialTab?: LearnTab }) {
  const [tab, setTab] = useState<LearnTab>(initialTab);
  const [trashOpen, setTrashOpen] = useState(false);

  return (
    <div className="flex h-full flex-col">
      <header className="flex shrink-0 items-center gap-4 border-b border-[var(--sh-border)] px-6 py-2.5">
        <h1 className="text-base font-bold text-[var(--sh-text)]">학습 관리</h1>
        <div className="flex items-center gap-0.5 rounded-lg bg-[var(--sh-surface-2)] p-0.5" role="tablist" aria-label="학습 관리 탭">
          {([
            { id: 'courses' as LearnTab, label: '과목/강의', icon: BookOpen },
            { id: 'tasks' as LearnTab, label: '과제/할 일', icon: CheckSquare },
            { id: 'exams' as LearnTab, label: '시험', icon: GraduationCap },
          ]).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                tab === id
                  ? 'bg-[var(--sh-surface)] text-[var(--sh-text)] shadow-sm'
                  : 'text-[var(--sh-text-muted)] hover:text-[var(--sh-text)]',
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setTrashOpen(true)}>
          <Trash2 /> 휴지통
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-hidden" role="tabpanel">
        {tab === 'courses' && <CoursesPanel />}
        {tab === 'tasks' && <TasksPanel />}
        {tab === 'exams' && <ExamsPanel />}
      </div>
      <TrashDialog open={trashOpen} onOpenChange={setTrashOpen} onRestored={() => setTab((current) => current)} />
    </div>
  );
}

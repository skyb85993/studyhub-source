/**
 * 커스텀 타이틀바 (창 프레임 대체): 드래그 영역 + 창 제어 버튼.
 * Windows 11에서 검증됨. 최대화 스냅 같은 OS 동작은 프레임을 제거해도 Windows가 처리한다.
 */
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Strings } from '@/lib/strings';
import { cn } from '@/lib/utils';
import { useReducedMotionSafe } from '@/lib/motion';
import {
  Copy,
  GraduationCap,
  Minus,
  Square,
  X,
} from 'lucide-react';

export function Titlebar() {
  const [isMaximized, setIsMaximized] = useState(false);
  const reduced = useReducedMotionSafe();

  useEffect(() => {
    let mounted = true;
    const api = window.studyhub;
    if (!api) return;

    api.window.isMaximized().then((value) => {
      if (mounted) setIsMaximized(value);
    });

    const unsubscribe = api.window.onMaximizedChanged(({ isMaximized: next }) => {
      if (mounted) setIsMaximized(next);
    });

    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const toggleMaximize = () => {
    void window.studyhub?.window.toggleMaximize();
  };

  return (
    <header
      className="flex h-10 shrink-0 select-none items-center justify-between border-b border-[var(--sh-border)] bg-[var(--sh-chrome)]"
      style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      onDoubleClick={toggleMaximize}
      aria-label="창 제목 표시줄"
    >
      <div className="flex h-full items-center gap-2.5 pl-4">
        <span className="grid size-6 place-items-center rounded-md bg-[var(--sh-accent-solid)] text-[var(--sh-on-accent)]">
          <GraduationCap className="size-4" aria-hidden="true" />
        </span>
        <span className="text-[13px] font-semibold tracking-tight text-[var(--sh-text)]">
          {Strings.appTitle}
        </span>
      </div>

      {/* 창 제어 버튼 — 드래그 영역에서 제외 */}
      <div
        className="flex h-full items-stretch"
        style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      >
        <motion.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.9 }}
          onClick={() => void window.studyhub?.window.minimize()}
          title={Strings.titlebar.minimize}
          aria-label={Strings.titlebar.minimize}
          className="flex w-11 items-center justify-center text-[var(--sh-text-muted)] outline-none transition-colors hover:bg-[var(--sh-surface-2)] hover:text-[var(--sh-text)] focus-visible:bg-[var(--sh-surface-2)] focus-visible:ring-2 focus-visible:ring-[var(--sh-focus)] focus-visible:ring-inset"
        >
          <Minus className="size-4" aria-hidden="true" />
        </motion.button>
        <motion.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.9 }}
          onClick={toggleMaximize}
          title={isMaximized ? Strings.titlebar.restore : Strings.titlebar.maximize}
          aria-label={isMaximized ? Strings.titlebar.restore : Strings.titlebar.maximize}
          aria-pressed={isMaximized}
          className="flex w-11 items-center justify-center text-[var(--sh-text-muted)] outline-none transition-colors hover:bg-[var(--sh-surface-2)] hover:text-[var(--sh-text)] focus-visible:bg-[var(--sh-surface-2)] focus-visible:ring-2 focus-visible:ring-[var(--sh-focus)] focus-visible:ring-inset"
        >
          {isMaximized ? (
            <Copy className="size-4 -scale-x-100" aria-hidden="true" />
          ) : (
            <Square className="size-3.5" aria-hidden="true" />
          )}
        </motion.button>
        <motion.button
          type="button"
          whileTap={reduced ? undefined : { scale: 0.9 }}
          onClick={() => void window.studyhub?.window.close()}
          title={Strings.titlebar.close}
          aria-label={Strings.titlebar.close}
          className={cn(
            'flex w-12 items-center justify-center',
            'text-[var(--sh-text-muted)] outline-none transition-colors',
            'hover:bg-[var(--sh-danger)] hover:text-white focus-visible:bg-[var(--sh-danger)] focus-visible:text-white',
          )}
        >
          <X className="size-4" aria-hidden="true" />
        </motion.button>
      </div>
    </header>
  );
}

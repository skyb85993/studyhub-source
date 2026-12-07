/**
 * 분할 패널 구분선 (드래그 + 키보드). 호버/드래그 피드백 포함.
 */
import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useWorkspace } from '@/lib/workspace';
import { Strings } from '@/lib/strings';
import { cn } from '@/lib/utils';

export function SplitDivider() {
  const { state, setDivider } = useWorkspace();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      const track = trackRef.current?.parentElement;
      if (!track) return;
      const startX = event.clientX;
      const startDivider = state.divider;
      const width = track.getBoundingClientRect().width;
      if (width <= 0) return;
      (event.target as HTMLElement).setPointerCapture(event.pointerId);
      setDragging(true);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (moveEvent: globalThis.PointerEvent) => {
        const delta = (moveEvent.clientX - startX) / width;
        setDivider(startDivider + delta);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        setDragging(false);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [setDivider, state.divider],
  );

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      setDivider(state.divider - 0.04);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      setDivider(state.divider + 0.04);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setDivider(0.3);
    } else if (event.key === 'End') {
      event.preventDefault();
      setDivider(0.7);
    }
  };

  const dividerPercent = Math.round(state.divider * 100);

  return (
    <div
      ref={trackRef}
      role="separator"
      aria-orientation="vertical"
      aria-valuenow={dividerPercent}
      aria-valuemin={30}
      aria-valuemax={70}
      aria-label={Strings.workspace.splitDivider}
      title={Strings.workspace.resizeHint}
      tabIndex={0}
      data-dragging={dragging || undefined}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className={cn(
        'group relative w-1.5 shrink-0 cursor-col-resize touch-none select-none',
        'bg-[var(--sh-border)] outline-none transition-colors duration-150',
        'hover:bg-[var(--sh-accent-solid)]/70 focus-visible:bg-[var(--sh-accent)]',
        dragging && 'bg-[var(--sh-accent-solid)]',
      )}
    >
      {/* 드래그 중 중앙에 그립 표시 */}
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 transition-colors duration-150',
          dragging ? 'bg-[var(--sh-on-accent)]/70' : 'bg-transparent group-hover:bg-[var(--sh-accent-solid)]/60 group-focus-visible:bg-[var(--sh-on-accent)]/70',
        )}
      />
    </div>
  );
}

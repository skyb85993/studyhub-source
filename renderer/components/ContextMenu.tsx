/**
 * 단순하고 접근 가능한 컨텍스트 메뉴.
 * 사용: const menu = useContextMenu(); <ContextMenu menu={menu} items={...} />
 * 또는: <ContextMenuProvider> 없이 지역 상태로 제어한다.
 */
import { useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { cn } from '@/lib/utils';
import { scaleInVariants, useReducedMotionSafe } from '@/lib/motion';
import type { LucideIcon } from 'lucide-react';

export type ContextMenuItem = {
  id: string;
  label: string;
  icon?: LucideIcon;
  destructive?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  separatorAfter?: boolean;
};

export type ContextMenuState = {
  open: boolean;
  x: number;
  y: number;
};

export function ContextMenu({
  state,
  items,
  onClose,
  ariaLabel,
}: {
  state: ContextMenuState;
  items: ContextMenuItem[];
  onClose: () => void;
  ariaLabel: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotionSafe();

  useEffect(() => {
    if (!state.open) return;
    const node = ref.current;
    node?.focus();

    const onPointerDown = (event: PointerEvent) => {
      if (node && !node.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [state.open, onClose]);

  if (!state.open) return null;

  return (
    <motion.div
      ref={ref}
      role="menu"
      aria-label={ariaLabel}
      tabIndex={0}
      {...scaleInVariants(reduced)}
      transition={{ type: 'spring', duration: 0.26, bounce: 0.12 }}
      style={{ transformOrigin: 'top left', left: state.x, top: state.y }}
      className="fixed z-50 min-w-48 rounded-lg border border-[var(--sh-border)] bg-[var(--sh-overlay)] py-1 shadow-[var(--sh-shadow-md)] outline-none"
      onKeyDown={(event) => {
        const current = document.activeElement as HTMLElement | null;
        const buttons = menuButtons(ref.current);
        const index = buttons.findIndex((b) => b === current);
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          buttons[Math.min(buttons.length - 1, (index < 0 ? 0 : index + 1))]?.focus();
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          buttons[Math.max(0, (index < 0 ? buttons.length : index - 1))]?.focus();
        } else if (event.key === 'Home') {
          event.preventDefault();
          buttons[0]?.focus();
        } else if (event.key === 'End') {
          event.preventDefault();
          buttons[buttons.length - 1]?.focus();
        }
      }}
    >
      {items.map((item) => (
        <div key={item.id}>
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              item.onSelect();
              onClose();
            }}
            className={cn(
              'flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] outline-none',
              item.destructive
                ? 'text-[var(--sh-danger-text)] hover:bg-[var(--sh-surface-2)] focus-visible:bg-[var(--sh-surface-2)]'
                : 'text-[var(--sh-text)] hover:bg-[var(--sh-surface-2)] focus-visible:bg-[var(--sh-surface-2)]',
              item.disabled && 'cursor-not-allowed opacity-40',
            )}
          >
            {item.icon && <item.icon className="size-4 shrink-0 text-[var(--sh-text-muted)]" aria-hidden="true" />}
            <span className="truncate">{item.label}</span>
          </button>
          {item.separatorAfter && (
            <div role="separator" className="mx-2 my-1 border-t border-[var(--sh-border)]" />
          )}
        </div>
      ))}
    </motion.div>
  );
}

function menuButtons(root: HTMLElement | null): HTMLButtonElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'));
}

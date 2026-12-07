/**
 * 패널별 탭 스트립. 닫기/이름변경/Reorder 드래그 + 모션 피드백.
 * 닫기는 탭 내부 ✕ 영역 클릭, 가운데 클릭, Delete 키, Ctrl+W, 컨텍스트 메뉴로 가능하다.
 */
import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Reorder, AnimatePresence, motion } from 'motion/react';
import {
  LayoutDashboard,
  Search,
  FileText,
  CheckSquare,
  GraduationCap,
  Calendar,
  NotebookPen,
  BookX,
  Bot,
  Settings,
  X,
  Copy,
  Trash2,
} from 'lucide-react';
import { Strings } from '@/lib/strings';
import {
  useWorkspace,
  ROUTE_LABEL,
  type RouteId,
  type PaneId,
  type Tab,
} from '@/lib/workspace';
import { ContextMenu, type ContextMenuState, type ContextMenuItem } from '@/components/ContextMenu';
import { SPRING, useReducedMotionSafe } from '@/lib/motion';
import { cn } from '@/lib/utils';

const ROUTE_ICONS: Record<RouteId, typeof Search> = {
  dashboard: LayoutDashboard,
  search: Search,
  documents: FileText,
  tasks: CheckSquare,
  exams: GraduationCap,
  calendar: Calendar,
  notes: NotebookPen,
  mistakes: BookX,
  ai: Bot,
  account: Settings,
  settings: Settings,
};

export function TabStrip({ pane }: { pane: PaneId }) {
  const {
    state,
    activateTab,
    closeTab,
    closeOtherTabs,
    closeAllTabs,
    renameTab,
    moveTab,
    setTabOrder,
    tabLabel,
    focusPane,
  } = useWorkspace();
  const paneState = pane === 0 ? state.paneOne : state.paneTwo;
  const reduced = useReducedMotionSafe();

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [menu, setMenu] = useState<(ContextMenuState & { tabId: string | null })>({
    open: false,
    x: 0,
    y: 0,
    tabId: null,
  });

  const isActivePane = state.activePane === pane;

  const startRename = (tab: Tab) => {
    setRenamingId(tab.id);
    setRenameValue(tab.title ?? ROUTE_LABEL[tab.route]);
  };

  const commitRename = (tab: Tab) => {
    renameTab(pane, tab.id, renameValue);
    setRenamingId(null);
  };

  const menuItems: ContextMenuItem[] = menu.tabId
    ? [
        {
          id: 'close',
          label: Strings.workspace.closeTab,
          icon: X,
          onSelect: () => closeTab(pane, menu.tabId!),
        },
        {
          id: 'close-others',
          label: Strings.workspace.closeOtherTabs,
          icon: Copy,
          onSelect: () => closeOtherTabs(pane, menu.tabId!),
          separatorAfter: true,
        },
        {
          id: 'close-all',
          label: Strings.workspace.closeAllTabs,
          icon: Trash2,
          destructive: true,
          onSelect: () => closeAllTabs(pane),
        },
      ]
    : [];

  const onTabKeyDown =
    (tab: Tab, index: number) => (event: KeyboardEvent<HTMLDivElement>) => {
      if (renamingId) return;
      if (event.key === 'Delete') {
        event.preventDefault();
        closeTab(pane, tab.id);
      } else if (event.altKey && event.shiftKey && event.key === 'ArrowLeft' && index > 0) {
        event.preventDefault();
        moveTab(pane, index, index - 1);
      } else if (
        event.altKey &&
        event.shiftKey &&
        event.key === 'ArrowRight' &&
        index < paneState.tabs.length - 1
      ) {
        event.preventDefault();
        moveTab(pane, index, index + 1);
      } else if (event.key === 'F2') {
        event.preventDefault();
        startRename(tab);
      }
    };

  if (paneState.tabs.length === 0) return null;

  const tabIds = paneState.tabs.map((t) => t.id);

  return (
    <>
      <Reorder.Group
        as="div"
        role="tablist"
        aria-label={Strings.workspace.paneLabel}
        axis="x"
        values={tabIds}
        onReorder={(order) => setTabOrder(pane, order)}
        onMouseDownCapture={() => focusPane(pane)}
        className={cn(
          'flex h-10 shrink-0 items-stretch gap-1 overflow-x-auto border-b border-[var(--sh-border)] bg-[var(--sh-chrome)] px-2 pt-1 [scrollbar-width:none]',
          isActivePane && 'border-b-[var(--sh-border-strong)]',
        )}
      >
          <AnimatePresence initial={false} mode="popLayout">
            {paneState.tabs.map((tab, index) => {
              const isActive = paneState.activeTabId === tab.id;
              const Icon = ROUTE_ICONS[tab.route];
              const label = tabLabel(tab);
              const isRenaming = renamingId === tab.id;
              if (isRenaming) {
                return (
                  <div
                    key={tab.id}
                    role="presentation"
                    className="relative flex min-w-0 max-w-52 items-stretch rounded-t-md bg-[var(--sh-surface-2)]"
                  >
                    <input
                      autoFocus
                      value={renameValue}
                      onChange={(event) => setRenameValue(event.target.value)}
                      onBlur={() => commitRename(tab)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') commitRename(tab);
                        else if (event.key === 'Escape') setRenamingId(null);
                      }}
                      aria-label={Strings.workspace.renameTab}
                      className="m-1 w-24 rounded bg-transparent px-1.5 py-1 text-xs outline-none"
                    />
                  </div>
                );
              }
              return (
                <Reorder.Item
                  key={tab.id}
                  as="div"
                  value={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={0}
                  title={`${label} (F2로 이름 바꾸기, Delete로 닫기)`}
                  layout
                  drag="x"
                  dragMomentum={false}
                  dragElastic={0.06}
                  whileDrag={reduced ? undefined : { scale: 1.06, zIndex: 30, boxShadow: '0 8px 24px rgba(0,0,0,0.35)' }}
                  whileTap={reduced ? undefined : { scale: 0.96 }}
                  initial={{ opacity: 0, scaleX: 0.4 }}
                  animate={{ opacity: 1, scaleX: 1 }}
                  exit={{ opacity: 0, scaleX: 0.4 }}
                  transition={reduced ? { duration: 0 } : SPRING.snappy}
                  onClick={(event) => {
                    if ((event.target as HTMLElement).closest('[data-close]')) {
                      closeTab(pane, tab.id);
                      return;
                    }
                    activateTab(pane, tab.id);
                  }}
                  onDoubleClick={() => startRename(tab)}
                  onKeyDown={onTabKeyDown(tab, index)}
                  onAuxClick={(event: MouseEvent<HTMLDivElement>) => {
                    // 가운데 클릭으로 탭 닫기
                    if (event.button === 1) closeTab(pane, tab.id);
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({ open: true, x: event.clientX, y: event.clientY, tabId: tab.id });
                  }}
                  className={cn(
                    'relative flex shrink-0 max-w-52 cursor-default select-none items-center gap-2 rounded-t-md px-2.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-[var(--sh-focus)] focus-visible:ring-inset',
                    'focus-visible:bg-[var(--sh-surface-2)]',
                    isActive
                      ? 'bg-[var(--sh-bg)] font-semibold text-[var(--sh-text)]'
                      : 'text-[var(--sh-text-muted)] hover:bg-[var(--sh-surface-2)]/60 hover:text-[var(--sh-text)]',
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId={`tab-underline-${pane}`}
                      transition={reduced ? { duration: 0 } : SPRING.snappy}
                      aria-hidden="true"
                      className="absolute inset-x-2 bottom-0 h-px bg-[var(--sh-accent)]"
                    />
                  )}
                  <Icon
                    className="size-3.5 shrink-0 text-[var(--sh-text-faint)]"
                    aria-hidden="true"
                  />
                  <span className="truncate">{label}</span>
                  <span
                    data-close="true"
                    aria-hidden="true"
                    title={`${Strings.workspace.closeTab} (Delete)`}
                    className="ml-auto shrink-0 rounded p-1 text-[var(--sh-text-faint)] opacity-60 transition-opacity hover:bg-[var(--sh-surface)] hover:text-[var(--sh-text)]"
                  >
                    <X className="size-3" />
                  </span>
                </Reorder.Item>
              );
            })}
          </AnimatePresence>
        </Reorder.Group>

      <AnimatePresence>
        {menu.open && (
          <ContextMenu
            state={menu}
            items={menuItems}
            ariaLabel={Strings.workspace.closeTab}
            onClose={() => setMenu((m) => ({ ...m, open: false, tabId: null }))}
          />
        )}
      </AnimatePresence>
    </>
  );
}

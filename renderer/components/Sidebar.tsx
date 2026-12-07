/**
 * 사이드바 (접기 가능). 실제 라우팅과 연결된 내비게이션.
 */
import { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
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
  UserRound,
  ChevronLeft,
  ExternalLink,
  Columns2,
} from 'lucide-react';
import { Strings } from '@/lib/strings';
import { useWorkspace, ROUTES, ROUTE_LABEL, type RouteId } from '@/lib/workspace';
import { ContextMenu, type ContextMenuState, type ContextMenuItem } from '@/components/ContextMenu';
import { SPRING, useReducedMotionSafe } from '@/lib/motion';
import { cn } from '@/lib/utils';

const NAV_ICONS: Record<RouteId, typeof Search> = {
  dashboard: LayoutDashboard,
  search: Search,
  documents: FileText,
  tasks: CheckSquare,
  exams: GraduationCap,
  calendar: Calendar,
  notes: NotebookPen,
  mistakes: BookX,
  ai: Bot,
  account: UserRound,
  settings: Settings,
};

export function Sidebar() {
  const { state, toggleSidebar, openRoute, openInSplit, activeTab } = useWorkspace();
  const reduced = useReducedMotionSafe();
  const [menu, setMenu] = useState<(ContextMenuState & { route: RouteId | null })>({
    open: false,
    x: 0,
    y: 0,
    route: null,
  });

  const collapsed = state.sidebarCollapsed;
  const activeRoute = activeTab?.route ?? null;

  const menuItems: ContextMenuItem[] = menu.route
    ? [
        {
          id: 'new-tab',
          label: Strings.workspace.openInNewTab,
          icon: ExternalLink,
          onSelect: () => openRoute(menu.route!, { newTab: true }),
        },
        {
          id: 'open-split',
          label: Strings.workspace.openInSplit,
          icon: Columns2,
          onSelect: () => openInSplit(menu.route!),
        },
      ]
    : [];

  return (
    <>
      <nav
        aria-label={Strings.sidebar.navigation}
        className={cn(
          'relative flex shrink-0 flex-col border-r border-[var(--sh-border)] bg-[var(--sh-chrome)] py-3 transition-[width] duration-[220ms] ease-[cubic-bezier(0.2,0.8,0.2,1)]',
          collapsed ? 'w-14' : 'w-44',
        )}
      >
        <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2.5 [scrollbar-width:none]">
          {ROUTES.map((route) => {
            const Icon = NAV_ICONS[route];
            const isActive = activeRoute === route;
            const label = ROUTE_LABEL[route];
            return (
              <li key={route} className={cn(route === 'account' && 'mt-auto border-t border-[var(--sh-border)] pt-2')}>
                <button
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={label}
                  title={label}
                  onClick={() => openRoute(route)}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({ open: true, x: event.clientX, y: event.clientY, route });
                  }}
                  className={cn(
                    'relative flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] outline-none',
                    'transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-[var(--sh-focus)]',
                    isActive
                      ? 'bg-[var(--sh-selection)] font-semibold text-[var(--sh-text)]'
                      : 'text-[var(--sh-text-muted)] hover:bg-[var(--sh-surface-2)] hover:text-[var(--sh-text)]',
                    collapsed && 'justify-center px-0',
                  )}
                >
                  <span className="relative z-10 flex items-center gap-3">
                    <Icon
                      className={cn('size-4 shrink-0', isActive && 'text-[var(--sh-accent)]')}
                      aria-hidden="true"
                    />
                    {!collapsed && <span className="truncate">{label}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="border-t border-[var(--sh-border)] px-2 pt-2">
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label={collapsed ? Strings.sidebar.expand : Strings.sidebar.collapse}
            title={collapsed ? Strings.sidebar.expand : Strings.sidebar.collapse}
            aria-expanded={!collapsed}
            className={cn(
              'flex w-full items-center justify-center gap-2 rounded-md px-2 py-2 text-xs text-[var(--sh-text-muted)] outline-none transition-colors hover:bg-[var(--sh-surface-2)] hover:text-[var(--sh-text)] focus-visible:ring-2 focus-visible:ring-[var(--sh-focus)]',
              !collapsed && 'justify-start',
            )}
          >
            <motion.span
              animate={{ rotate: collapsed ? 180 : 0 }}
              transition={reduced ? { duration: 0 } : SPRING.snappy}
              className="inline-flex"
              aria-hidden="true"
            >
              <ChevronLeft className="size-4" />
            </motion.span>
            {!collapsed && <span>{Strings.sidebar.collapse}</span>}
          </button>
        </div>
      </nav>

      <AnimatePresence>
        {menu.open && (
          <ContextMenu
            state={menu}
            items={menuItems}
            ariaLabel={menu.route ? ROUTE_LABEL[menu.route] : Strings.sidebar.navigation}
            onClose={() => setMenu((m) => ({ ...m, open: false, route: null }))}
          />
        )}
      </AnimatePresence>
    </>
  );
}

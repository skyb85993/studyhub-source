/**
 * 명령 팔레트 (Ctrl+K). shadcn Command(cmdk) 위에 StudyHub 명령을 얹는다.
 * 실제 이동/명령만 실행한다. 포커스는 열릴 때 입력으로, 닫힐 때 이전 요소로 복원된다.
 */
import { useEffect, useRef } from 'react';
import {
  LayoutDashboard, Search, FileText, CheckSquare, GraduationCap, Calendar, NotebookPen, BookX, Bot, Settings,
  PanelLeft, Columns2, Moon, Sun, Monitor, ListChecks, Trash2, Undo2, Info,
} from 'lucide-react';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Strings } from '@/lib/strings';
import { useWorkspace, ROUTES, ROUTE_LABEL, type RouteId } from '@/lib/workspace';
import { useTheme, type ThemePreference } from '@/lib/theme';

type CommandEntry = {
  id: string;
  label: string;
  section: 'navigate' | 'action';
  icon: typeof Search;
  keywords: string[];
  run: () => void;
};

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

export function CommandPalette({
  open,
  onClose,
  onShowShortcuts,
}: {
  open: boolean;
  onClose: () => void;
  onShowShortcuts: () => void;
}) {
  const workspace = useWorkspace();
  const theme = useTheme();
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const paneState =
    workspace.state.activePane === 0 ? workspace.state.paneOne : workspace.state.paneTwo;

  const commands = (() => {
    const nav: CommandEntry[] = ROUTES.map((route) => ({
      id: `nav:${route}`,
      label: ROUTE_LABEL[route],
      section: 'navigate',
      icon: ROUTE_ICONS[route],
      keywords: [ROUTE_LABEL[route], route, '이동', '화면'],
      run: () => workspace.openRoute(route),
    }));

    const closeTab = () => {
      if (paneState.activeTabId) {
        workspace.closeTab(workspace.state.activePane, paneState.activeTabId);
      }
    };

    const actions: CommandEntry[] = [
      {
        id: 'action:toggle-sidebar',
        label: Strings.palette.toggleSidebar,
        section: 'action',
        icon: PanelLeft,
        keywords: ['사이드바', '접기', '펼치기'],
        run: () => workspace.toggleSidebar(),
      },
      {
        id: 'action:toggle-split',
        label: Strings.palette.toggleSplit,
        section: 'action',
        icon: Columns2,
        keywords: ['분할', '보기', '패널'],
        run: () => workspace.toggleSplit(),
      },
      {
        id: 'action:close-tab',
        label: Strings.palette.closeActiveTab,
        section: 'action',
        icon: Trash2,
        keywords: ['탭', '닫기'],
        run: closeTab,
      },
      {
        id: 'action:reopen-tab',
        label: Strings.palette.reopenTab,
        section: 'action',
        icon: Undo2,
        keywords: ['닫은', '탭', '다시'],
        run: () => workspace.reopenLastClosed(),
      },
      {
        id: 'action:settings',
        label: Strings.palette.openSettings,
        section: 'action',
        icon: Settings,
        keywords: ['설정'],
        run: () => workspace.openRoute('settings'),
      },
      {
        id: 'action:shortcuts',
        label: Strings.palette.showShortcuts,
        section: 'action',
        icon: ListChecks,
        keywords: ['단축키', '도움말'],
        run: onShowShortcuts,
      },
      {
        id: 'action:onboarding',
        label: Strings.palette.showOnboarding,
        section: 'action',
        icon: Info,
        keywords: ['온보딩', '도움말', '시작'],
        run: () => workspace.replayOnboarding(),
      },
      ...[
        { value: 'dark' as ThemePreference, label: '다크 테마로 전환', icon: Moon },
        { value: 'light' as ThemePreference, label: '라이트 테마로 전환', icon: Sun },
        { value: 'system' as ThemePreference, label: '시스템 테마로 전환', icon: Monitor },
      ].map(({ value, label, icon }) => ({
        id: `theme:${value}`,
        label,
        section: 'action' as const,
        icon,
        keywords: ['테마', '다크', '라이트', value],
        run: () => theme.setPreference(value),
      })),
    ];

    return [...nav, ...actions];
  })();

  // 열릴 때 이전 포커스 기억, 닫힐 때 복원.
  useEffect(() => {
    if (open) {
      restoreFocusRef.current = document.activeElement as HTMLElement | null;
    } else if (restoreFocusRef.current) {
      restoreFocusRef.current.focus();
      restoreFocusRef.current = null;
    }
  }, [open]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) onClose();
  };

  const filter = (value: string, search: string, keywords?: string[]) => {
    const haystacks = [value, ...(keywords ?? [])].map((h) => h.toLowerCase());
    const tokens = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return 1;
    return tokens.every((token) => haystacks.some((h) => h.includes(token))) ? 1 : 0;
  };

  const navigations = commands.filter((c) => c.section === 'navigate');
  const actions = commands.filter((c) => c.section === 'action');

  return (
    <CommandDialog
      key={open ? 'open' : 'closed'}
      open={open}
      onOpenChange={handleOpenChange}
      title={Strings.palette.title}
      description={Strings.palette.placeholder}
      className="max-w-[560px] overscroll-contain"
      showCloseButton={false}
    >
      <Command filter={filter}>
        <CommandInput placeholder={Strings.palette.placeholder} autoFocus />
        <CommandList>
          <CommandEmpty>{Strings.palette.empty}</CommandEmpty>
          <CommandGroup heading={Strings.palette.navigate}>
            {navigations.map((command, index) => {
              const Icon = command.icon;
              return (
                <CommandItem
                  key={command.id}
                  value={command.id}
                  keywords={command.keywords}
                  onSelect={() => {
                    command.run();
                    onClose();
                  }}
                  className="palette-item-enter"
                  style={{ animationDelay: `${Math.min(index * 28, 140)}ms` }}
                >
                  <Icon aria-hidden="true" />
                  <span>{command.label}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
          <CommandGroup heading={Strings.palette.actions}>
            {actions.map((command, index) => {
              const Icon = command.icon;
              const delay = Math.min((navigations.length + index) * 28, 200);
              return (
                <CommandItem
                  key={command.id}
                  value={command.id}
                  keywords={command.keywords}
                  onSelect={() => {
                    command.run();
                    onClose();
                  }}
                  className="palette-item-enter"
                  style={{ animationDelay: `${delay}ms` }}
                >
                  <Icon aria-hidden="true" />
                  <span>{command.label}</span>
                </CommandItem>
              );
            })}
          </CommandGroup>
        </CommandList>
      </Command>
      <div className="flex items-center justify-between border-t border-[var(--sh-border)] px-3 py-2 text-[11px] text-[var(--sh-text-faint)]">
        <span>↑↓ 이동 · Enter 선택 · Esc 닫기</span>
        <span>Ctrl+K</span>
      </div>
    </CommandDialog>
  );
}

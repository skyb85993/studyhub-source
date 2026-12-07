/**
 * StudyHub 앱 셸: 커스텀 타이틀바 + 사이드바 + 워크스페이스(탭/분할) + 팔레트/대화상자.
 * 첫 실행(또는 설정의 다시 보기)에는 온보딩을 표시한다.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useWorkspace, ROUTES, type PaneId, type RouteId } from '@/lib/workspace';
import { Strings } from '@/lib/strings';
import { Titlebar } from '@/components/Titlebar';
import { Sidebar } from '@/components/Sidebar';
import { TabStrip } from '@/components/TabStrip';
import { SplitDivider } from '@/components/SplitDivider';
import { CommandPalette } from '@/components/CommandPalette';
import { ShortcutsDialog } from '@/components/ShortcutsDialog';
import { DashboardScreen } from '@/screens/DashboardScreen';
import { SettingsScreen } from '@/screens/SettingsScreen';
import { AccountScreen } from '@/screens/AccountScreen';
import { SearchScreen } from '@/screens/SearchScreen';
import { DocumentScreen } from '@/screens/DocumentScreen';
import { LearnScreen } from '@/screens/LearnScreen';
import { CalendarScreen } from '@/screens/CalendarScreen';
import { NotesScreen } from '@/screens/NotesScreen';
import { AIScreen } from '@/screens/AIScreen';
import { PlaceholderScreen } from '@/screens/PlaceholderScreen';
import { OnboardingScreen } from '@/screens/OnboardingScreen';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { LayoutDashboard } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { screenVariants, useReducedMotionSafe, SPRING } from '@/lib/motion';
import { toastWelcome } from '@/lib/toast';
import { RecoveryBanner } from '@/components/RecoveryBanner';
import { announceQuickSearchMode, markQuickSearchPending } from '@/lib/quick-search';

function ScreenRouter({
  route,
  onOpenPalette,
  onShowShortcuts,
}: {
  route: RouteId;
  onOpenPalette: () => void;
  onShowShortcuts: () => void;
}) {
  const { activeTab, openRoute } = useWorkspace();
  const reduced = useReducedMotionSafe();
  const variants = screenVariants(reduced);

  let screen: ReactNode;
  if (route === 'dashboard') screen = <DashboardScreen onOpenPalette={onOpenPalette} />;
  else if (route === 'settings') screen = <SettingsScreen onShowShortcuts={onShowShortcuts} />;
  else if (route === 'account') screen = <AccountScreen />;
  else if (route === 'search') screen = <SearchScreen />;
  else if (route === 'documents') screen = <DocumentScreen />;
  else if (route === 'tasks') screen = <LearnScreen initialTab="tasks" />;
  else if (route === 'exams') screen = <LearnScreen initialTab="exams" />;
  else if (route === 'calendar') screen = <CalendarScreen onNavigate={(r) => openRoute(r)} />;
  else if (route === 'notes') screen = <NotesScreen key="notes" initialTab="notes" onNavigate={(r) => openRoute(r)} />;
  else if (route === 'mistakes') screen = <NotesScreen key="mistakes" initialTab="mistakes" onNavigate={(r) => openRoute(r)} />;
  else if (route === 'ai') screen = <AIScreen />;
  else {
    screen = (
      <PlaceholderScreen
        title={activeTab?.title ?? '준비 중'}
        description="이 화면은 아직 준비 중입니다."
        phase="Phase 5"
      />
    );
  }

  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.div
        key={activeTab?.id ?? route}
        className="h-full w-full overflow-hidden"
        initial={variants.initial}
        animate={variants.animate}
        exit={variants.exit}
        transition={{ type: 'spring', duration: 0.32, bounce: 0.08 }}
      >
        {screen}
      </motion.div>
    </AnimatePresence>
  );
}

function EmptyWorkspace() {
  const { openRoute } = useWorkspace();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
      <LayoutDashboard className="size-10 text-[var(--sh-text-faint)]" aria-hidden="true" />
      <div>
        <p className="text-sm font-semibold text-[var(--sh-text)]">{Strings.workspace.emptyWorkspace}</p>
        <p className="mt-1 text-xs text-[var(--sh-text-muted)]">{Strings.workspace.emptyWorkspaceHint}</p>
      </div>
      <Button variant="outline" size="sm" onClick={() => openRoute('dashboard')}>
        {Strings.nav.dashboard}
      </Button>
    </div>
  );
}

function WorkspacePane({
  pane,
  onOpenPalette,
  onShowShortcuts,
}: {
  pane: PaneId;
  onOpenPalette: () => void;
  onShowShortcuts: () => void;
}) {
  const { state, focusPane } = useWorkspace();
  const paneState = pane === 0 ? state.paneOne : state.paneTwo;
  const activeTab = paneState.tabs.find((t) => t.id === paneState.activeTabId) ?? null;
  const isActive = state.activePane === pane;

  return (
    <div
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--sh-bg)] outline-none',
        'border border-transparent',
        isActive && state.split && 'border-[var(--sh-border-strong)]',
      )}
      role="region"
      aria-label={`${Strings.workspace.paneLabel} ${pane + 1}`}
      onMouseDownCapture={() => focusPane(pane)}
      onFocusCapture={() => focusPane(pane)}
    >
      <TabStrip pane={pane} />
      <div className="min-h-0 flex-1 overflow-hidden">
        {activeTab ? (
          <ScreenRouter
            route={activeTab.route}
            onOpenPalette={onOpenPalette}
            onShowShortcuts={onShowShortcuts}
          />
        ) : (
          <EmptyWorkspace />
        )}
      </div>
    </div>
  );
}

function Shell() {
  const { state, openRoute, closeTab, reopenLastClosed, toggleSidebar } = useWorkspace();
  const reducedMotion = useReducedMotionSafe();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // GOAL-7-4: 에이전트 도구의 내비게이션/화면 갱신 요청(신뢰되지 않는 입력은 화이트리스트로 제한)
  useEffect(() => {
    const api = window.studyhub?.ai;
    if (!api?.onAgentNavigate || !api.onAgentRefresh) return;
    const offNavigate = api.onAgentNavigate((route) => {
      if ((ROUTES as readonly string[]).includes(route)) openRoute(route as RouteId);
    });
    const offRefresh = api.onAgentRefresh(() => {
      window.dispatchEvent(new Event('studyhub:dashboard-refresh'));
    });
    return () => { offNavigate(); offRefresh(); };
  }, [openRoute]);

  // GOAL-8-1: Main의 전역 단축키가 기존 빠른 검색 화면을 열면 입력 포커스 + 빠른 검색 모드 표시
  useEffect(() => {
    const api = window.studyhub?.window;
    if (!api?.onQuickSearchFocus) return;
    const off = api.onQuickSearchFocus(() => {
      markQuickSearchPending();
      openRoute('search');
      window.requestAnimationFrame(() => {
        announceQuickSearchMode(true);
        window.dispatchEvent(new Event('studyhub:search-focus'));
      });
    });
    return off;
  }, [openRoute]);

  // GOAL-8-2: Windows 알림 클릭 시 해당 엔티티 화면으로 이동 (preload가 페이로드를 검증)
  useEffect(() => {
    const api = window.studyhub?.window;
    if (!api?.onReminderNavigate) return;
    const off = api.onReminderNavigate(({ route }) => {
      if ((ROUTES as readonly string[]).includes(route)) openRoute(route as RouteId);
    });
    return off;
  }, [openRoute]);

  // 전역 단축키 (IME 조합 중에는 무시)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (mod && key === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      } else if (mod && key === '/') {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
      } else if (mod && key === 'w') {
        const pane = state.activePane;
        const p = pane === 0 ? state.paneOne : state.paneTwo;
        if (p.activeTabId) {
          event.preventDefault();
          closeTab(pane, p.activeTabId);
        }
      } else if (mod && event.shiftKey && key === 't') {
        event.preventDefault();
        reopenLastClosed();
      } else if (mod && key === 'b') {
        // 문서가 열려 있는 동안에는 Ctrl+B가 뷰어 북마크 토글(DocumentScreen)로 귀속된다
        if (!document.querySelector('[data-open-document]')) {
          event.preventDefault();
          toggleSidebar();
        }
      } else if (mod && key === ',') {
        event.preventDefault();
        openRoute('settings');
      } else if (event.altKey && event.code === 'Space') {
        // 앱 내 빠른 검색: 검색 화면으로 이동하고 입력 포커스 (전역 등록은 GOAL-8-1)
        event.preventDefault();
        openRoute('search');
        window.requestAnimationFrame(() => {
          window.dispatchEvent(new CustomEvent('studyhub:quick-search', { detail: { active: false } }));
          window.dispatchEvent(new Event('studyhub:search-focus'));
        });
      } else if (mod && /^[1-8]$/.test(key) && !event.shiftKey && !event.altKey) {
        const index = Number(key) - 1;
        const route = ROUTES[index];
        if (route) {
          event.preventDefault();
          openRoute(route);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [state.activePane, state.paneOne, state.paneTwo, closeTab, reopenLastClosed, toggleSidebar, openRoute]);

  return (
    <div className="flex h-full flex-col">
      <Titlebar />
      <RecoveryBanner />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="flex min-w-0 flex-1 overflow-hidden" role="main">
          <AnimatePresence initial={false} mode="popLayout">
            {state.split ? (
              <motion.div
                key="split"
                className="flex min-w-0 flex-1"
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 32 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 32 }}
                transition={reducedMotion ? { duration: 0.15 } : SPRING.gentle}
              >
                <div className="flex min-w-0" style={{ flexBasis: `${state.divider * 100}%` }}>
                  <WorkspacePane pane={0} onOpenPalette={() => setPaletteOpen(true)} onShowShortcuts={() => setShortcutsOpen(true)} />
                </div>
                <SplitDivider />
                <div className="flex min-w-0 flex-1">
                  <WorkspacePane pane={1} onOpenPalette={() => setPaletteOpen(true)} onShowShortcuts={() => setShortcutsOpen(true)} />
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="single"
                className="flex min-w-0 flex-1"
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -16 }}
                transition={reducedMotion ? { duration: 0.15 } : SPRING.gentle}
              >
                <WorkspacePane pane={0} onOpenPalette={() => setPaletteOpen(true)} onShowShortcuts={() => setShortcutsOpen(true)} />
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onShowShortcuts={() => setShortcutsOpen(true)} />
      <ShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  );
}

function OnboardingGate({ children }: { children: React.ReactNode }) {
  // 온보딩 완료 여부는 DB 영속 상태를 사용한다 (권위 저장소: SQLite)
  const { state, finishOnboarding } = useWorkspace();
  const show = !state.onboardingDone || state.onboardingReplay;
  if (show) {
    return (
      <div className="flex h-full flex-col">
        <Titlebar />
        <RecoveryBanner />
        <div className="min-h-0 flex-1 overflow-y-auto bg-[var(--sh-bg)]">
          <OnboardingScreen
            onDone={() => {
              finishOnboarding();
              toastWelcome();
            }}
          />
        </div>
      </div>
    );
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <OnboardingGate>
      <Shell />
    </OnboardingGate>
  );
}

/**
 * StudyHub 워크스페이스 상태: 탭, 분할 보기, 사이드바, 온보딩 플래그.
 * 상태는 SQLite settings 테이블에 영속화된다 (GOAL-2-1). 첫 페인트는 기본값으로 그리고,
 * DB 로드가 완료되면 hydrate 액션으로 교체한다. 저장은 250ms 디바운스 + beforeunload 즉시 전송.
 */
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Strings } from '@/lib/strings';
import { toastAllTabsClosed, toastTabClosed, toastTabRestored } from '@/lib/toast';
import {
  ROUTE_IDS,
  isRouteId,
  type PersistedWorkspace,
  type RouteId,
} from '../../shared/settings';

export { ROUTE_IDS, isRouteId };
export type { RouteId };

export const ROUTES = ROUTE_IDS;

export const ROUTE_LABEL: Record<RouteId, string> = {
  dashboard: Strings.nav.dashboard,
  search: Strings.nav.search,
  documents: Strings.nav.documents,
  tasks: Strings.nav.tasks,
  exams: Strings.nav.exams,
  calendar: Strings.nav.calendar,
  notes: Strings.nav.notes,
  mistakes: Strings.nav.mistakes,
  ai: Strings.nav.ai,
  account: Strings.nav.account,
  settings: Strings.nav.settings,
};

let tabCounter = 0;
function newTabId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  tabCounter += 1;
  return `tab-${Date.now().toString(36)}-${tabCounter}`;
}

export type Tab = { id: string; route: RouteId; title?: string };
export type PaneState = { tabs: Tab[]; activeTabId: string | null };
export type PaneId = 0 | 1;

export type WorkspaceState = {
  sidebarCollapsed: boolean;
  split: boolean;
  activePane: PaneId;
  paneOne: PaneState;
  paneTwo: PaneState;
  divider: number;
  recentClosed: RouteId[];
  onboardingReplay: boolean;
  /** 온보딩 완료 여부 (DB에 영속화, 레거시 localStorage는 이관 후 미사용) */
  onboardingDone: boolean;
};

type Action =
  | { type: 'toggleSidebar' }
  | { type: 'setSidebarCollapsed'; value: boolean }
  | { type: 'openRoute'; route: RouteId; pane?: PaneId; newTab?: boolean }
  | { type: 'openInSplit'; route: RouteId }
  | { type: 'closeTab'; pane: PaneId; tabId: string }
  | { type: 'closeOtherTabs'; pane: PaneId; keepTabId: string }
  | { type: 'closeAllTabs'; pane: PaneId }
  | { type: 'activateTab'; pane: PaneId; tabId: string }
  | { type: 'renameTab'; pane: PaneId; tabId: string; title: string | null }
  | { type: 'moveTab'; pane: PaneId; from: number; to: number }
  | { type: 'setTabOrder'; pane: PaneId; tabIds: string[] }
  | { type: 'toggleSplit' }
  | { type: 'closeSplit' }
  | { type: 'setDivider'; value: number }
  | { type: 'focusPane'; pane: PaneId }
  | { type: 'reopenLastClosed' }
  | { type: 'replayOnboarding' }
  | { type: 'finishOnboarding' }
  | { type: 'hydrate'; settings: { workspace: PersistedWorkspace | null; onboardingDone: boolean } };

const emptyPane: PaneState = { tabs: [], activeTabId: null };

function makeDashboardTab(): Tab {
  return { id: 'tab-dashboard', route: 'dashboard' };
}

const initialState: WorkspaceState = {
  sidebarCollapsed: false,
  split: false,
  activePane: 0,
  paneOne: { tabs: [makeDashboardTab()], activeTabId: 'tab-dashboard' },
  paneTwo: emptyPane,
  divider: 0.5,
  recentClosed: [],
  onboardingReplay: false,
  onboardingDone: false,
};

function getPane(state: WorkspaceState, pane: PaneId): PaneState {
  return pane === 0 ? state.paneOne : state.paneTwo;
}

function setPane(state: WorkspaceState, pane: PaneId, p: PaneState): WorkspaceState {
  return pane === 0 ? { ...state, paneOne: p } : { ...state, paneTwo: p };
}

function activateInPane(tabs: Tab[], fallbackIndex = 0): PaneState {
  if (tabs.length === 0) return { tabs, activeTabId: null };
  const last = tabs[Math.min(fallbackIndex, tabs.length - 1)];
  return { tabs, activeTabId: last.id };
}

function reducer(state: WorkspaceState, action: Action): WorkspaceState {
  switch (action.type) {
    case 'toggleSidebar':
      return { ...state, sidebarCollapsed: !state.sidebarCollapsed };
    case 'setSidebarCollapsed':
      return { ...state, sidebarCollapsed: action.value };
    case 'openRoute': {
      const pane = action.pane ?? state.activePane;
      const target = getPane(state, pane);
      // 새 탭 강제 없이 동일 라우트 탭이 있으면 그 탭을 활성화한다.
      if (!action.newTab) {
        const existing = target.tabs.find((t) => t.route === action.route);
        if (existing) {
          return setPane({ ...state, activePane: pane }, pane, { ...target, activeTabId: existing.id });
        }
      }
      const tab: Tab = { id: newTabId(), route: action.route };
      const tabs = [...target.tabs, tab];
      return setPane({ ...state, activePane: pane }, pane, { tabs, activeTabId: tab.id });
    }
    case 'openInSplit': {
      const tab: Tab = { id: newTabId(), route: action.route };
      const tabs = [...state.paneTwo.tabs, tab];
      return {
        ...state,
        split: true,
        activePane: 1,
        paneTwo: { tabs, activeTabId: tab.id },
      };
    }
    case 'closeTab': {
      const pane = action.pane;
      const target = getPane(state, pane);
      const index = target.tabs.findIndex((t) => t.id === action.tabId);
      if (index < 0) return state;
      const closing = target.tabs[index];
      const tabs = target.tabs.filter((t) => t.id !== action.tabId);
      const next = activateInPane(tabs, Math.max(0, index - 1));
      const closed = [...state.recentClosed, closing.route].slice(-10);
      const nextState = setPane({ ...state, recentClosed: closed }, pane, next);
      // 분할 상태에서 오른쪽 패널이 비면 분할을 닫는다.
      if (state.split && pane === 1 && next.tabs.length === 0) {
        return { ...nextState, split: false, activePane: 0 };
      }
      return nextState;
    }
    case 'closeOtherTabs': {
      const pane = action.pane;
      const target = getPane(state, pane);
      const keep = target.tabs.find((t) => t.id === action.keepTabId);
      if (!keep) return state;
      const closed = target.tabs.filter((t) => t.id !== keep.id).map((t) => t.route);
      return setPane(
        { ...state, recentClosed: [...state.recentClosed, ...closed].slice(-10) },
        pane,
        { tabs: [keep], activeTabId: keep.id },
      );
    }
    case 'closeAllTabs': {
      const pane = action.pane;
      const target = getPane(state, pane);
      const closed = target.tabs.map((t) => t.route);
      const nextState = setPane(
        { ...state, recentClosed: [...state.recentClosed, ...closed].slice(-10) },
        pane,
        { tabs: [], activeTabId: null },
      );
      if (state.split && pane === 1) {
        return { ...nextState, split: false, activePane: 0 };
      }
      return nextState;
    }
    case 'activateTab': {
      const pane = action.pane;
      const target = getPane(state, pane);
      if (!target.tabs.some((t) => t.id === action.tabId)) return state;
      return setPane({ ...state, activePane: pane }, pane, { ...target, activeTabId: action.tabId });
    }
    case 'renameTab': {
      const pane = action.pane;
      const target = getPane(state, pane);
      const tabs = target.tabs.map((t) => {
        if (t.id !== action.tabId) return t;
        const title = action.title?.trim();
        return title ? { ...t, title } : { ...t, title: undefined };
      });
      return setPane(state, pane, { ...target, tabs });
    }
    case 'moveTab': {
      const pane = action.pane;
      const target = getPane(state, pane);
      const { from, to } = action;
      if (from === to) return state;
      if (from < 0 || to < 0 || from >= target.tabs.length || to >= target.tabs.length) {
        return state;
      }
      const tabs = [...target.tabs];
      const [moved] = tabs.splice(from, 1);
      tabs.splice(to, 0, moved);
      return setPane(state, pane, { ...target, tabs });
    }
    case 'setTabOrder': {
      const pane = action.pane;
      const target = getPane(state, pane);
      const current = new Map(target.tabs.map((t) => [t.id, t]));
      // 동일한 탭 집합인지 확인 (누락/중복/모르는 id 거부)
      if (action.tabIds.length !== target.tabs.length) return state;
      const seen = new Set<string>();
      for (const id of action.tabIds) {
        if (!current.has(id) || seen.has(id)) return state;
        seen.add(id);
      }
      const tabs = action.tabIds.map((id) => current.get(id)!);
      return setPane(state, pane, { ...target, tabs });
    }
    case 'toggleSplit': {
      if (state.split) {
        return { ...state, split: false, activePane: 0 };
      }
      return { ...state, split: true };
    }
    case 'closeSplit': {
      const closed = state.paneTwo.tabs.map((t) => t.route);
      return {
        ...state,
        split: false,
        activePane: 0,
        paneTwo: emptyPane,
        recentClosed: [...state.recentClosed, ...closed].slice(-10),
      };
    }
    case 'setDivider': {
      const clamped = Math.min(0.7, Math.max(0.3, action.value));
      return { ...state, divider: clamped };
    }
    case 'focusPane':
      return { ...state, activePane: action.pane };
    case 'reopenLastClosed': {
      const route = state.recentClosed[state.recentClosed.length - 1];
      if (!route) return state;
      const recentClosed = state.recentClosed.slice(0, -1);
      const pane = state.activePane;
      const target = getPane(state, pane);
      const tab: Tab = { id: newTabId(), route };
      const tabs = [...target.tabs, tab];
      return setPane({ ...state, recentClosed }, pane, { tabs, activeTabId: tab.id });
    }
    case 'replayOnboarding':
      return { ...state, onboardingReplay: true };
    case 'finishOnboarding':
      return { ...state, onboardingReplay: false, onboardingDone: true };
    case 'hydrate': {
      const { workspace, onboardingDone } = action.settings;
      const base: WorkspaceState = { ...state, onboardingDone };
      if (!workspace) return base;
      // 분할 복원은 오른쪽 패널에 탭이 있을 때만 의미 있다
      const split = workspace.split && workspace.paneTwo.tabs.length > 0;
      return {
        ...base,
        sidebarCollapsed: workspace.sidebarCollapsed,
        split,
        activePane: split ? workspace.activePane : 0,
        divider: workspace.divider,
        recentClosed: workspace.recentClosed,
        paneOne: workspace.paneOne,
        paneTwo: split ? workspace.paneTwo : emptyPane,
      };
    }
    default:
      return state;
  }
}

export type WorkspaceContextValue = {
  state: WorkspaceState;
  toggleSidebar: () => void;
  openRoute: (route: RouteId, opts?: { pane?: PaneId; newTab?: boolean }) => void;
  openInSplit: (route: RouteId) => void;
  closeTab: (pane: PaneId, tabId: string) => void;
  closeOtherTabs: (pane: PaneId, keepTabId: string) => void;
  closeAllTabs: (pane: PaneId) => void;
  activateTab: (pane: PaneId, tabId: string) => void;
  renameTab: (pane: PaneId, tabId: string, title: string | null) => void;
  moveTab: (pane: PaneId, from: number, to: number) => void;
  setTabOrder: (pane: PaneId, tabIds: string[]) => void;
  toggleSplit: () => void;
  closeSplit: () => void;
  setDivider: (value: number) => void;
  focusPane: (pane: PaneId) => void;
  reopenLastClosed: () => void;
  replayOnboarding: () => void;
  finishOnboarding: () => void;
  activeTab: Tab | null;
  tabLabel: (tab: Tab) => string;
};

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, initialState);
  // 브리지가 없는 환경(테스트)에서는 처음부터 기본값으로 시작하고, 실제 앱에서는 DB 로드 후 시작한다.
  const [hydrated, setHydrated] = useState(
    () => typeof window !== 'undefined' && !window.studyhub?.settings,
  );
  const hydratedRef = useRef(hydrated);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });

  // 1회 로드: 레거시 localStorage 이관 → DB 설정 조회 → hydrate. DB가 권위 저장소다.
  useEffect(() => {
    let cancelled = false;
    const api = window.studyhub?.settings;
    if (!api) {
      hydratedRef.current = true;
      return;
    }
    void (async () => {
      try {
        let legacyDone: boolean | undefined;
        try {
          if (window.localStorage.getItem('studyhub.onboarding.done') === '1') {
            legacyDone = true;
          }
        } catch {
          // localStorage 접근 불가 시 이관 생략
        }
        if (legacyDone) {
          await api.migrateLegacy({ onboardingDone: true });
        }
        const settings = await api.getAll();
        if (cancelled) return;
        dispatch({
          type: 'hydrate',
          settings: { workspace: settings.workspace, onboardingDone: settings.onboardingDone },
        });
      } catch (error) {
        console.warn('[StudyHub] 저장된 작업 영역을 불러오지 못했습니다. 기본값으로 시작합니다.', error);
      } finally {
        if (!cancelled) {
          hydratedRef.current = true;
          setHydrated(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 영속화 대상 직렬화 (onboardingReplay 등 일시 상태는 제외)
  const persistState = () => {
    const api = window.studyhub?.settings;
    if (!api || !hydratedRef.current) return;
    const s = stateRef.current;
    const workspace: PersistedWorkspace = {
      sidebarCollapsed: s.sidebarCollapsed,
      split: s.split,
      activePane: s.activePane,
      divider: Math.min(0.7, Math.max(0.3, s.divider)),
      recentClosed: s.recentClosed,
      paneOne: s.paneOne,
      paneTwo: s.paneTwo,
    };
    void api.set('workspace', workspace).catch((error) => {
      console.warn('[StudyHub] 작업 영역 저장 실패:', error);
    });
    void api.set('onboardingDone', s.onboardingDone).catch((error) => {
      console.warn('[StudyHub] 온보딩 상태 저장 실패:', error);
    });
  };

  // 250ms 디바운스 저장
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(persistState, 250);
    return () => window.clearTimeout(timer);
  }, [
    hydrated,
    state.sidebarCollapsed,
    state.split,
    state.activePane,
    state.divider,
    state.paneOne,
    state.paneTwo,
    state.recentClosed,
    state.onboardingDone,
  ]);

  // 종료 시점에는 마지막 상태를 즉시 전송한다 (best-effort)
  useEffect(() => {
    const flush = () => persistState();
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, []);

  const value: WorkspaceContextValue = useMemo(
    () => ({
    state,
    toggleSidebar: () => dispatch({ type: 'toggleSidebar' }),
    openRoute: (route, opts) => dispatch({ type: 'openRoute', route, pane: opts?.pane, newTab: opts?.newTab }),
    openInSplit: (route) => dispatch({ type: 'openInSplit', route }),
    closeTab: (pane, tabId) => {
      const target = getPane(state, pane);
      const exists = target.tabs.some((t) => t.id === tabId);
      if (!exists) return;
      dispatch({ type: 'closeTab', pane, tabId });
      toastTabClosed(() => dispatch({ type: 'reopenLastClosed' }));
    },
    closeOtherTabs: (pane, keepTabId) => dispatch({ type: 'closeOtherTabs', pane, keepTabId }),
    closeAllTabs: (pane) => {
      const count = getPane(state, pane).tabs.length;
      if (count === 0) return;
      dispatch({ type: 'closeAllTabs', pane });
      toastAllTabsClosed(count);
    },
    activateTab: (pane, tabId) => dispatch({ type: 'activateTab', pane, tabId }),
    renameTab: (pane, tabId, title) => dispatch({ type: 'renameTab', pane, tabId, title }),
    moveTab: (pane, from, to) => dispatch({ type: 'moveTab', pane, from, to }),
    setTabOrder: (pane, tabIds) => dispatch({ type: 'setTabOrder', pane, tabIds }),
    toggleSplit: () => dispatch({ type: 'toggleSplit' }),
    closeSplit: () => dispatch({ type: 'closeSplit' }),
    setDivider: (value) => dispatch({ type: 'setDivider', value }),
    focusPane: (pane) => dispatch({ type: 'focusPane', pane }),
    reopenLastClosed: () => {
      if (state.recentClosed.length === 0) return;
      dispatch({ type: 'reopenLastClosed' });
      toastTabRestored();
    },
    replayOnboarding: () => dispatch({ type: 'replayOnboarding' }),
    finishOnboarding: () => dispatch({ type: 'finishOnboarding' }),
    activeTab: (() => {
      const pane = getPane(state, state.activePane);
      return pane.tabs.find((t) => t.id === pane.activeTabId) ?? null;
    })(),
    tabLabel: (tab) => tab.title ?? ROUTE_LABEL[tab.route],
    }),
    [state],
  );

  // 라우트 ↔ hash 동기화 (딥링크/뒤로가기 지원). 쇼케이스 hash는 덮지 않는다.
  const activeRouteKey = value.activeTab?.route ?? null;
  useEffect(() => {
    if (window.location.hash === '#/showcase') return;
    if (!value.activeTab) return;
    const target = `#/${value.activeTab.route}`;
    if (window.location.hash !== target) {
      window.location.hash = target;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.activePane, activeRouteKey, state.paneOne.activeTabId, state.paneTwo.activeTabId]);

  useEffect(() => {
    const onHashChange = () => {
      const route = window.location.hash.replace(/^#\/?/, '');
      if (isRouteId(route)) {
        dispatch({ type: 'openRoute', route });
      }
    };
    // 초기 진입 시 hash를 읽어 해당 화면을 연다 (딥링크).
    onHashChange();
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  if (!hydrated) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--sh-text-muted)]">
        {Strings.workspace.loading}
      </div>
    );
  }

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace는 WorkspaceProvider 안에서만 사용할 수 있습니다.');
  }
  return ctx;
}

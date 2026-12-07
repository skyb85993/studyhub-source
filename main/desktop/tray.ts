/**
 * 시스템 트레이 메뉴/수명주기 (GOAL-8-1).
 * - 메뉴 문구는 한국어로 고정한다: 열기 / 빠른 검색 / 종료.
 * - 생성·표시·해제는 멱등이며, 실패를 성공으로 보고하지 않는다.
 * - Electron Tray는 테스트에서 주입 가능한 최소 인터페이스로만 다룬다.
 */
export type TrayMenuModel =
  | { type: 'normal'; id: 'open' | 'quick-search' | 'quit'; label: string }
  | { type: 'separator' };

export const TRAY_MENU_LABELS = {
  open: 'StudyHub 열기',
  quickSearch: '빠른 검색',
  quit: '종료',
} as const;

export function buildTrayMenuModel(): TrayMenuModel[] {
  return [
    { type: 'normal', id: 'open', label: TRAY_MENU_LABELS.open },
    { type: 'normal', id: 'quick-search', label: TRAY_MENU_LABELS.quickSearch },
    { type: 'separator' },
    { type: 'normal', id: 'quit', label: TRAY_MENU_LABELS.quit },
  ];
}

export type TrayLike = {
  setToolTip(tooltip: string): void;
  setContextMenu(menu: unknown): void;
  destroy(): void;
  isDestroyed(): boolean;
  on(event: 'click', listener: () => void): void;
};

export type TrayManagerDeps = {
  /** 실제 Tray 인스턴스를 만든다. 아이콘 로딩 실패 시 throw. */
  createTray(): TrayLike;
  /** 주입된 메뉴 모델을 네이티브 메뉴로 변환한다. */
  createMenu(model: TrayMenuModel[]): unknown;
  onOpen(): void;
  onQuickSearch(): void;
  onQuit(): void;
  logError?(message: string, error: unknown): void;
};

export type TrayManager = {
  /** 트레이를 보장한다. 이미 있으면 true. 생성 실패 시 false. */
  ensure(): boolean;
  /** 트레이를 제거한다. 없으면 false. */
  destroy(): boolean;
  isActive(): boolean;
};

export function createTrayManager(deps: TrayManagerDeps): TrayManager {
  let tray: TrayLike | null = null;

  const safeDestroy = (instance: TrayLike): void => {
    try {
      if (!instance.isDestroyed()) instance.destroy();
    } catch (error) {
      deps.logError?.('TRAY_DESTROY_FAILED', error);
    }
  };

  return {
    ensure(): boolean {
      if (tray && !tray.isDestroyed()) return true;
      if (tray && tray.isDestroyed()) tray = null;
      try {
        const created = deps.createTray();
        const menu = deps.createMenu(buildTrayMenuModel());
        created.setToolTip('StudyHub');
        created.setContextMenu(menu);
        created.on('click', () => deps.onOpen());
        tray = created;
        return true;
      } catch (error) {
        deps.logError?.('TRAY_CREATE_FAILED', error);
        tray = null;
        return false;
      }
    },
    destroy(): boolean {
      if (!tray) return false;
      const current = tray;
      tray = null;
      safeDestroy(current);
      return true;
    },
    isActive(): boolean {
      return Boolean(tray && !tray.isDestroyed());
    },
  };
}

/**
 * 백그라운드 작업 정책 (GOAL-8-1).
 * - 트레이로 숨겨도 승인된 인덱싱/진행 중 동기화/알림 스케줄러는 계속 동작한다.
 * - 사용자가 백그라운드 작업을 끄면 숨김 시 인덱싱을 자동 일시정지하고, 복원 시 자동 재개한다.
 * - 오프라인이면 새 동기화 시작을 막고, 진행 중 작업은 기존 AbortController로 취소할 수 있다.
 * - 자동 재시도/자동 새 다운로드는 없다 (SYNC_AUTO_RETRY_LIMIT = 0).
 * - 숨김 상태에서는 진행률 IPC 브로드캐스트를 생략해 유휴 CPU를 줄인다.
 */
export const SYNC_AUTO_RETRY_LIMIT = 0;

export type BackgroundSettings = {
  backgroundTasksEnabled: boolean;
};

export type BackgroundContext = {
  windowVisible: boolean;
  indexingRunning: boolean;
  /** 사용자가 명시적으로 일시정지한 상태 (복원 시 건드리지 않음) */
  indexingPausedByUser: boolean;
  /** 이전 숨김에서 정책이 자동 일시정지한 상태 */
  indexingAutoPaused: boolean;
  online: boolean;
};

export type BackgroundDecision = {
  /** 숨김 진입 시 인덱싱을 자동 일시정지해야 하는가 */
  pauseIndexing: boolean;
  /** 복원 시 자동 재개해야 하는가 */
  resumeIndexing: boolean;
  /** 새 동기화 시작을 허용하는가 */
  allowSyncStart: boolean;
  reasons: string[];
};

export function decideBackgroundBehavior(
  settings: BackgroundSettings,
  context: BackgroundContext,
): BackgroundDecision {
  const reasons: string[] = [];
  const hidden = !context.windowVisible;
  if (!settings.backgroundTasksEnabled && hidden && context.indexingRunning && !context.indexingPausedByUser) {
    reasons.push('백그라운드 작업이 꺼져 있어 숨김 시 인덱싱을 일시정지합니다.');
    return { pauseIndexing: true, resumeIndexing: false, allowSyncStart: false, reasons };
  }
  if (!settings.backgroundTasksEnabled && !hidden && context.indexingAutoPaused && !context.indexingPausedByUser) {
    // 정책이 자동 일시정지한 경우에만 복원 시 재개한다 (사용자가 직접 멈춘 상태는 건드리지 않음).
    reasons.push('창 복원 시 자동 일시정지된 인덱싱을 재개합니다.');
    return { pauseIndexing: false, resumeIndexing: true, allowSyncStart: context.online, reasons };
  }
  if (!context.online) {
    reasons.push('오프라인 상태여서 새 동기화를 시작하지 않습니다.');
  }
  return {
    pauseIndexing: false,
    resumeIndexing: false,
    allowSyncStart: context.online,
    reasons,
  };
}

/** 숨김 상태에서는 렌더러로 진행률을 보내지 않는다 (복원 시 status 조회로 동기화). */
export function shouldBroadcastProgress(windowVisible: boolean): boolean {
  return windowVisible;
}

/**
 * 키(예: 계정 ID)별 단일 실행 게이트.
 * 동기화/인덱싱 워커가 중복으로 겹치지 않도록 하며, 완료 콜백은 한 번만 유효하다.
 */
export type SingleFlight = {
  tryStart(key: string): (() => void) | null;
  isRunning(key: string): boolean;
  size(): number;
};

export function createSingleFlight(): SingleFlight {
  const running = new Map<string, object>();
  return {
    tryStart(key: string): (() => void) | null {
      if (running.has(key)) return null;
      const token = {};
      running.set(key, token);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        if (running.get(key) === token) running.delete(key);
      };
    },
    isRunning(key: string): boolean {
      return running.has(key);
    },
    size(): number {
      return running.size;
    },
  };
}

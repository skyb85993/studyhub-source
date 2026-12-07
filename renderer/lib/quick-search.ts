/**
 * 전역 빠른 검색 상태 전달 (GOAL-8-1).
 * Main의 quickSearchFocus 푸시가 라우트 전환 직전에 도착하므로, 검색 화면이
 * 마운트되기 전이어도 모드를 잃지 않도록 모듈 플래그로 보완한다.
 */
const QUICK_SEARCH_EVENT = 'studyhub:quick-search';
let pending = false;

/** 빠른 검색으로 열릴 예정임을 표시한다 (라우트 전환 전 호출). */
export function markQuickSearchPending(): void {
  pending = true;
}

/** 대기 중인 빠른 검색 표시를 1회 소비한다 (검색 화면 마운트 시). */
export function consumeQuickSearchPending(): boolean {
  const value = pending;
  pending = false;
  return value;
}

/** 이미 마운트된 검색 화면에 빠른 검색 모드 변경을 알린다. */
export function announceQuickSearchMode(active: boolean): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(QUICK_SEARCH_EVENT, { detail: { active } }));
}

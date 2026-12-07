/**
 * 토스트 헬퍼 — sonner 래핑. 사용자 행동에 대한 가벼운 피드백/실행 취소.
 */
import { toast } from 'sonner';
import { Strings } from '@/lib/strings';

/** 단일 탭을 닫았을 때: 실행 취소 액션 포함 */
export function toastTabClosed(onUndo: () => void): void {
  toast(Strings.toast.tabClosed, {
    action: { label: Strings.toast.undo, onClick: onUndo },
  });
}

/** 여러 탭을 닫았을 때: 개수만 알린다 */
export function toastAllTabsClosed(count: number): void {
  toast(Strings.toast.allTabsClosed(count));
}

export function toastWelcome(): void {
  toast.success(Strings.toast.welcome);
}

export function toastTabRestored(): void {
  toast.success(Strings.toast.tabRestored);
}

/**
 * 모의 provider 어댑터 5종 (GOAL-6-1).
 * 실제 서비스/계정/HTTP 요청을 사용하지 않고 결정적인 픽스처만 반환한다.
 * 실패/충돌/지연은 테스트 주입으로 재현하며, 쓰기/업로드/발송 메서드는 존재하지 않는다.
 */
import type { ProviderId } from '../../shared/sync';
import type { ExternalItem, FetchPageArgs, FetchPageResult, ProviderAdapter } from './provider';
import { SyncError } from './errors';

export type MockBehavior = {
  /** 페이지당 항목 수 */
  pageSize?: number;
  /** 총 항목 수 */
  totalItems?: number;
  /** 다음 cursor 값 (recovery 테스트용) */
  cursorPrefix?: string;
  /** 특정 페이지/횟수에서 실패 주입 */
  failTimes?: number;
  failCode?: 'NETWORK' | 'RATE_LIMITED' | 'TOKEN_EXPIRED' | 'PROVIDER_ERROR';
  /** 충돌을 유발할 external id */
  conflictExternalId?: string;
  /** 호출 전 지연(취소 테스트용) */
  delayMs?: number;
};

const LABELS: Record<ProviderId, string> = {
  'microsoft-todo': 'Microsoft To Do (모의)',
  onedrive: 'OneDrive (모의)',
  'google-drive': 'Google Drive (모의)',
  gmail: 'Gmail (모의)',
  'google-calendar': 'Google Calendar (모의)',
};

const SCOPES: Record<ProviderId, string[]> = {
  'microsoft-todo': ['Tasks.Read'],
  onedrive: ['Files.Read'],
  'google-drive': ['drive.readonly'],
  gmail: ['gmail.readonly'],
  'google-calendar': ['calendar.readonly'],
};

export function createMockAdapter(id: ProviderId, behavior: MockBehavior = {}): ProviderAdapter {
  const pageSize = behavior.pageSize ?? 3;
  const total = behavior.totalItems ?? 7;
  const prefix = behavior.cursorPrefix ?? 'mock-cursor';
  let calls = 0;
  const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(new SyncError('CANCELLED', '가져오기가 취소되었습니다.')); return; }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new SyncError('CANCELLED', '가져오기가 취소되었습니다.'));
    }, { once: true });
  });

  return {
    id,
    displayName: LABELS[id],
    scopes: SCOPES[id],
    capabilities: { read: true, incremental: true, import: true, write: false, download: false },
    async fetchPage(args: FetchPageArgs): Promise<FetchPageResult> {
      calls += 1;
      if (behavior.delayMs) await sleep(behavior.delayMs, args.signal);
      if (args.signal?.aborted) throw new SyncError('CANCELLED', '가져오기가 취소되었습니다.');
      if (behavior.failTimes && calls <= behavior.failTimes) {
        const code = behavior.failCode ?? 'NETWORK';
        throw new SyncError(code, code === 'RATE_LIMITED' ? '요청 한도 초과' : '모의 네트워크 오류', true);
      }
      const offset = args.cursor ? Number(args.cursor.split(':').pop() ?? 0) : 0;
      const start = Number.isFinite(offset) ? Math.max(0, offset) : 0;
      const end = Math.min(start + pageSize, total);
      const items: ExternalItem[] = [];
      for (let i = start; i < end; i += 1) {
        const externalId = `${id}-item-${i}`;
        items.push({
          externalId,
          kind: id === 'onedrive' || id === 'google-drive' ? 'file' : id === 'gmail' ? 'message' : id === 'google-calendar' ? 'event' : 'task',
          title: behavior.conflictExternalId === externalId ? `${externalId} 원격 수정본` : `${id} 항목 ${i}`,
          updatedAt: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
          payload: { provider: id, index: i, externalId },
        });
      }
      const hasMore = end < total;
      return { items, hasMore, nextCursor: hasMore ? `${prefix}:${end}` : null };
    },
    async revokeMock() { /* 실제 폐기 요청 없음 — 로컬 토큰만 삭제된다 */ },
  };
}

export function createAllMockAdapters(): ProviderAdapter[] {
  return (Object.keys(SCOPES) as ProviderId[]).map((id) => createMockAdapter(id));
}

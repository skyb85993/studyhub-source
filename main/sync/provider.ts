/** Provider 어댑터 계약 (GOAL-6-1). 모든 어댑터는 읽기 전용이며 쓰기/업로드 API를 노출하지 않는다. */
import type { ProviderId } from '../../shared/sync';

export type ExternalItem = {
  externalId: string;
  kind: 'task' | 'event' | 'file' | 'message' | 'other';
  title: string;
  updatedAt: string;
  payload: Record<string, unknown>;
};

export type FetchPageArgs = {
  accountId: string;
  cursor: string | null;
  signal?: AbortSignal;
};

export type FetchPageResult = {
  items: ExternalItem[];
  nextCursor: string | null;
  hasMore: boolean;
};

export type ProviderAdapter = {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly scopes: string[];
  readonly capabilities: { read: true; incremental: true; import: true; write: false; download: false };
  fetchPage(args: FetchPageArgs): Promise<FetchPageResult>;
  /** 실제 토큰 폐기는 어댑터에서 하지 않는다(mock). 로컬 토큰 삭제는 manager가 수행한다. */
  revokeMock?(): Promise<void>;
  /** 실제 provider만 구현: 인증 코드 교환/갱신은 Main에서만 사용하고 토큰은 Renderer로 반환하지 않는다. */
  exchangeCode?(args: { code: string; codeVerifier: string; scopes: string[]; signal?: AbortSignal }): Promise<{
    accessToken: string; refreshToken: string | null; expiresAt: string | null; scopes: string[];
  }>;
  refreshToken?(token: {
    accessToken: string; refreshToken: string | null; expiresAt: string | null; scopes: string[];
  }, signal?: AbortSignal): Promise<{
    accessToken: string; refreshToken: string | null; expiresAt: string | null; scopes: string[];
  }>;
  /** OneDrive: 승인된 폴더 탐색/다운로드 */
  browse?(folderId: string | null, signal?: AbortSignal): Promise<Array<{
    id: string; name: string; isFolder: boolean; size: number | null; modifiedAt: string | null;
  }>>;
  download?(args: {
    accountId: string; fileId: string; name: string; size: number;
    /** Main이 DB의 승인 폴더 목록에서 읽어 전달한다. 어댑터가 Graph로 조상 폴더를 대조한다. */
    approvedFolderIds: string[];
    signal?: AbortSignal; onProgress?: (bytes: number, total: number) => void;
  }): Promise<{ localPath: string; sha256: string }>;
  /** Gmail: 사용자가 선택한 메시지의 본문만 온디맨드 조회 */
  getMessageBody?(accountId: string, messageId: string, signal?: AbortSignal): Promise<{ text: string; candidates: Array<{
    id: string; messageId: string; kind: 'task' | 'event'; title: string; reason: string; suggestedAt: string | null;
  }> }>;
  /** Google Calendar: 캘린더 목록/명시적 이벤트 생성 */
  listCalendars?(signal?: AbortSignal): Promise<Array<{ id: string; name: string; selected: boolean; primary: boolean }>>;
  addEvent?(args: { calendarId: string; title: string; startAt: string; endAt?: string | null; allDay?: boolean; signal?: AbortSignal }): Promise<{ id: string }>;
  /** To Do: 별도 동의 후에만 호출되는 명시적 쓰기 */
  addTask?(args: { listId: string; title: string; dueAt?: string | null; signal?: AbortSignal }): Promise<{ id: string }>;
};

/** 어댑터 등록소 — provider별 독립 인스턴스를 반환한다. */
export function createProviderRegistry(adapters: ProviderAdapter[]) {
  const map = new Map(adapters.map((a) => [a.id, a]));
  return {
    get(id: ProviderId): ProviderAdapter {
      const adapter = map.get(id);
      if (!adapter) throw new Error(`등록되지 않은 provider입니다: ${id}`);
      return adapter;
    },
    list(): ProviderAdapter[] { return [...map.values()]; },
    has(id: ProviderId): boolean { return map.has(id); },
  };
}

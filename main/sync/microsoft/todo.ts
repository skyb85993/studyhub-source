/**
 * Microsoft To Do provider (GOAL-6-2). Graph 읽기 전용 가져오기 + 별도 동의 후 명시적 쓰기 1종.
 * Tasks.Read로 시작하며 Tasks.ReadWrite는 사용자 명시 동의 후에만 요청한다.
 */
import type { ProviderAdapter, ExternalItem, FetchPageResult } from '../provider';
import { SyncError } from '../errors';
import { createGraphClient, type GraphFetch, type TokenResult } from './graph';

type ListRow = { id: string; displayName?: string };
type TaskRow = {
  id: string; title?: string; status?: string; importance?: string;
  dueDateTime?: { dateTime?: string; timeZone?: string } | null;
  body?: { content?: string } | null;
  createdDateTime?: string; lastModifiedDateTime?: string;
};

const cursorEncode = (links: Record<string, string>): string => Buffer.from(JSON.stringify(links), 'utf8').toString('base64url');
const cursorDecode = (cursor: string | null): Record<string, string> => {
  if (!cursor) return {};
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Record<string, string>;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
};

function mapTask(task: TaskRow, list: ListRow): ExternalItem | null {
  if (typeof task.id !== 'string' || !task.id) return null;
  const due = task.dueDateTime?.dateTime;
  return {
    externalId: `${list.id}:${task.id}`,
    kind: 'task',
    title: String(task.title ?? '제목 없음').slice(0, 500),
    updatedAt: task.lastModifiedDateTime ?? task.createdDateTime ?? new Date().toISOString(),
    payload: {
      provider: 'microsoft-todo', id: task.id, listId: list.id,
      listName: list.displayName ?? '',
      title: String(task.title ?? ''),
      status: String(task.status ?? 'notStarted'),
      importance: String(task.importance ?? 'normal'),
      dueAt: due ? new Date(`${due}Z`).toISOString() : null,
      body: String(task.body?.content ?? '').slice(0, 5000),
    },
  };
}

export function createMicrosoftTodoAdapter(options: {
  fetchImpl: GraphFetch;
  getToken(): TokenResult | null;
  refresh?(token: TokenResult): Promise<TokenResult>;
  onToken?(token: TokenResult): void;
}): ProviderAdapter {
  const graph = createGraphClient(options);
  return {
    id: 'microsoft-todo',
    displayName: 'Microsoft To Do',
    scopes: ['offline_access', 'Tasks.Read'],
    capabilities: { read: true, incremental: true, import: true, write: false, download: false },
    async fetchPage(args): Promise<FetchPageResult> {
      const links = cursorDecode(args.cursor);
      let lists: ListRow[];
      if (Object.keys(links).length === 0) {
        lists = await graph.paginate<ListRow>('/me/todo/lists', { '$top': '100' }, args.signal);
      } else {
        lists = Object.keys(links).map((id) => ({ id }));
      }
      const items: ExternalItem[] = [];
      const seen = new Set<string>();
      const nextLinks: Record<string, string> = {};
      for (const list of lists) {
        if (args.signal?.aborted) throw new SyncError('CANCELLED', '가져오기가 취소되었습니다.');
        try {
          const url = links[list.id] ?? `/me/todo/lists/${encodeURIComponent(list.id)}/tasks/delta`;
          let response: { value?: TaskRow[]; '@odata.deltaLink'?: string; '@odata.nextLink'?: string } =
            await graph.request(url, { signal: args.signal });
          for (const task of response.value ?? []) {
            const mapped = mapTask(task, list);
            if (mapped && !seen.has(mapped.externalId)) { seen.add(mapped.externalId); items.push(mapped); }
          }
          // deltaLink가 없는 구현/목 응답은 nextLink 페이지를 따라간다.
          let guard = 0;
          while (!response['@odata.deltaLink'] && response['@odata.nextLink'] && guard < 100) {
            guard += 1;
            response = await graph.request(response['@odata.nextLink'], { signal: args.signal });
            for (const task of response.value ?? []) {
              const mapped = mapTask(task, list);
              if (mapped && !seen.has(mapped.externalId)) { seen.add(mapped.externalId); items.push(mapped); }
            }
          }
          const delta = response['@odata.deltaLink'];
          if (delta && !delta.includes('$deltatoken=deleted')) nextLinks[list.id] = delta;
        } catch (error) {
          if (error instanceof SyncError && error.code === 'NOT_FOUND') continue; // 삭제된 목록
          throw error;
        }
      }
      return { items, nextCursor: cursorEncode(nextLinks), hasMore: false };
    },
    async addTask({ listId, title, dueAt, signal }) {
      if (!/^[A-Za-z0-9._~:/?#@!$&'()*+,;=-]{1,300}$/.test(listId)) {
        throw new SyncError('INVALID_CALLBACK', '목록 식별자가 올바르지 않습니다.');
      }
      const body: Record<string, unknown> = { title: title.trim().slice(0, 500) };
      if (dueAt) body.dueDateTime = { dateTime: new Date(dueAt).toISOString().replace('Z', ''), timeZone: 'UTC' };
      const created = await graph.request<{ id: string }>(`/me/todo/lists/${encodeURIComponent(listId)}/tasks`, {
        method: 'POST', body, signal,
      });
      return { id: String(created.id) };
    },
  };
}

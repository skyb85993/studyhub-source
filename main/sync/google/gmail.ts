/**
 * Gmail provider (GOAL-6-3): 읽기 전용 메시지 목록/본문 온디맨드.
 * 자동 생성/발송/삭제 없음. 본문은 HTML을 실행하지 않는 평문으로만 반환하고,
 * "할 일/일정 후보"는 사용자 검토용 후보로만 제공한다.
 */
import type { ProviderAdapter, ExternalItem } from '../provider';
import type { GmailCandidate, GmailFilters } from '../../../shared/sync';
import { SyncError } from '../errors';
import { createGoogleClient, type GoogleFetch, type TokenResult } from './http';
import { GOOGLE_SCOPES } from './auth';

type MessageSummary = {
  id?: string; threadId?: string; snippet?: string; labelIds?: string[];
  payload?: { headers?: Array<{ name?: string; value?: string }> };
};
type MessageDetail = MessageSummary & {
  payload?: {
    headers?: Array<{ name?: string; value?: string }>;
    mimeType?: string;
    body?: { data?: string };
    parts?: Array<{ mimeType?: string; body?: { data?: string }; parts?: unknown[] }>;
  };
};

function header(headers: Array<{ name?: string; value?: string }> | undefined, name: string): string {
  return headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? '';
}
function decodeBase64Url(data: string | undefined): string {
  if (!data) return '';
  try { return Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); }
  catch { return ''; }
}
/** script/style/img/iframe 제거 + 태그/엔티티 정리 — HTML은 절대 실행하지 않는다. */
export function plainTextFromHtml(raw: string): string {
  const stripped = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ').trim();
  return stripped.slice(0, 20_000);
}
function extractBody(message: MessageDetail): string {
  const parts = message.payload?.parts ?? [];
  const pick = (part: { mimeType?: string; body?: { data?: string } }): string =>
    part.mimeType === 'text/plain' ? decodeBase64Url(part.body?.data) : '';
  const plain = pick(message.payload ?? {});
  if (plain) return plainTextFromHtml(plain);
  for (const part of parts) {
    const text = pick(part);
    if (text) return plainTextFromHtml(text);
  }
  return plainTextFromHtml(decodeBase64Url(message.payload?.body?.data));
}

const TASK_WORDS = ['할 일', '제출', '마감', '과제', '확인 필요', 'todo', 'deadline', 'submit'];
const EVENT_WORDS = ['회의', '미팅', '일정', '세미나', '발표', 'meeting', 'event', 'presentation'];

export function extractCandidates(messageId: string, subject: string, body: string): GmailCandidate[] {
  const text = `${subject} ${body}`.toLowerCase();
  const kind: 'task' | 'event' | null = EVENT_WORDS.some((w) => text.includes(w))
    ? 'event' : TASK_WORDS.some((w) => text.includes(w)) ? 'task' : null;
  if (!kind) return [];
  return [{
    id: `${messageId}-${kind}`, messageId, kind,
    title: subject.slice(0, 200) || '(제목 없음)',
    reason: kind === 'task' ? '할 일/마감 관련 표현이 포함된 메일' : '일정/회의 관련 표현이 포함된 메일',
    suggestedAt: null,
  }];
}

export function createGmailAdapter(options: {
  fetchImpl: GoogleFetch;
  getToken(): TokenResult | null;
  refresh?(token: TokenResult): Promise<TokenResult>;
  onToken?(token: TokenResult): void;
  filtersFor(accountId: string): GmailFilters;
}): ProviderAdapter {
  const client = createGoogleClient(options);
  const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

  return {
    id: 'gmail',
    displayName: 'Gmail',
    scopes: [...GOOGLE_SCOPES.gmailRead],
    capabilities: { read: true, incremental: true, import: true, write: false, download: false },
    async fetchPage(args) {
      const filters = options.filtersFor(args.accountId);
      const query: Record<string, string> = { pageSize: '50' };
      if (filters.query) query.q = filters.query;
      if (filters.labelIds.length) query.labelIds = filters.labelIds.join(',');
      if (args.cursor) query.pageToken = args.cursor;
      const page = await client.request<{ messages?: Array<{ id?: string }>; nextPageToken?: string }>(
        `${API}/messages?${new URLSearchParams(query).toString()}`, { signal: args.signal },
      );
      const ids = (page.messages ?? []).map((m) => String(m.id ?? '')).filter(Boolean).slice(0, 50);
      const items: ExternalItem[] = [];
      for (const id of ids) {
        if (args.signal?.aborted) throw new SyncError('CANCELLED', '가져오기가 취소되었습니다.');
        const detail = await client.request<MessageSummary>(
          `${API}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
          { signal: args.signal },
        );
        const headers = detail.payload?.headers;
        const subject = header(headers, 'Subject');
        const from = header(headers, 'From');
        const date = header(headers, 'Date');
        items.push({
          externalId: `message:${id}`, kind: 'message', title: subject.slice(0, 500) || '(제목 없음)',
          updatedAt: date && !Number.isNaN(new Date(date).getTime()) ? new Date(date).toISOString() : new Date().toISOString(),
          payload: { provider: 'gmail', id, from: from.slice(0, 300), subject: subject.slice(0, 500),
            snippet: String(detail.snippet ?? '').slice(0, 500), labels: detail.labelIds ?? [] },
        });
      }
      return { items, nextCursor: page.nextPageToken ?? null, hasMore: Boolean(page.nextPageToken) };
    },
    /** 온디맨드 본문 조회 (메일함 전체를 읽지 않는다) */
    async getMessageBody(accountId: string, messageId: string, signal?: AbortSignal): Promise<{ text: string; candidates: GmailCandidate[] }> {
      if (!/^[A-Za-z0-9_-]{1,200}$/.test(messageId)) throw new SyncError('INVALID_CALLBACK', '메시지 식별자가 올바르지 않습니다.');
      void accountId;
      const detail = await client.request<MessageDetail>(
        `${API}/messages/${encodeURIComponent(messageId)}?format=full`, { signal },
      );
      const text = extractBody(detail);
      const subject = header(detail.payload?.headers, 'Subject');
      return { text, candidates: extractCandidates(messageId, subject, text) };
    },
  };
}

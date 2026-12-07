/**
 * Google Calendar provider (GOAL-6-3): 복수 캘린더 읽기/증분 동기화.
 * 원격 생성은 별도 쓰기 동의 후 사용자가 명시적으로 실행한 경우에만 허용한다.
 */
import type { ProviderAdapter, ExternalItem } from '../provider';
import { SyncError } from '../errors';
import { createGoogleClient, type GoogleFetch, type TokenResult } from './http';
import { GOOGLE_SCOPES } from './auth';

const API = 'https://www.googleapis.com/calendar/v3';
type CalendarEvent = {
  id?: string; summary?: string; description?: string; location?: string;
  status?: string; updated?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  recurrence?: string[];
  iCalUID?: string;
};
type CalendarRow = { id?: string; summary?: string; selected?: boolean; primary?: boolean };

const cursorEncode = (tokens: Record<string, string>): string => Buffer.from(JSON.stringify(tokens), 'utf8').toString('base64url');
const cursorDecode = (raw: string | null): Record<string, string> => {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Record<string, string>;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch { return {}; }
};

function mapEvent(event: CalendarEvent, calendarId: string): ExternalItem | null {
  if (!event.id || event.status === 'cancelled') return null;
  const allDay = Boolean(event.start?.date && !event.start?.dateTime);
  const startAt = event.start?.dateTime ?? event.start?.date ?? null;
  if (!startAt) return null;
  return {
    externalId: `${calendarId}:${event.id}`,
    kind: 'event',
    title: String(event.summary ?? '(제목 없음)').slice(0, 500),
    updatedAt: event.updated ?? new Date().toISOString(),
    payload: {
      provider: 'google-calendar', calendarId, eventId: event.id,
      startAt, endAt: event.end?.dateTime ?? event.end?.date ?? startAt,
      allDay, timeZone: event.start?.timeZone ?? null,
      recurrence: Array.isArray(event.recurrence) ? event.recurrence.join('\n') : null,
      iCalUID: event.iCalUID ?? null,
      description: String(event.description ?? '').slice(0, 5000),
      location: String(event.location ?? '').slice(0, 500),
    },
  };
}

export function createGoogleCalendarAdapter(options: {
  fetchImpl: GoogleFetch;
  getToken(): TokenResult | null;
  refresh?(token: TokenResult): Promise<TokenResult>;
  onToken?(token: TokenResult): void;
  calendarsFor(accountId: string): string[];
}): ProviderAdapter {
  const client = createGoogleClient(options);

  return {
    id: 'google-calendar',
    displayName: 'Google Calendar',
    scopes: [...GOOGLE_SCOPES.calendarRead],
    capabilities: { read: true, incremental: true, import: true, write: false, download: false },
    async fetchPage(args) {
      const tokens = cursorDecode(args.cursor);
      const calendars = options.calendarsFor(args.accountId);
      if (calendars.length === 0) return { items: [], nextCursor: null, hasMore: false };
      const items: ExternalItem[] = [];
      const nextTokens: Record<string, string> = {};
      const seen = new Set<string>();
      for (const calendarId of calendars) {
        if (args.signal?.aborted) throw new SyncError('CANCELLED', '가져오기가 취소되었습니다.');
        const params = new URLSearchParams({ maxResults: '250', singleEvents: 'false' });
        const saved = tokens[calendarId];
        if (saved) params.set(saved.includes('$') || saved.startsWith('R') ? 'syncToken' : 'pageToken', saved);
        let pageToken: string | null = null;
        for (let guard = 0; guard < 100; guard += 1) {
          if (pageToken) params.set('pageToken', pageToken);
          try {
            const page = await client.request<{
              items?: CalendarEvent[]; nextPageToken?: string; nextSyncToken?: string;
            }>(`${API}/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`, { signal: args.signal });
            for (const event of page.items ?? []) {
              const mapped = mapEvent(event, calendarId);
              if (mapped && !seen.has(mapped.externalId)) { seen.add(mapped.externalId); items.push(mapped); }
            }
            if (page.nextPageToken) { pageToken = page.nextPageToken; continue; }
            if (page.nextSyncToken) nextTokens[calendarId] = page.nextSyncToken;
            break;
          } catch (error) {
            // 410 GONE: 저장된 syncToken이 만료되면 해당 캘린더를 전체 재동기화한다.
            if (error instanceof SyncError && error.code === 'NOT_FOUND' && saved) {
              delete tokens[calendarId];
              params.delete('syncToken'); params.delete('pageToken');
              pageToken = null;
              continue;
            }
            throw error;
          }
        }
      }
      return { items, nextCursor: cursorEncode(nextTokens), hasMore: false };
    },
    async listCalendars(signal?: AbortSignal) {
      const rows = await client.paginate<CalendarRow>(`${API}/users/me/calendarList`, { maxResults: '250' }, signal);
      return rows.filter((r) => r.id).map((r) => ({
        id: String(r.id), name: String(r.summary ?? r.id), selected: Boolean(r.selected), primary: Boolean(r.primary),
      }));
    },
    async addEvent(args: { calendarId: string; title: string; startAt: string; endAt?: string | null; allDay?: boolean; signal?: AbortSignal }) {
      if (!/^[A-Za-z0-9._@%+-]{1,500}$/.test(args.calendarId)) throw new SyncError('INVALID_CALLBACK', '캘린더 식별자가 올바르지 않습니다.');
      const start = args.allDay
        ? { date: new Date(args.startAt).toISOString().slice(0, 10) }
        : { dateTime: new Date(args.startAt).toISOString() };
      const end = args.endAt
        ? (args.allDay ? { date: new Date(args.endAt).toISOString().slice(0, 10) } : { dateTime: new Date(args.endAt).toISOString() })
        : undefined;
      const body = { summary: args.title.trim().slice(0, 500), start, ...(end ? { end } : {}) };
      const created = await client.request<{ id: string }>(
        `${API}/calendars/${encodeURIComponent(args.calendarId)}/events`, { method: 'POST', body, signal: args.signal },
      );
      return { id: String(created.id) };
    },
  };
}

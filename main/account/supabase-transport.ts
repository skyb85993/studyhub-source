/**
 * Supabase PostgREST 기반 클라우드 동기화 전송 (ACCOUNT-VERIFY-FINAL).
 * - studyhub_accounts/devices/profiles를 멱등하게 준비한다.
 * - 엔티티 테이블과 studyhub_outbox 변경 피드를 함께 기록한다.
 * - 토큰은 Main에서만 사용하고 로그/오류/렌더러에 노출하지 않는다.
 */
import type { CloudIdentity, OutboxKind } from '../../shared/account';
import type { CloudSyncTransport, SyncChange } from './sync';

const REMOTE_TABLE: Record<string, string> = {
  semester: 'studyhub_terms',
  course: 'studyhub_courses',
  lecture: 'studyhub_lectures',
  task: 'studyhub_tasks',
  exam: 'studyhub_exams',
  calendar_event: 'studyhub_calendar_events',
  note: 'studyhub_notes',
  mistake: 'studyhub_mistakes',
  tag: 'studyhub_tags',
  bookmark: 'studyhub_bookmarks',
  link: 'studyhub_links',
  portable_setting: 'studyhub_portable_settings',
};

export type SupabaseTransportDeps = {
  supabaseUrl: string;
  publishableKey: string;
  getAccessToken: () => Promise<string | null>;
  getIdentity: () => CloudIdentity | null;
  getDeviceId: () => string;
  appVersion: string;
  fetchImpl?: typeof fetch;
};

export type SupabaseTransport = CloudSyncTransport & {
  provision: () => Promise<{ accountId: string; deviceId: string }>;
  remoteAccountId: () => string | null;
};

type Provisioned = { authUserId: string; accountId: string; deviceId: string };

function splitCursor(cursor: string | null): { at: string; id: string } | null {
  if (!cursor) return null;
  const index = cursor.lastIndexOf('|');
  if (index <= 0) return null;
  const at = cursor.slice(0, index);
  const id = cursor.slice(index + 1);
  if (!at || !id) return null;
  return { at, id };
}

export function createSupabaseTransport(deps: SupabaseTransportDeps): SupabaseTransport {
  const base = deps.supabaseUrl.replace(/\/$/, '');
  const request = async (path: string, init: RequestInit): Promise<Response> => {
    const token = await deps.getAccessToken();
    if (!token) throw new Error('로그인 세션이 필요합니다. 다시 로그인해 주세요.');
    const headers = new Headers(init.headers);
    headers.set('apikey', deps.publishableKey);
    headers.set('Authorization', `Bearer ${token}`);
    headers.set('content-type', 'application/json');
    const response = await (deps.fetchImpl ?? fetch)(`${base}/rest/v1/${path}`, {
      ...init, headers, signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      let detail = '';
      try {
        const body = await response.json() as Record<string, unknown>;
        const raw = body.message ?? body.error_description ?? body.details ?? body.hint ?? body.code ?? '';
        detail = typeof raw === 'string' ? raw.replace(/[\r\n]+/g, ' ').slice(0, 160) : '';
      } catch { /* 본문이 JSON이 아니면 상태 코드만 사용 */ }
      throw new Error(`Supabase 동기화 요청 실패 (HTTP ${response.status})${detail ? `: ${detail}` : ''}`);
    }
    return response;
  };

  let provisioned: Provisioned | null = null;
  const ensureProvisioned = async (): Promise<Provisioned> => {
    const identity = deps.getIdentity();
    if (!identity) throw new Error('로그인 세션이 필요합니다. 다시 로그인해 주세요.');
    const deviceId = deps.getDeviceId();
    if (provisioned && provisioned.authUserId === identity.id && provisioned.deviceId === deviceId) {
      return provisioned;
    }

    const accountResponse = await request('studyhub_accounts?on_conflict=auth_user_id&select=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify([{
        auth_user_id: identity.id,
        provider: identity.provider,
        provider_subject: identity.providerSubject,
        email: identity.email,
        display_name: identity.displayName,
        avatar_url: identity.avatarUrl,
        email_verified: identity.emailVerified,
      }]),
    });
    const accounts = await accountResponse.json() as { id?: unknown }[];
    const accountId = typeof accounts[0]?.id === 'string' ? accounts[0].id : '';
    if (!accountId) throw new Error('클라우드 계정을 준비하지 못했습니다.');

    await request('studyhub_devices?on_conflict=id&select=id', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify([{
        id: deviceId,
        account_id: accountId,
        name: `StudyHub (${deviceId.slice(0, 8)})`,
        platform: 'win32',
        arch: process.arch === 'arm64' ? 'arm64' : 'x64',
        app_version: deps.appVersion,
      }]),
    });
    await request('studyhub_profiles?on_conflict=account_id&select=account_id', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify([{
        account_id: accountId,
        display_name: identity.displayName,
        theme: 'system',
        locale: 'ko-KR',
        reduced_motion: false,
        updated_at: new Date().toISOString(),
        revision: 0,
      }]),
    });
    provisioned = { authUserId: identity.id, accountId, deviceId };
    return provisioned;
  };

  return {
    provision: async () => {
      const p = await ensureProvisioned();
      return { accountId: p.accountId, deviceId: p.deviceId };
    },
    remoteAccountId: () => provisioned?.accountId ?? null,
    async push(changes: SyncChange[]) {
      const p = await ensureProvisioned();
      const acceptedIds: string[] = [];
      let cursor = '';
      for (const change of changes) {
        const table = REMOTE_TABLE[change.kind];
        if (!table) throw new Error(`클라우드 동기화를 지원하지 않는 종류입니다: ${change.kind}`);
        let payload: unknown;
        try { payload = JSON.parse(change.payload); } catch { throw new Error('동기화 payload가 올바른 JSON이 아닙니다.'); }
        const now = new Date().toISOString();
        await request(`${table}?on_conflict=account_id,entity_id`, {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify([{
            account_id: p.accountId,
            entity_id: change.entityId,
            payload,
            revision: change.revision,
            updated_at: now,
            deleted_at: change.op === 'delete' ? now : null,
          }]),
        });
        const outbox = await request('studyhub_outbox?on_conflict=id&select=id,created_at', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
          body: JSON.stringify([{
            id: change.id,
            account_id: p.accountId,
            device_id: p.deviceId,
            kind: change.kind,
            entity_id: change.entityId,
            op: change.op,
            payload,
            revision: change.revision,
          }]),
        });
        const rows = await outbox.json() as { id?: unknown; created_at?: unknown }[];
        const row = rows[0];
        acceptedIds.push(change.id);
        if (row && typeof row.created_at === 'string' && typeof row.id === 'string') {
          cursor = `${row.created_at}|${row.id}`;
        }
      }
      return { acceptedIds, cursor };
    },
    async pull(cursor: string | null) {
      const p = await ensureProvisioned();
      const params = new URLSearchParams({
        select: 'id,kind,entity_id,op,payload,revision,created_at,device_id',
        account_id: `eq.${p.accountId}`,
        // 내 기기가 만든 변경은 이미 로컬에 있으므로 피드에서 제외한다.
        device_id: `neq.${p.deviceId}`,
        order: 'created_at.asc,id.asc',
        limit: '200',
      });
      const after = splitCursor(cursor);
      if (after) {
        params.set('or', `(created_at.gt.${after.at},and(created_at.eq.${after.at},id.gt.${after.id}))`);
      }
      const response = await request(`studyhub_outbox?${params.toString()}`, { method: 'GET' });
      const rows = await response.json() as Record<string, unknown>[];
      const out: SyncChange[] = [];
      for (const row of rows) {
        const kind = String(row.kind) as OutboxKind;
        const entityId = typeof row.entity_id === 'string' ? row.entity_id : '';
        const id = typeof row.id === 'string' ? row.id : '';
        const createdAt = typeof row.created_at === 'string' ? row.created_at : '';
        if (!id || !entityId || !createdAt || !(kind in REMOTE_TABLE)) continue;
        const payload = typeof row.payload === 'string' ? row.payload : JSON.stringify(row.payload ?? {});
        out.push({
          id, kind, entityId,
          op: row.op === 'delete' ? 'delete' : 'upsert',
          payload,
          revision: Number(row.revision ?? 0),
          accountId: deps.getIdentity()?.id ?? '',
          deviceId: typeof row.device_id === 'string' ? row.device_id : undefined,
          cursor: `${createdAt}|${id}`,
        });
      }
      return out;
    },
  };
}

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase } from '../db/database';
import { createCloudSyncService, sanitizePayload, type CloudSyncTransport, type SyncChange } from './sync';

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222';
const ENTITY = '33333333-3333-4333-8333-333333333333';

let dirs: string[] = [];
beforeEach(() => { dirs = []; });
afterEach(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* noop */ } } });
async function db(): Promise<Database.Database> {
  const d = mkdtempSync(join(tmpdir(), 'acct-sync-'));
  dirs.push(d);
  return openDatabase({ path: join(d, 'db.sqlite'), backupDir: join(d, 'backups') });
}

/** 두 기기가 공유하는 가짜 서버(네트워크 없음) */
function server() {
  let cursor = 0;
  const changes: SyncChange[] = [];
  const seen = new Set<string>();
  const transport: CloudSyncTransport = {
    async push(input) {
      const acceptedIds: string[] = [];
      for (const change of input) {
        const key = `${change.accountId}:${change.kind}:${change.entityId}:${change.revision}`;
        if (!seen.has(key)) { seen.add(key); changes.push(change); }
        acceptedIds.push(change.id); // idempotent 재전송도 성공 처리
      }
      cursor += 1;
      return { acceptedIds, cursor: String(cursor) };
    },
    async pull(after) {
      const from = Number(after ?? 0);
      return changes.filter((_, i) => i + 1 > from);
    },
  };
  return { transport, changes, seen };
}

function make(database: Database.Database, accountId: string, transport: CloudSyncTransport, deviceId: string, applyRemote?: (c: SyncChange) => Promise<void>) {
  let backupCalls = 0;
  const service = createCloudSyncService({
    db: database,
    getAccountId: () => accountId,
    getDeviceId: () => deviceId,
    isReady: () => true,
    transport,
    createBackup: async () => { backupCalls += 1; return { fileName: 'backup.db' }; },
    applyRemote,
  });
  return { service, backupCalls: () => backupCalls };
}

describe('ACCOUNT-03 cloud sync engine', () => {
  it('비밀값을 payload에서 제거한다', () => {
    const clean = JSON.parse(sanitizePayload({
      title: '노트', apiKey: 'secret', nested: { accessToken: 'x', safe: 'ok' },
      baseUrl: 'https://local', provider: 'google',
    })) as Record<string, unknown>;
    expect(clean).toEqual({ title: '노트', nested: { safe: 'ok' }, provider: 'google' });
  });

  it('오프라인 편집을 outbox에 저장하고 재연결 후 push한다', async () => {
    const database = await db();
    const s = server();
    const { service } = make(database, ACCOUNT_A, s.transport, 'device-a');
    service.enqueue('note', ENTITY, 'upsert', { title: '오프라인 노트', apiKey: 'SECRET' });
    expect(service.preview().pending).toBe(1);
    const result = await service.sync();
    expect(result.pushed).toBe(1);
    expect(service.preview().pending).toBe(0);
    expect(s.seen.size).toBe(1);
    database.close();
  });

  it('중복 push는 idempotent하게 처리된다', async () => {
    const database = await db();
    const s = server();
    const a = make(database, ACCOUNT_A, s.transport, 'device-a').service;
    const b = make(database, ACCOUNT_A, s.transport, 'device-b').service;
    a.enqueue('task', ENTITY, 'upsert', { title: '할 일' });
    await a.sync();
    b.enqueue('task', ENTITY, 'upsert', { title: '할 일' });
    await b.sync();
    expect(s.changes).toHaveLength(1);
    a.dispose(); b.dispose(); database.close();
  });

  it('다른 계정의 변경은 가져오지 않는다', async () => {
    const database = await db();
    const s = server();
    const other = make(database, ACCOUNT_B, s.transport, 'device-c').service;
    other.enqueue('note', ENTITY, 'upsert', { title: '다른 계정' });
    await other.sync();
    let applied = 0;
    const mine = make(database, ACCOUNT_A, s.transport, 'device-a', async () => { applied += 1; }).service;
    const result = await mine.importRemote(true);
    expect(result.pulled).toBe(0);
    expect(applied).toBe(0);
    other.dispose(); mine.dispose(); database.close();
  });

  it('가져오기에는 명시 동의와 백업이 필요하다', async () => {
    const database = await db();
    const s = server();
    const { service, backupCalls } = make(database, ACCOUNT_A, s.transport, 'device-a', async () => undefined);
    const denied = await service.importRemote(false);
    expect(denied.status).toBe('error');
    expect(backupCalls()).toBe(0);
    const allowed = await service.importRemote(true);
    expect(allowed.status).toBe('idle');
    expect(backupCalls()).toBe(1);
    service.dispose(); database.close();
  });

  it('로컬 revision이 높으면 충돌로 기록하고 덮어쓰지 않는다', async () => {
    const database = await db();
    const s = server();
    const sender = make(database, ACCOUNT_A, s.transport, 'device-a').service;
    sender.enqueue('note', ENTITY, 'upsert', { title: '원격', revision: 1 });
    await sender.sync();
    const receiver = make(database, ACCOUNT_A, s.transport, 'device-b').service;
    receiver.enqueue('note', ENTITY, 'upsert', { title: '로컬' }); // 로컬 행 등록
    database.prepare(`INSERT INTO cloud_outbox (id, account_id, device_id, kind, entity_id, op, payload, revision, created_at)
      VALUES (?, ?, ?, 'note', ?, 'upsert', ?, 9, ?)`)
      .run('44444444-4444-4444-8444-444444444444', ACCOUNT_A, 'device-b', ENTITY, '{"title":"로컬"}', new Date().toISOString());
    let applied = 0;
    const withApply = make(database, ACCOUNT_A, s.transport, 'device-b', async () => { applied += 1; }).service;
    const result = await withApply.importRemote(true);
    expect(applied).toBe(0);
    expect(result.conflicts).toBeGreaterThan(0);
    sender.dispose(); receiver.dispose(); withApply.dispose(); database.close();
  });

  it('충돌을 기록하고 로컬/원격 선택으로 해결한다', async () => {
    const database = await db();
    const s = server();
    const sender = make(database, ACCOUNT_A, s.transport, 'device-a').service;
    sender.enqueue('note', ENTITY, 'upsert', { title: '원격', revision: 1 });
    await sender.sync();
    const receiver = make(database, ACCOUNT_A, s.transport, 'device-b').service;
    receiver.enqueue('note', ENTITY, 'upsert', { title: '로컬' });
    database.prepare(`INSERT INTO cloud_outbox (id, account_id, device_id, kind, entity_id, op, payload, revision, created_at)
      VALUES (?, ?, ?, 'note', ?, 'upsert', ?, 9, ?)`)
      .run('55555555-5555-4555-8555-555555555555', ACCOUNT_A, 'device-b', ENTITY, '{"title":"로컬"}', new Date().toISOString());
    let applied = 0;
    const receiverWithApply = make(database, ACCOUNT_A, s.transport, 'device-b', async () => { applied += 1; }).service;
    await receiverWithApply.importRemote(true);
    const found = receiverWithApply.conflicts();
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].localRevision).toBe(9);

    const local = await receiverWithApply.resolveConflict(found[0].id, 'local');
    expect(local.message).toContain('로컬 유지');
    expect(applied).toBe(0);

    // 이미 해결된 충돌이므로 재선택은 거부된다(중복 해결 방지).
    await expect(receiverWithApply.resolveConflict(found[0].id, 'remote')).rejects.toThrow();
    expect(applied).toBe(0);
    sender.dispose(); receiver.dispose(); receiverWithApply.dispose(); database.close();
  });

  it('전송 중 오류가 나도 대기 편집을 보존한다', async () => {
    const database = await db();
    const s = server();
    const failing: CloudSyncTransport = {
      push: async () => { throw new Error('네트워크 오류'); },
      pull: async () => [],
    };
    const service = make(database, ACCOUNT_A, failing, 'device-a').service;
    service.enqueue('task', ENTITY, 'upsert', { title: '보존할 편집' });
    await expect(service.sync()).rejects.toThrow('네트워크 오류');
    expect(service.preview().pending).toBe(1);
    expect(s.changes).toHaveLength(0);
    service.dispose(); database.close();
  });

  it('일시정지 상태를 반영한다', async () => {
    const database = await db();
    const service = make(database, ACCOUNT_A, server().transport, 'device-a').service;
    expect(service.pause(true).status).toBe('paused');
    expect(service.pause(false).status).toBe('idle');
    service.dispose(); database.close();
  });

  it('수동 enqueue 없이 로컬 변경을 자동 수집하고 마지막 동기화 시각을 기록한다', async () => {
    const database = await db();
    const s = server();
    const { service } = make(database, ACCOUNT_A, s.transport, 'device-a');
    database.prepare('INSERT INTO notes (id, title, content_md, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run(ENTITY, '자동 수집', '내용', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z');
    expect(service.preview().pending).toBe(0);
    const first = await service.sync();
    expect(first.pushed).toBe(1);
    expect(service.status().lastSyncAt).toBeTruthy();
    expect(service.preview().pending).toBe(0);
    const second = await service.sync();
    expect(second.pushed).toBe(0); // 같은 행을 반복 전송하지 않는다
    service.dispose(); database.close();
  });

  it('내 기기 변경은 다시 적용하지 않지만 원격 커서는 전진한다', async () => {
    const database = await db();
    const own: SyncChange = {
      id: '66666666-6666-4666-8666-666666666666', kind: 'note', entityId: ENTITY,
      op: 'upsert', payload: '{"title":"내 변경"}', revision: 1, accountId: ACCOUNT_A,
      deviceId: 'device-a', cursor: '2026-12-01T10:00:00.000Z|own',
    };
    const other: SyncChange = { ...own, id: '77777777-7777-4777-8777-777777777777', deviceId: 'device-b', cursor: '2026-12-01T10:00:01.000Z|other' };
    let applied = 0;
    const transport: CloudSyncTransport = {
      push: async () => ({ acceptedIds: [], cursor: '' }),
      pull: async () => [own, other],
    };
    const { service } = make(database, ACCOUNT_A, transport, 'device-a', async () => { applied += 1; });
    const result = await service.sync();
    expect(applied).toBe(1);
    expect(result.cursor).toBe(other.cursor);
    service.dispose(); database.close();
  });
});

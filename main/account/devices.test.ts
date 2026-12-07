import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase } from '../db/database';
import { createDeviceService } from './devices';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
let dirs: string[] = [];
beforeEach(() => { dirs = []; });
afterEach(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* noop */ } } });

async function setup(): Promise<Database.Database> {
  const d = mkdtempSync(join(tmpdir(), 'acct-dev-'));
  dirs.push(d);
  const db = await openDatabase({ path: join(d, 'db.sqlite'), backupDir: join(d, 'backups') });
  for (const id of [A, B]) {
    db.prepare(`INSERT INTO cloud_accounts (id,provider,provider_subject,email,display_name,linked_at) VALUES (?, 'google', ?, ?, ?, ?)`)
      .run(id, id, `${id}@example.com`, '학생', new Date().toISOString());
  }
  db.prepare(`INSERT INTO cloud_devices (id,account_id,name,platform,arch,app_version,registered_at) VALUES (?, ?, '현재 기기', 'win32', 'arm64', '1.0.0-rc.8', ?)`)
    .run('device-a', A, new Date().toISOString());
  db.prepare(`INSERT INTO cloud_devices (id,account_id,name,platform,arch,app_version,registered_at) VALUES (?, ?, '다른 기기', 'win32', 'arm64', '1.0.0-rc.8', ?)`)
    .run('device-b', A, new Date().toISOString());
  return db;
}

describe('ACCOUNT-05 devices and profiles', () => {
  it('계정별 기기 목록을 격리한다', async () => {
    const db = await setup();
    const a = createDeviceService({ db, getAccountId: () => A, getDeviceId: () => 'device-a' });
    const b = createDeviceService({ db, getAccountId: () => B, getDeviceId: () => 'device-b' });
    expect(a.list().map((d) => d.id)).toEqual(['device-a', 'device-b']);
    expect(b.list()).toHaveLength(0);
    db.close();
  });

  it('현재 기기는 해지할 수 없고 다른 기기는 해지할 수 있다', async () => {
    const db = await setup();
    const svc = createDeviceService({ db, getAccountId: () => A, getDeviceId: () => 'device-a' });
    expect(() => svc.revoke('device-a')).toThrow();
    expect(svc.revoke('device-b')).toBe(true);
    expect(svc.list().find((d) => d.id === 'device-b')?.revokedAt).toBeTruthy();
    expect(svc.revoke('device-b')).toBe(false); // 중복 해지 방지
    db.close();
  });

  it('이름 변경과 마지막 동기화 시각 갱신', async () => {
    const db = await setup();
    const svc = createDeviceService({ db, getAccountId: () => A, getDeviceId: () => 'device-a' });
    expect(svc.rename('device-a', '서재 PC').name).toBe('서재 PC');
    expect(svc.current()?.name).toBe('서재 PC');
    svc.touch();
    expect(svc.current()?.lastSyncAt).toBeTruthy();
    db.close();
  });

  it('프로필 저장 시 revision이 증가하고 계정이 격리된다', async () => {
    const db = await setup();
    const a = createDeviceService({ db, getAccountId: () => A, getDeviceId: () => 'device-a' });
    const b = createDeviceService({ db, getAccountId: () => B, getDeviceId: () => 'device-b' });
    const first = a.saveProfile({ displayName: '학생', theme: 'dark', reducedMotion: true });
    expect(first.revision).toBe(1);
    const second = a.saveProfile({ displayName: '학생2', theme: 'light', reducedMotion: false });
    expect(second.revision).toBe(2);
    expect(b.getProfile()).toBeNull();
    db.close();
  });
});

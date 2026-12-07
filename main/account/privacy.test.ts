import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type Database from 'better-sqlite3';
import { openDatabase } from '../db/database';
import { createPrivacyService } from './privacy';
import { createDeviceService } from './devices';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
let dirs: string[] = [];
beforeEach(() => { dirs = []; });
afterEach(() => { for (const d of dirs) { try { rmSync(d, { recursive: true, force: true }); } catch { /* noop */ } } });

async function setup() {
  const d = mkdtempSync(join(tmpdir(), 'acct-privacy-'));
  dirs.push(d);
  const db: Database.Database = await openDatabase({ path: join(d, 'db.sqlite'), backupDir: join(d, 'backups') });
  for (const id of [A, B]) {
    db.prepare(`INSERT INTO cloud_accounts (id,provider,provider_subject,email,display_name,linked_at) VALUES (?, 'google', ?, ?, ?, ?)`)
      .run(id, id, `${id}@example.com`, '학생', new Date().toISOString());
  }
  db.prepare(`INSERT INTO cloud_devices (id,account_id,name,platform,arch,app_version,registered_at) VALUES (?, ?, '내 기기', 'win32', 'arm64', '0', ?)`)
    .run('device-a', A, new Date().toISOString());
  db.prepare("INSERT INTO tasks (id, title, created_at, updated_at) VALUES ('local-task', '로컬 과제', 't', 't')").run();
  const secrets = new Map<string, string>([['account.session', '{"accessToken":"SECRET"}']]);
  let backups = 0;
  const svc = createPrivacyService({
    db,
    credentials: {
      isAvailable: () => true, set: (id, v) => { secrets.set(id, v); }, replace: (id, v) => { secrets.set(id, v); },
      get: (id) => secrets.get(id) ?? '', remove: (id) => secrets.delete(id),
      listIds: () => [...secrets.keys()], filePath: 'memory://',
    },
    getAccountId: () => A,
    createBackup: async () => { backups += 1; return { fileName: 'backup.db' }; },
  });
  return { db, svc, secrets, backups: () => backups };
}

describe('ACCOUNT-06 privacy', () => {
  it('내보내기에 토큰을 포함하지 않고 다른 계정 데이터를 제외한다', async () => {
    const { db, svc } = await setup();
    const data = svc.exportData();
    expect(data.includesTokens).toBe(false);
    expect(JSON.stringify(data)).not.toContain('SECRET');
    expect(data.devices).toHaveLength(1);
    expect(data.accountId).toBe(A);
    db.close();
  });

  it('잘못된 확인 문구로는 삭제되지 않는다', async () => {
    const { db, svc } = await setup();
    await expect(svc.deleteAccount('삭제')).rejects.toThrow();
    const devices = createDeviceService({ db, getAccountId: () => A, getDeviceId: () => 'device-a' });
    expect(devices.list()).toHaveLength(1);
    db.close();
  });

  it('명시 확인 후 계정 데이터만 삭제하고 로컬 학습 데이터는 보존한다', async () => {
    const { db, svc, secrets, backups } = await setup();
    const result = await svc.deleteAccount(svc.confirmationPhrase());
    expect(result).toEqual({ deleted: true, localDataPreserved: true });
    expect(backups()).toBe(1);
    expect(secrets.has('account.session')).toBe(false);
    expect(db.prepare('SELECT COUNT(*) AS n FROM cloud_devices WHERE account_id=?').get(A)).toMatchObject({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM cloud_accounts WHERE id=?').get(B)).toMatchObject({ n: 1 });
    expect(db.prepare("SELECT title FROM tasks WHERE id='local-task'").get()).toMatchObject({ title: '로컬 과제' });
    db.close();
  });
});

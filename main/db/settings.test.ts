import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from './database';
import {
  readAllSettings,
  setSetting,
  hasSetting,
  migrateLegacySettings,
} from './settings';
import { SETTINGS_DEFAULTS } from '../../shared/settings';
import { DbError } from './errors';

describe('settings (main/db)', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'studyhub-settingstest-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  const open = () =>
    openDatabase({ path: join(dir, 'test.db'), backupDir: join(dir, 'backups') });

  it('빈 DB는 기본값을 반환한다', async () => {
    const db = await open();
    expect(readAllSettings(db)).toEqual(SETTINGS_DEFAULTS);
    db.close();
  });

  it('설정 저장/재조회 왕복 + 재오픈 후에도 유지', async () => {
    let db = await open();
    setSetting(db, 'theme', 'dark');
    setSetting(db, 'onboardingDone', true);
    setSetting(db, 'ocrAutoEnabled', true);
    db.close();

    db = await open();
    const all = readAllSettings(db);
    expect(all.theme).toBe('dark');
    expect(all.onboardingDone).toBe(true);
    expect(all.ocrAutoEnabled).toBe(true);
    db.close();
  });

  it('무효값은 SETTINGS_INVALID로 거부된다', async () => {
    const db = await open();
    expect(() => setSetting(db, 'theme', 'blue' as never)).toThrow(DbError);
    expect(() => setSetting(db, 'ocrAutoEnabled', 'yes' as never)).toThrow(DbError);
    expect(() =>
      setSetting(db, 'workspace', { sidebarCollapsed: true } as never),
    ).toThrow(DbError);
    db.close();
  });

  it('손상된 JSON 행은 기본값으로 대체된다', async () => {
    const db = await open();
    db.prepare("INSERT INTO settings (key, value) VALUES ('theme', 'not-json{{{')").run();
    expect(readAllSettings(db).theme).toBe(SETTINGS_DEFAULTS.theme);
    db.close();
  });

  it('workspace에 잘못된 라우트가 있으면 null로 대체된다', async () => {
    const db = await open();
    const bogus = {
      sidebarCollapsed: false,
      split: false,
      activePane: 0,
      divider: 0.5,
      recentClosed: [],
      paneOne: { tabs: [{ id: 'x', route: 'hacking' }], activeTabId: 'x' },
      paneTwo: { tabs: [], activeTabId: null },
    };
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(
      'workspace',
      JSON.stringify(bogus),
    );
    expect(readAllSettings(db).workspace).toBeNull();
    db.close();
  });

  it('레거시 이관은 멱등이고 DB 기존 값을 우선한다', async () => {
    const db = await open();
    expect(migrateLegacySettings(db, { theme: 'light', onboardingDone: true })).toEqual([
      'theme',
      'onboardingDone',
    ]);
    expect(hasSetting(db, 'theme')).toBe(true);
    // 두 번째 호출: 이미 값 있음 → 덮어쓰지 않음
    expect(migrateLegacySettings(db, { theme: 'dark', onboardingDone: true })).toEqual([]);
    expect(readAllSettings(db).theme).toBe('light');
    db.close();
  });

  it('workspace 왕복: 저장 후 재조회하면 동일한 값이 나온다', async () => {
    const db = await open();
    const workspace = {
      sidebarCollapsed: true,
      split: true,
      activePane: 1 as const,
      divider: 0.4,
      recentClosed: ['notes' as const],
      paneOne: { tabs: [{ id: 'a', route: 'dashboard' as const }], activeTabId: 'a' },
      paneTwo: {
        tabs: [
          { id: 'b', route: 'notes' as const, title: '스모크 탭' },
          { id: 'c', route: 'tasks' as const },
        ],
        activeTabId: 'b',
      },
    };
    setSetting(db, 'workspace', workspace);
    expect(readAllSettings(db).workspace).toEqual(workspace);
    db.close();
  });
});

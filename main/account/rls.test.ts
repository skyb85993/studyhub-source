import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const root = join(process.cwd(), 'supabase', 'migrations');
const foundation = readFileSync(join(root, '0001_account_foundation.sql'), 'utf8');
const entities = readFileSync(join(root, '0002_sync_entities_rls.sql'), 'utf8');

const ENTITIES = [
  'terms', 'courses', 'lectures', 'tasks', 'exams', 'calendar_events',
  'notes', 'mistakes', 'tags', 'bookmarks', 'links', 'portable_settings',
];
const FOUNDATION_TABLES = [
  'studyhub_accounts', 'studyhub_devices', 'studyhub_profiles',
  'studyhub_sync_state', 'studyhub_outbox', 'studyhub_tombstones',
];

describe('Supabase RLS coverage (static)', () => {
  it('모든 사용자 소유 기반 테이블에 RLS와 정책이 있다', () => {
    for (const table of FOUNDATION_TABLES) {
      expect(foundation).toContain(`alter table public.${table} enable row level security`);
      expect(foundation).toMatch(new RegExp(`create policy "[^"]+" on public\\.${table}`));
    }
  });

  it('동기화 대상 12개 엔티티 테이블이 존재하고 RLS가 활성화된다', () => {
    for (const entity of ENTITIES) {
      const table = `studyhub_${entity}`;
      expect(entities).toContain(`create table if not exists public.${table}`);
      expect(entities).toContain(`alter table public.${table} enable row level security`);
      expect(entities).toContain(`'${table}'`);
    }
  });

  it('공유 스키마 정책이 auth.uid() 소유자만 허용한다', () => {
    expect(entities).toContain('auth_user_id = auth.uid()');
    expect(entities).toContain('own_sync_entity');
    expect(foundation).toContain('auth_user_id = auth.uid()');
  });

  it('Storage는 비공개 버킷이며 사용자 폴더로 격리된다', () => {
    expect(entities).toMatch(/studyhub-files', 'studyhub-files', false/);
    expect(entities).toContain('create policy "studyhub own storage folder" on storage.objects');
    expect(entities).toContain("(storage.foldername(name))[1] = auth.uid()::text");
  });
});

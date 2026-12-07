-- ACCOUNT-01: StudyHub 계정 기반 (Google만). Supabase/PostgreSQL.
-- 실제 적용은 사용자 승인 후 스테이징에서 수행한다. 이 파일만으로는 배포되지 않는다.

create extension if not exists "pgcrypto";

create table if not exists public.studyhub_accounts (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  provider text not null check (provider = 'google'),
  provider_subject text not null,
  email text not null,
  display_name text not null,
  avatar_url text,
  email_verified boolean not null default false,
  linked_at timestamptz not null default now(),
  unique (provider, provider_subject)
);

create table if not exists public.studyhub_devices (
  id uuid primary key,
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  name text not null,
  platform text not null default 'win32',
  arch text not null check (arch in ('arm64', 'x64')),
  app_version text not null,
  registered_at timestamptz not null default now(),
  last_sync_at timestamptz,
  revoked_at timestamptz
);
create index if not exists studyhub_devices_account_idx on public.studyhub_devices(account_id, last_sync_at);

create table if not exists public.studyhub_profiles (
  account_id uuid primary key references public.studyhub_accounts(id) on delete cascade,
  display_name text not null,
  theme text not null default 'system',
  locale text not null default 'ko-KR',
  reduced_motion boolean not null default false,
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.studyhub_sync_state (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  device_id uuid not null references public.studyhub_devices(id) on delete cascade,
  cursor text,
  last_sync_at timestamptz,
  status text not null default 'offline',
  message text not null default '',
  primary key (account_id, device_id)
);

create table if not exists public.studyhub_outbox (
  id uuid primary key,
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  device_id uuid not null references public.studyhub_devices(id) on delete cascade,
  kind text not null,
  entity_id uuid not null,
  op text not null check (op in ('upsert', 'delete')),
  payload jsonb not null,
  revision bigint not null default 0,
  created_at timestamptz not null default now(),
  attempts integer not null default 0,
  last_error text
);
create index if not exists studyhub_outbox_account_idx on public.studyhub_outbox(account_id, created_at);
create index if not exists studyhub_outbox_entity_idx on public.studyhub_outbox(account_id, kind, entity_id);

create table if not exists public.studyhub_tombstones (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  kind text not null,
  entity_id uuid not null,
  deleted_at timestamptz not null default now(),
  revision bigint not null default 0,
  primary key (account_id, kind, entity_id)
);

-- 모든 사용자 소유 테이블에 RLS. auth.uid()와 account 소유자만 접근한다.
alter table public.studyhub_accounts enable row level security;
alter table public.studyhub_devices enable row level security;
alter table public.studyhub_profiles enable row level security;
alter table public.studyhub_sync_state enable row level security;
alter table public.studyhub_outbox enable row level security;
alter table public.studyhub_tombstones enable row level security;

create policy "own account" on public.studyhub_accounts
  for all using (auth_user_id = auth.uid()) with check (auth_user_id = auth.uid());

create policy "own devices" on public.studyhub_devices
  for all using (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()))
  with check (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()));

create policy "own profile" on public.studyhub_profiles
  for all using (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()))
  with check (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()));

create policy "own sync state" on public.studyhub_sync_state
  for all using (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()))
  with check (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()));

create policy "own outbox" on public.studyhub_outbox
  for all using (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()))
  with check (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()));

create policy "own tombstones" on public.studyhub_tombstones
  for all using (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()))
  with check (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()));

-- Storage 버킷은 선택 사항이며 공개 버킷으로 만들지 않는다.
-- insert into storage.buckets (id, name, public) values ('studyhub-files','studyhub-files',false)
--   on conflict (id) do nothing;

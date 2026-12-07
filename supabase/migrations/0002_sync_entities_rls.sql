-- ACCOUNT-03/06: 동기화 대상 엔티티 전반 + Storage RLS.
-- 실제 적용은 사용자 승인 후 스테이징에서만 수행한다.

create table if not exists public.studyhub_terms (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_courses (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_lectures (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_tasks (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_exams (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_calendar_events (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_notes (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_mistakes (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_tags (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_bookmarks (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_links (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);
create table if not exists public.studyhub_portable_settings (
  account_id uuid not null references public.studyhub_accounts(id) on delete cascade,
  entity_id uuid not null, payload jsonb not null, revision bigint not null default 0,
  updated_at timestamptz not null default now(), deleted_at timestamptz,
  primary key (account_id, entity_id)
);

-- 모든 동기화 테이블에 RLS. 소유자만 읽기/쓰기 가능.
alter table public.studyhub_terms enable row level security;
alter table public.studyhub_courses enable row level security;
alter table public.studyhub_lectures enable row level security;
alter table public.studyhub_tasks enable row level security;
alter table public.studyhub_exams enable row level security;
alter table public.studyhub_calendar_events enable row level security;
alter table public.studyhub_notes enable row level security;
alter table public.studyhub_mistakes enable row level security;
alter table public.studyhub_tags enable row level security;
alter table public.studyhub_bookmarks enable row level security;
alter table public.studyhub_links enable row level security;
alter table public.studyhub_portable_settings enable row level security;

do $$
declare t text;
begin
  for t in select unnest(array[
    'studyhub_terms','studyhub_courses','studyhub_lectures','studyhub_tasks','studyhub_exams',
    'studyhub_calendar_events','studyhub_notes','studyhub_mistakes','studyhub_tags',
    'studyhub_bookmarks','studyhub_links','studyhub_portable_settings'
  ]) loop
    execute format('drop policy if exists "own_sync_entity" on public.%I', t);
    execute format($p$
      create policy "own_sync_entity" on public.%I for all
      using (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()))
      with check (account_id in (select id from public.studyhub_accounts where auth_user_id = auth.uid()))
    $p$, t);
  end loop;
end $$;

-- 비공개 Storage 버킷 + 사용자 폴더 격리.
insert into storage.buckets (id, name, public) values ('studyhub-files', 'studyhub-files', false)
  on conflict (id) do nothing;

drop policy if exists "studyhub own storage folder" on storage.objects;
create policy "studyhub own storage folder" on storage.objects for all
  using (
    bucket_id = 'studyhub-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'studyhub-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

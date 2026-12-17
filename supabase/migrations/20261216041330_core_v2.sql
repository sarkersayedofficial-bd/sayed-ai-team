-- Core v2 schema (applied to the live project as migration 20261216041330/041353).
-- Requires 20261216000000_base_schema.sql.
-- =====================================================================
-- v2.0.0 — Control Room, AI Store, Library, push approvals, roles
-- Additive + idempotent. Existing users, workspaces and messages are kept.
-- Security model: every table has Row Level Security. Data belongs to ONE owner id (user_id).
--   owner      -> full access to own data
--   moderator  -> may converse / run tasks / request pushes in the owner's workspace (never keys, never approve)
--   separate   -> an independent private workspace (same powers, own data only)
--   pending    -> signed in but not approved: no access at all
-- =====================================================================

-- ---------- 1) roles ----------
create table if not exists public.app_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null references auth.users(id) on delete cascade
);
alter table public.app_owner enable row level security;   -- no policies: only security-definer functions can touch it

create table if not exists public.app_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
alter table public.app_users enable row level security;

create table if not exists public.workspace_members (
  member_id uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('moderator','separate')),
  email text,
  created_at timestamptz not null default now()
);
alter table public.workspace_members enable row level security;

-- Seed the existing account as the owner (the one that already has a workspace; else the only user).
insert into public.app_owner (singleton, user_id)
select true, x.user_id from (
  select user_id from public.workspaces order by updated_at desc limit 1
) x
on conflict do nothing;
insert into public.app_owner (singleton, user_id)
select true, u.id from auth.users u
where (select count(*) from auth.users) = 1
on conflict do nothing;
insert into public.app_users (user_id, email)
select id, email from auth.users on conflict (user_id) do nothing;

create or replace function public.safe_uuid(t text) returns uuid language plpgsql immutable as $$
begin return t::uuid; exception when others then return null; end $$;

create or replace function public.is_app_owner() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_owner where user_id = auth.uid())
$$;

create or replace function public.is_approved() returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    exists (select 1 from public.app_owner where user_id = auth.uid())
    or exists (select 1 from public.workspace_members where member_id = auth.uid())
  )
$$;

-- own data (owner / separate user)
create or replace function public.can_own(owner uuid) returns boolean language sql stable security definer set search_path = public as $$
  select owner is not null and auth.uid() = owner and public.is_approved()
$$;

-- own data OR a moderator of that owner
create or replace function public.can_act_for(owner uuid) returns boolean language sql stable security definer set search_path = public as $$
  select owner is not null and auth.uid() is not null and (
    (auth.uid() = owner and public.is_approved())
    or exists (select 1 from public.workspace_members m where m.member_id = auth.uid() and m.owner_id = owner and m.role = 'moderator')
  )
$$;

create or replace function public.my_access() returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); em text := coalesce(auth.jwt() ->> 'email', ''); m record;
begin
  if uid is null then return jsonb_build_object('role', 'none'); end if;
  insert into public.app_users (user_id, email, last_seen) values (uid, em, now())
    on conflict (user_id) do update set last_seen = now(), email = excluded.email;
  if not exists (select 1 from public.app_owner) then   -- fresh install only: first sign-in becomes the owner
    insert into public.app_owner (singleton, user_id) values (true, uid) on conflict do nothing;
  end if;
  if exists (select 1 from public.app_owner where user_id = uid) then
    return jsonb_build_object('role', 'owner', 'owner_id', uid, 'email', em);
  end if;
  select * into m from public.workspace_members where member_id = uid;
  if found then
    return jsonb_build_object('role', m.role, 'owner_id', case when m.role = 'moderator' then m.owner_id else uid end, 'email', em);
  end if;
  return jsonb_build_object('role', 'pending', 'email', em);
end $$;

create or replace function public.list_access() returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_app_owner() then raise exception 'owner only'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(jsonb_build_object('user_id', u.user_id, 'email', u.email, 'created_at', u.created_at, 'last_seen', u.last_seen) order by u.created_at)
       from public.app_users u where u.user_id <> auth.uid() and not exists (select 1 from public.workspace_members m where m.member_id = u.user_id)), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object('member_id', m.member_id, 'email', m.email, 'role', m.role, 'created_at', m.created_at) order by m.created_at)
       from public.workspace_members m), '[]'::jsonb));
end $$;

create or replace function public.grant_access(p_member uuid, p_role text) returns void language plpgsql security definer set search_path = public as $$
declare em text;
begin
  if not public.is_app_owner() then raise exception 'owner only'; end if;
  if p_role not in ('moderator', 'separate') then raise exception 'invalid role'; end if;
  if p_member = auth.uid() then raise exception 'cannot change the owner'; end if;
  select email into em from public.app_users where user_id = p_member;
  if not found then raise exception 'unknown user (they must sign in once first)'; end if;
  insert into public.workspace_members (member_id, owner_id, role, email)
    values (p_member, case when p_role = 'moderator' then auth.uid() else p_member end, p_role, em)
    on conflict (member_id) do update set role = excluded.role, owner_id = excluded.owner_id, email = excluded.email;
end $$;

create or replace function public.revoke_access(p_member uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_app_owner() then raise exception 'owner only'; end if;
  delete from public.workspace_members where member_id = p_member;
end $$;

drop policy if exists "own row or owner" on public.app_users;
create policy "own row or owner" on public.app_users for select to authenticated using (user_id = auth.uid() or public.is_app_owner());
drop policy if exists "own membership or owner" on public.workspace_members;
create policy "own membership or owner" on public.workspace_members for select to authenticated using (member_id = auth.uid() or public.is_app_owner());
grant select on public.app_users, public.workspace_members to authenticated;

revoke all on function public.my_access(), public.list_access(), public.grant_access(uuid, text), public.revoke_access(uuid) from public, anon;
grant execute on function public.my_access(), public.list_access(), public.grant_access(uuid, text), public.revoke_access(uuid) to authenticated;
grant execute on function public.safe_uuid(text), public.is_app_owner(), public.is_approved(), public.can_own(uuid), public.can_act_for(uuid) to authenticated;

-- ---------- 2) conversations (Codespace chats + Team Room chats) ----------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('codespace', 'team')),
  title text not null default 'New conversation' check (char_length(title) <= 200),
  project_id text,
  agent_id text,
  status text not null default 'active' check (status in ('active', 'paused', 'completed')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists conversations_user_kind_updated_idx on public.conversations (user_id, kind, updated_at desc);

-- Team Room: allow every agent id; add conversation link + attachments.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
    where conrelid = 'public.ai_chat_messages'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%agent_id%'
  loop execute format('alter table public.ai_chat_messages drop constraint %I', c.conname); end loop;
  if not exists (select 1 from pg_constraint where conname = 'ai_chat_messages_agent_id_len') then
    alter table public.ai_chat_messages add constraint ai_chat_messages_agent_id_len check (agent_id is null or char_length(agent_id) <= 40);
  end if;
end $$;
alter table public.ai_chat_messages add column if not exists conversation_id uuid references public.conversations(id) on delete cascade;
alter table public.ai_chat_messages add column if not exists attachments jsonb;
create index if not exists ai_chat_messages_conversation_idx on public.ai_chat_messages (conversation_id, created_at);

-- Old per-project rooms become one "Earlier team room" conversation each (only rows not yet linked).
with groups as (select distinct user_id, project_id from public.ai_chat_messages where conversation_id is null),
ins as (
  insert into public.conversations (user_id, kind, title, project_id)
  select user_id, 'team', 'Earlier team room', project_id from groups returning id, user_id, project_id
)
update public.ai_chat_messages m set conversation_id = ins.id
from ins where m.conversation_id is null and m.user_id = ins.user_id and m.project_id = ins.project_id;

-- ---------- 3) AI connections (keys are AES-GCM encrypted by the Cloudflare function) ----------
create table if not exists public.ai_connections (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id text not null check (char_length(provider_id) <= 40),
  enc_key text not null,
  key_hint text,
  extra jsonb not null default '{}'::jsonb,
  model text,
  models jsonb not null default '[]'::jsonb,
  models_at timestamptz,
  status text not null default 'connected',
  last_tested_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, provider_id)
);
alter table public.ai_connections add column if not exists models jsonb not null default '[]'::jsonb;
alter table public.ai_connections add column if not exists models_at timestamptz;

create or replace function public.list_connections(p_owner uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_act_for(p_owner) then raise exception 'not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('provider_id', provider_id, 'status', status, 'key_hint', key_hint, 'model', model,
    'extra', extra, 'models', models, 'models_at', models_at, 'last_tested_at', last_tested_at, 'last_error', last_error))
    from public.ai_connections where user_id = p_owner), '[]'::jsonb);
end $$;

create or replace function public.get_connection(p_owner uuid, p_provider text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r record;
begin
  if not public.can_act_for(p_owner) then raise exception 'not allowed'; end if;
  select * into r from public.ai_connections where user_id = p_owner and provider_id = p_provider;
  if not found then return null; end if;
  return to_jsonb(r);
end $$;
revoke all on function public.list_connections(uuid), public.get_connection(uuid, text) from public, anon;
grant execute on function public.list_connections(uuid), public.get_connection(uuid, text) to authenticated;

-- ---------- 4) runs, steps, usage, memories ----------
create table if not exists public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id text not null,
  task text not null check (char_length(task) <= 20000),
  status text not null default 'running' check (status in ('running','completed','failed','cancelled')),
  leader text,
  participants text[] not null default '{}',
  options jsonb not null default '{}'::jsonb,
  plan jsonb,
  final_answer text,
  error text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.ai_runs add column if not exists conversation_id uuid references public.conversations(id) on delete set null;
create index if not exists ai_runs_user_project_created_idx on public.ai_runs (user_id, project_id, created_at desc);

create table if not exists public.ai_run_steps (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.ai_runs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id text not null,
  seq int not null default 0,
  agent_id text not null,
  kind text not null check (kind in ('plan','work','review','final','code','publish')),
  title text not null default '',
  status text not null default 'queued' check (status in ('queued','working','completed','failed','skipped')),
  input_preview text,
  output text,
  error text,
  data jsonb,
  model text,
  tokens_in int,
  tokens_out int,
  latency_ms int,
  attempts int not null default 0,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.ai_run_steps add column if not exists data jsonb;
create index if not exists ai_run_steps_run_idx on public.ai_run_steps (run_id, seq);
create index if not exists ai_run_steps_user_created_idx on public.ai_run_steps (user_id, created_at desc);

create table if not exists public.ai_usage_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id text not null,
  agent_id text,
  model text,
  status text not null default 'ok' check (status in ('ok','error','rate_limited')),
  tokens_in int not null default 0,
  tokens_out int not null default 0,
  latency_ms int,
  rate jsonb,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_log_user_created_idx on public.ai_usage_log (user_id, created_at desc);

create table if not exists public.agent_memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  agent_id text check (agent_id is null or char_length(agent_id) <= 40),
  project_id text,
  kind text not null default 'Fact' check (kind in ('Fact','Decision','Preference','Lesson')),
  title text not null check (char_length(title) <= 200),
  content text not null check (char_length(content) <= 8000),
  source text not null default 'manual' check (source in ('manual','auto')),
  created_at timestamptz not null default now()
);
create index if not exists agent_memories_user_agent_idx on public.agent_memories (user_id, agent_id, project_id, created_at desc);

-- ---------- 5) push approvals (AI proposes, the OWNER approves every push) ----------
create table if not exists public.push_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id text not null,
  conversation_id uuid references public.conversations(id) on delete set null,
  run_id uuid references public.ai_runs(id) on delete set null,
  step_id uuid,
  requested_by text not null,
  requested_by_user uuid default auth.uid(),
  repo text not null,
  title text not null default '',
  message text not null check (char_length(message) <= 300),
  notes text,
  files jsonb not null default '[]'::jsonb,
  mode text not null default 'branch' check (mode in ('branch','main')),
  status text not null default 'pending' check (status in ('pending','approved','rejected','published','failed')),
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists push_requests_user_status_idx on public.push_requests (user_id, status, created_at desc);

-- ---------- 6) library (files & pictures in Supabase Storage) ----------
create table if not exists public.library_files (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id text,
  conversation_id uuid references public.conversations(id) on delete set null,
  name text not null check (char_length(name) <= 255),
  mime text,
  size_bytes bigint not null default 0,
  storage_path text not null unique,
  source text not null default 'upload' check (source in ('upload','ai')),
  agent_id text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists library_files_user_created_idx on public.library_files (user_id, created_at desc);

insert into storage.buckets (id, name, public, file_size_limit)
values ('library', 'library', false, 10485760)
on conflict (id) do update set public = false, file_size_limit = 10485760;

drop policy if exists "library read" on storage.objects;
drop policy if exists "library upload" on storage.objects;
drop policy if exists "library delete" on storage.objects;
create policy "library read" on storage.objects for select to authenticated
  using (bucket_id = 'library' and public.can_act_for(public.safe_uuid((storage.foldername(name))[1])));
create policy "library upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'library' and public.can_act_for(public.safe_uuid((storage.foldername(name))[1])));
create policy "library delete" on storage.objects for delete to authenticated
  using (bucket_id = 'library' and public.can_own(public.safe_uuid((storage.foldername(name))[1])));

-- ---------- 7) policies for every data table (replaces any older policies) ----------
-- columns: table, select, insert, update, delete   (act = owner or moderator, own = owner only, none = not allowed)
do $$
declare
  spec text[][] := array[
    ['workspaces',        'act', 'own', 'own', 'none'],
    ['ai_chat_messages',  'act', 'act', 'none','own'],
    ['conversations',     'act', 'act', 'act', 'own'],
    ['ai_connections',    'own', 'own', 'own', 'own'],
    ['ai_runs',           'act', 'act', 'act', 'own'],
    ['ai_run_steps',      'act', 'act', 'act', 'own'],
    ['ai_usage_log',      'act', 'act', 'none','own'],
    ['agent_memories',    'act', 'act', 'own', 'own'],
    ['push_requests',     'act', 'act', 'own', 'own'],
    ['library_files',     'act', 'act', 'own', 'own']
  ];
  r text[]; t text; p record; fn text; cmds text[];
begin
  foreach r slice 1 in array spec loop
    t := r[1];
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    cmds := array[]::text[];
    if r[2] <> 'none' then
      fn := case r[2] when 'act' then 'can_act_for' else 'can_own' end;
      execute format('create policy "sel" on public.%I for select to authenticated using (public.%s(user_id))', t, fn);
      cmds := cmds || 'select'::text;
    end if;
    if r[3] <> 'none' then
      fn := case r[3] when 'act' then 'can_act_for' else 'can_own' end;
      execute format('create policy "ins" on public.%I for insert to authenticated with check (public.%s(user_id))', t, fn);
      cmds := cmds || 'insert'::text;
    end if;
    if r[4] <> 'none' then
      fn := case r[4] when 'act' then 'can_act_for' else 'can_own' end;
      execute format('create policy "upd" on public.%I for update to authenticated using (public.%s(user_id)) with check (public.%s(user_id))', t, fn, fn);
      cmds := cmds || 'update'::text;
    end if;
    if r[5] <> 'none' then
      fn := case r[5] when 'act' then 'can_act_for' else 'can_own' end;
      execute format('create policy "del" on public.%I for delete to authenticated using (public.%s(user_id))', t, fn);
      cmds := cmds || 'delete'::text;
    end if;
    execute format('revoke all on public.%I from anon', t);
    execute format('grant %s on public.%I to authenticated', array_to_string(cmds, ', '), t);
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t)
       and t <> 'ai_connections' and t <> 'workspaces' then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------- 8) hardening: helper functions are not callable without signing in ----------
revoke all on function public.safe_uuid(text), public.is_app_owner(), public.is_approved(), public.can_own(uuid), public.can_act_for(uuid) from public, anon;
grant execute on function public.safe_uuid(text), public.is_app_owner(), public.is_approved(), public.can_own(uuid), public.can_act_for(uuid) to authenticated;
alter function public.safe_uuid(text) set search_path = public;

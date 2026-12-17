-- Backend completion: audit log, AI roles (no defaults), tasks, approvals, integrations + permissions,
-- conversation summaries, storage providers/quotas, profiles/photos, rate limits, job log, message metadata,
-- and tightened row-level security. Additive and idempotent; no data is dropped.
-- Rollback: see docs/ROLLBACK.md (supabase/rollback/20261217000000_backend_complete.down.sql).

-- ---------- 0) protect the Primary Super Admin row ----------
create or replace function public.protect_super_admin() returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), 'service_role') = 'service_role' and current_setting('app.allow_owner_change', true) = 'on' then
    return coalesce(new, old);
  end if;
  raise exception 'The primary super admin cannot be changed or removed through the application';
end $$;
drop trigger if exists protect_super_admin on public.app_owner;
create trigger protect_super_admin before update or delete on public.app_owner
  for each row execute function public.protect_super_admin();

-- ---------- 1) audit log ----------
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade,      -- workspace owner (null = platform level)
  actor_id uuid,                                                   -- who did it (user), null for system/agents
  actor_label text not null default 'system',
  category text not null default 'activity' check (category in ('activity','security','permission','tool','job')),
  action text not null check (char_length(action) <= 80),
  target_type text,
  target_id text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_user_created_idx on public.audit_logs (user_id, created_at desc);
create index if not exists audit_logs_category_idx on public.audit_logs (category, created_at desc);
alter table public.audit_logs enable row level security;
revoke all on public.audit_logs from anon, authenticated;
grant select on public.audit_logs to authenticated;
drop policy if exists "owner reads audit" on public.audit_logs;
create policy "owner reads audit" on public.audit_logs for select to authenticated
  using ((user_id is not null and public.can_own(user_id)) or (user_id is null and public.is_app_owner()));
-- No insert/update/delete policy: rows are written by the server with the service role only (append-only).

-- ---------- 2) AI roles: optional, user-defined, never defaulted ----------
create table if not exists public.ai_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  instructions text not null default '' check (char_length(instructions) <= 4000),
  created_by uuid default auth.uid(),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ai_roles_name_idx on public.ai_roles (user_id, lower(name)) where archived_at is null;

create table if not exists public.ai_role_assignments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  agent_id text not null check (char_length(agent_id) <= 40),
  role_id uuid references public.ai_roles(id) on delete set null,
  role_name text,                                  -- snapshot, so history survives role edits/removal
  role_instructions text,
  project_id text,
  assigned_by uuid default auth.uid(),
  assigned_at timestamptz not null default now(),
  ended_at timestamptz
);
-- At most one CURRENT assignment per agent and project scope. No row = no role.
create unique index if not exists ai_role_current_idx on public.ai_role_assignments (user_id, agent_id, coalesce(project_id, ''))
  where ended_at is null;
create index if not exists ai_role_assignments_history_idx on public.ai_role_assignments (user_id, agent_id, assigned_at desc);

-- ---------- 3) AI tasks with explicit states ----------
create table if not exists public.ai_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  agent_id text not null,
  requested_by uuid,
  requested_label text,
  source text not null default 'web' check (source in ('web','telegram','scheduler','api')),
  instruction text not null check (char_length(instruction) <= 20000),
  role_snapshot text,
  status text not null default 'pending' check (status in ('pending','running','waiting_for_approval','completed','failed','cancelled')),
  idempotency_key text,
  attempts int not null default 0,
  provider_id text,
  model text,
  error text,
  cancel_requested boolean not null default false,
  timeout_at timestamptz,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create unique index if not exists ai_tasks_idem_idx on public.ai_tasks (user_id, idempotency_key) where idempotency_key is not null;
create index if not exists ai_tasks_user_status_idx on public.ai_tasks (user_id, status, created_at desc);

-- ---------- 4) one approval workflow for every sensitive action ----------
create table if not exists public.approvals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,     -- workspace
  kind text not null check (char_length(kind) <= 40),                     -- github_push, tool_action, permission_change, ...
  requested_by_kind text not null default 'agent' check (requested_by_kind in ('agent','user','system')),
  requested_by text not null,
  provider text not null,
  tool text,
  action text not null check (action in ('read','write','execute','delete','approve','deploy','manage_credentials')),
  resource text,
  reason text,
  risk text not null default 'medium' check (risk in ('low','medium','high')),
  ref_table text,
  ref_id uuid,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','approved','rejected','expired','executed','failed')),
  decided_by uuid,
  decided_at timestamptz,
  executed_at timestamptz,
  result jsonb,
  conversation_id uuid references public.conversations(id) on delete set null,
  expires_at timestamptz not null default (now() + interval '7 days'),
  created_at timestamptz not null default now()
);
create unique index if not exists approvals_ref_idx on public.approvals (ref_table, ref_id) where ref_id is not null;
create index if not exists approvals_user_status_idx on public.approvals (user_id, status, created_at desc);

-- ---------- 5) integration permission engine (real records only) ----------
create table if not exists public.integration_permissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subject_kind text not null check (subject_kind in ('workspace','user','agent')),
  subject_id text not null default '*',
  provider text not null,
  tool text not null default '*',
  resource text not null default '*',
  action text not null check (action in ('read','write','execute','delete','approve','deploy','manage_credentials')),
  allowed boolean not null default true,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (user_id, subject_kind, subject_id, provider, tool, resource, action)
);
create table if not exists public.integration_status (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  connected boolean not null default false,
  auth_type text,
  scopes text[] not null default '{}',
  health text not null default 'unknown' check (health in ('unknown','ok','degraded','error')),
  last_checked_at timestamptz,
  last_ok_at timestamptz,
  last_error_at timestamptz,
  last_error text,
  last_sync_at timestamptz,
  detail jsonb not null default '{}'::jsonb,
  primary key (user_id, provider)
);

-- ---------- 6) versioned conversation summaries ----------
create table if not exists public.conversation_summaries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  version int not null,
  content text not null check (char_length(content) <= 12000),
  from_at timestamptz,
  until_at timestamptz,
  message_count int not null default 0,
  provider_id text,
  model text,
  created_at timestamptz not null default now(),
  unique (conversation_id, version)
);
create index if not exists conversation_summaries_idx on public.conversation_summaries (conversation_id, version desc);

-- ---------- 7) storage providers, quotas, richer file metadata ----------
create table if not exists public.storage_providers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('supabase','server','gdrive')),
  label text not null default '',
  account_ref text,                         -- e.g. Google account email (not a secret)
  is_default boolean not null default false,
  status text not null default 'disconnected' check (status in ('connected','disconnected','error','awaiting_credentials')),
  scopes text[] not null default '{}',
  last_checked_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  last_usage_sync_at timestamptz,
  provider_used_bytes bigint,
  provider_total_bytes bigint,
  created_at timestamptz not null default now(),
  unique (user_id, provider)
);
-- Credentials/refresh tokens live in a table the browser roles can never touch.
create table if not exists public.storage_credentials (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null,
  enc_credentials text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, provider)
);
alter table public.storage_credentials enable row level security;
revoke all on public.storage_credentials from anon, authenticated;

create table if not exists public.workspace_quotas (
  user_id uuid primary key references auth.users(id) on delete cascade,
  quota_bytes bigint check (quota_bytes is null or quota_bytes >= 0),   -- null = no quota configured (nothing is assumed)
  set_by uuid,
  updated_at timestamptz not null default now()
);

alter table public.library_files
  add column if not exists storage_provider text not null default 'supabase',
  add column if not exists provider_file_id text,
  add column if not exists provider_account text,
  add column if not exists folder text not null default '',
  add column if not exists status text not null default 'active' check (status in ('active','pending','deleted','error')),
  add column if not exists sha256 text,
  add column if not exists updated_at timestamptz not null default now();
create index if not exists library_files_name_idx on public.library_files (user_id, lower(name));

create table if not exists public.file_access_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_id uuid,
  file_name text,
  actor_id uuid,
  actor_label text,
  action text not null check (action in ('upload','download','delete','rename','read_by_agent','permission_change')),
  created_at timestamptz not null default now()
);
create index if not exists file_access_log_idx on public.file_access_log (user_id, created_at desc);

create table if not exists public.file_agent_permissions (
  user_id uuid not null references auth.users(id) on delete cascade,
  file_id uuid not null references public.library_files(id) on delete cascade,
  agent_id text not null,
  can_read boolean not null default true,
  primary key (file_id, agent_id)
);

-- ---------- 8) profiles + private avatar bucket ----------
create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) <= 80),
  photo_path text,
  photo_mime text,
  photo_updated_at timestamptz,
  updated_at timestamptz not null default now()
);
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/png','image/jpeg','image/webp'])
on conflict (id) do update set public = false, file_size_limit = 1048576, allowed_mime_types = array['image/png','image/jpeg','image/webp'];

-- ---------- 9) rate limits + job log + telegram replay protection ----------
create table if not exists public.rate_limits (
  key text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (key, window_start)
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;
create or replace function public.hit_rate_limit(p_key text, p_limit int, p_window_seconds int) returns boolean
language plpgsql security definer set search_path = public as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds); n int;
begin
  insert into public.rate_limits (key, window_start, hits) values (p_key, w, 1)
    on conflict (key, window_start) do update set hits = public.rate_limits.hits + 1
    returning hits into n;
  delete from public.rate_limits where window_start < now() - interval '2 days';
  return n <= p_limit;
end $$;
revoke all on function public.hit_rate_limit(text, int, int) from public, anon, authenticated;

create table if not exists public.job_runs (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  status text not null default 'running' check (status in ('running','ok','failed')),
  detail jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists job_runs_idx on public.job_runs (job, started_at desc);
alter table public.job_runs enable row level security;
revoke all on public.job_runs from anon, authenticated;

create table if not exists public.telegram_updates (
  user_id uuid not null references auth.users(id) on delete cascade,
  update_id bigint not null,
  received_at timestamptz not null default now(),
  primary key (user_id, update_id)
);
alter table public.telegram_updates enable row level security;
revoke all on public.telegram_updates from anon, authenticated;

create table if not exists public.invitations (
  id uuid primary key default gen_random_uuid(),
  invited_by uuid not null references auth.users(id) on delete cascade,
  email text not null,
  role text not null check (role in ('moderator','separate')),
  status text not null default 'pending' check (status in ('pending','accepted','revoked','expired')),
  delivery text not null default 'unknown' check (delivery in ('smtp','mail_api','manual_link','unknown','failed')),
  last_error text,
  last_sent_at timestamptz,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);
create index if not exists invitations_by_idx on public.invitations (invited_by, created_at desc);

create table if not exists public.workspace_budgets (
  user_id uuid not null references auth.users(id) on delete cascade,
  provider_id text not null,
  monthly_limit numeric check (monthly_limit is null or monthly_limit >= 0),
  currency text not null default 'USD',
  note text,
  updated_at timestamptz not null default now(),
  primary key (user_id, provider_id)
);

-- ---------- 10) message metadata (provider, model, task, type, source) ----------
alter table public.ai_chat_messages
  add column if not exists provider_id text,
  add column if not exists model text,
  add column if not exists task_id uuid references public.ai_tasks(id) on delete set null,
  add column if not exists message_type text not null default 'chat',
  add column if not exists source text not null default 'web',
  add column if not exists sender_user_id uuid,
  add column if not exists sender_role text;
create index if not exists ai_chat_messages_task_idx on public.ai_chat_messages (task_id);

-- ---------- 11) RLS for the new tables ----------
do $$
declare t text; p record;
begin
  foreach t in array array['ai_roles','ai_role_assignments','ai_tasks','approvals','integration_permissions','integration_status','conversation_summaries','storage_providers','workspace_quotas','file_access_log','file_agent_permissions','profiles','workspace_budgets','invitations'] loop
    execute format('alter table public.%I enable row level security', t);
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
-- Reads: the owner and (where it is workspace data) its moderators. Writes happen through the server API only.
create policy sel on public.ai_roles for select to authenticated using (public.can_act_for(user_id));
create policy sel on public.ai_role_assignments for select to authenticated using (public.can_act_for(user_id));
create policy sel on public.ai_tasks for select to authenticated using (public.can_act_for(user_id));
create policy sel on public.approvals for select to authenticated using (public.can_act_for(user_id));
create policy sel on public.integration_permissions for select to authenticated using (public.can_own(user_id));
create policy sel on public.integration_status for select to authenticated using (public.can_act_for(user_id));
create policy sel on public.conversation_summaries for select to authenticated using (public.can_act_for(user_id));
create policy sel on public.storage_providers for select to authenticated using (public.can_act_for(user_id));
create policy sel on public.workspace_quotas for select to authenticated using (public.can_act_for(user_id));
create policy sel on public.file_access_log for select to authenticated using (public.can_own(user_id));
create policy sel on public.file_agent_permissions for select to authenticated using (public.can_act_for(user_id));
create policy sel on public.profiles for select to authenticated using (user_id = auth.uid());
create policy sel on public.workspace_budgets for select to authenticated using (public.can_own(user_id));
create policy sel on public.invitations for select to authenticated using (invited_by = auth.uid());

-- Display name only is editable directly; the photo columns are managed by the server.
grant update (display_name) on public.profiles to authenticated;
grant insert (user_id, display_name) on public.profiles to authenticated;
create policy upd on public.profiles for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy ins on public.profiles for insert to authenticated with check (user_id = auth.uid());

-- Avatars: each person manages only their own folder.
drop policy if exists "avatar read own" on storage.objects;
drop policy if exists "avatar write own" on storage.objects;
drop policy if exists "avatar delete own" on storage.objects;
create policy "avatar read own" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatar write own" on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "avatar delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- 12) tighten existing policies ----------
-- Chat: a moderator may only write messages as a user. Agent and system messages come from the server.
drop policy if exists ins on public.ai_chat_messages;
create policy ins on public.ai_chat_messages for insert to authenticated
  with check (public.can_own(user_id) or (public.can_act_for(user_id) and sender_type = 'user' and agent_id is null and sender_user_id is not distinct from auth.uid()));
create or replace function public.stamp_chat_message() returns trigger language plpgsql as $$
begin
  if coalesce(auth.role(), 'service_role') <> 'service_role' then
    new.sender_user_id := auth.uid();
    new.source := 'web';
    new.sender_role := case when public.is_app_owner() then 'owner' when auth.uid() = new.user_id then 'admin' else 'moderator' end;
  end if;
  return new;
end $$;
drop trigger if exists stamp_chat_message on public.ai_chat_messages;
create trigger stamp_chat_message before insert on public.ai_chat_messages for each row execute function public.stamp_chat_message();

-- Library: uploads are measured from the stored object, quota-checked, and attributed to the real uploader.
create or replace function public.guard_library_file() returns trigger language plpgsql security definer set search_path = public, storage as $$
declare actual bigint; used bigint; q bigint; priv boolean := coalesce(auth.role(), 'service_role') = 'service_role';
begin
  if tg_op = 'INSERT' then
    if not priv then
      new.created_by := auth.uid();
      new.source := 'upload'; new.agent_id := null;
      new.storage_provider := 'supabase'; new.provider_file_id := null;
      if split_part(new.storage_path, '/', 1) <> new.user_id::text then raise exception 'Invalid storage path'; end if;
      select (metadata->>'size')::bigint into actual from storage.objects where bucket_id = 'library' and name = new.storage_path;
      if actual is null then raise exception 'The file has not been uploaded to storage'; end if;
      new.size_bytes := actual;
    end if;
    select quota_bytes into q from public.workspace_quotas where user_id = new.user_id;
    if q is not null then
      select coalesce(sum(size_bytes), 0) into used from public.library_files where user_id = new.user_id and status <> 'deleted';
      if used + new.size_bytes > q then raise exception 'Workspace storage quota exceeded' using errcode = '53100'; end if;
    end if;
  else
    if not priv and (new.user_id <> old.user_id or new.created_by is distinct from old.created_by or new.storage_path <> old.storage_path or new.size_bytes <> old.size_bytes) then
      raise exception 'These file fields cannot be changed';
    end if;
    new.updated_at := now();
  end if;
  return new;
end $$;
drop trigger if exists guard_library_file on public.library_files;
create trigger guard_library_file before insert or update on public.library_files for each row execute function public.guard_library_file();

-- Moderators may delete only the files they uploaded themselves.
drop policy if exists del on public.library_files;
create policy del on public.library_files for delete to authenticated
  using (public.can_own(user_id) or (public.can_act_for(user_id) and created_by = auth.uid()));
drop policy if exists "library delete" on storage.objects;
create policy "library delete" on storage.objects for delete to authenticated
  using (bucket_id = 'library' and (
    public.can_own(public.safe_uuid((storage.foldername(name))[1]))
    or (public.can_act_for(public.safe_uuid((storage.foldername(name))[1])) and owner_id = auth.uid()::text)));

-- Only the workspace owner changes settings through the browser; moderators read them.
-- (app_settings policies already do this.)

-- ---------- 13) Realtime for the new tables ----------
do $$
declare t text;
begin
  foreach t in array array['ai_tasks','approvals','conversation_summaries','integration_status','storage_providers','audit_logs','library_files'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ---------- 14) helper RPCs used by the server ----------
create or replace function public.storage_usage(p_owner uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_act_for(p_owner) then raise exception 'not allowed'; end if;
  return jsonb_build_object(
    'quota_bytes', (select quota_bytes from public.workspace_quotas where user_id = p_owner),
    'used_bytes', (select coalesce(sum(size_bytes), 0) from public.library_files where user_id = p_owner and status <> 'deleted'),
    'file_count', (select count(*) from public.library_files where user_id = p_owner and status <> 'deleted'),
    'by_provider', coalesce((select jsonb_object_agg(storage_provider, b) from (select storage_provider, coalesce(sum(size_bytes),0) b from public.library_files where user_id = p_owner and status <> 'deleted' group by 1) s), '{}'::jsonb),
    'computed_at', now());
end $$;
revoke all on function public.storage_usage(uuid) from public, anon;
grant execute on function public.storage_usage(uuid) to authenticated;

-- Super admin: usage per workspace (sizes only, never file names).
create or replace function public.platform_overview() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_app_owner() then raise exception 'primary super admin only'; end if;
  return jsonb_build_object(
    'workspaces', coalesce((select jsonb_agg(jsonb_build_object('workspace_id', w.id, 'email', w.email, 'role', w.role,
       'quota_bytes', (select quota_bytes from public.workspace_quotas q where q.user_id = w.id),
       'used_bytes', (select coalesce(sum(size_bytes),0) from public.library_files f where f.user_id = w.id and f.status <> 'deleted'),
       'files', (select count(*) from public.library_files f where f.user_id = w.id and f.status <> 'deleted')))
      from (select user_id id, 'owner'::text role, (select email from auth.users where id = user_id) email from public.app_owner
            union all select member_id, 'workspace_admin', email from public.workspace_members where role = 'separate') w), '[]'::jsonb));
end $$;
revoke all on function public.platform_overview() from public, anon;
grant execute on function public.platform_overview() to authenticated;

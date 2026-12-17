-- Invites, per-inviter isolation, login/logout history.
alter table public.workspace_members
  add column if not exists invited_by uuid references auth.users(id) on delete cascade,
  add column if not exists invited_at timestamptz not null default now(),
  add column if not exists activated_at timestamptz;
update public.workspace_members set invited_by = (select user_id from public.app_owner) where invited_by is null;
update public.workspace_members set activated_at = created_at where activated_at is null;

create table if not exists public.login_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  manager_id uuid references auth.users(id) on delete cascade,
  login_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  logout_at timestamptz
);
create index if not exists login_sessions_user_idx on public.login_sessions (user_id, login_at desc);
alter table public.login_sessions enable row level security;
revoke all on public.login_sessions from anon, authenticated;
grant select on public.login_sessions to authenticated;
-- No insert/update/delete policy: rows are written only by the functions below, with server time.
create policy "own or invited sessions" on public.login_sessions for select to authenticated
  using (user_id = auth.uid() or manager_id = auth.uid());

drop policy if exists "own membership or owner" on public.workspace_members;
create policy "own membership or my invitees" on public.workspace_members for select to authenticated
  using (member_id = auth.uid() or invited_by = auth.uid());
drop policy if exists "own row or owner" on public.app_users;
create policy "own row" on public.app_users for select to authenticated using (user_id = auth.uid());

-- A moderator loses access when the workspace owner is removed.
create or replace function public.can_act_for(owner uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select owner is not null and auth.uid() is not null and (
    (auth.uid() = owner and public.is_approved())
    or exists (select 1 from public.workspace_members m
      where m.member_id = auth.uid() and m.owner_id = owner and m.role = 'moderator'
        and (exists (select 1 from public.app_owner a where a.user_id = owner)
          or exists (select 1 from public.workspace_members o where o.member_id = owner and o.role = 'separate')))
  )
$$;

-- Moderators must not see API key data.
create or replace function public.list_connections(p_owner uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_own(p_owner) then raise exception 'not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('provider_id', provider_id, 'status', status, 'key_hint', key_hint, 'model', model,
    'extra', extra, 'models', models, 'models_at', models_at, 'last_tested_at', last_tested_at, 'last_error', last_error))
    from public.ai_connections where user_id = p_owner), '[]'::jsonb);
end $$;
create or replace function public.get_connection(p_owner uuid, p_provider text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r record;
begin
  if not public.can_own(p_owner) then raise exception 'not allowed'; end if;
  select * into r from public.ai_connections where user_id = p_owner and provider_id = p_provider;
  if not found then return null; end if;
  return to_jsonb(r);
end $$;

create or replace function public.my_access() returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); em text := coalesce(auth.jwt() ->> 'email', ''); m record;
begin
  if uid is null then return jsonb_build_object('role', 'none'); end if;
  insert into public.app_users (user_id, email, last_seen) values (uid, em, now())
    on conflict (user_id) do update set last_seen = now(), email = excluded.email;
  if not exists (select 1 from public.app_owner) then
    insert into public.app_owner (singleton, user_id) values (true, uid) on conflict do nothing;
  end if;
  if exists (select 1 from public.app_owner where user_id = uid) then
    return jsonb_build_object('role', 'owner', 'owner_id', uid, 'email', em, 'activated', true);
  end if;
  select * into m from public.workspace_members where member_id = uid;
  if found then
    return jsonb_build_object('role', m.role, 'owner_id', case when m.role = 'moderator' then m.owner_id else uid end,
      'email', em, 'activated', m.activated_at is not null);
  end if;
  return jsonb_build_object('role', 'pending', 'email', em);
end $$;

create or replace function public.list_access() returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_app_owner() then raise exception 'owner only'; end if;
  return jsonb_build_object(
    'pending', coalesce((select jsonb_agg(jsonb_build_object('user_id', u.user_id, 'email', u.email, 'created_at', u.created_at) order by u.created_at)
       from public.app_users u where u.user_id <> auth.uid() and not exists (select 1 from public.workspace_members m where m.member_id = u.user_id)), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object('member_id', m.member_id, 'email', m.email, 'role', m.role, 'created_at', m.created_at) order by m.created_at)
       from public.workspace_members m where m.invited_by = auth.uid()), '[]'::jsonb));
end $$;

create or replace function public.grant_access(p_member uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare em text;
begin
  if not public.is_app_owner() then raise exception 'owner only'; end if;
  if p_role not in ('moderator', 'separate') then raise exception 'invalid role'; end if;
  if p_member = auth.uid() then raise exception 'cannot change the owner'; end if;
  select email into em from public.app_users where user_id = p_member;
  if not found then raise exception 'unknown user'; end if;
  insert into public.workspace_members (member_id, owner_id, role, email, invited_by, activated_at)
    values (p_member, case when p_role = 'moderator' then auth.uid() else p_member end, p_role, em, auth.uid(), now())
    on conflict (member_id) do update set role = excluded.role, owner_id = excluded.owner_id
      where workspace_members.invited_by = auth.uid();
end $$;

create or replace function public.revoke_access(p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from public.workspace_members where member_id = p_member and invited_by = auth.uid();
end $$;

create or replace function public.mark_activated() returns void
language sql security definer set search_path = public as $$
  update public.workspace_members set activated_at = coalesce(activated_at, now()) where member_id = auth.uid()
$$;

create or replace function public.start_session(p_previous uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if not public.is_approved() then raise exception 'not allowed'; end if;
  update public.login_sessions set last_seen_at = now()
    where id = p_previous and user_id = auth.uid() and logout_at is null and last_seen_at > now() - interval '15 minutes'
    returning id into sid;
  if sid is null then
    insert into public.login_sessions (user_id, manager_id)
      values (auth.uid(), (select invited_by from public.workspace_members where member_id = auth.uid()))
      returning id into sid;
  end if;
  return sid;
end $$;
create or replace function public.ping_session(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.login_sessions set last_seen_at = now() where id = p_id and user_id = auth.uid() and logout_at is null
$$;
create or replace function public.end_session(p_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.login_sessions set logout_at = now(), last_seen_at = now() where id = p_id and user_id = auth.uid() and logout_at is null
$$;

-- Only the people I invited: email, dates, login/logout. Nothing from their workspace.
create or replace function public.team_overview() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'member_id', m.member_id, 'email', m.email, 'role', m.role, 'invited_at', m.invited_at, 'activated_at', m.activated_at,
    'sessions', coalesce((select jsonb_agg(to_jsonb(s)) from (
        select login_at, last_seen_at, logout_at from public.login_sessions
        where user_id = m.member_id and manager_id = auth.uid() order by login_at desc limit 20) s), '[]'::jsonb)
  ) order by m.invited_at), '[]'::jsonb)
  from public.workspace_members m where m.invited_by = auth.uid()
$$;

revoke execute on function public.mark_activated(), public.start_session(uuid), public.ping_session(uuid), public.end_session(uuid), public.team_overview() from public, anon;
grant execute on function public.mark_activated(), public.start_session(uuid), public.ping_session(uuid), public.end_session(uuid), public.team_overview() to authenticated;

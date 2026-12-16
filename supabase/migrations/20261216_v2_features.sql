create table public.app_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  workspace_name text not null default 'Sayed AI Team' check (char_length(workspace_name) between 1 and 60),
  github_agents text[] not null default '{}',
  github_login text,
  telegram_bot text,
  default_agent text
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;
grant select, insert, update on public.app_settings to authenticated;
create policy sel on public.app_settings for select to authenticated using (public.can_act_for(user_id));
create policy ins on public.app_settings for insert to authenticated with check (public.can_own(user_id));
create policy upd on public.app_settings for update to authenticated using (public.can_own(user_id)) with check (public.can_own(user_id));

-- Server only: no policy and no grant for browser roles.
create table public.server_secrets (
  user_id uuid primary key references auth.users(id) on delete cascade,
  github_enc text, telegram_enc text,
  telegram_secret text unique, link_code text,
  telegram_admin bigint, telegram_chats bigint[] not null default '{}'
);
alter table public.server_secrets enable row level security;
revoke all on public.server_secrets from anon, authenticated;

create table public.scheduled_tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) <= 100),
  agent_id text not null check (char_length(agent_id) <= 40),
  prompt text not null check (char_length(prompt) <= 4000),
  every_hours int not null default 24 check (every_hours between 1 and 720),
  next_run_at timestamptz not null,
  send_telegram boolean not null default true,
  enabled boolean not null default true,
  conversation_id uuid references public.conversations(id) on delete set null,
  last_run_at timestamptz, last_error text
);
alter table public.scheduled_tasks enable row level security;
revoke all on public.scheduled_tasks from anon;
grant select, insert, update, delete on public.scheduled_tasks to authenticated;
create policy own on public.scheduled_tasks for all to authenticated using (public.can_own(user_id)) with check (public.can_own(user_id));

alter table public.conversations add column if not exists summary text, add column if not exists summary_until timestamptz;

-- Only the server may create push requests, so nobody can hand-craft one and approve it.
drop policy if exists ins on public.push_requests;
revoke insert, update on public.push_requests from authenticated;

-- Agent names for chat (moderators included). No key data.
create or replace function public.agent_list(p_owner uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.can_act_for(p_owner) then raise exception 'not allowed'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('provider', provider_id,
    'id', case provider_id when 'openai' then 'chatgpt' when 'anthropic' then 'claude' else coalesce(extra->>'mention', provider_id) end))
    from public.ai_connections where user_id = p_owner and coalesce(extra->>'type','') <> 'mcp'), '[]'::jsonb);
end $$;
revoke execute on function public.agent_list(uuid) from public, anon;
grant execute on function public.agent_list(uuid) to authenticated;

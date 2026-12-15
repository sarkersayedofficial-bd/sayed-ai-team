-- Sayed AI Team v1.0.1 — Supabase setup
-- Run this whole file in Supabase Dashboard > SQL Editor > New query.
-- One private workspace JSON document per authenticated user.

create table if not exists public.workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.workspaces enable row level security;

-- Remove old policies with these names before recreating them.
drop policy if exists "Users can read their own workspace" on public.workspaces;
drop policy if exists "Users can insert their own workspace" on public.workspaces;
drop policy if exists "Users can update their own workspace" on public.workspaces;

create policy "Users can read their own workspace"
  on public.workspaces for select
  to authenticated
  using (auth.uid() = user_id);

create policy "Users can insert their own workspace"
  on public.workspaces for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "Users can update their own workspace"
  on public.workspaces for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update on public.workspaces to authenticated;
-- Sayed AI Team v1.0.1 — Supabase setup
-- Run this whole file in Supabase Dashboard > SQL Editor > New query.
-- One private workspace JSON document per authenticated user.

create table if not exists public.workspaces (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.workspaces enable row level security;

-- Remove old policies with these names before recreating them.
drop policy if exists "Users can read their own workspace" on public.workspaces;
drop policy if exists "Users can insert their own workspace" on public.workspaces;
drop policy if exists "Users can update their own workspace" on public.workspaces;

create policy "Users can read their own workspace"
  on public.workspaces for select
  to authenticated
  using (auth.uid() = user_id);

create policy "Users can insert their own workspace"
  on public.workspaces for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "Users can update their own workspace"
  on public.workspaces for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select, insert, update on public.workspaces to authenticated;


-- AI Team Room: private, project-scoped group conversation with realtime updates.
create table if not exists public.ai_chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  project_id text not null,
  sender_type text not null check (sender_type in ('user', 'manager', 'agent')),
  sender_name text not null,
  agent_id text check (agent_id is null or agent_id in ('chatgpt', 'perplexity', 'gemini', 'claude')),
  content text not null check (char_length(content) <= 50000),
  created_at timestamptz not null default now()
);

create index if not exists ai_chat_messages_user_project_created_idx
  on public.ai_chat_messages (user_id, project_id, created_at);

alter table public.ai_chat_messages enable row level security;

drop policy if exists "Users can read their own AI chat messages" on public.ai_chat_messages;
drop policy if exists "Users can insert their own AI chat messages" on public.ai_chat_messages;
drop policy if exists "Users can delete their own AI chat messages" on public.ai_chat_messages;

create policy "Users can read their own AI chat messages"
  on public.ai_chat_messages for select to authenticated
  using (auth.uid() = user_id);

create policy "Users can insert their own AI chat messages"
  on public.ai_chat_messages for insert to authenticated
  with check (auth.uid() = user_id);

create policy "Users can delete their own AI chat messages"
  on public.ai_chat_messages for delete to authenticated
  using (auth.uid() = user_id);

grant select, insert, delete on public.ai_chat_messages to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'ai_chat_messages'
  ) then
    alter publication supabase_realtime add table public.ai_chat_messages;
  end if;
end $$;

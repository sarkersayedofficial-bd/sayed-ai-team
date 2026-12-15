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

-- Status of the daily encrypted backup to a private GitHub repository. Written by the server only.
create table if not exists public.backup_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  repo text,
  last_attempt_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  files integer not null default 0,
  bytes bigint not null default 0
);
alter table public.backup_state enable row level security;
drop policy if exists backup_state_select on public.backup_state;
create policy backup_state_select on public.backup_state for select to authenticated using (public.can_own(user_id));
grant select on public.backup_state to authenticated;
grant all on public.backup_state to service_role;

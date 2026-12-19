alter table public.conversations add column if not exists short_id text not null default substr(md5(gen_random_uuid()::text), 1, 5);
create index if not exists conversations_short_id_idx on public.conversations (user_id, short_id);

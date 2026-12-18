alter table public.server_secrets add column if not exists telegram_active_conv uuid;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='workspaces') then
    alter publication supabase_realtime add table public.workspaces;
  end if;
end $$;

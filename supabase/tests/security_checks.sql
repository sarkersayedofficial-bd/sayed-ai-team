-- Run in the Supabase SQL editor. Every row returned with ok = false is a problem. Read-only.
with server_only(t) as (values ('storage_credentials'),('server_secrets'),('rate_limits'),('job_runs'),('telegram_updates'),('scheduler_state')),
checks as (
  select 'service_role can use every public table' as name,
         not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                     where n.nspname = 'public' and c.relkind = 'r' and not has_table_privilege('service_role', c.oid, 'select,insert,update,delete')) as ok
  union all
  select 'browser roles cannot touch server-only table ' || t,
         not (has_table_privilege('anon', 'public.' || t, 'select,insert,update,delete') or has_table_privilege('authenticated', 'public.' || t, 'select,insert,update,delete'))
  from server_only
  union all
  select 'anon has no access to ' || t,
         not has_table_privilege('anon', 'public.' || t, 'select,insert,update,delete')
  from (values ('ai_connections'),('audit_logs'),('app_owner'),('approvals'),('library_files'),('ai_chat_messages')) v(t)
  union all
  select 'audit_logs cannot be changed from the browser',
         not has_table_privilege('authenticated', 'public.audit_logs', 'insert,update,delete')
  union all
  select 'RLS enabled on every public table',
         not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity)
  union all
  select 'helper functions are not callable by anon: ' || p,
         not has_function_privilege('anon', 'public.' || p, 'execute')
  from (values ('guard_library_file()'),('protect_super_admin()'),('stamp_chat_message()'),('hit_rate_limit(text,int,int)'),('platform_overview()'),('storage_usage(uuid)')) v(p)
  union all
  select 'super admin trigger exists', exists (select 1 from pg_trigger where tgname = 'protect_super_admin')
)
select name, ok from checks order by ok, name;

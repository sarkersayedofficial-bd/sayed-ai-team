-- Rollback for 20261217000000_backend_complete.sql. DESTRUCTIVE for the new tables only (audit, roles, tasks, approvals, ...).
-- Existing chat messages, files, connections and users are untouched. Export audit_logs first if you need them.
drop trigger if exists protect_super_admin on public.app_owner;
drop table if exists public.workspace_budgets, public.invitations, public.telegram_updates, public.job_runs, public.rate_limits,
  public.profiles, public.file_agent_permissions, public.file_access_log, public.storage_credentials, public.storage_providers,
  public.workspace_quotas, public.conversation_summaries, public.integration_status, public.integration_permissions,
  public.approvals, public.ai_role_assignments, public.ai_roles, public.audit_logs cascade;
drop function if exists public.hit_rate_limit(text, int, int);
drop function if exists public.storage_usage(uuid);
drop function if exists public.platform_overview();
-- ai_tasks is referenced by ai_chat_messages.task_id; drop the column first.
drop trigger if exists stamp_chat_message on public.ai_chat_messages;
alter table public.ai_chat_messages drop column if exists task_id, drop column if exists provider_id, drop column if exists model,
  drop column if exists message_type, drop column if exists source, drop column if exists sender_user_id, drop column if exists sender_role;
drop table if exists public.ai_tasks cascade;

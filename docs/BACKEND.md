# Sayed AI Team: backend reference (v3.0.0)

Backend = Supabase Postgres (RLS) + two Edge Functions (`api`, `invite-member`). The frontend calls `supabase.functions.invoke('api', { body: { action, ... } })`. All messages and errors are English; errors return `{ error, code }`.

## Security model
- Roles: **Primary Super Admin** (row in `app_owner`, protected by a trigger), **Workspace Admin** (`workspace_members.role='separate'`, isolated workspace), **Moderator** (`role='moderator'`, can chat/upload/see data, cannot approve, grant, connect or read credentials).
- RLS on every table; credentials live in `ai_connections`/`server_secrets`/`storage_credentials` (owner/service only, AES-GCM with `APP_ENCRYPTION_KEY`, versioned for rotation).
- Edge Functions verify the caller with `auth.getUser` and `my_access()`; moderators are re-checked with `can_act_for`.
- SSRF guard on custom provider/MCP URLs (https only, no private/metadata IPs, DNS check, no redirects). Rate limits are DB-backed (`hit_rate_limit`). Audit log is append-only. Telegram updates are de-duplicated by `update_id`. `run_due` requires `x-cron-secret`.
- AI-proposed GitHub pushes: path rules (no `..`, `.git`, workflows, `.env`), secret scan, size caps, owner approval, never force-push.

## Actions (POST body `{ action, ... }`)
Chat/tasks: `chat`, `tasks_list`, `task_cancel`, `summaries_list`, `summarize`, `note`. Overview: `overview`, `diagnostics`, `limits`, `set_budget`, `version`, `health` (public).
Providers: `connect`, `connection_test`, `set_model`, `disconnect`, `credit`. Roles (optional, none by default): `roles_list`, `role_save`, `role_remove`, `role_assign`; chat commands `@/ai-role`, `@/ai-rc-new role Name: instructions`.
Approvals/permissions: `approvals_list`, `approve`, `reject`, `push`, `integrations`, `permission_set`, `permission_remove`, `permission_check`.
GitHub/Telegram: `github_connect|disconnect|status|repo`, `commits`, `telegram_connect|code|disconnect`.
Storage/profile: `storage_info`, `set_quota` (super admin), `platform_overview` (super admin), `file_permission`, `profile_get|update`, `avatar_upload|delete`. Audit/keys: `audit_list`, `rotate_encryption`.

## Secrets (Supabase Edge Function secrets)
`APP_ENCRYPTION_KEY` (+`_VERSION`, `_PREV`, `_PREV_VERSION`), `CRON_SECRET` (also on the Cloudflare cron Worker), optional `BREVO_API_KEY`/`RESEND_API_KEY` + `MAIL_FROM`, `SITE_URL`, `ALLOWED_ORIGINS`.

## Google Drive (per-user, uses the user's own Drive space)
Scope `drive.file` only (the app sees just the files it created, in a "Sayed AI Team" folder). Setup once:
1. Google Cloud Console → create OAuth client (Web). Authorized redirect URI: `https://sayed-ai-team.pages.dev/`
2. Supabase secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
3. Settings/Plugins → Google Drive → Connect. Capacity shown and enforced = the person's own Drive quota (unlimited Workspace accounts have no limit). Max file size 5 MB per upload.
Actions: `gdrive_status|auth_url|callback|disconnect|upload|download|delete`. Refresh tokens are stored encrypted in `storage_credentials`.

## Not done / awaiting
- Google Drive needs the two secrets above before anyone can connect.
- AI agents cannot yet read files that live in Google Drive (built-in storage only).
- Provider balances exist only for OpenRouter and DeepSeek; other providers show "unavailable" (no API).
- UI was frozen this phase; new actions need frontend wiring.

## Tests
`npx tsx supabase/tests/pure.test.ts` (pure logic); `supabase/tests/security_checks.sql` (grants/RLS checks, read-only; no failing rows = pass). Rollback: `supabase/rollback_20261217000000_backend_complete.down.sql`.

## Files and images made by AI (media.ts)
- Tool `create_document`: PDF (Latin text only), DOCX and XLSX built without external services.
- Tool `generate_image`: uses a connected Gemini (`gemini-2.5-flash-image`) or OpenAI (`gpt-image-1`) key. Free Gemini keys may not include image generation.
- Both are on for every AI unless a deny rule exists for provider `media` (Plugins → Connectors toggles it per AI).

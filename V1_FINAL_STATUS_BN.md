# Sayed AI Team — V1 Final Base Status

## Included
- React + Vite + TypeScript frontend
- Supabase email/password authentication
- Supabase PostgreSQL cloud workspace with per-user Row Level Security
- Laptop/phone access through the same account
- Four specialist roles: ChatGPT, Perplexity, Gemini, Claude
- Manual prompt handoff and response capture (no provider API calls)
- Projects, task queue, shared project memory, proposal-only GitHub audit notes
- Manual usage/budget tracking with Claude 80/20 checkpoint reminder
- JSON backup export/import
- Private-by-default repository upload guide

## Not included in V1
- Live AI provider API integrations or automated agent-to-agent execution
- GitHub repository API access, code edits, commits, pushes, merges or deployments
- Multi-user collaboration, file attachments, real-time concurrent editing
- Live provider usage/billing telemetry

## Required before the app works across devices
1. Create a Supabase project.
2. Run `supabase/schema.sql` in Supabase SQL Editor.
3. Configure `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` locally and in Cloudflare Pages.
4. Configure Supabase Auth site URL and redirect URLs.
5. Sign in on both devices with the same account and verify the workspace sync.

## Verification note
The source bundle and SQL were reviewed and updated. `npm install` timed out in this environment, so a production build could not be completed or verified here. Run `npm install` and `npm run build` after downloading, before deployment.

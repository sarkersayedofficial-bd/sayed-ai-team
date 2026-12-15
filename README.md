# Sayed AI Team v1.1.0 — Phase 4B (AI Team Room is reachable)

A private, cross-device workspace for coordinating four AI assistants. The initial target is $0 using free tiers, but provider quotas, inactivity pauses and plan changes mean free service is not guaranteed forever.

Phase 4B does not add provider APIs. It makes the existing manual Team Room available from the sidebar, removes a broken text node that blocked the page, and keeps manager lines labeled as workflow text rather than model output.

## AI roles
- **ChatGPT:** planning, coordination and final review
- **Perplexity:** research, sources and fact-checking
- **Gemini:** design direction and image-generation briefs
- **Claude:** coding and debugging

Meta AI is excluded from V1.

## What V1 does
- Owner-only email/password sign-in through Supabase Auth (public sign-up is disabled in Supabase settings)
- Private per-user cloud workspace stored in Supabase PostgreSQL with RLS
- Same workspace available on laptop and phone after signing in with the same account
- Projects, task queue, manual AI prompt handoff, and saved responses
- AI Team Room (sidebar): unified project chat, workflow-only manager messages, AI member handoff prompts, pasted AI replies, transcript export, and Supabase Realtime sync
- Shared project memory, proposal-only audit notes, manual usage/budget tracking
- JSON backup export/import
- Local browser cache as a fallback and one-time migration source

## Important V1 boundaries
- AI providers are **not** connected through API in this version. AI Team Room prepares a shared-context prompt; copy it to the provider's own app/site, then paste its answer back into the room.
- GitHub is **not** connected to the app. Audit notes are manual proposals only.
- The app cannot edit files, commit, push, merge, deploy or execute proposals.
- Usage tracking is manual, not live billing data.
- V1 uses one JSONB workspace row per user. It is a personal MVP, not a multi-user collaboration system.

## Setup: Supabase cloud database
1. Create a Supabase project.
2. Open **SQL Editor → New query**.
3. Copy all of `supabase/schema.sql`, paste it, and click **Run**.
4. In **Project Settings → API** (or API Keys), copy the Project URL and the publishable key / legacy anon key.
5. Copy `.env.example` to `.env.local` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
6. Never put a `service_role` or secret key in the frontend, `.env.local`, GitHub or a browser.
7. In Supabase Authentication URL settings, set the Site URL and allowed redirect URLs for your deployed domain. Add `http://localhost:5173` for local development.
8. If email confirmation is enabled, confirm the signup email before signing in.

## Run locally
Requires Node.js 20.19+ or 22.12+.

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
```

## Upload to GitHub Website
Read [`UPLOAD_TO_GITHUB_BN.md`](./UPLOAD_TO_GITHUB_BN.md) for the complete Bangla steps. Upload the extracted project contents—not the ZIP itself. Keep the repository Private. Do not upload `.env.local` or any secret key.

## Deploy to Cloudflare Pages
1. Upload the project to GitHub.
2. Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git.
3. Select the repository and choose Vite.
4. Build command: `npm run build`; output directory: `dist`.
5. Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Cloudflare Pages environment variables for Production (and Preview if needed).
6. Deploy, then add the deployed domain to Supabase Auth allowed redirect URLs.
7. Sign in on laptop and phone using the same account and confirm the same workspace appears.

## Security and data notes
- Supabase URL and publishable/anon key are designed for client use; RLS is the security boundary. The included SQL enables RLS and restricts each user to their own workspace row.
- Do not disable RLS. Never expose a service-role/secret key.
- Cloud save is debounced. Wait until the sync indicator says **Synced to cloud** before switching devices.
- Keep regular JSON backups. Free plans may have quotas, inactivity pauses and provider-specific restrictions.

## Current verification status
Phase 4B source was production-built with `npm run build` (`tsc -b && vite build`) before this bundle was packed. See `PHASE_4B_SETUP_BN.md` for the exact GitHub, Supabase and Cloudflare steps.

## Complete Bangla setup and future integration plan
- [সম্পূর্ণ GitHub + Supabase + Cloudflare নির্দেশনা](./SETUP_ALL_STEPS_BN.md)
- [Official AI Account/API Integration-এর বাস্তব পরিকল্পনা ও সীমাবদ্ধতা](./AI_INTEGRATION_PLAN_BN.md)
- [Phase 4A — AI Team Room setup (বাংলা)](./PHASE_4A_SETUP_BN.md)
- [Phase 4B — Team Room reachable (বাংলা)](./PHASE_4B_SETUP_BN.md)

# Sayed AI Team — Official AI Integration Plan

## Product goal
One owner-controlled dashboard and project chat for four specialist agents:
- ChatGPT: team lead, planning, orchestration, final repository audit
- Perplexity: research and source checking
- Gemini: design and image-generation briefs
- Claude: lead developer and debugging; preserve the agreed 80/20 usage reserve/checkpoint policy where provider usage data makes it measurable

All agent messages, task handoffs, decisions, project memory, and final outputs should appear in one project timeline. The owner is the Project Director.

## What is in the current V1
- Four role profiles and manual prompt/response handoff
- Project/task/memory storage in Supabase
- Owner-only workspace protected by RLS
- Manual proposal/audit notes and manual usage tracking

## What is not in V1
- Provider account login inside the dashboard
- Automatic AI-to-AI execution
- Live AI replies from provider accounts
- Live subscription/credit balance telemetry
- GitHub repository reading/writing integration

## Required architecture for real automatic replies
1. Frontend sends a task to a trusted server-side orchestrator (Supabase Edge Function or a protected backend).
2. The orchestrator selects an agent and calls only an officially supported provider API/connector.
3. Provider credentials stay server-side; never expose secret keys in browser code or `VITE_` variables.
4. The provider response is normalized and saved to the project conversation, with provider/model, timestamp, task ID, and usage metadata where returned.
5. Orchestrator passes approved context to the next agent and records each handoff.
6. Claude's developer tasks use checkpoints and stop at configured usage thresholds; do not claim a fixed reset schedule unless the provider exposes it.
7. Human approval gates all external side effects. V1 must remain proposal-only for GitHub changes.

## Consumer login vs API access
A user logging into a consumer AI website does not automatically authorize a separate app to call that AI or read its private web session. OAuth/official connectors may be used only when the provider explicitly supports the desired product flow and scopes. Consumer-site scraping, session-cookie reuse, password collection, or hidden browser automation are not an acceptable substitute.

## Provider integration status
Before implementation, verify each provider's current official documentation, availability in the user's region/account, required plan, billing, rate limits, OAuth scopes, data retention, and permitted use. Do not advertise an integration as connected until a real end-to-end test succeeds.


## Phase 4B delivered: Team Room is reachable
- Sidebar includes AI Team Room. The previous build compiled the room but never linked it, and a literal `\n` text node was left in the page.
- Manager messages remain fixed workflow text. They are not model output.
- Transcript export and project-delete cleanup were added. No provider API was added.
- Unified project-scoped group chat stored in `public.ai_chat_messages`.
- Supabase Realtime broadcasts room messages to the owner's signed-in tabs/devices.
- Manager workflow messages and specialist handoff prompts are local app logic, not live LLM outputs.
- Actual provider replies remain manual paste until an official provider API/OAuth integration is configured.
- Setup: `PHASE_4A_SETUP_BN.md` for the original room, `PHASE_4B_SETUP_BN.md` for this fix.

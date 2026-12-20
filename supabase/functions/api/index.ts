import { createClient } from 'jsr:@supabase/supabase-js@2'
import { audit, db, encryptionVersion, Fail, hasAppKey, must, needsRotation, open, rateLimit, redact, safeUrlChecked, seal, SITE, URL_, VERSION } from './base.ts'
import { baseOf, connections, headers, listModels, mentionOf, modelCatalog, planOf, PRESETS, PROVIDER_INFO } from './providers.ts'
import { githubRepo, githubStatus, gh, repoName, token } from './github.ts'
import { cancelTask, mcp, post, runChat, summarize } from './agent.ts'
import { decide } from './push.ts'
import { decideApproval } from './approvals.ts'
import { notify, tg, transcribeBytes, webhook } from './telegram.ts'
import * as drive from './gdrive.ts'
import * as cx from './connectors.ts'
import { backupIfDue, backupStatus, runBackup } from './backup.ts'
import { catalogEntry } from './catalog.ts'
import { safeFileName } from './pure.ts'
import { assignRole, listRoles, removeRole, saveRole } from './roles.ts'
import { decidePermission, type PermAction, sniffImage } from './pure.ts'

// ---------- HTTP helpers ----------
const allowed = new Set([SITE, ...(Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(s => s.trim()).filter(Boolean)])
const originOk = (o: string | null) => !!o && (allowed.has(o) || /^http:\/\/localhost:\d+$/.test(o) || (/^https:\/\/[a-z0-9-]+\.sayed-ai-team\.pages\.dev$/.test(o)))
const corsFor = (req: Request) => ({
  'Access-Control-Allow-Origin': originOk(req.headers.get('origin')) ? req.headers.get('origin')! : SITE,
  'Vary': 'Origin',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
})
const random = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('')
const same = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 }
const str = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max)
const uuid = (v: unknown) => { const s = String(v ?? ''); if (!/^[0-9a-f-]{36}$/i.test(s)) throw new Fail('A valid id is required.'); return s }

/** Runs due scheduled tasks. Each task is claimed once (compare-and-set on next_run_at). */
async function runDue() {
  const run = must(await db.from('job_runs').insert({ job: 'run_due' }).select('id').single())
  let count = 0
  try {
    const due = must(await db.from('scheduled_tasks').select('*').eq('enabled', true).lte('next_run_at', new Date().toISOString()).limit(5)) ?? []
    for (const t of due) {
      let next = new Date(t.next_run_at).getTime()
      while (next <= Date.now()) next += t.every_hours * 3600_000
      const claimed = must(await db.from('scheduled_tasks').update({ next_run_at: new Date(next).toISOString(), last_run_at: new Date().toISOString(), last_error: null }).eq('id', t.id).eq('next_run_at', t.next_run_at).select('id').maybeSingle())
      if (!claimed) continue
      count++
      try {
        let convId = t.conversation_id
        if (!convId) {
          convId = must(await db.from('conversations').insert({ user_id: t.user_id, kind: 'codespace', title: `⏰ ${t.title}`, agent_id: t.agent_id, created_by: t.user_id }).select('id').single()).id
          await db.from('scheduled_tasks').update({ conversation_id: convId }).eq('id', t.id)
        }
        const [r] = await runChat(t.user_id, convId, { text: t.prompt, sender: 'Scheduler', trusted: false, agent: t.agent_id, source: 'scheduler', requestId: `sched:${t.id}:${t.next_run_at}` })
        if (t.send_telegram && r) await notify(t.user_id, `⏰ ${t.title}\n\n${r.text}`)
      } catch (e) { await db.from('scheduled_tasks').update({ last_error: (e as Error).message }).eq('id', t.id) }
    }
    await backupIfDue().catch(e => console.error('backup', (e as Error).message))
    await db.from('job_runs').update({ status: 'ok', finished_at: new Date().toISOString(), detail: { ran: count } }).eq('id', run.id)
  } catch (e) {
    await db.from('job_runs').update({ status: 'failed', finished_at: new Date().toISOString(), detail: { error: (e as Error).message } }).eq('id', run.id)
    throw e
  }
}

async function recordIntegration(owner: string, provider: string, ok: boolean, error: string | null, extra: { auth_type?: string; scopes?: string[]; detail?: Record<string, unknown> } = {}) {
  const now = new Date().toISOString()
  await db.from('integration_status').upsert({ user_id: owner, provider, connected: ok || undefined, auth_type: extra.auth_type, scopes: extra.scopes ?? [], health: ok ? 'ok' : 'error', last_checked_at: now, ...(ok ? { last_ok_at: now, last_error: null } : { last_error_at: now, last_error: error }), detail: extra.detail ?? {} })
}

async function overview(owner: string, moderator: boolean) {
  const [conns, usage, tasks, approvals, roles, github, secrets, settings, files, quota] = await Promise.all([
    connections(owner),
    db.from('ai_usage_log').select('provider_id,status,created_at').eq('user_id', owner).order('created_at', { ascending: false }).limit(300),
    db.from('ai_tasks').select('status').eq('user_id', owner).in('status', ['pending', 'running', 'waiting_for_approval']),
    db.from('approvals').select('id', { count: 'exact', head: true }).eq('user_id', owner).eq('status', 'pending'),
    db.from('ai_role_assignments').select('agent_id,role_name').eq('user_id', owner).is('ended_at', null),
    githubStatus(owner).catch(() => ({ connected: false })),
    db.from('server_secrets').select('telegram_enc,telegram_admin').eq('user_id', owner).maybeSingle(),
    db.from('app_settings').select('telegram_bot,github_login').eq('user_id', owner).maybeSingle(),
    db.from('library_files').select('id', { count: 'exact', head: true }).eq('user_id', owner).neq('status', 'deleted'),
    db.rpc('storage_usage', { p_owner: owner }),
  ])
  const last = new Map<string, { at: string; status: string }>()
  for (const u of usage.data ?? []) if (!last.has(u.provider_id)) last.set(u.provider_id, { at: u.created_at, status: u.status })
  return {
    version: VERSION,
    providers: conns.map(c => ({
      id: c.provider_id, name: PROVIDER_INFO[c.provider_id]?.name ?? c.extra.name ?? c.provider_id, logo: c.extra.logo ?? null, status: c.status ?? 'connected',
      model: c.model, models: c.models.length, last_tested_at: c.last_tested_at ?? null, last_error: moderator ? null : c.last_error ?? null, last_activity: last.get(c.provider_id) ?? null,
    })),
    tasks_active: (tasks.data ?? []).length,
    approvals_pending: approvals.count ?? 0,
    roles: roles.data ?? [],
    github,
    telegram: { connected: !!secrets.data?.telegram_enc, bot: settings.data?.telegram_bot ?? null, linked: !!secrets.data?.telegram_admin },
    files: files.count ?? 0,
    storage: quota.data ?? null,
  }
}

async function limits(owner: string) {
  const conns = await connections(owner)
  const since = new Date(Date.now() - 86400_000).toISOString()
  const usage = (must(await db.from('ai_usage_log').select('provider_id,status,tokens_in,tokens_out,rate,created_at').eq('user_id', owner).gte('created_at', since).order('created_at', { ascending: false }).limit(2000)) ?? [])
  const budgets = must(await db.from('workspace_budgets').select('*').eq('user_id', owner)) ?? []
  const out = []
  for (const c of conns) {
    const u = usage.filter(x => x.provider_id === c.provider_id)
    const row: Record<string, unknown> = {
      provider: c.provider_id, requests_24h: u.length, errors_24h: u.filter(x => x.status !== 'ok').length, rate_limited_24h: u.filter(x => x.status === 'rate_limited').length,
      tokens_in_24h: u.reduce((n, x) => n + (x.tokens_in ?? 0), 0), tokens_out_24h: u.reduce((n, x) => n + (x.tokens_out ?? 0), 0),
      last_rate_headers: u.find(x => x.rate)?.rate ?? null, budget: budgets.find(b => b.provider_id === c.provider_id) ?? null,
      balance: 'unavailable', note: 'This provider does not expose remaining quota through its API; figures above are measured from this app only.',
    }
    try {
      const key = await open(c.enc_key)
      if (c.provider_id === 'openrouter') {
        const r = await fetch(`${PRESETS.openrouter.base}/key`, { headers: headers('openrouter', key), redirect: 'manual' })
        if (r.ok) { Object.assign(row, { balance: 'available', provider_reported: (await r.json()).data, note: 'Provider-reported values from OpenRouter /key.' }) }
      } else if (c.provider_id === 'deepseek') {
        const r = await fetch('https://api.deepseek.com/user/balance', { headers: headers('deepseek', key), redirect: 'manual' })
        if (r.ok) Object.assign(row, { balance: 'available', provider_reported: await r.json(), note: 'Provider-reported values from DeepSeek /user/balance.' })
      }
    } catch { /* leave as unavailable */ }
    out.push(row)
  }
  return out
}

Deno.serve(async req => {
  const cors = corsFor(req)
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405)
  try {
    // deno-lint-ignore no-explicit-any
    const later = (p: Promise<unknown>) => (globalThis as any).EdgeRuntime.waitUntil(p.catch(e => console.error('background', e.message)))
    const hook = req.headers.get('x-telegram-bot-api-secret-token')
    const body = await req.json().catch(() => ({}))
    if (hook) { later(webhook(hook, body)); return reply({ ok: true }) }

    if (body.action === 'run_due') {
      const given = req.headers.get('x-cron-secret') ?? ''
      const expected = Deno.env.get('CRON_SECRET') ?? ''
      const dbToken = must(await db.from('scheduler_state').select('token').eq('id', 1).maybeSingle())?.token ?? ''
      const ok = given.length >= 24 && ((expected.length >= 24 && same(given, expected)) || (dbToken.length >= 24 && same(given, dbToken)))
      if (!ok) throw new Fail('Invalid scheduler credentials.', 401, 'cron_auth')
      later(runDue())
      return reply({ ok: true })
    }
    if (body.action === 'health') return reply({ ok: true, version: VERSION })

    // Everything else needs a logged-in, approved member.
    const auth = req.headers.get('Authorization') ?? ''
    const asUser = createClient(URL_, req.headers.get('apikey') ?? Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
    const { data: { user } } = await db.auth.getUser(auth.replace(/^Bearer /i, ''))
    if (!user) throw new Fail('Please sign in to continue.', 401, 'login_required')
    const { data: access, error } = await asUser.rpc('my_access')
    if (error || !access?.owner_id || !access.activated) throw new Fail('You do not have access to this workspace.', 403, 'no_access')
    const owner = access.owner_id as string
    const moderator = access.role === 'moderator'
    if (moderator && (await asUser.rpc('can_act_for', { owner })).data !== true) throw new Fail('You do not have access to this workspace.', 403, 'no_access')
    const ownerOnly = () => { if (moderator) throw new Fail('Only the workspace owner can do this.', 403, 'owner_only') }
    const isSuper = async () => !!must(await db.from('app_owner').select('user_id').eq('user_id', user.id).maybeSingle())
    const actor = { id: user.id, label: moderator ? `moderator:${access.email}` : `admin:${access.email}` }
    const action = String(body.action ?? '')

    switch (action) {
      // ----- chat & tasks -----
      case 'chat': {
        await rateLimit(`chat:${user.id}`, 30, 60, 'messages')
        const name = moderator ? String(access.email).split('@')[0] : 'You'
        await runChat(owner, uuid(body.conversationId), { text: String(body.text ?? '').slice(0, 20000), fileIds: Array.isArray(body.fileIds) ? body.fileIds.map(uuid) : [], sender: name, senderUser: user.id, senderRole: moderator ? 'moderator' : 'admin', trusted: !moderator, agent: body.agent ? String(body.agent) : 'auto', source: 'web', requestId: body.requestId ? str(body.requestId, 80) : undefined })
        return reply({ ok: true })
      }
      case 'tasks_list': {
        let q = db.from('ai_tasks').select('id,conversation_id,agent_id,requested_label,source,status,provider_id,model,error,created_at,started_at,finished_at').eq('user_id', owner).order('created_at', { ascending: false }).limit(Math.min(100, Number(body.limit) || 50))
        if (body.conversationId) q = q.eq('conversation_id', uuid(body.conversationId))
        if (body.status) q = q.eq('status', str(body.status, 30))
        return reply({ tasks: must(await q) })
      }
      case 'task_cancel': { await cancelTask(owner, uuid(body.id)); await audit(owner, actor, 'task.cancel_requested', { target: ['ai_tasks', body.id] }); return reply({ ok: true }) }
      case 'summaries_list': return reply({ summaries: must(await db.from('conversation_summaries').select('id,version,content,message_count,from_at,until_at,provider_id,model,created_at').eq('user_id', owner).eq('conversation_id', uuid(body.conversationId)).order('version', { ascending: false }).limit(20)) })
      case 'summarize': {
        const s = await summarize(owner, uuid(body.conversationId), await connections(owner), true)
        return reply({ ok: true, version: s ?? null })
      }
      case 'note': {
        const conv = must(await db.from('conversations').select('id,project_id').eq('id', uuid(body.conversationId)).eq('user_id', owner).maybeSingle())
        if (!conv) throw new Fail('Conversation not found.', 404)
        await post(owner, conv, 'manager', 'System', `Project status: ${str(body.status, 20)}`)
        return reply({ ok: true })
      }

      // ----- overview, diagnostics, limits -----
      case 'version': return reply({ version: VERSION })
      case 'overview': return reply(await overview(owner, moderator))
      case 'diagnostics': {
        ownerOnly()
        const secrets = must(await db.from('server_secrets').select('github_enc,telegram_enc').eq('user_id', owner).maybeSingle())
        const sa = await isSuper()
        return reply({
          version: VERSION, encryption: { app_key_configured: hasAppKey, version: encryptionVersion },
          scheduler: 'supabase_pg_cron',
          mail: { brevo: !!Deno.env.get('BREVO_API_KEY'), resend: !!Deno.env.get('RESEND_API_KEY'), from: !!Deno.env.get('MAIL_FROM') },
          github_connected: !!secrets?.github_enc, telegram_connected: !!secrets?.telegram_enc, google_drive: drive.driveConfigured() ? 'configured' : 'awaiting_credentials', super_admin: sa,
        })
      }
      case 'limits': { ownerOnly(); return reply({ providers: await limits(owner) }) }
      case 'set_budget': {
        ownerOnly()
        const limit = body.monthly_limit === null || body.monthly_limit === '' ? null : Number(body.monthly_limit)
        if (limit !== null && (!Number.isFinite(limit) || limit < 0)) throw new Fail('The budget must be a non-negative number.')
        must(await db.from('workspace_budgets').upsert({ user_id: owner, provider_id: str(body.provider, 40), monthly_limit: limit, note: str(body.note, 200), updated_at: new Date().toISOString() }))
        return reply({ ok: true })
      }

      // ----- AI providers -----
      case 'connect': {
        ownerOnly()
        await rateLimit(`connect:${user.id}`, 10, 300, 'connection attempts')
        const key = str(body.key, 600)
        const custom = !PRESETS[body.provider]
        let provider = str(body.provider, 40)
        const extra: Record<string, string> = {}
        let models: string[] = []
        if (custom) {
          const type = body.type === 'mcp' ? 'mcp' : 'api'
          const base = await safeUrlChecked(str(body.url, 500))
          const host = new URL(base).hostname.split('.').slice(-2)[0]
          Object.assign(extra, { type, base, logo: `${new URL(base).origin}/favicon.ico`, name: host })
          if (type === 'mcp') extra.name = (await mcp(base, key)).info?.serverInfo?.name ?? host
          else models = await listModels('custom', base, key)
          provider = `${type}-${host}`.replace(/[^a-z0-9-]/gi, '').toLowerCase().slice(0, 40)
          extra.mention = host.replace(/[^a-z0-9-]/gi, '').toLowerCase()
        } else {
          if (!key) throw new Fail('Paste the API key first.')
          models = await listModels(provider, PRESETS[provider].base, key)
        }
        must(await db.from('ai_connections').upsert({ user_id: owner, provider_id: provider, enc_key: key ? await seal(key) : '', key_hint: key ? `…${key.slice(-4)}` : '', extra, models, models_at: new Date().toISOString(), status: 'connected', last_tested_at: new Date().toISOString(), last_error: null }))
        await recordIntegration(owner, provider, true, null, { auth_type: 'api_key', detail: { models: models.length } })
        await audit(owner, actor, 'provider.connected', { category: 'security', target: ['ai_connections', provider], details: { models: models.length } })
        return reply({ ok: true, models: models.length, provider })
      }
      case 'connection_test': {
        ownerOnly()
        const c = (await connections(owner)).find(c => c.provider_id === str(body.provider, 40))
        if (!c) throw new Fail('That provider is not connected.', 404)
        try {
          const key = await open(c.enc_key)
          const models = c.extra.type === 'mcp' ? [] : await listModels(PRESETS[c.provider_id] ? c.provider_id : 'custom', PRESETS[c.provider_id]?.base ?? c.extra.base!, key)
          must(await db.from('ai_connections').update({ models: models.length ? models : c.models, models_at: new Date().toISOString(), status: 'connected', last_tested_at: new Date().toISOString(), last_error: null }).eq('user_id', owner).eq('provider_id', c.provider_id))
          await recordIntegration(owner, c.provider_id, true, null)
          return reply({ ok: true, models: models.length })
        } catch (e) {
          const msg = redact((e as Error).message, [])
          await db.from('ai_connections').update({ status: 'error', last_tested_at: new Date().toISOString(), last_error: msg }).eq('user_id', owner).eq('provider_id', c.provider_id)
          await recordIntegration(owner, c.provider_id, false, msg)
          return reply({ ok: false, error: msg })
        }
      }
      case 'models': {
        const conns = await connections(owner)
        return reply({ connections: conns.map((c) => ({ provider: c.provider_id, mention: mentionOf(c), mcp: c.extra.type === 'mcp', plan: planOf(c), selected: c.model, models: modelCatalog(c) })) })
      }
      case 'set_plan': {
        ownerOnly()
        const plan = body.plan === 'paid' ? 'paid' : 'free'
        const p = str(body.provider, 40)
        const row = must(await db.from('ai_connections').select('extra').eq('user_id', owner).eq('provider_id', p).maybeSingle())
        if (!row) throw new Fail('That AI is not connected.', 404)
        must(await db.from('ai_connections').update({ extra: { ...(row.extra ?? {}), plan }, model: null }).eq('user_id', owner).eq('provider_id', p))
        return reply({ ok: true, plan })
      }
      case 'transcribe': {
        await rateLimit(`transcribe:${user.id}`, 20, 60, 'voice messages')
        const b64 = str(body.audio, 14_000_000)
        const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0))
        if (bin.length > 9_000_000) throw new Fail('The voice message is too large.')
        return reply({ text: await transcribeBytes(owner, bin.buffer, String(body.mime ?? 'audio/webm').slice(0, 40)) })
      }
      case 'set_model': {
        ownerOnly()
        must(await db.from('ai_connections').update({ model: body.model ? str(body.model, 120) : null }).eq('user_id', owner).eq('provider_id', str(body.provider, 40)))
        return reply({ ok: true })
      }
      case 'disconnect': {
        ownerOnly()
        const p = str(body.provider, 40)
        must(await db.from('ai_connections').delete().eq('user_id', owner).eq('provider_id', p))
        await db.from('integration_status').delete().eq('user_id', owner).eq('provider', p)
        await audit(owner, actor, 'provider.disconnected', { category: 'security', target: ['ai_connections', p] })
        return reply({ ok: true })
      }
      case 'limits_live': {
        ownerOnly()
        await rateLimit(`limits:${user.id}`, 6, 60, 'limit checks')
        const conns = (await connections(owner)).filter(c => c.extra.type !== 'mcp')
        const probe = async (c: typeof conns[number]) => {
          const out: Record<string, unknown> = { provider: c.provider_id }
          try {
            const key = await open(c.enc_key)
            const model = c.model ?? modelCatalog(c).sort((a, b) => a.quality - b.quality)[0]?.id
            if (c.provider_id === 'openrouter') {
              const r = await fetch(`${PRESETS.openrouter.base}/key`, { headers: headers('openrouter', key), redirect: 'manual' })
              if (r.ok) out.account = (await r.json()).data
            } else if (c.provider_id === 'deepseek') {
              const r = await fetch('https://api.deepseek.com/user/balance', { headers: headers('deepseek', key), redirect: 'manual' })
              if (r.ok) out.account = await r.json()
            }
            if (model) {
              const anth = c.provider_id === 'anthropic'
              const r = await fetch(`${baseOf(c)}${anth ? '/messages' : '/chat/completions'}`, { method: 'POST', headers: headers(c.provider_id, key), redirect: 'manual', signal: AbortSignal.timeout(20_000), body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }) })
              out.http = r.status
              out.headers = Object.fromEntries([...r.headers].filter(([k]) => /ratelimit|retry-after|x-.*(remaining|limit|reset)/i.test(k)))
              await r.body?.cancel()
            }
          } catch (e) { out.error = (e as Error).message.slice(0, 120) }
          return out
        }
        return reply({ providers: await Promise.all(conns.map(probe)) })
      }
      case 'credit': {
        ownerOnly()
        const c = (await connections(owner)).find(c => c.provider_id === 'openrouter')
        if (!c) return reply({})
        const res = await fetch(`${PRESETS.openrouter.base}/key`, { headers: headers('openrouter', await open(c.enc_key)), redirect: 'manual' })
        return reply(res.ok ? (await res.json()).data : {})
      }

      // ----- roles (optional, user-defined) -----
      case 'roles_list': return reply(await listRoles(owner))
      case 'role_save': ownerOnly(); return reply({ role: await saveRole(owner, user.id, body) })
      case 'role_remove': ownerOnly(); await removeRole(owner, user.id, uuid(body.id)); return reply({ ok: true })
      case 'role_assign': ownerOnly(); await assignRole(owner, user.id, str(body.agent, 40), body.roleId ? uuid(body.roleId) : null, body.projectId ? str(body.projectId, 80) : null); return reply({ ok: true })

      // ----- approvals & permissions -----
      case 'approvals_list': {
        let q = db.from('approvals').select('id,kind,requested_by,provider,tool,action,resource,reason,risk,status,payload,created_at,decided_at,expires_at').eq('user_id', owner).order('created_at', { ascending: false }).limit(100)
        if (body.status) q = q.eq('status', str(body.status, 20))
        return reply({ approvals: must(await q) })
      }
      case 'approve': case 'reject': {
        ownerOnly()
        const a = must(await db.from('approvals').select('*').eq('id', uuid(body.id)).eq('user_id', owner).maybeSingle())
        if (!a) throw new Fail('Approval not found.', 404)
        if (a.status !== 'pending') throw new Fail('This approval has already been decided.', 409)
        if (new Date(a.expires_at).getTime() < Date.now()) {
          await db.from('approvals').update({ status: 'expired' }).eq('id', a.id)
          throw new Fail('This approval has expired. Ask the AI to request it again.', 410)
        }
        if (a.kind === 'github_push' && a.ref_id) return reply({ message: await decide(owner, a.ref_id, action === 'approve', actor) })
        if (a.kind === 'tool_permission') return reply({ message: await decideApproval(owner, a.id, action === 'approve', actor) })
        must(await db.from('approvals').update({ status: action === 'approve' ? 'approved' : 'rejected', decided_by: user.id, decided_at: new Date().toISOString() }).eq('id', a.id))
        await audit(owner, actor, `approval.${action}d`, { category: 'permission', target: ['approvals', a.id], details: { kind: a.kind, provider: a.provider } })
        return reply({ message: `Approval ${action}d.` })
      }
      case 'push': return (ownerOnly(), reply({ message: await decide(owner, uuid(body.id), body.approve === true, actor) }))
      case 'integrations': {
        const [status, perms] = await Promise.all([db.from('integration_status').select('*').eq('user_id', owner), db.from('integration_permissions').select('*').eq('user_id', owner)])
        return reply({ status: must(status), permissions: must(perms), registry: Object.entries(PROVIDER_INFO).map(([id, v]) => ({ id, ...v })), actions: ['read', 'write', 'execute', 'delete', 'approve', 'deploy', 'manage_credentials'] })
      }
      case 'permission_set': {
        ownerOnly()
        const act = str(body.permission_action, 30) as PermAction
        if (!['read', 'write', 'execute', 'delete', 'approve', 'deploy', 'manage_credentials'].includes(act)) throw new Fail('Unknown permission action.')
        if (!['workspace', 'user', 'agent'].includes(body.subject_kind)) throw new Fail('Unknown subject kind.')
        must(await db.from('integration_permissions').upsert({ user_id: owner, subject_kind: body.subject_kind, subject_id: str(body.subject_id || '*', 80), provider: str(body.provider, 40), tool: str(body.tool || '*', 80), resource: str(body.resource || '*', 200), action: act, allowed: body.allowed !== false, created_by: user.id }, { onConflict: 'user_id,subject_kind,subject_id,provider,tool,resource,action' }))
        await audit(owner, actor, 'permission.set', { category: 'permission', details: { provider: body.provider, action: act, subject: `${body.subject_kind}:${body.subject_id || '*'}`, allowed: body.allowed !== false } })
        return reply({ ok: true })
      }
      case 'permission_remove': {
        ownerOnly()
        must(await db.from('integration_permissions').delete().eq('id', uuid(body.id)).eq('user_id', owner))
        await audit(owner, actor, 'permission.removed', { category: 'permission', target: ['integration_permissions', body.id] })
        return reply({ ok: true })
      }
      case 'permission_check': {
        const rows = must(await db.from('integration_permissions').select('*').eq('user_id', owner)) ?? []
        return reply(decidePermission(rows, { agent: body.agent, user: body.user, provider: str(body.provider, 40), tool: body.tool, resource: body.resource, action: body.permission_action }))
      }

      // ----- GitHub -----
      case 'github_connect': {
        ownerOnly()
        await rateLimit(`ghconnect:${user.id}`, 10, 300, 'connection attempts')
        const tok = str(body.token, 400)
        const me = await gh(tok, '/user')
        must(await db.from('server_secrets').upsert({ user_id: owner, github_enc: await seal(tok) }))
        must(await db.from('app_settings').upsert({ user_id: owner, github_login: me.login }))
        await recordIntegration(owner, 'github', true, null, { auth_type: 'personal_access_token' })
        await audit(owner, actor, 'github.connected', { category: 'security', details: { login: me.login } })
        return reply({ login: me.login })
      }
      case 'github_oauth_url': { ownerOnly(); return reply({ url: await cx.githubOauthUrl(owner) }) }
      case 'github_oauth_exchange': {
        ownerOnly()
        await rateLimit(`ghoauth:${user.id}`, 10, 300, 'connection attempts')
        const r = await cx.githubOauthExchange(owner, str(body.code, 500), str(body.state, 4000))
        await recordIntegration(owner, 'github', true, null, { auth_type: 'oauth' })
        return reply(r)
      }
      case 'github_disconnect': {
        ownerOnly()
        must(await db.from('server_secrets').update({ github_enc: null }).eq('user_id', owner))
        must(await db.from('app_settings').update({ github_login: null }).eq('user_id', owner))
        await db.from('integration_status').delete().eq('user_id', owner).eq('provider', 'github')
        await audit(owner, actor, 'github.disconnected', { category: 'security' })
        return reply({ ok: true })
      }
      case 'github_status': ownerOnly(); return reply(await githubStatus(owner))
      case 'github_repo': ownerOnly(); return reply(await githubRepo(owner, body.repo))
      case 'commits': {
        ownerOnly()
        const tok = await token(owner)
        const repo = body.repo ? repoName(body.repo) : null
        const repos = (await gh(tok, '/user/repos?sort=pushed&per_page=50')).map((r: { full_name: string }) => r.full_name)
        const list = repo ?? repos[0]
        // deno-lint-ignore no-explicit-any
        const commits = list ? (await gh(tok, `/repos/${list}/commits?per_page=20`)).map((c: any) => ({ sha: c.sha, url: c.html_url, message: c.commit.message.split('\n')[0], author: c.commit.author.name, date: c.commit.author.date })) : []
        return reply({ repos, repo: list, commits })
      }

      // ----- Connectors (per-AI access to GitHub / Google Drive / Telegram) -----
      case 'connectors_overview': ownerOnly(); return reply(await cx.overview(owner))
      case 'backup_status': ownerOnly(); return reply(await backupStatus(owner))
      case 'backup_run': {
        ownerOnly()
        await rateLimit(`backup:${user.id}`, 3, 3600, 'backups')
        const r = await runBackup(owner)
        await audit(owner, actor, 'backup.completed', { category: 'security', details: { repo: r.repo, files: r.files } })
        return reply(r)
      }
      case 'connector_account_connect': {
        ownerOnly()
        await rateLimit(`cxconnect:${user.id}`, 10, 300, 'connection attempts')
        const e = catalogEntry(str(body.connector, 40))
        if (!e || e.impl !== 'mcp' || !e.mcp) throw new Fail('This connector cannot be connected from here.', 400)
        const token = e.mcp.auth === 'none' ? '' : str(body.token, 2000)
        // Test the credential against the vendor's server before storing anything.
        let info: { serverInfo?: { name?: string } } | undefined
        try { info = (await mcp(e.mcp.url, token)).info } catch (err) { throw new Fail(`${e.name} did not accept this credential: ${(err as Error).message}`, 400, 'mcp_rejected') }
        await cx.saveMcp(owner, actor, e, token, info?.serverInfo?.name ?? null)
        return reply({ ok: true })
      }
      case 'connector_account_disconnect': {
        ownerOnly()
        const e = catalogEntry(str(body.connector, 40))
        if (!e || e.impl !== 'mcp') throw new Fail('Unknown connector.', 400)
        await cx.removeMcp(owner, actor, e)
        return reply({ ok: true })
      }
      case 'connector_enable': { ownerOnly(); await cx.enable(owner, actor, str(body.ai, 60), str(body.connector, 20)); return reply({ ok: true }) }
      case 'connector_disable': { ownerOnly(); return reply(await cx.disable(owner, actor, str(body.ai, 60), str(body.connector, 20))) }

      // ----- Telegram -----
      case 'telegram_connect': {
        ownerOnly()
        await rateLimit(`tgconnect:${user.id}`, 10, 300, 'connection attempts')
        const tok = str(body.token, 200)
        if (!/^\d+:[\w-]+$/.test(tok)) throw new Fail('That does not look like a BotFather token.')
        const me = await tg(tok, 'getMe', {})
        const secret = random(), code = random().slice(0, 10)
        must(await db.from('server_secrets').upsert({ user_id: owner, telegram_enc: await seal(tok), telegram_secret: secret, link_code: code, telegram_admin: null, telegram_chats: [] }))
        await tg(tok, 'setWebhook', { url: `${SITE}/api/telegram/webhook`, secret_token: secret, allowed_updates: ['message', 'callback_query'] })
        must(await db.from('app_settings').upsert({ user_id: owner, telegram_bot: me.username }))
        await recordIntegration(owner, 'telegram', true, null, { auth_type: 'bot_token' })
        await audit(owner, actor, 'telegram.connected', { category: 'security', details: { bot: me.username } })
        return reply({ bot: me.username, code })
      }
      case 'telegram_code': {
        ownerOnly()
        const code = random().slice(0, 10)
        must(await db.from('server_secrets').update({ link_code: code }).eq('user_id', owner))
        return reply({ code })
      }
      case 'telegram_disconnect': {
        ownerOnly()
        const s = must(await db.from('server_secrets').select('telegram_enc').eq('user_id', owner).maybeSingle())
        if (s?.telegram_enc) await tg(await open(s.telegram_enc), 'deleteWebhook', {}).catch(() => {})
        must(await db.from('server_secrets').update({ telegram_enc: null, telegram_secret: null, link_code: null, telegram_admin: null, telegram_chats: [] }).eq('user_id', owner))
        must(await db.from('app_settings').update({ telegram_bot: null }).eq('user_id', owner))
        await db.from('integration_status').delete().eq('user_id', owner).eq('provider', 'telegram')
        await audit(owner, actor, 'telegram.disconnected', { category: 'security' })
        return reply({ ok: true })
      }

      // ----- storage, files, profile -----
      case 'storage_info': {
        const { data, error: e } = await asUser.rpc('storage_usage', { p_owner: owner })
        if (e) throw new Fail(e.message, 500)
        const providers = must(await db.from('storage_providers').select('provider,label,status,account_ref,is_default,last_checked_at,last_error').eq('user_id', owner)) ?? []
        const has = (p: string) => providers.some(x => x.provider === p)
        if (!has('supabase')) providers.push({ provider: 'supabase', label: 'Built-in storage', status: 'connected', account_ref: null, is_default: true, last_checked_at: null, last_error: null })
        if (!has('gdrive')) providers.push({ provider: 'gdrive', label: 'Google Drive', status: drive.driveConfigured() ? 'disconnected' : 'awaiting_credentials', account_ref: null, is_default: false, last_checked_at: null, last_error: null })
        return reply({ usage: data, providers, gdrive: await drive.status(owner).catch(e => ({ configured: drive.driveConfigured(), connected: false, error: (e as Error).message })) })
      }
      case 'gdrive_status': return reply(await drive.status(owner))
      case 'gdrive_auth_url': { ownerOnly(); return reply({ url: await drive.authUrl(owner) }) }
      case 'gdrive_callback': {
        ownerOnly()
        const a = await drive.callback(owner, str(body.code, 2000), str(body.state, 200))
        return reply({ ok: true, email: a.email, limit: a.limit, usage: a.usage, free: a.free })
      }
      case 'gdrive_disconnect': { ownerOnly(); await drive.disconnect(owner); return reply({ ok: true }) }
      case 'gdrive_upload': {
        ownerOnly()
        await rateLimit(`gdup:${user.id}`, 30, 300, 'uploads')
        const raw = String(body.data ?? '').replace(/^data:[^,]*,/, '')
        if (raw.length > 7_000_000) throw new Fail('Files larger than 5 MB are not supported.')
        let bytes: Uint8Array
        try { bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0)) } catch { throw new Fail('The file data is not valid.') }
        if (bytes.length > 5_000_000) throw new Fail('Files larger than 5 MB are not supported.')
        const name = safeFileName(str(body.name, 200))
        const mime = str(body.mime, 100) || 'application/octet-stream'
        const up = await drive.uploadFile(owner, name, mime, bytes)
        const row = must(await db.from('library_files').insert({ user_id: owner, conversation_id: body.conversationId ? uuid(body.conversationId) : null, name, mime, size_bytes: bytes.length, storage_path: `gdrive:${up.id}`, storage_provider: 'gdrive', provider_file_id: up.id, provider_account: up.account, created_by: user.id, source: 'upload' }).select('id,name').single())
        await db.from('file_access_log').insert({ user_id: owner, file_id: row.id, file_name: name, actor_id: user.id, actor_label: actor.label, action: 'upload' })
        return reply({ ok: true, file: row })
      }
      case 'gdrive_download': {
        const f = must(await db.from('library_files').select('id,name,mime,provider_file_id,storage_provider').eq('id', uuid(body.fileId)).eq('user_id', owner).maybeSingle())
        if (!f || f.storage_provider !== 'gdrive' || !f.provider_file_id) throw new Fail('File not found.', 404)
        const bytes = await drive.downloadFile(owner, f.provider_file_id)
        let bin = ''; for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192))
        await db.from('file_access_log').insert({ user_id: owner, file_id: f.id, file_name: f.name, actor_id: user.id, actor_label: actor.label, action: 'download' })
        return reply({ name: f.name, mime: f.mime, data: btoa(bin) })
      }
      case 'gdrive_delete': {
        ownerOnly()
        const f = must(await db.from('library_files').select('id,name,provider_file_id,storage_provider').eq('id', uuid(body.fileId)).eq('user_id', owner).maybeSingle())
        if (!f || f.storage_provider !== 'gdrive') throw new Fail('File not found.', 404)
        if (f.provider_file_id) await drive.deleteFile(owner, f.provider_file_id)
        must(await db.from('library_files').delete().eq('id', f.id))
        await db.from('file_access_log').insert({ user_id: owner, file_id: f.id, file_name: f.name, actor_id: user.id, actor_label: actor.label, action: 'delete' })
        return reply({ ok: true })
      }
      case 'set_quota': {
        if (!(await isSuper())) throw new Fail('Only the Primary Super Admin can change quotas.', 403, 'super_admin_only')
        const target = uuid(body.workspace)
        const q = body.quota_bytes === null ? null : Number(body.quota_bytes)
        if (q !== null && (!Number.isFinite(q) || q < 0)) throw new Fail('The quota must be a non-negative number of bytes.')
        must(await db.from('workspace_quotas').upsert({ user_id: target, quota_bytes: q, set_by: user.id, updated_at: new Date().toISOString() }))
        await audit(target, actor, 'quota.set', { category: 'permission', details: { quota_bytes: q } })
        return reply({ ok: true })
      }
      case 'platform_overview': {
        if (!(await isSuper())) throw new Fail('Only the Primary Super Admin can see this.', 403, 'super_admin_only')
        const { data, error: e } = await asUser.rpc('platform_overview')
        if (e) throw new Fail(e.message, 500)
        return reply(data)
      }
      case 'file_permission': {
        ownerOnly()
        must(await db.from('file_agent_permissions').upsert({ user_id: owner, file_id: uuid(body.fileId), agent_id: str(body.agent, 40), can_read: body.can_read !== false }))
        await audit(owner, actor, 'file.permission_changed', { category: 'permission', target: ['library_files', body.fileId] })
        return reply({ ok: true })
      }
      case 'profile_get': {
        const p = must(await db.from('profiles').select('display_name,photo_path,photo_mime,photo_updated_at').eq('user_id', user.id).maybeSingle())
        let photo_url: string | null = null
        if (p?.photo_path) photo_url = (await db.storage.from('avatars').createSignedUrl(p.photo_path, 3600)).data?.signedUrl ?? null
        return reply({ display_name: p?.display_name ?? null, photo_url, email: user.email })
      }
      case 'profile_update': {
        const name = str(body.display_name, 80)
        must(await db.from('profiles').upsert({ user_id: user.id, display_name: name || null, updated_at: new Date().toISOString() }))
        return reply({ ok: true })
      }
      case 'avatar_upload': {
        await rateLimit(`avatar:${user.id}`, 10, 300, 'uploads')
        const raw = String(body.data ?? '').replace(/^data:[^,]*,/, '')
        if (raw.length > 1_500_000) throw new Fail('The image is larger than 1 MB.')
        let bytes: Uint8Array
        try { bytes = Uint8Array.from(atob(raw), c => c.charCodeAt(0)) } catch { throw new Fail('The image data is not valid.') }
        if (bytes.length > 1_048_576) throw new Fail('The image is larger than 1 MB.')
        const mime = sniffImage(bytes)
        if (!mime) throw new Fail('Only PNG, JPEG or WebP images are accepted.')
        const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'
        const path = `${user.id}/avatar-${Date.now()}.${ext}`
        const up = await db.storage.from('avatars').upload(path, bytes, { contentType: mime, upsert: false })
        if (up.error) throw new Fail(`Upload failed: ${up.error.message}`, 500)
        const old = must(await db.from('profiles').select('photo_path').eq('user_id', user.id).maybeSingle())?.photo_path
        must(await db.from('profiles').upsert({ user_id: user.id, photo_path: path, photo_mime: mime, photo_updated_at: new Date().toISOString(), updated_at: new Date().toISOString() }))
        if (old) await db.storage.from('avatars').remove([old])
        return reply({ ok: true, photo_url: (await db.storage.from('avatars').createSignedUrl(path, 3600)).data?.signedUrl ?? null })
      }
      case 'avatar_delete': {
        const old = must(await db.from('profiles').select('photo_path').eq('user_id', user.id).maybeSingle())?.photo_path
        if (old) await db.storage.from('avatars').remove([old])
        await db.from('profiles').update({ photo_path: null, photo_mime: null, photo_updated_at: null }).eq('user_id', user.id)
        return reply({ ok: true })
      }

      // ----- audit & key rotation -----
      case 'audit_list': {
        ownerOnly()
        let q = db.from('audit_logs').select('id,actor_label,category,action,target_type,target_id,details,created_at').eq('user_id', owner).order('created_at', { ascending: false }).limit(Math.min(200, Number(body.limit) || 50))
        if (body.category) q = q.eq('category', str(body.category, 20))
        return reply({ logs: must(await q) })
      }
      case 'rotate_encryption': {
        ownerOnly()
        if (!hasAppKey) throw new Fail('APP_ENCRYPTION_KEY is not configured, so there is nothing to rotate to.', 400)
        let n = 0
        for (const c of must(await db.from('ai_connections').select('provider_id,enc_key').eq('user_id', owner)) ?? [])
          if (c.enc_key && needsRotation(c.enc_key)) { must(await db.from('ai_connections').update({ enc_key: await seal(await open(c.enc_key)) }).eq('user_id', owner).eq('provider_id', c.provider_id)); n++ }
        const s = must(await db.from('server_secrets').select('github_enc,telegram_enc').eq('user_id', owner).maybeSingle())
        const patch: Record<string, string> = {}
        for (const f of ['github_enc', 'telegram_enc'] as const) if (s?.[f] && needsRotation(s[f])) { patch[f] = await seal(await open(s[f])); n++ }
        if (Object.keys(patch).length) must(await db.from('server_secrets').update(patch).eq('user_id', owner))
        await audit(owner, actor, 'encryption.rotated', { category: 'security', details: { re_encrypted: n } })
        return reply({ ok: true, re_encrypted: n })
      }
      default: throw new Fail('Unknown action.', 400, 'unknown_action')
    }
  } catch (e) {
    if (e instanceof Fail) { if (e.status >= 500) console.error('api fail:', e.message); return reply({ error: e.message, code: e.code }, e.status) }
    console.error('api 500:', (e as Error).stack ?? (e as Error).message)
    return reply({ error: `Server error: ${(e as Error).message}`, code: 'server_error' }, 500)
  }
})

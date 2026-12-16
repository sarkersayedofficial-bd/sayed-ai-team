import { createClient } from 'jsr:@supabase/supabase-js@2'
import { db, Fail, must, open, safeUrl, seal, SITE, URL_ } from './base.ts'
import { connections, headers, listModels, PRESETS } from './providers.ts'
import { gh, repoName, token } from './github.ts'
import { mcp, post, runChat } from './agent.ts'
import { decide } from './push.ts'
import { notify, tg, webhook } from './telegram.ts'

const cors = { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const random = () => [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join('')

/** Runs due scheduled tasks. Safe to call by anyone: each due task is claimed once. */
async function runDue() {
  const due = must(await db.from('scheduled_tasks').select('*').eq('enabled', true).lte('next_run_at', new Date().toISOString()).limit(5)) ?? []
  for (const t of due) {
    let next = new Date(t.next_run_at).getTime()
    while (next <= Date.now()) next += t.every_hours * 3600_000
    const claimed = must(await db.from('scheduled_tasks').update({ next_run_at: new Date(next).toISOString(), last_run_at: new Date().toISOString(), last_error: null }).eq('id', t.id).eq('next_run_at', t.next_run_at).select('id').maybeSingle())
    if (!claimed) continue
    try {
      let convId = t.conversation_id
      if (!convId) {
        convId = must(await db.from('conversations').insert({ user_id: t.user_id, kind: 'codespace', title: `⏰ ${t.title}`, agent_id: t.agent_id, created_by: t.user_id }).select('id').single()).id
        await db.from('scheduled_tasks').update({ conversation_id: convId }).eq('id', t.id)
      }
      const [r] = await runChat(t.user_id, convId, { text: t.prompt, sender: 'Scheduler', trusted: false, agent: t.agent_id })
      if (t.send_telegram) await notify(t.user_id, `⏰ ${t.title}\n\n${r.text}`)
    } catch (e) { await db.from('scheduled_tasks').update({ last_error: (e as Error).message }).eq('id', t.id) }
  }
  return due.length
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)
  try {
    // deno-lint-ignore no-explicit-any
    const later = (p: Promise<unknown>) => (globalThis as any).EdgeRuntime.waitUntil(p.catch(e => console.error(e.message)))
    const hook = req.headers.get('x-telegram-bot-api-secret-token')
    const body = await req.json().catch(() => ({}))
    if (hook) { later(webhook(hook, body)); return reply({ ok: true }) }
    if (body.action === 'run_due') { later(runDue()); return reply({ ok: true }) }

    // Everything else needs a logged-in, approved member.
    const auth = req.headers.get('Authorization') ?? ''
    const asUser = createClient(URL_, req.headers.get('apikey') ?? Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } })
    const { data: { user } } = await db.auth.getUser(auth.replace(/^Bearer /i, ''))
    if (!user) throw new Fail('Login required', 401)
    const { data: access, error } = await asUser.rpc('my_access')
    if (error || !access?.owner_id || !access.activated) throw new Fail('Access nei', 403)
    const owner = access.owner_id as string
    const moderator = access.role === 'moderator'
    if (moderator) {
      const stillValid = await asUser.rpc('can_act_for', { owner })
      if (stillValid.data !== true) throw new Fail('Access nei', 403)
    }
    const ownerOnly = () => { if (moderator) throw new Fail('Shudhu workspace owner', 403) }

    switch (body.action) {
      case 'chat': {
        const name = moderator ? String(access.email).split('@')[0] : 'You'
        await runChat(owner, String(body.conversationId), { text: String(body.text ?? '').slice(0, 20000), fileIds: Array.isArray(body.fileIds) ? body.fileIds : [], sender: name, trusted: !moderator, agent: body.agent })
        return reply({ ok: true })
      }
      case 'push': return reply({ message: await decide(owner, String(body.id), body.approve === true) })
      case 'commits': {
        const tok = await token(owner)
        const repo = body.repo ? repoName(body.repo) : null
        const repos = (await gh(tok, '/user/repos?sort=pushed&per_page=50')).map((r: { full_name: string }) => r.full_name)
        const list = repo ?? repos[0]
        const commits = list ? (await gh(tok, `/repos/${list}/commits?per_page=20`)).map((c: any) => ({ sha: c.sha, url: c.html_url, message: c.commit.message.split('\n')[0], author: c.commit.author.name, date: c.commit.author.date })) : [] // deno-lint-ignore no-explicit-any
        return reply({ repos, repo: list, commits })
      }
      case 'connect': {
        ownerOnly()
        const key = String(body.key ?? '').trim()
        const custom = !PRESETS[body.provider]
        let provider = String(body.provider)
        const extra: Record<string, string> = {}
        let models: string[] = []
        if (custom) {
          const type = body.type === 'mcp' ? 'mcp' : 'api'
          const base = safeUrl(String(body.url ?? ''))
          const host = new URL(base).hostname.split('.').slice(-2)[0]
          Object.assign(extra, { type, base, logo: `${new URL(base).origin}/favicon.ico`, name: host })
          if (type === 'mcp') {
            const client = await mcp(base, key)
            extra.name = client.info?.serverInfo?.name ?? host
          } else models = await listModels('custom', base, key)
          provider = `${type}-${host}`.replace(/[^a-z0-9-]/gi, '').toLowerCase().slice(0, 40)
          extra.mention = host.replace(/[^a-z0-9-]/gi, '').toLowerCase()
        } else {
          if (!key) throw new Fail('API key dao')
          models = await listModels(provider, PRESETS[provider].base, key)
        }
        must(await db.from('ai_connections').upsert({ user_id: owner, provider_id: provider, enc_key: key ? await seal(key) : '', key_hint: key ? `…${key.slice(-4)}` : '', extra, models, models_at: new Date().toISOString(), status: 'connected', last_tested_at: new Date().toISOString(), last_error: null }))
        return reply({ ok: true, models: models.length })
      }
      case 'credit': {
        ownerOnly()
        const c = (await connections(owner)).find(c => c.provider_id === 'openrouter')
        if (!c) return reply({})
        const res = await fetch(`${PRESETS.openrouter.base}/key`, { headers: headers('openrouter', await open(c.enc_key)) })
        return reply(res.ok ? (await res.json()).data : {})
      }
      case 'github_connect': {
        ownerOnly()
        const tok = String(body.token ?? '').trim()
        const me = await gh(tok, '/user')
        must(await db.from('server_secrets').upsert({ user_id: owner, github_enc: await seal(tok) }))
        must(await db.from('app_settings').upsert({ user_id: owner, github_login: me.login }))
        return reply({ login: me.login })
      }
      case 'telegram_connect': {
        ownerOnly()
        const tok = String(body.token ?? '').trim()
        if (!/^\d+:[\w-]+$/.test(tok)) throw new Fail('BotFather token thik na')
        const me = await tg(tok, 'getMe', {})
        const secret = random(), code = random().slice(0, 10)
        must(await db.from('server_secrets').upsert({ user_id: owner, telegram_enc: await seal(tok), telegram_secret: secret, link_code: code, telegram_admin: null, telegram_chats: [] }))
        await tg(tok, 'setWebhook', { url: `${SITE}/api/telegram/webhook`, secret_token: secret, allowed_updates: ['message', 'callback_query'] })
        must(await db.from('app_settings').upsert({ user_id: owner, telegram_bot: me.username }))
        return reply({ bot: me.username, code })
      }
      case 'telegram_code': {
        ownerOnly()
        const code = random().slice(0, 10)
        must(await db.from('server_secrets').update({ link_code: code }).eq('user_id', owner))
        return reply({ code })
      }
      case 'note': {
        const conv = must(await db.from('conversations').select('id,project_id').eq('id', String(body.conversationId)).eq('user_id', owner).maybeSingle())
        if (!conv) throw new Fail('Not found', 404)
        await post(owner, conv, 'manager', 'System', `Project status: ${String(body.status).slice(0, 20)}`)
        return reply({ ok: true })
      }
      default: throw new Fail('Unknown action')
    }
  } catch (e) {
    return reply({ error: (e as Error).message }, e instanceof Fail ? e.status : 500)
  }
})

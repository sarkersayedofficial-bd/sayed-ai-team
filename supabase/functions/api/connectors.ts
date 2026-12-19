import { audit, db, Fail, must, open, seal, SITE } from './base.ts'
import { decidePermission, type PermRow } from './pure.ts'
import { connections, mentionOf, PROVIDER_INFO } from './providers.ts'
import * as drive from './gdrive.ts'
import { AI_NAMES, AI_NOTES, CATALOG, catalogEntry, type Entry } from './catalog.ts'

/**
 * Connectors are CUSTOM integrations: Sayvonex holds the credential on the server and hands the AI a tool,
 * which works with any model that supports tool use. None of them are native ChatGPT/Claude/Gemini connectors.
 * Access per AI is stored in integration_permissions, so it is enforced the same way everywhere.
 */
/** Every connector Sayvonex can actually run (builtin code or an official remote MCP server). */
export const CONNECTORS = CATALOG.filter(e => e.impl !== 'none').map(e => e.id)
type ConnectorId = string
const isConnector = (c: string) => CONNECTORS.includes(c)
/** Key used in integration_permissions.provider for a connector. */
export const permKey = (e: Entry) => e.impl === 'mcp' ? `mcp-${e.id}` : e.id
const permKeys = () => CATALOG.filter(e => e.impl !== 'none').map(permKey)

const COLS = 'id,subject_kind,subject_id,provider,tool,resource,action,allowed,created_at'
type Row = PermRow & { id: string; created_at: string }

/** Which actions "connected" grants. Writes are proposals only: every push still waits for the owner's approval. */
const grantsOf = (e: Entry): ('read' | 'write')[] => e.id === 'github' ? ['read', 'write'] : ['read']

export async function accounts(owner: string) {
  const secrets = must(await db.from('server_secrets').select('github_enc,telegram_enc,telegram_admin').eq('user_id', owner).maybeSingle())
  const settings = must(await db.from('app_settings').select('github_login,telegram_bot,github_agents').eq('user_id', owner).maybeSingle())
  const d = (await drive.status(owner).catch(() => ({ configured: drive.driveConfigured(), connected: false }))) as { configured: boolean; connected: boolean; email?: string; error?: string }
  return {
    github: { connected: !!secrets?.github_enc, login: settings?.github_login ?? null, oauth: githubOauthConfigured() },
    gdrive: { connected: !!d.connected, configured: !!d.configured, email: d.email ?? null, error: d.error ?? null, redirect_uri: drive.REDIRECT() },
    telegram: { connected: !!secrets?.telegram_enc, linked: !!secrets?.telegram_admin, bot: settings?.telegram_bot ?? null },
    legacyGithub: (settings?.github_agents ?? []) as string[],
    mcp: Object.fromEntries((await connections(owner)).filter(x => x.extra.catalog).map(x => [x.extra.catalog!, { connected: true, error: x.status === 'error' ? (x.last_error ?? 'Needs attention') : null, since: (x as { created_at?: string }).created_at ?? null }])) as Record<string, { connected: boolean; error: string | null; since: string | null }>,
  }
}

export const githubOauthConfigured = () => (Deno.env.get('GITHUB_CLIENT_ID') ?? '').length > 5 && (Deno.env.get('GITHUB_CLIENT_SECRET') ?? '').length > 10

function enabled(rows: Row[], legacy: string[], agent: string, e: Entry): { on: boolean; since: string | null } {
  const key = permKey(e)
  const mine = rows.filter(r => r.provider === key && r.subject_kind === 'agent' && r.subject_id === agent)
  if (e.id === 'telegram') return { on: !rows.some(r => r.provider === 'telegram' && !r.allowed && (r.subject_kind === 'workspace' || (r.subject_kind === 'agent' && (r.subject_id === agent || r.subject_id === '*')))), since: null }
  const all = e.id === 'github' && legacy.includes(agent) ? [...rows, { subject_kind: 'agent', subject_id: agent, provider: 'github', tool: '*', resource: '*', action: 'read', allowed: true } as Row] : rows
  const on = decidePermission(all, { agent, provider: key, action: 'read' }).allowed
  return { on, since: mine.filter(r => r.allowed && r.action === 'read').map(r => r.created_at).sort()[0] ?? null }
}

export async function overview(owner: string) {
  const conns = (await connections(owner)).filter(c => c.extra.type !== 'mcp')
  const rows = (must(await db.from('integration_permissions').select(COLS).eq('user_id', owner).in('provider', permKeys())) ?? []) as Row[]
  const acc = await accounts(owner)
  const runnable = CATALOG.filter(e => e.impl !== 'none')
  const ais = conns.map(c => {
    const mention = mentionOf(c)
    const info = PROVIDER_INFO[c.provider_id]
    const links = Object.fromEntries(runnable.map(e => [e.id, enabled(rows, acc.legacyGithub, mention, e)]))
    return { provider: c.provider_id, mention, name: c.extra?.name ?? info?.name ?? c.provider_id, tools: !!info?.capabilities?.includes('tools'), links }
  })
  const { legacyGithub: _l, ...accountInfo } = acc
  // The mcp url is server-side only; the browser just needs to know how to authenticate.
  const catalog = CATALOG.map(e => ({ id: e.id, name: e.name, category: e.category, desc: e.desc, logo: e.logo, impl: e.impl, native: e.native ?? {}, mcp: e.mcp ? { auth: e.mcp.auth, docs: e.mcp.docs, tokenHelp: e.mcp.tokenHelp ?? null } : null }))
  return { ais, accounts: accountInfo, catalog, ai_names: AI_NAMES, ai_notes: AI_NOTES }
}

async function guard(owner: string, agent: string, id: string) {
  if (!isConnector(id)) throw new Fail('That connector cannot be run by Sayvonex.', 400)
  const conns = (await connections(owner)).filter(x => x.extra.type !== 'mcp')
  const conn = conns.find(x => mentionOf(x) === agent)
  if (!conn) throw new Fail('That AI is not connected. Connect it in the AI Store first.', 400)
  if (!PROVIDER_INFO[conn.provider_id]?.capabilities?.includes('tools')) throw new Fail(`${PROVIDER_INFO[conn.provider_id]?.name ?? 'This AI'} cannot call tools, so connectors are not available for it.`, 400, 'no_tools')
  return catalogEntry(id)!
}

export async function enable(owner: string, actor: { id: string | null; label: string }, agent: string, connector: string) {
  const e = await guard(owner, agent, connector)
  const acc = await accounts(owner)
  const authed = e.impl === 'mcp' ? !!acc.mcp[e.id]?.connected : (acc as unknown as Record<string, { connected: boolean }>)[e.id]?.connected
  if (!authed) throw new Fail(`${e.name} is not authenticated yet.`, 409, 'needs_auth')
  if (e.id === 'telegram') {
    await db.from('integration_permissions').delete().eq('user_id', owner).eq('provider', 'telegram').eq('subject_kind', 'agent').eq('subject_id', agent).eq('allowed', false)
  } else {
    for (const action of grantsOf(e)) must(await db.from('integration_permissions').upsert({ user_id: owner, subject_kind: 'agent', subject_id: agent, provider: permKey(e), tool: '*', resource: '*', action, allowed: true, created_by: actor.id }, { onConflict: 'user_id,subject_kind,subject_id,provider,tool,resource,action' }))
  }
  await audit(owner, actor, 'connector.enabled', { category: 'permission', details: { agent, connector: e.id } })
}

export async function disable(owner: string, actor: { id: string | null; label: string }, agent: string, connector: string) {
  const e = catalogEntry(connector)
  if (!e || e.impl === 'none') throw new Fail('Unknown connector.', 400)
  const key = permKey(e)
  if (e.id === 'telegram') {
    must(await db.from('integration_permissions').upsert({ user_id: owner, subject_kind: 'agent', subject_id: agent, provider: 'telegram', tool: '*', resource: '*', action: 'execute', allowed: false, created_by: actor.id }, { onConflict: 'user_id,subject_kind,subject_id,provider,tool,resource,action' }))
  } else {
    // Removes read AND any write/execute grants this AI had on the connector.
    must(await db.from('integration_permissions').delete().eq('user_id', owner).eq('provider', key).eq('subject_kind', 'agent').eq('subject_id', agent))
    if (e.id === 'github') {
      const s = must(await db.from('app_settings').select('github_agents').eq('user_id', owner).maybeSingle())
      if (s?.github_agents?.includes(agent)) must(await db.from('app_settings').update({ github_agents: s.github_agents.filter((a: string) => a !== agent) }).eq('user_id', owner))
    }
  }
  await audit(owner, actor, 'connector.disabled', { category: 'permission', details: { agent, connector: e.id } })
  const rows = (must(await db.from('integration_permissions').select(COLS).eq('user_id', owner).in('provider', permKeys())) ?? []) as Row[]
  const legacy = (must(await db.from('app_settings').select('github_agents').eq('user_id', owner).maybeSingle())?.github_agents ?? []) as string[]
  const names = (await connections(owner)).filter(x => x.extra.type !== 'mcp').map(mentionOf)
  return { remaining: names.filter(n => enabled(rows, legacy, n, e).on).length }
}

/** Stores the credential for an MCP connector from the catalog (the caller has already tested it against the server). */
export async function saveMcp(owner: string, actor: { id: string | null; label: string }, e: Entry, token: string, serverName: string | null) {
  if (e.impl !== 'mcp' || !e.mcp) throw new Fail('This connector has no MCP server.', 400)
  const provider = permKey(e)
  must(await db.from('ai_connections').upsert({ user_id: owner, provider_id: provider, enc_key: token ? await seal(token) : '', key_hint: token ? `…${token.slice(-4)}` : '', extra: { type: 'mcp', base: e.mcp.url, name: e.name, mention: e.id, catalog: e.id, server: serverName }, models: [], models_at: new Date().toISOString(), status: 'connected', last_tested_at: new Date().toISOString(), last_error: null }))
  await audit(owner, actor, 'connector.account_connected', { category: 'security', details: { connector: e.id } })
}

/** Removes the stored credential and every AI's grant for an MCP connector. */
export async function removeMcp(owner: string, actor: { id: string | null; label: string }, e: Entry) {
  const provider = permKey(e)
  must(await db.from('ai_connections').delete().eq('user_id', owner).eq('provider_id', provider))
  must(await db.from('integration_permissions').delete().eq('user_id', owner).eq('provider', provider))
  await db.from('integration_status').delete().eq('user_id', owner).eq('provider', provider)
  await audit(owner, actor, 'connector.account_disconnected', { category: 'security', details: { connector: e.id } })
}

/** Telegram: names of AIs the owner switched off for Telegram. */
export async function telegramBlocked(owner: string): Promise<string[]> {
  const rows = (must(await db.from('integration_permissions').select('subject_kind,subject_id,allowed').eq('user_id', owner).eq('provider', 'telegram').eq('allowed', false)) ?? []) as { subject_kind: string; subject_id: string }[]
  return rows.filter(r => r.subject_kind === 'agent').map(r => r.subject_id)
}

// ---------- GitHub OAuth (optional: needs GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET) ----------
const GH_SITE = () => `${SITE}/`
export async function githubOauthUrl(owner: string) {
  if (!githubOauthConfigured()) throw new Fail('GitHub sign-in is not set up. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET, or connect with a token instead.', 503, 'github_oauth_not_configured')
  const state = `gh.${await seal(JSON.stringify({ owner, exp: Date.now() + 10 * 60_000, n: crypto.randomUUID() }))}`
  const q = new URLSearchParams({ client_id: Deno.env.get('GITHUB_CLIENT_ID')!, redirect_uri: GH_SITE(), scope: 'repo', state, allow_signup: 'false' })
  return `https://github.com/login/oauth/authorize?${q}`
}

/** Exchanges the code for a token on the server. The token is sealed and never reaches the browser. */
export async function githubOauthExchange(owner: string, code: string, state: string) {
  if (!state.startsWith('gh.')) throw new Fail('Invalid sign-in state.', 400)
  let st: { owner: string; exp: number }
  try { st = JSON.parse(await open(state.slice(3))) } catch { throw new Fail('Invalid sign-in state.', 400) }
  if (st.owner !== owner || st.exp < Date.now()) throw new Fail('This GitHub sign-in expired. Please try again.', 400)
  let res: Response
  try {
    res = await fetch('https://github.com/login/oauth/access_token', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify({ client_id: Deno.env.get('GITHUB_CLIENT_ID'), client_secret: Deno.env.get('GITHUB_CLIENT_SECRET'), code, redirect_uri: GH_SITE() }), redirect: 'manual' })
  } catch (e) { throw new Fail(`Could not reach GitHub: ${(e as Error).message}`, 502, 'network') }
  const j = await res.json().catch(() => ({}))
  if (!j.access_token) throw new Fail(`GitHub sign-in failed: ${j.error_description ?? j.error ?? 'no token returned'}`, 400)
  const me = await (await fetch('https://api.github.com/user', { headers: { authorization: `Bearer ${j.access_token}`, accept: 'application/vnd.github+json', 'user-agent': 'Sayvonex' } })).json()
  if (!me?.login) throw new Fail('GitHub did not return an account for this sign-in.', 400)
  must(await db.from('server_secrets').upsert({ user_id: owner, github_enc: await seal(j.access_token) }))
  must(await db.from('app_settings').upsert({ user_id: owner, github_login: me.login }))
  await audit(owner, { label: 'admin' }, 'github.connected', { category: 'security', details: { login: me.login, via: 'oauth' } })
  return { login: me.login as string }
}

import { audit, db, Fail, must, open, seal, SITE } from './base.ts'
import { decidePermission, type PermRow } from './pure.ts'
import { connections, mentionOf, PROVIDER_INFO } from './providers.ts'
import * as drive from './gdrive.ts'

/**
 * Connectors are CUSTOM integrations: Sayvonex holds the credential on the server and hands the AI a tool,
 * which works with any model that supports tool use. None of them are native ChatGPT/Claude/Gemini connectors.
 * Access per AI is stored in integration_permissions, so it is enforced the same way everywhere.
 */
export const CONNECTORS = ['github', 'gdrive', 'telegram'] as const
export type ConnectorId = typeof CONNECTORS[number]
const isConnector = (c: string): c is ConnectorId => (CONNECTORS as readonly string[]).includes(c)

const COLS = 'id,subject_kind,subject_id,provider,tool,resource,action,allowed,created_at'
type Row = PermRow & { id: string; created_at: string }

/** Which actions "connected" grants. Writes are proposals only: every push still waits for the owner's approval. */
const GRANTS: Record<'github' | 'gdrive', ('read' | 'write')[]> = { github: ['read', 'write'], gdrive: ['read'] }

export async function accounts(owner: string) {
  const secrets = must(await db.from('server_secrets').select('github_enc,telegram_enc,telegram_admin').eq('user_id', owner).maybeSingle())
  const settings = must(await db.from('app_settings').select('github_login,telegram_bot,github_agents').eq('user_id', owner).maybeSingle())
  const d = (await drive.status(owner).catch(() => ({ configured: drive.driveConfigured(), connected: false }))) as { configured: boolean; connected: boolean; email?: string; error?: string }
  return {
    github: { connected: !!secrets?.github_enc, login: settings?.github_login ?? null, oauth: githubOauthConfigured() },
    gdrive: { connected: !!d.connected, configured: !!d.configured, email: d.email ?? null, error: d.error ?? null, redirect_uri: drive.REDIRECT() },
    telegram: { connected: !!secrets?.telegram_enc, linked: !!secrets?.telegram_admin, bot: settings?.telegram_bot ?? null },
    legacyGithub: (settings?.github_agents ?? []) as string[],
  }
}

export const githubOauthConfigured = () => (Deno.env.get('GITHUB_CLIENT_ID') ?? '').length > 5 && (Deno.env.get('GITHUB_CLIENT_SECRET') ?? '').length > 10

function enabled(rows: Row[], legacy: string[], agent: string, c: ConnectorId): { on: boolean; since: string | null } {
  const mine = rows.filter(r => r.provider === c && r.subject_kind === 'agent' && r.subject_id === agent)
  if (c === 'telegram') return { on: !rows.some(r => r.provider === 'telegram' && !r.allowed && (r.subject_kind === 'workspace' || (r.subject_kind === 'agent' && (r.subject_id === agent || r.subject_id === '*')))), since: null }
  const all = c === 'github' && legacy.includes(agent) ? [...rows, { subject_kind: 'agent', subject_id: agent, provider: 'github', tool: '*', resource: '*', action: 'read', allowed: true } as Row] : rows
  const on = decidePermission(all, { agent, provider: c, action: 'read' }).allowed
  return { on, since: mine.filter(r => r.allowed && r.action === 'read').map(r => r.created_at).sort()[0] ?? null }
}

export async function overview(owner: string) {
  const conns = (await connections(owner)).filter(c => c.extra.type !== 'mcp')
  const rows = (must(await db.from('integration_permissions').select(COLS).eq('user_id', owner).in('provider', [...CONNECTORS])) ?? []) as Row[]
  const acc = await accounts(owner)
  const ais = conns.map(c => {
    const mention = mentionOf(c)
    const info = PROVIDER_INFO[c.provider_id]
    const links = Object.fromEntries(CONNECTORS.map(k => [k, enabled(rows, acc.legacyGithub, mention, k)]))
    return { provider: c.provider_id, mention, name: c.extra?.name ?? info?.name ?? c.provider_id, tools: !!info?.capabilities?.includes('tools'), links }
  })
  const { legacyGithub: _l, ...accountInfo } = acc
  return { ais, accounts: accountInfo }
}

async function guard(owner: string, agent: string, c: string) {
  if (!isConnector(c)) throw new Fail('Unknown connector.', 400)
  const conns = (await connections(owner)).filter(x => x.extra.type !== 'mcp')
  const conn = conns.find(x => mentionOf(x) === agent)
  if (!conn) throw new Fail('That AI is not connected. Connect it in the AI Store first.', 400)
  if (!PROVIDER_INFO[conn.provider_id]?.capabilities?.includes('tools')) throw new Fail(`${PROVIDER_INFO[conn.provider_id]?.name ?? 'This AI'} cannot call tools, so connectors are not available for it.`, 400, 'no_tools')
  return c as ConnectorId
}

export async function enable(owner: string, actor: { id: string | null; label: string }, agent: string, connector: string) {
  const c = await guard(owner, agent, connector)
  const acc = await accounts(owner)
  if (!acc[c].connected) throw new Fail(`${c === 'gdrive' ? 'Google Drive' : c === 'github' ? 'GitHub' : 'Telegram'} is not authenticated yet.`, 409, 'needs_auth')
  if (c === 'telegram') {
    await db.from('integration_permissions').delete().eq('user_id', owner).eq('provider', 'telegram').eq('subject_kind', 'agent').eq('subject_id', agent).eq('allowed', false)
  } else {
    for (const action of GRANTS[c]) must(await db.from('integration_permissions').upsert({ user_id: owner, subject_kind: 'agent', subject_id: agent, provider: c, tool: '*', resource: '*', action, allowed: true, created_by: actor.id }, { onConflict: 'user_id,subject_kind,subject_id,provider,tool,resource,action' }))
  }
  await audit(owner, actor, 'connector.enabled', { category: 'permission', details: { agent, connector: c } })
}

export async function disable(owner: string, actor: { id: string | null; label: string }, agent: string, connector: string) {
  if (!isConnector(connector)) throw new Fail('Unknown connector.', 400)
  if (connector === 'telegram') {
    must(await db.from('integration_permissions').upsert({ user_id: owner, subject_kind: 'agent', subject_id: agent, provider: 'telegram', tool: '*', resource: '*', action: 'execute', allowed: false, created_by: actor.id }, { onConflict: 'user_id,subject_kind,subject_id,provider,tool,resource,action' }))
  } else {
    must(await db.from('integration_permissions').delete().eq('user_id', owner).eq('provider', connector).eq('subject_kind', 'agent').eq('subject_id', agent))
    if (connector === 'github') { // the older allow-list counts as a grant too
      const s = must(await db.from('app_settings').select('github_agents').eq('user_id', owner).maybeSingle())
      if (s?.github_agents?.includes(agent)) must(await db.from('app_settings').update({ github_agents: s.github_agents.filter((a: string) => a !== agent) }).eq('user_id', owner))
    }
  }
  await audit(owner, actor, 'connector.disabled', { category: 'permission', details: { agent, connector } })
  const rows = (must(await db.from('integration_permissions').select(COLS).eq('user_id', owner).in('provider', [...CONNECTORS])) ?? []) as Row[]
  const legacy = (must(await db.from('app_settings').select('github_agents').eq('user_id', owner).maybeSingle())?.github_agents ?? []) as string[]
  const names = (await connections(owner)).filter(x => x.extra.type !== 'mcp').map(mentionOf)
  return { remaining: names.filter(n => enabled(rows, legacy, n, connector).on).length }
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

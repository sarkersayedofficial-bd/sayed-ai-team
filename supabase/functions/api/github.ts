import { db, Fail, must, open } from './base.ts'
import { checkRepoPath } from './pure.ts'

export async function token(owner: string) {
  const row = must(await db.from('server_secrets').select('github_enc').eq('user_id', owner).maybeSingle())
  if (!row?.github_enc) throw new Fail('GitHub is not connected for this workspace.', 400, 'github_not_connected')
  return open(row.github_enc)
}

const scopesSeen = new Map<string, string>()
export const lastScopes = (tok: string) => scopesSeen.get(tok.slice(-8)) ?? ''

export async function gh(tok: string, path: string, init: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    method: init.method ?? 'GET', body: init.body ? JSON.stringify(init.body) : undefined,
    headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json', 'User-Agent': 'sayed-ai-team', 'X-GitHub-Api-Version': '2022-11-28' },
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) {
    const hint = res.status === 401 ? ' The token is invalid or expired; reconnect GitHub.' : res.status === 403 ? ' The token lacks permission, or the rate limit was reached.' : res.status === 404 ? ' Not found, or the token cannot see it.' : ''
    throw new Fail(`GitHub ${res.status}: ${json.message ?? 'request failed'}.${hint}`, res.status === 401 ? 401 : 502, 'github')
  }
  scopesSeen.set(tok.slice(-8), res.headers.get('x-oauth-scopes') ?? '')
  return json
}

export const repoName = (r: unknown) => {
  const s = String(r ?? '').replace(/^https:\/\/github\.com\//, '').replace(/(\.git)?\/?$/, '')
  if (!/^[\w.-]+\/[\w.-]+$/.test(s)) throw new Fail('Use the repository format "owner/name".')
  return s
}
export const filePath = (p: unknown) => {
  const raw = String(p ?? '')
  if (!raw) return ''
  if (raw.startsWith('/') || raw.split('/').includes('..')) throw new Fail('That path is not allowed.')
  return raw.split('/').map(encodeURIComponent).join('/')
}

type Push = { id: string; repo: string; message: string; mode: string; files: { path: string; content: string }[] }

/** One commit with every file, on a new branch or the default branch. Never force-pushes. */
export async function publish(tok: string, p: Push) {
  const repo = repoName(p.repo)
  const { default_branch } = await gh(tok, `/repos/${repo}`)
  const head = (await gh(tok, `/repos/${repo}/git/ref/heads/${default_branch}`)).object.sha
  const base = (await gh(tok, `/repos/${repo}/git/commits/${head}`)).tree.sha
  const tree = await gh(tok, `/repos/${repo}/git/trees`, { method: 'POST', body: { base_tree: base, tree: p.files.map(f => ({ path: f.path, mode: '100644', type: 'blob', content: f.content })) } })
  const commit = await gh(tok, `/repos/${repo}/git/commits`, { method: 'POST', body: { message: p.message, tree: tree.sha, parents: [head] } })
  // Re-validate at the moment of publishing, whatever was stored.
  for (const f of p.files) { const c = checkRepoPath(f.path); if (!c.ok) throw new Fail(c.reason, 400, 'invalid_push') }
  let branch = p.mode === 'main' ? default_branch : `ai/${p.id.slice(0, 8)}`
  if (p.mode === 'main') await gh(tok, `/repos/${repo}/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: commit.sha, force: false } })
  else {
    const exists = await gh(tok, `/repos/${repo}/git/ref/heads/${branch}`).then(() => true).catch(() => false)
    if (exists) branch = `${branch}-${Date.now().toString(36)}`
    await gh(tok, `/repos/${repo}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${branch}`, sha: commit.sha } })
  }
  return { sha: commit.sha, branch, url: `https://github.com/${repo}/commit/${commit.sha}` }
}

/** Connection details for the GitHub page: who is connected and what the token may do. */
export async function githubStatus(owner: string) {
  const row = must(await db.from('server_secrets').select('github_enc').eq('user_id', owner).maybeSingle())
  if (!row?.github_enc) return { connected: false }
  const tok = await open(row.github_enc)
  try {
    const me = await gh(tok, '/user')
    return { connected: true, login: me.login, avatar: me.avatar_url, profile: me.html_url, scopes: lastScopes(tok).split(',').map((x: string) => x.trim()).filter(Boolean), health: 'ok' as const }
  } catch (e) { return { connected: true, health: 'error' as const, error: (e as Error).message } }
}
export async function githubRepo(owner: string, repoInput: unknown) {
  const tok = await token(owner)
  const repo = repoName(repoInput)
  const [info, branches, commits] = await Promise.all([gh(tok, `/repos/${repo}`), gh(tok, `/repos/${repo}/branches?per_page=30`), gh(tok, `/repos/${repo}/commits?per_page=15`)])
  return {
    repo, private: info.private, default_branch: info.default_branch, permissions: info.permissions ?? null, url: info.html_url, pushed_at: info.pushed_at,
    branches: branches.map((b: { name: string }) => b.name),
    commits: commits.map((c: { sha: string; html_url: string; commit: { message: string; author: { name: string; date: string } } }) => ({ sha: c.sha, url: c.html_url, message: c.commit.message.split('\n')[0], author: c.commit.author.name, date: c.commit.author.date })),
  }
}

import { db, Fail, must, open } from './base.ts'

export async function token(owner: string) {
  const row = must(await db.from('server_secrets').select('github_enc').eq('user_id', owner).maybeSingle())
  if (!row?.github_enc) throw new Fail('GitHub connect kora nei')
  return open(row.github_enc)
}

export async function gh(tok: string, path: string, init: { method?: string; body?: unknown } = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    method: init.method ?? 'GET', body: init.body ? JSON.stringify(init.body) : undefined,
    headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json', 'User-Agent': 'sayed-ai-team', 'X-GitHub-Api-Version': '2022-11-28' },
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Fail(`GitHub ${res.status}: ${json.message ?? ''}`)
  return json
}

export const repoName = (r: unknown) => {
  const s = String(r ?? '').replace(/^https:\/\/github\.com\//, '').replace(/(\.git)?\/?$/, '')
  if (!/^[\w.-]+\/[\w.-]+$/.test(s)) throw new Fail('Repo "owner/name" format-e dao')
  return s
}
export const filePath = (p: unknown) => {
  const s = String(p ?? '')
  if (s.startsWith('/') || s.split('/').includes('..')) throw new Fail('Bad path')
  return s.split('/').map(encodeURIComponent).join('/')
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
  const branch = p.mode === 'main' ? default_branch : `ai/${p.id.slice(0, 8)}`
  if (p.mode === 'main') await gh(tok, `/repos/${repo}/git/refs/heads/${branch}`, { method: 'PATCH', body: { sha: commit.sha, force: false } })
  else await gh(tok, `/repos/${repo}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${branch}`, sha: commit.sha } })
  return { sha: commit.sha, branch, url: `https://github.com/${repo}/commit/${commit.sha}` }
}

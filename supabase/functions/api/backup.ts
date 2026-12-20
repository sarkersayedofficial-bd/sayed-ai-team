import { db, Fail, must, seal } from './base.ts'
import { gh, token } from './github.ts'

/**
 * Daily encrypted backup of the workspace database into a PRIVATE GitHub repository.
 *  - The code repository is public, so backups never go there. A separate private repo is created if it does not exist,
 *    and nothing is written unless GitHub confirms that repo is private.
 *  - Every file is sealed with APP_ENCRYPTION_KEY before upload. Without that key a backup cannot be read, so keep a copy of it.
 *  - Files live under latest/ and are overwritten each run; git history keeps the earlier versions.
 * Not included: Storage files (the library bucket) and Supabase Auth passwords. See scripts/restore-backup.ts.
 */
export const BACKUP_REPO = 'sayvonex-backups'
const TABLES = [
  'app_owner', 'app_settings', 'app_users', 'profiles', 'workspaces', 'workspace_members', 'workspace_quotas', 'workspace_budgets', 'invitations',
  'ai_connections', 'ai_roles', 'ai_role_assignments', 'agent_memories', 'conversations', 'ai_chat_messages', 'conversation_summaries',
  'ai_tasks', 'ai_runs', 'ai_run_steps', 'ai_usage_log', 'approvals', 'push_requests', 'integration_permissions', 'integration_status',
  'library_files', 'file_agent_permissions', 'scheduled_tasks', 'server_secrets', 'storage_providers', 'storage_credentials', 'audit_logs',
]
const MAX_FILE = 20_000_000

const b64 = (s: string) => { let bin = ''; const b = new TextEncoder().encode(s); for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(bin) }

async function readAll(table: string) {
  const rows: unknown[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select('*').range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    rows.push(...(data ?? []))
    if (!data || data.length < 1000) break
  }
  return rows
}

async function put(tok: string, repo: string, path: string, content: string, message: string) {
  let sha: string | undefined
  try { sha = (await gh(tok, `/repos/${repo}/contents/${path}`)).sha } catch { /* new file */ }
  await gh(tok, `/repos/${repo}/contents/${path}`, { method: 'PUT', body: { message, content: b64(content), sha } })
}

async function ensurePrivateRepo(tok: string, login: string) {
  const full = `${login}/${BACKUP_REPO}`
  let info: { private?: boolean } | null = null
  try { info = await gh(tok, `/repos/${full}`) } catch { info = null }
  if (!info) {
    await gh(tok, '/user/repos', { method: 'POST', body: { name: BACKUP_REPO, private: true, auto_init: true, description: 'Encrypted Sayvonex backups. Do not make this repository public.' } })
    info = await gh(tok, `/repos/${full}`)
  }
  if (info?.private !== true) throw new Fail(`The repository ${full} is not private, so no backup was written. Make it private or delete it, then run the backup again.`, 400, 'repo_public')
  return full
}

export async function runBackup(owner: string) {
  const started = new Date().toISOString()
  await db.from('backup_state').upsert({ user_id: owner, last_attempt_at: started })
  try {
    const tok = await token(owner)
    const login = must(await db.from('app_settings').select('github_login').eq('user_id', owner).maybeSingle())?.github_login
    if (!login) throw new Fail('GitHub is not connected. Connect it in Plugins first.', 400, 'github_not_connected')
    const repo = await ensurePrivateRepo(tok, login)
    const day = started.slice(0, 10)
    let files = 0, bytes = 0
    const manifest: Record<string, number> = {}
    for (const table of TABLES) {
      const rows = await readAll(table).catch(e => { if (/does not exist|schema cache/.test((e as Error).message)) return null; throw e })
      if (!rows) continue
      manifest[table] = rows.length
      const sealed = await seal(JSON.stringify(rows))
      if (sealed.length > MAX_FILE) { manifest[table] = -1; continue } // too big for the GitHub contents API; reported in the manifest
      await put(tok, repo, `latest/${table}.json.enc`, sealed, `backup ${day}: ${table}`)
      files++; bytes += sealed.length
    }
    // Auth users (ids, emails, dates). Passwords are not readable and stay in Supabase Auth.
    const users: unknown[] = []
    for (let page = 1; page < 20; page++) {
      const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 })
      if (error) throw new Error(`auth users: ${error.message}`)
      users.push(...data.users.map(u => ({ id: u.id, email: u.email, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at })))
      if (data.users.length < 200) break
    }
    await put(tok, repo, 'latest/auth_users.json.enc', await seal(JSON.stringify(users)), `backup ${day}: auth users`)
    files++; manifest.auth_users = users.length
    await put(tok, repo, 'latest/manifest.json', JSON.stringify({ at: started, rows: manifest, note: 'Row counts only. Data files are encrypted with APP_ENCRYPTION_KEY.' }, null, 2), `backup ${day}: manifest`)
    await db.from('backup_state').upsert({ user_id: owner, repo, last_ok_at: new Date().toISOString(), last_error: null, files, bytes })
    return { repo, files, bytes }
  } catch (e) {
    await db.from('backup_state').upsert({ user_id: owner, last_error: (e as Error).message.slice(0, 500) })
    throw e
  }
}

export async function backupStatus(owner: string) {
  const s = must(await db.from('backup_state').select('*').eq('user_id', owner).maybeSingle())
  const gh_ = !!must(await db.from('server_secrets').select('github_enc').eq('user_id', owner).maybeSingle())?.github_enc
  return { github_connected: gh_, repo: s?.repo ?? null, last_ok_at: s?.last_ok_at ?? null, last_attempt_at: s?.last_attempt_at ?? null, last_error: s?.last_error ?? null, files: s?.files ?? 0, bytes: s?.bytes ?? 0 }
}

/** Called by the 15-minute scheduler: backs up once a day (retries after 6 hours when a run failed). */
export async function backupIfDue() {
  const owners = (must(await db.from('server_secrets').select('user_id').not('github_enc', 'is', null)) ?? []) as { user_id: string }[]
  for (const { user_id } of owners) {
    const s = must(await db.from('backup_state').select('last_ok_at,last_attempt_at').eq('user_id', user_id).maybeSingle())
    const ok = s?.last_ok_at ? Date.now() - new Date(s.last_ok_at).getTime() : Infinity
    const tried = s?.last_attempt_at ? Date.now() - new Date(s.last_attempt_at).getTime() : Infinity
    if (ok < 24 * 3600_000 || tried < 6 * 3600_000) continue
    try { await runBackup(user_id) } catch (e) { console.error('backup', (e as Error).message) }
  }
}

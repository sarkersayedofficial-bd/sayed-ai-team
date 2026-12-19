import { audit, db, Fail, must, open, seal, SITE } from './base.ts'

/** Google Drive per-user connection. Uses the narrow drive.file scope: the app can only see files it created itself. */
const CLIENT_ID = () => Deno.env.get('GOOGLE_CLIENT_ID') ?? ''
const CLIENT_SECRET = () => Deno.env.get('GOOGLE_CLIENT_SECRET') ?? ''
export const driveConfigured = () => CLIENT_ID().length > 10 && CLIENT_SECRET().length > 10
export const REDIRECT = () => `${SITE}/`
const SCOPES = 'openid email https://www.googleapis.com/auth/drive.file'
const FOLDER = 'Sayed AI Team'
const rand = () => [...crypto.getRandomValues(new Uint8Array(18))].map(b => b.toString(16).padStart(2, '0')).join('')
const need = () => { if (!driveConfigured()) throw new Fail('Google Drive is not set up yet. The app owner must add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.', 503, 'drive_not_configured') }

async function google(url: string, init: RequestInit = {}) {
  let res: Response
  try { res = await fetch(url, { ...init, redirect: 'manual' }) } catch (e) { throw new Fail(`Could not reach Google: ${(e as Error).message}`, 502, 'network') }
  return res
}
async function gfail(res: Response, what: string): Promise<never> {
  const j = await res.json().catch(() => ({}))
  const msg = j?.error?.message ?? j?.error_description ?? j?.error ?? `HTTP ${res.status}`
  throw new Fail(`Google Drive ${what} failed: ${msg}`, res.status === 401 || res.status === 403 ? 400 : 502, 'drive')
}

export async function authUrl(owner: string) {
  need()
  const state = `gd.${rand()}`
  must(await db.from('storage_credentials').upsert({ user_id: owner, provider: 'gdrive_pending', enc_credentials: await seal(JSON.stringify({ state, exp: Date.now() + 10 * 60_000 })), updated_at: new Date().toISOString() }))
  const q = new URLSearchParams({ client_id: CLIENT_ID(), redirect_uri: REDIRECT(), response_type: 'code', scope: SCOPES, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state })
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`
}

type Creds = { refresh: string; access: string; exp: number }
async function loadCreds(owner: string): Promise<Creds> {
  const row = must(await db.from('storage_credentials').select('enc_credentials').eq('user_id', owner).eq('provider', 'gdrive').maybeSingle())
  if (!row) throw new Fail('Google Drive is not connected.', 400, 'drive_not_connected')
  return JSON.parse(await open(row.enc_credentials)) as Creds
}
const saveCreds = async (owner: string, c: Creds) => must(await db.from('storage_credentials').upsert({ user_id: owner, provider: 'gdrive', enc_credentials: await seal(JSON.stringify(c)), updated_at: new Date().toISOString() }))

async function accessToken(owner: string) {
  need()
  const c = await loadCreds(owner)
  if (c.exp > Date.now() + 60_000) return c.access
  const res = await google('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: CLIENT_ID(), client_secret: CLIENT_SECRET(), refresh_token: c.refresh, grant_type: 'refresh_token' }) })
  if (!res.ok) {
    await db.from('storage_providers').update({ status: 'error', last_error: 'Google rejected the saved login. Please reconnect Google Drive.' }).eq('user_id', owner).eq('provider', 'gdrive')
    throw new Fail('Google rejected the saved login. Please reconnect Google Drive.', 400, 'drive_reauth')
  }
  const j = await res.json()
  await saveCreds(owner, { refresh: c.refresh, access: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 })
  return j.access_token as string
}

export async function about(owner: string) {
  const tok = await accessToken(owner)
  const res = await google('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName),storageQuota(limit,usage,usageInDrive)', { headers: { Authorization: `Bearer ${tok}` } })
  if (!res.ok) await gfail(res, 'status check')
  const j = await res.json()
  const limit = j.storageQuota?.limit != null ? Number(j.storageQuota.limit) : null   // null = unlimited (some Workspace accounts)
  const usage = Number(j.storageQuota?.usage ?? 0)
  return { email: j.user?.emailAddress as string, limit, usage, free: limit == null ? null : Math.max(0, limit - usage) }
}

export async function callback(owner: string, code: string, state: string) {
  need()
  const pending = must(await db.from('storage_credentials').select('enc_credentials').eq('user_id', owner).eq('provider', 'gdrive_pending').maybeSingle())
  const p = pending ? JSON.parse(await open(pending.enc_credentials)) as { state: string; exp: number } : null
  await db.from('storage_credentials').delete().eq('user_id', owner).eq('provider', 'gdrive_pending')
  if (!p || p.state !== state || p.exp < Date.now()) throw new Fail('This Google sign-in link is invalid or expired. Start the connection again.', 400, 'drive_state')
  const res = await google('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, client_id: CLIENT_ID(), client_secret: CLIENT_SECRET(), redirect_uri: REDIRECT(), grant_type: 'authorization_code' }) })
  if (!res.ok) await gfail(res, 'sign-in')
  const j = await res.json()
  if (!j.refresh_token) throw new Fail('Google did not return offline access. Remove this app at myaccount.google.com/permissions and connect again.', 400, 'drive_no_refresh')
  if (!String(j.scope ?? '').includes('drive.file')) throw new Fail('Drive permission was not granted. Connect again and allow access to files created by this app.', 400, 'drive_scope')
  await saveCreds(owner, { refresh: j.refresh_token, access: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 })
  const a = await about(owner)
  const now = new Date().toISOString()
  must(await db.from('storage_providers').upsert({ user_id: owner, provider: 'gdrive', label: 'Google Drive', account_ref: a.email, status: 'connected', scopes: ['drive.file'], last_checked_at: now, last_ok_at: now, last_error: null, provider_used_bytes: a.usage, provider_total_bytes: a.limit, last_usage_sync_at: now }, { onConflict: 'user_id,provider' }))
  await audit(owner, { label: 'admin' }, 'storage.gdrive_connected', { category: 'security', details: { account: a.email } })
  return a
}

export async function status(owner: string) {
  const row = must(await db.from('storage_providers').select('status,account_ref,last_error').eq('user_id', owner).eq('provider', 'gdrive').maybeSingle())
  const base = { configured: driveConfigured(), redirect_uri: REDIRECT(), connected: false as boolean }
  if (!row || row.status === 'disconnected') return base
  try {
    const a = await about(owner)
    await db.from('storage_providers').update({ status: 'connected', last_checked_at: new Date().toISOString(), last_error: null, provider_used_bytes: a.usage, provider_total_bytes: a.limit }).eq('user_id', owner).eq('provider', 'gdrive')
    return { ...base, connected: true, email: a.email, limit: a.limit, usage: a.usage, free: a.free }
  } catch (e) { return { ...base, connected: true, error: (e as Error).message, email: row.account_ref } }
}

async function folderId(tok: string) {
  const q = encodeURIComponent(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)
  const res = await google(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id)&spaces=drive`, { headers: { Authorization: `Bearer ${tok}` } })
  if (!res.ok) await gfail(res, 'folder lookup')
  const found = (await res.json()).files?.[0]?.id
  if (found) return found as string
  const made = await google('https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }) })
  if (!made.ok) await gfail(made, 'folder creation')
  return (await made.json()).id as string
}

export async function uploadFile(owner: string, name: string, mime: string, bytes: Uint8Array) {
  const a = await about(owner)
  if (a.free != null && bytes.length > a.free) throw new Fail(`Not enough space in your Google Drive (${(a.free / 1e6).toFixed(1)} MB free, file is ${(bytes.length / 1e6).toFixed(1)} MB).`, 413, 'drive_full')
  const tok = await accessToken(owner)
  const parent = await folderId(tok)
  const boundary = `b${rand()}`
  const meta = JSON.stringify({ name, parents: [parent] })
  const enc = new TextEncoder()
  const head = enc.encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime || 'application/octet-stream'}\r\n\r\n`)
  const tail = enc.encode(`\r\n--${boundary}--`)
  const body = new Uint8Array(head.length + bytes.length + tail.length)
  body.set(head, 0); body.set(bytes, head.length); body.set(tail, head.length + bytes.length)
  const res = await google('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,size', { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'content-type': `multipart/related; boundary=${boundary}` }, body })
  if (!res.ok) await gfail(res, 'upload')
  const j = await res.json()
  return { id: j.id as string, account: a.email }
}

export async function downloadFile(owner: string, fileId: string) {
  const tok = await accessToken(owner)
  const res = await google(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { Authorization: `Bearer ${tok}` } })
  if (!res.ok) await gfail(res, 'download')
  return new Uint8Array(await res.arrayBuffer())
}

export async function deleteFile(owner: string, fileId: string) {
  const tok = await accessToken(owner)
  const res = await google(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${tok}` } })
  if (!res.ok && res.status !== 404) await gfail(res, 'delete')
}

export async function disconnect(owner: string) {
  try {
    const c = await loadCreds(owner)
    await google(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(c.refresh)}`, { method: 'POST' })
  } catch { /* already gone */ }
  await db.from('storage_credentials').delete().eq('user_id', owner).in('provider', ['gdrive', 'gdrive_pending'])
  await db.from('storage_providers').update({ status: 'disconnected', account_ref: null, last_error: null }).eq('user_id', owner).eq('provider', 'gdrive')
  await audit(owner, { label: 'admin' }, 'storage.gdrive_disconnected', { category: 'security' })
}

/** Files this app saved in the owner's Drive folder (the drive.file scope cannot see anything else). */
export async function listFiles(owner: string, limit = 50) {
  const tok = await accessToken(owner)
  const parent = await folderId(tok)
  const q = encodeURIComponent(`'${parent}' in parents and trashed=false`)
  const res = await google(`https://www.googleapis.com/drive/v3/files?q=${q}&pageSize=${Math.min(limit, 100)}&orderBy=modifiedTime desc&fields=files(id,name,mimeType,size,modifiedTime)`, { headers: { Authorization: `Bearer ${tok}` } })
  if (!res.ok) await gfail(res, 'listing')
  return (await res.json()).files as { id: string; name: string; mimeType: string; size?: string; modifiedTime: string }[]
}

import { createClient } from 'jsr:@supabase/supabase-js@2'
import { checkPublicUrl, isPrivateIp } from './pure.ts'

export const URL_ = Deno.env.get('SUPABASE_URL')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
export const SITE = Deno.env.get('SITE_URL') ?? 'https://sayed-ai-team.pages.dev'
export const VERSION = '3.1.0'
export const db = createClient(URL_, SERVICE, { auth: { persistSession: false } })

export class Fail extends Error { constructor(msg: string, public status = 400, public code = 'error') { super(msg) } }
export function must<T>(r: { data: T; error: { message: string } | null }): T { if (r.error) throw new Fail(`Database error: ${r.error.message}`, 500, 'database'); return r.data }

// ---------- encryption (AES-GCM, versioned) ----------
// New values use APP_ENCRYPTION_KEY (a separately configured secret, never the service-role key).
// Format: "e<version>.<iv>.<ciphertext>". Old values ("<iv>.<ciphertext>") were derived from the service key and are still readable.
// Rotation: set APP_ENCRYPTION_KEY to the new secret, APP_ENCRYPTION_KEY_VERSION to the next number,
// keep the old secret in APP_ENCRYPTION_KEY_PREV (+ APP_ENCRYPTION_KEY_PREV_VERSION), then call the owner action `rotate_encryption`.
const enc = new TextEncoder()
const derive = (secret: string) => crypto.subtle.digest('SHA-256', enc.encode(secret)).then(h => crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']))
const CUR = Deno.env.get('APP_ENCRYPTION_KEY') ?? ''
const CUR_V = Deno.env.get('APP_ENCRYPTION_KEY_VERSION') ?? '1'
const PREV = Deno.env.get('APP_ENCRYPTION_KEY_PREV') ?? ''
const PREV_V = Deno.env.get('APP_ENCRYPTION_KEY_PREV_VERSION') ?? '0'
const legacyKey = derive('sayed-ai-keys:' + SERVICE)
export const hasAppKey = CUR.length >= 32
export const encryptionVersion = hasAppKey ? CUR_V : 'legacy'
const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s) }
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
export const toB64 = b64
export async function seal(text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = hasAppKey ? await derive(CUR) : await legacyKey
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(text)))
  return `${hasAppKey ? `e${CUR_V}.` : ''}${b64(iv)}.${b64(out)}`
}
export async function open(sealed: string) {
  const m = sealed.match(/^e(\w+)\.(.+)$/)
  const [iv, data] = (m ? m[2] : sealed).split('.')
  let key: CryptoKey
  if (!m) key = await legacyKey
  else if (m[1] === CUR_V && CUR) key = await derive(CUR)
  else if (m[1] === PREV_V && PREV) key = await derive(PREV)
  else throw new Fail('A stored secret was encrypted with an unknown key version. Reconnect it.', 500, 'encryption_key')
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, key, unb64(data))) }
  catch { throw new Fail('A stored secret could not be decrypted. The encryption key may have changed; reconnect it.', 500, 'decrypt') }
}
export const needsRotation = (sealed: string) => !sealed ? false : (hasAppKey ? !sealed.startsWith(`e${CUR_V}.`) : false)

// ---------- outbound requests (SSRF guard) ----------
async function resolves(host: string): Promise<string[]> {
  const out: string[] = []
  for (const type of ['A', 'AAAA'] as const) { try { out.push(...await Deno.resolveDns(host, type)) } catch { /* no record of this type */ } }
  return out
}
/** Public https hosts only; every address the name resolves to must be public (checked now and again at request time). */
export async function assertPublicHost(host: string) {
  const ips = await resolves(host)
  if (!ips.length) throw new Fail(`The host "${host}" could not be resolved.`, 400, 'dns')
  if (ips.some(isPrivateIp)) throw new Fail('That address points to a private or internal network and is blocked.', 400, 'ssrf')
}
export async function safeUrlChecked(raw: string) {
  const c = checkPublicUrl(raw)
  if (!c.ok) throw new Fail(c.reason, 400, 'ssrf')
  await assertPublicHost(c.host)
  return c.url
}
/** Static check only (used where a host is a fixed vendor URL stored in the database). */
export function safeUrl(raw: string) {
  const c = checkPublicUrl(raw)
  if (!c.ok) throw new Fail(c.reason, 400, 'ssrf')
  return c.url
}
/** fetch() for user-supplied endpoints: re-resolves DNS right before the request and never follows redirects. */
/** Like guardedFetch, but follows up to 4 redirects, re-checking every hop against the public-host rules. */
export async function guardedFetchFollow(url: string, init: RequestInit = {}) {
  let current = url
  for (let i = 0; i < 5; i++) {
    const c = checkPublicUrl(current)
    if (!c.ok) throw new Fail(c.reason, 400, 'ssrf')
    await assertPublicHost(c.host)
    const res = await fetch(current, { ...init, redirect: 'manual' })
    const loc = res.headers.get('location')
    if (res.status >= 300 && res.status < 400 && loc) { current = new URL(loc, current).toString(); continue }
    return res
  }
  throw new Fail('Too many redirects.', 502, 'redirect')
}
export async function guardedFetch(url: string, init: RequestInit = {}) {
  const c = checkPublicUrl(url)
  if (!c.ok) throw new Fail(c.reason, 400, 'ssrf')
  await assertPublicHost(c.host)
  const res = await fetch(url, { ...init, redirect: 'manual' })
  if (res.status >= 300 && res.status < 400) throw new Fail('The server answered with a redirect, which is not allowed.', 502, 'redirect')
  return res
}

// ---------- audit + rate limits ----------
export async function audit(workspace: string | null, actor: { id?: string | null; label: string }, action: string, o: { category?: 'activity' | 'security' | 'permission' | 'tool' | 'job'; target?: [string, string?]; details?: Record<string, unknown> } = {}) {
  try {
    await db.from('audit_logs').insert({ user_id: workspace, actor_id: actor.id ?? null, actor_label: actor.label, action, category: o.category ?? 'activity', target_type: o.target?.[0] ?? null, target_id: o.target?.[1] ?? null, details: o.details ?? {} })
  } catch (e) { console.error('audit failed', (e as Error).message) }
}
export async function rateLimit(key: string, limit: number, windowSeconds: number, what = 'requests') {
  const { data, error } = await db.rpc('hit_rate_limit', { p_key: key, p_limit: limit, p_window_seconds: windowSeconds })
  if (error) { console.error('rate limit check failed', error.message); return } // fail open: never lock the owner out because of a bookkeeping error
  if (data === false) throw new Fail(`Too many ${what}. Please wait a moment and try again.`, 429, 'rate_limited')
}
export const redact = (s: string, secrets: string[]) => secrets.filter(x => x && x.length > 6).reduce((t, x) => t.split(x).join('•••'), s)

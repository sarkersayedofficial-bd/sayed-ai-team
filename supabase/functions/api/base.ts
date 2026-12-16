import { createClient } from 'jsr:@supabase/supabase-js@2'

export const URL_ = Deno.env.get('SUPABASE_URL')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
export const SITE = 'https://sayed-ai-team.pages.dev'
export const db = createClient(URL_, SERVICE, { auth: { persistSession: false } })

export class Fail extends Error { constructor(msg: string, public status = 400) { super(msg) } }
export function must<T>(r: { data: T; error: { message: string } | null }): T { if (r.error) throw new Fail(r.error.message, 500); return r.data }

// AES-GCM. The key is derived from a server-only secret and never stored in the database.
const enc = new TextEncoder()
const keyPromise = crypto.subtle.digest('SHA-256', enc.encode('sayed-ai-keys:' + SERVICE))
  .then(h => crypto.subtle.importKey('raw', h, 'AES-GCM', false, ['encrypt', 'decrypt']))
const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s) }
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
export const toB64 = b64
export async function seal(text: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const out = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyPromise, enc.encode(text)))
  return `${b64(iv)}.${b64(out)}`
}
export async function open(sealed: string) {
  const [iv, data] = sealed.split('.')
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await keyPromise, unb64(data)))
}

/** User-supplied endpoints must be public https hosts. */
export function safeUrl(raw: string) {
  let u: URL
  try { u = new URL(raw) } catch { throw new Fail('URL thik na') }
  const h = u.hostname
  if (u.protocol !== 'https:' || h === 'localhost' || h.startsWith('[') || /^[\d.]+$/.test(h) || !h.includes('.') || /\.(local|internal|lan)$/.test(h)) throw new Fail('Shudhu public https URL dewa jabe')
  return u.toString().replace(/\/+$/, '')
}

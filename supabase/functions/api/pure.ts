// Pure helpers (no Deno, no network, no database) so they can be unit-tested with plain Node.

/** True for loopback, private, link-local, CGNAT, metadata and other non-public addresses (IPv4 and IPv6). */
export function isPrivateIp(ip: string): boolean {
  const v = ip.trim().toLowerCase().replace(/^\[|\]$/g, '')
  if (v.includes(':')) {
    if (v === '::' || v === '::1') return true
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) return isPrivateIp(mapped[1])
    const mappedHex = v.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
    if (mappedHex) {
      const a = parseInt(mappedHex[1], 16), b = parseInt(mappedHex[2], 16)
      return isPrivateIp(`${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`)
    }
    return /^(fc|fd|fe[89ab])/.test(v) || v.startsWith('ff') || v.startsWith('2001:db8') || v.startsWith('64:ff9b')
  }
  const p = v.split('.').map(Number)
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true // not a clean IPv4: refuse
  const [a, b] = p
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51) || (a === 203 && b === 0) || a >= 224
}

export type UrlCheck = { ok: true; url: string; host: string } | { ok: false; reason: string }
/** Static checks on a user-supplied endpoint. DNS is checked separately at request time. */
export function checkPublicUrl(raw: string): UrlCheck {
  let u: URL
  try { u = new URL(raw) } catch { return { ok: false, reason: 'That is not a valid URL.' } }
  if (u.protocol !== 'https:') return { ok: false, reason: 'Only https:// URLs are allowed.' }
  if (u.username || u.password) return { ok: false, reason: 'URLs with embedded credentials are not allowed.' }
  if (u.port && u.port !== '443') return { ok: false, reason: 'Only the default https port is allowed.' }
  const h = u.hostname.toLowerCase()
  if (h === 'localhost' || h.endsWith('.localhost') || /\.(local|internal|lan|home|corp|intranet)$/.test(h) || !h.includes('.')) return { ok: false, reason: 'Only public host names are allowed.' }
  if (/^[\d.]+$/.test(h) || h.startsWith('[') || /^0x[0-9a-f]+$/i.test(h)) return { ok: false, reason: 'IP addresses are not allowed; use a host name.' }
  return { ok: true, url: u.toString().replace(/\/+$/, ''), host: h }
}

/** A repository path must stay inside the repo and avoid dangerous locations. */
export function checkRepoPath(p: unknown): { ok: true; path: string } | { ok: false; reason: string } {
  const s = String(p ?? '')
  if (!s || s.length > 300) return { ok: false, reason: 'Invalid file path.' }
  if (s.startsWith('/') || s.includes('\\') || s.includes('\0') || s.split('/').some(x => x === '..' || x === '.' || x === '')) return { ok: false, reason: `Path "${s}" is not allowed.` }
  if (/^\.git(\/|$)/i.test(s)) return { ok: false, reason: 'The .git directory cannot be modified.' }
  if (/^\.github\/workflows\//i.test(s)) return { ok: false, reason: 'GitHub Actions workflow files cannot be changed by an AI.' }
  if (/(^|\/)\.env(\.|$)/i.test(s) && !/\.env\.example$/i.test(s)) return { ok: false, reason: 'Environment files cannot be changed by an AI.' }
  return { ok: true, path: s }
}

const SECRET_PATTERNS: [string, RegExp][] = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{30,}\b/],
  ['GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{50,}\b/],
  ['OpenAI-style key', /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{30,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Groq key', /\bgsk_[A-Za-z0-9]{30,}\b/],
  ['Telegram bot token', /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Supabase service key', /\beyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/],
]
export const findSecret = (text: string): string | null => {
  for (const [name, re] of SECRET_PATTERNS) if (re.test(text)) return name
  return null
}
export function validatePushFiles(files: unknown): { ok: true; files: { path: string; content: string }[] } | { ok: false; reason: string } {
  if (!Array.isArray(files) || !files.length) return { ok: false, reason: 'No files were provided.' }
  if (files.length > 30) return { ok: false, reason: 'At most 30 files per push request.' }
  const out: { path: string; content: string }[] = []
  let total = 0
  for (const f of files) {
    if (!f || typeof f.path !== 'string' || typeof f.content !== 'string') return { ok: false, reason: 'Every file needs a path and content.' }
    const c = checkRepoPath(f.path)
    if (!c.ok) return c
    total += f.content.length
    if (f.content.length > 400_000 || total > 1_500_000) return { ok: false, reason: 'The change is too large.' }
    const secret = findSecret(f.content)
    if (secret) return { ok: false, reason: `${c.path} appears to contain a ${secret}. Nothing was queued.` }
    out.push({ path: c.path, content: f.content })
  }
  if (new Set(out.map(f => f.path)).size !== out.length) return { ok: false, reason: 'Duplicate file paths.' }
  return { ok: true, files: out }
}

// ---------- AI roles ----------
/** Optional starting points. They are never assigned automatically. */
export const ROLE_PRESETS: Record<string, { name: string; instructions: string }> = {
  coder: { name: 'Coder', instructions: 'Act as a careful software engineer. Give exact file paths and complete code or precise patches, explain how to test, and list risks. Never claim to have committed, pushed or deployed anything.' },
  researcher: { name: 'Researcher', instructions: 'Act as a researcher. Separate verified facts from assumptions, cite sources with links and dates, and state uncertainty. Do not invent citations.' },
}
export type RoleCommand =
  | { kind: 'open' }
  | { kind: 'new'; name?: string }
  | { kind: 'assign'; agent: string; role: string }
  | { kind: 'clear'; agent: string }
  | { kind: 'preset'; preset: string }
/** Parses the workspace role commands: "@/ai-role", "@/ai-rc-new role", "@/ai-role <agent> <role>", "@/ai-role <agent> none". */
export function parseRoleCommand(text: string): RoleCommand | null {
  const t = text.trim()
  const m = t.match(/^@\/(ai-role|ai-rc-new)\b\s*(.*)$/is)
  if (!m) return null
  const rest = m[2].trim()
  if (m[1].toLowerCase() === 'ai-rc-new') return { kind: 'new', name: rest.replace(/^role\b\s*/i, '').trim() || undefined }
  if (!rest) return { kind: 'open' }
  const parts = rest.split(/\s+/)
  if (parts.length >= 2) {
    const role = parts.slice(1).join(' ')
    return /^(none|clear|remove)$/i.test(role) ? { kind: 'clear', agent: parts[0].replace(/^\//, '').toLowerCase() } : { kind: 'assign', agent: parts[0].replace(/^\//, '').toLowerCase(), role }
  }
  return { kind: 'open' }
}

// ---------- permissions ----------
export type PermAction = 'read' | 'write' | 'execute' | 'delete' | 'approve' | 'deploy' | 'manage_credentials'
export interface PermRow { subject_kind: 'workspace' | 'user' | 'agent'; subject_id: string; provider: string; tool: string; resource: string; action: PermAction; allowed: boolean }
const match = (rule: string, value: string) => rule === '*' || rule === value
/**
 * Decision order: an explicit deny always wins; otherwise any matching allow grants; otherwise denied (least privilege).
 * Agents can never receive `approve`, `deploy` or `manage_credentials`: those stay with humans.
 */
export function decidePermission(rows: PermRow[], q: { agent?: string; user?: string; provider: string; tool?: string; resource?: string; action: PermAction }): { allowed: boolean; reason: string } {
  if (q.agent && ['approve', 'deploy', 'manage_credentials'].includes(q.action)) return { allowed: false, reason: 'AI agents cannot approve, deploy or manage credentials.' }
  const hits = rows.filter(r => r.provider === q.provider && r.action === q.action && match(r.tool, q.tool ?? '*') && match(r.resource, q.resource ?? '*') &&
    (r.subject_kind === 'workspace' || (r.subject_kind === 'agent' && !!q.agent && match(r.subject_id, q.agent)) || (r.subject_kind === 'user' && !!q.user && match(r.subject_id, q.user))))
  if (hits.some(h => !h.allowed)) return { allowed: false, reason: 'Denied by an explicit permission rule.' }
  if (hits.some(h => h.allowed)) return { allowed: true, reason: 'Allowed by a permission rule.' }
  return { allowed: false, reason: 'No permission has been granted.' }
}

// ---------- misc ----------
export const clip = (s: string, n: number) => s.length > n ? s.slice(0, n) + '\n…[truncated]' : s
export function sniffImage(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (bytes.length >= 12 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp'
  return null
}
export const safeFileName = (n: string, fallback = 'file') => (n.normalize('NFKD').replace(/[^\w.\- ]+/g, '_').replace(/\.{2,}/g, '.').replace(/^\.+/, '').trim().slice(-120)) || fallback
/** Minimal mention parser: "/gemini explain this" → ["gemini"] (only names that exist). */
export const mentions = (text: string, names: string[]) =>
  [...new Set([...text.matchAll(/(^|\s)\/([a-z0-9_-]+)/gi)].map(m => m[2].toLowerCase()).filter(n => names.includes(n)))]

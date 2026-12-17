// Run: npx tsx supabase/tests/pure.test.ts
import assert from 'node:assert/strict'
import { checkPublicUrl, checkRepoPath, decidePermission, findSecret, isPrivateIp, parseRoleCommand, sniffImage, validatePushFiles, safeFileName } from '../functions/api/pure.ts'

let n = 0
const t = (name: string, f: () => void) => { f(); n++; console.log('ok', name) }

t('private IPs blocked', () => { for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '169.254.169.254', '0.0.0.0', '::1', 'fe80::1', 'fc00::1']) assert.equal(isPrivateIp(ip), true, ip) })
t('public IPs allowed', () => { for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1']) assert.equal(isPrivateIp(ip), false, ip) })
t('url guard', () => {
  assert.equal(checkPublicUrl('http://api.example.com').ok, false)
  assert.equal(checkPublicUrl('https://localhost/x').ok, false)
  assert.equal(checkPublicUrl('https://127.0.0.1/x').ok, false)
  assert.equal(checkPublicUrl('https://user:pw@example.com').ok, false)
  assert.equal(checkPublicUrl('https://api.example.com/v1').ok, true)
})
t('repo paths', () => {
  for (const p of ['../x', '.git/config', '.github/workflows/a.yml', '.env', '/abs', 'a/../b']) assert.equal(checkRepoPath(p).ok, false, p)
  for (const p of ['src/a.ts', '.env.example', 'README.md']) assert.equal(checkRepoPath(p).ok, true, p)
})
t('secret scan', () => {
  assert.ok(findSecret('key=sk-' + 'a'.repeat(30)))
  assert.ok(findSecret('ghp_' + 'A'.repeat(36)))
  assert.equal(findSecret('hello world'), null)
})
t('push validation', () => {
  assert.equal(validatePushFiles([]).ok, false)
  assert.equal(validatePushFiles([{ path: 'a.txt', content: 'x' }, { path: 'a.txt', content: 'y' }]).ok, false)
  assert.equal(validatePushFiles([{ path: 'a.txt', content: 'ghp_' + 'A'.repeat(36) }]).ok, false)
  assert.equal(validatePushFiles([{ path: 'a.txt', content: 'ok' }]).ok, true)
})
t('role commands', () => {
  assert.ok(parseRoleCommand('@/ai-role'))
  assert.equal(parseRoleCommand('hello'), null)
})
t('permission engine', () => {
  const rows = [{ subject_kind: 'workspace', subject_id: '*', provider: 'github', tool: '*', resource: '*', action: 'read', allowed: true }, { subject_kind: 'agent', subject_id: 'gemini', provider: 'github', tool: '*', resource: '*', action: 'read', allowed: false }] as never
  assert.equal(decidePermission(rows, { agent: 'claude', provider: 'github', action: 'read' }).allowed, true)
  assert.equal(decidePermission(rows, { agent: 'gemini', provider: 'github', action: 'read' }).allowed, false)
  assert.equal(decidePermission(rows, { agent: 'claude', provider: 'github', action: 'write' }).allowed, false)
  assert.equal(decidePermission([], { agent: 'claude', provider: 'x', action: 'read' }).allowed, false)
  const all = [{ subject_kind: 'workspace', subject_id: '*', provider: '*', tool: '*', resource: '*', action: 'approve', allowed: true }] as never
  assert.equal(decidePermission(all, { agent: 'claude', provider: 'github', action: 'approve' }).allowed, false)
})
t('image sniff', () => {
  assert.equal(sniffImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), 'image/png')
  assert.equal(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg')
  assert.equal(sniffImage(new TextEncoder().encode('<svg onload=alert(1)>')), null)
})
t('file names', () => { assert.ok(!safeFileName('../../etc/passwd').includes('..')) })
console.log(`${n} groups passed`)

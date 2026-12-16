import { createClient } from 'jsr:@supabase/supabase-js@2'

const SITE = 'https://sayed-ai-team.pages.dev'
const cors = {
  'Access-Control-Allow-Origin': SITE,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)

  // The service role key exists only here, never in the browser.
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /i, '')
  const { data: { user } } = await admin.auth.getUser(token)
  if (!user) return reply({ error: 'Login required' }, 401)

  const body = await req.json().catch(() => ({}))
  const email = String(body.email ?? '').trim().toLowerCase()
  const role = String(body.role ?? '')
  if (!/^\S+@\S+\.\S+$/.test(email)) return reply({ error: 'Valid email dao' }, 400)
  if (!['moderator', 'separate'].includes(role)) return reply({ error: 'Invalid role' }, 400)

  const { data: owner } = await admin.from('app_owner').select('user_id').eq('user_id', user.id).maybeSingle()
  if (!owner) {
    const { data: me } = await admin.from('workspace_members').select('role').eq('member_id', user.id).maybeSingle()
    if (me?.role !== 'separate' || role !== 'moderator') return reply({ error: 'Permission nei' }, 403)
  }

  // Link already opened but no password yet: a new invite is refused, so send a password link instead.
  const { data: waiting } = await admin.from('workspace_members').select('member_id')
    .eq('email', email).eq('invited_by', user.id).is('activated_at', null).maybeSingle()
  if (waiting) {
    const { data: account } = await admin.auth.admin.getUserById(waiting.member_id)
    if (account.user?.email_confirmed_at) {
      const { error: resetError } = await admin.auth.resetPasswordForEmail(email, { redirectTo: SITE })
      return resetError ? reply({ error: resetError.message }, 400) : reply({ ok: true })
    }
  }

  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: SITE })
  if (error || !data.user) return reply({ error: error?.message ?? 'Invite failed' }, 400)

  const { data: existing } = await admin.from('workspace_members').select('invited_by').eq('member_id', data.user.id).maybeSingle()
  if (existing && existing.invited_by !== user.id) return reply({ error: 'Ei email-ke invite kora jabe na' }, 409)

  const { error: saveError } = await admin.from('workspace_members').upsert({
    member_id: data.user.id, email, role, invited_by: user.id,
    owner_id: role === 'moderator' ? user.id : data.user.id,
  }, { onConflict: 'member_id' })
  if (saveError) return reply({ error: 'Invite pathano hoyeche, kintu access save hoyni. Abar Invite chapo.' }, 500)
  return reply({ ok: true })
})

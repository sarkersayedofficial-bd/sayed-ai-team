import { createClient } from 'jsr:@supabase/supabase-js@2'

const SITE = Deno.env.get('SITE_URL') ?? 'https://sayed-ai-team.pages.dev'
const allowed = new Set([SITE, ...(Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(s => s.trim()).filter(Boolean)])
const corsFor = (req: Request) => {
  const o = req.headers.get('origin') ?? ''
  const ok = allowed.has(o) || /^http:\/\/localhost:\d+$/.test(o) || /^https:\/\/[a-z0-9-]+\.sayed-ai-team\.pages\.dev$/.test(o)
  return { 'Access-Control-Allow-Origin': ok ? o : SITE, 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' }
}

type Delivery = 'smtp' | 'mail_api' | 'manual_link'

/** Sends through a transactional mail API when one is configured by secret. Returns false when none is. */
async function sendViaMailApi(to: string, link: string): Promise<boolean> {
  const from = Deno.env.get('MAIL_FROM') ?? ''
  const subject = 'You have been invited to Sayed AI Team'
  const html = `<p>You have been invited to join Sayed AI Team.</p><p><a href="${link}">Accept the invitation and set your password</a></p><p>If you did not expect this, ignore this email.</p>`
  const brevo = Deno.env.get('BREVO_API_KEY')
  if (brevo && from) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': brevo, 'content-type': 'application/json' }, body: JSON.stringify({ sender: { email: from, name: 'Sayed AI Team' }, to: [{ email: to }], subject, htmlContent: html }) })
    if (!res.ok) throw new Error(`Brevo ${res.status}: ${(await res.text()).slice(0, 200)}`)
    return true
  }
  const resend = Deno.env.get('RESEND_API_KEY')
  if (resend && from) {
    const res = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${resend}`, 'content-type': 'application/json' }, body: JSON.stringify({ from, to: [to], subject, html }) })
    if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`)
    return true
  }
  return false
}

Deno.serve(async (req) => {
  const cors = corsFor(req)
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405)
  try {
    // The service role key exists only here, never in the browser.
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /i, '')
    const { data: { user } } = await admin.auth.getUser(token)
    if (!user) return reply({ error: 'Please sign in to continue.' }, 401)

    const body = await req.json().catch(() => ({}))
    const email = String(body.email ?? '').trim().toLowerCase()
    const role = String(body.role ?? '')
    if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 200) return reply({ error: 'Enter a valid email address.' }, 400)
    if (!['moderator', 'separate'].includes(role)) return reply({ error: 'Role must be "moderator" or "separate".' }, 400)

    const { data: owner } = await admin.from('app_owner').select('user_id').eq('user_id', user.id).maybeSingle()
    if (!owner) {
      const { data: me } = await admin.from('workspace_members').select('role,activated_at').eq('member_id', user.id).maybeSingle()
      if (me?.role !== 'separate' || !me.activated_at || role !== 'moderator') return reply({ error: 'Only the workspace owner (or an admin, for moderators) can invite people.' }, 403)
    }
    if (email === (user.email ?? '').toLowerCase()) return reply({ error: 'You cannot invite your own email.' }, 400)

    const { data: allowedNow } = await admin.rpc('hit_rate_limit', { p_key: `invite:${user.id}`, p_limit: 10, p_window_seconds: 3600 })
    if (allowedNow === false) return reply({ error: 'Too many invitations this hour. Please try again later.' }, 429)

    // The Primary Super Admin can never be invited, demoted or replaced through this endpoint.
    const { data: su } = await admin.from('app_owner').select('user_id')
    for (const o of su ?? []) {
      const { data: u } = await admin.auth.admin.getUserById(o.user_id)
      if (u.user?.email?.toLowerCase() === email) return reply({ error: 'This email belongs to the workspace owner.' }, 409)
    }

    const record = async (member: string | null, delivery: Delivery | 'failed', err: string | null) => {
      await admin.from('invitations').insert({ invited_by: user.id, email, role, delivery, last_error: err, last_sent_at: delivery === 'failed' ? null : new Date().toISOString() })
      await admin.from('audit_logs').insert({ user_id: owner ? user.id : null, actor_id: user.id, actor_label: user.email ?? 'user', category: 'permission', action: 'member.invited', target_type: 'workspace_members', target_id: member, details: { email, role, delivery } })
    }

    // Link already opened but no password yet: a new invite is refused, so send a password link instead.
    const { data: waiting } = await admin.from('workspace_members').select('member_id').eq('email', email).eq('invited_by', user.id).is('activated_at', null).maybeSingle()
    if (waiting) {
      const { data: account } = await admin.auth.admin.getUserById(waiting.member_id)
      if (account.user?.email_confirmed_at) {
        const { error: resetError } = await admin.auth.resetPasswordForEmail(email, { redirectTo: SITE })
        if (resetError) {
          const { data: l } = await admin.auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo: SITE } })
          if (l?.properties?.action_link) { await record(waiting.member_id, 'manual_link', resetError.message); return reply({ ok: true, emailSent: false, delivery: 'manual_link', link: l.properties.action_link, note: `The email could not be sent (${resetError.message}). Share this password link with the person yourself.` }) }
          await record(waiting.member_id, 'failed', resetError.message)
          return reply({ error: `Could not send the email: ${resetError.message}` }, 502)
        }
        await record(waiting.member_id, 'smtp', null)
        return reply({ ok: true, emailSent: true, delivery: 'smtp' })
      }
    }

    let userId: string | null = null
    let delivery: Delivery = 'smtp'
    let link: string | null = null
    let note: string | null = null

    // 1) A configured transactional mail API is the most reliable path.
    const { data: gen, error: genError } = await admin.auth.admin.generateLink({ type: 'invite', email, options: { redirectTo: SITE } })
    if (!genError && gen?.user) {
      userId = gen.user.id
      link = gen.properties?.action_link ?? null
      if (link) {
        try { if (await sendViaMailApi(email, link)) { delivery = 'mail_api'; link = null } else link = null } catch (e) { note = `Mail API failed: ${(e as Error).message}`; delivery = 'manual_link' }
      }
    } else if (genError && /already|registered|exists/i.test(genError.message)) {
      return reply({ error: 'This email already has an account. Ask them to sign in, or use "Forgot password".' }, 409)
    }
    if (!userId) return reply({ error: `Could not create the invitation: ${genError?.message ?? 'unknown error'}` }, 400)

    // 2) No mail API: use Supabase's own mailer. If it fails (default SMTP is rate limited), hand back the link.
    if (delivery === 'smtp') {
      const { error: inviteError } = await admin.auth.admin.inviteUserByEmail(email, { redirectTo: SITE })
      if (inviteError) {
        delivery = 'manual_link'
        link = gen?.properties?.action_link ?? null
        note = `Supabase could not send the email (${inviteError.message}). Configure custom SMTP in Supabase Auth, or set BREVO_API_KEY/RESEND_API_KEY and MAIL_FROM.`
      }
    }
    if (delivery === 'manual_link' && !link) link = gen?.properties?.action_link ?? null

    const { data: existing } = await admin.from('workspace_members').select('invited_by').eq('member_id', userId).maybeSingle()
    if (existing && existing.invited_by !== user.id) return reply({ error: 'This email cannot be invited.' }, 409)
    const { error: saveError } = await admin.from('workspace_members').upsert({ member_id: userId, email, role, invited_by: user.id, owner_id: role === 'moderator' ? user.id : userId }, { onConflict: 'member_id' })
    if (saveError) return reply({ error: 'The invitation was created but access could not be saved. Press Invite again.' }, 500)

    await record(userId, delivery, note)
    return reply({ ok: true, emailSent: delivery !== 'manual_link', delivery, ...(link ? { link } : {}), ...(note ? { note } : {}) })
  } catch (e) {
    console.error('invite-member 500:', (e as Error).stack ?? (e as Error).message)
    return reply({ error: `Server error: ${(e as Error).message}` }, 500)
  }
})

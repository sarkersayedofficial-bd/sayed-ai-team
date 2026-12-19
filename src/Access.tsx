
import { useCallback, useEffect, useState } from 'react'
import { Logo } from './theme'
import { supabase } from './supabase'

export type Role = 'owner' | 'separate' | 'moderator'
export type Access = { role: Role | 'pending' | 'none'; owner_id?: string; activated?: boolean }

const sessionKey = (userId: string) => `sayed-ai-team-session:${userId}`
const readKey = (userId: string) => {
  try { return localStorage.getItem(sessionKey(userId)) } catch { return null }
}

export function useLoginTracking(userId: string) {
  useEffect(() => {
    let id: string | null = null
    let stopped = false

    const start = async () => {
      const { data } = await supabase!.rpc('start_session', { p_previous: readKey(userId) })
      if (stopped || !data) return
      id = data as string
      try { localStorage.setItem(sessionKey(userId), id) } catch {}
    }

    void start()

    const timer = window.setInterval(() => {
      if (id && document.visibilityState === 'visible') {
        void supabase!.rpc('ping_session', { p_id: id }).then()
      }
    }, 60_000)

    const onVisible = () => {
      if (document.visibilityState === 'visible') void start()
    }

    document.addEventListener('visibilitychange', onVisible)

    return () => {
      stopped = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId])
}

export async function signOutAndRecord(userId: string) {
  const id = readKey(userId)
  if (id) await supabase!.rpc('end_session', { p_id: id })
  try { localStorage.removeItem(sessionKey(userId)) } catch {}
  await supabase!.auth.signOut()
}

export function SetPassword({ email, onDone }: { email: string; onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()

    if (password !== repeat) {
      setError('The passwords do not match.')
      return
    }

    setBusy(true)
    setError('')

    const { error: updateError } = await supabase!.auth.updateUser({ password })

    if (updateError && !/different from the old/i.test(updateError.message)) {
      setError(updateError.message)
      setBusy(false)
      return
    }

    const { error: markError } = await supabase!.rpc('mark_activated')

    if (markError) {
      setError(markError.message)
      setBusy(false)
      return
    }

    onDone()
  }

  return (
    <div className="auth-screen">
      <div className="auth-card access-auth-card">
        <Logo className="auth-logo" height={48}/>
        <div className="eyebrow">ACCOUNT SECURITY</div>
        <h1>Create your password</h1>
        <p className="access-description">Set a secure password for your Sayvonex account.</p>

        <div className="access-email">
          <span>ACCOUNT EMAIL</span>
          <strong>{email}</strong>
        </div>

        <form onSubmit={submit}>
          <label className="field">
            <span>New password</span>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="At least 8 characters"
            />
          </label>

          <label className="field">
            <span>Confirm password</span>
            <input
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={repeat}
              onChange={e => setRepeat(e.target.value)}
              placeholder="Enter your password again"
            />
          </label>

          {error && <div className="auth-error">{error}</div>}

          <button className="primary-button auth-submit" disabled={busy}>
            {busy ? 'Saving password…' : 'Create account'}
          </button>
        </form>

        <div className="access-security-note">
          <span>◆</span>
          Your password is private and should never be shared.
        </div>
      </div>
    </div>
  )
}

type LoginRow = {
  login_at: string
  last_seen_at: string
  logout_at: string | null
}

type Member = {
  member_id: string
  email: string
  role: 'separate' | 'moderator'
  invited_at: string
  activated_at: string | null
  sessions: LoginRow[]
}

const when = (value: string) =>
  new Date(value).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short'
  })

const ended = (s: LoginRow) =>
  s.logout_at
    ? when(s.logout_at)
    : Date.now() - new Date(s.last_seen_at).getTime() < 3 * 60_000
      ? 'Online now'
      : `No logout recorded · Last active ${when(s.last_seen_at)}`

function Group({
  title,
  role,
  members,
  onChanged
}: {
  title: string
  role: Member['role']
  members: Member[]
  onChanged: () => void
}) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [link, setLink] = useState('')

  const invite = async (address: string) => {
    setBusy(true)
    setNote('')
    setLink('')

    const { data, error } = await supabase!.functions.invoke('invite-member', {
      body: { email: address, role }
    })

    let message = 'Invitation email sent.'

    if (error) {
      const detail = await (error as { context?: Response })
        .context?.json?.()
        .catch(() => null)

      message = detail?.error ?? error.message
    } else {
      setEmail('')
      onChanged()
      const result = data as { emailSent?: boolean; link?: string; note?: string } | null
      if (result && result.emailSent === false && result.link) {
        message = 'The email could not be sent automatically. Copy this invitation link and send it to the person yourself.'
        setLink(result.link)
      }
    }

    setNote(message)
    setBusy(false)
  }

  const remove = async (m: Member) => {
    if (!confirm(`Revoke access for ${m.email}?`)) return

    const { error } = await supabase!.rpc('revoke_access', {
      p_member: m.member_id
    })

    if (error) setNote(error.message)
    else onChanged()
  }

  return (
    <section className="access-group">
      <div className="access-section-heading">
        <div>
          <h3>{title}</h3>
          <p>Manage invitations and account activity.</p>
        </div>
        <span className="access-count">{members.length} members</span>
      </div>

      <form
        className="access-invite"
        onSubmit={e => {
          e.preventDefault()
          void invite(email)
        }}
      >
        <input
          type="email"
          required
          placeholder="Enter email address"
          value={email}
          onChange={e => setEmail(e.target.value)}
        />
        <button className="primary-button" disabled={busy}>
          {busy ? 'Sending…' : '＋ Send invitation'}
        </button>
      </form>

      {note && <p className="access-note">{note}</p>}
      {link && <div className="access-link"><input readOnly value={link} onFocus={e => e.currentTarget.select()}/><button type="button" className="secondary-button" onClick={() => void navigator.clipboard.writeText(link).then(() => setNote('Invitation link copied.'))}>Copy link</button></div>}

      {members.length === 0 && (
        <div className="access-empty">
          <div className="access-empty-icon">＋</div>
          <strong>No members yet</strong>
          <p>Invited members will appear here.</p>
        </div>
      )}

      {members.map(m => (
        <div className="access-card" key={m.member_id}>
          <div className="access-head">
            <div className="access-member-info">
              <div className="access-member-avatar">
                {m.email.charAt(0).toUpperCase()}
              </div>

              <div>
                <b>{m.email}</b>
                <small>
                  Invited {when(m.invited_at)}
                  {' · '}
                  {m.activated_at
                    ? `Account created ${when(m.activated_at)}`
                    : 'Account not activated'}
                </small>
                <span className={`access-status ${m.activated_at ? 'active' : 'pending'}`}>
                  {m.activated_at ? 'Active account' : 'Invitation pending'}
                </span>
              </div>
            </div>

            <div className="access-actions">
              {!m.activated_at && (
                <button
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => void invite(m.email)}
                >
                  Resend
                </button>
              )}

              <button
                className="danger-button"
                onClick={() => void remove(m)}
              >
                Revoke access
              </button>
            </div>
          </div>

          {m.sessions.length > 0 && (
            <div className="access-history">
              <div className="access-history-heading">
                <strong>Session history</strong>
                <span>{m.sessions.length} records</span>
              </div>

              <div className="access-table-wrap">
                <table className="access-table">
                  <thead>
                    <tr>
                      <th>Login time</th>
                      <th>Last activity / Logout</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m.sessions.map(s => (
                      <tr key={s.login_at}>
                        <td>{when(s.login_at)}</td>
                        <td>{ended(s)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ))}
    </section>
  )
}

export function AccessDashboard({ role }: { role: Role }) {
  const [members, setMembers] = useState<Member[]>([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase!.rpc('team_overview')

    if (loadError) setError(loadError.message)
    else {
      setError('')
      setMembers((data ?? []) as Member[])
    }
  }, [])

  useEffect(() => {
    void load()
    const t = window.setInterval(() => void load(), 60_000)
    return () => window.clearInterval(t)
  }, [load])

  const isOwner = role === 'owner'
  const visibleMembers = isOwner
    ? members
    : members.filter(m => m.role === 'moderator')

  return (
    <div className="access-dashboard">
      <div className="access-dashboard-hero">
        <div>
          <div className="eyebrow">WORKSPACE SECURITY</div>
          <h1>{isOwner ? 'Admin Dashboard' : 'Moderator Dashboard'}</h1>
          <p>
            {isOwner
              ? 'Manage workspace access, invitations and team activity.'
              : 'Manage moderator access and review account activity.'}
          </p>
        </div>

        <div className="access-dashboard-badge">
          <span className="access-live-dot" />
          {isOwner ? 'OWNER ACCESS' : 'MODERATOR ACCESS'}
        </div>
      </div>

      {error && <div className="auth-error">{error}</div>}

      <div className="access-summary-grid">
        <div className="access-summary-card">
          <span>Total members</span>
          <strong>{visibleMembers.length}</strong>
          <small>Accounts in this view</small>
        </div>

        <div className="access-summary-card">
          <span>Active accounts</span>
          <strong>{visibleMembers.filter(m => !!m.activated_at).length}</strong>
          <small>Successfully activated</small>
        </div>

        <div className="access-summary-card">
          <span>Pending invitations</span>
          <strong>{visibleMembers.filter(m => !m.activated_at).length}</strong>
          <small>Awaiting account setup</small>
        </div>
      </div>

      {isOwner && (
        <Group
          title="Separate Workspaces"
          role="separate"
          members={members.filter(m => m.role === 'separate')}
          onChanged={load}
        />
      )}

      <Group
        title="Moderators"
        role="moderator"
        members={members.filter(m => m.role === 'moderator')}
        onChanged={load}
      />
    </div>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export type Role = 'owner' | 'separate' | 'moderator'
export type Access = { role: Role | 'pending' | 'none'; owner_id?: string; activated?: boolean }

const sessionKey = (userId: string) => `sayed-ai-team-session:${userId}`
const readKey = (userId: string) => { try { return localStorage.getItem(sessionKey(userId)) } catch { return null } }

/** Records when this login started and keeps "last active" fresh. */
export function useLoginTracking(userId: string) {
  useEffect(() => {
    let id: string | null = null
    let stopped = false
    const start = async () => {
      const { data } = await supabase!.rpc('start_session', { p_previous: readKey(userId) })
      if (stopped || !data) return
      id = data as string
      try { localStorage.setItem(sessionKey(userId), id) } catch { /* storage blocked */ }
    }
    void start()
    const timer = window.setInterval(() => { if (id && document.visibilityState === 'visible') void supabase!.rpc('ping_session', { p_id: id }).then() }, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') void start() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { stopped = true; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [userId])
}

export async function signOutAndRecord(userId: string) {
  const id = readKey(userId)
  if (id) await supabase!.rpc('end_session', { p_id: id })
  try { localStorage.removeItem(sessionKey(userId)) } catch { /* storage blocked */ }
  await supabase!.auth.signOut()
}

export function SetPassword({ email, onDone }: { email: string; onDone: () => void }) {
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (password !== repeat) { setError('Duita password milche na.'); return }
    setBusy(true); setError('')
    const { error: updateError } = await supabase!.auth.updateUser({ password })
    // "same password" means an earlier attempt already saved it.
    if (updateError && !/different from the old/i.test(updateError.message)) { setError(updateError.message); setBusy(false); return }
    const { error: markError } = await supabase!.rpc('mark_activated')
    if (markError) { setError(markError.message); setBusy(false); return }
    onDone()
  }
  return <div className="auth-screen"><div className="auth-card">
    <div className="eyebrow">{email}</div><h1>Password set koro</h1><p>Ei password shudhu tumi janbe.</p>
    <form onSubmit={submit}>
      <label className="field"><span>Notun password</span><input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)}/></label>
      <label className="field"><span>Abar likho</span><input type="password" required minLength={8} autoComplete="new-password" value={repeat} onChange={e => setRepeat(e.target.value)}/></label>
      {error && <div className="auth-error">{error}</div>}
      <button className="primary-button auth-submit" disabled={busy}>{busy ? 'Saving…' : 'Account create koro'}</button>
    </form>
  </div></div>
}

type LoginRow = { login_at: string; last_seen_at: string; logout_at: string | null }
type Member = { member_id: string; email: string; role: 'separate' | 'moderator'; invited_at: string; activated_at: string | null; sessions: LoginRow[] }

const when = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
const ended = (s: LoginRow) => s.logout_at ? when(s.logout_at)
  : Date.now() - new Date(s.last_seen_at).getTime() < 3 * 60_000 ? 'Ekhon online' : `Logout koreni · last active ${when(s.last_seen_at)}`

function Group({ title, role, members, onChanged }: { title: string; role: Member['role']; members: Member[]; onChanged: () => void }) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const invite = async (address: string) => {
    setBusy(true); setNote('')
    const { error } = await supabase!.functions.invoke('invite-member', { body: { email: address, role } })
    let message = 'Invite email pathano hoyeche.'
    if (error) {
      const detail = await (error as { context?: Response }).context?.json?.().catch(() => null)
      message = detail?.error ?? error.message
    } else { setEmail(''); onChanged() }
    setNote(message); setBusy(false)
  }
  const remove = async (m: Member) => {
    if (!confirm(`${m.email}-er access bondho korbe?`)) return
    const { error } = await supabase!.rpc('revoke_access', { p_member: m.member_id })
    if (error) setNote(error.message); else onChanged()
  }
  return <section className="access-group">
    <h3>{title}</h3>
    <form className="access-invite" onSubmit={e => { e.preventDefault(); void invite(email) }}>
      <input type="email" required placeholder="email@example.com" value={email} onChange={e => setEmail(e.target.value)}/>
      <button className="primary-button" disabled={busy}>{busy ? 'Sending…' : 'Invite'}</button>
    </form>
    {note && <p className="access-note">{note}</p>}
    {members.length === 0 && <p className="access-note">Ekhono keu nei.</p>}
    {members.map(m => <div className="access-card" key={m.member_id}>
      <div className="access-head">
        <div><b>{m.email}</b><small>Invited {when(m.invited_at)} · {m.activated_at ? `Account created ${when(m.activated_at)}` : 'Password ekhono set koreni'}</small></div>
        <div className="access-actions">
          {!m.activated_at && <button className="secondary-button" disabled={busy} onClick={() => void invite(m.email)}>Resend</button>}
          <button className="danger-button" onClick={() => void remove(m)}>Remove</button>
        </div>
      </div>
      {m.sessions.length > 0 && <table className="access-table">
        <thead><tr><th>Login</th><th>Logout</th></tr></thead>
        <tbody>{m.sessions.map(s => <tr key={s.login_at}><td>{when(s.login_at)}</td><td>{ended(s)}</td></tr>)}</tbody>
      </table>}
    </div>)}
  </section>
}

export function AccessDashboard({ role }: { role: Role }) {
  const [members, setMembers] = useState<Member[]>([])
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase!.rpc('team_overview')
    if (loadError) setError(loadError.message)
    else { setError(''); setMembers((data ?? []) as Member[]) }
  }, [])
  useEffect(() => { void load(); const t = window.setInterval(() => void load(), 60_000); return () => window.clearInterval(t) }, [load])
  return <>
    <div className="eyebrow">ACCESS CONTROL</div>
    <h1>{role === 'owner' ? 'Admin Dashboard' : 'Moderator Dashboard'}</h1>
    {error && <div className="auth-error">{error}</div>}
    {role === 'owner' && <Group title="Users (alada workspace)" role="separate" members={members.filter(m => m.role === 'separate')} onChanged={load}/>}
    <Group title="Moderators" role="moderator" members={members.filter(m => m.role === 'moderator')} onChanged={load}/>
  </>
}

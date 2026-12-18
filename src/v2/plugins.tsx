import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { api, Logo, Title, useRows, when } from './lib'

type Toast = (m: string) => void
type Tab = 'Integrations' | 'Connectors' | 'MCP servers' | 'Permissions' | 'Approvals' | 'AI Roles' | 'Activity'
const TABS: Tab[] = ['Integrations', 'Connectors', 'MCP servers', 'Permissions', 'Approvals', 'AI Roles', 'Activity']
const ACTIONS = ['read', 'write', 'execute', 'delete', 'approve', 'deploy', 'manage_credentials']

type Conn = { provider_id: string; key_hint: string; status?: string; last_error?: string | null; last_tested_at?: string | null; models: string[]; extra: { name?: string; logo?: string; type?: string } }
type Overview = { github: { connected: boolean; login?: string; health?: string; error?: string }; telegram: { connected: boolean; bot: string | null; linked: boolean }; storage: { used_bytes: number; quota_bytes: number | null } | null; approvals_pending: number; tasks_active: number }
type Diag = { scheduler: string; mail: { brevo: boolean; resend: boolean; from: boolean }; encryption: { app_key_configured: boolean }; google_drive: string }
type Perm = { id: string; subject_kind: string; subject_id: string; provider: string; tool: string; resource: string; action: string; allowed: boolean }
type Approval = { id: string; kind: string; requested_by: string; provider: string; action: string; resource: string | null; reason: string | null; risk: string; status: string; payload: { message?: string; repo?: string; files?: string[] }; created_at: string }
type Role = { id: string; name: string; instructions: string }
type Assign = { agent_id: string; role_name: string | null }
type Task = { id: string; agent_id: string; status: string; requested_label: string | null; source: string; error: string | null; created_at: string }
type Audit = { id: string; actor_label: string; category: string; action: string; created_at: string }

const Status = ({ kind, children }: { kind: 'ok' | 'bad' | 'wait' | 'off'; children: string }) => <span className={`plug-status ${kind}`}>{children}</span>

type DriveSt = { configured: boolean; connected: boolean; email?: string; limit?: number | null; usage?: number; free?: number | null; error?: string; redirect_uri?: string }
function DriveCard({ onToast }: { onToast: Toast }) {
  const [d, setD] = useState<DriveSt | null>(null)
  const load = useCallback(() => api<DriveSt>('gdrive_status').then(setD).catch(e => onToast((e as Error).message)), [onToast])
  useEffect(() => { void load() }, [load])
  const gb = (n: number) => n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${(n / 1e6).toFixed(1)} MB`
  const connect = () => api<{ url: string }>('gdrive_auth_url').then(r => { window.location.href = r.url }).catch(e => onToast((e as Error).message))
  return <div className="v2-card plug-card">
    <div className="plug-row"><b className="grow">Google Drive</b>{!d ? null : !d.configured ? <Status kind="wait">Awaiting credentials</Status> : d.connected ? (d.error ? <Status kind="bad">Needs attention</Status> : <Status kind="ok">Connected</Status>) : <Status kind="off">Not connected</Status>}</div>
    {d && !d.configured && <small>The app owner must create a Google OAuth client and add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Supabase secrets. Redirect URI to register: <code>{d.redirect_uri}</code></small>}
    {d?.configured && !d.connected && <small>Connect your own Google account. Files go into a "Sayed AI Team" folder and use your Drive space. This app can only see files it creates.</small>}
    {d?.connected && <small>{d.error ?? `${d.email} · ${d.limit == null ? `${gb(d.usage ?? 0)} used, no limit` : `${gb(d.usage ?? 0)} of ${gb(d.limit)} used (${gb(d.free ?? 0)} free)`}`}</small>}
    <div className="plug-row">
      {d?.configured && (!d.connected || d.error) && <button className="primary-button" onClick={() => void connect()}>{d.connected ? 'Reconnect' : 'Connect Google Drive'}</button>}
      {d?.connected && <button className="danger-button" onClick={() => { if (confirm('Disconnect Google Drive? Files already in Drive stay there, but they will no longer open from here.')) api('gdrive_disconnect').then(() => { onToast('Google Drive disconnected'); void load() }).catch(e => onToast((e as Error).message)) }}>Disconnect</button>}
    </div>
  </div>
}

function Integrations({ owner, onToast, go }: { owner: string; onToast: Toast; go: (p: string) => void }) {
  const [ov, setOv] = useState<Overview | null>(null)
  const [diag, setDiag] = useState<Diag | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    api<Overview>('overview').then(setOv).catch(e => setErr((e as Error).message))
    api<Diag>('diagnostics').then(setDiag).catch(() => undefined)
  }, [owner])
  if (err) return <div className="auth-error">{err}</div>
  if (!ov) return <p>Loading…</p>
  const gb = (n: number) => `${(n / 1e6).toFixed(1)} MB`
  return <div className="v2-grid">
    <div className="v2-card plug-card">
      <div className="plug-row"><Logo id="github"/><b className="grow">GitHub</b>{ov.github.connected ? (ov.github.health === 'ok' ? <Status kind="ok">Connected</Status> : <Status kind="bad">Needs attention</Status>) : <Status kind="off">Not connected</Status>}</div>
      <small>{ov.github.connected ? (ov.github.login ? `Signed in as ${ov.github.login}.` : ov.github.error) : 'Lets AI propose commits. You approve every push.'}</small>
      <button className="secondary-button" onClick={() => go('GitHub')}>{ov.github.connected ? 'Open GitHub' : 'Connect'}</button>
    </div>
    <div className="v2-card plug-card">
      <div className="plug-row"><Logo id="telegram"/><b className="grow">Telegram</b>{ov.telegram.connected ? <Status kind="ok">{ov.telegram.linked ? 'Connected' : 'Waiting for link'}</Status> : <Status kind="off">Not connected</Status>}</div>
      <small>{ov.telegram.bot ? `@${ov.telegram.bot}` : 'Chat with your AI team and approve pushes from your phone.'}</small>
      <div className="plug-row">
        <button className="secondary-button" onClick={() => go('Settings')}>{ov.telegram.connected ? 'Manage' : 'Connect'}</button>
        {ov.telegram.connected && <button className="danger-button" onClick={() => { if (confirm('Disconnect the Telegram bot?')) api('telegram_disconnect').then(() => { onToast('Telegram disconnected'); setOv({ ...ov, telegram: { connected: false, bot: null, linked: false } }) }).catch(e => onToast((e as Error).message)) }}>Disconnect</button>}
      </div>
    </div>
    <div className="v2-card plug-card">
      <div className="plug-row"><Logo id="supabase"/><b className="grow">Cloud storage</b><Status kind="ok">Built-in</Status></div>
      <small>{ov.storage ? `${gb(ov.storage.used_bytes)} used${ov.storage.quota_bytes != null ? ` of ${gb(ov.storage.quota_bytes)}` : ''}.` : 'Files are stored in your private bucket.'}</small>
      <button className="secondary-button" onClick={() => go('Cloud Library')}>Open library</button>
    </div>
    <DriveCard onToast={onToast}/>
    <div className="v2-card plug-card">
      <div className="plug-row"><b className="grow">Invitation email</b>{diag && ((diag.mail.brevo || diag.mail.resend) && diag.mail.from ? <Status kind="ok">Mail API</Status> : <Status kind="wait">Supabase mailer</Status>)}</div>
      <small>{diag && !(diag.mail.brevo || diag.mail.resend) ? 'If Supabase cannot send an email, you get a link to share manually.' : 'Invitations are sent through your mail API.'}</small>
    </div>
    <div className="v2-card plug-card">
      <div className="plug-row"><b className="grow">Scheduler</b>{diag?.scheduler ? <Status kind="ok">Running</Status> : <Status kind="off">Unknown</Status>}</div>
      <small>Runs your Automations every 15 minutes from inside Supabase.</small>
      <button className="secondary-button" onClick={() => go('Automations')}>Open automations</button>
    </div>
  </div>
}

function Mcp({ owner, onToast }: { owner: string; onToast: Toast }) {
  const { rows, load } = useRows<Conn>(() => supabase!.rpc('list_connections', { p_owner: owner }), [owner])
  const [f, setF] = useState({ url: '', key: '' })
  const [busy, setBusy] = useState('')
  const act = async (id: string, fn: () => Promise<unknown>, ok: string) => { setBusy(id); try { await fn(); await load(); onToast(ok) } catch (e) { onToast((e as Error).message) } setBusy('') }
  const servers = rows.filter(r => r.extra?.type === 'mcp')
  return <>
    <form className="v2-card" onSubmit={e => { e.preventDefault(); void act('new', async () => { await api('connect', { provider: 'custom', type: 'mcp', url: f.url, key: f.key }); setF({ url: '', key: '' }) }, 'MCP server connected') }}>
      <b>Add an MCP server</b>
      <small>Only public https servers are accepted. Tools that only read are available to AI automatically; anything that writes or executes needs a permission rule.</small>
      <input type="url" required placeholder="https://example.com/mcp" value={f.url} onChange={e => setF({ ...f, url: e.target.value })}/>
      <input type="password" autoComplete="off" placeholder="Access token (optional)" value={f.key} onChange={e => setF({ ...f, key: e.target.value })}/>
      <button className="primary-button" disabled={busy === 'new'}>{busy === 'new' ? 'Connecting…' : 'Connect'}</button>
    </form>
    {servers.length === 0 && <p>No MCP servers connected yet.</p>}
    {servers.map(s => <div className="v2-card" key={s.provider_id}>
      <div className="plug-row"><Logo id="mcp"/><b className="grow">{s.extra.name ?? s.provider_id}</b>{s.status === 'error' ? <Status kind="bad">Error</Status> : <Status kind="ok">Connected</Status>}</div>
      <small>{s.last_error ?? (s.last_tested_at ? `Last checked ${when(s.last_tested_at)}` : 'Not tested yet')}</small>
      <div className="plug-row">
        <button className="secondary-button" disabled={busy === s.provider_id} onClick={() => void act(s.provider_id, async () => { const r = await api<{ ok: boolean; error?: string }>('connection_test', { provider: s.provider_id }); if (!r.ok) throw new Error(r.error ?? 'Test failed') }, 'Connection test passed')}>Test</button>
        <button className="danger-button" onClick={() => { if (confirm('Disconnect this MCP server?')) void act(s.provider_id, () => api('disconnect', { provider: s.provider_id }), 'MCP server disconnected') }}>Disconnect</button>
      </div>
    </div>)}
  </>
}

type Ai = { provider: string; mention: string; mcp: boolean }
/** One switch per AI per tool, so every AI can have its own set of connectors. */
function Connectors({ onToast }: { onToast: Toast }) {
  const [ais, setAis] = useState<Ai[]>([])
  const [perms, setPerms] = useState<Perm[]>([])
  const load = useCallback(async () => {
    const [m, p] = await Promise.all([api<{ connections: Ai[] }>('models'), api<{ permissions: Perm[] }>('integrations')])
    setAis(m.connections.filter(c => !c.mcp)); setPerms(p.permissions)
  }, [])
  useEffect(() => { void load().catch(e => onToast((e as Error).message)) }, [load, onToast])
  const find = (ai: string, provider: string, action: string, allowed: boolean) => perms.find(x => x.subject_kind === 'agent' && x.subject_id === ai && x.provider === provider && x.action === action && x.tool === '*' && x.allowed === allowed)
  const cols: { key: string; label: string; hint: string; provider: string; action: string; defaultOn: boolean }[] = [
    { key: 'gh-r', label: 'GitHub read', hint: 'Read repos and files', provider: 'github', action: 'read', defaultOn: false },
    { key: 'gh-w', label: 'GitHub push request', hint: 'Ask to push (you still approve)', provider: 'github', action: 'write', defaultOn: false },
    { key: 'media', label: 'Files & images', hint: 'PDF, Word, Excel, pictures', provider: 'media', action: 'execute', defaultOn: true },
  ]
  const isOn = (ai: string, c: typeof cols[number]) => c.defaultOn ? !find(ai, c.provider, c.action, false) : !!find(ai, c.provider, c.action, true)
  const toggle = async (ai: string, c: typeof cols[number]) => {
    try {
      const on = isOn(ai, c)
      if (c.defaultOn) {
        if (on) await api('permission_set', { subject_kind: 'agent', subject_id: ai, provider: c.provider, tool: '*', permission_action: c.action, allowed: false })
        else { const r = find(ai, c.provider, c.action, false); if (r) await api('permission_remove', { id: r.id }) }
      } else if (on) { const r = find(ai, c.provider, c.action, true); if (r) await api('permission_remove', { id: r.id }) }
      else await api('permission_set', { subject_kind: 'agent', subject_id: ai, provider: c.provider, tool: '*', permission_action: c.action, allowed: true })
      await load(); onToast('Saved')
    } catch (e) { onToast((e as Error).message) }
  }
  return <>
    <div className="v2-card"><b>Connectors per AI</b><small>Choose which tools each AI may use. Memory and projects are always on for you; scheduling works for your own messages. Anything off here can still be requested — the AI will ask you and you approve in chat or Telegram.</small></div>
    {ais.length === 0 ? <p>Connect an AI in the AI Store first.</p> : <div className="v2-card"><table className="plug-table"><thead><tr><th>AI</th>{cols.map(c => <th key={c.key} title={c.hint}>{c.label}</th>)}</tr></thead><tbody>
      {ais.map(a => <tr key={a.provider}><td><b>{a.mention}</b></td>{cols.map(c => <td key={c.key}><label className="switch-line"><input type="checkbox" checked={isOn(a.mention, c)} onChange={() => void toggle(a.mention, c)}/> {isOn(a.mention, c) ? 'On' : 'Off'}</label></td>)}</tr>)}
    </tbody></table></div>}
  </>
}

function Permissions({ onToast }: { onToast: Toast }) {
  const [perms, setPerms] = useState<Perm[]>([])
  const [registry, setRegistry] = useState<{ id: string; name: string }[]>([])
  const blank = { subject_kind: 'agent', subject_id: '', provider: 'github', tool: '*', resource: '*', permission_action: 'read', allowed: true }
  const [f, setF] = useState(blank)
  const load = useCallback(async () => { const r = await api<{ permissions: Perm[]; registry: { id: string; name: string }[] }>('integrations'); setPerms(r.permissions); setRegistry(r.registry) }, [])
  useEffect(() => { void load().catch(e => onToast((e as Error).message)) }, [load, onToast])
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); await load(); onToast(ok) } catch (e) { onToast((e as Error).message) } }
  return <>
    <div className="v2-card">
      <b>How permissions work</b>
      <small>By default nothing is allowed. An explicit "deny" always wins over "allow". AI can never approve, deploy or manage credentials by itself.</small>
    </div>
    <form className="v2-card" onSubmit={e => { e.preventDefault(); void run(() => api('permission_set', { ...f, subject_id: f.subject_kind === 'workspace' ? '*' : f.subject_id }), 'Permission saved') }}>
      <div className="plug-row">
        <select value={f.subject_kind} onChange={e => setF({ ...f, subject_kind: e.target.value })}><option value="agent">AI</option><option value="user">User</option><option value="workspace">Everyone</option></select>
        {f.subject_kind !== 'workspace' && <input required placeholder={f.subject_kind === 'agent' ? 'AI name, e.g. gemini' : 'User id'} value={f.subject_id} onChange={e => setF({ ...f, subject_id: e.target.value })}/>}
        <select value={f.provider} onChange={e => setF({ ...f, provider: e.target.value })}>{['github', 'mcp', ...registry.map(r => r.id)].filter((v, i, a) => a.indexOf(v) === i).map(p => <option key={p}>{p}</option>)}</select>
        <select value={f.permission_action} onChange={e => setF({ ...f, permission_action: e.target.value })}>{ACTIONS.map(a => <option key={a}>{a}</option>)}</select>
        <select value={String(f.allowed)} onChange={e => setF({ ...f, allowed: e.target.value === 'true' })}><option value="true">Allow</option><option value="false">Deny</option></select>
        <button className="primary-button">Save rule</button>
      </div>
    </form>
    {perms.length === 0 ? <p>No rules yet.</p> : <div className="v2-card"><table className="plug-table"><thead><tr><th>Who</th><th>Service</th><th>Action</th><th>Result</th><th/></tr></thead><tbody>
      {perms.map(p => <tr key={p.id}><td>{p.subject_kind === 'workspace' ? 'Everyone' : `${p.subject_kind}: ${p.subject_id}`}</td><td>{p.provider}</td><td>{p.action}</td><td>{p.allowed ? <Status kind="ok">Allow</Status> : <Status kind="bad">Deny</Status>}</td><td><button className="danger-button" onClick={() => void run(() => api('permission_remove', { id: p.id }), 'Permission removed')}>Remove</button></td></tr>)}
    </tbody></table></div>}
  </>
}

function Approvals({ onToast }: { onToast: Toast }) {
  const [rows, setRows] = useState<Approval[]>([])
  const load = useCallback(async () => setRows((await api<{ approvals: Approval[] }>('approvals_list')).approvals), [])
  useEffect(() => { void load().catch(e => onToast((e as Error).message)) }, [load, onToast])
  const decide = async (id: string, approve: boolean) => {
    try { const r = await api<{ message?: string }>(approve ? 'approve' : 'reject', { id }); await load(); onToast(approve ? (r.message ?? 'Approved') : 'Request rejected') } catch (e) { onToast((e as Error).message) }
  }
  const pending = rows.filter(r => r.status === 'pending')
  return <>
    <b>Waiting for you ({pending.length})</b>
    {pending.length === 0 && <p>Nothing needs approval.</p>}
    {pending.map(a => <div className="v2-card" key={a.id}>
      <div className="plug-row"><b className="grow">{a.kind === 'github_push' ? 'GitHub push' : a.kind}</b><Status kind={a.risk === 'high' ? 'bad' : 'wait'}>{`${a.risk} risk`}</Status></div>
      <small>Requested by {a.requested_by} · {a.provider} · {a.action}{a.resource ? ` · ${a.resource}` : ''} · {when(a.created_at)}</small>
      {a.reason && <p>{a.reason}</p>}
      <div className="plug-row"><button className="primary-button" onClick={() => void decide(a.id, true)}>Approve</button><button className="danger-button" onClick={() => void decide(a.id, false)}>Reject</button></div>
    </div>)}
    <b>History</b>
    {rows.filter(r => r.status !== 'pending').slice(0, 20).map(a => <div className="v2-line" key={a.id}><b>{a.kind}</b><span>{a.requested_by} · {a.status} · {when(a.created_at)}</span></div>)}
  </>
}

function Roles({ owner, onToast }: { owner: string; onToast: Toast }) {
  const [roles, setRoles] = useState<Role[]>([])
  const [assign, setAssign] = useState<Assign[]>([])
  const agents = useRows<{ id: string }>(() => supabase!.rpc('agent_list', { p_owner: owner }), [owner])
  const [f, setF] = useState({ name: '', instructions: '' })
  const load = useCallback(async () => { const r = await api<{ roles: Role[]; current: Assign[] }>('roles_list'); setRoles(r.roles); setAssign(r.current) }, [])
  useEffect(() => { void load().catch(e => onToast((e as Error).message)) }, [load, onToast])
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); await load(); onToast(ok) } catch (e) { onToast((e as Error).message) } }
  const current = (agent: string) => assign.find(a => a.agent_id === agent)
  return <>
    <div className="v2-card"><b>AI roles are optional</b><small>No AI has a role until you give it one. In a chat you can also type <code>@/ai-role</code> to list roles or <code>@/ai-rc-new role Name: instructions</code> to create one.</small></div>
    <form className="v2-card" onSubmit={e => { e.preventDefault(); void run(async () => { await api('role_save', f); setF({ name: '', instructions: '' }) }, 'Role saved') }}>
      <b>Create a role</b>
      <input required maxLength={60} placeholder="Role name" value={f.name} onChange={e => setF({ ...f, name: e.target.value })}/>
      <textarea rows={3} maxLength={4000} placeholder="What should an AI in this role do?" value={f.instructions} onChange={e => setF({ ...f, instructions: e.target.value })}/>
      <div className="plug-row">
        <button className="primary-button">Save role</button>
        {['coder', 'researcher'].map(p => <button type="button" className="secondary-button" key={p} onClick={() => void run(() => api('role_save', { preset: p }), `${p} role added`)}>Add "{p}" preset</button>)}
      </div>
    </form>
    {roles.map(r => <div className="v2-card" key={r.id}><div className="plug-row"><b className="grow">{r.name}</b><button className="danger-button" onClick={() => { if (confirm(`Remove the role "${r.name}"? AIs using it will have no role.`)) void run(() => api('role_remove', { id: r.id }), 'Role removed') }}>Remove</button></div><small>{r.instructions || 'No instructions'}</small></div>)}
    <b>Assign roles</b>
    {agents.rows.length === 0 && <p>Connect an AI in the AI Store first.</p>}
    {agents.rows.map(a => <div className="v2-line" key={a.id}><b>{a.id}</b>
      <select value={roles.find(r => r.name === current(a.id)?.role_name)?.id ?? ''} onChange={e => void run(() => api('role_assign', { agent: a.id, roleId: e.target.value || null }), e.target.value ? 'Role assigned' : 'Role cleared')}>
        <option value="">No role</option>{roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select></div>)}
  </>
}

function Activity({ onToast }: { onToast: Toast }) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [logs, setLogs] = useState<Audit[]>([])
  const load = useCallback(async () => {
    setTasks((await api<{ tasks: Task[] }>('tasks_list', { limit: 15 })).tasks)
    setLogs((await api<{ logs: Audit[] }>('audit_list', { limit: 30 })).logs)
  }, [])
  useEffect(() => { void load().catch(e => onToast((e as Error).message)) }, [load, onToast])
  const kind = (s: string) => s === 'completed' ? 'ok' : s === 'failed' || s === 'cancelled' ? 'bad' : s === 'waiting_for_approval' ? 'wait' : 'off'
  return <>
    <b>AI tasks</b>
    {tasks.length === 0 && <p>No tasks yet.</p>}
    {tasks.map(t => <div className="v2-line" key={t.id}><b>{t.agent_id}</b><span>{t.requested_label ?? t.source} · {when(t.created_at)}{t.error ? ` · ${t.error}` : ''}</span><Status kind={kind(t.status)}>{t.status.replace(/_/g, ' ')}</Status>
      {(t.status === 'running' || t.status === 'pending') && <button className="danger-button" onClick={() => api('task_cancel', { id: t.id }).then(() => { onToast('Task cancelled'); void load() }).catch(e => onToast((e as Error).message))}>Cancel</button>}</div>)}
    <b>Audit log</b>
    {logs.map(l => <div className="v2-line" key={l.id}><b>{l.action}</b><span>{l.actor_label} · {l.category} · {when(l.created_at)}</span></div>)}
  </>
}

export function Plugins({ owner, onToast, go }: { owner: string; onToast: Toast; go: (p: string) => void }) {
  const [tab, setTab] = useState<Tab>('Integrations')
  return <>
    <Title sub="Connect services, control what AI may do, and review what it did.">Plugins</Title>
    <div className="plug-tabs" role="tablist">{TABS.map(t => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
    {tab === 'Integrations' && <Integrations owner={owner} onToast={onToast} go={go}/>}
    {tab === 'Connectors' && <Connectors onToast={onToast}/>}
    {tab === 'MCP servers' && <Mcp owner={owner} onToast={onToast}/>}
    {tab === 'Permissions' && <Permissions onToast={onToast}/>}
    {tab === 'Approvals' && <Approvals onToast={onToast}/>}
    {tab === 'AI Roles' && <Roles owner={owner} onToast={onToast}/>}
    {tab === 'Activity' && <Activity onToast={onToast}/>}
  </>
}

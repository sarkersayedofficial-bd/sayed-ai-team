import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, ExternalLink, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import { api, Logo } from './lib'

type Toast = (m: string) => void
type Link = { on: boolean; since: string | null }
type Ai = { provider: string; mention: string; name: string; tools: boolean; links: Record<string, Link> }
type Entry = { id: string; name: string; category: string; desc: string; logo: string; impl: 'builtin' | 'mcp' | 'none'; native: Record<string, { url: string; note?: string }>; mcp: { auth: 'token' | 'oauth' | 'none'; docs: string; tokenHelp: string | null } | null }
type Accounts = {
  github: { connected: boolean; login: string | null; oauth: boolean }
  gdrive: { connected: boolean; configured: boolean; email: string | null; error: string | null; redirect_uri: string }
  telegram: { connected: boolean; linked: boolean; bot: string | null }
  mcp: Record<string, { connected: boolean; error: string | null }>
}
type Overview = { ais: Ai[]; accounts: Accounts; catalog: Entry[]; ai_names: Record<string, string>; ai_notes: Record<string, { docs: string; browse: string }> }

const PROVIDERS = ['openai', 'anthropic', 'gemini', 'xai', 'perplexity']
const BLURB: Record<string, string> = {
  openai: "OpenAI's conversational AI for reasoning, coding and productivity.",
  anthropic: "Anthropic's AI assistant for thoughtful analysis, writing and coding.",
  gemini: "Google's multimodal AI for research, creation and Workspace.",
  xai: "xAI's real-time AI with access to up-to-date information.",
  perplexity: 'AI-powered search and research with cited answers.',
}
const ACCESS: Record<string, string> = {
  github: 'Read access. Every push needs your approval.', gdrive: 'Read-only. Limited to files this app created.', telegram: 'Replies in your linked chat only.',
}
const ago = (v: string | null) => {
  if (!v) return ''
  const s = Math.max(1, Math.round((Date.now() - new Date(v).getTime()) / 1000))
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`
}
const PENDING = 'sv-connect'

/** Brand mark: our own SVGs where we have them, otherwise the public Simple Icons CDN, otherwise a monogram. */
function Mark({ e, size = 22 }: { e: Entry; size?: number }) {
  const [bad, setBad] = useState(false)
  if (['github', 'telegram', 'gdrive', 'supabase', 'cloudflare'].includes(e.logo)) return <Logo id={e.logo} size={size}/>
  if (!bad) return <img width={size} height={size} src={`https://cdn.simpleicons.org/${e.logo}`} alt="" loading="lazy" onError={() => setBad(true)}/>
  return <Logo id={e.name.toLowerCase()} size={size}/>
}

/** What a connector looks like for one AI. */
type View = { e: Entry; on: boolean; since: string | null; native: boolean; custom: boolean; needsConfig: string | null }
function viewOf(e: Entry, ai: Ai, provider: string, acc: Accounts): View | null {
  const native = !!e.native[provider]
  const custom = e.impl !== 'none' && ai.tools
  if (!native && !custom) return null
  const link = ai.links[e.id]
  let needsConfig: string | null = null
  if (custom) {
    if (e.id === 'gdrive' && !acc.gdrive.configured) needsConfig = 'Needs Google OAuth credentials on the server'
    else if (e.impl === 'mcp' && e.mcp?.auth === 'oauth' && !acc.mcp[e.id]?.connected) needsConfig = 'Needs an access token (server uses OAuth)'
  }
  return { e, on: !!link?.on, since: link?.since ?? null, native, custom, needsConfig }
}

export function ConnectorsHome({ onToast, go }: { onToast: Toast; go: (p: string) => void }) {
  const [ov, setOv] = useState<Overview | null>(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<string | null>(() => { try { const p = JSON.parse(sessionStorage.getItem(PENDING + '-open') ?? 'null'); sessionStorage.removeItem(PENDING + '-open'); return p } catch { return null } })
  const [synced, setSynced] = useState<Date | null>(null)
  const [q, setQ] = useState('')
  const [st, setSt] = useState<'any' | 'on' | 'off'>('any')
  const load = useCallback(async () => {
    try { setOv(await api<Overview>('connectors_overview')); setSynced(new Date()); setErr('') } catch (e) { setErr((e as Error).message) }
  }, [])
  useEffect(() => { void load() }, [load])
  const rows = useMemo(() => {
    if (!ov) return []
    const stub = (p: string): Ai => ({ provider: p, mention: '', name: ov.ai_names[p] ?? p, tools: false, links: {} })
    const extra = ov.ais.filter(a => !PROVIDERS.includes(a.provider))
    return [...PROVIDERS.map(p => ({ id: p, ai: ov.ais.find(a => a.provider === p) ?? stub(p), added: ov.ais.some(a => a.provider === p) })), ...extra.map(a => ({ id: a.provider, ai: a, added: true }))]
  }, [ov])
  if (err) return <div className="auth-error">{err}</div>
  if (!ov) return <p>Loading…</p>
  const row = rows.find(r => r.id === open)
  if (row) return <ProviderPage ai={row.ai} added={row.added} ov={ov} reload={load} synced={synced} onToast={onToast} back={() => setOpen(null)} go={go}/>
  const shown = rows.filter(r => r.ai.name.toLowerCase().includes(q.toLowerCase()) && (st === 'any' || (st === 'on') === r.added))
  return <div className="cx">
    <nav className="cx-crumbs" aria-label="Breadcrumb"><span>Plugins</span></nav>
    <div className="cx-bar">
      <label className="cx-search"><Search size={16}/><input placeholder="Search AI providers…" value={q} onChange={e => setQ(e.target.value)}/></label>
      <select aria-label="Filter by status" value={st} onChange={e => setSt(e.target.value as typeof st)}><option value="any">All status</option><option value="on">Connected</option><option value="off">Not connected</option></select>
      <button className="secondary-button" onClick={() => go('AI Store')}>Manage AI providers</button>
    </div>
    <div className="cx-section"><h3>AI Providers <span className="cx-count">{rows.length}</span></h3><small>Select a provider to view its connectors</small></div>
    <div className="cx-grid cx-grid-ai">
      {shown.map(r => {
        const views = ov.catalog.map(e => viewOf(e, r.ai, r.id, ov.accounts)).filter(Boolean) as View[]
        const on = views.filter(v => v.on).length
        return <div key={r.id} className="v2-card cx-pcard">
          <div className="cx-pcard-top"><span className="cx-logo cx-logo-lg"><Logo id={r.id} size={30}/></span>
            <div className="cx-title"><b>{r.ai.name}</b><span className={`plug-status ${r.added ? 'ok' : 'off'}`}>{r.added ? 'Connected' : 'Not connected'}</span></div></div>
          <p>{BLURB[r.id] ?? 'Connected AI provider'}</p>
          <div className="cx-stats"><div><small>Available connectors</small><b>{views.length}</b></div><div><small>Connected</small><b>{on}</b><i className="cx-bar-meter"><u style={{ width: views.length ? `${Math.round(on / views.length * 100)}%` : 0 }}/></i></div></div>
          <div className="cx-actions"><button className="primary-button" onClick={() => setOpen(r.id)}>View connectors <ArrowRight size={14}/></button></div>
        </div>
      })}
      {shown.length === 0 && <p className="cx-empty">No providers match.</p>}
      <div className="cx-pcard cx-more"><b>More coming soon</b><small>Any AI you add in the AI Store appears here automatically.</small><button className="secondary-button" onClick={() => go('AI Store')}>Open AI Store</button></div>
    </div>
    <p className="cx-foot"><ShieldCheck size={14}/> Connectors marked "Native" belong to the AI vendor's own app and are managed there. "Custom" connectors run on your Sayvonex server; credentials never reach the browser.</p>
  </div>
}

function ProviderPage({ ai, added, ov, reload, synced, onToast, back, go }: { ai: Ai; added: boolean; ov: Overview; reload: () => Promise<void>; synced: Date | null; onToast: Toast; back: () => void; go: (p: string) => void }) {
  const [tab, setTab] = useState<'all' | 'on' | 'off'>('all')
  const [filter, setFilter] = useState<'any' | 'on' | 'off' | 'native'>('any')
  const [cat, setCat] = useState('All')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [modal, setModal] = useState<{ kind: 'telegram' | 'github' | 'drive' | 'details' | 'disconnect' | 'mcp'; e: Entry; remaining?: number } | null>(null)
  const p = ai.provider
  const views = useMemo(() => ov.catalog.map(e => viewOf(e, ai, p, ov.accounts)).filter(Boolean) as View[], [ov, ai, p])
  const cats = ['All', ...[...new Set(views.map(v => v.e.category))].sort()]
  const connected = views.filter(v => v.on).length
  const shown = views.filter(v =>
    (tab === 'all' || (tab === 'on') === v.on) &&
    (filter === 'any' || (filter === 'native' ? v.native && !v.custom : (filter === 'on') === v.on)) &&
    (cat === 'All' || v.e.category === cat) &&
    (`${v.e.name} ${v.e.desc} ${v.e.category}`.toLowerCase().includes(q.toLowerCase())))
  const fail = (e: unknown) => { onToast((e as Error).message); setBusy(null) }
  const notes = ov.ai_notes[p]

  const enable = async (e: Entry) => {
    await api('connector_enable', { ai: ai.mention, connector: e.id })
    await reload(); setBusy(null); setModal(null)
    onToast(`${e.name} connected to ${ai.name}`)
  }
  const startAuth = async (e: Entry) => {
    try { sessionStorage.setItem(PENDING, JSON.stringify({ ai: ai.mention, provider: ai.provider, connector: e.id })) } catch { /* private mode */ }
    const r = await api<{ url: string }>(e.id === 'github' ? 'github_oauth_url' : 'gdrive_auth_url')
    window.location.href = r.url
  }
  const accountReady = (e: Entry) => e.impl === 'mcp' ? !!ov.accounts.mcp[e.id]?.connected : !!(ov.accounts as unknown as Record<string, { connected: boolean }>)[e.id]?.connected
  const connect = async (e: Entry) => {
    if (!added) return onToast(`Add ${ai.name} in the AI Store first.`)
    setBusy(e.id)
    try {
      if (accountReady(e)) return await enable(e)
      setBusy(null)
      if (e.impl === 'mcp') return setModal({ kind: 'mcp', e })
      if (e.id === 'telegram') return setModal({ kind: 'telegram', e })
      if (e.id === 'github') return ov.accounts.github.oauth ? (setBusy(e.id), await startAuth(e)) : setModal({ kind: 'github', e })
      if (!ov.accounts.gdrive.configured) return setModal({ kind: 'drive', e })
      setBusy(e.id); await startAuth(e)
    } catch (err) { fail(err) }
  }
  const disconnect = async (e: Entry, alsoAccount: boolean) => {
    setBusy(e.id)
    try {
      await api('connector_disable', { ai: ai.mention, connector: e.id })
      if (alsoAccount) await api(e.impl === 'mcp' ? 'connector_account_disconnect' : e.id === 'github' ? 'github_disconnect' : e.id === 'gdrive' ? 'gdrive_disconnect' : 'telegram_disconnect', e.impl === 'mcp' ? { connector: e.id } : undefined)
      await reload(); setBusy(null); setModal(null)
      onToast(`${e.name} turned off for ${ai.name}${alsoAccount ? ' and the stored login was removed' : ''}`)
    } catch (err) { fail(err) }
  }
  const askDisconnect = (e: Entry) => setModal({ kind: 'disconnect', e, remaining: ov.ais.filter(a => a.mention !== ai.mention && a.links[e.id]?.on).length })
  const detailsLink = (e: Entry) => e.id === 'github' ? { url: ov.accounts.github.oauth ? 'https://github.com/settings/applications' : 'https://github.com/settings/tokens', label: 'GitHub settings' }
    : e.id === 'gdrive' ? { url: 'https://myaccount.google.com/permissions', label: 'Google account permissions' }
    : e.id === 'telegram' ? { url: ov.accounts.telegram.bot ? `https://t.me/${ov.accounts.telegram.bot}` : 'https://t.me/BotFather', label: 'Your Telegram bot' }
    : { url: e.mcp?.docs ?? '#', label: `${e.name} documentation` }

  return <div className="cx">
    <nav className="cx-crumbs" aria-label="Breadcrumb"><button onClick={back}>Plugins</button><ChevronRight size={13}/><span aria-current="page">{ai.name}</span></nav>
    <header className="cx-head">
      <button className="icon-button cx-back" onClick={back} aria-label="Back to Plugins"><ArrowLeft size={18}/></button>
      <span className="cx-logo cx-logo-lg"><Logo id={p} size={30}/></span>
      <div className="cx-title"><h2>{ai.name} Connectors</h2><small>Manage connected tools and integrations for {ai.name}.</small></div>
      <span className="cx-pill">{connected} of {views.length} connected</span>
    </header>

    {!added && <div className="v2-card cx-note"><b>{ai.name} is not added yet</b><small>You can browse its connectors, but connecting needs the AI first. <button className="link-button" onClick={() => go('AI Store')}>Open AI Store</button></small></div>}
    {added && !ai.tools && <div className="v2-card cx-note"><b>Custom connectors are not available for {ai.name}</b><small>This AI cannot call tools through its API, so Sayvonex cannot hand it any. Its own native connectors are still listed below and are managed inside {ai.name}.</small></div>}

    <div className="cx-bar">
      <label className="cx-search"><Search size={16}/><input placeholder="Search connectors…" value={q} onChange={e => setQ(e.target.value)}/></label>
      <select aria-label="Filter by status" value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
        <option value="any">All status</option><option value="on">Connected</option><option value="off">Not connected</option><option value="native">Native only</option>
      </select>
      <span className="cx-sync">Last synced {synced ? synced.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}
        <button className="icon-button" aria-label="Refresh" onClick={() => void reload().then(() => onToast('Connectors refreshed'))}><RefreshCw size={14}/></button></span>
    </div>
    <div className="cx-chips" role="tablist" aria-label="Categories">{cats.map(c => <button key={c} role="tab" aria-selected={cat === c} className={cat === c ? 'on' : ''} onClick={() => setCat(c)}>{c}</button>)}</div>
    <div className="cx-tabs" role="tablist">{([['all', 'All'], ['on', 'Connected'], ['off', 'Not connected']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>

    <div className="cx-grid">
      {shown.map(v => {
        const { e, on } = v
        const nat = e.native[p]
        return <div key={e.id} className="v2-card cx-card">
          <div className="cx-card-top"><span className="cx-logo cx-logo-brand"><Mark e={e} size={22}/></span><b>{e.name}</b>
            <span className={`plug-status ${on ? 'ok' : v.custom ? 'off' : 'wait'}`}>{on ? 'Connected' : v.custom ? 'Not connected' : 'Native only'}</span></div>
          <p>{e.desc}</p>
          <div className="cx-badges">
            {v.native && <span className="cx-tag native" title={`Built into ${ai.name} by its vendor`}>Native</span>}
            {v.custom && <span className="cx-tag custom" title="Run by Sayvonex on your server">Custom integration</span>}
            {v.needsConfig && !on && <span className="cx-tag config" title={v.needsConfig}>Needs configuration</span>}
            <span className="cx-tag">{e.category}</span>
          </div>
          <small className="cx-meta">{on ? `Connected ${ago(v.since)}`.trim() : v.custom ? (v.needsConfig ?? ACCESS[e.id] ?? 'Read access by default. Writes need your approval.') : `Managed inside ${ai.name}. Sayvonex cannot connect or revoke it.`}</small>
          <div className="cx-actions">
            {on ? <>
              <button className="secondary-button" onClick={() => setModal({ kind: 'details', e })}>Details</button>
              <button className="danger-button" disabled={busy === e.id} onClick={() => askDisconnect(e)}>Disconnect</button>
            </> : v.custom
              ? <button className="primary-button" disabled={busy === e.id} onClick={() => void connect(e)}>{busy === e.id ? 'Connecting…' : 'Connect'}</button>
              : <a className="secondary-button" href={nat!.url} target="_blank" rel="noreferrer noopener">How to enable in {ai.name} <ExternalLink size={13}/></a>}
          </div>
        </div>
      })}
      {shown.length === 0 && <p className="cx-empty">No connectors match your search.</p>}
    </div>
    {notes && <p className="cx-foot"><ExternalLink size={14}/> <span>This list covers connectors verified in {ai.name}'s official documentation. <a href={notes.docs} target="_blank" rel="noreferrer noopener">{notes.browse}</a>.</span></p>}
    <p className="cx-foot"><ShieldCheck size={14}/> Read access by default. Pushes and any other change need your approval.</p>

    {modal?.kind === 'details' && <Modal title={`${modal.e.name} · ${ai.name}`} close={() => setModal(null)}>
      <dl className="cx-dl">
        <dt>Status</dt><dd>Connected {ago(ai.links[modal.e.id]?.since ?? null)}</dd>
        <dt>Type</dt><dd>Custom integration, run by Sayvonex{modal.e.native[p] ? ` (${ai.name} also has its own native version)` : ` (not a native ${ai.name} connector)`}</dd>
        <dt>Account</dt><dd>{modal.e.id === 'github' ? (ov.accounts.github.login ?? '—') : modal.e.id === 'gdrive' ? (ov.accounts.gdrive.email ?? '—') : modal.e.id === 'telegram' ? (ov.accounts.telegram.bot ? `@${ov.accounts.telegram.bot}` : '—') : 'Access token (stored encrypted)'}</dd>
        <dt>Access</dt><dd>{ACCESS[modal.e.id] ?? 'Read access. Tools that change data stay hidden until you grant this AI permission, and you approve them.'}</dd>
      </dl>
      <div className="cx-actions"><a className="secondary-button" href={detailsLink(modal.e).url} target="_blank" rel="noreferrer noopener">Open {detailsLink(modal.e).label} <ExternalLink size={14}/></a>
        <button className="secondary-button" onClick={() => setModal(null)}>Close</button></div>
    </Modal>}
    {modal?.kind === 'disconnect' && <Modal title={`Disconnect ${modal.e.name}?`} close={() => setModal(null)}>
      <p>{ai.name} will no longer be able to use {modal.e.name}.</p>
      {modal.remaining === 0 && <p className="cx-warn">No other AI uses {modal.e.name}. You can also remove the stored login so nothing is left behind{modal.e.id === 'gdrive' ? ' (Google access is revoked)' : ''}.</p>}
      <div className="cx-actions">
        <button className="secondary-button" onClick={() => setModal(null)}>Cancel</button>
        <button className="danger-button" disabled={busy === modal.e.id} onClick={() => void disconnect(modal.e, false)}>Disconnect {ai.name} only</button>
        {modal.remaining === 0 && <button className="danger-button" disabled={busy === modal.e.id} onClick={() => void disconnect(modal.e, true)}>Disconnect and remove login</button>}
      </div>
    </Modal>}
    {modal?.kind === 'github' && <TokenModal title="Connect GitHub" busy={busy === 'github'} close={() => setModal(null)}
      help={<>GitHub sign-in (OAuth) is not set up on this server, so use a personal access token. Create one with the <b>repo</b> scope at <a href="https://github.com/settings/tokens" target="_blank" rel="noreferrer noopener">github.com/settings/tokens</a>. It is stored encrypted on the server.</>}
      onSubmit={async t => { setBusy('github'); try { await api('github_connect', { token: t }); await enable(modal.e) } catch (e) { fail(e) } }}/>}
    {modal?.kind === 'mcp' && modal.e.mcp && <TokenModal title={`Connect ${modal.e.name}`} busy={busy === modal.e.id} close={() => setModal(null)} optional={modal.e.mcp.auth === 'none'}
      help={<>{modal.e.mcp.auth === 'oauth' ? <>{modal.e.name}'s official server signs in with OAuth, which Sayvonex cannot run yet. This only works if you already hold an access token for it. </> : null}{modal.e.mcp.tokenHelp ?? ''} See the <a href={modal.e.mcp.docs} target="_blank" rel="noreferrer noopener">official documentation</a>. The token is tested first, then stored encrypted on the server.</>}
      onSubmit={async t => { setBusy(modal.e.id); try { await api('connector_account_connect', { connector: modal.e.id, token: t }); await enable(modal.e) } catch (e) { fail(e) } }}/>}
    {modal?.kind === 'telegram' && <TelegramModal busy={busy === 'telegram'} close={() => setModal(null)} onDone={async () => { setBusy('telegram'); try { await enable(modal.e) } catch (e) { fail(e) } }}/>}
    {modal?.kind === 'drive' && <Modal title="Google Drive needs configuration" close={() => setModal(null)}>
      <p>The server owner needs to create a Google OAuth client and add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> as Supabase Edge Function secrets.</p>
      <p>Register this redirect URI: <code>{ov.accounts.gdrive.redirect_uri}</code> and enable the Google Drive API.</p>
      <div className="cx-actions"><button className="secondary-button" onClick={() => setModal(null)}>Close</button></div>
    </Modal>}
  </div>
}

function Modal({ title, close, children }: { title: string; close: () => void; children: React.ReactNode }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && close(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [close])
  return <div className="cx-modal-bg" onMouseDown={e => e.target === e.currentTarget && close()}><div className="v2-card cx-modal" role="dialog" aria-modal="true" aria-label={title}><h3>{title}</h3>{children}</div></div>
}

function TokenModal({ title, help, busy, close, onSubmit, optional }: { title: string; help: React.ReactNode; busy: boolean; close: () => void; onSubmit: (t: string) => void; optional?: boolean }) {
  const [t, setT] = useState('')
  return <Modal title={title} close={close}><p>{help}</p>
    <input type="password" autoComplete="off" placeholder="Paste token" value={t} onChange={e => setT(e.target.value)}/>
    <div className="cx-actions"><button className="secondary-button" onClick={close}>Cancel</button><button className="primary-button" disabled={busy || (!optional && t.trim().length < 10)} onClick={() => onSubmit(t.trim())}>{busy ? 'Connecting…' : 'Connect'}</button></div></Modal>
}

function TelegramModal({ busy, close, onDone }: { busy: boolean; close: () => void; onDone: () => void }) {
  const [t, setT] = useState('')
  const [res, setRes] = useState<{ bot: string; code: string } | null>(null)
  const [err, setErr] = useState('')
  const go = async () => { setErr(''); try { setRes(await api<{ bot: string; code: string }>('telegram_connect', { token: t.trim() })) } catch (e) { setErr((e as Error).message) } }
  return <Modal title="Connect Telegram" close={close}>
    {!res ? <>
      <p>Create a bot with <a href="https://t.me/BotFather" target="_blank" rel="noreferrer noopener">@BotFather</a> (send /newbot) and paste its token. It is stored encrypted on the server.</p>
      <input type="password" autoComplete="off" placeholder="123456:ABC…" value={t} onChange={e => setT(e.target.value)}/>
      {err && <div className="auth-error">{err}</div>}
      <div className="cx-actions"><button className="secondary-button" onClick={close}>Cancel</button><button className="primary-button" disabled={t.trim().length < 20} onClick={() => void go()}>Connect bot</button></div>
    </> : <>
      <p>Bot <b>@{res.bot}</b> is connected. Open it in Telegram and send this message once to link your chat:</p>
      <code className="cx-code">/link {res.code}</code>
      <div className="cx-actions"><button className="primary-button" disabled={busy} onClick={onDone}>{busy ? 'Connecting…' : 'Done'}</button></div>
    </>}
  </Modal>
}

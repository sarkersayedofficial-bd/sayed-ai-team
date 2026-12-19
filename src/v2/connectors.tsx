import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, ChevronRight, ExternalLink, RefreshCw, ShieldCheck } from 'lucide-react'
import { api, Logo } from './lib'

type Toast = (m: string) => void
type Link = { on: boolean; since: string | null }
type Ai = { provider: string; mention: string; name: string; tools: boolean; links: Record<string, Link> }
type Accounts = {
  github: { connected: boolean; login: string | null; oauth: boolean }
  gdrive: { connected: boolean; configured: boolean; email: string | null; error: string | null; redirect_uri: string }
  telegram: { connected: boolean; linked: boolean; bot: string | null }
}
type Overview = { ais: Ai[]; accounts: Accounts }
type CId = 'github' | 'gdrive' | 'telegram'

const BLURB: Record<string, string> = {
  openai: 'GPT models from OpenAI', anthropic: 'Claude models from Anthropic', gemini: 'Gemini models from Google',
  xai: 'Grok models from xAI', perplexity: 'Search-grounded answers from Perplexity',
}
const CONNECTORS: { id: CId; name: string; logo: string; desc: string; access: string }[] = [
  { id: 'github', name: 'GitHub', logo: 'github', desc: 'Read repositories and files, and propose commits.', access: 'Read access. Every push needs your approval.' },
  { id: 'gdrive', name: 'Google Drive', logo: 'gdrive', desc: 'Read files that Sayvonex saved in your Drive folder.', access: 'Read-only. Limited to files this app created.' },
  { id: 'telegram', name: 'Telegram', logo: 'telegram', desc: 'Let this AI answer you in your Telegram bot.', access: 'Replies in your linked chat only.' },
]
const DETAILS: Record<CId, (a: Accounts) => { url: string; label: string }> = {
  github: a => a.github.oauth ? { url: 'https://github.com/settings/applications', label: 'GitHub authorized apps' } : { url: 'https://github.com/settings/tokens', label: 'GitHub access tokens' },
  gdrive: () => ({ url: 'https://myaccount.google.com/permissions', label: 'Google account permissions' }),
  telegram: a => ({ url: a.telegram.bot ? `https://t.me/${a.telegram.bot}` : 'https://t.me/BotFather', label: a.telegram.bot ? 'Your bot on Telegram' : 'BotFather' }),
}
const accountOf = (c: CId, a: Accounts) => a[c].connected
const ago = (v: string | null) => {
  if (!v) return ''
  const s = Math.max(1, Math.round((Date.now() - new Date(v).getTime()) / 1000))
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`
}
const PENDING = 'sv-connect'

export function ConnectorsHome({ onToast, go }: { onToast: Toast; go: (p: string) => void }) {
  const [ov, setOv] = useState<Overview | null>(null)
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<string | null>(() => { try { const p = JSON.parse(sessionStorage.getItem(PENDING + '-open') ?? 'null'); sessionStorage.removeItem(PENDING + '-open'); return p } catch { return null } })
  const [synced, setSynced] = useState<Date | null>(null)
  const load = useCallback(async () => {
    try { setOv(await api<Overview>('connectors_overview')); setSynced(new Date()); setErr('') } catch (e) { setErr((e as Error).message) }
  }, [])
  useEffect(() => { void load() }, [load])
  if (err) return <div className="auth-error">{err}</div>
  if (!ov) return <p>Loading…</p>
  const ai = ov.ais.find(a => a.provider === open)
  if (ai) return <ProviderPage ai={ai} ov={ov} reload={load} synced={synced} onToast={onToast} back={() => setOpen(null)}/>
  const known = ['openai', 'anthropic', 'gemini', 'xai', 'perplexity']
  const list = [...ov.ais].sort((a, b) => (known.indexOf(a.provider) + 1 || 99) - (known.indexOf(b.provider) + 1 || 99))
  const missing = known.filter(k => !ov.ais.some(a => a.provider === k))
  return <div className="cx">
    <nav className="cx-crumbs" aria-label="Breadcrumb"><span>Plugins</span></nav>
    <div className="cx-grid cx-grid-ai">
      {list.map(a => {
        const n = CONNECTORS.filter(c => a.links[c.id]?.on).length
        return <button key={a.provider} className="v2-card cx-ai" onClick={() => setOpen(a.provider)}>
          <span className="cx-logo"><Logo id={a.provider} size={26}/></span>
          <span className="cx-ai-text"><b>{a.name}</b><small>{BLURB[a.provider] ?? 'Connected AI'}</small>
            <em>{a.tools ? `${n} of ${CONNECTORS.length} connectors connected` : 'Connectors not supported'}</em></span>
          <ArrowRight size={18} className="cx-arrow"/>
        </button>
      })}
      {missing.map(k => <div key={k} className="v2-card cx-ai cx-dim">
        <span className="cx-logo"><Logo id={k} size={26}/></span>
        <span className="cx-ai-text"><b>{{ openai: 'ChatGPT', anthropic: 'Claude', gemini: 'Gemini', xai: 'Grok', perplexity: 'Perplexity' }[k]}</b><small>{BLURB[k]}</small><em>Add this AI in the AI Store first</em></span>
        <button className="secondary-button" onClick={() => go('AI Store')}>AI Store</button>
      </div>)}
    </div>
    <p className="cx-foot"><ShieldCheck size={14}/> Connectors are custom integrations run by Sayvonex on the server. They are not the AI vendors' own native connectors, and your credentials never reach the browser.</p>
  </div>
}

function ProviderPage({ ai, ov, reload, synced, onToast, back }: { ai: Ai; ov: Overview; reload: () => Promise<void>; synced: Date | null; onToast: Toast; back: () => void }) {
  const [tab, setTab] = useState<'all' | 'on' | 'off'>('all')
  const [filter, setFilter] = useState<'any' | 'on' | 'off'>('any')
  const [busy, setBusy] = useState<string | null>(null)
  const [modal, setModal] = useState<{ kind: 'telegram' | 'github' | 'drive' | 'details' | 'disconnect'; c: CId; remaining?: number } | null>(null)
  const state = (c: CId) => ai.links[c]?.on
  const total = CONNECTORS.length
  const connected = CONNECTORS.filter(c => state(c.id)).length
  const shown = useMemo(() => CONNECTORS.filter(c => (tab === 'all' || (tab === 'on') === !!state(c.id)) && (filter === 'any' || (filter === 'on') === !!state(c.id))), [tab, filter, ai]) // eslint-disable-line react-hooks/exhaustive-deps
  const fail = (e: unknown) => { onToast((e as Error).message); setBusy(null) }

  const enable = async (c: CId) => {
    await api('connector_enable', { ai: ai.mention, connector: c })
    await reload(); setBusy(null); setModal(null)
    onToast(`${CONNECTORS.find(x => x.id === c)!.name} connected to ${ai.name}`)
  }
  const startAuth = async (c: CId) => {
    try { sessionStorage.setItem(PENDING, JSON.stringify({ ai: ai.mention, provider: ai.provider, connector: c })) } catch { /* private mode */ }
    const r = await api<{ url: string }>(c === 'github' ? 'github_oauth_url' : 'gdrive_auth_url')
    window.location.href = r.url
  }
  const connect = async (c: CId) => {
    setBusy(c)
    try {
      if (accountOf(c, ov.accounts)) return await enable(c)
      setBusy(null)
      if (c === 'telegram') return setModal({ kind: 'telegram', c })
      if (c === 'github') return ov.accounts.github.oauth ? (setBusy(c), await startAuth(c)) : setModal({ kind: 'github', c })
      if (!ov.accounts.gdrive.configured) return setModal({ kind: 'drive', c })
      setBusy(c); await startAuth(c)
    } catch (e) { fail(e) }
  }
  const disconnect = async (c: CId, alsoAccount: boolean) => {
    setBusy(c)
    try {
      await api('connector_disable', { ai: ai.mention, connector: c })
      if (alsoAccount) await api(c === 'github' ? 'github_disconnect' : c === 'gdrive' ? 'gdrive_disconnect' : 'telegram_disconnect')
      await reload(); setBusy(null); setModal(null)
      onToast(`${CONNECTORS.find(x => x.id === c)!.name} turned off for ${ai.name}${alsoAccount ? ' and the account link was revoked' : ''}`)
    } catch (e) { fail(e) }
  }
  const askDisconnect = async (c: CId) => {
    // How many other AIs still use it decides whether to offer revoking the stored credential too.
    const others = ov.ais.filter(a => a.mention !== ai.mention && a.links[c]?.on).length
    setModal({ kind: 'disconnect', c, remaining: others })
  }
  const name = (c: CId) => CONNECTORS.find(x => x.id === c)!.name

  return <div className="cx">
    <nav className="cx-crumbs" aria-label="Breadcrumb"><button onClick={back}>Plugins</button><ChevronRight size={13}/><span aria-current="page">{ai.name}</span></nav>
    <header className="cx-head">
      <button className="icon-button cx-back" onClick={back} aria-label="Back to Plugins"><ArrowLeft size={18}/></button>
      <span className="cx-logo cx-logo-lg"><Logo id={ai.provider} size={30}/></span>
      <div className="cx-title"><h2>{ai.name} Connectors</h2><small>Choose which tools {ai.name} can use through Sayvonex.</small></div>
      {ai.tools && <span className="cx-pill">{connected} of {total} connected</span>}
    </header>

    {!ai.tools ? <div className="v2-card cx-note"><b>{ai.name} cannot use connectors</b><small>This AI does not support tool calls through its API, so there is nothing Sayvonex could hand it. It still works as a normal chat AI.</small></div> : <>
      <div className="cx-bar">
        <select aria-label="Filter by status" value={filter} onChange={e => setFilter(e.target.value as typeof filter)}>
          <option value="any">All statuses</option><option value="on">Connected</option><option value="off">Not connected</option>
        </select>
        <div className="cx-tabs" role="tablist">{([['all', 'All'], ['on', 'Connected'], ['off', 'Not connected']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
        <span className="cx-sync">Last synced {synced ? synced.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '—'}
          <button className="icon-button" aria-label="Refresh" onClick={() => void reload().then(() => onToast('Connectors refreshed'))}><RefreshCw size={14}/></button></span>
      </div>
      <div className="cx-grid">
        {shown.map(c => {
          const on = !!state(c.id)
          return <div key={c.id} className="v2-card cx-card">
            <div className="cx-card-top"><span className="cx-logo"><Logo id={c.logo} size={22}/></span><b>{c.name}</b><span className={`plug-status ${on ? 'ok' : 'off'}`}>{on ? 'Connected' : 'Not connected'}</span></div>
            <p>{c.desc}</p>
            <small className="cx-meta">{on ? `Connected ${ago(ai.links[c.id].since) || ''}`.trim() : c.access}</small>
            <small className="cx-badge">Custom integration</small>
            <div className="cx-actions">
              {on ? <>
                <button className="secondary-button" onClick={() => setModal({ kind: 'details', c: c.id })}>Details</button>
                <button className="danger-button" disabled={busy === c.id} onClick={() => void askDisconnect(c.id)}>Disconnect</button>
              </> : <button className="primary-button" disabled={busy === c.id} onClick={() => void connect(c.id)}>{busy === c.id ? 'Connecting…' : 'Connect'}</button>}
            </div>
          </div>
        })}
        {shown.length === 0 && <p className="cx-empty">No connectors match this filter.</p>}
      </div>
      <p className="cx-foot"><ShieldCheck size={14}/> Read access by default. Pushes and any other change need your approval. More services (for example Gmail, Calendar, Vercel, Netlify) will appear here once they are built.</p>
    </>}

    {modal?.kind === 'details' && <Modal title={`${name(modal.c)} · ${ai.name}`} close={() => setModal(null)}>
      <dl className="cx-dl">
        <dt>Status</dt><dd>Connected {ago(ai.links[modal.c].since)}</dd>
        <dt>Type</dt><dd>Custom integration, run by Sayvonex (not a native {ai.name} connector)</dd>
        <dt>Account</dt><dd>{modal.c === 'github' ? (ov.accounts.github.login ?? '—') : modal.c === 'gdrive' ? (ov.accounts.gdrive.email ?? '—') : (ov.accounts.telegram.bot ? `@${ov.accounts.telegram.bot}` : '—')}</dd>
        <dt>Access</dt><dd>{CONNECTORS.find(x => x.id === modal.c)!.access}</dd>
      </dl>
      <div className="cx-actions"><a className="secondary-button" href={DETAILS[modal.c](ov.accounts).url} target="_blank" rel="noreferrer noopener">Open {DETAILS[modal.c](ov.accounts).label} <ExternalLink size={14}/></a>
        <button className="secondary-button" onClick={() => setModal(null)}>Close</button></div>
    </Modal>}
    {modal?.kind === 'disconnect' && <Modal title={`Disconnect ${name(modal.c)}?`} close={() => setModal(null)}>
      <p>{ai.name} will no longer be able to use {name(modal.c)}.</p>
      {modal.remaining === 0 && <p className="cx-warn">No other AI uses {name(modal.c)}. You can also remove the stored login so nothing is left behind{modal.c === 'gdrive' ? ' (Google access is revoked)' : ''}.</p>}
      <div className="cx-actions">
        <button className="secondary-button" onClick={() => setModal(null)}>Cancel</button>
        <button className="danger-button" disabled={busy === modal.c} onClick={() => void disconnect(modal.c, false)}>Disconnect {ai.name} only</button>
        {modal.remaining === 0 && <button className="danger-button" disabled={busy === modal.c} onClick={() => void disconnect(modal.c, true)}>Disconnect and revoke account</button>}
      </div>
    </Modal>}
    {modal?.kind === 'github' && <TokenModal title="Connect GitHub" busy={busy === 'github'} close={() => setModal(null)}
      help={<>GitHub sign-in (OAuth) is not set up on this server, so use a personal access token. Create one with the <b>repo</b> scope at <a href="https://github.com/settings/tokens" target="_blank" rel="noreferrer noopener">github.com/settings/tokens</a>. It is stored encrypted on the server.</>}
      onSubmit={async t => { setBusy('github'); try { await api('github_connect', { token: t }); await enable('github') } catch (e) { fail(e) } }}/>}
    {modal?.kind === 'telegram' && <TelegramModal busy={busy === 'telegram'} close={() => setModal(null)} onDone={async () => { setBusy('telegram'); try { await enable('telegram') } catch (e) { fail(e) } }}/>}
    {modal?.kind === 'drive' && <Modal title="Google Drive is not set up" close={() => setModal(null)}>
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

function TokenModal({ title, help, busy, close, onSubmit }: { title: string; help: React.ReactNode; busy: boolean; close: () => void; onSubmit: (t: string) => void }) {
  const [t, setT] = useState('')
  return <Modal title={title} close={close}><p>{help}</p>
    <input type="password" autoComplete="off" placeholder="Paste token" value={t} onChange={e => setT(e.target.value)}/>
    <div className="cx-actions"><button className="secondary-button" onClick={close}>Cancel</button><button className="primary-button" disabled={busy || t.trim().length < 10} onClick={() => onSubmit(t.trim())}>{busy ? 'Connecting…' : 'Connect'}</button></div></Modal>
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

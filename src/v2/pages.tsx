import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { api, download, Logo, size, Title, useRows, when } from './lib'

type Toast = (m: string) => void
type Connection = { provider_id: string; key_hint: string; model: string | null; models: string[]; extra: { name?: string; logo?: string; type?: string; mention?: string } }
type Settings = { workspace_name: string; github_agents: string[]; github_login: string | null; telegram_bot: string | null; default_agent: string | null }
type Project = { id: string; name: string }

const PROVIDERS = [
  { id: 'gemini', name: 'Google Gemini', tier: 'Free / Paid', key: 'https://aistudio.google.com/apikey', billing: 'https://aistudio.google.com/usage' },
  { id: 'groq', name: 'Groq', tier: 'Free / Paid', key: 'https://console.groq.com/keys', billing: 'https://console.groq.com/settings/billing' },
  { id: 'openrouter', name: 'OpenRouter', tier: 'Free / Paid', key: 'https://openrouter.ai/keys', billing: 'https://openrouter.ai/settings/credits' },
  { id: 'mistral', name: 'Mistral', tier: 'Free / Paid', key: 'https://console.mistral.ai/api-keys', billing: 'https://console.mistral.ai/billing' },
  { id: 'openai', name: 'OpenAI (ChatGPT)', tier: 'Paid', key: 'https://platform.openai.com/api-keys', billing: 'https://platform.openai.com/settings/organization/billing' },
  { id: 'anthropic', name: 'Anthropic (Claude)', tier: 'Paid', key: 'https://console.anthropic.com/settings/keys', billing: 'https://console.anthropic.com/settings/billing' },
  { id: 'perplexity', name: 'Perplexity', tier: 'Paid', key: 'https://www.perplexity.ai/settings/api', billing: 'https://www.perplexity.ai/settings/api' },
  { id: 'xai', name: 'xAI (Grok)', tier: 'Paid', key: 'https://console.x.ai/', billing: 'https://console.x.ai/' , logo: 'https://cdn.simpleicons.org/x' },
  { id: 'deepseek', name: 'DeepSeek', tier: 'Paid / API credits', key: 'https://platform.deepseek.com/api_keys', billing: 'https://platform.deepseek.com/usage', logo: 'https://cdn.simpleicons.org/deepseek' },
  { id: 'together', name: 'Together AI', tier: 'Pay as you go', key: 'https://api.together.ai/settings/api-keys', billing: 'https://api.together.ai/billing', logo: 'https://cdn.simpleicons.org/together' },
  { id: 'fireworks', name: 'Fireworks AI', tier: 'Pay as you go', key: 'https://fireworks.ai/account/api-keys', billing: 'https://fireworks.ai/account/usage', logo: 'https://cdn.simpleicons.org/fireworks' },
  { id: 'cerebras', name: 'Cerebras', tier: 'Free / Paid', key: 'https://cloud.cerebras.ai/', billing: 'https://cloud.cerebras.ai/', logo: 'https://cdn.simpleicons.org/cerebras' },
  { id: 'sambanova', name: 'SambaNova', tier: 'Free / Paid', key: 'https://cloud.sambanova.ai/', billing: 'https://cloud.sambanova.ai/', logo: 'https://cdn.simpleicons.org/sambanova' },
  { id: 'deepinfra', name: 'DeepInfra', tier: 'Pay as you go', key: 'https://deepinfra.com/dash/api_keys', billing: 'https://deepinfra.com/dash', logo: 'https://cdn.simpleicons.org/deepinfra' },
]
const agentOf = (c: Connection) => c.provider_id === 'openai' ? 'chatgpt' : c.provider_id === 'anthropic' ? 'claude' : c.extra?.mention ?? c.provider_id
const useConnections = (owner: string) => useRows<Connection>(() => supabase!.rpc('list_connections', { p_owner: owner }), [owner])

export function useSettings(owner: string) {
  const [settings, setSettings] = useState<Settings>({ workspace_name: 'Sayed AI Team', github_agents: [], github_login: null, telegram_bot: null, default_agent: null })
  const load = async () => {
    const { data } = await supabase!.from('app_settings').select('*').eq('user_id', owner).maybeSingle()
    if (data) setSettings(data as Settings)
  }
  useEffect(() => { void load() }, [owner])
  const save = async (patch: Partial<Settings>) => {
    const { error } = await supabase!.from('app_settings').upsert({ user_id: owner, ...patch })
    if (error) throw new Error(error.message)
    await load()
  }
  return { settings, save, load }
}
export type SettingsHook = ReturnType<typeof useSettings>

export function Store({ owner, onToast }: { owner: string; onToast: Toast }) {
  const { rows, load } = useConnections(owner)
  const [keys, setKeys] = useState<Record<string, string>>({})
  const [custom, setCustom] = useState({ type: 'api', url: '', key: '' })
  const [busy, setBusy] = useState('')
  const connect = async (id: string, body: Record<string, unknown>) => {
    setBusy(id)
    try { await api('connect', body); setKeys(k => ({ ...k, [id]: '' })); setCustom(c => ({ ...c, url: '', key: '' })); await load(); onToast('Connected') } catch (e) { onToast((e as Error).message) }
    setBusy('')
  }
  const remove = async (id: string) => {
    const { error } = await supabase!.from('ai_connections').delete().eq('user_id', owner).eq('provider_id', id)
    if (error) onToast(error.message); else await load()
  }
  const pin = async (id: string, model: string) => {
    const { error } = await supabase!.from('ai_connections').update({ model: model || null }).eq('user_id', owner).eq('provider_id', id)
    if (error) onToast(error.message); else await load()
  }
  const card = (id: string, name: string, c: Connection | undefined) => <>
    <div className="row"><Logo
  id={c?.extra?.type === 'mcp' ? 'mcp' : id}
  src={c?.extra?.logo ?? PROVIDERS.find(p => p.id === id)?.logo}
/><b>{name}</b>{c && <span className="tag">Connected {c.key_hint}</span>}</div>
    {c && c.extra?.type !== 'mcp' && <select value={c.model ?? ''} onChange={e => void pin(id, e.target.value)}><option value="">Auto (best model)</option>{c.models.map(m => <option key={m}>{m}</option>)}</select>}
    {c && <button className="danger-button" onClick={() => void remove(id)}>Disconnect</button>}
  </>
  return <><Title sub="Key encrypted hoye server-e thake. Browser-e ar ferot ashe na.">AI Store</Title>
    <div className="v2-grid">{PROVIDERS.map(p => <div className="v2-card" key={p.id}>
      {card(p.id, p.name, rows.find(r => r.provider_id === p.id))}
      <form className="row" onSubmit={e => { e.preventDefault(); void connect(p.id, { provider: p.id, key: keys[p.id] }) }}><input type="password" autoComplete="off" required placeholder="API key" value={keys[p.id] ?? ''} onChange={e => setKeys(k => ({ ...k, [p.id]: e.target.value }))}/><button className="primary-button" disabled={busy === p.id}>{busy === p.id ? '…' : 'Save'}</button></form>
      <small>{p.tier} · <a href={p.key} target="_blank" rel="noreferrer">Key nao</a></small>
    </div>)}
    {rows.filter(r => r.extra?.type).map(r => <div className="v2-card" key={r.provider_id}>{card(r.provider_id, r.extra.name ?? r.provider_id, r)}</div>)}
    <form className="v2-card" onSubmit={e => { e.preventDefault(); void connect('custom', { provider: 'custom', ...custom }) }}>
      <b>Custom API / MCP server</b>
      <select value={custom.type} onChange={e => setCustom({ ...custom, type: e.target.value })}><option value="api">OpenAI-compatible API</option><option value="mcp">MCP server (HTTP)</option></select>
      <input type="url" required placeholder="https://…" value={custom.url} onChange={e => setCustom({ ...custom, url: e.target.value })}/>
      <input type="password" autoComplete="off" placeholder="Key" value={custom.key} onChange={e => setCustom({ ...custom, key: e.target.value })}/>
      <button className="primary-button" disabled={busy === 'custom'}>Add</button>
    </form></div></>
}

type Push = { id: string; repo: string; message: string; requested_by: string; mode: string; status: string; error: string | null; result: { url?: string } | null; files: { path: string; content: string }[]; created_at: string }
type Commit = { sha: string; url: string; message: string; author: string; date: string }

export function GitHubPage({ owner, isModerator, hook, onToast }: { owner: string; isModerator: boolean; hook: SettingsHook; onToast: Toast }) {
  const pushes = useRows<Push>(() => supabase!.from('push_requests').select('*').eq('user_id', owner).order('created_at', { ascending: false }).limit(30), [owner])
  const agents = useRows<{ id: string }>(() => supabase!.rpc('agent_list', { p_owner: owner }), [owner])
  const [token, setToken] = useState('')
  const [feed, setFeed] = useState<{ repos: string[]; repo?: string; commits: Commit[] }>({ repos: [], commits: [] })
  const [busy, setBusy] = useState('')
  const loadFeed = async (repo?: string) => { try { setFeed(await api('commits', { repo })) } catch (e) { if (hook.settings.github_login) onToast((e as Error).message) } }
  useEffect(() => { if (hook.settings.github_login) void loadFeed(); const t = window.setInterval(() => void pushes.load(), 15000); return () => window.clearInterval(t) }, [hook.settings.github_login])
  const decide = async (id: string, approve: boolean) => {
    setBusy(id)
    try { onToast((await api('push', { id, approve })).message ?? 'Done') } catch (e) { onToast((e as Error).message) }
    await pushes.load(); setBusy('')
  }
  const connect = async () => { try { await api('github_connect', { token }); setToken(''); await hook.load(); onToast('GitHub connected') } catch (e) { onToast((e as Error).message) } }
  const toggle = (a: string) => { const on = hook.settings.github_agents; void hook.save({ github_agents: on.includes(a) ? on.filter(x => x !== a) : [...on, a] }).catch(e => onToast(e.message)) }
  return <><Title sub="Approve na korle kono AI kichu push korte pare na.">GitHub</Title>
    <h3>Approval</h3>
    {pushes.rows.length === 0 && <p className="muted">Kono push request nei.</p>}
    {pushes.rows.map(p => <div className="v2-card" key={p.id}>
      <b>{p.message}</b><small>{p.requested_by} · {p.repo} · {p.mode === 'main' ? 'main branch' : 'new branch'} · {when(p.created_at)}</small>
      {p.files.map(f => <details key={f.path}><summary>{f.path}</summary><pre>{f.content}</pre></details>)}
      {p.status === 'pending' ? <div className="row"><button className="primary-button" disabled={busy === p.id} onClick={() => void decide(p.id, true)}>Approve & push</button><button className="danger-button" disabled={busy === p.id} onClick={() => void decide(p.id, false)}>Reject</button></div>
        : <small>{p.status}{p.error ? `: ${p.error}` : ''} {p.result?.url && <a href={p.result.url} target="_blank" rel="noreferrer">commit</a>}</small>}
    </div>)}
    {!isModerator && <><h3>Connection</h3><div className="v2-card">
      <div className="row"><Logo id="github"/><b>{hook.settings.github_login ?? 'Not connected'}</b></div>
      <form className="row" onSubmit={e => { e.preventDefault(); void connect() }}><input type="password" autoComplete="off" required placeholder="Fine-grained token (Contents: read & write)" value={token} onChange={e => setToken(e.target.value)}/><button className="primary-button">Save</button></form>
      <small><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Token banao</a></small>
      <b>Kon AI GitHub use korte parbe</b>
      {agents.rows.map(a => <label key={a.id} className="row"><input type="checkbox" checked={hook.settings.github_agents.includes(a.id)} onChange={() => toggle(a.id)}/> {a.id}</label>)}
    </div></>}
    {hook.settings.github_login && <><h3>Recent commits</h3>
      <select value={feed.repo ?? ''} onChange={e => void loadFeed(e.target.value)}>{feed.repos.map(r => <option key={r}>{r}</option>)}</select>
      {feed.commits.map(c => <div className="v2-line" key={c.sha}><a href={c.url} target="_blank" rel="noreferrer">{c.sha.slice(0, 7)}</a><span>{c.message}</span><small>{c.author} · {when(c.date)}</small></div>)}</>}
  </>
}

type LibraryFile = { id: string; name: string; size_bytes: number; storage_path: string; source: string; agent_id: string | null; created_at: string }
const FREE_STORAGE = 1024 ** 3
const useFiles = (owner: string) => useRows<LibraryFile>(() => supabase!.from('library_files').select('*').eq('user_id', owner).order('created_at', { ascending: false }).limit(1000), [owner])


export function Library({ owner, isModerator, onToast }: { owner: string; isModerator: boolean; onToast: Toast }) {
  const { rows, load } = useFiles(owner)
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')

  const used = rows.reduce((n, f) => n + f.size_bytes, 0)
  const percent = Math.min(100, Math.round(used / FREE_STORAGE * 100))

  const filtered = rows.filter(f => {
    const matchesFilter = filter === 'all' || f.source === filter
    const matchesSearch = f.name.toLowerCase().includes(search.toLowerCase())
    return matchesFilter && matchesSearch
  })

  const remove = async (f: LibraryFile) => {
    if (!confirm(`${f.name} delete korbe?`)) return

    const storage = await supabase!.storage.from('library').remove([f.storage_path])
    if (storage.error) return onToast(storage.error.message)

    const { error } = await supabase!.from('library_files').delete().eq('id', f.id)
    if (error) onToast(error.message)
    else await load()
  }

  const extension = (name: string) => {
    const ext = name.split('.').pop()?.toUpperCase()
    return ext && ext !== name.toUpperCase() ? ext.slice(0, 5) : 'FILE'
  }

  return <div className="library-page">
    <Title sub="Your shared workspace for uploads, AI-generated resources and project files.">
      Cloud Library
    </Title>

    <section className="library-storage">
      <div className="library-storage-top">
        <div>
          <span className="library-eyebrow">CLOUD STORAGE</span>
          <h2>{size(used)} <small>/ 1 GB</small></h2>
          <p>{rows.length} files stored in your workspace</p>
        </div>
        <div className="library-storage-icon">☁</div>
      </div>

      <div className="library-storage-track">
        <div style={{ width: `${percent}%` }} />
      </div>

      <div className="library-storage-foot">
        <span>{percent}% used</span>
        <span>{size(Math.max(0, FREE_STORAGE - used))} available</span>
      </div>
    </section>

    {used > FREE_STORAGE * 0.8 &&
      <div className="library-warning">
        <b>Storage running low</b>
        <p>Storage 80% par hoye geche. Purono file delete koro.</p>
      </div>
    }

    <div className="library-toolbar">
      <div>
        <span className="library-eyebrow">YOUR FILES</span>
        <h2>All resources</h2>
      </div>

      <span className="library-file-count">{filtered.length} files</span>
    </div>

    <div className="library-filters">
      <input
        type="search"
        placeholder="Search files by name..."
        value={search}
        onChange={e => setSearch(e.target.value)}
      />

      <select value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">All files</option>
        <option value="ai">Shared by AI</option>
        <option value="upload">My uploads</option>
      </select>
    </div>

    {filtered.length === 0
      ? <div className="library-empty">
          <div className="library-empty-icon">☁</div>
          <b>{rows.length === 0 ? 'Your library is empty' : 'No matching files'}</b>
          <p>
            {rows.length === 0
              ? 'Files uploaded to your workspace or shared by AI will appear here.'
              : 'Try another search term or change the file filter.'}
          </p>
        </div>
      : <div className="library-file-list">
          {filtered.map(f =>
            <article className="library-file" key={f.id}>
              <div className="library-file-icon">
                {extension(f.name)}
              </div>

              <div className="library-file-info">
                <button
                  className="library-file-name"
                  onClick={() => void download(f.storage_path, f.name).catch(e => onToast(e.message))}
                  title="Download file"
                >
                  {f.name}
                </button>

                <div className="library-file-meta">
                  <span>{size(f.size_bytes)}</span>
                  <span>{f.source === 'ai' ? 'Shared by AI' : 'My upload'}</span>
                  {f.agent_id && <span>{f.agent_id}</span>}
                  <span>{when(f.created_at)}</span>
                </div>
              </div>

              <button
                className="library-download"
                onClick={() => void download(f.storage_path, f.name).catch(e => onToast(e.message))}
              >
                Download
              </button>

              {!isModerator &&
                <button
                  className="library-delete"
                  onClick={() => void remove(f)}
                  title="Delete file"
                >
                  Delete
                </button>
              }
            </article>
          )}
        </div>
    }
  </div>
}

type UsageRow = {
  provider_id: string
  tokens_in: number | null
  tokens_out: number | null
  status: string
  created_at: string
}

export function Limits({ owner }: { owner: string }) {
  const { rows: connections, load: loadConnections } = useConnections(owner)
  const [usage, setUsage] = useState<UsageRow[]>([])
  const [credit, setCredit] = useState<Record<string, unknown> | null>(null)
  const [updatedAt, setUpdatedAt] = useState('')
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('all')

  const refresh = async () => {
    const monthStart = new Date()
    monthStart.setDate(1)
    monthStart.setHours(0, 0, 0, 0)

    const { data, error } = await supabase!.from('ai_usage_log')
      .select('provider_id,tokens_in,tokens_out,status,created_at')
      .eq('user_id', owner)
      .gte('created_at', monthStart.toISOString())
      .order('created_at', { ascending: false })
      .limit(3000)

    if (!error) setUsage((data ?? []) as UsageRow[])
    setUpdatedAt(new Date().toLocaleTimeString())
    setLoading(false)
    await loadConnections()
  }

  useEffect(() => {
    void refresh()
    const timer = window.setInterval(() => void refresh(), 30000)
    return () => window.clearInterval(timer)
  }, [owner])

  useEffect(() => {
    if (connections.some(c => c.provider_id === 'openrouter')) {
      api<Record<string, unknown>>('credit')
        .then(setCredit)
        .catch(() => setCredit(null))
    } else {
      setCredit(null)
    }
  }, [connections])

  const connected = (id: string) =>
    connections.find(c => c.provider_id === id)

  const totals = (id: string) =>
    usage.filter(u => u.provider_id === id).reduce((a, u) => ({
      input: a.input + (u.tokens_in ?? 0),
      output: a.output + (u.tokens_out ?? 0),
      calls: a.calls + 1,
      errors: a.errors + (u.status === 'ok' ? 0 : 1),
    }), { input: 0, output: 0, calls: 0, errors: 0 })

  const shownProviders = PROVIDERS.filter(p =>
    filter === 'all' ||
    (filter === 'connected' ? !!connected(p.id) : !connected(p.id))
  )

  const allInput = usage.reduce((n, u) => n + (u.tokens_in ?? 0), 0)
  const allOutput = usage.reduce((n, u) => n + (u.tokens_out ?? 0), 0)

  const openRouterCredit = Number(credit?.limit_remaining ?? NaN)
  const openRouterUsage = Number(credit?.usage ?? NaN)

  return (
    <div className="limits-page">
      <Title sub="Monitor connected AI providers, application usage and available account information.">
        Limits & Billing
      </Title>

      <section className="limits-summary">
        <div>
          <span>THIS MONTH · APP TRACKED</span>
          <strong>{(allInput + allOutput).toLocaleString()} <small>tokens</small></strong>
          <p>{usage.length.toLocaleString()} recorded API calls</p>
        </div>
        <div>
          <span>INPUT TOKENS</span>
          <strong>{allInput.toLocaleString()}</strong>
          <p>Application usage records</p>
        </div>
        <div>
          <span>OUTPUT TOKENS</span>
          <strong>{allOutput.toLocaleString()}</strong>
          <p>Application usage records</p>
        </div>
      </section>

      <div className="limits-toolbar">
        <div>
          <h2>AI Providers</h2>
          <p>All providers remain visible, including unconnected providers.</p>
        </div>
        <button className="limits-refresh" onClick={() => void refresh()}>
          {loading ? 'Loading…' : 'Refresh data'}
        </button>
      </div>

      <div className="limits-filter">
        <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
          All providers ({PROVIDERS.length})
        </button>
        <button className={filter === 'connected' ? 'active' : ''} onClick={() => setFilter('connected')}>
          Connected ({PROVIDERS.filter(p => !!connected(p.id)).length})
        </button>
        <button className={filter === 'disconnected' ? 'active' : ''} onClick={() => setFilter('disconnected')}>
          Not connected
        </button>
      </div>

      <div className="limits-provider-grid">
        {shownProviders.map(p => {
          const c = connected(p.id)
          const t = totals(p.id)

          return (
            <article className="limits-provider-card" key={p.id}>
              <div className="limits-provider-head">
                <Logo id={p.id} src={'logo' in p ? p.logo : undefined} size={29}/>
                <div className="limits-provider-name">
                  <b>{p.name}</b>
                  <small>{p.tier}</small>
                </div>
                <span className={c ? 'limits-status is-connected' : 'limits-status'}>
                  {c ? 'Connected' : 'Not connected'}
                </span>
              </div>

              <div className="limits-metrics">
                <div><small>Input tokens</small><b>{t.input.toLocaleString()}</b></div>
                <div><small>Output tokens</small><b>{t.output.toLocaleString()}</b></div>
                <div><small>API calls</small><b>{t.calls.toLocaleString()}</b></div>
              </div>

              <div className="limits-provider-foot">
                <span>{c ? 'Application usage records' : 'Connect in AI Store'}</span>
                <a href={p.billing} target="_blank" rel="noreferrer">
                  Provider dashboard ↗
                </a>
              </div>

              {p.id === 'openrouter' && c && (
                <div className="limits-live-credit">
                  <b>OpenRouter live account data</b>
                  <span>
                    {Number.isFinite(openRouterCredit)
                      ? `Remaining credit: $${openRouterCredit.toFixed(2)}`
                      : 'Credit balance not reported'}
                  </span>
                  <span>
                    {Number.isFinite(openRouterUsage)
                      ? `Account usage: $${openRouterUsage.toFixed(2)}`
                      : 'Account usage not reported'}
                  </span>
                </div>
              )}

              {c && p.id !== 'openrouter' && (
                <p className="limits-provider-note">
                  Provider account billing data is not available through this dashboard yet.
                  Token totals show Sayed AI Team application logs, not the provider's full account usage.
                </p>
              )}

              {!c && (
                <p className="limits-provider-note">
                  No API connection found. Add this provider from AI Store.
                </p>
              )}
            </article>
          )
        })}
      </div>

      <section className="limits-model-family">
        <h2>Model ecosystems</h2>
        <div className="limits-model-row">
          <Logo id="meta" src="https://cdn.simpleicons.org/meta" size={28}/>
          <div>
            <b>Meta Llama</b>
            <small>Hosted through OpenRouter, Groq, Together AI and other providers.</small>
          </div>
          <span className="limits-status">Hosted models</span>
        </div>
        <p>
          Meta Llama is a model family. API access and billing are managed by the hosting provider.
        </p>
      </section>

      <p className="limits-updated">
        Auto-refresh every 30 seconds · Last checked: {updatedAt || '—'}
      </p>
    </div>
  )
}

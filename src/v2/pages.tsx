import { useEffect, useState, type ChangeEvent } from 'react'
import { Sparkles } from 'lucide-react'
import { supabase } from '../supabase'
import { api, bytes as fmtBytes, download, downloadDrive, fileToBase64, Logo, size, Title, upload, useRows, when } from './lib'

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
  { id: 'huggingface', name: 'Hugging Face', tier: 'Free / Paid', key: 'https://huggingface.co/settings/tokens', billing: 'https://huggingface.co/settings/billing', logo: 'https://cdn.simpleicons.org/huggingface' },
  { id: 'nvidia', name: 'NVIDIA NIM', tier: 'Free / Paid', key: 'https://build.nvidia.com/settings/api-keys', billing: 'https://build.nvidia.com/', logo: 'https://cdn.simpleicons.org/nvidia' },
  { id: 'ghmodels', name: 'GitHub Models', tier: 'Free / Paid', key: 'https://github.com/settings/tokens', billing: 'https://github.com/settings/billing', logo: 'https://cdn.simpleicons.org/github' },
  { id: 'cohere', name: 'Cohere', tier: 'Free / Paid', key: 'https://dashboard.cohere.com/api-keys', billing: 'https://dashboard.cohere.com/billing', logo: 'https://cdn.simpleicons.org/cohere' },
  { id: 'moonshot', name: 'Moonshot (Kimi)', tier: 'Paid', key: 'https://platform.moonshot.ai/console/api-keys', billing: 'https://platform.moonshot.ai/console/pay', logo: 'https://cdn.simpleicons.org/moonshotai' },
  { id: 'zai', name: 'Z.ai (GLM)', tier: 'Free / Paid', key: 'https://z.ai/manage-apikey/apikey-list', billing: 'https://z.ai/manage-apikey/billing' },
  { id: 'qwen', name: 'Alibaba Qwen', tier: 'Free / Paid', key: 'https://bailian.console.alibabacloud.com/?apiKey=1', billing: 'https://billing-cost.console.alibabacloud.com/', logo: 'https://cdn.simpleicons.org/alibabacloud' },
  { id: 'hyperbolic', name: 'Hyperbolic', tier: 'Pay as you go', key: 'https://app.hyperbolic.xyz/settings', billing: 'https://app.hyperbolic.xyz/billing' },
  { id: 'novita', name: 'Novita AI', tier: 'Pay as you go', key: 'https://novita.ai/settings/key-management', billing: 'https://novita.ai/billing' },
  { id: 'siliconflow', name: 'SiliconFlow', tier: 'Free / Paid', key: 'https://cloud.siliconflow.com/account/ak', billing: 'https://cloud.siliconflow.com/expensebill' },
  { id: 'ai21', name: 'AI21 Labs', tier: 'Free trial / Paid', key: 'https://studio.ai21.com/account/api-key', billing: 'https://studio.ai21.com/account/usage' },
  { id: 'deepinfra', name: 'DeepInfra', tier: 'Pay as you go', key: 'https://deepinfra.com/dash/api_keys', billing: 'https://deepinfra.com/dash', logo: 'https://cdn.simpleicons.org/deepinfra' },
]
const agentOf = (c: Connection) => c.provider_id === 'openai' ? 'chatgpt' : c.provider_id === 'anthropic' ? 'claude' : c.extra?.mention ?? c.provider_id
const useConnections = (owner: string) => useRows<Connection>(() => supabase!.rpc('list_connections', { p_owner: owner }), [owner])

export function useSettings(owner: string) {
  const [settings, setSettings] = useState<Settings>({ workspace_name: 'Sayvonex', github_agents: [], github_login: null, telegram_bot: null, default_agent: null })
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
  const [cat, setCat] = useState<Record<string, { plan: string; models: { id: string; free: boolean; quality: number }[] }>>({})
  const loadCat = async () => { try { const r = await api<{ connections: { provider: string; plan: string; models: { id: string; free: boolean; quality: number }[] }[] }>('models'); setCat(Object.fromEntries(r.connections.map(c => [c.provider, c]))) } catch { /* optional */ } }
  useEffect(() => { void loadCat() }, [rows.length])
  const plan = async (id: string, v: string) => { try { await api('set_plan', { provider: id, plan: v }); await load(); await loadCat() } catch (e) { onToast((e as Error).message) } }
  const pin = async (id: string, model: string) => {
    const { error } = await supabase!.from('ai_connections').update({ model: model || null }).eq('user_id', owner).eq('provider_id', id)
    if (error) onToast(error.message); else await load()
  }
  const card = (id: string, name: string, c: Connection | undefined) => <>
    <div className="row"><Logo
  id={c?.extra?.type === 'mcp' ? 'mcp' : id}
  src={c?.extra?.logo ?? PROVIDERS.find(p => p.id === id)?.logo}
/><b>{name}</b>{c && <span className="tag">Connected {c.key_hint}</span>}</div>
    {c && c.extra?.type !== 'mcp' && <>
      <div className="row"><select aria-label="Plan" value={cat[id]?.plan ?? 'free'} onChange={e => void plan(id, e.target.value)}><option value="free">Free API key</option><option value="paid">Paid API key</option></select></div>
      <select value={c.model ?? ''} onChange={e => void pin(id, e.target.value)}><option value="">Auto (best available, with fallback)</option>{(cat[id]?.models ?? c.models.map(m => ({ id: m, free: true, quality: 0 }))).map(m => <option key={m.id} value={m.id}>{m.id}{cat[id]?.plan === 'paid' ? (m.free ? ' · free' : ' · paid') : ''}</option>)}</select>
    </>}
    {c && <button className="danger-button" onClick={() => void remove(id)}>Disconnect</button>}
  </>
  return <><Title sub="Connect AI providers securely. API keys are encrypted on the server and are never returned to your browser.">AI Store</Title>
    <div className="v2-grid">{PROVIDERS.map(p => <div className="v2-card" key={p.id}>
      {card(p.id, p.name, rows.find(r => r.provider_id === p.id))}
      <form className="row" onSubmit={e => { e.preventDefault(); void connect(p.id, { provider: p.id, key: keys[p.id] }) }}><input type="password" autoComplete="off" required placeholder="API key" value={keys[p.id] ?? ''} onChange={e => setKeys(k => ({ ...k, [p.id]: e.target.value }))}/><button className="primary-button" disabled={busy === p.id}>{busy === p.id ? '…' : 'Save'}</button></form>
      <small>{p.tier} · <a href={p.key} target="_blank" rel="noreferrer">Get API key</a></small>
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
  return <><Title sub="No AI can push anything until you approve it.">GitHub</Title>
    <h3>Approval</h3>
    {pushes.rows.length === 0 && <p className="muted">There are no push requests.</p>}
    {pushes.rows.map(p => <div className="v2-card" key={p.id}>
      <b>{p.message}</b><small>{p.requested_by} · {p.repo} · {p.mode === 'main' ? 'main branch' : 'new branch'} · {when(p.created_at)}</small>
      {p.files.map(f => <details key={f.path}><summary>{f.path}</summary><pre>{f.content}</pre></details>)}
      {p.status === 'pending' ? <div className="row"><button className="primary-button" disabled={busy === p.id} onClick={() => void decide(p.id, true)}>Approve & push</button><button className="danger-button" disabled={busy === p.id} onClick={() => void decide(p.id, false)}>Reject</button></div>
        : <small>{p.status}{p.error ? `: ${p.error}` : ''} {p.result?.url && <a href={p.result.url} target="_blank" rel="noreferrer">commit</a>}</small>}
    </div>)}
    {!isModerator && <><h3>Connection</h3><div className="v2-card">
      <div className="row"><Logo id="github"/><b>{hook.settings.github_login ?? 'Not connected'}</b></div>
      <form className="row" onSubmit={e => { e.preventDefault(); void connect() }}><input type="password" autoComplete="off" required placeholder="Fine-grained token (Contents: read & write)" value={token} onChange={e => setToken(e.target.value)}/><button className="primary-button">Save</button></form>
      <small><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">Create a token</a></small>
      <b>Which AI may use GitHub</b>
      {agents.rows.map(a => <label key={a.id} className="row"><input type="checkbox" checked={hook.settings.github_agents.includes(a.id)} onChange={() => toggle(a.id)}/> {a.id}</label>)}
    </div></>}
    {hook.settings.github_login && <><h3>Recent commits</h3>
      <select value={feed.repo ?? ''} onChange={e => void loadFeed(e.target.value)}>{feed.repos.map(r => <option key={r}>{r}</option>)}</select>
      {feed.commits.map(c => <div className="v2-line" key={c.sha}><a href={c.url} target="_blank" rel="noreferrer">{c.sha.slice(0, 7)}</a><span>{c.message}</span><small>{c.author} · {when(c.date)}</small></div>)}</>}
  </>
}


type LibraryFile = {
  id: string
  name: string
  size_bytes: number
  storage_path: string
  storage_provider?: string
  provider_file_id?: string | null
  source: string
  agent_id: string | null
  created_at: string
}

const FREE_STORAGE = 1024 ** 3

const useFiles = (owner: string) =>
  useRows<LibraryFile>(
    () => supabase!
      .from('library_files')
      .select('*')
      .eq('user_id', owner)
      .order('created_at', { ascending: false })
      .limit(1000),
    [owner]
  )

export function Library({
  owner,
  isModerator,
  onToast
}: {
  owner: string
  isModerator: boolean
  onToast: Toast
}) {
  const { rows, load } = useFiles(owner)
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [uploading, setUploading] = useState(false)
  const [target, setTarget] = useState<'supabase' | 'gdrive'>('supabase')
  const [info, setInfo] = useState<{ usage?: { quota_bytes: number | null }; gdrive?: { connected?: boolean; email?: string; limit?: number | null; usage?: number; free?: number | null } } | null>(null)
  useEffect(() => { api<NonNullable<typeof info>>('storage_info').then(setInfo).catch(() => setInfo(null)) }, [owner, rows.length])

  const builtIn = rows.filter(f => (f.storage_provider ?? 'supabase') === 'supabase')
  const driveFiles = rows.filter(f => f.storage_provider === 'gdrive')
  const used = builtIn.reduce((total, file) => total + file.size_bytes, 0)
  const allowance = info?.usage?.quota_bytes ?? FREE_STORAGE
  const available = Math.max(0, allowance - used)
  const percent = Math.min(100, Math.round(used / allowance * 100))
  const drive = info?.gdrive

  const filtered = rows.filter(file => {
    const matchesFilter = filter === 'all' || file.source === filter
    const matchesSearch = file.name.toLowerCase().includes(search.toLowerCase())
    return matchesFilter && matchesSearch
  })

  const handleUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''

    if (!file) return

    setUploading(true)

    try {
      if (target === 'gdrive') await api('gdrive_upload', { name: file.name, mime: file.type, data: await fileToBase64(file) })
      else await upload(owner, file, null)
      await load()
      onToast('File uploaded successfully.')
    } catch (error) {
      onToast(error instanceof Error ? error.message : 'Upload failed.')
    } finally {
      setUploading(false)
    }
  }

  const remove = async (file: LibraryFile) => {
    if (!confirm(`Delete "${file.name}" from Cloud Library?`)) return

    if (file.storage_provider === 'gdrive') {
      try { await api('gdrive_delete', { fileId: file.id }); await load(); onToast('File deleted.') } catch (error) { onToast((error as Error).message) }
      return
    }

    const storage = await supabase!
      .storage
      .from('library')
      .remove([file.storage_path])

    if (storage.error) {
      onToast(storage.error.message)
      return
    }

    const { error } = await supabase!
      .from('library_files')
      .delete()
      .eq('id', file.id)

    if (error) {
      onToast(error.message)
    } else {
      await load()
      onToast('File deleted.')
    }
  }

  const extension = (name: string) => {
    const ext = name.split('.').pop()?.toUpperCase()
    return ext && ext !== name.toUpperCase()
      ? ext.slice(0, 5)
      : 'FILE'
  }

  const fileIcon = (name: string) => {
    const ext = extension(name)

    if (['PNG', 'JPG', 'JPEG', 'WEBP', 'GIF', 'SVG'].includes(ext)) return 'IMG'
    if (['PDF'].includes(ext)) return 'PDF'
    if (['DOC', 'DOCX', 'TXT', 'MD'].includes(ext)) return 'DOC'
    if (['XLS', 'XLSX', 'CSV'].includes(ext)) return 'XLS'
    if (['ZIP', 'RAR', '7Z'].includes(ext)) return 'ZIP'
    if (['JS', 'TS', 'TSX', 'HTML', 'CSS', 'JSON'].includes(ext)) return 'CODE'

    return 'FILE'
  }

  return (
    <div className="library-page">
      <Title sub="One organized workspace for your uploads, AI-shared resources and project files.">
        Cloud Library
      </Title>

      <section className="library-hero">
        <div className="library-hero-copy">
          <span className="library-eyebrow">YOUR DIGITAL WORKSPACE</span>
          <h2>Everything in one place.</h2>
          <p>
            Keep your project files and shared resources organized
            in your personal cloud workspace.
          </p>
        </div>

        <div className="library-hero-icon">☁</div>
      </section>

      <section className="library-storage">
        <div className="library-storage-top">
          <div>
            <span className="library-eyebrow">STORAGE OVERVIEW</span>
            <h2>
              {size(used)}
              <small> / {fmtBytes(allowance)}</small>
            </h2>
            <p>{builtIn.length} files in built-in storage{drive?.connected ? ` · ${driveFiles.length} in Google Drive` : ''}</p>
          </div>

          <div className="library-storage-icon">☁</div>
        </div>

        <div
          className="library-storage-track"
          role="progressbar"
          aria-label="Storage used"
          aria-valuenow={percent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div style={{ width: `${percent}%` }} />
        </div>

        <div className="library-storage-foot">
          <span>{percent}% used</span>
          <span>{size(available)} available</span>
        </div>
      </section>

      {drive?.connected && (
        <section className="library-storage">
          <div className="library-storage-top"><div>
            <span className="library-eyebrow">GOOGLE DRIVE · {drive.email}</span>
            <h2>{drive.limit == null ? `${fmtBytes(drive.usage ?? 0)} used` : <>{fmtBytes(drive.usage ?? 0)}<small> / {fmtBytes(drive.limit)}</small></>}</h2>
            <p>{drive.free == null ? 'No storage limit on this Google account.' : `${fmtBytes(drive.free)} free. Your Drive storage limit applies.`}</p>
          </div></div>
          {drive.limit != null && <div className="library-storage-track"><div style={{ width: `${Math.min(100, Math.round((drive.usage ?? 0) / drive.limit * 100))}%` }}/></div>}
        </section>
      )}

      {used > allowance * 0.8 && (
        <div className="library-warning">
          <b>Storage running low</b>
          <p>
            More than 80% of the displayed storage allowance is in use.
            Consider removing files you no longer need.
          </p>
        </div>
      )}

      <section className="library-access-panel">
        <div className="library-access-icon">✦</div>
        <div>
          <b>AI Library Access</b>
          <p>
            Individual AI access settings will be available after
            backend permission support is added.
          </p>
          <span className="library-access-status">
            Permission controls not configured
          </span>
        </div>
      </section>

      <div className="library-toolbar">
        <div>
          <span className="library-eyebrow">FILE MANAGEMENT</span>
          <h2>Your files</h2>
          <p>Search, organize and manage workspace resources.</p>
        </div>

        {!isModerator && drive?.connected && (
          <select aria-label="Where to store the file" value={target} onChange={e => setTarget(e.target.value as 'supabase' | 'gdrive')}>
            <option value="supabase">Built-in storage</option>
            <option value="gdrive">Google Drive</option>
          </select>
        )}
        {!isModerator && (
          <label className={`library-upload-button ${uploading ? 'is-uploading' : ''}`}>
            <input
              type="file"
              onChange={handleUpload}
              disabled={uploading}
              aria-label="Upload a file"
            />
            <span>{uploading ? 'Uploading...' : '+ Upload file'}</span>
          </label>
        )}
      </div>

      <div className="library-filters">
        <div className="library-search">
          <span>⌕</span>
          <input
            type="search"
            placeholder="Search files by name..."
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
        </div>

        <select
          value={filter}
          onChange={event => setFilter(event.target.value)}
          aria-label="Filter files"
        >
          <option value="all">All files</option>
          <option value="ai">Shared by AI</option>
          <option value="upload">My uploads</option>
        </select>
      </div>

      <div className="library-results-heading">
        <span>Resources</span>
        <span>{filtered.length} files</span>
      </div>

      {filtered.length === 0 ? (
        <div className="library-empty">
          <div className="library-empty-icon">☁</div>
          <h3>
            {rows.length === 0
              ? 'Your library is empty'
              : 'No matching files'}
          </h3>
          <p>
            {rows.length === 0
              ? 'Upload a file or wait for resources shared by your AI agents.'
              : 'Try another search term or change the file filter.'}
          </p>

          {!isModerator && rows.length === 0 && (
            <label className="library-empty-upload">
              <input
                type="file"
                onChange={handleUpload}
                disabled={uploading}
              />
              {uploading ? 'Uploading...' : 'Upload your first file'}
            </label>
          )}
        </div>
      ) : (
        <div className="library-file-list">
          {filtered.map(file => (
            <article className="library-file" key={file.id}>
              <div className={`library-file-icon library-icon-${fileIcon(file.name).toLowerCase()}`}>
                {fileIcon(file.name)}
              </div>

              <div className="library-file-info">
                <button
                  className="library-file-name"
                  onClick={() =>
                    void (file.storage_provider === 'gdrive' ? downloadDrive(file.id, file.name) : download(file.storage_path, file.name)).catch(e => onToast((e as Error).message))
                      .catch(error => onToast(error.message))
                  }
                  title="Download file"
                >
                  {file.name}
                </button>

                <div className="library-file-meta">
                  <span>{size(file.size_bytes)}</span>
                  <span>{file.source === 'ai' ? 'Shared by AI' : 'My upload'}</span>
                  {file.agent_id && <span>{file.agent_id}</span>}
                  <span>{when(file.created_at)}</span>
                </div>
              </div>

              <div className="library-file-actions">
                <button
                  className="library-download"
                  onClick={() =>
                    void (file.storage_provider === 'gdrive' ? downloadDrive(file.id, file.name) : download(file.storage_path, file.name)).catch(e => onToast((e as Error).message))
                      .catch(error => onToast(error.message))
                  }
                >
                  Download
                </button>

                {!isModerator && (
                  <button
                    className="library-delete"
                    onClick={() => void remove(file)}
                    title="Delete file"
                  >
                    Delete
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}

type UsageRow = {
  provider_id: string
  tokens_in: number | null
  tokens_out: number | null
  status: string
  created_at: string
}

type Mem = {
  id: string
  agent_id: string | null
  kind: string
  title: string
  content: string
  source: string
}

export function AgentMemory({ owner, onToast }: { owner: string; onToast: Toast }) {
  const { rows, load } = useRows<Mem>(
    () => supabase!
      .from('agent_memories')
      .select('*')
      .eq('user_id', owner)
      .order('created_at', { ascending: false })
      .limit(500),
    [owner]
  )

  const remove = async (id: string) => {
    const { error } = await supabase!
      .from('agent_memories')
      .delete()
      .eq('id', id)

    if (error) onToast(error.message)
    else await load()
  }

  const groups = [...new Set(rows.map(r => r.agent_id ?? 'shared'))]

  return (
    <div className="agent-memory-page">
      <Title sub="Review information saved by your AI agents. Manage and remove memories that are no longer useful.">
        Agent Memory
      </Title>

      <div className="memory-summary">
        <div>
          <span>Total Memories</span>
          <strong>{rows.length}</strong>
        </div>
        <div>
          <span>Memory Groups</span>
          <strong>{groups.length}</strong>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="memory-empty-state">
          <div className="memory-empty-icon">✦</div>
          <h3>No Saved Memories</h3>
          <p>
            Memories created by your AI agents will appear here.
          </p>
        </div>
      ) : (
        groups.map(group => (
          <section className="agent-memory-group" key={group}>
            <div className="memory-group-heading">
              <h3>
                {group === 'shared' ? 'Shared Memory' : group}
              </h3>
              <span>
                {rows.filter(
                  r => (r.agent_id ?? 'shared') === group
                ).length} memories
              </span>
            </div>

            <div className="memory-list">
              {rows
                .filter(r => (r.agent_id ?? 'shared') === group)
                .map(memory => (
                  <article className="agent-memory-item" key={memory.id}>
                    <div className="memory-item-top">
                      <div>
                        <span className="memory-kind">
                          {memory.kind}
                        </span>
                        <h4>{memory.title}</h4>
                      </div>
                      <button
                        className="danger-button"
                        onClick={() => void remove(memory.id)}
                      >
                        Delete
                      </button>
                    </div>

                    <p>{memory.content}</p>

                    <div className="memory-item-footer">
                      <span>Source: {memory.source}</span>
                    </div>
                  </article>
                ))}
            </div>
          </section>
        ))
      )}
    </div>
  )
}


type Schedule = { id: string; title: string; agent_id: string; prompt: string; every_hours: number; next_run_at: string; enabled: boolean; send_telegram: boolean; last_error: string | null }
export function Automations({ owner, onToast }: { owner: string; onToast: Toast }) {
  const { rows, load } = useRows<Schedule>(() => supabase!.from('scheduled_tasks').select('*').eq('user_id', owner).order('next_run_at'), [owner])
  const agents = useRows<{ id: string }>(() => supabase!.rpc('agent_list', { p_owner: owner }), [owner])
  const blank = { title: '', agent_id: '', prompt: '', every_hours: 24, first: '', send_telegram: true }
  const [f, setF] = useState(blank)
  const done = async (r: PromiseLike<{ error: { message: string } | null }>) => { const { error } = await r; if (error) onToast(error.message); else await load(); return !error }
  const add = async () => {
    const { first, ...rest } = f
    if (await done(supabase!.from('scheduled_tasks').insert({ ...rest, agent_id: f.agent_id || agents.rows[0]?.id, user_id: owner, next_run_at: new Date(first).toISOString() }))) setF(blank)
  }
  return <><Title sub="Due tasks are checked every 15 minutes.">Automations</Title>
    <form className="v2-card" onSubmit={e => { e.preventDefault(); void add() }}>
      <input required placeholder="Name (e.g. Morning summary)" value={f.title} onChange={e => setF({ ...f, title: e.target.value })}/>
      <textarea required rows={3} placeholder="What should the AI do?" value={f.prompt} onChange={e => setF({ ...f, prompt: e.target.value })}/>
      <select required value={f.agent_id || agents.rows[0]?.id || ''} onChange={e => setF({ ...f, agent_id: e.target.value })}>{agents.rows.map(a => <option key={a.id}>{a.id}</option>)}</select>
      <label className="field"><span>First run</span><input type="datetime-local" required value={f.first} onChange={e => setF({ ...f, first: e.target.value })}/></label>
      <select value={f.every_hours} onChange={e => setF({ ...f, every_hours: Number(e.target.value) })}><option value={1}>Every hour</option><option value={6}>Every 6 hours</option><option value={24}>Every day</option><option value={168}>Every week</option></select>
      <label className="row"><input type="checkbox" checked={f.send_telegram} onChange={e => setF({ ...f, send_telegram: e.target.checked })}/> Also send the result to Telegram</label>
      <button className="primary-button" disabled={!agents.rows.length}>Schedule</button>
    </form>
    {rows.map(t => <div className="v2-line" key={t.id}><b>{t.title}</b><span>{t.agent_id} · next {when(t.next_run_at)}{t.last_error ? ` · ${t.last_error}` : ''}</span>
      <button className="secondary-button" onClick={() => void done(supabase!.from('scheduled_tasks').update({ enabled: !t.enabled }).eq('id', t.id))}>{t.enabled ? 'Pause' : 'Resume'}</button>
      <button className="danger-button" onClick={() => void done(supabase!.from('scheduled_tasks').delete().eq('id', t.id))}>Delete</button></div>)}
  </>
}

function BackupCard({ onToast }: { onToast: Toast }) {
  type St = { github_connected: boolean; repo: string | null; last_ok_at: string | null; last_attempt_at: string | null; last_error: string | null; files: number; bytes: number }
  const [st, setSt] = useState<St | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () => api<St>('backup_status').then(setSt).catch(() => setSt(null))
  useEffect(() => { void load() }, [])
  if (!st) return null
  const run = async () => { setBusy(true); try { const r = await api<{ repo: string; files: number }>('backup_run'); onToast(`Backup saved: ${r.files} encrypted files in ${r.repo}`); await load() } catch (e) { onToast((e as Error).message) } setBusy(false) }
  return <div className="v2-card">
    <b>Database backup</b>
    <small>A daily encrypted copy of your data is saved to a private GitHub repository{st.repo ? ` (${st.repo})` : ' named sayvonex-backups'}. Files are encrypted with your APP_ENCRYPTION_KEY, so keep a copy of that key somewhere safe. Storage files are not included.</small>
    {!st.github_connected && <small>Connect GitHub in Plugins first.</small>}
    <small>{st.last_ok_at ? `Last backup: ${when(st.last_ok_at)} (${st.files} files)` : 'No backup yet.'}</small>
    {st.last_error && <small className="auth-error">Last attempt failed: {st.last_error}</small>}
    <button className="primary-button" disabled={busy || !st.github_connected} onClick={() => void run()}>{busy ? 'Backing up…' : 'Back up now'}</button>
  </div>
}

export function WorkspaceSettings({ owner, hook, onToast }: { owner: string; hook: SettingsHook; onToast: Toast }) {
  const agents = useRows<{ id: string }>(() => supabase!.rpc('agent_list', { p_owner: owner }), [owner])
  const [name, setName] = useState<string | null>(null)
  const [token, setToken] = useState('')
  const [code, setCode] = useState('')
  const run = async (fn: () => Promise<unknown>, ok: string) => { try { await fn(); await hook.load(); onToast(ok) } catch (e) { onToast((e as Error).message) } }
  return <div className="v2-grid">
    <form className="v2-card" onSubmit={e => { e.preventDefault(); void run(() => hook.save({ workspace_name: (name ?? hook.settings.workspace_name).trim() }), 'Saved') }}>
      <b>Workspace name</b><small>Shown in the top bar and in invitation emails.</small><input required maxLength={60} value={name ?? hook.settings.workspace_name} onChange={e => setName(e.target.value)}/><button className="primary-button">Save</button></form>
    <form className="v2-card" onSubmit={e => { e.preventDefault(); void run(async () => { setCode((await api<{ code: string }>('telegram_connect', { token })).code); setToken('') }, 'Bot connected') }}>
      <div className="row"><Logo id="telegram"/><b>Telegram {hook.settings.telegram_bot && `@${hook.settings.telegram_bot}`}</b></div>
      <input type="password" autoComplete="off" required placeholder="BotFather token" value={token} onChange={e => setToken(e.target.value)}/><button className="primary-button">Connect bot</button>
      {hook.settings.telegram_bot && <button type="button" className="secondary-button" onClick={() => void run(async () => setCode((await api<{ code: string }>('telegram_code')).code), 'New link code')}>New link code (for groups)</button>}
      {code && <small>Send this to the bot (or group): <code>/link {code}</code> — it works once. Send it from your own private chat first so you receive the approve buttons.</small>}
      <label className="field"><span>Default AI for Telegram</span><select value={hook.settings.default_agent ?? ''} onChange={e => void run(() => hook.save({ default_agent: e.target.value || null }), 'Saved')}><option value="">Auto</option>{agents.rows.map(a => <option key={a.id}>{a.id}</option>)}</select></label>
    </form>
    <BackupCard onToast={onToast}/>
  </div>
}

export function Home({ owner, projects, hook, go }: { owner: string; projects: Project[]; hook: SettingsHook; go: (page: string) => void }) {
  const convs = useRows<{ project_id: string | null; status: string; updated_at: string }>(() => supabase!.from('conversations').select('project_id,status,updated_at').eq('user_id', owner).eq('kind', 'team').order('updated_at', { ascending: false }), [owner])
  const memories = useRows<{ agent_id: string | null }>(() => supabase!.from('agent_memories').select('agent_id').eq('user_id', owner), [owner])
  const files = useFiles(owner)
  const connections = useConnections(owner)
  const members = useRows<{ role: string }>(() => supabase!.from('workspace_members').select('role').eq('invited_by', owner), [owner])

  const status = (projectId: string) => convs.rows.find(c => c.project_id === projectId)?.status ?? 'active'
  const count = (value: string) => projects.filter(project => status(project.id) === value).length
  const used = files.rows.reduce((total, file) => total + file.size_bytes, 0)

  // Only saved API connections are shown as AI team members.
  const connectedAgents = connections.rows.filter(connection => connection.extra?.type !== 'mcp')
  const providerName = (connection: Connection) =>
    PROVIDERS.find(provider => provider.id === connection.provider_id)?.name ??
    connection.extra?.name ?? connection.provider_id

  const memoryGroups = [...new Set(memories.rows.map(memory => memory.agent_id ?? 'shared'))]
  const memorySummary = memoryGroups.map(agent =>
    `${agent}: ${memories.rows.filter(memory => (memory.agent_id ?? 'shared') === agent).length}`
  ).join(' · ')

  const integrations: { id: string; name: string; on: boolean; src?: string }[] = [
    { id: 'supabase', name: 'Supabase', on: true },
    { id: 'cloudflare', name: 'Cloudflare', on: true },
    { id: 'github', name: 'GitHub', on: !!hook.settings.github_login },
    { id: 'telegram', name: 'Telegram', on: !!hook.settings.telegram_bot },
    ...connections.rows.map(connection => ({
      id: connection.extra?.type === 'mcp' ? 'mcp' : connection.provider_id,
      name: connection.extra?.name ?? agentOf(connection),
      on: true,
      src: connection.extra?.logo
    }))
  ]

  const tile = (title: string, value: string, note: string, page: string) =>
    <button className="v2-card tile overview-stat" onClick={() => go(page)} key={title}>
      <small>{title}</small>
      <strong>{value}</strong>
      <span>{note}</span>
    </button>

  return <div className="overview-page">
    <section className="overview-hero">
      <div className="overview-hero-copy">
        <span className="overview-eyebrow">
          <span className="overview-live-dot"/> YOUR AI CONTROL CENTER
        </span>
        <h1>Ideas in.<br/><em>Progress out.</em></h1>
        <p>
          One workspace to plan, research, build and move your projects
          forward with your connected AI team.
        </p>
        <div className="overview-actions">
          <button className="primary-button" onClick={() => go('Team Room')}>
            Open Team Room ↗
          </button>
          <button className="secondary-button" onClick={() => go('AI Store')}>
            Manage AI connections
          </button>
        </div>
      </div>

      <div className="overview-orbit" aria-label="Your AI team">
        <div className="atom">
          <div className="atom-core"><Sparkles size={22}/><b>Your AI Team</b></div>
          {connectedAgents.length === 0 && <div className="atom-plane" style={{ '--tilt': '-28deg' } as React.CSSProperties}><span className="atom-ring"/></div>}
          {/* One orbit per AI. A new AI adds a new orbit, tilted so they spread around the core like an atom. */}
          {connectedAgents.slice(0, 12).map((connection, index, list) => {
            const tilt = list.length === 1 ? -28 : Math.round(-70 + (index * 180) / list.length)
            const style = { '--tilt': `${tilt}deg`, '--dur': `${24 + index * 3}s`, '--dir': index % 2 ? 'reverse' : 'normal', '--delay': `${-index * 5}s` } as React.CSSProperties
            return <div className="atom-plane atom-plane-agents" style={style} key={connection.provider_id}>
              <span className="atom-ring"/>
              <div className="atom-agent" title={connection.extra?.name ?? connection.provider_id}>
                <span className="atom-agent-face"><Logo id={connection.provider_id} src={connection.extra?.logo} size={22}/></span>
              </div>
            </div>
          })}
        </div>
        {connectedAgents.length === 0 && <div className="overview-orbit-empty">Connect an AI<br/>to get started</div>}
      </div>

      <div className="overview-hero-foot">
        <span><i/> Secure workspace</span>
        <span>Human approval stays in control</span>
        <span>{connectedAgents.length} AI connection{connectedAgents.length === 1 ? '' : 's'} active</span>
      </div>
    </section>

    {used > FREE_STORAGE * 0.8 &&
      <div className="auth-error">
        Cloud Library storage is over 80%. Consider removing files you no longer need.
      </div>
    }

    <section className="overview-section">
      <div className="overview-section-heading">
        <div>
          <span className="overview-kicker">AT A GLANCE</span>
          <h2>Workspace overview</h2>
          <p>Your projects, knowledge and shared resources.</p>
        </div>
      </div>

      <div className="v2-grid overview-stats">
        {tile('Projects', String(projects.length),
          `${count('completed')} completed · ${count('active')} active · ${count('paused')} paused`,
          'Projects')}

        {tile('Workspaces',
          String(1 + members.rows.filter(member => member.role === 'separate').length),
          `${members.rows.filter(member => member.role === 'moderator').length} moderators`,
          'Settings')}

        {tile('Agent memory', String(memories.rows.length),
          memorySummary || 'No saved memories yet',
          'Agent Memory')}

        {tile('Cloud library', size(used),
          `${files.rows.length} files · 1 GB available on free tier`,
          'Cloud Library')}
      </div>
    </section>

    <section className="overview-section">
      <div className="overview-section-heading overview-heading-row">
        <div>
          <span className="overview-kicker">YOUR CONNECTED PROVIDERS</span>
          <h2>Meet your AI team</h2>
          <p>Only providers with a saved API connection appear here.</p>
        </div>
        <button className="secondary-button" onClick={() => go('AI Store')}>
          Manage connections ↗
        </button>
      </div>

      {connectedAgents.length === 0
        ? <div className="overview-empty-team">
            <div className="overview-empty-icon">✦</div>
            <div>
              <b>Your AI team is waiting</b>
              <p>
                Connect an API in AI Store. Connected providers will
                appear here automatically.
              </p>
            </div>
            <button className="primary-button" onClick={() => go('AI Store')}>
              Connect your first AI
            </button>
          </div>
        : <div className="overview-team-grid">
            {connectedAgents.map(connection =>
              <article className="overview-agent-card" key={connection.provider_id}>
                <div className="overview-agent-top">
                  <div className="overview-agent-logo">
                    <Logo id={connection.provider_id} src={connection.extra?.logo} size={30}/>
                  </div>
                  <span className="overview-connected"><i/> CONNECTED</span>
                </div>
                <h3>{providerName(connection)}</h3>
                <p>{connection.model || 'Automatic model selection'}</p>
                <div className="overview-agent-foot">
                  <span>API connection active</span>
                  <button onClick={() => go('AI Store')}>Manage ↗</button>
                </div>
              </article>
            )}
          </div>
      }
    </section>

    <section className="overview-section overview-integrations">
      <div className="overview-section-heading">
        <div>
          <span className="overview-kicker">WORKSPACE SERVICES</span>
          <h2>Connected services</h2>
        </div>
      </div>

      <div className="overview-service-list">
        {integrations.map(service =>
          <div className="overview-service" key={service.id + service.name}>
            <Logo id={service.id} src={service.src} size={21}/>
            <span>{service.name}</span>
            <small className={service.on ? 'service-on' : 'service-off'}>
              {service.on ? 'Connected' : 'Not connected'}
            </small>
          </div>
        )}
      </div>
    </section>
  </div>
}
export function Limits({ owner }: { owner: string }) {
  const { rows: connections, load: loadConnections } = useConnections(owner)
  const [usage, setUsage] = useState<UsageRow[]>([])
  type Live = { provider: string; http?: number; headers?: Record<string, string>; account?: Record<string, unknown>; error?: string }
  const [live, setLive] = useState<Record<string, Live>>({})
  const [liveBusy, setLiveBusy] = useState(false)
  const checkLive = async () => { setLiveBusy(true); try { const r = await api<{ providers: Live[] }>('limits_live'); setLive(Object.fromEntries(r.providers.map(x => [x.provider, x]))) } catch { /* keep old */ } setLiveBusy(false) }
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

  useEffect(() => { if (connections.length) void checkLive() }, [connections.length])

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

              {c && (() => {
                const l = live[p.id]
                const h = Object.entries(l?.headers ?? {})
                const acc = l?.account
                return <div className="limits-live-credit">
                  <b>Live from provider {liveBusy && '…'}</b>
                  {l?.error && <span>Could not check: {l.error}</span>}
                  {l?.http === 429 && <span>⚠ Rate limited right now (HTTP 429)</span>}
                  {acc && <span>{Object.entries(acc).slice(0, 5).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · ')}</span>}
                  {h.slice(0, 8).map(([k, v]) => <span key={k}>{k.replace(/^x-|^anthropic-/, '')}: {v}</span>)}
                  {l && !h.length && !acc && !l.error && <span>This provider does not publish remaining quota through its API. Open its dashboard for exact limits.</span>}
                  {!l && !liveBusy && <span>Checking…</span>}
                  <button className="secondary-button" disabled={liveBusy} onClick={() => void checkLive()}>Check now</button>
                </div>
              })()}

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

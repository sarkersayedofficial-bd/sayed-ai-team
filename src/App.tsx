import { useEffect, useMemo, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { isSupabaseConfigured, supabase } from './supabase'
import { APP_VERSION, Logo, ThemeToggle, useTheme } from './theme'
import { Landing } from './Landing'
import { AccessDashboard, SetPassword, signOutAndRecord, useLoginTracking, type Access, type Role } from './Access'
import { Chat } from './v2/Chat'
import { Plugins } from './v2/plugins'
import { ProfileCard, SecurityCard, StorageAdmin } from './v2/account'
import { api } from './v2/lib'
import { AgentMemory, Automations, GitHubPage, Home, Library, Limits, Store, useSettings, WorkspaceSettings } from './v2/pages'
import {
  Activity, Menu, Archive, ArrowDownToLine, ArrowRight, Bot, Check, ChevronDown,
  CircleHelp, ClipboardCheck, Code2, Copy, Database, FileText, FolderKanban,
  Gauge, Github, LayoutDashboard, Puzzle, AlertTriangle, Lightbulb, MessageSquare, Plus, Search,
  Send, Settings, ShieldCheck, Sparkles, Trash2, Upload, WandSparkles, X, Users, Radio, PauseCircle, PlayCircle
} from 'lucide-react'

type AgentId = 'chatgpt' | 'perplexity' | 'gemini' | 'claude'
type Status = 'Queued' | 'In progress' | 'Waiting for response' | 'Review' | 'Completed' | 'Paused'
type Project = { id: string; name: string; description: string; repo: string; createdAt: string }
type Task = { id: string; projectId: string; title: string; agent: AgentId; status: Status; prompt: string; response: string; createdAt: string }
type Memory = { id: string; projectId: string; type: 'Fact' | 'Decision' | 'Preference'; title: string; content: string; createdAt: string }
type Audit = { id: string; projectId: string; repo: string; summary: string; findings: string; proposal: string; status: 'Draft' | 'Ready for review' | 'Reviewed'; createdAt: string }
type Data = { projects: Project[]; tasks: Task[]; memories: Memory[]; audits: Audit[]; budget: Record<AgentId, { limit: number; used: number }> }
type ChatMessage = { id: string; user_id: string; project_id: string; sender_type: 'user' | 'manager' | 'agent'; sender_name: string; agent_id: AgentId | null; content: string; created_at: string }

const STORAGE_KEY = 'sayed-ai-team-v1-data'
const agents: { id: AgentId; name: string; role: string; color: string; initials: string; prompt: string }[] = [
  { id: 'chatgpt', name: 'ChatGPT', role: 'Planning · Coordination · Final audit', color: '#8bdbb2', initials: 'C', prompt: 'You are the planning and quality-audit lead in Sayvonex. Review the project context, define clear steps, risks, acceptance criteria and a practical next action. Do not claim to have changed files or executed actions. Return a concise, structured response.' },
  { id: 'perplexity', name: 'Perplexity', role: 'Research · Sources · Fact-checking', color: '#70c9dc', initials: 'P', prompt: 'You are the research specialist in Sayvonex. Research the task using reliable, current sources. Separate verified facts from assumptions, include source links and dates, explain pros/cons and identify risks. Do not invent citations.' },
  { id: 'gemini', name: 'Gemini', role: 'Design · UX · Image concepts', color: '#a99cff', initials: 'G', prompt: 'You are the design specialist in Sayvonex. Produce a clear design direction, page structure, user flows, visual system, responsive behavior and accessible UI guidance. If image generation is requested, provide a precise image brief. Do not modify files.' },
  { id: 'claude', name: 'Claude', role: 'Coding · Debugging · Implementation', color: '#e9ae83', initials: 'A', prompt: 'You are the implementation engineer in Sayvonex. Work only from the supplied requirements and files. Provide exact file paths and complete code or precise patches, explain how to test, and list risks. Do not claim to commit, push, merge or deploy. Never make changes without the project owner applying them.' },
]
const emptyData: Data = {
  projects: [{ id: 'p-demo', name: 'Sayvonex', description: 'Central workspace for planning, research, design and development with four AI assistants.', repo: '', createdAt: new Date().toISOString() }],
  tasks: [], memories: [], audits: [],
  budget: { chatgpt: { limit: 100, used: 0 }, perplexity: { limit: 100, used: 0 }, gemini: { limit: 100, used: 0 }, claude: { limit: 100, used: 0 } }
}
const nav = [
  ['Overview', LayoutDashboard], ['Projects', FolderKanban], ['AI Workspace', Bot], ['AI Team Room', Users],
  ['Shared Memory', Database], ['GitHub Audit', Github], ['Usage & Budget', Gauge], ['Settings', Settings]
] as const
/** Warnings, errors and cancellations show red; everything else is a success (green). */
const isBad = (m: string) => /\b(could not|couldn'?t|can'?t|cannot|failed|failure|error|invalid|cancel(?:led|ed)?|denied|rejected|unable|expired|too many|not allowed|only the|unsupported|no access|warning|disconnected|deleted|removed|not found|not connected|missing|required|exceeded|forbidden|unauthori[sz]ed|server error)\b/i.test(m)
const id = () => Math.random().toString(36).slice(2, 10)
const safeParse = (): Data => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return emptyData
    const parsed = JSON.parse(raw) as Data
    return { ...emptyData, ...parsed, budget: { ...emptyData.budget, ...parsed.budget } }
  } catch { return emptyData }
}
const agent = (id: AgentId) => agents.find(a => a.id === id)!
const fmtDate = (date: string) => new Date(date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [linkError, setLinkError] = useState('')
  // The public home page shows unless the visitor is following a login, invitation or OAuth link.
  const [showLogin, setShowLogin] = useState(() => window.location.search.length > 1 || window.location.hash.length > 1 || window.location.pathname !== '/')

  useEffect(() => {
    if (!supabase) { setCheckingSession(false); return }
    // Invitation / password-reset links carry a token_hash that we verify ourselves.
    const q = new URLSearchParams(window.location.search)
    const hash = q.get('token_hash'), kind = q.get('type')
    if (hash && (kind === 'invite' || kind === 'recovery' || kind === 'magiclink')) {
      window.history.replaceState({}, '', window.location.pathname)
      supabase.auth.verifyOtp({ token_hash: hash, type: kind }).then(({ error }) => { if (error) setLinkError(error.message) })
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setCheckingSession(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession)
      setCheckingSession(false)
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  if (checkingSession) return <div className="auth-loading">Loading your secure workspace…</div>
  if (!isSupabaseConfigured || !supabase) return <SetupRequired />
  if (!session && !showLogin) return <Landing onSignIn={() => { window.history.pushState({}, '', '/?login'); setShowLogin(true) }}/>
  if (!session) return <><AuthScreen/>{linkError && <div className="toast toast-bad" role="alert"><AlertTriangle size={16}/><span>This link is invalid or has expired ({linkError}). Ask the owner to send a new invitation.</span></div>}</>
  return <Gate key={session.user.id} userId={session.user.id} email={session.user.email ?? ''} />
}

function Gate({ userId, email }: { userId: string; email: string }) {
  const [access, setAccess] = useState<Access | null>(null)
  const [error, setError] = useState('')
  const load = async () => {
    const { data, error: accessError } = await supabase!.rpc('my_access')
    if (accessError) setError(accessError.message)
    else setAccess(data as Access)
  }
  useEffect(() => { void load() }, [])

  if (error) return <div className="auth-loading">Access check failed: {error}</div>
  if (!access) return <div className="auth-loading">Checking your access…</div>
  if (access.role === 'pending' || access.role === 'none' || !access.owner_id) return <div className="auth-screen"><div className="auth-card"><h1>No access</h1><p>{email} has not been invited yet.</p><button className="secondary-button" onClick={() => void supabase!.auth.signOut()}>Sign out</button></div></div>
  if (!access.activated) return <SetPassword email={email} onDone={() => void load()} />
  return <WorkspaceApp userId={access.owner_id} selfId={userId} role={access.role} email={email} onSignOut={() => void signOutAndRecord(userId)} />
}

function WorkspaceApp({ userId, selfId, role, email, onSignOut }: { userId: string; selfId: string; role: Role; email: string; onSignOut: () => void }) {
  useLoginTracking(selfId)
  const isModerator = role === 'moderator'
  const cacheKey = `${STORAGE_KEY}:${userId}`
  const accessPage = role === 'owner' ? 'Admin Dashboard' : 'Moderator Dashboard'
  const workspace = useSettings(userId)
  const navItems: readonly (readonly [string, typeof Users])[] = isModerator
    ? [['Team Room', Users], ['Codespace', Code2], ['GitHub', Github], ['Cloud Library', Archive]]
    : [['Overview', LayoutDashboard], ['Projects', FolderKanban], ['Codespace', Code2], ['Team Room', Users], ['AI Store', Sparkles], ['Plugins', Puzzle], ['GitHub', Github], ['Cloud Library', Archive],
      ['Agent Memory', Database], ['Limits & Billing', Gauge], ['Automations', Activity], [accessPage, ShieldCheck], ['Settings', Settings]]
  const [data, setData] = useState<Data>(emptyData)
  const [dataLoaded, setDataLoaded] = useState(false)
  const [syncStatus, setSyncStatus] = useState('Loading cloud data…')
  const [page, setPage] = useState(isModerator ? 'Team Room' : 'Overview')
  const [activeProject, setActiveProject] = useState('p-demo')
  const [search, setSearch] = useState('')
  const [modal, setModal] = useState<'project' | 'task' | 'memory' | 'audit' | null>(null)
  const [toast, setToast] = useState('')
  useEffect(() => {
    // Returning from Google's or GitHub's sign-in page: finish connecting, then enable the connector for the AI that asked.
    const q = new URLSearchParams(window.location.search)
    const state = q.get('state'), code = q.get('code'), denied = q.get('error')
    const isGd = !!state?.startsWith('gd.'), isGh = !!state?.startsWith('gh.')
    if (!isGd && !isGh) return
    window.history.replaceState({}, '', window.location.pathname)
    if (isModerator) return
    let pending: { ai: string; provider: string; connector: string } | null = null
    try { pending = JSON.parse(sessionStorage.getItem('sv-connect') ?? 'null'); sessionStorage.removeItem('sv-connect') } catch { /* ignore */ }
    const label = isGd ? 'Google Drive' : 'GitHub'
    setPage(pending ? 'Plugins' : isGd ? 'Cloud Library' : 'GitHub')
    if (pending) try { sessionStorage.setItem('sv-connect-open', JSON.stringify(pending.provider)) } catch { /* ignore */ }
    if (denied || !code) { setToast(`${label} connection was cancelled.`); return }
    api(isGd ? 'gdrive_callback' : 'github_oauth_exchange', { code, state })
      .then(() => pending ? api('connector_enable', { ai: pending.ai, connector: pending.connector }) : undefined)
      .then(() => setToast(pending ? `${label} connected` : `${label} connected`))
      .catch(e => setToast((e as Error).message))
  }, [])
  const [selectedTask, setSelectedTask] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const themeState = useTheme()
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    async function loadWorkspace() {
      if (!supabase) return
      setSyncStatus('Loading cloud data…')
      const { data: row, error } = await supabase.from('workspaces').select('data').eq('user_id', userId).maybeSingle()
      if (cancelled) return
      if (error) {
        setSyncStatus('Database error — check setup')
        setToast(`Could not load cloud data: ${error.message}`)
        return
      }
      if (row?.data && typeof row.data === 'object') {
        const cloudData = row.data as Data
        setData({ ...emptyData, ...cloudData, budget: { ...emptyData.budget, ...cloudData.budget } })
      } else {
        // One-time migration of browser-only MVP data, for the app owner only.
        const legacy = role === 'owner' ? safeParse() : emptyData
        setData(legacy)
      }
      setDataLoaded(true)
      setSyncStatus('Cloud database connected')
    }
    loadWorkspace()
    return () => { cancelled = true }
  }, [userId])

  // Projects created from Telegram (server side) appear here without a refresh.
  const dataRef = useRef(data)
  dataRef.current = data
  useEffect(() => {
    if (!dataLoaded || !supabase) return
    const ch = supabase.channel(`ws-${userId}`).on('postgres_changes', { event: '*', schema: 'public', table: 'workspaces', filter: `user_id=eq.${userId}` }, payload => {
      const next = (payload.new as { data?: Data } | null)?.data
      if (!next || typeof next !== 'object') return
      if (JSON.stringify({ ...emptyData, ...next, budget: { ...emptyData.budget, ...next.budget } }) === JSON.stringify(dataRef.current)) return
      setData({ ...emptyData, ...next, budget: { ...emptyData.budget, ...next.budget } })
    }).subscribe()
    return () => { void supabase!.removeChannel(ch) }
  }, [dataLoaded, userId])

  useEffect(() => {
    if (!dataLoaded || !supabase) return
    if (isModerator) { setSyncStatus('Moderator · read only'); return }
    localStorage.setItem(cacheKey, JSON.stringify(data))
    setSyncStatus('Saving…')
    const timer = window.setTimeout(async () => {
      const { error } = await supabase!.from('workspaces').upsert({
        user_id: userId,
        data,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' })
      if (error) {
        setSyncStatus('Cloud sync failed')
        setToast(`Cloud save failed: ${error.message}`)
      } else {
        setSyncStatus('Synced to cloud')
      }
    }, 700)
    return () => window.clearTimeout(timer)
  }, [data, dataLoaded, userId])
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(''), isBad(toast) ? 6000 : 2600); return () => clearTimeout(t) } }, [toast])
  const currentProject = data.projects.find(p => p.id === activeProject) ?? data.projects[0]
  const effectiveProjectId = currentProject?.id ?? ''
  const projectTasks = data.tasks.filter(t => t.projectId === effectiveProjectId)
  const projectMemories = data.memories.filter(m => m.projectId === effectiveProjectId)
  const projectAudits = data.audits.filter(a => a.projectId === effectiveProjectId)
  const completed = projectTasks.filter(t => t.status === 'Completed').length
  const selected = projectTasks.find(t => t.id === selectedTask)

  const update = (fn: (prev: Data) => Data) => setData(prev => fn(prev))
  const addProject = (name: string, description: string, repo: string) => {
    const p = { id: id(), name, description, repo, createdAt: new Date().toISOString() }
    update(d => ({ ...d, projects: [...d.projects, p] })); setActiveProject(p.id); setPage('Projects'); setModal(null); setToast('Project created')
  }
  const createProject = (name: string) => {
    const p = { id: id(), name, description: '', repo: '', createdAt: new Date().toISOString() }
    update(d => ({ ...d, projects: [...d.projects, p] }))
    return p.id
  }
  const addTask = (title: string, agentId: AgentId, prompt: string) => {
    const t: Task = { id: id(), projectId: activeProject, title, agent: agentId, status: 'Queued', prompt, response: '', createdAt: new Date().toISOString() }
    update(d => ({ ...d, tasks: [t, ...d.tasks] })); setSelectedTask(t.id); setModal(null); setPage('AI Workspace'); setToast('Task added to workspace')
  }
  const patchTask = (taskId: string, patch: Partial<Task>) => update(d => ({ ...d, tasks: d.tasks.map(t => t.id === taskId ? { ...t, ...patch } : t) }))
  const addMemory = (type: Memory['type'], title: string, content: string) => {
    const m: Memory = { id: id(), projectId: activeProject, type, title, content, createdAt: new Date().toISOString() }
    update(d => ({ ...d, memories: [m, ...d.memories] })); setModal(null); setToast('Memory saved')
  }
  const addAudit = (repo: string, summary: string, findings: string, proposal: string) => {
    const a: Audit = { id: id(), projectId: activeProject, repo, summary, findings, proposal, status: 'Draft', createdAt: new Date().toISOString() }
    update(d => ({ ...d, audits: [a, ...d.audits] })); setModal(null); setPage('GitHub Audit'); setToast('Audit note saved')
  }
  const copy = async (value: string) => { await navigator.clipboard.writeText(value); setToast('Copied to clipboard') }
  const exportBackup = () => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'sayed-ai-team-backup.json'; a.click(); URL.revokeObjectURL(url); setToast('Backup exported')
  }
  const importBackup = (file?: File) => {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => { try { const parsed = JSON.parse(String(reader.result)) as Data; if (!Array.isArray(parsed.projects) || parsed.projects.length === 0 || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.memories) || !Array.isArray(parsed.audits)) throw new Error(); setData({ ...emptyData, ...parsed, budget: { ...emptyData.budget, ...parsed.budget } }); setActiveProject(parsed.projects[0].id); setToast('Backup restored to cloud') } catch { setToast('Invalid backup file') } }
    reader.readAsText(file)
  }
  const removeProject = (projectId: string) => {
    if (data.projects.length <= 1) { setToast('Keep at least one project'); return }
    if (!confirm('Delete this project and its tasks, memory, audit notes and Team Room messages?')) return
    update(d => ({ ...d, projects: d.projects.filter(p => p.id !== projectId), tasks: d.tasks.filter(t => t.projectId !== projectId), memories: d.memories.filter(m => m.projectId !== projectId), audits: d.audits.filter(a => a.projectId !== projectId) }))
    if (activeProject === projectId) setActiveProject(data.projects.find(p => p.id !== projectId)!.id)
    if (!supabase) { setToast('Project deleted'); return }
    void supabase.from('ai_chat_messages').delete().eq('user_id', userId).eq('project_id', projectId).then(({ error }) => {
      setToast(error ? `Project deleted, but Team Room messages could not be removed: ${error.message}` : 'Project deleted')
    })
  }

  return <div className={`app-shell ${menuOpen ? 'menu-open' : ''}`}>
    {menuOpen && <div className="menu-backdrop" onClick={() => setMenuOpen(false)}/>}
    <aside className="sidebar">
      <div className="brand brand-logo"><b className="menu-title">Menu</b><small className="brand-version">Sayvonex v{APP_VERSION}</small></div>
      <div className="workspace-label">WORKSPACE</div>
      <div className="project-switch">
                <div className="project-icon"><FolderKanban size={16}/></div>
        <select aria-label="Active project" value={effectiveProjectId} onChange={e => setActiveProject(e.target.value)}>
          {data.projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select><ChevronDown size={14}/>
      </div>
      <nav className="nav-list">
        {navItems.map(([name, Icon]) => <button key={name} className={`nav-item ${page === name ? 'active' : ''}`} onClick={() => { setPage(name); setMenuOpen(false) }}><Icon size={17}/><span>{name}</span>{name === 'AI Workspace' && projectTasks.length > 0 && <em>{projectTasks.length}</em>}</button>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="safe-card"><div className="safe-icon"><ShieldCheck size={17}/></div><div><b>Owner approval required</b><small>No automatic GitHub writes or deploys.</small></div></div>
        <div className="profile"><div className="avatar">S</div><div><b>{role === 'owner' ? 'Project Owner' : isModerator ? 'Moderator' : 'Workspace Owner'}</b><small>Human-in-the-loop mode</small></div><span className="online-dot"/></div>
      </div>
    </aside>

    <main className="main">
      <header className="topbar">
        <Logo className="topbar-logo" height={34}/>
        <div className="top-actions"><div className={`save-state ${syncStatus.includes('failed') || syncStatus.includes('error') ? 'sync-error' : ''}`}><span/> {syncStatus}</div><ThemeToggle theme={themeState.theme} toggle={themeState.toggle}/><button className="icon-button" title="Help" onClick={() => setToast('Your projects and work are saved to your Supabase cloud database. Export backups regularly.')}><CircleHelp size={18}/></button><span className="account-email">{email}</span><button className="secondary-button signout-button" onClick={onSignOut}>Sign out</button></div>
      </header>
      <nav className="menubar" aria-label="Main menu">
        <button className="menubar-button" aria-label="Menu" onClick={() => setMenuOpen(o => !o)}><Menu size={18}/> <span>Menu</span></button>
        <div className="crumb">Workspace <span>/</span> <b>{page}</b></div>
      </nav>
      <div className="content">
        {page === 'Overview' && <Home owner={userId} projects={data.projects} hook={workspace} go={setPage}/>}
        {(page === 'Codespace' || page === 'Team Room') && <Chat key={page} owner={userId} isModerator={isModerator} kind={page === 'Codespace' ? 'codespace' : 'team'} projects={data.projects} onNewProject={createProject} onToast={setToast}/>}
        {page === 'Plugins' && !isModerator && <Plugins owner={userId} onToast={setToast} go={setPage}/>}
        {page === 'AI Store' && !isModerator && <Store owner={userId} onToast={setToast}/>}
        {page === 'GitHub' && <GitHubPage owner={userId} isModerator={isModerator} hook={workspace} onToast={setToast}/>}
        {page === 'Cloud Library' && <Library owner={userId} isModerator={isModerator} onToast={setToast}/>}
        {page === 'Agent Memory' && !isModerator && <AgentMemory owner={userId} onToast={setToast}/>}
        {page === 'Limits & Billing' && !isModerator && <Limits owner={userId}/>}
        {page === 'Automations' && !isModerator && <Automations owner={userId} onToast={setToast}/>}
        {page === 'Settings' && !isModerator && <><WorkspaceSettings owner={userId} hook={workspace} onToast={setToast}/><div className="v2-grid" style={{ marginTop: 16 }}><ProfileCard email={email} onToast={setToast}/><SecurityCard onToast={setToast}/><StorageAdmin onToast={setToast}/></div></>}
        {page === 'Projects' && <Projects data={data} active={activeProject} onSelect={setActiveProject} onCreate={() => setModal('project')} onDelete={removeProject}/>}
        {page === accessPage && !isModerator && <AccessDashboard role={role}/>}
      </div>
    </main>

    {modal && <Modal title={modal === 'project' ? 'Create project' : modal === 'task' ? 'Create AI task' : modal === 'memory' ? 'Add shared memory' : 'New GitHub audit note'} onClose={() => setModal(null)}>
      {modal === 'project' && <ProjectForm onSubmit={addProject}/>}
      {modal === 'task' && <TaskForm onSubmit={addTask} memories={projectMemories} project={currentProject}/>}
      {modal === 'memory' && <MemoryForm onSubmit={addMemory}/>}
      {modal === 'audit' && <AuditForm project={currentProject} onSubmit={addAudit}/>}
    </Modal>}
    <input ref={fileRef} type="file" accept="application/json" hidden onChange={e => importBackup(e.target.files?.[0])}/>
    {toast && <div className={`toast ${isBad(toast) ? 'toast-bad' : 'toast-good'}`} role={isBad(toast) ? 'alert' : 'status'}>{isBad(toast) ? <AlertTriangle size={16}/> : <Check size={16}/>}<span>{toast}</span><button className="toast-close" aria-label="Dismiss" onClick={() => setToast('')}><X size={14}/></button></div>}
  </div>
}

function SetupRequired() {
  return <div className="auth-screen"><div className="auth-card"><Logo className="auth-logo" height={52}/><div className="eyebrow">FIRST-TIME SETUP</div><h1>Connect your cloud database</h1><p>Before using Sayvonex on both laptop and phone, create a Supabase project and add its URL and publishable key to the app environment.</p><ol><li>Create a Supabase project.</li><li>Run <code>supabase/schema.sql</code> in Supabase SQL Editor.</li><li>Copy <code>.env.example</code> to <code>.env.local</code> and fill in the project URL and publishable/anon key.</li><li>Restart the app or redeploy it after adding the environment variables.</li></ol><div className="auth-info">Use only the publishable/anon key in the frontend. Never use the service_role key here.</div></div></div>
}

function AuthScreen() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('error_description') ?? '')
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!supabase) return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      })
      if (signInError) setError(signInError.message)
      else setMessage('Login successful. Opening your workspace…')
    } catch {
      setError('Could not reach Supabase. Check your internet connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  const themeState = useTheme()
  return (
    <div className="auth-screen lg">
      <div className="lg-top"><Logo height={34}/><ThemeToggle theme={themeState.theme} toggle={themeState.toggle}/></div>
      <div className="lg-wrap">
        <section className="lg-brand" aria-hidden="false">
          <span className="lg-kicker">AI TEAM WORKSPACE</span>
          <h2>One workspace for every AI you use.</h2>
          <p>Chat with several AI models in one room, connect your tools, and approve every important action yourself.</p>
          <ul>
            <li><Users size={16}/> Group chat with ChatGPT, Claude, Gemini, Grok and more</li>
            <li><ShieldCheck size={16}/> You approve pushes, deployments and other changes</li>
            <li><Sparkles size={16}/> Connect GitHub, Google Drive, Telegram and MCP tools</li>
          </ul>
        </section>
        <div className="auth-card lg-card">
          <div className="eyebrow">SIGN IN</div>
          <h1>Welcome back</h1>
          <p>Sign in to your private Sayvonex workspace.</p>
          <form onSubmit={submit}>
            <label className="field">
              <span>Email address</span>
              <input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com"/>
            </label>
            <label className="field">
              <span>Password</span>
              <input type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter your password"/>
            </label>
            {error && <div className="auth-error" role="alert">{error}</div>}
            {message && <div className="auth-info" role="status">{message}</div>}
            <button className="primary-button auth-submit" disabled={busy}>
              {busy ? 'Please wait…' : 'Sign in'} <ArrowRight size={15}/>
            </button>
          </form>
          <div className="auth-foot"><ShieldCheck size={14}/> Private login · Authorized accounts only</div>
        </div>
      </div>
      <footer className="lg-foot">Sayvonex · SaaS Workspace · v{APP_VERSION}</footer>
    </div>
  )
}
function PageHeading({eyebrow, title, desc, action}: {eyebrow: string; title: string; desc: string; action?: React.ReactNode}) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{desc}</p></div>{action}</div>
}
function Projects({data, active, onSelect, onCreate, onDelete}: any) {
  return <><PageHeading eyebrow="WORKSPACE ORGANIZATION" title="Projects" desc="Keep each idea, task, memory and audit in its own space." action={<button className="primary-button" onClick={onCreate}><Plus size={16}/> Create project</button>}/><div className="project-list">{data.projects.map((p: Project) => <div className={`project-card ${active === p.id ? 'selected' : ''}`} key={p.id}><div className="project-icon large"><FolderKanban size={20}/></div><div className="project-info"><div className="project-title-row"><h3>{p.name}</h3>{active === p.id && <span className="active-tag">ACTIVE</span>}</div><p>{p.description || 'No description yet.'}</p><small>{p.repo ? p.repo : 'No GitHub repository linked'} · Created {fmtDate(p.createdAt)}</small></div><div className="project-actions"><button className="secondary-button" onClick={() => onSelect(p.id)}>{active === p.id ? 'Selected' : 'Open project'}</button><button className="icon-button danger" title="Delete project" onClick={() => onDelete(p.id)}><Trash2 size={16}/></button></div></div>)}</div></>
}

function Workspace({tasks, selected, onSelect, onNew, onPatch, onCopy}: any) {
  const [response, setResponse] = useState(selected?.response ?? '')
  useEffect(() => setResponse(selected?.response ?? ''), [selected?.id, selected?.response])
  const promptFor = (task: Task) => `${agent(task.agent).prompt}\n\nTASK: ${task.title}\n\nPROJECT CONTEXT AND SHARED MEMORY:\n${task.prompt}\n\nReturn your result in a structured format. Clearly separate verified facts from assumptions. Do not claim external actions were performed.`
  return <><PageHeading eyebrow="FOUR SPECIALISTS · ONE WORKSPACE" title="AI Workspace" desc="Create a task, hand it to the right AI, then bring its response back here." action={<button className="primary-button" onClick={onNew}><Plus size={16}/> New task</button>}/>
    <div className="workspace-layout">
      <div className="task-list-panel"><div className="panel-heading"><b>Task queue</b><span>{tasks.length} tasks</span></div>{tasks.length === 0 ? <div className="empty-state"><Bot size={26}/><b>No tasks yet</b><p>Create your first task and choose an AI specialist.</p><button className="primary-button" onClick={onNew}>Create task</button></div> : tasks.map((t: Task) => <button key={t.id} className={`task-row ${selected?.id === t.id ? 'selected' : ''}`} onClick={() => onSelect(t.id)}><div className="task-agent" style={{'--agent-color': agent(t.agent).color} as React.CSSProperties}>{agent(t.agent).initials}</div><div className="task-row-copy"><b>{t.title}</b><small>{agent(t.agent).name} · {fmtDate(t.createdAt)}</small><span className={`task-status status-${t.status.toLowerCase().replaceAll(' ', '-')}`}>{t.status}</span></div></button>)}</div>
      <div className="task-detail-panel">{selected ? <><div className="detail-top"><div><div className="eyebrow">TASK DETAILS</div><h3>{selected.title}</h3><small>Assigned to {agent(selected.agent).name}</small></div><select value={selected.status} onChange={e => onPatch(selected.id, { status: e.target.value as Status })}>{(['Queued','In progress','Waiting for response','Review','Completed','Paused'] as Status[]).map(s => <option key={s}>{s}</option>)}</select></div>
        <div className="prompt-box"><div className="box-label"><span><WandSparkles size={15}/> HANDOFF PROMPT</span><button className="text-button" onClick={() => onCopy(promptFor(selected))}><Copy size={14}/> Copy prompt</button></div><p>{promptFor(selected)}</p><div className="handoff-steps"><span>1. Copy prompt</span><ArrowRight size={13}/><span>2. Open {agent(selected.agent).name}</span><ArrowRight size={13}/><span>3. Paste response below</span></div></div>
        <div className="response-area"><div className="box-label"><span><MessageSquare size={15}/> AI RESPONSE</span><span className="muted-label">Manual paste</span></div><textarea value={response} onChange={e => setResponse(e.target.value)} placeholder="Paste the AI's response here. It will be saved to this task..."/><div className="response-actions"><button className="secondary-button" onClick={() => { onPatch(selected.id, { response, status: response.trim() ? 'Review' : selected.status }); }}>Save response</button><button className="primary-button" onClick={() => { onPatch(selected.id, { response, status: 'Review' }); }}>Save & send to review <ArrowRight size={15}/></button></div></div>
        {selected.response && <div className="saved-response"><b><Check size={15}/> Saved response</b><p>{selected.response}</p></div>}
      </> : <div className="empty-state large-empty"><Bot size={34}/><h3>Select a task</h3><p>Choose a task from the queue or create a new one to begin.</p></div>}</div>
    </div>
    <div className="notice"><Lightbulb size={18}/><div><b>Manual handoff is intentional in v1</b><p>This avoids API costs. The app prepares prompts and stores responses; you use each AI's own website for the actual conversation.</p></div></div>
  </>
}


function GroupChat({ userId, projectId, projectName, memories, canClear, onToast }: { userId: string; projectId: string; projectName: string; memories: Memory[]; canClear: boolean; onToast: (message: string) => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [draft, setDraft] = useState('')
  const [agentId, setAgentId] = useState<AgentId>('chatgpt')
  const [reply, setReply] = useState('')
  const [loading, setLoading] = useState(true)
  const bottomRef = useRef<HTMLDivElement>(null)

  const loadMessages = async () => {
    if (!supabase || !projectId) return
    const { data, error } = await supabase.from('ai_chat_messages').select('*').eq('user_id', userId).eq('project_id', projectId).order('created_at', { ascending: true }).limit(500)
    if (error) { onToast(`Could not load team chat: ${error.message}`); setLoading(false); return }
    setMessages((data ?? []) as ChatMessage[])
    setLoading(false)
  }

  useEffect(() => {
    setLoading(true)
    setMessages([])
    void loadMessages()
    if (!supabase || !projectId) return
    const channel = supabase.channel(`team-room-${userId}-${projectId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ai_chat_messages', filter: `user_id=eq.${userId}` }, payload => {
        if (payload.eventType === 'DELETE') {
          const oldMessage = payload.old as Partial<ChatMessage>
          if (oldMessage?.id) setMessages(current => current.filter(m => m.id !== oldMessage.id))
          return
        }
        const next = payload.new as ChatMessage
        if (next?.project_id === projectId) {
          setMessages(current => current.some(m => m.id === next.id) ? current : [...current, next])
        }
      }).subscribe()
    return () => { void supabase?.removeChannel(channel) }
  }, [userId, projectId])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [messages.length])

  const post = async (sender_type: ChatMessage['sender_type'], sender_name: string, content: string, member: AgentId | null = null) => {
    if (!supabase || !content.trim()) return
    const { error } = await supabase.from('ai_chat_messages').insert({
      user_id: userId, project_id: projectId, sender_type, sender_name,
      agent_id: member, content: content.trim()
    })
    if (error) onToast(`Message could not be saved: ${error.message}`)
  }

  const sendUserMessage = async () => {
    const value = draft.trim()
    if (!value || !supabase) return
    setDraft('')
    await post('user', 'You', value)
    await post('manager', 'Sayvonex Manager', `নতুন নির্দেশনা পেয়েছি। প্রথমে ${agent(agentId).name}-কে কাজটি দেব। উত্তর পাওয়ার পর সেটি এখানে যোগ করলে পরবর্তী AI-কে পাঠানোর জন্য প্রস্তুত করব।`)
  }

  const contextFor = () => {
    const recent = messages.slice(-12).map(m => `${m.sender_name}: ${m.content}`).join('\n\n')
    const memory = memories.map(m => `${m.type}: ${m.title} — ${m.content}`).join('\n')
    return `${agent(agentId).prompt}\n\nPROJECT: ${projectName}\n\nSHARED PROJECT MEMORY:\n${memory || 'No saved memory.'}\n\nRECENT TEAM ROOM CONVERSATION:\n${recent || 'No previous messages.'}\n\nYour turn: respond to the latest user instruction. Consider previous AI messages, identify agreements and disagreements, and give a useful answer. Do not claim external actions were performed.`
  }

  const submitAgentReply = async () => {
    if (!reply.trim()) return
    await post('agent', agent(agentId).name, reply, agentId)
    setReply('')
    await post('manager', 'Sayvonex Manager', `${agent(agentId).name}-এর উত্তর Team Room-এ যোগ হয়েছে। এখন চাইলে অন্য AI Member নির্বাচন করে তার কাছে আগের আলোচনা পাঠাতে পারো।`)
  }

  const exportRoom = () => {
    const lines = [
      `# ${projectName} — AI Team Room`,
      '',
      `Exported ${new Date().toISOString()}`,
      '',
      'Manager lines in this file are workflow text, not model output.',
      '',
    ]
    if (messages.length === 0) lines.push('_No messages._', '')
    for (const message of messages) {
      lines.push(`## ${message.sender_name}`, '', message.content, '', '---', '')
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project'
    a.href = url
    a.download = `sayed-ai-team-room-${slug}.md`
    a.click()
    URL.revokeObjectURL(url)
    onToast('Team Room transcript exported')
  }

  const clearRoom = async () => {
    if (!supabase || !confirm('এই Project-এর Team Room-এর সব message মুছে ফেলতে চাও?')) return
    const { error } = await supabase.from('ai_chat_messages').delete().eq('user_id', userId).eq('project_id', projectId)
    if (error) onToast(`Could not clear chat: ${error.message}`)
    else { setMessages([]); onToast('Team Room cleared') }
  }

  return <div className="team-room">
    <PageHeading eyebrow="ONE ROOM · FOUR SPECIALISTS · HUMAN CONTROL" title="AI Team Room" desc="একটি Group Chat-এ আলোচনা সাজাও, প্রম্পট কপি করো, এবং AI-এর উত্তর এখানে এনে রাখো। Manager-এর লাইন workflow text — মডেলের উত্তর নয়।" action={<div className="heading-actions"><button className="secondary-button" onClick={exportRoom}><ArrowDownToLine size={14}/> Export transcript</button>{canClear && <button className="secondary-button" onClick={() => void clearRoom()}><Trash2 size={14}/> Clear room</button>}</div>}/>
    <div className="team-room-layout">
      <section className="team-chat-panel">
        <div className="team-room-top"><div><div className="live-label"><span/> LIVE SYNC · {projectName}</div><b>Team conversation</b></div><span className="room-count">{messages.length} messages</span></div>
        <div className="team-messages">
          {loading ? <div className="empty-state"><Radio size={25}/><p>Loading conversation…</p></div> : messages.length === 0 ? <div className="empty-state"><Users size={28}/><b>Start your team discussion</b><p>তোমার নির্দেশনা লিখে পাঠাও। Manager একটি workflow বার্তা যোগ করবে। সেটি কোনো AI মডেলের উত্তর নয়।</p></div> : messages.map(message => {
            const member = message.agent_id ? agent(message.agent_id) : null
            return <article className={`team-message ${message.sender_type}`} key={message.id}>
              <div className="team-message-avatar" style={member ? { '--agent-color': member.color } as React.CSSProperties : undefined}>{message.sender_type === 'user' ? 'S' : member?.initials ?? 'M'}</div>
              <div className="team-message-body"><div className="team-message-meta"><b>{message.sender_name}</b><time>{new Date(message.created_at).toLocaleString()}</time></div><p>{message.content}</p></div>
            </article>
          })}
          <div ref={bottomRef}/>
        </div>
        <div className="team-compose">
          <textarea value={draft} onChange={e => setDraft(e.target.value)} placeholder="তোমার নির্দেশনা বা প্রশ্ন লিখো…" rows={3} onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void sendUserMessage() }}/>
          <div className="team-compose-bottom"><small>Ctrl + Enter to send · Messages sync through Supabase</small><button className="primary-button" onClick={() => void sendUserMessage()} disabled={!draft.trim()}><Send size={14}/> Send to team</button></div>
        </div>
      </section>
      <aside className="team-control-panel">
        <div className="panel-heading"><b>Team Manager</b><span className="status-pill"><span/> Workflow only</span></div>
        <div className="manager-card"><div className="manager-orb"><Bot size={24}/></div><b>Sayvonex Manager</b><p>Manager lines are fixed workflow text, not a live model. This build does not call ChatGPT, Gemini, Claude or Perplexity. Copy the handoff, paste it on that AI's own site, then paste the reply back here.</p></div>
        <label className="team-field-label">NEXT AI MEMBER</label>
        <select className="team-select" value={agentId} onChange={e => setAgentId(e.target.value as AgentId)}>{agents.map(a => <option key={a.id} value={a.id}>{a.name} — {a.role}</option>)}</select>
        <button className="secondary-button full-button" onClick={() => void navigator.clipboard.writeText(contextFor()).then(() => onToast(`${agent(agentId).name} handoff prompt copied`))}><Copy size={14}/> Copy conversation to {agent(agentId).name}</button>
        <div className="team-handoff-note"><Lightbulb size={16}/><p>Prompt-টি সংশ্লিষ্ট AI-এর নিজস্ব ওয়েবসাইটে paste করো। তার উত্তর নিচে paste করে Group Chat-এ যোগ করো।</p></div>
        <label className="team-field-label">PASTE {agent(agentId).name.toUpperCase()} RESPONSE</label>
        <textarea className="team-reply-input" value={reply} onChange={e => setReply(e.target.value)} placeholder="AI-এর উত্তর এখানে paste করো…"/>
        <button className="primary-button full-button" onClick={() => void submitAgentReply()} disabled={!reply.trim()}><MessageSquare size={14}/> Add AI reply to room</button>
        <div className="team-member-list"><b>Team members</b>{agents.map(a => <button key={a.id} className={`team-member ${agentId === a.id ? 'chosen' : ''}`} onClick={() => setAgentId(a.id)}><span style={{ '--agent-color': a.color } as React.CSSProperties}>{a.initials}</span><div><b>{a.name}</b><small>{a.role}</small></div><ArrowRight size={13}/></button>)}</div>
        <div className="notice"><ShieldCheck size={17}/><div><b>Human-controlled handoff</b><p>Gmail login দিয়ে AI website-এর private chat auto-read বা auto-control করা হয় না। API ছাড়া উত্তর manual paste করতে হবে।</p></div></div>
      </aside>
    </div>
  </div>
}

function MemoryPage({memories, onNew, onDelete}: any) {
  const [filter, setFilter] = useState('All')
  const shown = memories.filter((m: Memory) => filter === 'All' || m.type === filter)
  return <><PageHeading eyebrow="PROJECT CONTEXT" title="Shared Memory" desc="Store verified facts, decisions and preferences so every AI starts with the same context." action={<button className="primary-button" onClick={onNew}><Plus size={16}/> Add memory</button>}/>
    <div className="memory-banner"><Database size={20}/><div><b>One source of truth</b><p>Project memory is saved in your private Supabase cloud workspace and is available when you sign in on another device.</p></div></div>
    <div className="filter-row">{['All','Fact','Decision','Preference'].map(f => <button key={f} className={filter === f ? 'filter-active' : ''} onClick={() => setFilter(f)}>{f}</button>)}</div>
    {shown.length === 0 ? <div className="empty-card"><Database size={25}/><b>No memory entries</b><p>Save a project fact, important decision or working preference.</p><button className="primary-button" onClick={onNew}>Add first memory</button></div> : <div className="memory-grid">{shown.map((m: Memory) => <div className="memory-card" key={m.id}><div className="memory-top"><span className={`memory-type ${m.type.toLowerCase()}`}>{m.type}</span><button className="icon-button danger" onClick={() => onDelete(m.id)}><Trash2 size={15}/></button></div><h3>{m.title}</h3><p>{m.content}</p><small>{fmtDate(m.createdAt)}</small></div>)}</div>}
  </>
}
function AuditPage({audits, project, onNew, onUpdate}: any) {
  return <><PageHeading eyebrow="READ-ONLY REVIEW WORKSPACE" title="GitHub Audit" desc="Record repository review findings and proposed patches. No GitHub write access is connected." action={<button className="primary-button" onClick={onNew}><Plus size={16}/> New audit note</button>}/>
    <div className="audit-warning"><ShieldCheck size={20}/><div><b>Proposal-only mode is enforced by design</b><p>This v1 does not connect to GitHub APIs. It cannot read private files automatically or modify any repository. An audit note is a human-reviewed record only.</p></div></div>
    <div className="repo-card"><div className="repo-icon"><Github size={22}/></div><div><b>{project?.repo || 'No repository URL added'}</b><small>Current project repository reference</small></div><span className="read-only-tag">READ-ONLY / MANUAL</span></div>
    {audits.length === 0 ? <div className="empty-card"><ClipboardCheck size={26}/><b>No audit records yet</b><p>Paste repository details, review findings and suggested changes to keep an audit trail.</p><button className="primary-button" onClick={onNew}>Create audit record</button></div> : <div className="audit-list">{audits.map((a: Audit) => <div className="audit-card" key={a.id}><div className="audit-card-head"><div><span className={`audit-status ${a.status.toLowerCase().replaceAll(' ', '-')}`}>{a.status}</span><h3>{a.repo}</h3><small>{fmtDate(a.createdAt)}</small></div><select value={a.status} onChange={e => onUpdate(a.id, e.target.value)}><option>Draft</option><option>Ready for review</option><option>Reviewed</option></select></div><div className="audit-columns"><div><b>Summary</b><p>{a.summary}</p></div><div><b>Findings</b><p>{a.findings || 'No findings entered.'}</p></div><div><b>Proposal</b><p>{a.proposal || 'No proposed change entered.'}</p></div></div><div className="proposal-foot"><ShieldCheck size={14}/> Saved proposal only — no changes executed.</div></div>)}</div>}
  </>
}
function BudgetPage({budget, onChange}: any) {
  return <><PageHeading eyebrow="MANUAL USAGE PLANNING" title="Usage & Budget" desc="Track your own estimated usage. This is not live provider billing data."/>
    <div className="budget-note"><Gauge size={19}/><div><b>Claude checkpoint policy: 80% work · 20% reserve</b><p>Pause before the reserve is consumed. Save a checkpoint and ask the owner before resuming after a provider reset. The reset time is not assumed by this app.</p></div></div>
    <div className="budget-grid">{agents.map(a => { const b = budget[a.id]; const pct = b.limit > 0 ? Math.min(100, Math.round(b.used / b.limit * 100)) : 0; return <div className="budget-card" key={a.id}><div className="budget-agent"><div className="agent-avatar" style={{'--agent-color': a.color} as React.CSSProperties}>{a.initials}</div><div><b>{a.name}</b><small>{a.role}</small></div></div><div className="usage-numbers"><strong>{b.used}</strong><span>/ {b.limit} units</span><b>{pct}%</b></div><div className="progress-track"><div style={{width: `${pct}%`, background: a.color}}/></div><div className="budget-inputs"><label>Used units<input type="number" min="0" value={b.used} onChange={e => onChange(a.id, 'used', Math.max(0, Number(e.target.value)))}/></label><label>Budget units<input type="number" min="1" value={b.limit} onChange={e => onChange(a.id, 'limit', Math.max(1, Number(e.target.value)))}/></label></div>{a.id === 'claude' && <div className="checkpoint"><span>80% checkpoint</span><span>20% reserve</span></div>}{pct >= (a.id === 'claude' ? 80 : 100) && <div className="budget-alert"><Activity size={14}/>{a.id === 'claude' ? 'Checkpoint reached — pause and review.' : 'Budget limit reached — review before continuing.'}</div>}</div>})}</div>
    <p className="fine-print">Use units that make sense to you (for example, percent, credits or an arbitrary 100-unit scale). Provider-specific quotas and reset times must be checked in the provider's own account.</p>
  </>
}
function SettingsPage({onExport, onImport, onReset}: any) {
  return <><PageHeading eyebrow="WORKSPACE PREFERENCES" title="Settings" desc="Manage your cloud workspace backups and protect your project data."/>
    <div className="settings-card"><div className="settings-icon"><Archive/></div><div className="settings-copy"><h3>Backup your workspace</h3><p>Download a JSON backup of projects, tasks, AI responses, memory, audit notes and budget tracking. Team Room messages are not in this file — export those from AI Team Room.</p></div><button className="primary-button" onClick={onExport}><ArrowDownToLine size={16}/> Export backup</button></div>
    <div className="settings-card"><div className="settings-icon"><Upload/></div><div className="settings-copy"><h3>Restore a backup</h3><p>Restore a previously exported Sayed AI Team JSON backup to your cloud workspace.</p></div><button className="secondary-button" onClick={onImport}>Choose backup file</button></div>
    <div className="settings-card"><div className="settings-icon"><ShieldCheck/></div><div className="settings-copy"><h3>Security & permissions</h3><p>API keys and the GitHub token are stored encrypted on the server. A push happens only after a person approves it.</p></div><span className="read-only-tag">OWNER CONTROL</span></div>
    <div className="settings-card danger-zone"><div className="settings-icon"><Trash2/></div><div className="settings-copy"><h3>Reset cloud workspace</h3><p>Replace your saved cloud workspace with the starter project on every device. Export a backup first.</p></div><button className="danger-button" onClick={onReset}>Reset workspace</button></div>
    <div className="version-line">Sayvonex · Version {APP_VERSION}</div>
  </>
}
function Modal({title, children, onClose}: any) { return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}><div className="modal"><div className="modal-head"><h2>{title}</h2><button className="icon-button" onClick={onClose}><X size={18}/></button></div>{children}</div></div> }
function Field({label, children}: any) { return <label className="field"><span>{label}</span>{children}</label> }
function ProjectForm({onSubmit}: any) {
  const [name, setName] = useState(''); const [description, setDescription] = useState(''); const [repo, setRepo] = useState('')
  return <form onSubmit={e => { e.preventDefault(); if (name.trim()) onSubmit(name.trim(), description.trim(), repo.trim()) }}><Field label="Project name"><input required autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Portfolio Website"/></Field><Field label="Description"><textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="What are you building?"/></Field><Field label="GitHub repository URL (optional)"><input value={repo} onChange={e => setRepo(e.target.value)} placeholder="https://github.com/username/repository"/></Field><div className="modal-actions"><button className="primary-button" type="submit">Create project <ArrowRight size={15}/></button></div></form>
}
function TaskForm({onSubmit, memories, project}: any) {
  const [title, setTitle] = useState(''); const [agentId, setAgentId] = useState<AgentId>('chatgpt'); const [prompt, setPrompt] = useState('')
  const memoryText = memories.map((m: Memory) => `- ${m.type}: ${m.title}: ${m.content}`).join('\n')
  const fullPrompt = `${prompt}\n\nSHARED MEMORY:\n${memoryText || 'No saved project memory.'}\n\nPROJECT: ${project?.name ?? ''}`
  return <form onSubmit={e => { e.preventDefault(); if (title.trim() && prompt.trim()) onSubmit(title.trim(), agentId, fullPrompt) }}><Field label="Task title"><input required autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="What needs to be done?"/></Field><Field label="Assign to AI specialist"><select value={agentId} onChange={e => setAgentId(e.target.value as AgentId)}>{agents.map(a => <option key={a.id} value={a.id}>{a.name} — {a.role}</option>)}</select></Field><Field label="Task instructions / context"><textarea required rows={6} value={prompt} onChange={e => setPrompt(e.target.value)} placeholder="Explain your idea, requirements, constraints and expected result..."/></Field><div className="helper-line"><Database size={14}/> {memories.length} saved memory entries will be included in the task context.</div><div className="modal-actions"><button className="primary-button" type="submit">Add task <ArrowRight size={15}/></button></div></form>
}
function MemoryForm({onSubmit}: any) {
  const [type, setType] = useState<Memory['type']>('Fact'); const [title, setTitle] = useState(''); const [content, setContent] = useState('')
  return <form onSubmit={e => { e.preventDefault(); if (title.trim() && content.trim()) onSubmit(type, title.trim(), content.trim()) }}><Field label="Memory type"><select value={type} onChange={e => setType(e.target.value as Memory['type'])}><option>Fact</option><option>Decision</option><option>Preference</option></select></Field><Field label="Title"><input required autoFocus value={title} onChange={e => setTitle(e.target.value)} placeholder="Short, searchable title"/></Field><Field label="Details"><textarea required rows={5} value={content} onChange={e => setContent(e.target.value)} placeholder="Write the confirmed project information..."/></Field><div className="modal-actions"><button className="primary-button" type="submit">Save memory <Check size={15}/></button></div></form>
}
function AuditForm({project, onSubmit}: any) {
  const [repo, setRepo] = useState(project?.repo ?? ''); const [summary, setSummary] = useState(''); const [findings, setFindings] = useState(''); const [proposal, setProposal] = useState('')
  return <form onSubmit={e => { e.preventDefault(); if (repo.trim() && summary.trim()) onSubmit(repo.trim(), summary.trim(), findings.trim(), proposal.trim()) }}><Field label="Repository"><input required autoFocus value={repo} onChange={e => setRepo(e.target.value)} placeholder="GitHub repository URL"/></Field><Field label="Audit summary"><textarea required rows={3} value={summary} onChange={e => setSummary(e.target.value)} placeholder="What was reviewed?"/></Field><Field label="Findings"><textarea rows={4} value={findings} onChange={e => setFindings(e.target.value)} placeholder="Issues, risks, quality observations..."/></Field><Field label="Proposed changes (not executed)"><textarea rows={4} value={proposal} onChange={e => setProposal(e.target.value)} placeholder="Suggested patch or next steps..."/></Field><div className="helper-line"><ShieldCheck size={14}/> Saving this note does not modify GitHub.</div><div className="modal-actions"><button className="primary-button" type="submit">Save audit note <Check size={15}/></button></div></form>
}

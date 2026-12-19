
import { useEffect, useRef, useState } from 'react'
import { Check, Download, FileText, MoreVertical, Mic, Paperclip, Send, ShieldAlert, Trash2, Plus, MessageSquare, Sparkles, X } from 'lucide-react'
import { supabase } from '../supabase'
import { Markdown } from './Markdown'
import { api, download, Logo, upload, useRows, when } from './lib'

type Conv = { id: string; title: string; kind: string; project_id: string | null; agent_id: string | null; status: string; updated_at: string }
type Message = { id: string; sender_type: string; sender_name: string; agent_id: string | null; content: string; created_at: string; conversation_id: string; provider_id?: string | null; sender_user_id?: string | null; attachments: { model?: string; provider?: string; files?: { id: string; name: string; storage_path: string }[] } | null }
export type Agent = { id: string; provider: string }
type Project = { id: string; name: string }
type Props = { owner: string; isModerator: boolean; kind: 'codespace' | 'team'; projects: Project[]; onNewProject: (name: string) => string; onToast: (m: string) => void }

export function Chat({ owner, isModerator, kind, projects, onNewProject, onToast }: Props) {
  const agents = useRows<Agent>(() => supabase!.rpc('agent_list', { p_owner: owner }), [owner])
  const convs = useRows<Conv>(() => supabase!.from('conversations').select('*').eq('user_id', owner).eq('kind', kind).order('updated_at', { ascending: false }).limit(100), [owner])

  const [current, setCurrent] = useState<string | null>(null)
  const [fresh, setFresh] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [text, setText] = useState('')
  const [agent, setAgent] = useState('')
  type Pending = { id: string; name: string; url?: string; mime?: string; size?: number }
  const [pending, setPending] = useState<Pending[]>([])
  const [menu, setMenu] = useState<string | null>(null)
  const [histOpen, setHistOpen] = useState(false)
  useEffect(() => { setHistOpen(false) }, [current, fresh])
  const [me, setMe] = useState<{ id: string; photo: string | null }>({ id: '', photo: null })
  useEffect(() => { void (async () => { try { const { data } = await supabase!.auth.getUser(); const p = await api<{ photo_url: string | null }>('profile_get'); setMe({ id: data.user?.id ?? '', photo: p.photo_url }) } catch { /* initials are used instead */ } })() }, [])
  const ta = useRef<HTMLTextAreaElement>(null)
  const [busy, setBusy] = useState(false)
  type Appr = { id: string; kind: string; requested_by: string; provider: string; tool: string | null; action: string; resource: string | null; reason: string | null; risk: string; payload: { message?: string; repo?: string } | null }
  const [approvals, setApprovals] = useState<Appr[]>([])
  const [deciding, setDeciding] = useState<string | null>(null)
  const [listening, setListening] = useState(false)
  const [newName, setNewName] = useState('')
  const end = useRef<HTMLDivElement>(null)

  const conv = fresh ? undefined : convs.rows.find(c => c.id === current) ?? convs.rows[0]
  const chosen = agent || 'auto'
  const fail = (e: unknown) => onToast((e as Error).message)

  // Pending approvals for this conversation show up as a card in the chat, so the owner never has to hunt for the Approve button.
  const loadApprovals = async (id: string) => {
    const { data } = await supabase!.from('approvals').select('id,kind,requested_by,provider,tool,action,resource,reason,risk,payload').eq('user_id', owner).eq('conversation_id', id).eq('status', 'pending').order('created_at')
    setApprovals((data ?? []) as Appr[])
  }
  useEffect(() => {
    setApprovals([])
    if (!conv?.id) return
    void loadApprovals(conv.id)
    const t = setInterval(() => void loadApprovals(conv.id), 8000)
    return () => clearInterval(t)
  }, [conv?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (conv?.id) void loadApprovals(conv.id) }, [messages.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const decideApproval = async (id: string, approve: boolean) => {
    setDeciding(id)
    try {
      const r = await api<{ message?: string }>(approve ? 'approve' : 'reject', { id })
      setApprovals(a => a.filter(x => x.id !== id))
      onToast(approve ? (r.message ?? 'Approved. The action was logged.') : 'Request declined. The action was logged.')
    } catch (e) { fail(e) }
    setDeciding(null)
  }

  const loadMessages = async (id: string) => {
    const { data, error } = await supabase!.from('ai_chat_messages')
      .select('*')
      .eq('user_id', owner)
      .eq('conversation_id', id)
      .order('created_at', { ascending: false })
      .limit(300)

    if (error) fail(error)
    else setMessages(((data ?? []) as Message[]).reverse())
  }

  useEffect(() => {
    setMessages([])
    setPending([])
    if (!conv?.id) return

    void loadMessages(conv.id)

    const channel = supabase!.channel(`chat-${conv.id}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'ai_chat_messages',
        filter: `conversation_id=eq.${conv.id}`
      }, p => {
        const next = p.new as Message
        setMessages(all => all.some(m => m.id === next.id) ? all : [...all, next])
      }).subscribe()

    return () => { void supabase!.removeChannel(channel) }
  }, [conv?.id])

  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })
  }, [messages.length, busy])

  const create = async (projectId: string | null, title = 'New conversation') => {
    const { data, error } = await supabase!.from('conversations')
      .insert({ user_id: owner, kind, title, project_id: projectId })
      .select('id')
      .single()

    if (error) return fail(error)

    await convs.load()
    setCurrent(data.id)
    setFresh(false)
    setNewName('')
  }

  useEffect(() => { const el = ta.current; if (!el) return; el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 220)}px` }, [text, current])

  const send = async () => {
    if (!conv || busy || (!text.trim() && !pending.length)) return

    const body = {
      conversationId: conv.id,
      text: text.trim(),
      fileIds: pending.map(f => f.id),
      agent: chosen
    }

    setBusy(true)
    setText('')
    setPending([])

    try {
      await api('chat', body)
    } catch (e) {
      setText(body.text)
      fail(e)
    }

    await loadMessages(conv.id)
    await convs.load()
    setBusy(false)
  }

  const attach = async (files: FileList | null) => {
    if (!conv || !files) return

    try {
      for (const f of Array.from(files).slice(0, 5)) {
        const row = await upload(owner, f, conv.id)
        setPending(p => [...p, { ...row, url: f.type.startsWith('image/') ? URL.createObjectURL(f) : undefined, mime: f.type, size: f.size }])
      }
    } catch (e) {
      fail(e)
    }
  }

  const speak = () => {
    const w = window as any
    const Recognition = w.SpeechRecognition ?? w.webkitSpeechRecognition

    if (!Recognition) return onToast('Voice input is not supported in this browser. Try Chrome.')

    const r = new Recognition()
    r.lang = 'bn-BD'
    r.onresult = (e: any) => setText(t => `${t} ${e.results[0][0].transcript}`.trim())
    r.onerror = () => onToast('Voice input could not be captured.')
    r.onend = () => setListening(false)

    setListening(true)
    r.start()
  }

  const setStatus = async (status: string) => {
    if (!conv) return

    const { error } = await supabase!.from('conversations')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', conv.id)

    if (error) return fail(error)

    await convs.load()
    await api('note', { conversationId: conv.id, status }).catch(fail)
  }

  const remove = async (id: string | undefined = conv?.id) => {
    if (!id || !confirm('Delete this conversation? This cannot be undone.')) return

    const { error } = await supabase!.from('conversations')
      .delete()
      .eq('id', id)

    if (error) return fail(error)

    if (conv?.id === id) setCurrent(null)
    setMenu(null)
    await convs.load()
  }

  const projectName = (id: string | null) =>
    projects.find(p => p.id === id)?.name ?? 'General session'

  const isTeam = kind === 'team'

  return (
    <div className={`chat2 ${isTeam ? 'chat2-team' : 'chat2-codespace'}`}>

      <div className="chat2-mobilebar">
        <button className="chat2-mobilebar-chats" onClick={() => setHistOpen(true)}><MessageSquare size={16}/> <span>{conv?.title ?? 'Chats'}</span></button>
        <button className="chat2-mobilebar-new" onClick={() => isTeam ? setFresh(true) : void create(null)} title="New chat"><Plus size={18}/></button>
      </div>
      {histOpen && <div className="chat2-sheet-backdrop" onClick={() => setHistOpen(false)}/>}
      <aside className={`chat2-history ${histOpen ? 'open' : ''}`}>
        <button className="chat2-sheet-close" aria-label="Close" onClick={() => setHistOpen(false)}><X size={18}/></button>
        <div className="chat2-history-head">
          <div className="chat2-history-brand">
            <span className="chat2-brand-icon"><Sparkles size={17}/></span>
            <div>
              <b>{isTeam ? 'Team Room' : 'CodeSpace'}</b>
              <small>{isTeam ? 'Project collaboration' : 'Personal AI workspace'}</small>
            </div>
          </div>

          <button
            className="chat2-new-button"
            onClick={() => isTeam ? setFresh(true) : void create(null)}
            title="Start a new conversation"
          >
            <Plus size={16}/>
            <span>New chat</span>
          </button>
        </div>

        <div className="chat2-history-label">RECENT CONVERSATIONS</div>

        <div className="chat2-history-list">
          {convs.rows.length === 0 &&
            <div className="chat2-history-empty">
              <MessageSquare size={20}/>
              <span>No conversations yet</span>
            </div>
          }

          {convs.rows.map(c =>
            <div key={c.id} className={`chat2-history-row ${conv?.id === c.id ? 'active' : ''}`}>
              <button
                className={`chat2-history-item ${conv?.id === c.id ? 'active' : ''}`}
                onClick={() => {
                  setCurrent(c.id)
                  setFresh(false)
                  setAgent('')
                  setMenu(null)
                }}
              >
                <MessageSquare size={15}/>
                <span className="chat2-history-item-copy">
                  <b>{c.title}</b>
                  <small>
                    {isTeam ? `${projectName(c.project_id)} · ` : ''}
                    {when(c.updated_at)}
                    {(c as { short_id?: string }).short_id ? ` · #${(c as { short_id?: string }).short_id}` : ''}
                  </small>
                </span>
              </button>
              {!isModerator &&
                <>
                  <button className="chat2-dots" title="More" aria-label="Chat menu" onClick={() => setMenu(m => m === c.id ? null : c.id)}>
                    <MoreVertical size={16}/>
                  </button>
                  {menu === c.id &&
                    <div className="chat2-menu" role="menu">
                      <button role="menuitem" onClick={() => void remove(c.id)}><Trash2 size={14}/> Delete chat</button>
                    </div>
                  }
                </>
              }
            </div>
          )}
        </div>

        <div className="chat2-history-footer">
          <span className="chat2-status-dot"/>
          Workspace ready
        </div>
      </aside>

      <section className="chat2-main">

        {(fresh || (!conv && isTeam)) ? (
          <div className="chat2-start">
            <div className="chat2-start-icon"><Sparkles size={27}/></div>
            <span className="chat2-start-kicker">START A COLLABORATION</span>
            <h2>What are we working on?</h2>
            <p>Start a general session or connect this conversation to one of your projects.</p>

            <div className="chat2-start-options">
              <button className="chat2-start-option" onClick={() => void create(null)}>
                <span className="chat2-option-icon"><MessageSquare size={19}/></span>
                <span><b>General session</b><small>Start a conversation without a project.</small></span>
                <span className="chat2-option-arrow">↗</span>
              </button>

              <label className="chat2-start-option">
                <span className="chat2-option-icon"><Sparkles size={19}/></span>
                <span>
                  <b>Existing project</b>
                  <small>Choose a project to collaborate on.</small>
                  <select
                    value=""
                    onChange={e => e.target.value && void create(e.target.value)}
                  >
                    <option value="">Select a project…</option>
                    {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </span>
              </label>
            </div>

            {!isModerator &&
              <form
                className="chat2-create-project"
                onSubmit={e => {
                  e.preventDefault()
                  if (newName.trim()) void create(onNewProject(newName.trim()))
                }}
              >
                <input
                  placeholder="Enter a new project name"
                  value={newName}
                  onChange={e => setNewName(e.target.value)}
                />
                <button className="primary-button" disabled={!newName.trim()}>Create project</button>
              </form>
            }
          </div>
        ) : !conv ? (
          <div className="chat2-empty-state">
            <div className="chat2-start-icon"><MessageSquare size={26}/></div>
            <h2>Your next idea starts here.</h2>
            <p>Create a new conversation to start working with your AI.</p>
            <button className="primary-button" onClick={() => void create(null)}>
              <Plus size={15}/> New conversation
            </button>
          </div>
        ) : (
          <>
            <header className="chat2-toolbar">
              <div className="chat2-toolbar-title">
                <span className="chat2-toolbar-icon"><MessageSquare size={17}/></span>
                <div>
                  <b>{isTeam ? projectName(conv.project_id) : conv.title}</b>
                  <small>{isTeam ? 'Team collaboration session' : 'Private AI conversation'}</small>
                </div>
              </div>

              <div className="chat2-toolbar-controls">
                {agents.rows.length > 0 && <div className="chat2-facepile" title={`${agents.rows.length} AI connected`}>
                  {agents.rows.slice(0, 5).map(a => <span key={a.id} title={a.id}><Logo id={a.provider} size={16}/></span>)}
                  <small>{agents.rows.length} AI active</small>
                </div>}
                {isTeam &&
                  <select
                    value={conv.status}
                    onChange={e => void setStatus(e.target.value)}
                    aria-label="Project status"
                  >
                    <option value="active">In Progress</option>
                    <option value="paused">Paused</option>
                    <option value="completed">Completed</option>
                  </select>
                }

                <select
                  value={chosen}
                  onChange={e => setAgent(e.target.value)}
                  aria-label="AI agent"
                  disabled={!agents.rows.length}
                >
                  <option value="auto">Auto (best available)</option>
                  {agents.rows.map(a => <option key={a.id} value={a.id}>{a.id}</option>)}
                </select>

                {!isModerator &&
                  <button className="icon-button chat2-delete" title="Delete conversation" onClick={() => void remove()}>
                    <Trash2 size={15}/>
                  </button>
                }
              </div>
            </header>

            <div className="chat2-messages">
              {agents.rows.length === 0 &&
                <div className="chat2-no-agent">
                  <Sparkles size={20}/>
                  <div>
                    <b>No AI provider connected</b>
                    <p>Open AI Store and connect an API provider to start receiving AI responses.</p>
                  </div>
                </div>
              }

              {messages.length === 0 && agents.rows.length > 0 &&
                <div className="chat2-welcome">
                  <div className="chat2-welcome-icon"><Sparkles size={22}/></div>
                  <h3>Ready when you are.</h3>
                  <p>Send a message to start your conversation.</p>
                </div>
              }

              {messages.map(m =>
                <article key={m.id} className={`chat2-message ${m.sender_type}`}>
                  <div className="chat2-message-avatar">
                    {m.sender_type === 'user'
                      ? (me.photo && (!m.sender_user_id || m.sender_user_id === me.id)
                        ? <img src={me.photo} alt={m.sender_name}/>
                        : <span>{(m.sender_name || 'You').slice(0, 2).toUpperCase()}</span>)
                      : m.sender_type === 'agent'
                        ? <Logo id={m.provider_id ?? m.attachments?.provider ?? agents.rows.find(a => a.id === m.agent_id)?.provider ?? m.agent_id ?? 'ai'} size={22}/>
                        : <img src="/favicon.png" alt="System"/>
                    }
                  </div>

                  <div className="chat2-message-content">
                    <div className="chat2-message-meta">
                      <b>{m.sender_name}</b>
                      {m.sender_type === 'agent' && m.attachments?.model && <span className="chat2-model-chip">{m.attachments.model}</span>}
                      <time>{when(m.created_at)}</time>
                    </div>
                    <div className="chat2-message-body">
                      <Markdown text={m.content}/>
                      {m.attachments?.files?.map(f =>
                        <button
                          key={f.id}
                          className="file-chip"
                          onClick={() => void download(f.storage_path, f.name).catch(fail)}
                        >
                          <Download size={12}/> {f.name}
                        </button>
                      )}
                      {m.attachments?.model && <em>{m.attachments.model}</em>}
                    </div>
                  </div>
                </article>
              )}

              {approvals.map(a =>
                <div key={a.id} className="chat2-approval" role="alertdialog" aria-label="Approval required">
                  <span className="chat2-approval-icon"><ShieldAlert size={18}/></span>
                  <div className="chat2-approval-body">
                    <b>Approval required</b>
                    <p><strong>{a.requested_by}</strong> {a.reason ? `wants to: ${a.reason}` : `asks permission to ${a.action} with ${a.provider}`}</p>
                    <small>{a.provider}{a.tool ? ` · ${a.tool}` : ''} · {a.action}{a.resource ? ` · ${a.resource}` : ''} · {a.risk} risk</small>
                    {isModerator
                      ? <small>Only the owner can approve this.</small>
                      : <div className="chat2-approval-actions">
                          <button className="chat2-approve" disabled={deciding === a.id} onClick={() => void decideApproval(a.id, true)}><Check size={15}/> Approve</button>
                          <button className="chat2-decline" disabled={deciding === a.id} onClick={() => void decideApproval(a.id, false)}>Decline</button>
                          <span>Action will be logged</span>
                        </div>}
                  </div>
                </div>
              )}

              {busy &&
                <div className="chat2-typing">
                  <span/><span/><span/>
                  <small>AI is thinking…</small>
                </div>
              }

              <div ref={end}/>
            </div>

            {pending.length > 0 &&
              <div className="chat2-pending-files">
                {pending.map(f =>
                  <span className={`chat2-pending-file ${f.url ? 'is-image' : ''}`} key={f.id}>
                    {f.url ? <img src={f.url} alt={f.name}/> : <FileText size={22}/>}
                    <span className="chat2-pending-meta"><b>{f.name}</b>{f.size ? <small>{f.size > 1e6 ? `${(f.size / 1e6).toFixed(1)} MB` : `${Math.ceil(f.size / 1e3)} KB`}</small> : null}</span>
                    <button onClick={() => setPending(p => p.filter(x => x.id !== f.id))} title="Remove attachment">
                      <X size={12}/>
                    </button>
                  </span>
                )}
              </div>
            }

            {isTeam && agents.rows.length > 0 &&
              <div className="chat2-agent-shortcuts">
                <span>MENTION AN AGENT</span>
                {agents.rows.map(a =>
                  <button
                    key={a.id}
                    className="file-chip"
                    onClick={() => setText(t => `${t} /${a.id} `.trimStart())}
                  >
                    /{a.id}
                  </button>
                )}
              </div>
            }

            <footer className="chat2-composer">
              <div className="chat2-composer-tools">
                <label className="icon-button" title="Attach files">
                  <Paperclip size={17}/>
                  <input
                    type="file"
                    multiple
                    hidden
                    onChange={e => {
                      void attach(e.target.files)
                      e.target.value = ''
                    }}
                  />
                </label>

                <button
                  className={`icon-button ${listening ? 'recording' : ''}`}
                  title="Voice input"
                  onClick={speak}
                >
                  <Mic size={17}/>
                </button>
              </div>

              <textarea
                ref={ta}
                rows={1}
                value={text}
                disabled={conv.status === 'paused'}
                placeholder={conv.status === 'paused' ? 'This conversation is paused.' : 'Message your AI team…'}
                onChange={e => setText(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send()
                }}
              />

              <div className="chat2-composer-bottom">
                <small>Ctrl + Enter to send</small>
                <button
                  className="chat2-send-button"
                  disabled={busy || conv.status === 'paused' || (!text.trim() && !pending.length)}
                  onClick={() => void send()}
                  title="Send message"
                >
                  <Send size={17}/>
                </button>
              </div>
            </footer>
          </>
        )}
      </section>
    </div>
  )
}

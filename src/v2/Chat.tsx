import { useEffect, useRef, useState } from 'react'
import { Download, Mic, Paperclip, Send, Trash2 } from 'lucide-react'
import { supabase } from '../supabase'
import { api, download, Logo, upload, useRows, when } from './lib'

type Conv = { id: string; title: string; kind: string; project_id: string | null; agent_id: string | null; status: string; updated_at: string }
type Message = { id: string; sender_type: string; sender_name: string; agent_id: string | null; content: string; created_at: string; conversation_id: string; attachments: { model?: string; files?: { id: string; name: string; storage_path: string }[] } | null }
export type Agent = { id: string; provider: string }
type Project = { id: string; name: string }
type Props = { owner: string; isModerator: boolean; kind: 'codespace' | 'team'; projects: Project[]; onNewProject: (name: string) => string; onToast: (m: string) => void }

export function Chat({ owner, isModerator, kind, projects, onNewProject, onToast }: Props) {
  const agents = useRows<Agent>(() => supabase!.rpc('agent_list', { p_owner: owner }), [owner])
  const convs = useRows<Conv>(() => supabase!.from('conversations').select('*').eq('user_id', owner).eq('kind', kind).order('updated_at', { ascending: false }).limit(100), [owner, kind])
  const [current, setCurrent] = useState<string | null>(null)
  const [fresh, setFresh] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [text, setText] = useState('')
  const [agent, setAgent] = useState('')
  const [pending, setPending] = useState<{ id: string; name: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const [newName, setNewName] = useState('')
  const end = useRef<HTMLDivElement>(null)
  const conv = fresh ? undefined : convs.rows.find(c => c.id === current) ?? convs.rows[0]
  const chosen = agent || conv?.agent_id || agents.rows[0]?.id || ''
  const fail = (e: unknown) => onToast((e as Error).message)

  const loadMessages = async (id: string) => {
    const { data, error } = await supabase!.from('ai_chat_messages').select('*').eq('user_id', owner).eq('conversation_id', id).order('created_at', { ascending: false }).limit(300)
    if (error) fail(error); else setMessages(((data ?? []) as Message[]).reverse())
  }
  useEffect(() => {
    setMessages([]); setPending([])
    if (!conv?.id) return
    void loadMessages(conv.id)
    const channel = supabase!.channel(`chat-${conv.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ai_chat_messages', filter: `conversation_id=eq.${conv.id}` }, p => {
        const next = p.new as Message
        setMessages(all => all.some(m => m.id === next.id) ? all : [...all, next])
      }).subscribe()
    return () => { void supabase!.removeChannel(channel) }
  }, [conv?.id])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [messages.length, busy])

  const create = async (projectId: string | null, title = 'New conversation') => {
    const { data, error } = await supabase!.from('conversations').insert({ user_id: owner, kind, title, project_id: projectId }).select('id').single()
    if (error) return fail(error)
    await convs.load(); setCurrent(data.id); setFresh(false); setNewName('')
  }
  const send = async () => {
    if (!conv || busy || (!text.trim() && !pending.length)) return
    const body = { conversationId: conv.id, text: text.trim(), fileIds: pending.map(f => f.id), agent: chosen }
    setBusy(true); setText(''); setPending([])
    try { await api('chat', body) } catch (e) { setText(body.text); fail(e) }
    await loadMessages(conv.id); await convs.load(); setBusy(false)
  }
  const attach = async (files: FileList | null) => {
    if (!conv || !files) return
    try { for (const f of Array.from(files).slice(0, 5)) { const row = await upload(owner, f, conv.id); setPending(p => [...p, row]) } } catch (e) { fail(e) }
  }
  const speak = () => {
    const w = window as any // Web Speech API is not in the TypeScript DOM types
    const Recognition = w.SpeechRecognition ?? w.webkitSpeechRecognition
    if (!Recognition) return onToast('Ei browser-e voice input nei. Chrome use koro.')
    const r = new Recognition()
    r.lang = 'bn-BD'
    r.onresult = (e: any) => setText(t => `${t} ${e.results[0][0].transcript}`.trim())
    r.onerror = () => onToast('Voice shona gelo na')
    r.onend = () => setListening(false)
    setListening(true); r.start()
  }
  const setStatus = async (status: string) => {
    if (!conv) return
    const { error } = await supabase!.from('conversations').update({ status, updated_at: new Date().toISOString() }).eq('id', conv.id)
    if (error) return fail(error)
    await convs.load()
    await api('note', { conversationId: conv.id, status }).catch(fail)
  }
  const remove = async () => {
    if (!conv || !confirm('Ei conversation delete korbe?')) return
    const { error } = await supabase!.from('conversations').delete().eq('id', conv.id)
    if (error) return fail(error)
    setCurrent(null); await convs.load()
  }
  const projectName = (id: string | null) => projects.find(p => p.id === id)?.name ?? 'Normal session'

  return <div className="chat2">
    <aside className="chat2-history">
      <button className="primary-button" onClick={() => kind === 'team' ? setFresh(true) : void create(null)}>+ New chat</button>
      {convs.rows.map(c => <button key={c.id} className={conv?.id === c.id ? 'active' : ''} onClick={() => { setCurrent(c.id); setFresh(false); setAgent('') }}><b>{c.title}</b><small>{kind === 'team' ? `${projectName(c.project_id)} · ` : ''}{when(c.updated_at)}</small></button>)}
    </aside>
    <section className="chat2-main">
      {(fresh || (!conv && kind === 'team')) ? <div className="chat2-start">
        <h3>Ei chat kisher jonno?</h3>
        <button className="secondary-button" onClick={() => void create(null)}>Normal Session</button>
        <label className="field"><span>Existing project</span><select value="" onChange={e => e.target.value && void create(e.target.value)}><option value="">Project bachai koro…</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        {!isModerator && <form className="row" onSubmit={e => { e.preventDefault(); if (newName.trim()) void create(onNewProject(newName.trim())) }}><input placeholder="New project-er naam" value={newName} onChange={e => setNewName(e.target.value)}/><button className="primary-button">Create</button></form>}
      </div> : !conv ? <div className="chat2-start"><p>"New chat" chepe shuru koro.</p></div> : <>
        <header>
          <b>{kind === 'team' ? projectName(conv.project_id) : conv.title}</b>
          {kind === 'team' && <select value={conv.status} onChange={e => void setStatus(e.target.value)} aria-label="Project status"><option value="active">In Progress</option><option value="paused">Paused</option><option value="completed">Completed</option></select>}
          <select value={chosen} onChange={e => setAgent(e.target.value)} aria-label="AI">{agents.rows.map(a => <option key={a.id} value={a.id}>{a.id}</option>)}</select>
          {!isModerator && <button className="icon-button" title="Delete chat" onClick={() => void remove()}><Trash2 size={15}/></button>}
        </header>
        <div className="chat2-messages">
          {agents.rows.length === 0 && <p className="muted">AI Store-e ekta API key connect korle AI reply dibe.</p>}
          {messages.map(m => <article key={m.id} className={m.sender_type}>
            <small>{m.agent_id && <Logo id={agents.rows.find(a => a.id === m.agent_id)?.provider ?? m.agent_id} size={14}/>} {m.sender_name} · {when(m.created_at)}</small>
            <p>{m.content}</p>
            {m.attachments?.files?.map(f => <button key={f.id} className="file-chip" onClick={() => void download(f.storage_path, f.name).catch(fail)}><Download size={12}/> {f.name}</button>)}
            {m.attachments?.model && <em>{m.attachments.model}</em>}
          </article>)}
          {busy && <p className="muted">AI likhche…</p>}
          <div ref={end}/>
        </div>
        {pending.length > 0 && <div className="row">{pending.map(f => <button key={f.id} className="file-chip" onClick={() => setPending(p => p.filter(x => x.id !== f.id))}>{f.name} ×</button>)}</div>}
        {kind === 'team' && <div className="row">{agents.rows.map(a => <button key={a.id} className="file-chip" onClick={() => setText(t => `${t} /${a.id} `.trimStart())}>/{a.id}</button>)}</div>}
        <footer>
          <label className="icon-button" title="Attach"><Paperclip size={16}/><input type="file" multiple hidden onChange={e => { void attach(e.target.files); e.target.value = '' }}/></label>
          <button className={`icon-button ${listening ? 'recording' : ''}`} title="Voice" onClick={speak}><Mic size={16}/></button>
          <textarea rows={2} value={text} disabled={conv.status === 'paused'} placeholder={conv.status === 'paused' ? 'Paused' : 'Likho…'} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send() }}/>
          <button className="primary-button" disabled={busy} onClick={() => void send()}><Send size={15}/></button>
        </footer>
      </>}
    </section>
  </div>
}

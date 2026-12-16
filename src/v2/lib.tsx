import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { LOGOS } from './logos'

export async function api<T = { message?: string }>(action: string, body: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase!.functions.invoke('api', { body: { action, ...body } })
  if (error) {
    const detail = await (error as { context?: Response }).context?.json?.().catch(() => null)
    throw new Error(detail?.error ?? error.message)
  }
  return data as T
}

/** Small loader for Supabase queries. */
export function useRows<T>(query: () => PromiseLike<{ data: unknown; error: { message: string } | null }>, deps: unknown[]) {
  const [rows, setRows] = useState<T[]>([])
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const r = await query()
    setError(r.error?.message ?? '')
    if (!r.error) setRows((r.data ?? []) as T[])
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load() }, [load])
  return { rows, error, load }
}

export function Logo({ id, src, size = 22 }: { id: string; src?: string; size?: number }) {
  const [broken, setBroken] = useState(false)
  const key = id.startsWith('mcp') ? 'mcp' : id
  const url = src ?? (id === 'groq' ? 'https://groq.com/favicon.ico' : '')
  const style = { width: size, height: size, display: 'inline-block', flexShrink: 0 }
  if (LOGOS[key]) return <span style={style} title={id} dangerouslySetInnerHTML={{ __html: LOGOS[key] }}/>
  if (url && !broken) return <img style={style} src={url} alt={id} onError={() => setBroken(true)}/>
  return <span style={style} className="logo-text">{id.slice(0, 2).toUpperCase()}</span>
}

export const when = (v: string) => new Date(v).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
export const size = (n: number) => n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1e3)} KB`

export async function download(path: string, name: string) {
  const { data, error } = await supabase!.storage.from('library').download(path)
  if (error || !data) throw new Error(error?.message ?? 'Download failed')
  const url = URL.createObjectURL(data)
  const a = document.createElement('a'); a.href = url; a.download = name; a.click()
  URL.revokeObjectURL(url)
}

export async function upload(owner: string, file: File, conversationId: string | null) {
  if (file.size > 5_000_000) throw new Error('Files larger than 5 MB are not supported.')
  const name = file.name.replace(/[^\w.-]+/g, '_').slice(-120)
  const path = `${owner}/up/${crypto.randomUUID()}-${name}`
  const up = await supabase!.storage.from('library').upload(path, file)
  if (up.error) throw new Error(up.error.message)
  const { data, error } = await supabase!.from('library_files').insert({ user_id: owner, conversation_id: conversationId, name, mime: file.type, size_bytes: file.size, storage_path: path }).select('id,name').single()
  if (error) throw new Error(error.message)
  return data as { id: string; name: string }
}

export const Title = ({ children, sub }: { children: string; sub?: string }) => <div className="v2-title"><h1>{children}</h1>{sub && <p>{sub}</p>}</div>

import { useEffect, useState, type ChangeEvent } from 'react'
import { api, bytes, fileToBase64 } from './lib'

type Toast = (m: string) => void

export function ProfileCard({ email, onToast }: { email: string; onToast: Toast }) {
  const [p, setP] = useState<{ display_name: string | null; photo_url: string | null } | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => api<{ display_name: string | null; photo_url: string | null }>('profile_get').then(r => { setP(r); setName(r.display_name ?? '') }).catch(e => onToast((e as Error).message))
  useEffect(() => { void load() }, [])
  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''
    if (!f) return
    if (f.size > 1_048_576) { onToast('The image is larger than 1 MB.'); return }
    setBusy(true)
    try { const r = await api<{ photo_url: string | null }>('avatar_upload', { data: await fileToBase64(f) }); setP(x => ({ display_name: x?.display_name ?? null, photo_url: r.photo_url })); onToast('Profile photo updated') } catch (err) { onToast((err as Error).message) }
    setBusy(false)
  }
  return <form className="v2-card" onSubmit={e => { e.preventDefault(); api('profile_update', { display_name: name }).then(() => onToast('Profile saved')).catch(err => onToast((err as Error).message)) }}>
    <b>Your profile</b>
    <div className="plug-row">
      <span className="profile-photo">{p?.photo_url ? <img src={p.photo_url} alt="Profile"/> : <span>{(name || email).slice(0, 1).toUpperCase()}</span>}</span>
      <label className="secondary-button">{busy ? 'Uploading…' : 'Change photo'}<input type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={pick} disabled={busy}/></label>
      {p?.photo_url && <button type="button" className="danger-button" onClick={() => api('avatar_delete').then(() => { setP(x => ({ display_name: x?.display_name ?? null, photo_url: null })); onToast('Profile photo removed') }).catch(err => onToast((err as Error).message))}>Remove</button>}
    </div>
    <small>PNG, JPEG or WebP, up to 1 MB. Only you can see your photo.</small>
    <input maxLength={80} placeholder="Display name" value={name} onChange={e => setName(e.target.value)}/>
    <small>{email}</small>
    <button className="primary-button">Save</button>
  </form>
}

export function SecurityCard({ onToast }: { onToast: Toast }) {
  const [d, setD] = useState<{ encryption: { app_key_configured: boolean; version: string }; super_admin: boolean } | null>(null)
  useEffect(() => { api<NonNullable<typeof d>>('diagnostics').then(setD).catch(() => undefined) }, [])
  return <div className="v2-card">
    <b>Security</b>
    <small>{d ? (d.encryption.app_key_configured ? `API keys are encrypted with your own server key (version ${d.encryption.version}).` : 'Your own encryption key is not set. Add APP_ENCRYPTION_KEY in Supabase secrets.') : 'Checking…'}</small>
    <button className="secondary-button" onClick={() => api<{ re_encrypted: number }>('rotate_encryption').then(r => onToast(r.re_encrypted ? `Re-encrypted ${r.re_encrypted} secret${r.re_encrypted === 1 ? '' : 's'}` : 'Everything already uses the current key')).catch(e => onToast((e as Error).message))}>Re-encrypt saved keys with the current key</button>
    <small>After changing the key version in Supabase, press this to move saved keys to the new key.</small>
  </div>
}

type WS = { workspace_id: string; email: string; role: string; quota_bytes: number | null; used_bytes: number; files: number }
export function StorageAdmin({ onToast }: { onToast: Toast }) {
  const [rows, setRows] = useState<WS[] | null>(null)
  const [mb, setMb] = useState<Record<string, string>>({})
  const load = () => api<{ workspaces: WS[] }>('platform_overview').then(r => setRows(r.workspaces)).catch(() => setRows(null))
  useEffect(() => { void load() }, [])
  if (!rows) return null
  const save = async (w: WS, clear: boolean) => {
    const v = mb[w.workspace_id]
    if (!clear && (v === undefined || v === '' || Number(v) < 0)) { onToast('Enter a quota in MB.'); return }
    try { await api('set_quota', { workspace: w.workspace_id, quota_bytes: clear ? null : Math.round(Number(v) * 1e6) }); await load(); onToast(clear ? 'Quota removed' : 'Quota saved') } catch (e) { onToast((e as Error).message) }
  }
  return <div className="v2-card">
    <b>Storage quotas (Super Admin)</b>
    <small>Limits apply to built-in storage only. Google Drive uses each person's own Drive space.</small>
    <div className="table-scroll"><table className="plug-table"><thead><tr><th>Workspace</th><th>Used</th><th>Files</th><th>Quota</th><th/></tr></thead><tbody>
      {rows.map(w => <tr key={w.workspace_id}>
        <td>{w.email}<br/><small>{w.role.replace('_', ' ')}</small></td><td>{bytes(w.used_bytes)}</td><td>{w.files}</td>
        <td>{w.quota_bytes == null ? 'No limit' : bytes(w.quota_bytes)}</td>
        <td><div className="plug-row"><input type="number" min="0" style={{ width: 90 }} placeholder="MB" value={mb[w.workspace_id] ?? ''} onChange={e => setMb({ ...mb, [w.workspace_id]: e.target.value })}/><button className="primary-button" onClick={() => void save(w, false)}>Set</button>{w.quota_bytes != null && <button className="secondary-button" onClick={() => void save(w, true)}>Clear</button>}</div></td>
      </tr>)}
    </tbody></table></div>
  </div>
}

import { audit, db, Fail, must } from './base.ts'
import { post, runChat } from './agent.ts'
import { approvalCard, notify } from './telegram.ts'

/** An AI asks the human for permission. The request appears in the chat AND as a Telegram message with buttons. */
export async function requestApproval(owner: string, a: { agent: string; conv?: { id: string; project_id: string | null } | null; kind: string; provider: string; tool?: string; action: string; resource?: string; reason: string; risk?: 'low' | 'medium' | 'high'; payload?: Record<string, unknown> }) {
  const pending = must(await db.from('approvals').select('id').eq('user_id', owner).eq('status', 'pending').eq('kind', a.kind).eq('requested_by', a.agent).eq('provider', a.provider).eq('tool', a.tool ?? '').limit(1))
  if (pending?.length) return pending[0].id as string
  const row = must(await db.from('approvals').insert({ user_id: owner, kind: a.kind, requested_by_kind: 'agent', requested_by: a.agent, provider: a.provider, tool: a.tool ?? '', action: a.action, resource: a.resource ?? null, reason: a.reason.slice(0, 500), risk: a.risk ?? 'medium', payload: a.payload ?? {}, conversation_id: a.conv?.id ?? null }).select('id').single())
  await audit(owner, { label: a.agent }, 'approval.requested', { category: 'permission', target: ['approvals', row.id], details: { kind: a.kind, provider: a.provider, tool: a.tool, action: a.action } })
  const text = `🔐 ${a.agent} asks permission: ${a.reason}\n(${a.provider}${a.tool ? ` · ${a.tool}` : ''} · ${a.action})`
  if (a.conv) await post(owner, a.conv, 'manager', 'System', `${text}\nApprove or reject it in Plugins → Approvals, or in Telegram.`, null, null, { type: 'approval' })
  await approvalCard(owner, row.id, text)
  return row.id as string
}

/** Decides a generic approval. GitHub pushes are decided by push.ts instead. */
export async function decideApproval(owner: string, id: string, approve: boolean, actor: { id?: string | null; label: string }) {
  const a = must(await db.from('approvals').select('*').eq('id', id).eq('user_id', owner).maybeSingle())
  if (!a) throw new Fail('Approval not found.', 404)
  if (a.status !== 'pending') throw new Fail('This approval has already been decided.', 409, 'already_decided')
  if (new Date(a.expires_at).getTime() < Date.now()) { await db.from('approvals').update({ status: 'expired' }).eq('id', id); throw new Fail('This approval has expired. Ask the AI to request it again.', 410) }
  if (approve && a.kind === 'tool_permission') {
    must(await db.from('integration_permissions').upsert({ user_id: owner, subject_kind: 'agent', subject_id: a.requested_by, provider: a.provider, tool: a.tool || '*', resource: a.resource || '*', action: a.action, allowed: true, created_by: actor.id ?? null }, { onConflict: 'user_id,subject_kind,subject_id,provider,tool,resource,action' }))
  }
  must(await db.from('approvals').update({ status: approve ? 'approved' : 'rejected', decided_by: actor.id ?? null, decided_at: new Date().toISOString() }).eq('id', id))
  await audit(owner, actor, approve ? 'approval.approved' : 'approval.rejected', { category: 'permission', target: ['approvals', id], details: { kind: a.kind, provider: a.provider, tool: a.tool } })
  if (a.conversation_id) {
    const conv = must(await db.from('conversations').select('id,project_id').eq('id', a.conversation_id).maybeSingle())
    if (conv) await post(owner, conv, 'manager', 'System', approve ? `✅ Approved: ${a.requested_by} may use ${a.provider}${a.tool ? ` · ${a.tool}` : ''} (${a.action}). Continuing the task now…` : `❌ Rejected: ${a.requested_by} cannot use ${a.provider}${a.tool ? ` · ${a.tool}` : ''}.`, null, null, { type: 'system' })
  }
  // Approved: the system itself restarts the AI on the original request. The human never has to ask again.
  if (approve && a.kind === 'tool_permission' && a.conversation_id) {
    const convId = a.conversation_id as string
    const last = must(await db.from('ai_chat_messages').select('content').eq('conversation_id', convId).eq('sender_type', 'user').neq('message_type', 'command').order('created_at', { ascending: false }).limit(1))?.[0]?.content as string | undefined
    const text = `[System] The owner APPROVED your request to use ${a.provider}${a.tool ? ` (${a.tool})` : ''} for "${a.action}". Do NOT ask for permission again. Carry out the original request now${last ? `:\n"${last.slice(0, 1500)}"` : '.'}`
    const job = runChat(owner, convId, { text, sender: 'System', trusted: true, agent: a.requested_by, source: 'web', requestId: `approval:${id}` })
      .then(async replies => { if (actor.label === 'telegram-admin') for (const r of replies) await notify(owner, `${r.agent}\n${r.text}`) })
      .catch(e => console.error('resume after approval', (e as Error).message))
    // deno-lint-ignore no-explicit-any
    ;(globalThis as any).EdgeRuntime?.waitUntil?.(job)
  }
  return approve ? 'Approved. The AI is continuing the task.' : 'Rejected.'
}

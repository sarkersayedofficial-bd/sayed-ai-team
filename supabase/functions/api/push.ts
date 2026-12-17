import { audit, db, Fail, must } from './base.ts'
import { publish, token } from './github.ts'

/** Approve or reject exactly once; approval is what performs the push. */
export async function decide(owner: string, id: string, approve: boolean, actor: { id?: string | null; label: string } = { label: 'owner' }) {
  const p = must(await db.from('push_requests').update({ status: approve ? 'approved' : 'rejected', decided_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', owner).eq('status', 'pending').select().maybeSingle())
  if (!p) throw new Fail('This request has already been decided.', 409, 'already_decided')
  const closeApproval = async (status: 'approved' | 'rejected' | 'executed' | 'failed', result?: unknown) => {
    const a = must(await db.from('approvals').update({ status, decided_by: actor.id ?? null, decided_at: new Date().toISOString(), ...(status === 'executed' || status === 'failed' ? { executed_at: new Date().toISOString(), result: result ?? null } : {}) }).eq('ref_table', 'push_requests').eq('ref_id', id).select('payload').maybeSingle())
    const taskId = (a?.payload as { task_id?: string } | null)?.task_id
    if (taskId && status !== 'approved') await db.from('ai_tasks').update({ status: status === 'executed' ? 'completed' : status === 'rejected' ? 'completed' : 'failed' }).eq('id', taskId).eq('status', 'waiting_for_approval')
  }
  await audit(owner, actor, approve ? 'push.approved' : 'push.rejected', { category: 'permission', target: ['push_requests', id], details: { repo: p.repo, requested_by: p.requested_by } })
  const tell = async (text: string) => {
    if (p.conversation_id) await db.from('ai_chat_messages').insert({ user_id: owner, conversation_id: p.conversation_id, project_id: p.project_id, sender_type: 'manager', sender_name: 'System', content: `@${p.requested_by} ${text}` })
    return text
  }
  if (!approve) { await closeApproval('rejected'); return tell(`Push rejected: ${p.message}`) }
  await closeApproval('approved')
  try {
    const result = await publish(await token(owner), p)
    await db.from('push_requests').update({ status: 'published', result }).eq('id', id)
    await closeApproval('executed', result)
    await audit(owner, { label: 'github' }, 'push.published', { category: 'tool', target: ['push_requests', id], details: result })
    return tell(`Push approved and done on ${result.branch}: ${result.url}`)
  } catch (e) {
    await db.from('push_requests').update({ status: 'failed', error: (e as Error).message }).eq('id', id)
    await closeApproval('failed', { error: (e as Error).message })
    return tell(`Push failed: ${(e as Error).message}`)
  }
}

import { db, Fail, must } from './base.ts'
import { publish, token } from './github.ts'

/** Approve or reject exactly once; approval is what performs the push. */
export async function decide(owner: string, id: string, approve: boolean) {
  const p = must(await db.from('push_requests').update({ status: approve ? 'approved' : 'rejected', decided_at: new Date().toISOString() })
    .eq('id', id).eq('user_id', owner).eq('status', 'pending').select().maybeSingle())
  if (!p) throw new Fail('Ei request age-i decide hoye geche')
  const tell = async (text: string) => {
    if (p.conversation_id) await db.from('ai_chat_messages').insert({ user_id: owner, conversation_id: p.conversation_id, project_id: p.project_id, sender_type: 'manager', sender_name: 'System', content: `@${p.requested_by} ${text}` })
    return text
  }
  if (!approve) return tell(`Push rejected: ${p.message}`)
  try {
    const result = await publish(await token(owner), p)
    await db.from('push_requests').update({ status: 'published', result }).eq('id', id)
    return tell(`Push approved and done on ${result.branch}: ${result.url}`)
  } catch (e) {
    await db.from('push_requests').update({ status: 'failed', error: (e as Error).message }).eq('id', id)
    return tell(`Push failed: ${(e as Error).message}`)
  }
}

import { audit, db, must } from './base.ts'
import { parseRoleCommand } from './pure.ts'
import { handleRoleCommand } from './roles.ts'

type Project = { id: string; name: string; description: string; repo: string; createdAt: string; paused?: boolean }

const NEW = /^@\/?(?:new|create)\s+project\s+(.+)$/i
const PAUSE = /^@\/?(?:pause|puse|stop)\s+project\s+(.+)$/i
const RESUME = /^@\/?(?:resume|continue)\s+project\s+(.+)$/i
const OPEN = /^@\/?(?:open|switch)\s+project\s+(.+)$/i
const LIST = /^@\/?projects\s*$/i

async function load(owner: string) {
  const row = must(await db.from('workspaces').select('data').eq('user_id', owner).maybeSingle())
  const data = (row?.data ?? {}) as { projects?: Project[] } & Record<string, unknown>
  return { data, projects: data.projects ?? [] }
}
async function save(owner: string, data: Record<string, unknown>) {
  must(await db.from('workspaces').upsert({ user_id: owner, data, updated_at: new Date().toISOString() }, { onConflict: 'user_id' }))
}
const find = (projects: Project[], name: string) => {
  const n = name.trim().toLowerCase()
  return projects.find(p => p.name.toLowerCase() === n) ?? projects.find(p => p.name.toLowerCase().includes(n))
}

/** Handles @new project / @pause project / @resume project / @open project / @projects. Returns null when the text is not a project command. */
export async function handleProjectCommand(owner: string, text: string, userId: string | null, agentNames: string[]): Promise<{ reply: string; convId?: string } | null> {
  const t = text.trim()
  const actor = { id: userId, label: 'admin' }

  if (LIST.test(t)) {
    const { projects } = await load(owner)
    const convs = must(await db.from('conversations').select('project_id,status').eq('user_id', owner).eq('kind', 'team').not('project_id', 'is', null)) ?? []
    return { reply: projects.length ? 'Your projects:\n' + projects.map(p => `• ${p.name}${convs.find(c => c.project_id === p.id)?.status === 'paused' ? ' (paused)' : ''}`).join('\n') : 'You have no projects yet. Create one with: @new project Name' }
  }

  let m = t.match(NEW)
  if (m) {
    // "@new project Shop roles: gemini=coder, claude=researcher"
    const [namePart, rolePart] = m[1].split(/\s+roles?\s*:\s*/i)
    const name = namePart.trim().slice(0, 80)
    if (!name) return { reply: 'Give the project a name: @new project My Project' }
    const { data, projects } = await load(owner)
    let p = find(projects.filter(x => x.name.toLowerCase() === name.toLowerCase()), name)
    const created = !p
    if (!p) {
      p = { id: `p-${crypto.randomUUID().slice(0, 8)}`, name, description: 'Created from chat', repo: '', createdAt: new Date().toISOString() }
      await save(owner, { ...data, projects: [...projects, p] })
    }
    let conv = must(await db.from('conversations').select('id,status').eq('user_id', owner).eq('kind', 'team').eq('project_id', p.id).limit(1).maybeSingle())
    conv ??= must(await db.from('conversations').insert({ user_id: owner, kind: 'team', title: name, project_id: p.id, created_by: owner }).select('id,status').single())
    const notes: string[] = []
    for (const pair of (rolePart ?? '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean)) {
      const [agent, role] = pair.split(/\s*[=:]\s*/)
      if (!agent || !role) continue
      const cmd = parseRoleCommand(`@/ai-role ${agent.replace(/^@/, '')} ${role}`)
      if (cmd) notes.push(await handleRoleCommand(owner, p.id, cmd, agentNames, userId))
    }
    await audit(owner, actor, created ? 'project.created' : 'project.opened', { category: 'tool', details: { name, source: 'chat' } })
    return {
      convId: conv!.id,
      reply: `${created ? '✅ Project created' : 'Project already exists, switched to it'}: ${name}\nA team chat for it is ready (it appears under Team Room on the site).${notes.length ? '\n\n' + notes.join('\n') : '\n\nGive the AIs roles if you want: @/ai-role gemini coder  (or add "roles: gemini=coder, claude=researcher" to @new project).'}\n\nMessages here now go to this project.`,
    }
  }

  const act = (re: RegExp) => t.match(re)?.[1]
  const pauseName = act(PAUSE), resumeName = act(RESUME), openName = act(OPEN)
  const name = pauseName ?? resumeName ?? openName
  if (!name) return null
  const { data, projects } = await load(owner)
  const p = find(projects, name)
  if (!p) return { reply: `I could not find a project called "${name}". Send @projects to see the list.` }
  const conv = must(await db.from('conversations').select('id,status,summary').eq('user_id', owner).eq('kind', 'team').eq('project_id', p.id).limit(1).maybeSingle())

  if (pauseName) {
    if (conv) must(await db.from('conversations').update({ status: 'paused' }).eq('id', conv.id))
    await save(owner, { ...data, projects: projects.map(x => x.id === p.id ? { ...x, paused: true } : x) })
    await audit(owner, actor, 'project.paused', { category: 'tool', details: { name: p.name } })
    return { reply: `⏸ Project paused: ${p.name}\nNo AI will work on it until you send: @resume project ${p.name}\nIts memory and chat history are kept.`, convId: conv?.id }
  }
  // resume / open
  let convId = conv?.id
  if (!conv) convId = must(await db.from('conversations').insert({ user_id: owner, kind: 'team', title: p.name, project_id: p.id, created_by: owner }).select('id').single()).id
  else if (resumeName) must(await db.from('conversations').update({ status: 'active' }).eq('id', conv.id))
  if (resumeName) await save(owner, { ...data, projects: projects.map(x => x.id === p.id ? { ...x, paused: false } : x) })
  if (openName && conv?.status === 'paused') return { reply: `Project "${p.name}" is paused. Send @resume project ${p.name} to continue.`, convId }
  const mem = must(await db.from('agent_memories').select('kind,title').eq('user_id', owner).eq('project_id', p.id).order('created_at', { ascending: false }).limit(5)) ?? []
  await audit(owner, actor, resumeName ? 'project.resumed' : 'project.opened', { category: 'tool', details: { name: p.name } })
  return {
    convId,
    reply: `▶️ ${resumeName ? 'Project resumed' : 'Switched to project'}: ${p.name}\n${conv?.summary ? `\nWhere we left off:\n${conv.summary.slice(0, 700)}\n` : ''}${mem.length ? `\nProject memory (${mem.length} latest):\n${mem.map(x => `• ${x.kind}: ${x.title}`).join('\n')}\n` : ''}\nThe AIs will follow this memory from now on.`,
  }
}

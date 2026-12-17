import { audit, db, Fail, must } from './base.ts'
import { ROLE_PRESETS, type RoleCommand } from './pure.ts'

export type RoleInfo = { name: string; instructions: string }

/** The current role of an agent: project-specific first, then workspace-wide. No row means NO role. Nothing is ever defaulted. */
export async function currentRole(owner: string, agent: string, projectId: string | null): Promise<RoleInfo | null> {
  const rows = must(await db.from('ai_role_assignments').select('role_name,role_instructions,project_id').eq('user_id', owner).eq('agent_id', agent).is('ended_at', null)) ?? []
  const pick = rows.find(r => projectId && r.project_id === projectId) ?? rows.find(r => !r.project_id)
  return pick?.role_name ? { name: pick.role_name, instructions: pick.role_instructions ?? '' } : null
}

export async function listRoles(owner: string) {
  const roles = must(await db.from('ai_roles').select('*').eq('user_id', owner).is('archived_at', null).order('name')) ?? []
  const current = must(await db.from('ai_role_assignments').select('*').eq('user_id', owner).is('ended_at', null)) ?? []
  const history = must(await db.from('ai_role_assignments').select('*').eq('user_id', owner).order('assigned_at', { ascending: false }).limit(100)) ?? []
  return { roles, current, history, presets: Object.entries(ROLE_PRESETS).map(([key, p]) => ({ key, ...p })) }
}

export async function saveRole(owner: string, actor: string | null, b: { id?: string; name?: string; instructions?: string; preset?: string }) {
  const preset = b.preset ? ROLE_PRESETS[String(b.preset).toLowerCase()] : null
  if (b.preset && !preset) throw new Fail('Unknown preset.', 400)
  const name = String(b.name ?? preset?.name ?? '').trim()
  const instructions = String(b.instructions ?? preset?.instructions ?? '').trim().slice(0, 4000)
  if (!name || name.length > 60) throw new Fail('A role name of 1–60 characters is required.')
  if (b.id) {
    const r = must(await db.from('ai_roles').update({ name, instructions, updated_at: new Date().toISOString() }).eq('id', b.id).eq('user_id', owner).is('archived_at', null).select().maybeSingle())
    if (!r) throw new Fail('Role not found.', 404)
    await audit(owner, { id: actor, label: 'admin' }, 'role.updated', { category: 'permission', target: ['ai_roles', r.id] })
    return r
  }
  const { data, error } = await db.from('ai_roles').insert({ user_id: owner, name, instructions, created_by: actor }).select().single()
  if (error) throw new Fail(error.code === '23505' ? 'A role with this name already exists.' : error.message, error.code === '23505' ? 409 : 500)
  await audit(owner, { id: actor, label: 'admin' }, 'role.created', { category: 'permission', target: ['ai_roles', data.id] })
  return data
}

/** Removing a role archives it and ends its current assignments. Past messages and assignment history stay. */
export async function removeRole(owner: string, actor: string | null, id: string) {
  const r = must(await db.from('ai_roles').update({ archived_at: new Date().toISOString() }).eq('id', id).eq('user_id', owner).is('archived_at', null).select('id').maybeSingle())
  if (!r) throw new Fail('Role not found.', 404)
  await db.from('ai_role_assignments').update({ ended_at: new Date().toISOString() }).eq('user_id', owner).eq('role_id', id).is('ended_at', null)
  await audit(owner, { id: actor, label: 'admin' }, 'role.removed', { category: 'permission', target: ['ai_roles', id] })
}

/** Assign (roleId set) or clear (roleId null) an agent's role. Applies to future tasks only. */
export async function assignRole(owner: string, actor: string | null, agent: string, roleId: string | null, projectId: string | null = null) {
  if (!/^[a-z0-9_-]{1,40}$/i.test(agent)) throw new Fail('Invalid agent.')
  let role: { id: string; name: string; instructions: string } | null = null
  if (roleId) {
    role = must(await db.from('ai_roles').select('id,name,instructions').eq('id', roleId).eq('user_id', owner).is('archived_at', null).maybeSingle())
    if (!role) throw new Fail('Role not found.', 404)
  }
  let end = db.from('ai_role_assignments').update({ ended_at: new Date().toISOString() }).eq('user_id', owner).eq('agent_id', agent).is('ended_at', null)
  end = projectId ? end.eq('project_id', projectId) : end.is('project_id', null)
  await end
  if (role) must(await db.from('ai_role_assignments').insert({ user_id: owner, agent_id: agent, role_id: role.id, role_name: role.name, role_instructions: role.instructions, project_id: projectId, assigned_by: actor }))
  await audit(owner, { id: actor, label: 'admin' }, role ? 'role.assigned' : 'role.cleared', { category: 'permission', target: ['agent', agent], details: { role: role?.name ?? null, project: projectId } })
}

/** "@/ai-role" workspace commands. Always answers in plain English; changes nothing without an explicit command. */
export async function handleRoleCommand(owner: string, projectId: string | null, cmd: RoleCommand, agents: string[], actor: string | null) {
  const { roles, current } = await listRoles(owner)
  const roleOf = (a: string) => current.find(c => c.agent_id === a && !c.project_id)?.role_name ?? 'no role'
  if (cmd.kind === 'open') {
    return `AI roles (none are assigned by default)\n${agents.map(a => `• ${a}: ${roleOf(a)}`).join('\n') || '• No AI is connected yet.'}\n\nSaved roles: ${roles.map(r => r.name).join(', ') || 'none yet'}\nCommands:\n@/ai-rc-new role <name> — create a custom role (then send its instructions with @/ai-rc-new role <name>: <instructions>)\n@/ai-role <agent> <role name> — assign a role\n@/ai-role <agent> none — remove the role\nOptional presets: ${Object.keys(ROLE_PRESETS).map(k => `/${k}`).join(', ')} (use @/ai-role <agent> ${Object.keys(ROLE_PRESETS)[0]})`
  }
  if (cmd.kind === 'new') {
    const [name, ...rest] = (cmd.name ?? '').split(':')
    if (!name?.trim()) return 'Tell me the role name, for example: @/ai-rc-new role Reviewer: Review answers critically and list risks.'
    const r = await saveRole(owner, actor, { name: name.trim(), instructions: rest.join(':').trim() })
    return `Role "${r.name}" created. Assign it with: @/ai-role <agent> ${r.name}`
  }
  if (cmd.kind === 'clear') {
    if (!agents.includes(cmd.agent)) return `"${cmd.agent}" is not a connected AI.`
    await assignRole(owner, actor, cmd.agent, null, null)
    return `${cmd.agent} now has no role. Earlier messages are unchanged.`
  }
  if (cmd.kind === 'assign') {
    if (!agents.includes(cmd.agent)) return `"${cmd.agent}" is not a connected AI.`
    let role = roles.find(r => r.name.toLowerCase() === cmd.role.toLowerCase())
    if (!role && ROLE_PRESETS[cmd.role.toLowerCase()]) role = await saveRole(owner, actor, { preset: cmd.role.toLowerCase() }).catch(async () => (await listRoles(owner)).roles.find(r => r.name.toLowerCase() === ROLE_PRESETS[cmd.role.toLowerCase()].name.toLowerCase()))
    if (!role) return `There is no role called "${cmd.role}". Create it first with @/ai-rc-new role ${cmd.role}.`
    await assignRole(owner, actor, cmd.agent, role.id, null)
    return `${cmd.agent} now has the role "${role.name}" for future tasks.`
  }
  return 'Unknown role command.'
}

import { db, Fail, open, must } from './base.ts'

export const PRESETS: Record<string, { base: string; mention: string }> = {
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta/openai', mention: 'gemini' },
  groq: { base: 'https://api.groq.com/openai/v1', mention: 'groq' },
  openrouter: { base: 'https://openrouter.ai/api/v1', mention: 'openrouter' },
  openai: { base: 'https://api.openai.com/v1', mention: 'chatgpt' },
  anthropic: { base: 'https://api.anthropic.com/v1', mention: 'claude' },
  perplexity: { base: 'https://api.perplexity.ai', mention: 'perplexity' },
  mistral: { base: 'https://api.mistral.ai/v1', mention: 'mistral' },
  xai: { base: 'https://api.x.ai/v1', mention: 'grok' },
  deepseek: { base: 'https://api.deepseek.com', mention: 'deepseek' },
  together: { base: 'https://api.together.xyz/v1', mention: 'together' },
  fireworks: { base: 'https://api.fireworks.ai/inference/v1', mention: 'fireworks' },
  cerebras: { base: 'https://api.cerebras.ai/v1', mention: 'cerebras' },
  sambanova: { base: 'https://api.sambanova.ai/v1', mention: 'sambanova' },
  deepinfra: { base: 'https://api.deepinfra.com/v1/openai', mention: 'deepinfra' },
}

export type Conn = { provider_id: string; enc_key: string; model: string | null; models: string[]; extra: { base?: string; name?: string; mention?: string; type?: string; logo?: string } }

export const headers = (provider: string, key: string): Record<string, string> => ({
  'Content-Type': 'application/json',
  ...(key ? { Authorization: `Bearer ${key}` } : {}),
  ...(provider === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' } : {}),
})
export const baseOf = (c: Pick<Conn, 'provider_id' | 'extra'>) => PRESETS[c.provider_id]?.base ?? c.extra.base!
export const mentionOf = (c: Conn) => PRESETS[c.provider_id]?.mention ?? c.extra.mention ?? c.provider_id

export async function connections(owner: string) {
  return (must(await db.from('ai_connections').select('*').eq('user_id', owner)) ?? []) as Conn[]
}

export async function listModels(provider: string, base: string, key: string): Promise<string[]> {
  if (provider === 'perplexity') return ['sonar', 'sonar-pro']
  const res = await fetch(`${base}/models${provider === 'anthropic' ? '?limit=100' : ''}`, { headers: headers(provider, key), redirect: 'manual', signal: AbortSignal.timeout(20000) })
  if (!res.ok) throw new Fail(`Key/URL kaj korlo na (${res.status})`)
  // OpenRouter's model list is public, so check the key itself.
  if (provider === 'openrouter') {
    const check = await fetch(`${base}/key`, { headers: headers(provider, key), signal: AbortSignal.timeout(20000) })
    if (!check.ok) throw new Fail('OpenRouter key thik na')
  }
  const json = await res.json()
  return (json.data ?? json.models ?? []).map((m: { id?: string; name?: string }) => String(m.id ?? m.name).replace(/^models\//, ''))
}

const NOT_CHAT = /embed|whisper|tts|image|audio|guard|moderat|imagen|veo|dall|rerank|realtime|transcri|aqa|babbage|davinci|live|computer|robotics|orpheus/i
const HEAVY = [/sonnet/i, /gpt-[5-9](?!.*(mini|nano|pro|codex))/i, /gemini.*flash(?!.*lite)/i, /llama.*70b|gpt-oss-120b|qwen/i, /large/i, /sonar-pro/i]
const LIGHT = [/flash-lite/i, /haiku/i, /nano|mini/i, /instant|8b|20b/i, /flash/i, /small/i, /^sonar$/i]

/** Best candidates first. A model the owner pinned in AI Store wins for heavy work. */
export function pickModels(c: Conn, light: boolean): string[] {
  let list = (c.models ?? []).filter(m => !NOT_CHAT.test(m))
  // Never spend OpenRouter credit unless the owner pins a paid model.
  if (c.provider_id === 'openrouter') list = list.filter(m => m.endsWith(':free'))
  list.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  const rank = (m: string) => { const i = (light ? LIGHT : HEAVY).findIndex(r => r.test(m)); return (i < 0 ? 99 : i) + (/preview|exp/i.test(m) ? 0.5 : 0) }
  list.sort((a, b) => rank(a) - rank(b))
  const top = list.slice(0, 3)
  return !light && c.model ? [c.model, ...top.filter(m => m !== c.model)] : top
}

export type Msg = { role: string; content: unknown; tool_calls?: unknown; tool_call_id?: string }
export type Tool = { name: string; description: string; parameters: unknown; run: (args: Record<string, unknown>) => Promise<string> }

/** Calls one model, running tool calls until it answers in text. */
async function complete(owner: string, agent: string, c: Conn, model: string, messages: Msg[], tools: Tool[]) {
  const key = c.enc_key ? await open(c.enc_key) : ''
  const msgs = [...messages]
  let useTools = tools.length > 0
  for (let round = 0; round < 6; round++) {
    const started = Date.now()
    const res = await fetch(`${baseOf(c)}/chat/completions`, {
      method: 'POST', headers: headers(c.provider_id, key), redirect: 'manual', signal: AbortSignal.timeout(90000),
      body: JSON.stringify({ model, messages: msgs, ...(useTools ? { tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}) }),
    })
    const rate = Object.fromEntries([...res.headers].filter(([k]) => k.includes('ratelimit')))
    const json = await res.json().catch(() => ({}))
    const log = (status: string, error?: string) => db.from('ai_usage_log').insert({
      user_id: owner, provider_id: c.provider_id, agent_id: agent, model, status, error, rate,
      tokens_in: json.usage?.prompt_tokens ?? 0, tokens_out: json.usage?.completion_tokens ?? 0, latency_ms: Date.now() - started,
    })
    if (!res.ok) {
      const detail = String(json.error?.message ?? json[0]?.error?.message ?? res.status).slice(0, 300)
      if (useTools && res.status === 400) { useTools = false; continue } // model without tool support
      await log(res.status === 429 ? 'rate_limited' : 'error', detail)
      throw new Fail(`${model}: ${detail}`, 502)
    }
    await log('ok')
    const message = json.choices?.[0]?.message
    if (!message?.tool_calls?.length) return String(message?.content ?? '')
    msgs.push(message)
    for (const call of message.tool_calls) {
      let out: string
      try {
        const tool = tools.find(t => t.name === call.function.name)
        out = tool ? await tool.run(JSON.parse(call.function.arguments || '{}')) : 'Unknown tool'
      } catch (e) { out = `Tool error: ${(e as Error).message}` }
      msgs.push({ role: 'tool', tool_call_id: call.id, content: out.slice(0, 30000) })
    }
  }
  return 'Onek gulo tool step hoye geche, tai thamlam.'
}

/** Automatic model choice with fallback: this agent's models first, then other connected AIs. */
export async function ask(owner: string, agent: string, messages: Msg[], opts: { light?: boolean; tools?: Tool[]; all?: Conn[] } = {}) {
  const all = (opts.all ?? await connections(owner)).filter(c => c.extra.type !== 'mcp')
  if (!all.length) throw new Fail('AI Store-e age ekta API key connect koro')
  const own = all.find(c => mentionOf(c) === agent)
  const order = opts.light
    ? [...all].sort((a, b) => ['groq', 'gemini', 'openrouter'].indexOf(b.provider_id) - ['groq', 'gemini', 'openrouter'].indexOf(a.provider_id))
    : [...(own ? [own] : []), ...all.filter(c => c !== own && ['gemini', 'groq', 'openrouter'].includes(c.provider_id))]
  let last = 'Ei AI connect kora nei'
  for (const c of order.length ? order : all) {
    for (const model of pickModels(c, !!opts.light)) {
      try {
        const text = await complete(owner, agent, c, model, messages, opts.tools ?? [])
        return { text, model, provider: c.provider_id }
      } catch (e) { last = (e as Error).message }
    }
  }
  throw new Fail(last, 502)
}

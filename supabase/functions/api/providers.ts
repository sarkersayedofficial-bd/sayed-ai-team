import { db, Fail, guardedFetch, open, must, redact } from './base.ts'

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

/** Verified vendor metadata. Dashboard links are the vendors' own consoles; nothing here is a measured value. */
export const PROVIDER_INFO: Record<string, { name: string; dashboard: string; capabilities: string[]; free_tier: boolean }> = {
  openai: { name: 'OpenAI / ChatGPT', dashboard: 'https://platform.openai.com/api-keys', capabilities: ['chat', 'tools', 'vision'], free_tier: false },
  anthropic: { name: 'Anthropic / Claude', dashboard: 'https://console.anthropic.com/settings/keys', capabilities: ['chat', 'tools', 'vision'], free_tier: false },
  gemini: { name: 'Google Gemini', dashboard: 'https://aistudio.google.com/apikey', capabilities: ['chat', 'tools', 'vision', 'audio'], free_tier: true },
  perplexity: { name: 'Perplexity', dashboard: 'https://www.perplexity.ai/settings/api', capabilities: ['chat', 'web_search'], free_tier: false },
  xai: { name: 'xAI / Grok', dashboard: 'https://console.x.ai', capabilities: ['chat', 'tools'], free_tier: false },
  deepseek: { name: 'DeepSeek', dashboard: 'https://platform.deepseek.com/api_keys', capabilities: ['chat', 'tools'], free_tier: false },
  groq: { name: 'Groq', dashboard: 'https://console.groq.com/keys', capabilities: ['chat', 'tools', 'audio_transcription'], free_tier: true },
  openrouter: { name: 'OpenRouter', dashboard: 'https://openrouter.ai/settings/keys', capabilities: ['chat', 'tools'], free_tier: true },
  mistral: { name: 'Mistral', dashboard: 'https://console.mistral.ai/api-keys', capabilities: ['chat', 'tools'], free_tier: true },
  together: { name: 'Together AI', dashboard: 'https://api.together.ai/settings/api-keys', capabilities: ['chat', 'tools'], free_tier: false },
  fireworks: { name: 'Fireworks AI', dashboard: 'https://fireworks.ai/account/api-keys', capabilities: ['chat', 'tools'], free_tier: false },
  cerebras: { name: 'Cerebras', dashboard: 'https://cloud.cerebras.ai', capabilities: ['chat'], free_tier: true },
  sambanova: { name: 'SambaNova', dashboard: 'https://cloud.sambanova.ai/apis', capabilities: ['chat'], free_tier: true },
  deepinfra: { name: 'DeepInfra', dashboard: 'https://deepinfra.com/dash/api_keys', capabilities: ['chat', 'tools'], free_tier: false },
}

export type Conn = { provider_id: string; enc_key: string; model: string | null; models: string[]; status?: string; last_tested_at?: string | null; last_error?: string | null; extra: { base?: string; name?: string; mention?: string; type?: string; logo?: string } }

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

/** Network call to a provider. Vendor hosts are fixed; custom endpoints go through the SSRF guard. */
const call = async (provider: string, url: string, init: RequestInit) => {
  try {
    const res = PRESETS[provider] ? await fetch(url, { ...init, redirect: 'manual' }) : await guardedFetch(url, init)
    return res
  } catch (e) {
    if (e instanceof Fail) throw e
    throw new Fail(`Could not reach ${new URL(url).hostname}: ${(e as Error).message}`, 502, 'network')
  }
}
const upstreamMessage = async (res: Response, key: string) => {
  const text = await res.text().catch(() => '')
  let msg = text.slice(0, 300)
  try { const j = JSON.parse(text); msg = String(j.error?.message ?? j[0]?.error?.message ?? j.message ?? msg) } catch { /* keep raw text */ }
  return redact(msg, [key]).slice(0, 300)
}

export async function listModels(provider: string, base: string, key: string): Promise<string[]> {
  if (provider === 'perplexity') return ['sonar', 'sonar-pro']
  const timeout = AbortSignal.timeout(20000)
  const res = await call(provider, `${base}/models${provider === 'anthropic' ? '?limit=100' : ''}`, { headers: headers(provider, key), signal: timeout })
  if (!res.ok) {
    if (provider === 'gemini') return geminiNativeModels(key, res.status, await upstreamMessage(res, key))
    const why = res.status === 401 || res.status === 403 ? 'The provider rejected this API key' : `The provider returned an error (${res.status})`
    throw new Fail(`${why}: ${await upstreamMessage(res, key)}`, res.status === 401 || res.status === 403 ? 401 : 502, 'provider_rejected')
  }
  // OpenRouter's model list is public, so check the key itself.
  if (provider === 'openrouter') {
    const check = await call(provider, `${base}/key`, { headers: headers(provider, key), signal: AbortSignal.timeout(20000) })
    if (!check.ok) throw new Fail('OpenRouter rejected this API key.', 401, 'provider_rejected')
  }
  const json = await res.json().catch(() => ({}))
  const ids = (json.data ?? json.models ?? []).map((m: { id?: string; name?: string }) => String(m.id ?? m.name).replace(/^models\//, ''))
  if (!ids.length) throw new Fail('The provider accepted the key but returned no models.', 502, 'no_models')
  return ids
}

/** Gemini's OpenAI-compatible model list can be unavailable for some keys; the native list is the fallback. */
async function geminiNativeModels(key: string, firstStatus: number, firstMessage: string): Promise<string[]> {
  const res = await call('gemini', 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(20000) })
  if (!res.ok) {
    const bad = res.status === 400 || res.status === 401 || res.status === 403
    throw new Fail(`${bad ? 'Google rejected this Gemini API key' : `Google returned an error (${res.status})`}: ${await upstreamMessage(res, key) || firstMessage}. Create a key at https://aistudio.google.com/apikey and check it is not restricted.`, bad ? 401 : 502, 'provider_rejected')
  }
  const json = await res.json()
  const ids = (json.models ?? []).filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes('generateContent')).map((m: { name: string }) => m.name.replace(/^models\//, ''))
  if (!ids.length) throw new Fail(`Google accepted the key but returned no chat models (first error ${firstStatus}: ${firstMessage}).`, 502, 'no_models')
  return ids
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
    const res = await call(c.provider_id, `${baseOf(c)}/chat/completions`, {
      method: 'POST', headers: headers(c.provider_id, key), signal: AbortSignal.timeout(90000),
      body: JSON.stringify({ model, messages: msgs, ...(useTools ? { tools: tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}) }),
    })
    const rate = Object.fromEntries([...res.headers].filter(([k]) => k.includes('ratelimit')))
    const json = await res.json().catch(() => ({}))
    const log = (status: string, error?: string) => db.from('ai_usage_log').insert({
      user_id: owner, provider_id: c.provider_id, agent_id: agent, model, status, error, rate,
      tokens_in: json.usage?.prompt_tokens ?? 0, tokens_out: json.usage?.completion_tokens ?? 0, latency_ms: Date.now() - started,
    })
    if (!res.ok) {
      const detail = redact(String(json.error?.message ?? json[0]?.error?.message ?? res.status), [key]).slice(0, 300)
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
  return 'I stopped because this request needed too many tool steps.'
}

/** Automatic model choice with fallback: this agent's models first, then other connected AIs. */
export async function ask(owner: string, agent: string, messages: Msg[], opts: { light?: boolean; tools?: Tool[]; all?: Conn[] } = {}) {
  const all = (opts.all ?? await connections(owner)).filter(c => c.extra.type !== 'mcp')
  if (!all.length) throw new Fail('Connect at least one AI provider in the AI Store first.', 400, 'no_provider')
  const own = all.find(c => mentionOf(c) === agent)
  const order = opts.light
    ? [...all].sort((a, b) => ['groq', 'gemini', 'openrouter'].indexOf(b.provider_id) - ['groq', 'gemini', 'openrouter'].indexOf(a.provider_id))
    : [...(own ? [own] : []), ...all.filter(c => c !== own && ['gemini', 'groq', 'openrouter'].includes(c.provider_id))]
  let last = `"${agent}" is not connected.`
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

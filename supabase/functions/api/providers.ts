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
  huggingface: { base: 'https://router.huggingface.co/v1', mention: 'huggingface' },
  nvidia: { base: 'https://integrate.api.nvidia.com/v1', mention: 'nvidia' },
  ghmodels: { base: 'https://models.github.ai/inference', mention: 'ghmodels' },
  cohere: { base: 'https://api.cohere.ai/compatibility/v1', mention: 'cohere' },
  moonshot: { base: 'https://api.moonshot.ai/v1', mention: 'kimi' },
  zai: { base: 'https://api.z.ai/api/paas/v4', mention: 'glm' },
  qwen: { base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', mention: 'qwen' },
  hyperbolic: { base: 'https://api.hyperbolic.xyz/v1', mention: 'hyperbolic' },
  novita: { base: 'https://api.novita.ai/v3/openai', mention: 'novita' },
  siliconflow: { base: 'https://api.siliconflow.com/v1', mention: 'siliconflow' },
  ai21: { base: 'https://api.ai21.com/studio/v1', mention: 'ai21' },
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
  huggingface: { name: 'Hugging Face', dashboard: 'https://huggingface.co/settings/tokens', capabilities: ['chat', 'tools'], free_tier: true },
  nvidia: { name: 'NVIDIA NIM', dashboard: 'https://build.nvidia.com/settings/api-keys', capabilities: ['chat', 'tools'], free_tier: true },
  ghmodels: { name: 'GitHub Models', dashboard: 'https://github.com/settings/tokens', capabilities: ['chat', 'tools'], free_tier: true },
  cohere: { name: 'Cohere', dashboard: 'https://dashboard.cohere.com/api-keys', capabilities: ['chat', 'tools'], free_tier: true },
  moonshot: { name: 'Moonshot (Kimi)', dashboard: 'https://platform.moonshot.ai/console/api-keys', capabilities: ['chat', 'tools'], free_tier: false },
  zai: { name: 'Z.ai (GLM)', dashboard: 'https://z.ai/manage-apikey/apikey-list', capabilities: ['chat', 'tools'], free_tier: true },
  qwen: { name: 'Alibaba Qwen', dashboard: 'https://bailian.console.alibabacloud.com/?apiKey=1', capabilities: ['chat', 'tools'], free_tier: true },
  hyperbolic: { name: 'Hyperbolic', dashboard: 'https://app.hyperbolic.xyz/settings', capabilities: ['chat', 'tools'], free_tier: false },
  novita: { name: 'Novita AI', dashboard: 'https://novita.ai/settings/key-management', capabilities: ['chat', 'tools'], free_tier: false },
  siliconflow: { name: 'SiliconFlow', dashboard: 'https://cloud.siliconflow.com/account/ak', capabilities: ['chat', 'tools'], free_tier: true },
  ai21: { name: 'AI21 Labs', dashboard: 'https://studio.ai21.com/account/api-key', capabilities: ['chat', 'tools'], free_tier: false },
  deepinfra: { name: 'DeepInfra', dashboard: 'https://deepinfra.com/dash/api_keys', capabilities: ['chat', 'tools'], free_tier: false },
}

export type Conn = { provider_id: string; enc_key: string; model: string | null; models: string[]; status?: string; last_tested_at?: string | null; last_error?: string | null; extra: { base?: string; name?: string; mention?: string; type?: string; logo?: string; plan?: string; catalog?: string; server?: string | null } }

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

const NOT_CHAT = /embed|whisper|tts|image|audio|guard|moderat|imagen|veo|dall|rerank|realtime|transcri|aqa|babbage|davinci|live|computer|robotics|orpheus|nano-?banana|hydrogen|lyria|learnlm|deep-research|safeguard|-vl-?ocr|ocr|search-preview|diffusion|flux|sdxl|stable-|video|music|speech|translate|voxtral|omni|reward|classif|nemoguard|-pii|fim|ocr-/i
/** Hosts that resell many vendors' models. In Auto mode a vendor's own API is tried before these. */
const AGGREGATORS = new Set(['openrouter', 'together', 'fireworks', 'deepinfra', 'huggingface', 'nvidia', 'ghmodels', 'novita', 'hyperbolic', 'siliconflow'])
const VISION = /gemini|gpt-4o|gpt-4\.1|gpt-5|claude|llama-?4|vision|pixtral|qwen.*vl|maverick|scout|grok-(4|vision)/i

/** Higher is better. A name-based estimate: vendors do not publish a comparable quality score through their APIs. */
export function quality(model: string): number {
  const m = model.toLowerCase()
  let q = 50
  if (/opus|gpt-5(?!.*(mini|nano))|gemini-[2-9][\w.-]*pro|\bo3(?!-mini)|grok-4|sonnet-[4-9]|sonar-pro|deepseek-r1|maverick|405b|mistral-large|qwen3?-?(max|235)/.test(m)) q = 95
  else if (/sonnet|gpt-4\.1(?!.*(mini|nano))|gpt-4o(?!-mini)|gemini[\w.-]*flash(?!.*lite)|70b|gpt-oss-120b|qwen.*(72|32b|plus)|deepseek-(chat|v3)|command-r-plus|large/.test(m)) q = 85
  else if (/haiku|mini|flash-lite|8b|20b|small|gemma|nano|instant|lite/.test(m)) q = 65
  if (/preview|exp/.test(m)) q -= 5
  return q
}

/** The plan of one connection. The owner can set it per key; otherwise it follows what the vendor offers for free. */
export const planOf = (c: Conn): 'free' | 'paid' => (c.extra as { plan?: string }).plan === 'paid' ? 'paid' : (c.extra as { plan?: string }).plan === 'free' ? 'free' : (PROVIDER_INFO[c.provider_id]?.free_tier ? 'free' : 'paid')

/** Models the owner may choose for this key. A free key only lists models that can run without charge. */
export function modelCatalog(c: Conn) {
  const plan = planOf(c)
  const bad = (c.extra as { bad?: Record<string, number> }).bad ?? {}
  let list = (c.models ?? []).filter(m => !NOT_CHAT.test(m) && !((bad[m] ?? 0) > Date.now()))
  if (c.provider_id === 'openrouter' && plan === 'free') list = list.filter(m => m.endsWith(':free'))
  return list.map(id => ({ id, free: c.provider_id === 'openrouter' ? id.endsWith(':free') : plan === 'free', quality: quality(id) })).sort((a, b) => b.quality - a.quality || b.id.localeCompare(a.id, undefined, { numeric: true }))
}

/** Best candidates of one connection first; a model pinned by the owner leads for heavy work. */
export function pickModels(c: Conn, light: boolean): string[] {
  const list = modelCatalog(c).map(m => m.id)
  if (light) return list.sort((a, b) => quality(a) - quality(b)).filter(m => quality(m) >= 65).slice(0, 3)
  const top = list.slice(0, 4)
  return c.model && list.includes(c.model) ? [c.model, ...top.filter(m => m !== c.model)] : top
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
      method: 'POST', headers: headers(c.provider_id, key), signal: AbortSignal.timeout(50000),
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

const cooldown = new Map<string, number>()   // provider|model -> busy until (ms); per server instance
const NOT_AVAILABLE = /not found|does not exist|decommission|unsupported|no longer|deprecated|not supported|permission|access/i

/**
 * Automatic model choice with quality-based fallback.
 * Order: the AI the user addressed (if any) → paid keys by quality → free keys by quality.
 * If a model is busy, rate limited or fails, the next best one answers, so the user gets a reply whenever any AI works.
 */
async function markBad(owner: string, c: Conn, model: string, ms: number) {
  const bad = { ...((c.extra as { bad?: Record<string, number> }).bad ?? {}), [model]: Date.now() + ms }
  ;(c.extra as Record<string, unknown>).bad = bad
  await db.from('ai_connections').update({ extra: c.extra }).eq('user_id', owner).eq('provider_id', c.provider_id).then(() => undefined, () => undefined)
}

export async function ask(owner: string, agent: string, messages: Msg[], opts: { light?: boolean; tools?: Tool[]; all?: Conn[]; vision?: boolean } = {}) {
  const all = (opts.all ?? await connections(owner)).filter(c => c.extra.type !== 'mcp')
  if (!all.length) throw new Fail('Connect at least one AI provider in the AI Store first.', 400, 'no_provider')
  const own = agent === 'auto' ? undefined : all.find(c => mentionOf(c) === agent)
  type Cand = { c: Conn; model: string; paid: boolean; q: number; own: boolean }
  const cands: Cand[] = []
  for (const c of all) for (const model of (c === own ? pickModels(c, !!opts.light) : pickModels(c, !!opts.light).slice(0, 3))) cands.push({ c, model, paid: planOf(c) === 'paid' && !(c.provider_id === 'openrouter' && model.endsWith(':free')), q: quality(model), own: c === own })
  cands.sort((a, b) => Number(b.own) - Number(a.own)
    || (own ? 0 : Number(AGGREGATORS.has(a.c.provider_id)) - Number(AGGREGATORS.has(b.c.provider_id)))
    || (opts.light ? Number(a.paid) - Number(b.paid) || a.q - b.q : Number(b.paid) - Number(a.paid) || b.q - a.q))
  if (opts.vision) cands.sort((a, b) => Number(VISION.test(b.model)) - Number(VISION.test(a.model)))
  const now = Date.now()
  const ready = cands.filter(x => (cooldown.get(`${x.c.provider_id}|${x.model}`) ?? 0) < now)
  const order = [...ready, ...cands.filter(x => !ready.includes(x))]
  const deadline = now + 100_000
  let last = '', tried = 0
  for (const x of order) {
    if (Date.now() > deadline || tried >= 16) break
    tried++
    try {
      const text = await complete(owner, agent, x.c, x.model, messages, opts.tools ?? [])
      if (text.trim()) return { text, model: x.model, provider: x.c.provider_id, tried }
      last = `${x.model}: empty reply`
      cooldown.set(`${x.c.provider_id}|${x.model}`, Date.now() + 600_000)
      await markBad(owner, x.c, x.model, 6 * 3_600_000) // a model that answers with nothing is not usable for chat
    } catch (e) {
      last = (e as Error).message
      const gone = NOT_AVAILABLE.test(last)
      cooldown.set(`${x.c.provider_id}|${x.model}`, Date.now() + (gone ? 600_000 : 60_000))
      // Permanently broken for chat (removed, unsupported, or the API rejects the request shape): hide it for a day, so it also leaves the dropdown.
      if (/not found|does not exist|decommission|no longer|deprecated|not supported|unsupported|no endpoints|invalid model|model_not_found|not a valid model|: 400\b|: 404\b|: 422\b|provider returned error/i.test(last)) await markBad(owner, x.c, x.model, 86_400_000)
    }
  }
  throw new Fail(`Every connected AI is busy or unavailable right now (${tried} tried). Last error: ${last.slice(0, 200)}`, 503, 'all_busy')
}

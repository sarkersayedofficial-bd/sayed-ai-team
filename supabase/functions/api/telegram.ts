import { audit, db, Fail, must, open, rateLimit, toB64 } from './base.ts'
import { agentNames, runChat } from './agent.ts'
import { connections } from './providers.ts'
import { decide } from './push.ts'

export async function tg(tok: string, method: string, body: unknown) {
  const res = await fetch(`https://api.telegram.org/bot${tok}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const json = await res.json()
  if (!json.ok) throw new Fail(`Telegram error: ${json.description ?? 'request failed'}`, 502, 'telegram')
  return json.result
}
const secrets = async (owner: string) => must(await db.from('server_secrets').select('*').eq('user_id', owner).maybeSingle())
const say = (tok: string, chat: number, text: string) => tg(tok, 'sendMessage', { chat_id: chat, text: text.slice(0, 4000) })

export async function notify(owner: string, text: string) {
  const s = await secrets(owner)
  if (s?.telegram_enc && s.telegram_admin) await say(await open(s.telegram_enc), s.telegram_admin, text).catch(() => {})
}
export async function pushCard(owner: string, p: { id: string; repo: string; message: string; requested_by: string; mode: string; files: { path: string }[] }) {
  const s = await secrets(owner)
  if (!s?.telegram_enc || !s.telegram_admin) return
  await tg(await open(s.telegram_enc), 'sendMessage', {
    chat_id: s.telegram_admin,
    text: `Approval needed (GitHub push) from ${p.requested_by}\n${p.repo} (${p.mode})\n${p.message}\n${p.files.map(f => f.path).join('\n')}`.slice(0, 4000),
    reply_markup: { inline_keyboard: [[{ text: '✅ Approve', callback_data: `ok:${p.id}` }, { text: '❌ Reject', callback_data: `no:${p.id}` }]] },
  }).catch(() => {})
}

async function transcribe(owner: string, tok: string, fileId: string) {
  const file = await tg(tok, 'getFile', { file_id: fileId })
  if (file.file_size > 10_000_000) throw new Fail('The voice note is larger than 10 MB.')
  const audio = await (await fetch(`https://api.telegram.org/file/bot${tok}/${file.file_path}`)).arrayBuffer()
  const all = await connections(owner)
  const groq = all.find(c => c.provider_id === 'groq')
  if (groq) {
    const form = new FormData()
    form.append('file', new Blob([audio], { type: 'audio/ogg' }), 'voice.ogg')
    form.append('model', 'whisper-large-v3-turbo')
    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${await open(groq.enc_key)}` }, body: form })
    if (res.ok) return String((await res.json()).text)
  }
  const gemini = all.find(c => c.provider_id === 'gemini')
  const model = gemini?.models.filter(m => /flash/.test(m) && !/image|tts|audio|live|preview/.test(m)).sort().pop()
  if (gemini && model) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': await open(gemini.enc_key) },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Transcribe this audio. Output only the words spoken.' }, { inline_data: { mime_type: 'audio/ogg', data: toB64(new Uint8Array(audio)) } }] }] }),
    })
    if (res.ok) return String((await res.json()).candidates?.[0]?.content?.parts?.[0]?.text ?? '')
  }
  throw new Fail('To use voice notes, connect a Groq or Gemini key first.')
}

/** `secret` identifies the workspace; Telegram sends it in a header on every update. */
export async function webhook(secret: string, update: any) { // deno-lint-ignore no-explicit-any
  const s = must(await db.from('server_secrets').select('*').eq('telegram_secret', secret).maybeSingle())
  if (!s?.telegram_enc) return
  const owner = s.user_id as string
  const tok = await open(s.telegram_enc)

  // Replay protection: each update_id is processed once. Telegram retries on slow replies.
  if (typeof update.update_id === 'number') {
    const { error } = await db.from('telegram_updates').insert({ user_id: owner, update_id: update.update_id })
    if (error) { if (error.code === '23505') return; console.error('telegram replay check', error.message) }
    if (update.update_id % 50 === 0) await db.from('telegram_updates').delete().eq('user_id', owner).lt('received_at', new Date(Date.now() - 7 * 86400_000).toISOString())
  }
  try { await rateLimit(`tg:${owner}`, 40, 60, 'Telegram messages') } catch { return }

  const cb = update.callback_query
  if (cb) {
    if (cb.from.id !== Number(s.telegram_admin)) return void await tg(tok, 'answerCallbackQuery', { callback_query_id: cb.id, text: 'Only the linked admin can approve.' })
    const [action, id] = String(cb.data).split(':')
    let result: string
    try { result = await decide(owner, id, action === 'ok', { id: null, label: 'telegram-admin' }) } catch (e) { result = (e as Error).message }
    await tg(tok, 'answerCallbackQuery', { callback_query_id: cb.id })
    return void await say(tok, cb.message.chat.id, result)
  }

  const msg = update.message
  if (!msg) return
  const chat = msg.chat.id as number
  let text = String(msg.text ?? msg.caption ?? '')
  const link = text.match(/^\/(?:start|link)(?:@\w+)?\s+(\S+)/)
  if (link) {
    if (!s.link_code || link[1] !== s.link_code) return
    const chats = [...new Set([...(s.telegram_chats ?? []).map(Number), chat])]
    // The first private chat to use the code becomes the approver. Each code works once.
    must(await db.from('server_secrets').update({ telegram_chats: chats, link_code: null, ...(msg.chat.type === 'private' && !s.telegram_admin ? { telegram_admin: msg.from.id } : {}) }).eq('user_id', owner))
    return void await say(tok, chat, 'Linked ✅ Send a message now. To address another AI, start with /name (for example /gemini your question).')
  }
  if (!(s.telegram_chats ?? []).map(Number).includes(chat)) return

  try {
    if (msg.voice) { text = await transcribe(owner, tok, msg.voice.file_id); await say(tok, chat, `🎙 ${text}`) }
    if (!text) return
    const names = await agentNames(owner)
    const command = text.match(/^\/([a-z0-9_-]+)(@\w+)?/i)?.[1]?.toLowerCase()
    const isGroup = msg.chat.type !== 'private'
    if (isGroup && !(command && names.includes(command))) return
    const title = `Telegram ${msg.chat.title ?? msg.from.first_name ?? chat}`.slice(0, 100)
    let conv = must(await db.from('conversations').select('id').eq('user_id', owner).eq('kind', 'team').eq('title', title).limit(1).maybeSingle())
    conv ??= must(await db.from('conversations').insert({ user_id: owner, kind: 'team', title, created_by: owner }).select('id').single())
    const settings = must(await db.from('app_settings').select('default_agent').eq('user_id', owner).maybeSingle())
    const replies = await runChat(owner, conv!.id, { text: text.replace(/^(\/[\w-]+)@\w+/, '$1'), sender: msg.from.first_name ?? 'Telegram', trusted: msg.from.id === Number(s.telegram_admin), source: 'telegram', requestId: `tg:${update.update_id}`, agent: settings?.default_agent && names.includes(settings.default_agent) ? settings.default_agent : names[0] })
    for (const r of replies) await say(tok, chat, `${r.agent}:\n${r.text}`)
  } catch (e) { await say(tok, chat, (e as Error).message) }
}

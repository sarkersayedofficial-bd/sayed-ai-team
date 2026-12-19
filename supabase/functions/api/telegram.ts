import { audit, db, Fail, must, open, rateLimit, toB64 } from './base.ts'
import { telegramBlocked } from './connectors.ts'
import { agentNames, runChat } from './agent.ts'
import { connections } from './providers.ts'
import { decide } from './push.ts'
import { decideApproval } from './approvals.ts'

export async function tg(tok: string, method: string, body: unknown) {
  const res = await fetch(`https://api.telegram.org/bot${tok}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const json = await res.json()
  if (!json.ok) throw new Fail(`Telegram error: ${json.description ?? 'request failed'}`, 502, 'telegram')
  return json.result
}
const secrets = async (owner: string) => must(await db.from('server_secrets').select('*').eq('user_id', owner).maybeSingle())
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** Markdown from the AI -> the small HTML subset Telegram accepts. */
export function mdToTelegramHtml(md: string): string {
  const blocks: string[] = []
  const pretty = (x: string) => x.replace(/\\text\{([^}]*)\}/g, '$1').replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, '($1)/($2)').replace(/\\times/g, '×').replace(/\\cdot/g, '·').replace(/\\approx/g, '≈').replace(/\\pm/g, '±').replace(/\\(le|leq)\b/g, '≤').replace(/\\(ge|geq)\b/g, '≥').replace(/\\%/g, '%').replace(/\\[,;! ]/g, ' ').replace(/\\(left|right)/g, '').replace(/\\([a-zA-Z]+)/g, '$1').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()
  md = md.replace(/\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\((.+?)\\\)/g, (_m, a, b, c) => '`' + pretty(a ?? b ?? c) + '`')
  let t = md.replace(/```[\w+-]*\n?([\s\S]*?)```/g, (_m, code) => { blocks.push(`<pre><code>${esc(String(code).replace(/\n$/, ''))}</code></pre>`); return `\u0000${blocks.length - 1}\u0000` })
  const inline: string[] = []
  t = t.replace(/`([^`\n]+)`/g, (_m, c) => { inline.push(`<code>${esc(c)}</code>`); return `\u0001${inline.length - 1}\u0001` })
  t = esc(t)
    .replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, '$1<i>$2</i>')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
  return t.replace(/\u0001(\d+)\u0001/g, (_m, i) => inline[Number(i)]).replace(/\u0000(\d+)\u0000/g, (_m, i) => blocks[Number(i)])
}
const say = async (tok: string, chat: number, text: string) => {
  const parts = text.match(/[\s\S]{1,3500}(?=\n|$)|[\s\S]{1,3500}/g) ?? [text]
  for (const part of parts) {
    try { await tg(tok, 'sendMessage', { chat_id: chat, text: mdToTelegramHtml(part), parse_mode: 'HTML', disable_web_page_preview: true }) }
    catch { await tg(tok, 'sendMessage', { chat_id: chat, text: part }) }
  }
}
async function sendFile(tok: string, chat: number, name: string, bytes: Uint8Array) {
  const form = new FormData()
  form.append('chat_id', String(chat))
  form.append('document', new Blob([bytes]), name)
  const res = await fetch(`https://api.telegram.org/bot${tok}/sendDocument`, { method: 'POST', body: form })
  if (!res.ok) throw new Fail(`Telegram could not send the file ${name}.`, 502, 'telegram')
}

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

export async function approvalCard(owner: string, approvalId: string, text: string) {
  const s = await secrets(owner)
  if (!s?.telegram_enc || !s.telegram_admin) return
  await tg(await open(s.telegram_enc), 'sendMessage', { chat_id: s.telegram_admin, text: text.slice(0, 4000), reply_markup: { inline_keyboard: [[{ text: '✅ Allow', callback_data: `ap:ok:${approvalId}` }, { text: '❌ Reject', callback_data: `ap:no:${approvalId}` }]] } }).catch(() => {})
}

/** Saves a file sent in Telegram into the library so AIs can read it (images are shown to vision models). */
async function ingest(owner: string, tok: string, fileId: string, name: string, mime: string, convId: string) {
  const file = await tg(tok, 'getFile', { file_id: fileId })
  if ((file.file_size ?? 0) > 5_000_000) throw new Fail('That file is larger than 5 MB. Please send a smaller one.')
  const bytes = new Uint8Array(await (await fetch(`https://api.telegram.org/file/bot${tok}/${file.file_path}`)).arrayBuffer())
  const safe = name.replace(/[^\w.-]+/g, '_').slice(-120) || 'file'
  const path = `${owner}/telegram/${crypto.randomUUID()}-${safe}`
  const up = await db.storage.from('library').upload(path, bytes, { contentType: mime || 'application/octet-stream' })
  if (up.error) throw new Fail(`Could not save the file: ${up.error.message}`, 500)
  const row = must(await db.from('library_files').insert({ user_id: owner, conversation_id: convId, name: safe, mime, size_bytes: bytes.length, storage_path: path, source: 'upload', created_by: owner }).select('id').single())
  return row.id as string
}

export async function transcribeBytes(owner: string, audio: ArrayBuffer, mime = 'audio/ogg') {
  const all = await connections(owner)
  const groq = all.find(c => c.provider_id === 'groq')
  if (groq) {
    const form = new FormData()
    form.append('file', new Blob([audio], { type: mime }), 'voice.ogg')
    form.append('model', 'whisper-large-v3-turbo')
    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${await open(groq.enc_key)}` }, body: form })
    if (res.ok) return String((await res.json()).text)
  }
  const gemini = all.find(c => c.provider_id === 'gemini')
  const model = gemini?.models.filter(m => /flash/.test(m) && !/image|tts|audio|live|preview/.test(m)).sort().pop()
  if (gemini && model) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': await open(gemini.enc_key) },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'Transcribe this audio. Output only the words spoken.' }, { inline_data: { mime_type: mime, data: toB64(new Uint8Array(audio)) } }] }] }),
    })
    if (res.ok) return String((await res.json()).candidates?.[0]?.content?.parts?.[0]?.text ?? '')
  }
  throw new Fail('To use voice notes, connect a Groq or Gemini key first.')
}
async function transcribe(owner: string, tok: string, fileId: string) {
  const file = await tg(tok, 'getFile', { file_id: fileId })
  if (file.file_size > 10_000_000) throw new Fail('The voice note is larger than 10 MB.')
  return transcribeBytes(owner, await (await fetch(`https://api.telegram.org/file/bot${tok}/${file.file_path}`)).arrayBuffer())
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
    const parts = String(cb.data).split(':')
    let result: string
    try {
      result = parts[0] === 'ap' ? await decideApproval(owner, parts[2], parts[1] === 'ok', { id: null, label: 'telegram-admin' }) : await decide(owner, parts[1], parts[0] === 'ok', { id: null, label: 'telegram-admin' })
    } catch (e) { result = (e as Error).message }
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
    if (msg.voice || msg.audio) { text = await transcribe(owner, tok, (msg.voice ?? msg.audio).file_id); await say(tok, chat, `🎙 ${text}`) }
    const hasMedia = !!(msg.photo?.length || msg.document)
    if (!text && !hasMedia) return
    const names = await agentNames(owner)
    const command = text.match(/^\/([a-z0-9_-]+)(@\w+)?/i)?.[1]?.toLowerCase()
    const isGroup = msg.chat.type !== 'private'
    if (isGroup && !(command && names.includes(command))) return

    // Which conversation?  #abcde (or a reply to a bot message that shows #abcde) reopens that chat.
    // An active project keeps its own chat. Otherwise every message starts a NEW chat with its own short ID.
    if (/^@(close|leave|exit)\s+project/i.test(text)) {
      must(await db.from('server_secrets').update({ telegram_active_conv: null }).eq('user_id', owner))
      return void await say(tok, chat, 'Left the project. New messages now start new chats again.')
    }
    const wanted = text.match(/^(?:#|@chat\s+#?)([a-f0-9]{5})\b\s*/i) ?? String(msg.reply_to_message?.text ?? '').match(/#([a-f0-9]{5})\b/)
    let conv = null as { id: string; status: string; short_id: string } | null
    if (wanted) {
      conv = must(await db.from('conversations').select('id,status,short_id').eq('user_id', owner).eq('short_id', wanted[1].toLowerCase()).maybeSingle())
      if (!conv) return void await say(tok, chat, `I could not find chat #${wanted[1]}.`)
      if (text.startsWith(wanted[0])) text = text.slice(wanted[0].length)
    }
    const isCommand = /^@(new|create|pause|puse|stop|resume|continue|open|switch)?\s*projects?\b/i.test(text) || /^@(new|create|pause|puse|stop|resume|continue|open|switch)\s+project/i.test(text)
    if (!conv && s.telegram_active_conv && !isCommand) conv = must(await db.from('conversations').select('id,status,short_id').eq('id', s.telegram_active_conv).eq('user_id', owner).maybeSingle())
    if (!conv && isCommand) {
      conv = must(await db.from('conversations').select('id,status,short_id').eq('user_id', owner).eq('kind', 'team').eq('title', 'Telegram commands').limit(1).maybeSingle())
      conv ??= must(await db.from('conversations').insert({ user_id: owner, kind: 'team', title: 'Telegram commands', created_by: owner }).select('id,status,short_id').single())
    }
    conv ??= must(await db.from('conversations').insert({ user_id: owner, kind: 'team', title: (text.replace(/\s+/g, ' ').trim().slice(0, 48) || 'Telegram chat'), created_by: owner }).select('id,status,short_id').single())
    if (conv!.status === 'paused' && !isCommand) {
      return void await say(tok, chat, '⏸ This project is paused. Send @resume project <name> to continue, or @new project <name> to start another.')
    }

    // An AI the owner switched off for Telegram (Plugins → connectors) does not answer here.
    const blocked = (await telegramBlocked(owner)).filter(n => new RegExp(`(^|\\s)@${n}\\b`, 'i').test(text))
    if (blocked.length) return void await say(tok, chat, `@${blocked[0]} is switched off for Telegram. You can turn it back on in the web app under Plugins.`)

    const fileIds: string[] = []
    if (msg.photo?.length) { const best = msg.photo[msg.photo.length - 1]; fileIds.push(await ingest(owner, tok, best.file_id, `photo-${msg.message_id}.jpg`, 'image/jpeg', conv!.id)); text ||= 'Please look at this image and help me.' }
    if (msg.document) { fileIds.push(await ingest(owner, tok, msg.document.file_id, msg.document.file_name ?? 'file', msg.document.mime_type ?? 'application/octet-stream', conv!.id)); text ||= 'Please read this file and help me.' }

    const settings = must(await db.from('app_settings').select('default_agent').eq('user_id', owner).maybeSingle())
    const preferred = settings?.default_agent && names.includes(settings.default_agent) ? settings.default_agent : 'auto'
    await tg(tok, 'sendChatAction', { chat_id: chat, action: 'typing' }).catch(() => {})
    const replies = await runChat(owner, conv!.id, { text: text.replace(/^(\/[\w-]+)@\w+/, '$1'), fileIds, sender: msg.from.first_name ?? 'Telegram', trusted: msg.from.id === Number(s.telegram_admin), source: 'telegram', requestId: `tg:${update.update_id}`, agent: preferred })
    for (const [i, r] of replies.entries()) {
      const who = r as { agent: string; text: string; convId?: string; files?: { name: string; path: string }[] }
      if (who.convId) must(await db.from('server_secrets').update({ telegram_active_conv: who.convId }).eq('user_id', owner))
      await say(tok, chat, (who.agent === 'System' ? who.text : `*${who.agent}*\n${who.text.replace(/```file:[^\n]*\n[\s\S]*?```/g, '(file attached below)')}`) + (i === replies.length - 1 && who.agent !== 'System' ? `\n\n💬 Chat #${conv!.short_id}` : ''))
      for (const f of who.files ?? []) {
        const { data } = await db.storage.from('library').download(f.path)
        if (data) await sendFile(tok, chat, f.name, new Uint8Array(await data.arrayBuffer())).catch(() => {})
      }
    }
  } catch (e) {
    const m = (e as Error).message
    await say(tok, chat, /busy or unavailable/i.test(m) ? '⏳ All connected AIs are busy right now. Please try again in a minute.' : m)
  }
}

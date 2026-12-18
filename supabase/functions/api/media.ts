import { strToU8, zipSync } from 'npm:fflate@0.8.2'
import { Fail, open } from './base.ts'
import type { Conn } from './providers.ts'

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'

export const MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const

type Line = { text: string; style: 'h1' | 'h2' | 'p' | 'li' | 'code' }
/** Tiny markdown subset -> typed lines (headings, bullets, paragraphs, code). */
export function toLines(md: string): Line[] {
  const out: Line[] = []
  let code = false
  for (const raw of md.replace(/\r/g, '').split('\n')) {
    if (/^```/.test(raw)) { code = !code; continue }
    if (code) { out.push({ text: raw, style: 'code' }); continue }
    const clean = (t: string) => t.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1 ($2)')
    if (/^#\s/.test(raw)) out.push({ text: clean(raw.replace(/^#\s+/, '')), style: 'h1' })
    else if (/^#{2,6}\s/.test(raw)) out.push({ text: clean(raw.replace(/^#{2,6}\s+/, '')), style: 'h2' })
    else if (/^\s*[-*]\s+/.test(raw)) out.push({ text: '• ' + clean(raw.replace(/^\s*[-*]\s+/, '')), style: 'li' })
    else out.push({ text: clean(raw), style: 'p' })
  }
  return out
}

export function makeDocx(title: string, md: string): Uint8Array {
  const para = (l: Line) => {
    const rpr = l.style === 'h1' ? '<w:rPr><w:b/><w:sz w:val="40"/></w:rPr>' : l.style === 'h2' ? '<w:rPr><w:b/><w:sz w:val="30"/></w:rPr>' : l.style === 'code' ? '<w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/><w:sz w:val="20"/></w:rPr>' : ''
    return `<w:p><w:r>${rpr}<w:t xml:space="preserve">${xml(l.text)}</w:t></w:r></w:p>`
  }
  const lines = [...(title ? [{ text: title, style: 'h1' } as Line] : []), ...toLines(md)]
  return zipSync({
    '[Content_Types].xml': strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`),
    '_rels/.rels': strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`),
    'word/document.xml': strToU8(`${HEAD}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${lines.map(para).join('')}</w:body></w:document>`),
  })
}

const colName = (i: number) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s }
export function makeXlsx(sheet: string, rows: unknown[][]): Uint8Array {
  const body = rows.slice(0, 5000).map((r, ri) => `<row r="${ri + 1}">${(Array.isArray(r) ? r : [r]).slice(0, 100).map((v, ci) => {
    const ref = `${colName(ci)}${ri + 1}`
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`
    const s = String(v ?? '')
    if (s.startsWith('=')) return `<c r="${ref}"><f>${xml(s.slice(1))}</f></c>`
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(s)}</t></is></c>`
  }).join('')}</row>`).join('')
  return zipSync({
    '[Content_Types].xml': strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    '_rels/.rels': strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`${HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${xml(sheet.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1')}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(`${HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`),
  })
}

/** Dependency-free PDF (Helvetica). Latin characters only: other scripts are replaced with "?" — use DOCX for Bengali and similar. */
export function makePdf(title: string, md: string): Uint8Array {
  const W = 595, H = 842, M = 56
  const size = { h1: 20, h2: 15, p: 11, li: 11, code: 9.5 }
  const lines = [...(title ? [{ text: title, style: 'h1' } as Line] : []), ...toLines(md)]
  const pages: string[][] = [[]]
  let y = H - M
  const put = (text: string, font: 'F1' | 'F2' | 'F3', sz: number, x: number) => {
    const t = text.replace(/•/g, '\x95').replace(/[^\x20-\x7e\x95\xa0-\xff]/g, '?').replace(/([\\()])/g, '\\$1')
    pages[pages.length - 1].push(`BT /${font} ${sz} Tf ${x} ${y.toFixed(1)} Td (${t}) Tj ET`)
  }
  for (const l of lines) {
    const sz = size[l.style], font = l.style === 'h1' || l.style === 'h2' ? 'F2' : l.style === 'code' ? 'F3' : 'F1'
    const per = Math.max(10, Math.floor((W - 2 * M) / (sz * (l.style === 'code' ? 0.6 : 0.5))))
    const words = l.text.split(' ')
    const wrapped: string[] = []
    let cur = ''
    for (const w of words) { if ((cur + ' ' + w).trim().length > per && cur) { wrapped.push(cur); cur = w } else cur = (cur + ' ' + w).trim() }
    wrapped.push(cur)
    if (l.style === 'h1' || l.style === 'h2') y -= 6
    for (const w of wrapped) {
      if (y < M) { pages.push([]); y = H - M }
      put(w, font, sz, M + (l.style === 'li' ? 12 : 0))
      y -= sz * 1.45
    }
    if (l.style === 'p' && !l.text) y -= 2
  }
  const objs: string[] = []
  const n = pages.length
  objs.push('<< /Type /Catalog /Pages 2 0 R >>')
  objs.push(`<< /Type /Pages /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}] /Count ${n} >>`)
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>')
  pages.forEach((p, i) => {
    const stream = p.join('\n')
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${7 + i * 2} 0 R >>`)
    objs.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
  })
  let out = '%PDF-1.4\n'
  const offs: number[] = []
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  const bytes = new Uint8Array(out.length)
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255
  return bytes
}

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
/** Image generation through whichever connected provider supports it (Gemini or OpenAI). */
export async function generateImage(all: Conn[], prompt: string): Promise<{ bytes: Uint8Array; mime: string; provider: string }> {
  const gem = all.find(c => c.provider_id === 'gemini' && c.status !== 'error')
  const oai = all.find(c => c.provider_id === 'openai' && c.status !== 'error')
  const errors: string[] = []
  if (gem) {
    try {
      const key = await open(gem.enc_key)
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent', { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseModalities: ['IMAGE'] } }), signal: AbortSignal.timeout(60_000) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j?.error?.message ?? `HTTP ${r.status}`)
      const part = (j.candidates?.[0]?.content?.parts ?? []).find((p: { inlineData?: { data: string } }) => p.inlineData?.data)
      if (!part) throw new Error('no image returned')
      return { bytes: b64(part.inlineData.data), mime: part.inlineData.mimeType ?? 'image/png', provider: 'gemini' }
    } catch (e) { errors.push(`Gemini: ${(e as Error).message.slice(0, 160)}`) }
  }
  if (oai) {
    try {
      const key = await open(oai.enc_key)
      const r = await fetch('https://api.openai.com/v1/images/generations', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ model: 'gpt-image-1', prompt, size: '1024x1024' }), signal: AbortSignal.timeout(90_000) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j?.error?.message ?? `HTTP ${r.status}`)
      if (!j.data?.[0]?.b64_json) throw new Error('no image returned')
      return { bytes: b64(j.data[0].b64_json), mime: 'image/png', provider: 'openai' }
    } catch (e) { errors.push(`OpenAI: ${(e as Error).message.slice(0, 160)}`) }
  }
  throw new Fail(errors.length ? `Image generation failed (${errors.join('; ')}). Free Gemini keys may not include image generation.` : 'To create images, connect a Gemini or OpenAI key in the AI Store.', 400, 'no_image_provider')
}

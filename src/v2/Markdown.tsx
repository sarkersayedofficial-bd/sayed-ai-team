import { Fragment, type ReactNode } from 'react'

/** Small XSS-safe markdown renderer (no dangerouslySetInnerHTML): paragraphs, headings, lists, tables, code, bold, italic, links. */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\n]+\*)|(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g
  let last = 0, m: RegExpExecArray | null, i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const t = m[0], k = `${key}-${i++}`
    if (m[1]) out.push(<code key={k}>{t.slice(1, -1)}</code>)
    else if (m[2]) out.push(<strong key={k}>{t.slice(2, -2)}</strong>)
    else if (m[3]) out.push(<em key={k}>{t.slice(1, -1)}</em>)
    else { const l = t.match(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/)!; out.push(<a key={k} href={l[2]} target="_blank" rel="noopener noreferrer">{l[1]}</a>) }
    last = m.index + t.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n')
  const nodes: ReactNode[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const k = `b${i}`
    if (/^```/.test(line)) {
      const code: string[] = []
      i++
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++])
      i++
      nodes.push(<pre key={k}><code>{code.join('\n')}</code></pre>)
    } else if (/^>\s?/.test(line)) {
      const q: string[] = []
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''))
      nodes.push(<blockquote key={k}>{q.map((t, j) => <Fragment key={j}>{j > 0 && <br/>}{inline(t, `${k}-${j}`)}</Fragment>)}</blockquote>)
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      nodes.push(<hr key={k}/>); i++
    } else if (/^#{1,6}\s/.test(line)) {
      nodes.push(<p key={k}><strong>{inline(line.replace(/^#{1,6}\s+/, ''), k)}</strong></p>); i++
    } else if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ''))
      nodes.push(<ul key={k}>{items.map((t, j) => <li key={j}>{inline(t, `${k}-${j}`)}</li>)}</ul>)
    } else if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ''))
      nodes.push(<ol key={k}>{items.map((t, j) => <li key={j}>{inline(t, `${k}-${j}`)}</li>)}</ol>)
    } else if (/^\|.+\|\s*$/.test(line)) {
      const rows: string[][] = []
      while (i < lines.length && /^\|.+\|\s*$/.test(lines[i])) {
        if (!/^\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i].trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()))
        i++
      }
      nodes.push(<div className="md-table" key={k}><table><thead><tr>{rows[0]?.map((c, j) => <th key={j}>{inline(c, `${k}h${j}`)}</th>)}</tr></thead><tbody>{rows.slice(1).map((r, a) => <tr key={a}>{r.map((c, j) => <td key={j}>{inline(c, `${k}${a}${j}`)}</td>)}</tr>)}</tbody></table></div>)
    } else if (!line.trim()) { i++ } else {
      const para: string[] = []
      while (i < lines.length && lines[i].trim() && !/^(```|>\s?|#{1,6}\s|\s*[-*]\s+|\s*\d+[.)]\s+|\|.+\|)/.test(lines[i])) para.push(lines[i++])
      nodes.push(<p key={k}>{para.map((t, j) => <Fragment key={j}>{j > 0 && <br/>}{inline(t, `${k}-${j}`)}</Fragment>)}</p>)
    }
  }
  return <div className="md">{nodes}</div>
}

import { Fragment, useState, type ReactNode } from 'react'

interface MarkdownBodyProps {
  content: string
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = []
  // Matches: ![alt](url), [label](url), `code`, **bold**, *italic*
  const tokenRe = /!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let idx = 0

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    const key = `${keyPrefix}_${idx++}`
    if (match[2]) {
      const alt = match[1] || 'image'
      const url = match[2]
      if (/\.(mp3|wav|ogg|m4a)(\?|$)/i.test(url)) {
        nodes.push(<audio key={key} className="md-audio" controls src={url} />)
      } else if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) {
        nodes.push(<video key={key} className="md-video" controls src={url} />)
      } else {
        nodes.push(<img key={key} className="md-img" src={url} alt={alt} loading="lazy" />)
      }
    } else if (match[3] && match[4]) {
      nodes.push(
        <a key={key} className="md-link" href={match[4]} target="_blank" rel="noreferrer">
          {match[3]}
        </a>
      )
    } else if (match[5]) {
      nodes.push(<code key={key} className="md-inline-code">{match[5]}</code>)
    } else if (match[6]) {
      nodes.push(<strong key={key}>{match[6]}</strong>)
    } else if (match[7]) {
      nodes.push(<em key={key}>{match[7]}</em>)
    }
    lastIndex = tokenRe.lastIndex
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex))
  }
  return nodes
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)
  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    })
  }
  return (
    <div className="md-code-wrap">
      <div className="md-code-head">
        <span>{lang || 'text'}</span>
        <button className="md-copy-btn" onClick={handleCopy} type="button">
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre className="md-pre">
        <code>{code}</code>
      </pre>
    </div>
  )
}

export function MarkdownBody({ content }: MarkdownBodyProps) {
  if (!content) return null
  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0
  let bIdx = 0

  while (i < lines.length) {
    const line = lines[i]

    // Fenced code block
    const fence = line.match(/^```([\w-]*)\s*$/)
    if (fence) {
      const lang = fence[1] || ''
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i])
        i++
      }
      if (i < lines.length) i++
      blocks.push(<CodeBlock key={`b_${bIdx++}`} lang={lang} code={codeLines.join('\n')} />)
      continue
    }

    // Blank line
    if (!line.trim()) {
      i++
      continue
    }

    // Heading
    const heading = line.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      const level = heading[1].length
      const body = renderInline(heading[2], `h_${bIdx}`)
      if (level === 1) blocks.push(<h2 key={`b_${bIdx++}`} className="md-h1">{body}</h2>)
      else if (level === 2) blocks.push(<h3 key={`b_${bIdx++}`} className="md-h2">{body}</h3>)
      else blocks.push(<h4 key={`b_${bIdx++}`} className="md-h3">{body}</h4>)
      i++
      continue
    }

    // Table (header | separator | rows)
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])) {
      const parseRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map(cell => cell.trim())
      const headers = parseRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(parseRow(lines[i]))
        i++
      }
      blocks.push(
        <div key={`b_${bIdx++}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi}>{renderInline(h, `th_${bIdx}_${hi}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci}>{renderInline(r[ci] ?? '', `td_${bIdx}_${ri}_${ci}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      continue
    }

    // Blockquote
    if (line.startsWith('>')) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i].startsWith('>')) {
        quoteLines.push(lines[i].replace(/^>\s?/, ''))
        i++
      }
      blocks.push(
        <blockquote key={`b_${bIdx++}`} className="md-quote">
          {quoteLines.map((ql, qi) => (
            <p key={qi}>{renderInline(ql, `q_${bIdx}_${qi}`)}</p>
          ))}
        </blockquote>
      )
      continue
    }

    // Unordered list
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ''))
        i++
      }
      blocks.push(
        <ul key={`b_${bIdx++}`} className="md-list">
          {items.map((it, li) => (
            <li key={li}>{renderInline(it, `ul_${bIdx}_${li}`)}</li>
          ))}
        </ul>
      )
      continue
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
        i++
      }
      blocks.push(
        <ol key={`b_${bIdx++}`} className="md-list md-ol">
          {items.map((it, li) => (
            <li key={li}>{renderInline(it, `ol_${bIdx}_${li}`)}</li>
          ))}
        </ol>
      )
      continue
    }

    // Paragraph (collect contiguous plain lines)
    const paraLines: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].startsWith('```') &&
      !lines[i].startsWith('>') &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i])
      i++
    }
    blocks.push(
      <p key={`b_${bIdx++}`} className="md-p">
        {paraLines.map((pl, pi) => (
          <Fragment key={pi}>
            {pi > 0 && <br />}
            {renderInline(pl, `p_${bIdx}_${pi}`)}
          </Fragment>
        ))}
      </p>
    )
  }

  return <div className="md-root">{blocks}</div>
}

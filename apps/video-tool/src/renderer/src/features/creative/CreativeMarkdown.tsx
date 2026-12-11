import { Fragment, type ReactNode } from 'react'
import { marked, type Token, type Tokens } from 'marked'

/** Render Markdown as React nodes. HTML, images and executable URLs never enter
 * the document; a model answer cannot add an application action or script. */
export function CreativeMarkdown({ text }: Readonly<{ text: string }>) {
  return <div className="creative-markdown">{blocks(marked.lexer(text, { gfm: true }))}</div>
}

function inline(tokens: readonly Token[] | undefined, fallback = ''): ReactNode {
  if (!tokens) return fallback
  return tokens.map((token, index) => {
    const key = `${token.type}:${index}`
    const value = token as Token & { text?: string; tokens?: Token[]; href?: string }
    switch (token.type) {
      case 'strong': return <strong key={key}>{inline(value.tokens, value.text)}</strong>
      case 'em': return <em key={key}>{inline(value.tokens, value.text)}</em>
      case 'del': return <del key={key}>{inline(value.tokens, value.text)}</del>
      case 'codespan': return <code key={key}>{value.text}</code>
      case 'br': return <br key={key} />
      case 'link': return <span key={key} title={/^https?:\/\//i.test(value.href ?? '') ? value.href : undefined}>{inline(value.tokens, value.text)}</span>
      case 'image': return <span key={key}>{value.text}</span>
      default: return <Fragment key={key}>{value.tokens ? inline(value.tokens) : value.text ?? token.raw}</Fragment>
    }
  })
}

function blocks(tokens: readonly Token[]): ReactNode {
  return tokens.map((token, index) => {
    const key = `${token.type}:${index}`
    switch (token.type) {
      case 'space': return null
      case 'heading': {
        const value = token as Tokens.Heading
        const content = inline(value.tokens, value.text)
        return value.depth <= 2 ? <h3 key={key}>{content}</h3> : <h4 key={key}>{content}</h4>
      }
      case 'paragraph': case 'text': {
        const value = token as Tokens.Paragraph
        return <p key={key}>{inline(value.tokens, value.text)}</p>
      }
      case 'code': return <pre key={key}><code>{(token as Tokens.Code).text}</code></pre>
      case 'blockquote': return <blockquote key={key}>{blocks((token as Tokens.Blockquote).tokens)}</blockquote>
      case 'list': {
        const value = token as Tokens.List
        const items = value.items.map((item, row) => <li key={row}>{blocks(item.tokens)}</li>)
        return value.ordered ? <ol key={key} start={typeof value.start === 'number' ? value.start : undefined}>{items}</ol> : <ul key={key}>{items}</ul>
      }
      case 'table': {
        const value = token as Tokens.Table
        return <div className="creative-table-scroll" key={key}><table><thead><tr>{value.header.map((cell, column) => <th key={column}>{inline(cell.tokens, cell.text)}</th>)}</tr></thead><tbody>{value.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, column) => <td key={column}>{inline(cell.tokens, cell.text)}</td>)}</tr>)}</tbody></table></div>
      }
      case 'hr': return <hr key={key} />
      default: return <p key={key}>{token.raw}</p>
    }
  })
}

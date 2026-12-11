import { marked, type Token, type Tokens } from 'marked'

/** Parse structure without rendering HTML, evaluating content, or loading linked resources. */
export function storyboardPlainText(source: string): string {
  const inline = (tokens: readonly Token[] | undefined): string => (tokens ?? []).map(render).join('')
  // Separators belong to the Markdown structure. Never normalize the rendered
  // string: code blocks may contain meaningful blank lines or trailing spaces.
  const blocks = (tokens: readonly Token[]): string => tokens.filter(token => token.type !== 'space').map(render).filter(Boolean).join('\n\n')
  function render(token: Token): string {
    switch (token.type) {
      case 'space': return ''
      case 'heading': case 'paragraph': return inline(token.tokens).trimEnd()
      case 'text': return token.tokens ? inline(token.tokens) : token.text
      case 'strong': case 'em': case 'del': case 'link': return inline(token.tokens)
      case 'image': return token.text
      case 'codespan': return token.text
      case 'code': return token.text
      case 'br': return '\n'
      case 'hr': return ''
      case 'blockquote': return blocks(token.tokens ?? [])
      case 'list': return (token as Tokens.List).items.map(item => blocks(item.tokens)).join('\n')
      case 'table': return [(token as Tokens.Table).header, ...(token as Tokens.Table).rows].map(row => row.map(cell => inline(cell.tokens)).join('\t')).join('\n')
      // Preserve literal HTML as text. No DOM insertion or remote media requests.
      case 'html': return token.text
      case 'escape': return token.text
      default: return 'text' in token && typeof token.text === 'string' ? token.text : token.raw
    }
  }
  return blocks(marked.lexer(source, { gfm: true }))
}

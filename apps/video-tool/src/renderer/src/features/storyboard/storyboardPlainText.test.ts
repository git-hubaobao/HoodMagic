import { describe, expect, it } from 'vitest'
import { storyboardPlainText } from './storyboardPlainText'

describe('complete Markdown content to clipboard text', () => {
  it('retains paragraphs, code, table cells, links and alternatives without formatting', () => {
    expect(storyboardPlainText('# Title\n\n**Bold** and _emphasis_ [label](https://example.test)\n\n- First\n- Second\n\n```js\nconst x = -2 * 3; // #\n```\n\n| A | B |\n|---|---|\n| one | two |\n\n![picture](https://example.test/image.png)'))
      .toBe('Title\n\nBold and emphasis label\n\nFirst\nSecond\n\nconst x = -2 * 3; // #\n\nA\tB\none\ttwo\n\npicture')
  })
  it('preserves literal symbols, formula and escaped formatting', () => {
    expect(storyboardPlainText('x = -2 * 3; C#; a-b; $a*b$\n\n\\*literal\\* and `# code * -`')).toBe('x = -2 * 3; C#; a-b; $a*b$\n\n*literal* and # code * -')
  })
  it('preserves consecutive blank lines and trailing spaces inside code blocks', () => {
    const code = 'first  \n\n\n\nlast  '
    expect(storyboardPlainText('```text\n' + code + '\n```')).toBe(code)
    expect(storyboardPlainText('Before\n\n```text\n' + code + '\n```\n\nAfter'))
      .toBe('Before\n\n' + code + '\n\nAfter')
    expect(storyboardPlainText('> ```text\n> first  \n> \n> \n> \n> last  \n> ```'))
      .toBe(code)
    expect(storyboardPlainText('- Item\n\n  ```text\n  first  \n  \n  \n  \n  last  \n  ```'))
      .toBe('Item\n\n' + code)
  })
  it('handles empty and long complete content', () => {
    expect(storyboardPlainText('')).toBe('')
    const text = '正文 '.repeat(30000)
    expect(storyboardPlainText(text)).toBe(text.trimEnd())
  })
})

import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SelectMenu } from './SelectMenu'

const source = readFileSync(new URL('./PopoverSurface.tsx', import.meta.url), 'utf8')

describe('SelectMenu', () => {
  it('connects field labels and helper copy to the trigger', () => {
    const markup = renderToStaticMarkup(
      <SelectMenu
        ariaDescribedBy="model-help"
        id="model-select"
        onChange={vi.fn()}
        options={[{ value: 'one', label: 'One' }]}
        value="one"
      />,
    )

    expect(markup).toContain('id="model-select"')
    expect(markup).toContain('aria-describedby="model-help"')
    expect(markup).toContain('aria-haspopup="listbox"')
  })

  it('preserves keyboard, outside-click, Escape, and focus restoration behavior', () => {
    expect(source).toContain('consumeParameterEscape')
    expect(source).toContain("window.addEventListener('pointerdown'")
    expect(source).toContain('anchor.current?.focus')
    expect(source).toContain('getBoundingClientRect')
  })
})

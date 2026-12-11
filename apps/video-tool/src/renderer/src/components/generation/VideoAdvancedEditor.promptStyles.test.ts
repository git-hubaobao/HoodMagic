import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const editorStyles = readFileSync(new URL('./video-annotation-editor.css', import.meta.url), 'utf8')
const interactionStyles = readFileSync(new URL('../../styles/base/interaction.css', import.meta.url), 'utf8')

// CSS ownership regression, not a claim of Chromium computed-style validation.
describe('video editing prompt focus-style contract', () => {
  it('defines one transparent content surface for normal, hover, focus, focus-visible and parent focus-within', () => {
    const contentRule = editorStyles.match(/([^{}]*\.video-advanced-editor__dock textarea\[data-focus-surface="content"\][^{}]*)\{([^{}]+)\}/)
    expect(contentRule).not.toBeNull()
    if (!contentRule) throw Error('The content prompt must have an owned stable-surface rule')
    const [, selectors, declarations] = contentRule
    for (const state of [':hover', ':focus', ':focus-visible', ':focus-within']) expect(selectors).toContain(state)
    expect(declarations).toMatch(/background:\s*transparent/)
    expect(declarations).not.toMatch(/field-focus-bg|focus-bg|selection-bg/)
    expect(editorStyles).not.toMatch(/textarea:focus-visible\s*\{[^}]*field-focus-bg/)
  })

  it('keeps all text-field focus surfaces stable while retaining native caret, label feedback and true tool selection', () => {
    expect(interactionStyles).toContain('caret-color: var(--text-primary)')
    expect(interactionStyles).toMatch(/\.text-input-label:focus-within\s*>\s*\.text-input-label__text\s*\{[^}]*color:\s*var\(--text-primary\)/)
    expect(interactionStyles).not.toMatch(/:is\(input, textarea[^{]*:focus[^{]*\{[^}]*background:/)
    expect(interactionStyles).not.toContain('background: var(--field-focus-bg)')
    expect(editorStyles).toMatch(/\[aria-pressed="true"\][^{]*\{[^}]*var\(--selection-bg\)/)
    expect(interactionStyles).not.toContain('::selection')
    expect(editorStyles).not.toContain('::selection')
  })
})

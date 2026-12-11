import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CreativeAssistantDock } from './CreativeAssistantDock'

function markup(mode: 'page' | 'dock' | 'hidden') {
  return renderToStaticMarkup(
    <CreativeAssistantDock id="assistant" mode={mode} language="en" onClose={() => {}} onOpenPage={() => {}}>
      <textarea defaultValue="Draft in the same conversation" />
    </CreativeAssistantDock>,
  )
}

describe('creative assistant dock presentation', () => {
  it('keeps a single assistant child in every presentation, including when closed', () => {
    for (const mode of ['page', 'dock', 'hidden'] as const) {
      expect(markup(mode)).toContain(`data-mode="${mode}"`)
      expect(markup(mode).match(/<textarea\b/g)).toHaveLength(1)
      expect(markup(mode)).toContain('Draft in the same conversation')
    }
  })

  it('makes only the closed presentation inert and gives docked users both exits', () => {
    expect(markup('hidden')).toMatch(/<div[^>]+hidden=""[^>]+inert=""/)
    expect(markup('dock')).not.toContain('inert=')
    expect(markup('dock')).toContain('Full conversation')
    expect(markup('dock')).toContain('Close assistant')
    expect(markup('page')).not.toContain('Close assistant')
  })
})

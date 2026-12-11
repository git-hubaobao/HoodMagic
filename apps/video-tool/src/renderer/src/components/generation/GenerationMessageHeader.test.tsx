import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GenerationMessageHeader } from './GenerationMessageHeader'

describe('GenerationMessageHeader', () => {
  it('keeps prompt then bounded metadata in reading order without redundant time or details', () => {
    const markup = renderToStaticMarkup(
      <GenerationMessageHeader
        prompt="Small prompt"
        language="en"
        metadata={['Friendly model', '5s', '9:16', '720p', 'redundant']}
      />,
    )
    expect(markup.indexOf('Small prompt')).toBeLessThan(markup.indexOf('Friendly model'))
    expect(markup).toContain('720p')
    expect(markup).not.toContain('redundant')
    expect(markup).not.toContain('<details')
    expect(markup).not.toContain('<time')
    expect(markup).not.toContain('Expand prompt')
  })

  it('keeps important status visible independently from the compact summary', () => {
    const markup = renderToStaticMarkup(
      <GenerationMessageHeader
        prompt="Pending"
        language="en"
        metadata={['Model']}
        status={<span>Acceptance unknown</span>}
      />,
    )
    expect(markup).toContain('aria-live="polite"')
    expect(markup).toContain('Acceptance unknown')
  })
})

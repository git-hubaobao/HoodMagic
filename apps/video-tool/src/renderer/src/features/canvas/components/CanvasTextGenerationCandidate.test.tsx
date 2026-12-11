import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CanvasTextGenerationCandidate } from './CanvasTextGenerationCandidate'

describe('CanvasTextGenerationCandidate', () => {
  it('shows a compact selectable result without candidate insertion commands or instructional copy', () => {
    const markup = renderToStaticMarkup(
      <CanvasTextGenerationCandidate activeText="A durable generated result" language="en" />,
    )

    expect(markup).toContain('A durable generated result')
    expect(markup).not.toContain('Apply to node')
    expect(markup).not.toContain('Insert at cursor')
    expect(markup).not.toContain('Replace selection')
    expect(markup).not.toContain('Double-click to insert')
  })
})

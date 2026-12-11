import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { CanvasNodeStateList } from './CanvasNodeStateBadge'
import { resolveCanvasOperationalStates } from './canvasNodeState'

describe('Canvas node operational state contract', () => {
  it('uses one deterministic priority order without duplicate states', () => {
    expect(
      resolveCanvasOperationalStates({
        offline: true,
        stale: true,
        unconfigured: true,
        missing: true,
      }),
    ).toEqual(['missing', 'unconfigured', 'stale', 'offline'])
  })

  it('renders localized, accessible badges with stable state attributes', () => {
    const markup = renderToStaticMarkup(
      <CanvasNodeStateList flags={{ missing: true, offline: true, stale: true, unconfigured: true }} language="en" />,
    )

    expect(markup).toContain('data-canvas-state="missing"')
    expect(markup).toContain('data-canvas-state="unconfigured"')
    expect(markup).toContain('data-canvas-state="stale"')
    expect(markup).toContain('data-canvas-state="offline"')
    expect(markup).toContain('<output')
    expect(markup).toContain('Missing')
    expect(markup).toContain('Unconfigured')
    expect(markup).toContain('Stale')
    expect(markup).toContain('Offline')
  })
})

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { WorkflowNodeGenerationStatus } from './WorkflowNodeControls'

describe('WorkflowNodeGenerationStatus', () => {
  it('renders Main-projected percentage progress with its default centered presentation and no timer-derived state', () => {
    const markup = renderToStaticMarkup(
      <WorkflowNodeGenerationStatus
        active={true}
        label="Generating"
        progress={{
          percent: 67,
          phase: 'running',
          source: 'provider',
          providerPercent: 54,
          updatedAt: '2026-08-11T00:00:00.000Z',
        }}
      />,
    )

    expect(markup).toContain('data-generation-progress-ring="true"')
    expect(markup).toContain('data-generation-progress-placement="center"')
    expect(markup).toContain('67%')
    expect(markup).toContain('aria-label="Generating: 67%"')
    expect(markup).toContain('aria-valuenow="67"')
    expect(markup).not.toContain('Generating</span>')
  })

  it('renders the compact corner presentation requested by an image editor', () => {
    const markup = renderToStaticMarkup(
      <WorkflowNodeGenerationStatus
        active={true}
        label="Generating"
        placement="image-editor-corner"
        progress={{
          percent: 67,
          phase: 'running',
          source: 'provider',
          providerPercent: 54,
          updatedAt: '2026-08-28T00:00:00.000Z',
        }}
      />,
    )

    expect(markup).toContain('data-generation-progress-placement="image-editor-corner"')
    expect(markup).toContain('aria-valuenow="67"')
  })
})

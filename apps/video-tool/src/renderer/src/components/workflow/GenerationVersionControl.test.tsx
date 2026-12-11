import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const mediaPresentationSource = readFileSync(new URL('./WorkflowNodeMediaPresentation.tsx', import.meta.url), 'utf8')

describe('compact generation version control', () => {
  it('is a reusable icon control with a successful provider-version count and no Renderer-local version state', () => {
    expect(mediaPresentationSource).toContain('GenerationVersionControl')
    expect(mediaPresentationSource).toContain('data-generation-versions-trigger')
    expect(mediaPresentationSource).toContain('History')
    expect(mediaPresentationSource).toContain('availableSuccessfulGenerationVersions')
    expect(mediaPresentationSource).toContain('onOpenGenerationVersions')
    const versionControlSource = mediaPresentationSource.slice(
      mediaPresentationSource.indexOf('export const GenerationVersionControl'),
      mediaPresentationSource.indexOf('export const UnifiedNodeHandles'),
    )
    expect(versionControlSource).not.toContain('actions.onOpenNodeDetails?.(nodeId)')
    expect(mediaPresentationSource).not.toMatch(/useState\([^)]*versions/iu)
  })
})

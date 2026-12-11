import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { describe, expect, it } from 'vitest'

import { generationArtifactFileActionId } from './generationArtifactFileActions'

const artifact = (overrides: Partial<GenerationArtifact> = {}): GenerationArtifact =>
  ({
    id: 'artifact-v2',
    runId: 'run-v2',
    workflowId: 'workflow-v2',
    nodeId: 'node-v2',
    mediaKind: 'image',
    role: 'output',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/legacy-image' },
    contentIdentity: `sha256:${'a'.repeat(64)}`,
    metadata: { legacyArtifactId: 'legacy-image' },
    createdAt: '2026-07-29T00:00:00.000Z',
    ...overrides,
  }) as GenerationArtifact

describe('generationArtifactFileActionId', () => {
  it('routes V2 images through their managed legacy image artifact identity', () => {
    expect(generationArtifactFileActionId(artifact())).toBe('legacy-image')
  })

  it('routes V2 audio through its managed generation artifact identity', () => {
    expect(
      generationArtifactFileActionId(
        artifact({
          id: 'audio-artifact',
          mediaKind: 'audio',
          locator: { kind: 'controlled_local', url: 'hoodmagic-audio://artifact/audio-artifact' },
          metadata: {},
        }),
      ),
    ).toBe('audio-artifact')
  })

  it.each([
    ['missing artifact', { availability: 'missing' }],
    ['remote image', { locator: { kind: 'remote_reference', url: 'https://cdn.example/image.png' } }],
    ['image without managed identity', { metadata: {} }],
    ['video artifact', { mediaKind: 'video', metadata: {} }],
  ] satisfies readonly (readonly [string, Partial<GenerationArtifact>])[])(
    'does not expose file actions for %s',
    (_label, overrides) => {
      expect(generationArtifactFileActionId(artifact(overrides))).toBeUndefined()
    },
  )
})

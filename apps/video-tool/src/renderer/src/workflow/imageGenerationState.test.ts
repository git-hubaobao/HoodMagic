import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { WorkflowDocument, WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import type { ImageGenerationNodeViewDto } from '../../../shared/video'
import {
  generationImageArtifactEditSource,
  hasAvailableV2ImageSelection,
  isImageV2GraphGenerationEligible,
  legacyImageArtifactEditSource,
  requireImageSelectionRevision,
  resolveGenerationImageArtifactPreview,
} from './imageGenerationState'

const imageNode: WorkflowImageGenerationNode = {
  id: 'image-1',
  type: 'image_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Image',
    prompt: 'A mountain',
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 2,
  },
}

const workflow = {
  id: 'workflow-1',
  revision: 4,
  nodes: [imageNode],
  edges: [],
} as unknown as WorkflowDocument

const view: ImageGenerationNodeViewDto = {
  runtimeV2Enabled: true,
  runs: [],
  artifacts: [],
  selection: {
    id: 'selection-1',
    workflowId: workflow.id,
    nodeId: imageNode.id,
    policy: 'auto_latest_success',
    availability: 'none',
    revision: 3,
    hasNewerVersion: false,
    updatedAt: '2026-07-28T00:00:00.000Z',
  },
}
const selection = view.selection
if (!selection) throw new Error('Expected the fixture to include a generation selection.')

const artifact = (locator: GenerationArtifact['locator']): GenerationArtifact =>
  ({
    id: 'artifact-1',
    runId: 'run-1',
    workflowId: workflow.id,
    nodeId: imageNode.id,
    mediaKind: 'image',
    role: 'primary',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator,
    contentIdentity: 'sha256:abc',
    metadata: {},
    createdAt: '2026-07-28T00:00:00.000Z',
  }) satisfies GenerationArtifact

const contentHash = '4b6f16f22e3f0abdd40aa3fe26b7402e56f4296f7e0ab71d5699a4bfcc75e442'

const legacyArtifact = (overrides: Partial<ImageArtifactPublicDto> = {}): ImageArtifactPublicDto => ({
  id: 'legacy-artifact-1',
  taskId: 'legacy-task-1',
  outputId: 'legacy-output-1',
  outputIndex: 0,
  fileUrl: 'hoodmagic-image://artifact/legacy-artifact-1',
  mimeType: 'image/png',
  sizeBytes: 128,
  source: 'provider_url',
  contentHash,
  contentIdentity: `sha256:${contentHash}`,
  promotions: [],
  createdAt: '2026-07-28T00:00:00.000Z',
  ...overrides,
})

describe('image artifact edit sources', () => {
  it('creates an immutable legacy artifact binding only for a verified content hash', () => {
    const source = legacyImageArtifactEditSource(legacyArtifact())

    expect(source).toEqual({
      kind: 'binding',
      binding: {
        kind: 'legacy_artifact',
        legacyArtifactId: 'legacy-artifact-1',
        contentIdentity: `sha256:${contentHash}`,
        contentHash,
      },
    })
    expect(Object.isFrozen(source)).toBe(true)
    expect(Object.isFrozen(source?.kind === 'binding' ? source.binding : undefined)).toBe(true)
    expect(legacyImageArtifactEditSource(legacyArtifact({ contentHash: 'not-a-sha256' }))).toBeUndefined()
    expect(legacyImageArtifactEditSource(undefined)).toBeUndefined()
  })

  it('creates an immutable V2 binding only for an available image with a verified content hash', () => {
    const availableImage = {
      ...artifact({ kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-1' }),
      metadata: { contentHash },
    } satisfies GenerationArtifact
    const source = generationImageArtifactEditSource(availableImage)

    expect(source).toEqual({
      kind: 'binding',
      binding: {
        kind: 'generation_artifact',
        artifactId: 'artifact-1',
        runId: 'run-1',
        contentIdentity: 'sha256:abc',
        contentHash,
      },
    })
    expect(Object.isFrozen(source)).toBe(true)
    expect(Object.isFrozen(source?.kind === 'binding' ? source.binding : undefined)).toBe(true)
    expect(generationImageArtifactEditSource({ ...availableImage, availability: 'missing' })).toBeUndefined()
    expect(generationImageArtifactEditSource({ ...availableImage, mediaKind: 'audio' })).toBeUndefined()
    expect(
      generationImageArtifactEditSource({ ...availableImage, metadata: { contentHash: 'not-a-sha256' } }),
    ).toBeUndefined()
    expect(generationImageArtifactEditSource(undefined)).toBeUndefined()
  })
})

describe('isImageV2GraphGenerationEligible', () => {
  it('routes all standard graph image runs through V2 while honoring the rollback gate', () => {
    expect(isImageV2GraphGenerationEligible(workflow, imageNode.id, view)).toBe(true)
    expect(isImageV2GraphGenerationEligible(workflow, imageNode.id, undefined)).toBe(true)
    expect(isImageV2GraphGenerationEligible(workflow, imageNode.id, { ...view, runtimeV2Enabled: false })).toBe(false)
    expect(
      isImageV2GraphGenerationEligible(
        {
          ...workflow,
          edges: [
            {
              id: 'reference-1',
              sourceNodeId: 'asset-1',
              sourceHandle: 'image',
              targetNodeId: imageNode.id,
              targetHandle: 'referenceImages',
              order: 0,
            },
          ],
        },
        imageNode.id,
        view,
      ),
    ).toBe(true)
    expect(
      isImageV2GraphGenerationEligible(
        {
          ...workflow,
          nodes: [
            {
              ...imageNode,
              data: {
                ...imageNode.data,
                sourceAsset: {
                  assetId: 'asset-1',
                  assetUrl: 'asset://asset-1',
                  name: 'Input',
                  status: 'Active',
                  namespace: 'hoodmagic',
                },
              },
            },
          ],
        },
        imageNode.id,
        view,
      ),
    ).toBe(true)
    expect(
      isImageV2GraphGenerationEligible(
        {
          ...workflow,
          nodes: [{ ...imageNode, data: { ...imageNode.data, functionMode: 'image_editor' } }],
        },
        imageNode.id,
        view,
      ),
    ).toBe(true)
  })
})

describe('hasAvailableV2ImageSelection', () => {
  it('accepts only the selected available artifact owned by the source node', () => {
    const selectedArtifact = artifact({
      kind: 'controlled_local',
      url: 'hoodmagic-image://artifact/artifact-1',
    })
    const selectedView: ImageGenerationNodeViewDto = {
      ...view,
      artifacts: [selectedArtifact],
      activeArtifact: selectedArtifact,
      selection: {
        ...selection,
        availability: 'available',
        runId: selectedArtifact.runId,
        artifactId: selectedArtifact.id,
      },
    }
    expect(hasAvailableV2ImageSelection(selectedView, imageNode.id)).toBe(true)
    expect(hasAvailableV2ImageSelection(selectedView, 'another-node')).toBe(false)
    expect(
      hasAvailableV2ImageSelection(
        {
          ...selectedView,
          activeArtifact: { ...selectedArtifact, availability: 'missing' },
          artifacts: [],
        },
        imageNode.id,
      ),
    ).toBe(false)
  })
})

describe('requireImageSelectionRevision', () => {
  it('returns the durable revision and fails closed when it is unavailable', () => {
    expect(requireImageSelectionRevision(view)).toBe(3)
    expect(() => requireImageSelectionRevision(undefined)).toThrow('Image generation selection is unavailable.')
    expect(() => requireImageSelectionRevision({ ...view, selection: { ...selection, revision: -1 } })).toThrow(
      'Image generation selection is unavailable.',
    )
  })
})

describe('resolveGenerationImageArtifactPreview', () => {
  it('prefers a controlled local locator and accepts an unexpired remote locator', () => {
    expect(
      resolveGenerationImageArtifactPreview(
        artifact({ kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-1' }),
      ),
    ).toMatchObject({ kind: 'url', source: 'local' })
    expect(
      resolveGenerationImageArtifactPreview(
        artifact({
          kind: 'controlled_local',
          url: `hoodmagic-image://generation-content/${'a'.repeat(64)}`,
        }),
      ),
    ).toMatchObject({ kind: 'url', source: 'local' })
    expect(
      resolveGenerationImageArtifactPreview(
        artifact({
          kind: 'remote_reference',
          url: 'https://media.example.test/output.png',
          expiresAt: '2999-01-01T00:00:00.000Z',
        }),
      ),
    ).toMatchObject({ kind: 'url', source: 'remote' })
  })

  it('fails closed for expired, unavailable, or provider-only locators', () => {
    expect(
      resolveGenerationImageArtifactPreview(
        artifact({
          kind: 'remote_reference',
          url: 'https://media.example.test/output.png',
          expiresAt: '2000-01-01T00:00:00.000Z',
        }),
      ),
    ).toEqual({ kind: 'unavailable', reason: 'output_not_available' })
    expect(
      resolveGenerationImageArtifactPreview({
        ...artifact({ kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-1' }),
        availability: 'missing',
      }),
    ).toEqual({ kind: 'unavailable', reason: 'output_not_available' })
    expect(resolveGenerationImageArtifactPreview(artifact({ kind: 'provider_asset', assetId: 'provider-1' }))).toEqual({
      kind: 'unavailable',
      reason: 'no_output_locator',
    })
  })
})

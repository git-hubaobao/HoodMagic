import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { validateCanvasReferenceChanges } from './CanvasReferenceValidation'
import { validateCanvasReferenceModels } from './CanvasReferenceModelValidation'
import type { CanvasFrameInputValidationDependencies } from './CanvasFrameInputValidation'
const digest = createHash('sha256').update('historical text').digest('hex')
const fixture = (kind: 'text' | 'image' | 'video' | 'audio') => {
  const current = {
    ...createPrimaryWorkflow('draft-contract'),
    nodes: [{ id: 'source', type: `${kind}_generation`, position: { x: 0, y: 0 }, data: {} }],
    edges: [],
  } as unknown as WorkflowDocument
  const next = {
    ...current,
    edges: [
      {
        id: 'edge',
        sourceNodeId: 'source',
        targetNodeId: 'target',
        sourceHandle: kind,
        targetHandle: kind === 'text' ? 'prompt' : `reference${kind[0]!.toUpperCase()}${kind.slice(1)}s`,
        order: 0,
        binding: { mode: 'follow_active', sourceNodeId: 'source' },
      },
    ],
  } as WorkflowDocument
  const deps = {
    getSelection: vi.fn(),
    getRun: vi.fn(),
    getArtifacts: vi.fn(async () => []),
    getAsset: vi.fn(),
    verifyAssetIdentity: vi.fn(),
    verifyArtifactIdentity: vi.fn(async () => `sha256:${digest}`),
    resolveImported: vi.fn(async () => `sha256:${digest}`),
  } satisfies CanvasFrameInputValidationDependencies
  return { current, next, deps }
}
describe('Canvas system recoverable draft regression', () => {
  it.each(['text', 'image', 'video', 'audio'] as const)(
    'S06 admits an ungenerated %s follow-active topology',
    async (kind) => {
      const f = fixture(kind)
      await expect(validateCanvasReferenceChanges(f.current, f.next, f.deps)).resolves.toBeUndefined()
      expect(f.deps.getRun).not.toHaveBeenCalled()
    },
  )
  it('S07 resolves imported fallback when native selection is absent', async () => {
    const f = fixture('image')
    Object.assign(f.next.nodes[0]!, {
      importedSelection: { mode: 'fallback', snapshotId: 'snapshot', outputId: 'output' },
    })
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.deps)).resolves.toBeUndefined()
    expect(f.deps.resolveImported).toHaveBeenCalled()
  })
  it('S12 validates existing bare text hashes against canonical verified content', async () => {
    const f = fixture('text')
    f.next.edges[0]!.binding = { mode: 'pinned', sourceNodeId: 'source', runId: 'run', artifactId: 'artifact' }
    f.deps.getRun.mockResolvedValue({
      id: 'run',
      workflowId: f.next.id,
      nodeId: 'source',
      status: 'succeeded',
      mediaKind: 'text',
      artifactIds: ['artifact'],
    } as never)
    f.deps.getArtifacts.mockResolvedValue([
      {
        id: 'artifact',
        runId: 'run',
        workflowId: f.next.id,
        nodeId: 'source',
        mediaKind: 'text',
        availability: 'available',
        contentIdentity: digest,
      },
    ] as never)
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.deps)).resolves.toBeUndefined()
  })
  it('S13 admits generated text to text-only video without media validation', async () => {
    const f = fixture('text')
    f.next.nodes.push({
      id: 'target',
      type: 'video_generation',
      position: { x: 0, y: 0 },
      data: { modelConfigId: 'model', generationMode: 'text_only', duration: 5 },
    } as never)
    const deps = {
      getCatalog: vi.fn(
        async () =>
          ({
            mediaModelConfigs: [
              {
                id: 'model',
                enabled: true,
                buildStatus: { state: 'supported' },
                mediaKind: 'video',
                upstreamModel: 'wan3.0-video',
                capabilityValues: {},
              },
            ],
          }) as never,
      ),
      resolveFacts: vi.fn(),
      resolveAssetFacts: vi.fn(),
    }
    await expect(validateCanvasReferenceModels(f.next, ['target'], deps)).resolves.toBeUndefined()
  })
  it('admits a media draft with a missing model pending explicit rebinding', async () => {
    const f = fixture('image')
    f.next.nodes.push({
      id: 'target',
      type: 'video_generation',
      position: { x: 0, y: 0 },
      data: { modelConfigId: 'removed', generationMode: 'reference' },
    } as never)
    await expect(
      validateCanvasReferenceModels(f.next, ['target'], {
        getCatalog: async () => ({ mediaModelConfigs: [] }) as never,
        resolveFacts: vi.fn(),
        resolveAssetFacts: vi.fn(),
      }),
    ).resolves.toBeUndefined()
  })
  it('does not replace an explicit native selection with imported fallback', async () => {
    const f = fixture('image')
    Object.assign(f.next.nodes[0]!, {
      importedSelection: { mode: 'fallback', snapshotId: 'snapshot', outputId: 'output' },
    })
    f.deps.getSelection.mockResolvedValue({ runId: 'missing-run', artifactId: 'missing-artifact' } as never)
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.deps)).resolves.toBeUndefined()
    expect(f.deps.resolveImported).not.toHaveBeenCalled()
  })
  it('keeps explicit imported selection authoritative over native selection', async () => {
    const f = fixture('image')
    Object.assign(f.next.nodes[0]!, {
      importedSelection: { mode: 'pinned', snapshotId: 'snapshot', outputId: 'output' },
    })
    f.deps.getSelection.mockResolvedValue({ runId: 'native-run', artifactId: 'native-artifact' } as never)
    await expect(validateCanvasReferenceChanges(f.current, f.next, f.deps)).resolves.toBeUndefined()
    expect(f.deps.resolveImported).toHaveBeenCalled()
  })
  it('S03 saves partial first/last slots without requiring the absent last frame', async () => {
    const f = fixture('image')
    f.next.nodes[0] = {
      id: 'source',
      type: 'image_asset',
      position: { x: 0, y: 0 },
      data: { assetId: 'asset' },
    } as never
    f.next.nodes.push({
      id: 'target',
      type: 'video_generation',
      position: { x: 0, y: 0 },
      data: {
        modelConfigId: 'model',
        generationMode: 'first_last_frame',
        frameInputs: {
          version: 1,
          slots: [
            {
              role: 'first_frame',
              edgeId: 'edge',
              sourceNodeId: 'source',
              source: { kind: 'asset', assetId: 'asset' },
            },
          ],
        },
      },
    } as never)
    const deps = {
      getCatalog: vi.fn(
        async () =>
          ({
            mediaModelConfigs: [
              {
                id: 'model',
                enabled: true,
                buildStatus: { state: 'supported' },
                mediaKind: 'video',
                upstreamModel: 'wan3.0-video',
                capabilityValues: {},
              },
            ],
          }) as never,
      ),
      resolveFacts: vi.fn(),
      resolveAssetFacts: vi.fn(),
    }
    await expect(validateCanvasReferenceModels(f.next, ['target'], deps)).resolves.toBeUndefined()
  })
})

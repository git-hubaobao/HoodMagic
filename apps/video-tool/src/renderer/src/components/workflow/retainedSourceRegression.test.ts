import { describe, expect, it } from 'vitest'
import { generationImageArtifactEditSource } from '../../workflow/imageGenerationState'
import { videoInputSeconds } from '../generation/videoDurationProjection'
import { resolveImageEditorSourceBinding } from './imageEditorSourceBinding'
const hash = 'a'.repeat(64)
const artifact = {
  id: 'a',
  runId: 'r',
  nodeId: 'source',
  workflowId: 'w',
  mediaKind: 'image',
  availability: 'available',
  contentIdentity: `sha256:${hash}`,
  metadata: { sha256: hash },
  locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${hash}` },
} as const
const graph = {
  id: 'w',
  nodes: [
    { id: 'source', type: 'image_generation', data: {} },
    { id: 'edit', type: 'image_generation', data: { functionMode: 'image_editor' } },
  ],
  edges: [
    {
      id: 'e',
      sourceNodeId: 'source',
      targetNodeId: 'edit',
      sourceHandle: 'image',
      targetHandle: 'referenceImages',
      binding: { mode: 'pinned', sourceNodeId: 'source', runId: 'r', artifactId: 'a' },
    },
  ],
} as any
const context = (workflow = graph) =>
  ({
    workflow,
    runsByNodeId: new Map(),
    imageArtifacts: [],
    imageGenerationViews: new Map([
      [
        'source',
        {
          artifacts: [artifact],
          selection: { nodeId: 'source', availability: 'available', runId: 'new-r', artifactId: 'new-a' },
          activeArtifact: { ...artifact, id: 'new-a', runId: 'new-r' },
        },
      ],
    ]),
  }) as any
describe('round two retained source regressions', () => {
  it('uses the fixed asset identity after a material node is replaced', () => {
    const workflow = {
      ...graph,
      nodes: [{ id: 'source', type: 'image_asset', data: { assetId: 'new-asset', status: 'Active' } }, graph.nodes[1]],
      edges: [{ ...graph.edges[0], binding: { mode: 'asset', sourceNodeId: 'source', assetId: 'old-asset' } }],
    }
    expect(resolveImageEditorSourceBinding(context(workflow), 'edit')).toMatchObject({
      ok: true,
      binding: { assetId: 'old-asset' },
    })
  })

  it('accepts the verified sha256 transfer alias', () =>
    expect(generationImageArtifactEditSource(artifact as any)).toMatchObject({
      kind: 'binding',
      binding: { contentHash: hash },
    }))
  it('converts explicit milliseconds, never guesses seconds from magnitude', () => {
    expect(videoInputSeconds({ durationMs: 8000 })).toBe(8)
    expect(videoInputSeconds({ durationSeconds: 8000 })).toBe(8000)
  })
  it('keeps an edge pinned to A after the upstream selection moves to B', () =>
    expect(resolveImageEditorSourceBinding(context(), 'edit')).toMatchObject({
      ok: true,
      binding: { artifactId: 'a', runId: 'r' },
    }))
  it('resolves an uploaded image asset source without a generation node', () => {
    const workflow = {
      ...graph,
      nodes: [
        {
          id: 'source',
          type: 'image_asset',
          data: { assetId: 'asset', status: 'Active', assetUrl: 'https://example.test/a.png' },
        },
        graph.nodes[1],
      ],
      edges: [{ ...graph.edges[0], binding: undefined }],
    }
    expect(resolveImageEditorSourceBinding(context(workflow), 'edit')).toMatchObject({
      ok: true,
      binding: { assetId: 'asset' },
    })
  })
})

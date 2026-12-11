import {
  createPrimaryWorkflow,
  type WorkflowAudioGenerationNode,
  type WorkflowDocument,
  type WorkflowEmbeddedAsset,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import type { AudioGenerationNodeViewDto } from '../../../../../shared/video'
import { miniMaxCoverReference } from './miniMaxCoverReference'

const asset: WorkflowEmbeddedAsset = {
  assetId: 'ref1',
  assetUrl: 'hoodmagic-media://asset/ref1',
  name: 'Reference',
  status: 'Active',
  namespace: 'hoodmagic',
}
const target: WorkflowAudioGenerationNode = {
  id: 'target',
  type: 'audio_generation',
  position: { x: 0, y: 0 },
  data: { label: 'Cover', prompt: '', providerId: '', model: '' },
}
const workflow = (): WorkflowDocument => ({
  ...createPrimaryWorkflow('project', '2026-09-24T00:00:00.000Z'),
  nodes: [target],
  edges: [],
})
const connected = (): WorkflowDocument => ({
  ...workflow(),
  nodes: [target, { id: 'source', type: 'audio_asset', position: { x: 0, y: 0 }, data: asset }],
  edges: [
    {
      id: 'edge',
      sourceNodeId: 'source',
      sourceHandle: 'audio',
      targetNodeId: target.id,
      targetHandle: 'referenceAudios',
      order: 0,
    },
  ],
})

describe('cover reference availability', () => {
  it('requires exactly one active uploaded or connected audio', () => {
    expect(miniMaxCoverReference(workflow(), target)).toEqual({ issue: 'missing' })
    const uploaded = { ...target, data: { ...target.data, sourceAsset: asset } }
    expect(miniMaxCoverReference(workflow(), uploaded).key).toBeTruthy()
    expect(miniMaxCoverReference(connected(), target).key).toBeTruthy()
    expect(miniMaxCoverReference(connected(), uploaded)).toEqual({ issue: 'multiple' })
    const placeholder = connected()
    placeholder.nodes[1] = {
      id: 'source',
      type: 'audio_asset',
      position: { x: 0, y: 0 },
      data: { ...asset, placeholder: true },
    }
    expect(miniMaxCoverReference(placeholder, target)).toEqual({ issue: 'invalid' })
    expect(miniMaxCoverReference({ ...connected(), nodes: [target] }, target)).toEqual({ issue: 'invalid' })
    expect(
      miniMaxCoverReference({ ...connected(), edges: [{ ...connected().edges[0]!, sourceHandle: 'image' }] }, target),
    ).toEqual({ issue: 'invalid' })
  })

  it('requires an available selected output for generated audio and changes identity with the selected artifact', () => {
    const graph = connected()
    graph.nodes[1] = { ...target, id: 'source' }
    const view = {
      selection: { runId: 'run1', artifactId: 'artifact1' },
      runs: [{ id: 'run1', nodeId: 'source', workflowId: graph.id, mediaKind: 'audio', status: 'succeeded' }],
      artifacts: [
        {
          id: 'artifact1',
          runId: 'run1',
          nodeId: 'source',
          workflowId: graph.id,
          mediaKind: 'audio',
          availability: 'available',
          contentIdentity: 'sha256:fixture',
          locator: { kind: 'controlled_local', url: 'hoodmagic-media://audio/fixture' },
        },
      ],
    } as unknown as AudioGenerationNodeViewDto
    const views = new Map([['source', view]])
    expect(miniMaxCoverReference(graph, target)).toEqual({ issue: 'invalid' })
    const validKey = miniMaxCoverReference(graph, target, views).key
    expect(validKey).toBeTruthy()
    expect(miniMaxCoverReference(graph, target, new Map([['source', { ...view, artifacts: [] }]]))).toEqual({
      issue: 'invalid',
    })
    expect(
      miniMaxCoverReference(
        graph,
        target,
        new Map([
          [
            'source',
            {
              ...view,
              artifacts: view.artifacts.map((item) => ({ ...item, contentIdentity: 'sha256:replacement' })),
            },
          ],
        ]),
      ).key,
    ).not.toBe(validKey)
    const pinned = {
      ...graph,
      edges: [
        {
          ...graph.edges[0]!,
          binding: {
            mode: 'pinned' as const,
            sourceNodeId: 'source',
            runId: 'missing-run',
            artifactId: 'missing-artifact',
          },
        },
      ],
    }
    expect(miniMaxCoverReference(pinned, target, views)).toEqual({ issue: 'invalid' })
  })
})

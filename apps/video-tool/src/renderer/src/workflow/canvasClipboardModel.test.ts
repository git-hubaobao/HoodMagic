import { sanitizeWorkflowArchiveDocument, createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  applyCanvasPasteSelection,
  type CanvasClipboardError,
  type CanvasClipboardSnapshot,
  copyCanvasSelection,
  createCanvasPasteIdentity,
} from './canvasClipboardModel'

const selectedWorkflow = (): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('canvas-clipboard', '2026-07-29T00:00:00.000Z')
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => {
      if (node.type === 'video_generation') {
        return {
          ...node,
          groupId: 'group-source',
          data: {
            ...node.data,
            selectedRunId: 'run-source',
            selection: {
              policy: 'pinned',
              runId: 'run-source',
              artifactId: 'artifact-source',
              availability: 'available',
              hasNewerVersion: false,
            },
            stale: true,
          },
        }
      }
      return { ...node, groupId: 'group-source' }
    }),
    edges: workflow.edges.map((edge) => ({
      ...edge,
      binding: {
        mode: 'pinned' as const,
        sourceNodeId: edge.sourceNodeId,
        runId: 'run-source',
        artifactId: 'artifact-source',
        outputRole: 'primary',
      },
    })),
  }
}

const deterministicIdentity = (clipboard: CanvasClipboardSnapshot) => {
  let sequence = 0
  return createCanvasPasteIdentity(clipboard, () => `stable-${++sequence}`)
}

describe('canvas clipboard model', () => {
  it('copies compatibility payload and disconnected records without inventing a source or rewriting user strings', () => {
    const base = createPrimaryWorkflow('archive-copy')
    const original = sanitizeWorkflowArchiveDocument({ ...base, nodes: [{ id: 'unknown', type: 'future-painter', position: { x: 20, y: 30 }, data: { label: 'Future', text: 'unknown remains literal' } }],
      edges: [{ id: 'gap', sourceNodeId: 'missing-source', sourceHandle: 'image', targetNodeId: 'unknown', targetHandle: 'referenceImages', order: 0 }] })!
    const clipboard = copyCanvasSelection(original, new Set(['unknown']))
    const identity = deterministicIdentity(clipboard)
    const result = applyCanvasPasteSelection(original, { type: 'paste-selection', clipboard, identity })
    const copy = result.workflow.nodes.find(node => node.id === identity.nodeIds.unknown)!
    expect(copy.type).toBe('compatibility')
    if (copy.type !== 'compatibility') throw Error('Compatibility node was lost')
    expect(copy.data.archive.payload.data).toEqual({ label: 'Future', text: 'unknown remains literal' })
    expect(copy.data.archive.identityMap.nodes?.unknown).toBe(copy.id)
    expect(result.workflow.edges).toEqual([])
    expect(result.workflow.archivedEdges).toHaveLength(2)
    expect(result.workflow.archivedEdges![1]).toMatchObject({ id: identity.edgeIds.gap, sourceNodeId: 'missing-source', targetNodeId: copy.id })
    expect(result.workflow.nodes.some(node => node.id === 'missing-source')).toBe(false)
  })
  it('copies image ratio, tier and exact pixels without copying the previous output selection', () => {
    const workflow: WorkflowDocument = {
      ...createPrimaryWorkflow('image-copy'),
      nodes: [
        {
          id: 'image-source',
          type: 'image_generation',
          position: { x: 0, y: 0 },
          data: {
            label: 'Portrait',
            prompt: 'A lighthouse',
            providerProfileId: 'provider',
            modelConfigId: 'image-model',
            size: '1344x2016',
            aspectRatio: '2:3',
            resolutionTier: '2k',
            quality: 'high',
            outputFormat: 'webp',
            count: 2,
            selectedRunId: 'old-run',
            selectedOutputId: 'old-output',
          },
        },
      ],
      edges: [],
    }
    const clipboard = copyCanvasSelection(workflow, new Set(['image-source']))
    const result = applyCanvasPasteSelection(workflow, {
      type: 'paste-selection',
      clipboard,
      identity: deterministicIdentity(clipboard),
    })
    const copied = result.workflow.nodes.find((node) => node.id === result.pastedNodeIds[0])
    expect(copied?.data).toMatchObject({
      modelConfigId: 'image-model',
      size: '1344x2016',
      aspectRatio: '2:3',
      resolutionTier: '2k',
      quality: 'high',
      outputFormat: 'webp',
      count: 2,
    })
    expect(copied?.id).not.toBe('image-source')
    expect(copied?.data).not.toHaveProperty('selectedRunId')
    expect(copied?.data).not.toHaveProperty('selectedOutputId')
    expect(workflow.nodes[0]?.data).toHaveProperty('selectedRunId', 'old-run')
  })

  it('copies selected nodes and internal edges without carrying generation run selection', () => {
    const workflow = selectedWorkflow()
    const clipboard = copyCanvasSelection(workflow, new Set(['prompt-1', 'video-1']))

    expect(clipboard).toMatchObject({
      version: 1,
      nodes: [{ id: 'prompt-1' }, { id: 'video-1' }],
      edges: [{ id: 'edge-prompt-1-video-1' }],
      groups: [{ id: 'group-source', name: '编组 1' }],
    })
    const copiedVideo = clipboard.nodes.find((node) => node.type === 'video_generation')
    expect(copiedVideo?.data).not.toHaveProperty('selectedRunId')
    expect(copiedVideo?.data).not.toHaveProperty('selection')
    expect(copiedVideo?.data).not.toHaveProperty('stale')

    const originalPrompt = workflow.nodes.find((node) => node.id === 'prompt-1')
    if (originalPrompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    originalPrompt.data.text = 'Changed after copy'
    const copiedPrompt = clipboard.nodes.find((node) => node.id === 'prompt-1')
    expect(copiedPrompt?.type === 'prompt' ? copiedPrompt.data.text : undefined).toBe('')
  })

  it('copies only edges whose endpoints are both selected', () => {
    const clipboard = copyCanvasSelection(selectedWorkflow(), new Set(['prompt-1']))

    expect(clipboard.nodes.map((node) => node.id)).toEqual(['prompt-1'])
    expect(clipboard.edges).toEqual([])
    expect(clipboard.nodes[0]).not.toHaveProperty('groupId')
    expect(clipboard).not.toHaveProperty('groups')
  })

  it('reports empty and stale selections explicitly', () => {
    const workflow = selectedWorkflow()

    expect(() => copyCanvasSelection(workflow, new Set())).toThrowError(
      expect.objectContaining<Partial<CanvasClipboardError>>({ code: 'empty_selection' }),
    )
    expect(() => copyCanvasSelection(workflow, new Set(['missing-node']))).toThrowError(
      expect.objectContaining<Partial<CanvasClipboardError>>({ code: 'missing_selected_node' }),
    )
  })

  it('pastes a deterministic graph clone with remapped group, node, edge and binding identities', () => {
    const workflow = selectedWorkflow()
    const clipboard = copyCanvasSelection(workflow, new Set(['prompt-1', 'video-1']))
    const identity = deterministicIdentity(clipboard)
    const command = { type: 'paste-selection' as const, clipboard, identity }

    const first = applyCanvasPasteSelection(workflow, command)
    const replay = applyCanvasPasteSelection(workflow, command)

    expect(replay).toEqual(first)
    expect(first.pastedNodeIds).toEqual(['node-stable-1', 'node-stable-2'])
    expect(first.pastedEdgeIds).toEqual(['edge-stable-3'])
    expect(
      first.workflow.nodes.slice(-2).map((node) => ({ id: node.id, groupId: node.groupId, position: node.position })),
    ).toEqual([
      { id: 'node-stable-1', groupId: 'group-stable-4', position: { x: 128, y: 168 } },
      { id: 'node-stable-2', groupId: 'group-stable-4', position: { x: 488, y: 168 } },
    ])
    expect(first.workflow.edges.at(-1)).toMatchObject({
      id: 'edge-stable-3',
      sourceNodeId: 'prompt-1',
      targetNodeId: 'node-stable-2',
      binding: {
        mode: 'pinned',
        sourceNodeId: 'prompt-1',
        outputRole: 'primary',
      },
    })
    expect(first.workflow.edges.at(-1)?.binding).toHaveProperty('runId', 'run-source')
    expect(first.workflow.edges.at(-1)?.binding).toHaveProperty('artifactId', 'artifact-source')
    expect(first.pastedGroupIds).toEqual(['group-stable-4'])
    expect(first.workflow.groups).toEqual([
      { id: 'group-source', name: '编组 1' },
      { id: 'group-stable-4', name: '编组 1 副本' },
    ])
    expect(workflow.nodes).toHaveLength(2)
    expect(workflow.edges[0]?.binding?.mode).toBe('pinned')
  })

  it('rejects incomplete, duplicate, and colliding paste identities', () => {
    const workflow = selectedWorkflow()
    const clipboard = copyCanvasSelection(workflow, new Set(['prompt-1', 'video-1']))
    const valid = deterministicIdentity(clipboard)

    expect(() =>
      applyCanvasPasteSelection(workflow, {
        type: 'paste-selection',
        clipboard,
        identity: { ...valid, nodeIds: { 'prompt-1': 'node-only' } },
      }),
    ).toThrowError(expect.objectContaining<Partial<CanvasClipboardError>>({ code: 'invalid_identity' }))

    expect(() =>
      applyCanvasPasteSelection(workflow, {
        type: 'paste-selection',
        clipboard,
        identity: {
          ...valid,
          nodeIds: { 'prompt-1': 'node-same', 'video-1': 'node-same' },
        },
      }),
    ).toThrowError(expect.objectContaining<Partial<CanvasClipboardError>>({ code: 'invalid_identity' }))

    expect(() =>
      applyCanvasPasteSelection(workflow, {
        type: 'paste-selection',
        clipboard,
        identity: {
          ...valid,
          nodeIds: { ...valid.nodeIds, 'prompt-1': 'prompt-1' },
        },
      }),
    ).toThrowError(expect.objectContaining<Partial<CanvasClipboardError>>({ code: 'identity_collision' }))
  })

  it('rejects invalid coordinates, malformed clipboard edges, and capacity overflow', () => {
    const workflow = selectedWorkflow()
    const clipboard = copyCanvasSelection(workflow, new Set(['prompt-1', 'video-1']))
    const identity = deterministicIdentity(clipboard)

    expect(() =>
      applyCanvasPasteSelection(workflow, {
        type: 'paste-selection',
        clipboard,
        identity,
        offset: { x: Number.NaN, y: 0 },
      }),
    ).toThrowError(expect.objectContaining<Partial<CanvasClipboardError>>({ code: 'invalid_position' }))

    const copiedEdge = clipboard.edges[0]
    if (!copiedEdge) throw new Error('Expected copied edge.')
    const malformed: CanvasClipboardSnapshot = {
      ...clipboard,
      edges: [{ ...copiedEdge, targetNodeId: 'external-node' }],
    }
    expect(() =>
      applyCanvasPasteSelection(workflow, {
        type: 'paste-selection',
        clipboard: malformed,
        identity: deterministicIdentity(malformed),
      }),
    ).toThrowError(expect.objectContaining<Partial<CanvasClipboardError>>({ code: 'invalid_clipboard' }))

    const prompt = workflow.nodes.find((node) => node.type === 'prompt')
    if (!prompt) throw new Error('Expected prompt node.')
    const full: WorkflowDocument = {
      ...workflow,
      nodes: [
        ...workflow.nodes,
        ...Array.from({ length: 497 }, (_, index) => ({
          ...structuredClone(prompt),
          id: `capacity-node-${index}`,
        })),
      ],
    }
    expect(() =>
      applyCanvasPasteSelection(full, {
        type: 'paste-selection',
        clipboard,
        identity,
      }),
    ).toThrowError(expect.objectContaining<Partial<CanvasClipboardError>>({ code: 'capacity_exceeded' }))
  })
})


it('preserves a copied group color while assigning an independent group identity', () => {
  const workflow = { ...selectedWorkflow(), groups: [{ id: 'group-source', name: 'Colored', color: 'blue' as const }] }
  const clipboard = copyCanvasSelection(workflow, new Set(workflow.nodes.map(node => node.id)))
  if (!clipboard) throw Error('Expected clipboard')
  const pasted = applyCanvasPasteSelection(workflow, { type: 'paste-selection', clipboard, identity: deterministicIdentity(clipboard), offset: { x: 800, y: 600 } })
  expect(pasted.workflow.groups?.filter(group => group.id !== 'group-source')).toEqual([expect.objectContaining({ color: 'blue' })])
})

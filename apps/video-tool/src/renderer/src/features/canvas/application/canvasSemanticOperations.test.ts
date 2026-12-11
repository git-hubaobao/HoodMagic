import {
  type CanvasOperation,
  createPrimaryWorkflow,
  reduceCanvasOperations,
  type WorkflowDocument,
  type WorkflowNode,
} from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import {
  addCanvasNodes,
  appendedCanvasEdges,
  appendedCanvasNodes,
  commitChangedReferenceAssetNodes,
  connectCanvasEdges,
  disconnectCanvasEdges,
  moveCanvasNodes,
  movedCanvasNodeBatch,
  removeCanvasNodes,
  replaceCanvasEdges,
  replaceCanvasNodes,
} from './canvasSemanticOperations'

describe('canvasSemanticOperations', () => {
  it('creates explicit add, move, connect, replace, disconnect, and remove operations', () => {
    const workflow = createPrimaryWorkflow('canvas-semantic-operations')
    const prompt = workflow.nodes.find((node) => node.id === 'prompt-1')
    const video = workflow.nodes.find((node) => node.id === 'video-1')
    const initialEdge = workflow.edges[0]
    if (!prompt || !video || !initialEdge) throw new Error('Expected primary workflow graph.')
    const added = { ...structuredClone(prompt), id: 'prompt-added', position: { x: 600, y: 80 } }
    const connected = {
      ...structuredClone(initialEdge),
      id: 'edge-added',
      sourceNodeId: added.id,
      targetNodeId: video.id,
    }
    const moved = { x: 40, y: 50 }
    const replaced = { ...structuredClone(prompt), position: moved }
    const replacedEdge = { ...structuredClone(initialEdge), order: initialEdge.order + 1 }

    expect(addCanvasNodes([added])).toEqual({ type: 'add_nodes', nodes: [added] })
    expect(moveCanvasNodes({ [prompt.id]: moved })).toEqual({
      type: 'move_nodes',
      positions: { [prompt.id]: moved },
    })
    expect(connectCanvasEdges([connected])).toEqual({ type: 'connect_edges', edges: [connected] })
    expect(replaceCanvasNodes([replaced])).toEqual({ type: 'replace_nodes', nodes: [replaced] })
    expect(replaceCanvasEdges([replacedEdge])).toEqual({ type: 'replace_edges', edges: [replacedEdge] })
    expect(disconnectCanvasEdges([initialEdge.id])).toEqual({
      type: 'disconnect_edges',
      edgeIds: [initialEdge.id],
    })
    expect(removeCanvasNodes([video.id])).toEqual({ type: 'remove_nodes', nodeIds: [video.id] })
  })

  it('identifies entities appended by a semantic use case without emitting a generic document diff', () => {
    const current = createPrimaryWorkflow('canvas-semantic-appended')
    const prompt = current.nodes.find((node) => node.id === 'prompt-1')
    const edge = current.edges[0]
    if (!prompt || !edge) throw new Error('Expected primary workflow graph.')
    const addedNode = { ...structuredClone(prompt), id: 'prompt-added', position: { x: 600, y: 80 } }
    const addedEdge = {
      ...structuredClone(edge),
      id: 'edge-added',
      sourceNodeId: addedNode.id,
    }
    const next = {
      ...structuredClone(current),
      nodes: [...current.nodes, addedNode],
      edges: [...current.edges, addedEdge],
    }

    expect(appendedCanvasNodes(current, next)).toEqual([addedNode])
    expect(appendedCanvasEdges(current, next)).toEqual([addedEdge])
  })

  it('commits only changed reference asset nodes before a generation submission', () => {
    const workflow = createPrimaryWorkflow('canvas-semantic-asset-status')
    const asset = {
      id: 'image-asset-1',
      type: 'image_asset',
      position: { x: 80, y: 320 },
      data: {
        assetId: 'asset-1',
        assetUrl: 'asset://asset-1',
        name: 'Reference image',
        namespace: 'hoodmagic',
        previewUrl: 'https://preview.example.test/asset-1-old',
        publicUrl: 'https://public.example.test/asset-1-old',
        status: 'Active',
      },
    } satisfies WorkflowNode
    const current: WorkflowDocument = { ...workflow, nodes: [...workflow.nodes, asset] }
    const next: WorkflowDocument = {
      ...current,
      nodes: current.nodes.map((node): WorkflowNode => {
        if (node.id !== asset.id || node.type !== 'image_asset') return node
        return {
          ...node,
          data: {
            ...node.data,
            previewUrl: 'https://preview.example.test/asset-1-current',
            publicUrl: 'https://public.example.test/asset-1-current',
          },
        }
      }),
    }
    const commits: Array<readonly CanvasOperation[]> = []

    expect(
      commitChangedReferenceAssetNodes(
        (_, operations) => {
          commits.push(operations)
          return true
        },
        current,
        next,
      ),
    ).toBe(true)
    expect(commits).toHaveLength(1)
    const [operations] = commits
    if (!operations) throw new Error('Expected the reference asset mutation to be committed.')
    expect(reduceCanvasOperations(current, operations).workflow).toEqual(next)
    expect(commitChangedReferenceAssetNodes(() => true, next, next)).toBe(false)
  })

  it('produces a graph that matches the local semantic mutation sequence', () => {
    const current = createPrimaryWorkflow('canvas-semantic-reduction')
    const prompt = current.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const added = { ...structuredClone(prompt), id: 'prompt-added', position: { x: 600, y: 80 } }
    const replacement = {
      ...structuredClone(prompt),
      position: { x: 40, y: 50 },
      data: { ...prompt.data, text: 'Explicit replacement' },
    }
    const operations = [
      addCanvasNodes([added]),
      moveCanvasNodes({ [prompt.id]: replacement.position }),
      replaceCanvasNodes([replacement]),
      removeCanvasNodes(['video-1']),
    ]

    const reduced = reduceCanvasOperations(current, operations).workflow

    expect(reduced.nodes).toEqual([replacement, added])
    expect(reduced.edges).toEqual([])
  })

  it('derives an exact semantic batch for node position commits', () => {
    const current = createPrimaryWorkflow('canvas-semantic-move-batch')
    const prompt = current.nodes.find((node) => node.id === 'prompt-1')
    if (!prompt) throw new Error('Expected prompt node.')
    const next = {
      ...structuredClone(current),
      nodes: current.nodes.map((node) =>
        node.id === prompt.id ? { ...structuredClone(node), position: { x: 240, y: 180 } } : structuredClone(node),
      ),
    }

    const operations = movedCanvasNodeBatch(current, next)

    expect(operations).toEqual([
      {
        type: 'move_nodes',
        positions: { [prompt.id]: { x: 240, y: 180 } },
      },
    ])
    expect(reduceCanvasOperations(current, operations).workflow).toEqual(next)
  })

  it('rejects a move batch that also changes non-position graph data', () => {
    const current = createPrimaryWorkflow('canvas-semantic-invalid-move-batch')
    const prompt = current.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const next = {
      ...structuredClone(current),
      nodes: current.nodes.map((node) =>
        node.id === prompt.id
          ? {
              ...structuredClone(prompt),
              position: { x: 240, y: 180 },
              data: { ...prompt.data, text: 'Not a position-only mutation' },
            }
          : structuredClone(node),
      ),
    }

    expect(() => movedCanvasNodeBatch(current, next)).toThrow(
      'Canvas semantic operation batch does not exactly reproduce the target graph.',
    )
  })

  it('retains strict move validation when positions stay fixed but other graph data changes', () => {
    const current = createPrimaryWorkflow('canvas-semantic-invalid-no-move')
    const next = {
      ...current,
      nodes: current.nodes.map((node) =>
        node.type === 'prompt' ? { ...node, data: { ...node.data, text: 'Unrelated mutation' } } : node,
      ),
    }
    expect(() => movedCanvasNodeBatch(current, next)).toThrow('Canvas move mutation did not change any node positions.')
  })
})

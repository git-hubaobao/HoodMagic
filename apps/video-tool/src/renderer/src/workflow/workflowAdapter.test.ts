import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { applyNodeChanges, type EdgeChange, type NodeChange } from '@xyflow/react'
import { describe, expect, test } from 'vitest'
import * as workflowAdapter from './workflowAdapter'
import {
  applyFlowEdgeChanges,
  applyFlowNodeChanges,
  reconcileFlowEdges,
  toFlowEdges,
  toFlowNodes,
  type WorkflowFlowEdge,
  type WorkflowFlowNode,
} from './workflowAdapter'

const createDocument = (): WorkflowDocument => createPrimaryWorkflow('adapter-test', '2026-07-12T00:00:00.000Z')

const requireDefined = <T>(value: T | null | undefined, message: string): T => {
  if (value == null) {
    throw new Error(message)
  }
  return value
}

describe('workflowAdapter', () => {
  test('round-trips both image node kinds through the existing generic adapter with detached data', () => {
    const document = createDocument()
    const imageNodes: WorkflowDocument['nodes'] = [
      {
        id: 'image-1',
        type: 'image_generation',
        position: { x: 320, y: 100 },
        data: {
          label: 'Image 1',
          providerProfileId: 'profile-1',
          modelConfigId: 'model-1',
          size: '1024x1024',
          quality: 'high',
          outputFormat: 'png',
          count: 1,
        },
      },
      {
        id: 'image-result-1',
        type: 'image_result',
        position: { x: 680, y: 100 },
        data: {
          name: 'Image result 1',
          source: { kind: 'image_artifact', artifactId: 'artifact-1' },
          snapshot: {
            id: 'artifact-1',
            taskId: 'task-1',
            outputId: 'output-1',
            outputIndex: 0,
            fileUrl: 'hoodmagic-image://artifact/artifact-1',
            mimeType: 'image/png',
            sizeBytes: 3,
            source: 'provider_base64',
            contentHash: 'a'.repeat(64),
            contentIdentity: 'identity-1',
            promotions: [],
            createdAt: '2026-07-17T00:00:00.000Z',
          },
        },
      },
    ]
    const flowNodes = toFlowNodes(imageNodes)
    expect(flowNodes.map((node) => node.type)).toEqual(['image_generation', 'image_result'])
    expect(applyFlowNodeChanges([], imageNodes)).toEqual(imageNodes)
    expect(flowNodes[1]?.data).not.toBe(imageNodes[1]?.data)
    const previous = flowNodes.map((node) => ({ ...node, selected: true, measured: { width: 220, height: 206 } }))
    const reconciled = workflowAdapter.reconcileFlowNodes(previous, structuredClone(imageNodes), 'image-1')
    expect(reconciled).toBe(previous)
    expect(document.nodes).toHaveLength(2)
  })

  test('preserves every flow node identity for structured-cloned semantically equal domain nodes', () => {
    const document = createDocument()
    const previous = toFlowNodes(document.nodes)
    const reconcile = (
      workflowAdapter as typeof workflowAdapter & {
        reconcileFlowNodes?: (
          previous: readonly WorkflowFlowNode[],
          domainNodes: WorkflowDocument['nodes'],
          selectedNodeId: string | undefined,
        ) => WorkflowFlowNode[]
      }
    ).reconcileFlowNodes

    expect(reconcile).toBeTypeOf('function')
    if (!reconcile) {
      return
    }

    const reconciled = reconcile(previous, structuredClone(document.nodes), undefined)

    expect(reconciled).toBe(previous)
    expect(reconciled[0]).toBe(previous[0])
    expect(reconciled[1]).toBe(previous[1])
  })

  test('reconciles persisted group membership into the grouped flow class without losing selection', () => {
    const document = createDocument()
    const previous = toFlowNodes(document.nodes).map((node) => ({ ...node, selected: true })) as WorkflowFlowNode[]
    const grouped = document.nodes.map((node) => ({ ...structuredClone(node), groupId: 'group-1' }))
    const reconciled = workflowAdapter.reconcileFlowNodes(previous, grouped, 'video-1')

    expect(reconciled.every((node) => node.className === 'workflow-flow-node-grouped')).toBe(true)
    expect(reconciled.every((node) => node.selected === true)).toBe(true)
    const ungrouped = workflowAdapter.reconcileFlowNodes(reconciled, document.nodes, 'video-1')
    expect(ungrouped.every((node) => node.className === undefined)).toBe(true)
  })

  test('rebuilds only a position-changed node and preserves its measurements', () => {
    const document = createDocument()
    const previous = toFlowNodes(document.nodes)
    const previousPrompt = requireDefined(previous[0], 'Expected the prompt flow node.')
    previous[0] = {
      ...previousPrompt,
      measured: { width: 280, height: 210 },
      width: 280,
      height: 210,
      resizing: true,
    }
    const changed = structuredClone(document.nodes)
    const changedPrompt = requireDefined(changed[0], 'Expected the prompt domain node.')
    changedPrompt.position = { x: 480, y: 320 }

    const reconciled = workflowAdapter.reconcileFlowNodes(previous, changed, undefined)

    expect(reconciled[0]).not.toBe(previous[0])
    expect(reconciled[0]).toMatchObject({
      position: { x: 480, y: 320 },
      measured: { width: 280, height: 210 },
      width: 280,
      height: 210,
      resizing: true,
    })
    expect(reconciled[1]).toBe(previous[1])
  })

  test('rebuilds only a data-changed node and preserves its transient fields', () => {
    const document = createDocument()
    const previous = toFlowNodes(document.nodes)
    const previousPrompt = requireDefined(previous[0], 'Expected the prompt flow node.')
    previous[0] = {
      ...previousPrompt,
      measured: { width: 281, height: 211 },
      width: 281,
      height: 211,
      dragging: false,
      resizing: true,
    }
    const changed = structuredClone(document.nodes)
    const changedPrompt = requireDefined(changed[0], 'Expected the prompt domain node.')
    if (changedPrompt.type !== 'prompt') {
      throw new Error('Expected the prompt node first.')
    }
    changedPrompt.data.label = 'Semantically changed'

    const reconciled = workflowAdapter.reconcileFlowNodes(previous, changed, undefined)

    expect(reconciled[0]).not.toBe(previous[0])
    expect(reconciled[0]).toMatchObject({
      data: { label: 'Semantically changed' },
      measured: { width: 281, height: 211 },
      width: 281,
      height: 211,
      dragging: false,
      resizing: true,
    })
    expect(reconciled[1]).toBe(previous[1])
  })

  test('preserves official multi-selection through reconciliation with dimensions intact', () => {
    const document = createDocument()
    const promptNode = requireDefined(document.nodes[0], 'Expected the prompt domain node.')
    const third = { ...structuredClone(promptNode), id: 'prompt-2' }
    const domainNodes = [...document.nodes, third]
    const previous = toFlowNodes(domainNodes).map((node, index) => ({
      ...node,
      selected: index === 0,
      measured: { width: 250 + index, height: 180 + index },
      width: 250 + index,
      height: 180 + index,
    })) as WorkflowFlowNode[]

    const selected = applyNodeChanges<WorkflowFlowNode>([{ type: 'select', id: 'video-1', selected: true }], previous)
    const reconciled = workflowAdapter.reconcileFlowNodes(selected, structuredClone(domainNodes), 'video-1')

    expect(selected[0]).toBe(previous[0])
    expect(selected[1]).not.toBe(previous[1])
    expect(reconciled).toBe(selected)
    expect(reconciled[0]).toBe(previous[0])
    expect(reconciled[1]).toBe(selected[1])
    expect(reconciled[2]).toBe(previous[2])
    expect(reconciled[0]).toMatchObject({
      selected: true,
      measured: { width: 250, height: 180 },
      width: 250,
      height: 180,
    })
    expect(reconciled[1]).toMatchObject({
      selected: true,
      measured: { width: 251, height: 181 },
      width: 251,
      height: 181,
    })
  })

  test('preserves renderer-local multi-selection when a selected node changes type', () => {
    const document = createDocument()
    const promptNode = requireDefined(document.nodes[0], 'Expected the prompt domain node.')
    const videoNode = requireDefined(document.nodes[1], 'Expected the video domain node.')
    const previous = toFlowNodes(document.nodes).map((node) => ({
      ...node,
      selected: true,
    })) as WorkflowFlowNode[]
    const changedType = {
      ...structuredClone(videoNode),
      id: 'prompt-1',
      position: structuredClone(promptNode.position),
    }

    const reconciled = workflowAdapter.reconcileFlowNodes(
      previous,
      [changedType, structuredClone(videoNode)],
      'video-1',
    )

    expect(reconciled.map((node) => [node.id, Boolean(node.selected)])).toEqual([
      ['prompt-1', true],
      ['video-1', true],
    ])
  })

  test('preserves an official applyNodeChanges dimensions update through reconciliation', () => {
    const document = createDocument()
    const previous = toFlowNodes(document.nodes)
    const measured = applyNodeChanges<WorkflowFlowNode>(
      [
        {
          type: 'dimensions',
          id: 'prompt-1',
          dimensions: { width: 333, height: 222 },
          setAttributes: true,
          resizing: true,
        },
      ],
      previous,
    )

    const reconciled = workflowAdapter.reconcileFlowNodes(measured, structuredClone(document.nodes), undefined)

    expect(reconciled).toBe(measured)
    expect(reconciled[0]).toMatchObject({
      measured: { width: 333, height: 222 },
      width: 333,
      height: 222,
      resizing: true,
    })
    expect(reconciled[1]).toBe(previous[1])
  })

  test('keeps a dragging node local position while reconciling unrelated domain data', () => {
    const document = createDocument()
    const previous = toFlowNodes(document.nodes)
    const previousPrompt = requireDefined(previous[0], 'Expected the prompt flow node.')
    previous[0] = {
      ...previousPrompt,
      position: { x: 640, y: 420 },
      dragging: true,
      measured: { width: 300, height: 220 },
    }
    const changed = structuredClone(document.nodes)
    const changedPrompt = requireDefined(changed[0], 'Expected the prompt domain node.')
    if (changedPrompt.type !== 'prompt') {
      throw new Error('Expected the prompt node first.')
    }
    changedPrompt.data.label = 'Updated during drag'

    const reconciled = workflowAdapter.reconcileFlowNodes(previous, changed, undefined)

    expect(reconciled[0]).toMatchObject({
      position: { x: 640, y: 420 },
      dragging: true,
      measured: { width: 300, height: 220 },
      data: { label: 'Updated during drag' },
    })
    expect(reconciled[1]).toBe(previous[1])
  })

  test('synchronizes add delete reorder and type changes exactly', () => {
    const document = createDocument()
    const promptNode = requireDefined(document.nodes[0], 'Expected the prompt domain node.')
    const videoNode = requireDefined(document.nodes[1], 'Expected the video domain node.')
    const third = { ...structuredClone(promptNode), id: 'prompt-2' }
    const domainNodes = [...document.nodes, third]
    const previous = toFlowNodes(domainNodes).map((node, index) => ({
      ...node,
      measured: { width: 240 + index, height: 170 + index },
      width: 240 + index,
      height: 170 + index,
    })) as WorkflowFlowNode[]

    const reordered = workflowAdapter.reconcileFlowNodes(
      previous,
      [structuredClone(third), structuredClone(promptNode)],
      undefined,
    )
    expect(reordered.map((node) => node.id)).toEqual(['prompt-2', 'prompt-1'])
    expect(reordered[0]).toBe(previous[2])
    expect(reordered[1]).toBe(previous[0])

    const addedDomain = [
      structuredClone(third),
      structuredClone(promptNode),
      { ...structuredClone(videoNode), id: 'video-2' },
    ]
    const added = workflowAdapter.reconcileFlowNodes(reordered, addedDomain, undefined)
    expect(added.map((node) => node.id)).toEqual(['prompt-2', 'prompt-1', 'video-2'])
    expect(added[0]).toBe(reordered[0])
    expect(added[1]).toBe(reordered[1])

    const changedType = {
      ...structuredClone(videoNode),
      id: 'prompt-2',
      position: structuredClone(third.position),
    }
    const addedVideo = requireDefined(addedDomain[2], 'Expected the added video domain node.')
    const typeChanged = workflowAdapter.reconcileFlowNodes(
      added,
      [changedType, structuredClone(promptNode), addedVideo],
      undefined,
    )
    expect(typeChanged[0]).not.toBe(added[0])
    expect(typeChanged[0]).toMatchObject({ id: 'prompt-2', type: 'video_generation' })
    expect(typeChanged[0]?.measured).toBeUndefined()
    expect(typeChanged[0]?.width).toBeUndefined()
    expect(typeChanged[1]).toBe(added[1])
    expect(typeChanged[2]).toBe(added[2])
  })

  test('converts domain nodes to detached JSON-safe flow nodes', () => {
    const document = createDocument()
    const flowNodes = toFlowNodes(document.nodes)

    expect(flowNodes).toEqual(
      document.nodes.map((node) => ({
        id: node.id,
        type: node.type,
        position: node.position,
        data: node.data,
      })),
    )
    expect(JSON.parse(JSON.stringify(flowNodes))).toEqual(flowNodes)

    const promptFlowNode = flowNodes.find((node) => node.id === 'prompt-1')
    if (!promptFlowNode || promptFlowNode.type !== 'prompt') {
      throw new Error('Expected the prompt flow node.')
    }
    promptFlowNode.position.x = 999
    promptFlowNode.data.label = 'Flow-only label'

    const promptDomainNode = document.nodes.find((node) => node.id === 'prompt-1')
    expect(promptDomainNode?.position.x).toBe(80)
    expect(promptDomainNode?.data).toMatchObject({ label: 'Prompt' })
  })

  test('converts domain edges without sharing mutable data', () => {
    const document = createDocument()
    const flowEdges = toFlowEdges(document.edges)

    expect(flowEdges).toEqual([
      {
        id: 'edge-prompt-1-video-1',
        source: 'prompt-1',
        sourceHandle: 'reference-out',
        target: 'video-1',
        targetHandle: 'context-in',
        type: 'default',
        data: { order: 0 },
      },
    ])
    expect(JSON.parse(JSON.stringify(flowEdges))).toEqual(flowEdges)
    const convertedEdge = requireDefined(toFlowEdges(document.edges)[0], 'Expected the converted flow edge.')
    expect(convertedEdge.type).toBe('default')

    const flowEdge = requireDefined(flowEdges[0], 'Expected the flow edge.')
    const flowEdgeData = requireDefined(flowEdge.data, 'Expected flow edge data.')
    flowEdgeData.order = 99
    const domainEdge = requireDefined(document.edges[0], 'Expected the domain edge.')
    expect(domainEdge.order).toBe(0)
  })

  test('preserves every flow edge identity for unchanged domain and selection state', () => {
    const document = createDocument()
    const previous = toFlowEdges(document.edges).map((edge) => ({
      ...edge,
      animated: true,
      selected: false,
    }))

    const reconciled = reconcileFlowEdges(previous, structuredClone(document.edges), new Set())

    expect(reconciled).toBe(previous)
    expect(reconciled[0]).toBe(previous[0])
  })

  test('rebuilds only edges whose renderer selection state changed', () => {
    const document = createDocument()
    const firstEdge = requireDefined(document.edges[0], 'Expected the first domain edge.')
    const domainEdges = [
      firstEdge,
      {
        ...structuredClone(firstEdge),
        id: 'edge-prompt-1-video-2',
        targetNodeId: 'video-2',
        order: 1,
      },
    ]
    const previous = toFlowEdges(domainEdges)

    const selected = reconcileFlowEdges(previous, structuredClone(domainEdges), new Set(['edge-prompt-1-video-2']))

    expect(selected).not.toBe(previous)
    expect(selected[0]).toBe(previous[0])
    expect(selected[1]).not.toBe(previous[1])
    expect(selected[1]?.selected).toBe(true)
    expect(reconcileFlowEdges(selected, structuredClone(domainEdges), new Set(['edge-prompt-1-video-2']))).toBe(
      selected,
    )

    const deselected = reconcileFlowEdges(selected, domainEdges, new Set())
    expect(deselected[0]).toBe(selected[0])
    expect(deselected[1]).not.toBe(selected[1])
    expect(deselected[1]?.selected).toBe(false)
  })

  test('rebuilds only domain-changed edges while preserving renderer-local fields', () => {
    const document = createDocument()
    const firstEdge = requireDefined(document.edges[0], 'Expected the first domain edge.')
    const domainEdges = [
      firstEdge,
      {
        ...structuredClone(firstEdge),
        id: 'edge-prompt-2-video-1',
        sourceNodeId: 'prompt-2',
        order: 1,
      },
    ]
    const previous = toFlowEdges(domainEdges).map((edge, index) => ({
      ...edge,
      animated: index === 1,
      selected: index === 0,
    }))
    const changed = structuredClone(domainEdges)
    const changedSecond = requireDefined(changed[1], 'Expected the second domain edge.')
    changedSecond.sourceNodeId = 'prompt-3'
    changedSecond.targetNodeId = 'video-3'
    changedSecond.order = 7

    const reconciled = reconcileFlowEdges(previous, changed, new Set([firstEdge.id]))

    expect(reconciled[0]).toBe(previous[0])
    expect(reconciled[1]).not.toBe(previous[1])
    expect(reconciled[1]).toMatchObject({
      id: 'edge-prompt-2-video-1',
      source: 'prompt-3',
      target: 'video-3',
      data: { order: 7 },
      animated: true,
      selected: false,
    })
  })

  test('preserves surviving flow edge identities across add delete and reorder', () => {
    const document = createDocument()
    const firstEdge = requireDefined(document.edges[0], 'Expected the first domain edge.')
    const secondEdge = {
      ...structuredClone(firstEdge),
      id: 'edge-prompt-2-video-1',
      sourceNodeId: 'prompt-2',
      order: 1,
    }
    const previous = toFlowEdges([firstEdge, secondEdge])
    const addedEdge = {
      ...structuredClone(firstEdge),
      id: 'edge-prompt-3-video-1',
      sourceNodeId: 'prompt-3',
      order: 2,
    }

    const reconciled = reconcileFlowEdges(previous, [structuredClone(secondEdge), addedEdge], new Set())

    expect(reconciled.map((edge) => edge.id)).toEqual(['edge-prompt-2-video-1', 'edge-prompt-3-video-1'])
    expect(reconciled[0]).toBe(previous[1])
    expect(reconciled[1]).not.toBe(previous[0])
    expect(reconciled[1]).not.toBe(previous[1])
  })

  test('applies positions and removals immutably while ignoring selection', () => {
    const document = createDocument()
    const originalNodes = structuredClone(document.nodes)
    const promptNode = requireDefined(document.nodes[0], 'Expected the prompt domain node.')
    const changes: NodeChange<WorkflowFlowNode>[] = [
      { type: 'select', id: 'prompt-1', selected: true },
      {
        type: 'position',
        id: 'prompt-1',
        position: { x: 180, y: 220 },
        dragging: true,
      },
      { type: 'remove', id: 'video-1' },
    ]

    const updated = applyFlowNodeChanges(changes, document.nodes)

    expect(updated).toEqual([
      {
        ...promptNode,
        position: { x: 180, y: 220 },
      },
    ])
    expect(document.nodes).toEqual(originalNodes)
    const updatedPrompt = requireDefined(updated[0], 'Expected the updated prompt domain node.')
    expect('selected' in updatedPrompt).toBe(false)
  })

  test('never copies React Flow callbacks or React-only state into domain nodes', () => {
    const document = createDocument()
    const promptFlowNode = requireDefined(
      toFlowNodes(document.nodes).find((node) => node.id === 'prompt-1'),
      'Expected the prompt flow node.',
    )
    const replacement = {
      ...promptFlowNode,
      selected: true,
      data: { ...promptFlowNode.data, onRun: () => undefined },
      position: { x: 320, y: 420 },
    } as unknown as WorkflowFlowNode
    const changes: NodeChange<WorkflowFlowNode>[] = [{ type: 'replace', id: 'prompt-1', item: replacement }]

    const updated = applyFlowNodeChanges(changes, document.nodes)

    expect(updated[0]).toEqual({ ...document.nodes[0], position: { x: 320, y: 420 } })
    expect(JSON.parse(JSON.stringify(updated))).toEqual(updated)
    const updatedPrompt = requireDefined(updated[0], 'Expected the updated prompt domain node.')
    expect('onRun' in updatedPrompt.data).toBe(false)
    expect('selected' in updatedPrompt).toBe(false)
  })

  test('applies a 500-node drag batch in one indexed projection without rebuilding untouched nodes', () => {
    const seed = requireDefined(createDocument().nodes[0], 'Expected the seed domain node.')
    const nodes = Array.from({ length: 500 }, (_, index) => ({
      ...structuredClone(seed),
      id: `node-${index}`,
    })) as WorkflowDocument['nodes']
    const changes = Array.from({ length: 250 }, (_, index) => ({
      type: 'position' as const,
      id: `node-${index * 2}`,
      position: { x: index, y: index === 0 ? 0 : -index },
      dragging: false,
    }))

    const updated = applyFlowNodeChanges(changes, nodes)

    expect(updated).toHaveLength(500)
    expect(updated[0]).not.toBe(nodes[0])
    expect(updated[0]?.position).toEqual({ x: 0, y: 0 })
    expect(updated[2]?.position).toEqual({ x: 1, y: -1 })
    expect(updated[1]).toBe(nodes[1])
    expect(updated[499]).toBe(nodes[499])
  })

  test('applies edge removals immutably while ignoring selection and replacement metadata', () => {
    const document = createDocument()
    const originalEdges = structuredClone(document.edges)
    const flowEdge = requireDefined(toFlowEdges(document.edges)[0], 'Expected the flow edge.')
    const changes: EdgeChange<WorkflowFlowEdge>[] = [
      { type: 'select', id: flowEdge.id, selected: true },
      {
        type: 'replace',
        id: flowEdge.id,
        item: {
          ...flowEdge,
          selected: true,
          data: { order: 99, onDelete: () => undefined },
        } as unknown as WorkflowFlowEdge,
      },
    ]

    const unchanged = applyFlowEdgeChanges(changes, document.edges)
    const removed = applyFlowEdgeChanges([{ type: 'remove', id: flowEdge.id }], unchanged)

    expect(unchanged).toEqual(document.edges)
    expect(unchanged).not.toBe(document.edges)
    expect(removed).toEqual([])
    expect(document.edges).toEqual(originalEdges)
    expect(JSON.parse(JSON.stringify(unchanged))).toEqual(unchanged)
  })
})

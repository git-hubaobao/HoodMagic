import { describe, expect, it } from 'vitest'

import {
  assertCanvasCommandEnvelope,
  type CanvasOperation,
  InvalidCanvasCommandError,
  invertCanvasOperations,
  rebaseCanvasOperations,
  reduceCanvasOperations,
} from './canvasOperations'
import type { WorkflowDocument } from './shared/types/workflow'
import { createPrimaryWorkflow } from './workflow'

const requireDefined = <T>(value: T | null | undefined, message: string): T => {
  if (value == null) {
    throw new Error(message)
  }
  return value
}

describe('canvas operations', () => {
  it('stores disconnected diagnostics without admitting executable edges, and preserves them through delete/undo', () => {
    const workflow = createPrimaryWorkflow('archived-records')
    const edge = { ...workflow.edges[0]!, id: 'disconnected', sourceNodeId: 'missing-source', binding: { mode: 'follow_active' as const, sourceNodeId: 'missing-source' } }
    expect(() => reduceCanvasOperations(workflow, [{ type: 'connect_edges', edges: [edge] }])).toThrow('missing node')
    const store: CanvasOperation = { type: 'replace_archived_edges', edges: [edge] }
    const archived = reduceCanvasOperations(workflow, [store]).workflow
    expect(archived.edges).toEqual(workflow.edges)
    expect(archived.archivedEdges).toEqual([edge])
    expect(reduceCanvasOperations(archived, invertCanvasOperations(workflow, [store])).workflow.archivedEdges).toEqual([])
    const remove: CanvasOperation = { type: 'remove_nodes', nodeIds: [edge.targetNodeId] }
    const removed = reduceCanvasOperations(archived, [remove]).workflow
    expect(removed.archivedEdges).toEqual([])
    expect(reduceCanvasOperations(removed, invertCanvasOperations(archived, [remove])).workflow).toEqual(archived)
  })
  it('edits document text independently from the prompt and supports undo/redo', () => {
    const workflow: WorkflowDocument = { ...createPrimaryWorkflow('text-document'), nodes: [{
      id: 'text-1', type: 'text_generation', position: { x: 20, y: 30 },
      data: { label: 'Text', prompt: 'Generate a summary', documentText: 'Original', providerId: '', model: '', temperature: 0.7, maxTokens: 256 },
    }], edges: [] }
    const operation: CanvasOperation = { type: 'edit_text_document', nodeId: 'text-1', documentText: '# Edited\n中文正文' }
    const edited = reduceCanvasOperations(workflow, [operation]).workflow
    expect(edited.nodes[0]?.data).toMatchObject({ prompt: 'Generate a summary', documentText: '# Edited\n中文正文' })
    const undo = invertCanvasOperations(workflow, [operation])
    expect(reduceCanvasOperations(edited, undo).workflow).toEqual(workflow)
    expect(rebaseCanvasOperations(workflow, edited, [operation])).toEqual([operation])
    expect(() => reduceCanvasOperations(workflow, [{ ...operation, nodeId: 'missing' }])).toThrow('text node')
  })

  it('applies an ordered mutation batch and reports changed entities', () => {
    const workflow = createPrimaryWorkflow('canvas-operations', '2026-07-29T00:00:00.000Z')
    const prompt = requireDefined(workflow.nodes[0], 'Expected the primary prompt node.')
    if (prompt.type !== 'prompt') throw new Error('Expected the primary prompt node.')
    const initialEdge = requireDefined(workflow.edges[0], 'Expected the primary workflow edge.')
    const result = reduceCanvasOperations(workflow, [
      { type: 'move_nodes', positions: { [prompt.id]: { x: 40, y: 50 } } },
      {
        type: 'replace_nodes',
        nodes: [
          {
            ...prompt,
            position: { x: 40, y: 50 },
            data: { ...prompt.data, text: 'Persist this command.' },
          },
        ],
      },
      { type: 'remove_nodes', nodeIds: ['video-1'] },
    ])

    expect(result.workflow.nodes).toEqual([
      {
        ...prompt,
        position: { x: 40, y: 50 },
        data: { ...prompt.data, text: 'Persist this command.' },
      },
    ])
    expect(result.workflow.edges).toEqual([])
    expect(result.changedNodeIds).toEqual(['prompt-1', 'video-1'])
    expect(result.changedEdgeIds).toEqual([initialEdge.id])
    expect(workflow.nodes).toHaveLength(2)
  })

  it('rejects duplicate entities and references to missing nodes', () => {
    const workflow = createPrimaryWorkflow('canvas-invalid')
    const existingNode = requireDefined(workflow.nodes[0], 'Expected a primary workflow node.')
    expect(() => reduceCanvasOperations(workflow, [{ type: 'add_nodes', nodes: [existingNode] }])).toThrow(
      InvalidCanvasCommandError,
    )
    expect(() =>
      reduceCanvasOperations(workflow, [{ type: 'move_nodes', positions: { missing: { x: 0, y: 0 } } }]),
    ).toThrow('missing node')
  })

  it('validates command identity, revision and non-empty budget', () => {
    expect(() =>
      assertCanvasCommandEnvelope({
        commandId: 'command-1',
        workflowId: 'workflow-1',
        expectedGraphRevision: 0,
        operations: [{ type: 'disconnect_edges', edgeIds: [] }],
      }),
    ).not.toThrow()
    expect(() =>
      assertCanvasCommandEnvelope({
        commandId: ' bad ',
        workflowId: 'workflow-1',
        expectedGraphRevision: 0,
        operations: [],
      }),
    ).toThrow(InvalidCanvasCommandError)
  })

  it('rejects the original ASCII control range without rejecting adjacent Unicode', () => {
    for (const commandId of ['command\u0000', 'command\u001f', 'command\u007f']) {
      expect(() =>
        assertCanvasCommandEnvelope({
          commandId,
          workflowId: 'workflow-1',
          expectedGraphRevision: 0,
          operations: [{ type: 'disconnect_edges', edgeIds: [] }],
        }),
      ).toThrow(InvalidCanvasCommandError)
    }

    expect(() =>
      assertCanvasCommandEnvelope({
        commandId: 'command\u0080',
        workflowId: 'workflow-1',
        expectedGraphRevision: 0,
        operations: [{ type: 'disconnect_edges', edgeIds: [] }],
      }),
    ).not.toThrow()
  })

  it('inverts mixed graph operations including removed-node edge cascades', () => {
    const workflow = createPrimaryWorkflow('canvas-operation-inverse')
    const prompt = workflow.nodes.find((node) => node.id === 'prompt-1')
    const video = workflow.nodes.find((node) => node.id === 'video-1')
    if (prompt?.type !== 'prompt' || !video) throw new Error('Expected primary workflow graph.')
    const addedPrompt = { ...structuredClone(prompt), id: 'prompt-added', position: { x: 520, y: 90 } }
    const addedEdge = {
      id: 'edge-added',
      sourceNodeId: addedPrompt.id,
      sourceHandle: 'text' as const,
      targetNodeId: video.id,
      targetHandle: 'prompt' as const,
      order: 1,
    }
    const operations: readonly CanvasOperation[] = [
      { type: 'add_nodes', nodes: [addedPrompt] },
      { type: 'connect_edges', edges: [addedEdge] },
      { type: 'move_nodes', positions: { [video.id]: { x: 700, y: 240 } } },
      {
        type: 'replace_nodes',
        nodes: [{ ...structuredClone(prompt), data: { ...prompt.data, text: 'updated prompt' } }],
      },
      { type: 'remove_nodes', nodeIds: [video.id] },
    ]

    const changed = reduceCanvasOperations(workflow, operations).workflow
    const inverse = invertCanvasOperations(workflow, operations)

    expect(reduceCanvasOperations(changed, inverse).workflow).toEqual(workflow)
    expect(inverse[0]).toEqual({
      type: 'restore_nodes',
      nodes: [{ ...video, position: { x: 700, y: 240 } }],
      insertAt: 1,
    })
    expect(inverse[1]).toMatchObject({ type: 'connect_edges' })
  })

  it('restores original node and edge ordering when undoing a leading node deletion', () => {
    const workflow = createPrimaryWorkflow('canvas-operation-leading-delete')
    const leadingNode = requireDefined(workflow.nodes[0], 'Expected a leading workflow node.')
    const leadingEdge = requireDefined(workflow.edges[0], 'Expected a leading workflow edge.')
    const operations: readonly CanvasOperation[] = [{ type: 'remove_nodes', nodeIds: [leadingNode.id] }]

    const changed = reduceCanvasOperations(workflow, operations).workflow
    const inverse = invertCanvasOperations(workflow, operations)

    expect(inverse).toEqual([
      { type: 'restore_nodes', nodes: [leadingNode], insertAt: 0 },
      { type: 'connect_edges', edges: [leadingEdge], insertAt: 0 },
    ])
    expect(reduceCanvasOperations(changed, inverse).workflow).toEqual(workflow)
  })

  it('rejects inversion when a removal references a missing entity', () => {
    const workflow = createPrimaryWorkflow('canvas-operation-invalid-inverse')

    expect(() => invertCanvasOperations(workflow, [{ type: 'remove_nodes', nodeIds: ['missing'] }])).toThrow(
      'Cannot invert remove_nodes with a missing node.',
    )
    expect(() => invertCanvasOperations(workflow, [{ type: 'disconnect_edges', edgeIds: ['missing'] }])).toThrow(
      'Cannot invert disconnect_edges with a missing edge.',
    )
  })

  it('rebases a node replacement without losing authoritative runtime fields', () => {
    const original = createPrimaryWorkflow('canvas-operation-rebase')
    const video = original.nodes.find((node) => node.id === 'video-1')
    if (video?.type !== 'video_generation') throw new Error('Expected video node.')
    const localVideo = { ...structuredClone(video), data: { ...video.data, duration: 8 } }
    const operations: readonly CanvasOperation[] = [{ type: 'replace_nodes', nodes: [localVideo] }]
    const authoritative: WorkflowDocument = {
      ...structuredClone(original),
      revision: 1,
      nodes: original.nodes.map((node) =>
        node.id === video.id && node.type === 'video_generation'
          ? { ...structuredClone(node), data: { ...node.data, selectedRunId: 'run-selected' } }
          : structuredClone(node),
      ),
    }
    const target: WorkflowDocument = {
      ...structuredClone(authoritative),
      nodes: authoritative.nodes.map((node) =>
        node.id === video.id && node.type === 'video_generation'
          ? { ...structuredClone(node), data: { ...node.data, duration: 8 } }
          : structuredClone(node),
      ),
    }

    const rebased = rebaseCanvasOperations(authoritative, target, operations)
    const reduced = reduceCanvasOperations(authoritative, rebased).workflow

    expect(reduced.nodes).toEqual(target.nodes)
    expect(reduced.nodes.find((node) => node.type === 'video_generation')?.data.selectedRunId).toBe('run-selected')
  })

  it('reduces, rebases, and inverts canonical group metadata without touching member nodes', () => {
    const base = createPrimaryWorkflow('canvas-operation-groups')
    const grouped: WorkflowDocument = {
      ...base,
      nodes: base.nodes.map((node) => ({ ...node, groupId: 'group-opening' })),
      groups: [{ id: 'group-opening', name: '开场镜头' }],
    }
    const renamed: WorkflowDocument = {
      ...grouped,
      groups: [{ id: 'group-opening', name: '产品开场' }],
    }
    const operations: readonly CanvasOperation[] = [{ type: 'replace_groups', groups: renamed.groups ?? [] }]

    expect(reduceCanvasOperations(grouped, operations).workflow).toEqual(renamed)
    expect(invertCanvasOperations(grouped, operations)).toEqual([
      { type: 'replace_groups', groups: [{ id: 'group-opening', name: '开场镜头' }] },
    ])
    expect(
      reduceCanvasOperations(
        reduceCanvasOperations(grouped, operations).workflow,
        invertCanvasOperations(grouped, operations),
      ).workflow,
    ).toEqual(grouped)

    const authoritative = { ...grouped, revision: grouped.revision + 1 }
    expect(rebaseCanvasOperations(authoritative, { ...renamed, revision: authoritative.revision }, operations)).toEqual(
      operations,
    )
    expect(() =>
      reduceCanvasOperations(grouped, [
        { type: 'replace_groups', groups: [{ id: 'group-opening', name: ' 产品开场 ' }] },
      ]),
    ).toThrow('replace_groups contains an invalid group')
  })
})

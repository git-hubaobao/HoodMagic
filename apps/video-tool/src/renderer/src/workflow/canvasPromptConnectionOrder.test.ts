import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { connectWorkflowNodes, removeWorkflowEdges } from './canvasModelOperations'

describe('video context connections preserve append order', () => {
  it('assigns monotonically increasing prompt order after another context is removed', () => {
    const initial = createPrimaryWorkflow('context-order')
    const target = initial.nodes.find(node => node.type === 'video_generation')!
    const graph: WorkflowDocument = { ...initial, nodes: [target,
      ...['first', 'second', 'third'].map(id => ({ id, type: 'prompt' as const, position: { x: 0, y: 0 }, data: { label: id, text: id } })),
    ], edges: [] }
    const input = (id: string) => ({ sourceNodeId: id, sourceHandle: 'text' as const, targetNodeId: target.id, targetHandle: 'prompt' as const })
    const first = connectWorkflowNodes(graph, input('first'))
    const second = connectWorkflowNodes(first, input('second'))
    expect(second.edges.map(edge => [edge.sourceNodeId, edge.order])).toEqual([['first', 0], ['second', 1]])
    const third = connectWorkflowNodes(removeWorkflowEdges(second, [second.edges[0]!.id]), input('third'))
    expect(third.edges.map(edge => [edge.sourceNodeId, edge.order])).toEqual([['second', 1], ['third', 2]])
    expect(JSON.parse(JSON.stringify(third)).edges).toEqual(third.edges)
  })
})

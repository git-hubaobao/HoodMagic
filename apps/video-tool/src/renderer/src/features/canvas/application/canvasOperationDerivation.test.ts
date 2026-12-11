import { createCanvasPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { deriveCanvasOperations, sameCanvasGraph, sameCanvasValue } from './canvasOperationDerivation'

describe('Canvas value comparison across persisted transfer events', () => {
  it('ignores object key insertion order recursively without changing values or array order', () => {
    const natural = {
      prompt: 'Accepted historical prompt', count: 4,
      inputs: [{ role: 'source', enabled: false, order: 0 }, { role: 'mask', seed: -1 }],
    }
    const canonical = {
      count: 4, inputs: [{ enabled: false, order: 0, role: 'source' }, { seed: -1, role: 'mask' }],
      prompt: 'Accepted historical prompt',
    }
    expect(JSON.stringify(natural)).not.toBe(JSON.stringify(canonical))
    expect(sameCanvasValue(natural, canonical)).toBe(true)
    expect(sameCanvasValue(canonical, natural)).toBe(true)
  })

  it.each([
    [{ value: false }, { value: true }],
    [{ value: 0 }, { value: -1 }],
    [{ value: 0 }, { value: '0' }],
    [{ value: '' }, {}],
    [{ value: null }, {}],
    [{ value: undefined }, { value: null }],
    [[{ id: 'first' }, { id: 'second' }], [{ id: 'second' }, { id: 'first' }]],
    [[undefined], []],
    [[undefined], [null]],
    [[], {}],
    [null, {}],
  ])('preserves different values, types, explicit fields and ordered arrays (%j vs %j)', (left, right) => {
    expect(sameCanvasValue(left, right)).toBe(false)
    expect(sameCanvasValue(right, left)).toBe(false)
  })
  it('does not derive a replacement from an optional undefined key omitted by JSON persistence', () => {
    const workflow = createCanvasPrimaryWorkflow('optional-draft')
    const node = {
      id: 'video', type: 'video_generation' as const, position: { x: 0, y: 0 },
      data: {
        label: 'Video', resolution: '720p' as const, ratio: '16:9' as const, duration: 5,
        generateAudio: false, enableWebSearch: false, watermark: false, returnLastFrame: false, seed: undefined,
      },
    }
    const draft = { ...workflow, nodes: [node] }
    const saved: WorkflowDocument = JSON.parse(JSON.stringify(draft))
    expect(sameCanvasValue(draft.nodes, saved.nodes)).toBe(true)
    expect(deriveCanvasOperations(saved, draft)).toEqual([])
    expect(deriveCanvasOperations(draft, saved)).toEqual([])
  })

  it('does not derive an editable node/edge/group change from canonical object ordering alone', () => {
    const workflow: WorkflowDocument = {
      ...createCanvasPrimaryWorkflow('target'),
      nodes: [
        { id: 'source', type: 'prompt', position: { x: 0, y: 10 }, data: { label: 'Source', text: 'Accepted' } },
        { id: 'target', type: 'prompt', position: { x: 20, y: 30 }, data: { label: 'Target', text: '' } },
      ],
      edges: [{ id: 'edge', sourceNodeId: 'source', sourceHandle: 'text', targetNodeId: 'target', targetHandle: 'prompt', order: 0 }],
      groups: [{ id: 'group', name: 'Group' }],
    }
    const canonical: WorkflowDocument = {
      ...workflow,
      nodes: workflow.nodes.map((node) => ({
        ...node, position: { y: node.position.y, x: node.position.x },
      })),
      edges: workflow.edges.map((edge) => ({
        order: edge.order, targetHandle: edge.targetHandle, targetNodeId: edge.targetNodeId,
        sourceHandle: edge.sourceHandle, sourceNodeId: edge.sourceNodeId, id: edge.id,
      })),
      groups: [{ name: 'Group', id: 'group' }],
    }
    expect(sameCanvasGraph(workflow, canonical)).toBe(true)
    expect(deriveCanvasOperations(workflow, canonical)).toEqual([])
  })
})

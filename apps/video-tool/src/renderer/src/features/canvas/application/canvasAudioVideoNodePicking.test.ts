import { createPrimaryWorkflow, reduceCanvasOperations, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { commitHistory, createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { canvasMaterialContext } from './canvasMaterialBinding'
import { pickCanvasAudioVideoNode } from './canvasAudioVideoNodePicking'

const fixture = () => {
  const workflow: WorkflowDocument = { ...createPrimaryWorkflow('audio-video-picking'), nodes: [
    { id: 'sound', type: 'audio_generation', position: { x: 320, y: 0 }, data: { label: 'Sound', prompt: '', providerId: '', model: '', audioIntent: 'video_to_sound' } },
    { id: 'old', type: 'video_asset', position: { x: 0, y: 0 }, data: { name: 'Old video', status: 'Active', namespace: 'hoodmagic', assetId: 'asset-old', assetUrl: 'asset://old' } },
    { id: 'new', type: 'video_asset', position: { x: 0, y: 240 }, data: { name: 'New video', status: 'Active', namespace: 'hoodmagic', assetId: 'asset-new', assetUrl: 'asset://new' } },
  ], edges: [{ id: 'old-reference', sourceNodeId: 'old', sourceHandle: 'video', targetNodeId: 'sound', targetHandle: 'referenceVideos', order: 0, binding: { mode: 'asset', sourceNodeId: 'old', assetId: 'asset-old' } }] }
  const capabilities = { imageModels: [], videoModels: [], audioModels: [], textModels: [] }
  const intent = { token: 1, targetNodeId: 'sound', sourceNodeId: 'new', targetHandle: 'referenceVideos', mediaType: 'Video', purpose: 'reference', workflowId: workflow.id, projectId: workflow.projectId, context: canvasMaterialContext(workflow.nodes[0]!), capabilities: JSON.stringify(capabilities) } as Parameters<typeof pickCanvasAudioVideoNode>[1]
  const binding = { mode: 'asset' as const, sourceNodeId: 'new', assetId: 'asset-new' }
  return { workflow, capabilities, intent, binding }
}

describe('Canvas single-video replacement through an existing source node', () => {
  it('requires an explicit replacement intent and keeps all existing nodes', () => {
    const f = fixture()
    expect(() => pickCanvasAudioVideoNode(f.workflow, f.intent, f.capabilities, undefined, f.binding)).toThrow('Replace')
    const next = pickCanvasAudioVideoNode(f.workflow, { ...f.intent, replaceEdgeId: 'old-reference' }, f.capabilities, undefined, f.binding)
    expect(next.workflow.nodes).toEqual(f.workflow.nodes)
    expect(next.workflow.edges).toHaveLength(1)
    expect(next.workflow.edges[0]).toMatchObject({ targetNodeId: 'sound', sourceNodeId: 'new', binding: f.binding })
    expect(f.workflow.edges[0]?.sourceNodeId).toBe('old')
    expect(reduceCanvasOperations(f.workflow, next.operations).workflow.edges).toEqual(next.workflow.edges)
    const history = commitHistory(createHistory(f.workflow), next.workflow, next.operations)
    expect(undoHistory(history).present.edges).toEqual(f.workflow.edges)
    expect(redoHistory(undoHistory(history)).present.edges).toEqual(next.workflow.edges)
  })
  it('rejects a stale replacement identity without modifying the graph', () => {
    const f = fixture(), original = structuredClone(f.workflow)
    expect(() => pickCanvasAudioVideoNode(f.workflow, { ...f.intent, replaceEdgeId: 'stale-edge' }, f.capabilities, undefined, f.binding)).toThrow('changed')
    expect(f.workflow).toEqual(original)
  })
})

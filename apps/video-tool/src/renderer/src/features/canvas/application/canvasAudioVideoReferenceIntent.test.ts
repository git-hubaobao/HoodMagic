import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { captureCanvasAudioVideoReferenceIntent, isCurrentCanvasAudioVideoReferenceIntent } from './canvasAudioVideoReferenceIntent'

const workflow = (): WorkflowDocument => ({ ...createPrimaryWorkflow('sound-intent'), nodes: [{ id: 'sound', type: 'audio_generation', position: { x: 0, y: 0 }, data: { label: 'Sound', prompt: '', providerId: '', model: '', audioIntent: 'video_to_sound' } }], edges: [] })

describe('Canvas audio video material intent', () => {
  it('keeps graph moves and save revisions compatible with the same editor intent', () => {
    const base = workflow(), captured = captureCanvasAudioVideoReferenceIntent(base, 'sound')!
    expect(isCurrentCanvasAudioVideoReferenceIntent({ ...base, revision: base.revision + 1, nodes: [{ ...base.nodes[0]!, position: { x: 200, y: 0 } }] }, captured)).toBe(true)
  })
  it('rejects workspace, node, mode, model, prompt and reference changes during an import', () => {
    const base = workflow(), captured = captureCanvasAudioVideoReferenceIntent(base, 'sound')!
    for (const changed of [
      { ...base, projectId: 'another-workspace' }, { ...base, id: 'another-canvas' }, { ...base, nodes: [] },
      { ...base, nodes: [{ ...base.nodes[0]!, data: { ...base.nodes[0]!.data, audioIntent: 'speech' } }] },
      { ...base, nodes: [{ ...base.nodes[0]!, data: { ...base.nodes[0]!.data, modelConfigId: 'selected-after-open' } }] },
      { ...base, nodes: [{ ...base.nodes[0]!, data: { ...base.nodes[0]!.data, prompt: 'new input' } }] },
      { ...base, edges: [{ id: 'other-video', sourceNodeId: 'other', sourceHandle: 'video', targetNodeId: 'sound', targetHandle: 'referenceVideos', order: 0, binding: { mode: 'asset', sourceNodeId: 'other', assetId: 'other' } }] },
    ] as WorkflowDocument[]) expect(isCurrentCanvasAudioVideoReferenceIntent(changed, captured)).toBe(false)
  })
  it('captures the exact edge to replace and rejects a late return for an already-replaced edge', () => {
    const base = workflow()
    base.edges = [{ id: 'original', sourceNodeId: 'video', sourceHandle: 'video', targetNodeId: 'sound', targetHandle: 'referenceVideos', order: 0, binding: { mode: 'asset', sourceNodeId: 'video', assetId: 'video' } }]
    const captured = captureCanvasAudioVideoReferenceIntent(base, 'sound')!
    expect(captured.replaceEdgeId).toBe('original')
    expect(isCurrentCanvasAudioVideoReferenceIntent({ ...base, edges: [{ ...base.edges[0]!, id: 'newer-replacement' }] }, captured)).toBe(false)
  })
})

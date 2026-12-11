import { describe, expect, it } from 'vitest'
import type { WorkflowEdge, WorkflowEditSequenceNode, WorkflowLocalMediaRecipeNode, WorkflowSequenceTrackEdge, WorkflowVideoAssetNode } from './shared/types/workflow'
import { createCanvasPrimaryWorkflow, sanitizeWorkflowArchiveDocument, sanitizeWorkflowDocument, validateWorkflowArchiveDocument, validateWorkflowConnection } from './workflow'
import { migrateWorkflowEdgeBindings, sanitizeWorkflowEdge } from './workflowEdge'

const position = { x: 0, y: 0 }
const video: WorkflowVideoAssetNode = {
  id: 'original', type: 'video_asset', position,
  data: { assetId: 'video-asset', assetUrl: 'hoodmagic-test://original', name: 'Original', status: 'Active', namespace: 'hoodmagic' },
}
const split: WorkflowLocalMediaRecipeNode = {
  id: 'split', type: 'local_media_recipe', position, data: { name: 'Separate', recipe: { kind: 'separate_av' } },
}
const sequence: WorkflowEditSequenceNode = {
  id: 'sequence', type: 'edit_sequence', position,
  data: { name: 'Sequence', sequence: { id: 'timeline', revision: 1, tracks: [{ id: 'picture-track', kind: 'video', clips: [] }] } },
}
const picture = {
  id: 'picture-edge', sourceNodeId: split.id, targetNodeId: sequence.id,
  sourceHandle: 'silentVideo', targetHandle: 'sequencePicture', order: 0,
} satisfies WorkflowSequenceTrackEdge
const audio = {
  ...picture, id: 'audio-edge', sourceHandle: 'separatedAudio', targetHandle: 'sequenceAudio',
} satisfies WorkflowSequenceTrackEdge
const workflow = (edges: WorkflowEdge[] = []) => ({ ...createCanvasPrimaryWorkflow('project'), nodes: [video, split, sequence], edges })

describe('symbolic separate_av sequence tracks', () => {
  it('round-trips both edge identities without bindings and retains ordinary input behavior', () => {
    const localInput: WorkflowEdge = {
      id: 'input', sourceNodeId: video.id, targetNodeId: split.id, sourceHandle: 'video', targetHandle: 'localMedia', order: 0,
    }
    const original: WorkflowEdge = { ...localInput, id: 'media', targetNodeId: sequence.id, targetHandle: 'sequenceMedia' }
    const graph = workflow([localInput, original, picture, audio])
    const saved = JSON.parse(JSON.stringify(graph))
    const expected = [
      { ...localInput, binding: { mode: 'follow_active', sourceNodeId: video.id } },
      { ...original, binding: { mode: 'follow_active', sourceNodeId: video.id } },
      picture, audio,
    ]
    expect(sanitizeWorkflowDocument(saved)?.edges).toEqual(expected)
    expect(migrateWorkflowEdgeBindings(sanitizeWorkflowArchiveDocument(saved)!).edges).toEqual(expected)
    expect(validateWorkflowArchiveDocument(graph)).toEqual({ ok: true })
  })

  it('rejects mismatched handles, ordering, and concrete data', () => {
    for (const edge of [
      { ...picture, targetHandle: 'sequenceAudio' },
      { ...picture, targetHandle: 'sequenceMedia' },
      { ...picture, sourceHandle: 'video' },
      { ...picture, order: 1 },
      { ...picture, inputRole: 'first_frame' },
      { ...picture, binding: { mode: 'follow_active', sourceNodeId: split.id } },
      { ...picture, binding: { mode: 'asset', sourceNodeId: split.id, assetId: 'foreign-asset' } },
      { ...picture, localFilePath: 'C:/example/video.mp4' },
    ]) expect(sanitizeWorkflowEdge(edge)).toBeUndefined()
  })

  it('requires the actual recipe kind and timeline endpoint and enforces one edge per track handle', () => {
    const alternate = { ...split, id: 'split-2' }
    const frameExtraction: WorkflowLocalMediaRecipeNode = {
      ...split, id: 'extract', data: { name: 'Frame', recipe: { kind: 'extract_frame', frame: { mode: 'first' } } },
    }
    const graph = workflow([picture, audio])
    graph.nodes.push(alternate, frameExtraction)
    for (const edge of [
      { ...picture, id: 'wrong-source', sourceNodeId: video.id },
      { ...picture, id: 'wrong-kind', sourceNodeId: frameExtraction.id },
      { ...picture, id: 'wrong-target', targetNodeId: video.id },
    ]) expect(validateWorkflowConnection(graph, edge)).toMatchObject({ ok: false, issues: [{ code: 'invalid_sequence_track_source' }] })
    const duplicate = { ...picture, id: 'another-picture', sourceNodeId: alternate.id }
    expect(validateWorkflowConnection(graph, duplicate)).toMatchObject({ ok: false, issues: [{ code: 'duplicate_sequence_track_source' }] })
    expect(sanitizeWorkflowArchiveDocument({ ...graph, edges: [...graph.edges, duplicate] })).toBeUndefined()
    expect(validateWorkflowConnection(workflow(), picture)).toEqual({ ok: true })
  })
})

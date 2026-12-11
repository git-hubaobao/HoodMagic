import { createPrimaryWorkflow, reduceCanvasOperations, sanitizeWorkflowDocument, type AssetItem, type WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { commitHistory, createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { bindCanvasMaterials } from './canvasMaterialBinding'

const asset = (id: string, assetType: 'Video' | 'Image' = 'Video'): AssetItem => ({ id, name: id, assetType, status: 'Active', namespace: 'hoodmagic', assetUrl: `asset://${id}`, url: `asset://${id}` }) as AssetItem
const draft = () => {
  const node: WorkflowAudioGenerationNode = { id: 'sound', type: 'audio_generation', position: { x: 480, y: 80 }, data: { label: 'Sound', labelMode: 'custom', prompt: '', providerId: '', model: '', audioIntent: 'video_to_sound' } }
  return { ...createPrimaryWorkflow('sound-material'), nodes: [node], edges: [] }
}

describe('Canvas video-to-sound material command', () => {
  it('creates a fixed video source and keeps the unconfigured audio node unchanged in one replayable batch', () => {
    const base = draft(), original = structuredClone(base)
    const result = bindCanvasMaterials(base, 'sound', [asset('first')], 'reference')
    expect(base).toEqual(original)
    expect(result.next.nodes.find((node) => node.id === 'sound')).toEqual(base.nodes[0])
    expect(result.next.nodes.filter((node) => node.type === 'video_asset')).toHaveLength(1)
    expect(result.next.edges[0]).toMatchObject({ targetNodeId: 'sound', sourceHandle: 'video', targetHandle: 'referenceVideos', binding: { mode: 'asset', assetId: 'first' } })
    const replay = reduceCanvasOperations(base, result.operations).workflow
    expect(replay.nodes).toEqual(result.next.nodes)
    expect(replay.edges).toEqual(result.next.edges)
    const reopened = sanitizeWorkflowDocument(JSON.parse(JSON.stringify(replay)))!
    expect(reopened.nodes.find((node) => node.id === 'sound')).toEqual(base.nodes[0])
    expect(reopened.edges).toEqual(replay.edges)
  })

  it('replaces only the captured edge and preserves both originals across undo and redo', () => {
    const base = draft()
    const first = bindCanvasMaterials(base, 'sound', [asset('first')], 'reference')
    const previous = structuredClone(first.next)
    const replacement = bindCanvasMaterials(first.next, 'sound', [asset('second')], 'reference', first.next.edges[0]!.id)
    expect(first.next).toEqual(previous)
    expect(replacement.next.edges).toHaveLength(1)
    expect(replacement.next.edges[0]!.binding).toMatchObject({ mode: 'asset', assetId: 'second' })
    expect(replacement.next.nodes.some((node) => node.id === first.next.edges[0]!.sourceNodeId)).toBe(true)
    let history = commitHistory(createHistory(base), first.next, first.operations)
    history = commitHistory(history, replacement.next, replacement.operations)
    history = undoHistory(history)
    expect(history.present.edges).toEqual(first.next.edges)
    expect(history.present.nodes).toEqual(first.next.nodes)
    history = redoHistory(history)
    expect(history.present.edges).toEqual(replacement.next.edges)
    expect(history.present.nodes).toEqual(replacement.next.nodes)
  })

  it('rejects a second input, invalid type, stale replacement and partial batch without touching the old graph', () => {
    const first = bindCanvasMaterials(draft(), 'sound', [asset('first')], 'reference').next
    const old = structuredClone(first)
    expect(() => bindCanvasMaterials(first, 'sound', [asset('second')], 'reference')).toThrow('替换')
    expect(() => bindCanvasMaterials(first, 'sound', [asset('image', 'Image')], 'reference', first.edges[0]!.id)).toThrow('类型')
    expect(() => bindCanvasMaterials(first, 'sound', [asset('second')], 'reference', 'stale-edge')).toThrow('引用已变化')
    expect(() => bindCanvasMaterials(first, 'sound', [asset('second'), asset('third')], 'reference', first.edges[0]!.id)).toThrow('一份视频')
    expect(first).toEqual(old)
  })
})

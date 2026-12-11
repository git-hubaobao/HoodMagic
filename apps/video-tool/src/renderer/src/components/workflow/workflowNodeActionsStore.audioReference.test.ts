import { createPrimaryWorkflow, type AssetItem, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { captureCanvasAudioVideoReferenceIntent } from '../../features/canvas/application/canvasAudioVideoReferenceIntent'
import type { WorkflowNodeActions } from './workflowNodeActionTypes'
import { createWorkflowNodeActionsStore } from './workflowNodeActionsStore'

const workflow = (): WorkflowDocument => ({
  ...createPrimaryWorkflow('audio-reference-actions'),
  nodes: [{ id: 'sound', type: 'audio_generation', position: { x: 0, y: 0 }, data: {
    label: 'Sound', prompt: '', providerId: '', model: '', audioIntent: 'video_to_sound',
  } }],
  edges: [],
})
const actions = (): WorkflowNodeActions => ({
  language: 'en', workflow: workflow(), mutationsDisabled: false,
  runsByNodeId: new Map(), runningNodeIds: new Set(), modifiedNodeIds: new Set(),
  getMentionCandidates: () => [], hasMentionConsumers: () => false,
  onPromptChange: () => {}, onPromptMentionSelect: () => false, onRunNode: () => {},
  getRunDisabledReason: () => undefined,
})
const asset = { id: 'video', name: 'Synthetic video', assetType: 'Video', status: 'Active', namespace: 'hoodmagic', assetUrl: 'asset://video', url: 'asset://video' } as AssetItem
type BindReference = NonNullable<WorkflowNodeActions['onBindAudioVideoReference']>

describe('node action projection for audio video references', () => {
  it('notifies on availability changes and makes a retained action harmless after removal', async () => {
    const initial = actions(), store = createWorkflowNodeActionsStore(initial), changed = vi.fn()
    expect(store.getSnapshot('sound').onBindAudioVideoReference).toBeUndefined()
    const unsubscribe = store.subscribe('sound', changed)
    const bind = vi.fn<BindReference>().mockResolvedValue(true)
    store.update({ ...initial, onBindAudioVideoReference: bind })
    expect(changed).toHaveBeenCalledOnce()
    const retained = store.getSnapshot('sound').onBindAudioVideoReference!
    const intent = captureCanvasAudioVideoReferenceIntent(initial.workflow, 'sound')!
    const stillCurrent = () => true
    await expect(retained(asset, intent, stillCurrent)).resolves.toBe(true)
    expect(bind).toHaveBeenCalledWith(asset, intent, stillCurrent)

    store.update(initial)
    expect(changed).toHaveBeenCalledTimes(2)
    expect(store.getSnapshot('sound').onBindAudioVideoReference).toBeUndefined()
    await expect(retained(asset, intent, stillCurrent)).resolves.toBe(false)
    expect(bind).toHaveBeenCalledOnce()

    store.update({ ...initial, onBindAudioVideoReference: bind })
    expect(changed).toHaveBeenCalledTimes(3)
    expect(store.getSnapshot('sound').onBindAudioVideoReference).toBe(retained)
    unsubscribe()
  })

  it('routes a stable node callback to the current selection owner and preserves its async result', async () => {
    const initial = actions(), first = vi.fn<BindReference>().mockResolvedValue(true)
    const store = createWorkflowNodeActionsStore({ ...initial, onBindAudioVideoReference: first })
    const projected = store.getSnapshot('sound'), changed = vi.fn()
    store.subscribe('sound', changed)
    const intent = captureCanvasAudioVideoReferenceIntent(initial.workflow, 'sound')!
    const selectionIsCurrent = () => false
    const second = vi.fn<BindReference>().mockResolvedValue(false)
    store.update({ ...initial, onBindAudioVideoReference: second })
    expect(changed).not.toHaveBeenCalled()
    expect(store.getSnapshot('sound')).toBe(projected)
    await expect(projected.onBindAudioVideoReference!(asset, intent, selectionIsCurrent)).resolves.toBe(false)
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledWith(asset, intent, selectionIsCurrent)

    const failure = new Error('Main rejected a stale reference')
    second.mockRejectedValueOnce(failure)
    await expect(projected.onBindAudioVideoReference!(asset, intent, selectionIsCurrent)).rejects.toBe(failure)
  })
})

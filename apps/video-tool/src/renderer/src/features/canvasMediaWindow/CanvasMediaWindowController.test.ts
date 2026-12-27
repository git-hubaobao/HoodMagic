import { getVideoModelInputRules } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type {
  CanvasMediaWindowApi,
  CanvasMediaWindowDraft,
  CanvasMediaWindowSession,
} from '../../../../shared/ipc/canvasMediaWindow'
import type { RendererGenerationRuntimeModelDto } from '../../../../shared/providerConfigurationV5Contracts'
import { createMediaWindowEditorDraft, isEditableImageModel } from '../mediaWindow/MediaWindowEditorModel'
import { canvasEditorSnapshot, CanvasMediaWindowController } from './CanvasMediaWindowController'

const imageModel: Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'image' }> = {
  modelConfigId: 'canvas-image-model',
  mediaKind: 'image',
  display: { groupLabel: 'Canvas provider', modelLabel: 'Canvas edit model' },
  readiness: 'ready',
  surfaces: { chat: 'unavailable', canvas: 'ready' },
  capabilities: {
    maskedEdit: true,
    textToImage: true,
    referenceImage: true,
    maxReferenceImages: 1,
    supportedSizes: ['1024x1024'],
    supportedQualities: ['auto'],
    supportedFormats: ['png'],
    maxOutputCount: 1,
  },
}
const initial = (): CanvasMediaWindowSession => ({
  sessionId: 'canvas-session',
  workspaceItemId: 'original-canvas',
  workflowId: 'original-workflow',
  nodeId: 'original-node',
  source: { kind: 'generation_artifact', runId: 'V1-run', artifactId: 'V1-image' },
  target: { kind: 'derived' },
  initialMode: 'edit',
  kind: 'image',
  mediaUrl: 'hoodmagic-image://artifact/V1-image',
  title: 'V1 original',
  mode: 'edit',
  theme: 'light',
  language: 'en',
  availability: 'available',
  models: [imageModel],
  originalModelConfigId: imageModel.modelConfigId,
  draftRevision: 0,
  workflowRevision: 10,
  submission: { status: 'idle' },
})
const clone = <T>(value: T): T => structuredClone(value)
const settle = async () => {
  for (let i = 0; i < 10; ++i) await Promise.resolve()
}
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
function mount(overrides: Partial<CanvasMediaWindowApi> = {}, base = initial()) {
  let session = clone(base)
  let changed: ((value: CanvasMediaWindowSession) => void) | undefined
  let playback: Parameters<CanvasMediaWindowApi['onPlaybackChanged']>[0] | undefined
  const removed = vi.fn()
  const api: CanvasMediaWindowApi = {
    readSession: vi.fn(async () => clone(session)),
    onSessionChanged: vi.fn((callback) => {
      changed = callback
      return removed
    }),
    onPlaybackChanged: vi.fn((callback) => {
      playback = callback
      return removed
    }),
    setMode: vi.fn(async ({ mode }) => {
      session.mode = mode
      return clone(session)
    }),
    saveDraft: vi.fn(async ({ draft, expectedDraftRevision }) => {
      if (expectedDraftRevision !== session.draftRevision) throw Error('private conflict details')
      session.draft = clone(draft)
      session.draftRevision++
      return clone(session)
    }),
    submit: vi.fn<CanvasMediaWindowApi['submit']>(async ({ commandId }) => ({
      status: 'accepted',
      commandId,
      workflowId: session.workflowId,
      nodeId: 'derived-editor',
      runId: 'canvas-run',
    })),
    recoverSubmission: vi.fn<CanvasMediaWindowApi['recoverSubmission']>(async () => ({ status: 'acceptance_unknown' })),
    cancelGeneration: vi.fn<CanvasMediaWindowApi['cancelGeneration']>(async () => ({
      status: 'accepted',
      workflowId: session.workflowId,
      nodeId: 'derived-editor',
      runId: 'canvas-run',
      runStatus: 'cancelled',
    })),
    download: vi.fn(async () => ({ cancelled: true })),
    close: vi.fn(async () => {}),
    markDraftChanged: vi.fn(async () => {}),
    notifyPlayback: vi.fn(async () => {}),
    listAssets: vi.fn(async () => []),
    importLocalAssets: vi.fn(async () => ({ cancelled: true, items: [] })),
    importVideoDocument: vi.fn(async () => ({ cancelled: true })),
    captureVideoAnnotationFrame: vi.fn(async () => {
      throw Error('No video fixture')
    }),
    loadVideoAnnotationDocument: vi.fn(async () => {
      throw Error('No annotation fixture')
    }),
    saveVideoAnnotationDocument: vi.fn(async () => {
      throw Error('No annotation fixture')
    }),
    projectVideoAnnotationDocument: vi.fn(async () => []),
    saveVideoAnnotationTarget: vi.fn(async () => { throw Error('No annotation target fixture') }),
    ...overrides,
  }
  const controller = new CanvasMediaWindowController(api)
  const dispose = controller.connect()
  return {
    api,
    controller,
    dispose,
    removed,
    publish(value: Partial<CanvasMediaWindowSession>) {
      session = { ...session, ...value }
      changed?.(clone(session))
    },
    otherPlayback() {
      playback?.({ playerId: 'other-child', webContentsId: 2 })
    },
    playbackEvent(event: Parameters<Parameters<CanvasMediaWindowApi['onPlaybackChanged']>[0]>[0]) {
      playback?.(event)
    },
  }
}
const imageDraft = (controller: CanvasMediaWindowController, prompt: string): CanvasMediaWindowDraft => {
  const value = controller.getSnapshot().draft
  if (value?.kind !== 'image') throw Error('Image fixture unavailable')
  return { ...value, prompt }
}

describe('independent Canvas child controller', () => {
  it('does not advance the authored CAS base on another window passive saved-draft event', async () => {
    const { controller, api, publish, dispose } = mount()
    await settle()
    controller.updateDraft(imageDraft(controller, 'Local unsaved description'), true)
    publish({ draftRevision: 1, draft: imageDraft(controller, 'Other owner saved description') })
    await expect(controller.runAction(controller.getSnapshot().draft!, false)).rejects.toThrow('conflict')
    expect(api.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ expectedDraftRevision: 0 }))
    expect(controller.getSnapshot().dirty).toBe(true)
    const draft = controller.getSnapshot().draft
    expect(draft?.kind === 'image' && draft.prompt).toBe('Local unsaved description')
    expect(api.submit).not.toHaveBeenCalled()
    dispose()
  })
  it('awaits an explicit dirty decision before the main window or workspace can leave', async () => {
    const { controller, api, dispose } = mount()
    await settle()
    controller.updateDraft(imageDraft(controller, 'Unsaved latest text'), true)
    const leaving = controller.prepareLeave()
    let settled = false
    void leaving.then(() => { settled = true })
    await settle()
    expect(settled).toBe(false)
    expect(controller.getSnapshot().leaveIntent).toBe('close')
    expect(api.close).not.toHaveBeenCalled()
    await controller.discard()
    await leaving
    expect(api.close).toHaveBeenCalledOnce()
    expect(api.cancelGeneration).not.toHaveBeenCalled()
    dispose()
  })
  it('cancels a pending main-window leave when the user keeps editing', async () => {
    const { controller, api, dispose } = mount()
    await settle()
    controller.updateDraft(imageDraft(controller, 'Retain this draft'), true)
    const leaving = controller.prepareLeave()
    const rejected = expect(leaving).rejects.toThrow('cancelled')
    controller.keepEditing()
    await rejected
    expect(controller.getSnapshot().dirty).toBe(true)
    const draft = controller.getSnapshot().draft
    expect(draft?.kind === 'image' && draft.prompt).toBe('Retain this draft')
    expect(api.close).not.toHaveBeenCalled()
    dispose()
  })
  it('does not release the main-window leave barrier after a failed save', async () => {
    const { controller, api, dispose } = mount({ saveDraft: vi.fn(async () => { throw Error('Revision conflict') }) })
    await settle()
    controller.updateDraft(imageDraft(controller, 'Text retained on conflict'), true)
    const leaving = controller.prepareLeave()
    const cancelled = expect(leaving).rejects.toThrow('cancelled')
    controller.saveBeforeLeave()
    await expect(controller.runAction(controller.getSnapshot().draft!, false)).rejects.toThrow('Revision conflict')
    expect(controller.getSnapshot().dirty).toBe(true)
    expect(api.close).not.toHaveBeenCalled()
    controller.prepareLeave()
    expect(controller.getSnapshot().leaveIntent).toBe('close')
    controller.keepEditing()
    await cancelled
    dispose()
  })
  it('reuses a pinned image model only when the current Canvas admits it', () => {
    const unavailable = { ...imageModel, surfaces: { ...imageModel.surfaces, canvas: 'unavailable' as const } }
    expect(isEditableImageModel(imageModel, 'canvas')).toBe(true)
    expect(isEditableImageModel(unavailable, 'canvas')).toBe(false)
    const first = createMediaWindowEditorDraft(canvasEditorSnapshot(initial()))
    const second = createMediaWindowEditorDraft(canvasEditorSnapshot({
      ...initial(), sessionId: 'second-session', workspaceItemId: 'second-canvas', workflowId: 'second-workflow',
      models: [unavailable], source: { kind: 'generation_artifact', runId: 'V2-run', artifactId: 'V2-image' },
    }))
    expect(first.kind === 'image' && first.modelConfigId).toBe(imageModel.modelConfigId)
    expect(second.kind === 'image' && second.modelConfigId).toBe('')
  })
  it('saves only the Canvas draft revision, and explicitly generates for the pinned owner once', async () => {
    const h = mount()
    await settle()
    h.controller.updateDraft(imageDraft(h.controller, 'Canvas authored prompt'), true)
    await h.controller.runAction(imageDraft(h.controller, 'Canvas authored prompt'), false)
    expect(h.api.saveDraft).toHaveBeenCalledWith({
      draft: imageDraft(h.controller, 'Canvas authored prompt'),
      expectedDraftRevision: 0,
    })
    expect(h.api.submit).not.toHaveBeenCalled()
    expect(h.controller.getSnapshot().session?.source).toEqual(initial().source)
    await h.controller.runAction(imageDraft(h.controller, 'Canvas authored prompt'), true)
    await h.controller.runAction(imageDraft(h.controller, 'Canvas authored prompt'), true)
    expect(h.api.submit).toHaveBeenCalledTimes(1)
    expect(h.controller.getSnapshot().session?.submission).toMatchObject({
      status: 'accepted',
      workflowId: 'original-workflow',
      nodeId: 'derived-editor',
      runId: 'canvas-run',
    })
    expect(h.controller.getSnapshot().session?.source).toEqual(initial().source)
    h.dispose()
  })
  it('does not rebind V1 to another node, workflow, session, target, or active V3', async () => {
    for (const change of [
      { nodeId: 'other-node' },
      { workflowId: 'other-canvas' },
      { sessionId: 'second-session' },
      { target: { kind: 'existing' as const, nodeId: 'other-editor' } },
      { source: { kind: 'generation_artifact' as const, runId: 'V3-run', artifactId: 'V3-image' } },
    ]) {
      const h = mount()
      await settle()
      h.controller.updateDraft(imageDraft(h.controller, 'Must retain V1'))
      h.publish(change)
      expect(h.controller.getSnapshot().session?.source).toEqual(initial().source)
      expect(h.controller.getSnapshot().draft).toMatchObject({ prompt: 'Must retain V1' })
      expect(h.controller.getSnapshot().error).toBe('source_changed')
      h.dispose()
    }
  })
  it('keeps local drafts while preferences change and ignores old read responses', async () => {
    const reading = deferred<CanvasMediaWindowSession>()
    const saving = deferred<CanvasMediaWindowSession>()
    const h = mount({ readSession: vi.fn(() => reading.promise), saveDraft: vi.fn(() => saving.promise) })
    h.publish({ theme: 'dark' })
    await settle()
    h.controller.updateDraft(imageDraft(h.controller, 'Own draft'))
    reading.resolve({ ...initial(), theme: 'light' })
    await settle()
    expect(h.controller.getSnapshot().draft).toMatchObject({ prompt: 'Own draft' })
    const action = h.controller.runAction(imageDraft(h.controller, 'Own draft'), false)
    h.publish({ language: 'zh', theme: 'light' })
    saving.resolve({ ...initial(), draftRevision: 1, language: 'en', theme: 'dark' })
    await action
    expect(h.controller.getSnapshot().session).toMatchObject({ language: 'zh', theme: 'light', draftRevision: 1 })
    h.dispose()
  })
  it('keeps drafts on conflicts or missing source, and never creates a fallback task', async () => {
    const h = mount({
      saveDraft: vi.fn(async () => {
        throw Error('private conflict response')
      }),
    })
    await settle()
    h.controller.updateDraft(imageDraft(h.controller, 'Unsaved conflict draft'))
    await expect(h.controller.runAction(imageDraft(h.controller, 'Unsaved conflict draft'), false)).rejects.toThrow()
    expect(h.controller.getSnapshot()).toMatchObject({
      dirty: true,
      error: 'draft_save_failed',
      draft: { prompt: 'Unsaved conflict draft' },
    })
    h.publish({ availability: 'missing' })
    await expect(h.controller.runAction(imageDraft(h.controller, 'Unsaved conflict draft'), true)).rejects.toThrow(
      'validation',
    )
    expect(h.api.submit).not.toHaveBeenCalled()
    h.dispose()
  })
  it('lost acknowledgement is query-only even after another edit, never repeated submit', async () => {
    const h = mount({
      submit: vi.fn(async () => {
        throw Error('lost IPC acknowledgement')
      }),
    })
    await settle()
    h.controller.updateDraft(imageDraft(h.controller, 'Generate V1'))
    await h.controller.runAction(imageDraft(h.controller, 'Generate V1'), true)
    expect(h.api.recoverSubmission).toHaveBeenCalledTimes(1)
    expect(h.controller.getSnapshot().session?.submission?.status).toBe('acceptance_unknown')
    h.controller.updateDraft(imageDraft(h.controller, 'Do not double charge'))
    await h.controller.runAction(imageDraft(h.controller, 'Do not double charge'), true)
    expect(h.api.submit).toHaveBeenCalledTimes(1)
    await h.controller.recover()
    expect(h.api.recoverSubmission).toHaveBeenCalledTimes(2)
    h.dispose()
  })
  it('a foreign submission result cannot be applied to the Canvas owner', async () => {
    const h = mount({
      submit: vi.fn<CanvasMediaWindowApi['submit']>(async () => ({
        status: 'accepted',
        workflowId: 'other-workflow',
        nodeId: 'foreign-node',
      })),
    })
    await settle()
    h.controller.updateDraft(imageDraft(h.controller, 'Own output'))
    await h.controller.runAction(imageDraft(h.controller, 'Own output'), true)
    expect(h.controller.getSnapshot().error).toBe('source_changed')
    expect(h.controller.getSnapshot().session?.workflowId).toBe('original-workflow')
    expect(h.controller.getSnapshot().session?.submission?.status).toBe('submitting')
    h.dispose()
  })
  it('checks result ownership in session broadcasts and retains the already-pinned derived target', async () => {
    const h = mount()
    await settle()
    const draft = imageDraft(h.controller, 'Pin this derived owner')
    h.controller.updateDraft(draft)
    await h.controller.runAction(draft, true)
    const original = h.controller.getSnapshot().session
    h.publish({ submission: { status: 'accepted', workflowId: 'second-workflow', nodeId: 'derived-editor' } })
    expect(h.controller.getSnapshot().session).toBe(original)
    expect(h.controller.getSnapshot().error).toBe('source_changed')
    h.publish({
      targetNodeId: 'another-derived-target',
      submission: { status: 'accepted', workflowId: 'original-workflow', nodeId: 'another-derived-target' },
    })
    expect(h.controller.getSnapshot().session?.targetNodeId).toBe('derived-editor')
    h.dispose()
  })
  it('does not clear a rejected recovery owner or mark a foreign save response as saved', async () => {
    const h = mount({
      recoverSubmission: vi.fn<CanvasMediaWindowApi['recoverSubmission']>(async () => ({
        status: 'accepted',
        workflowId: 'foreign',
        nodeId: 'foreign',
      })),
      saveDraft: vi.fn<CanvasMediaWindowApi['saveDraft']>(async ({ draft }) => ({
        ...initial(),
        sessionId: 'other-child',
        draft,
        draftRevision: 9,
      })),
    })
    await settle()
    await h.controller.recover()
    expect(h.controller.getSnapshot().error).toBe('source_changed')
    h.controller.updateDraft(imageDraft(h.controller, 'Never clear this unsaved draft'))
    await h.controller.runAction(imageDraft(h.controller, 'Never clear this unsaved draft'), false)
    expect(h.controller.getSnapshot()).toMatchObject({
      dirty: true,
      error: 'source_changed',
      draft: { prompt: 'Never clear this unsaved draft' },
      session: { draftRevision: 0 },
    })
    expect(h.api.submit).not.toHaveBeenCalled()
    h.dispose()
  })
  it('ignores its playback echo, pauses for a foreign player and never changes Canvas business state', async () => {
    const h = mount()
    await settle()
    h.controller.updateDraft(imageDraft(h.controller, 'Retain this Canvas draft'))
    const original = h.controller.getSnapshot()
    h.controller.playback(true)
    const ownRequest = vi.mocked(h.api.notifyPlayback).mock.calls.at(-1)?.[0]
    expect(ownRequest).toEqual({ playerId: expect.stringMatching(/^canvas-media-window:/u), playing: true })
    if (!ownRequest) throw Error('Playback request missing')
    h.playbackEvent({ playerId: ownRequest.playerId, webContentsId: 2 })
    expect(h.controller.getSnapshot()).toBe(original)
    h.playbackEvent({ playerId: 'canvas-media-window:other', webContentsId: 3 })
    expect(h.controller.getSnapshot()).toEqual({ ...original, pauseSignal: original.pauseSignal + 1 })
    h.controller.playback(false)
    h.controller.playback(true)
    expect(h.api.notifyPlayback).toHaveBeenLastCalledWith({ ...ownRequest, playing: true })
    expect(h.api.saveDraft).not.toHaveBeenCalled()
    expect(h.api.submit).not.toHaveBeenCalled()
    expect(h.api.cancelGeneration).not.toHaveBeenCalled()
    h.dispose()
    const disposed = h.controller.getSnapshot()
    h.otherPlayback()
    expect(h.controller.getSnapshot()).toBe(disposed)
  })
  it('close/discard is local, never cancels accepted runs, and releases playback subscriptions', async () => {
    const h = mount()
    await settle()
    h.controller.updateDraft(imageDraft(h.controller, 'Unsaved'), true)
    h.controller.requestLeave('close')
    expect(h.api.close).not.toHaveBeenCalled()
    expect(h.controller.getSnapshot().leaveIntent).toBe('close')
    await h.controller.discard()
    expect(h.api.close).toHaveBeenCalledTimes(1)
    expect(h.api.cancelGeneration).not.toHaveBeenCalled()
    h.otherPlayback()
    expect(h.controller.getSnapshot().pauseSignal).toBe(1)
    h.dispose()
    expect(h.removed).toHaveBeenCalledTimes(2)
    expect(h.api.notifyPlayback).toHaveBeenCalledWith(expect.objectContaining({ playing: false }))
  })
  it('retired reference imports and saves cannot write into another child lifetime', async () => {
    const imported = deferred<Awaited<ReturnType<CanvasMediaWindowApi['importLocalAssets']>>>()
    const h = mount({ importLocalAssets: vi.fn(() => imported.promise) })
    await settle()
    const action = h.controller.importLocalAssets({ assetType: 'Image', allowMultiple: false })
    h.dispose()
    imported.resolve({ cancelled: false, items: [] })
    expect(await action).toEqual({ cancelled: true, items: [] })
    expect(h.controller.getSnapshot().assets).toEqual([])
  })
  it('video editing retains its exact source and rejects the retired window generation entry', async () => {
    const model: Extract<RendererGenerationRuntimeModelDto, { mediaKind: 'video' }> = {
      modelConfigId: 'canvas-video-model',
      mediaKind: 'video',
      display: { groupLabel: 'Canvas', modelLabel: 'Canvas video edit' },
      readiness: 'ready',
      surfaces: { chat: 'unavailable', canvas: 'ready' },
      capabilities: {
        operations: { edit: 'ready' },
        annotationEditing: true,
        outputFormats: ['mp4'],
        inputRules: getVideoModelInputRules('doubao-seedance-2-5-260628'),
        supportedResolutions: ['720p'],
        supportedRatios: ['adaptive'],
        durationMin: 1,
        durationMax: 30,
        allowSmartDuration: true,
        supportsAudio: true,
        supportsWebSearch: false,
        supportsLastFrame: false,
        supportsOmniReference: true,
        supportsFirstFrame: false,
        supportsFirstLastFrame: false,
      },
    }
    const source = { kind: 'generation_artifact' as const, runId: 'V1-run', artifactId: 'V1-video' }
    const h = mount(
      {},
      {
        ...initial(),
        kind: 'video',
        source,
        primarySource: source,
        durationSeconds: 3,
        models: [model],
        originalModelConfigId: model.modelConfigId,
      },
    )
    await settle()
    const draft = h.controller.getSnapshot().draft
    if (draft?.kind !== 'video') throw Error('Video fixture unavailable')
    const authored = { kind: 'video' as const, operationDraft: { ...draft.operationDraft, prompt: 'Canvas only edit' } }
    h.controller.updateDraft(authored)
    await expect(h.controller.runAction(authored, true)).rejects.toThrow('Canvas node')
    expect(h.api.submit).not.toHaveBeenCalled()
    expect(h.api.saveDraft).not.toHaveBeenCalled()
    expect(h.controller.getSnapshot().session?.primarySource).toEqual(source)
    h.dispose()
  })
})

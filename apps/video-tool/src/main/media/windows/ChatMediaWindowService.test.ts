import { describe, expect, it, vi } from 'vitest'
import type { ChatMediaWindowDraft } from '../../../shared/ipc/chatMediaWindow'
import type { RendererGenerationRuntimeModelDto } from '../../../shared/providerConfigurationV5Contracts'
import {
  type ChatMediaWindowDependencies,
  type ChatMediaWindowJournal,
  ChatMediaWindowService,
} from './ChatMediaWindowService'
import { trackOpenedMediaSessions } from './MediaSessionTestSupport'

const source = { kind: 'video_task' as const, taskId: 'original-video' }
const model: RendererGenerationRuntimeModelDto = {
  modelConfigId: 'editable-model',
  mediaKind: 'video',
  display: { groupLabel: 'Vendor', modelLabel: 'Editor' },
  readiness: 'ready',
  surfaces: { chat: 'ready', canvas: 'ready' },
  capabilities: {
    operations: { edit: 'ready' },
    annotationEditing: true,
    supportedResolutions: ['720p'],
    supportedRatios: ['adaptive'],
    durationMin: 4,
    durationMax: 15,
    allowSmartDuration: true,
    supportsAudio: true,
    supportsWebSearch: false,
    supportsLastFrame: false,
    supportsOmniReference: true,
    supportsFirstFrame: true,
    supportsFirstLastFrame: true,
  },
}
const draft = (): ChatMediaWindowDraft => ({
  kind: 'video',
  operationDraft: {
    source,
    modelConfigId: model.modelConfigId,
    prompt: 'Make the sky blue',
    duration: 5,
    resolution: '720p',
    aspectRatio: 'adaptive',
    outputFormat: 'mp4',
    direction: 'forward',
    referenceAssetIds: [],
  },
})
const imageSource = { kind: 'image_artifact' as const, artifactId: 'original-image' }
const imageModel: RendererGenerationRuntimeModelDto = {
  modelConfigId: 'image-editor',
  mediaKind: 'image',
  display: { groupLabel: 'Vendor', modelLabel: 'Editor' },
  readiness: 'ready',
  surfaces: { chat: 'ready', canvas: 'ready' },
  capabilities: {
    textToImage: true,
    referenceImage: true,
    maskedEdit: true,
    maxReferenceImages: 4,
    maxOutputCount: 1,
    supportedSizes: ['1024x1024'],
    supportedQualities: ['auto'],
    supportedFormats: ['png'],
  },
}
const imageDraft = (): ChatMediaWindowDraft => ({
  kind: 'image',
  modelConfigId: imageModel.modelConfigId,
  prompt: 'Make the sky blue',
  size: '1024x1024',
  quality: 'auto',
  outputFormat: 'png',
})
function fixture(kind: 'video' | 'image' = 'video') {
  const fixedSource = kind === 'image' ? imageSource : source
  const journals = new Map<string, ChatMediaWindowJournal>()
  const journalQueues = new Map<string, Promise<unknown>>()
  const dependencies: ChatMediaWindowDependencies = {
    resolveSource: vi.fn(async (workspaceItemId, identity) => {
      if (workspaceItemId !== 'chat-original' || JSON.stringify(identity) !== JSON.stringify(fixedSource))
        throw new Error('Source ownership denied.')
      return {
        kind,
        mediaUrl: 'hoodmagic-media://artifact/original-video',
        title: 'Original',
        revision: 'original-hash',
        width: 1080,
        height: 1920,
        durationSeconds: 5,
        primarySource: kind === 'video' ? source : undefined,
        modelConfigId: kind === 'video' ? model.modelConfigId : imageModel.modelConfigId,
        availability: 'available' as const,
      }
    }),
    readEnvironment: vi.fn(async () => ({
      theme: 'dark' as const,
      language: 'zh' as const,
      models: [model, imageModel],
    })),
    loadJournal: vi.fn(async (key) => {
      await journalQueues.get(key)
      return structuredClone(journals.get(key))
    }),
    mutateJournal: vi.fn((key, update) => {
      const operation = (journalQueues.get(key) ?? Promise.resolve())
        .catch(() => {})
        .then(() => {
          const journal = update(structuredClone(journals.get(key)))
          journals.set(key, structuredClone(journal))
          return structuredClone(journal)
        })
      journalQueues.set(key, operation)
      return operation
    }),
    publish: vi.fn(),
    exportOriginal: vi.fn(async () => ({ cancelled: true })),
    submit: vi.fn(async (_workspace, _source, _draft, taskId) => ({ taskId })),
    findSubmission: vi.fn(async () => undefined),
    captureAnnotation: vi.fn(async () => ({
      id: 'captured-frame',
      sourceRevision: 'a'.repeat(64),
      timestamp: 1,
      requestedTimestamp: 1,
      width: 1080,
      height: 1920,
      durationSeconds: 5,
      previewUrl: 'hoodmagic-image://generation-content/frame',
    })),
    loadAnnotation: vi.fn(async (ref) => ({ schemaVersion: 1 as const, source, reference: ref, keyframes: [] })),
    saveAnnotation: vi.fn(async () => ({ id: 'b'.repeat(64), sourceRevision: 'a'.repeat(64), version: 1 })),
  }
  const service = new ChatMediaWindowService(dependencies)
  const sessions = trackOpenedMediaSessions(service)
  const open = (mode: 'preview' | 'edit' = 'preview') =>
    service.open(1, { workspaceItemId: 'chat-original', source: fixedSource, initialMode: mode })
  return { dependencies, journals, service, open, sessions }
}
type Environment = Awaited<ReturnType<ChatMediaWindowDependencies['readEnvironment']>>
const oldEnvironment: Environment = { theme: 'dark', language: 'zh', models: [model] }
const newEnvironment: Environment = { theme: 'light', language: 'en', models: [model] }
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
describe('Chat media window session authority', () => {
  it('keeps video asset sessions and frame navigation in Chat without replacing their author draft or key', async () => {
    const f = fixture(),
      asset = { kind: 'asset' as const, assetId: 'uploaded-video' }
    vi.mocked(f.dependencies.resolveSource).mockResolvedValue({
      kind: 'video',
      mediaUrl: 'hoodmagic-media://artifact/uploaded-video',
      title: 'Uploaded',
      revision: 'a'.repeat(64),
      primarySource: asset,
      availability: 'available',
    })
    const assetDraft = draft()
    if (assetDraft.kind !== 'video') throw Error('video fixture')
    assetDraft.operationDraft.source = asset
    f.dependencies.readOperationDraft = vi.fn(async () => ({
      revision: 4,
      draft: assetDraft.operationDraft,
      materials: [],
    }))
    const request = { workspaceItemId: 'chat-original', source: asset, initialMode: 'edit', initialFrameId: 'frame-a' }
    const opened = await f.service.open(1, request)
    expect(await f.service.read(1, opened.sessionId)).toMatchObject({
      source: asset,
      primarySource: asset,
      initialFrameId: 'frame-a',
      frameSelectionRevision: 0,
      draft: assetDraft,
    })
    f.service.markDirty(1, opened.sessionId, { dirty: true })
    const before = structuredClone([...f.journals.entries()])
    expect(await f.service.open(1, { ...request, initialFrameId: 'frame-b' })).toEqual(opened)
    expect(await f.service.read(1, opened.sessionId)).toMatchObject({
      initialFrameId: 'frame-b',
      frameSelectionRevision: 1,
      draft: assetDraft,
    })
    expect(f.service.isDirty(1, opened.sessionId)).toBe(true)
    expect([...f.journals.entries()]).toEqual(before)
    await expect(
      f.service.submit(1, opened.sessionId, { commandId: 'not-an-image-submit', draft: imageDraft() }),
    ).rejects.toThrow(/Chat input area/u)
    expect(f.dependencies.submit).not.toHaveBeenCalled()
  })
  it('keeps a late annotation save receipt out of a closed session and the reopened authored journal', async () => {
    const f = fixture(),
      opened = await f.open('edit')
    await f.service.save(1, opened.sessionId, { draft: draft() })
    const saved = deferred<import('../../../shared/ipc/videoAnnotation').AnnotationSaveReceipt>()
    f.dependencies.saveAnnotationTarget = vi.fn(() => saved.promise)
    const operation = f.service.saveAnnotationTarget(1, opened.sessionId, {
      operationId: 'annotations-before-close',
      annotation: { source, keyframes: [] },
    })
    await vi.waitFor(() => expect(f.dependencies.saveAnnotationTarget).toHaveBeenCalledOnce())
    f.service.close(1, opened.sessionId)
    const reopened = await f.open('edit'),
      authored = draft()
    if (authored.kind !== 'video') throw Error('video fixture')
    authored.operationDraft.prompt = 'new session authored text'
    await f.service.save(1, reopened.sessionId, { draft: authored })
    const journal = structuredClone([...f.journals.values()][0])
    const receipt = {
      operationId: 'annotations-before-close',
      document: { id: 'b'.repeat(64), version: 1, sourceRevision: 'a'.repeat(64) },
      materials: [],
      targetRevision: 1,
    }
    saved.resolve(receipt)
    expect(await operation).toEqual(receipt)
    expect([...f.journals.values()][0]).toEqual(journal)
    expect(await f.service.read(1, reopened.sessionId)).toMatchObject({
      draft: authored,
      draftRevision: journal!.draftRevision,
    })
  })
  it.each(['saved-version', 'newer-version'] as const)(
    'projects a unified annotation receipt only from the authoritative %s Chat target',
    async (version) => {
      const f = fixture(),
        opened = await f.open('edit'),
        authored = draft()
      if (authored.kind !== 'video') throw Error('video fixture')
      await f.service.save(1, opened.sessionId, { draft: authored })
      const before = structuredClone([...f.journals.values()][0])
      const annotationPrompt = { schemaVersion: 1 as const, bindings: [] }
      const authoritative = {
        ...authored.operationDraft,
        prompt: version === 'saved-version' ? 'Saved unified text' : 'Later author text',
        duration: 9,
        referenceAssetIds: ['latest-reference'],
        annotationPrompt,
      }
      f.dependencies.readOperationDraft = vi.fn(async () => ({
        revision: version === 'saved-version' ? 4 : 5,
        draft: authoritative,
        materials: [],
      }))
      const receipt = {
        operationId: `unified-${version}`,
        prompt: 'Saved unified text',
        annotationPrompt,
        document: { id: 'b'.repeat(64), version: 1, sourceRevision: 'a'.repeat(64) },
        materials: [],
        targetRevision: 4,
      }
      f.dependencies.saveAnnotationTarget = vi.fn(async () => receipt)
      expect(
        await f.service.saveAnnotationTarget(1, opened.sessionId, {
          operationId: receipt.operationId,
          prompt: receipt.prompt,
          annotationPrompt,
          expectedPrompt: authored.operationDraft.prompt,
          annotation: { source, keyframes: [] },
        }),
      ).toEqual(receipt)
      if (version === 'newer-version') expect([...f.journals.values()][0]).toEqual(before)
      else expect([...f.journals.values()][0]?.draft).toEqual({ kind: 'video', operationDraft: authoritative })
    },
  )
  it('rechecks a Main owner that loses trust while draft validation is pending', async () => {
    const f = fixture('image'),
      opened = await f.open('edit')
    let trusted = true
    f.dependencies.assertOwnerActive = () => {
      if (!trusted) throw Error('untrusted owner')
    }
    const environment = deferred<Environment>()
    vi.mocked(f.dependencies.readEnvironment).mockImplementationOnce(() => environment.promise)
    const before = structuredClone([...f.journals.values()])
    const save = f.service.save(1, opened.sessionId, { draft: imageDraft() })
    await vi.waitFor(() => expect(f.dependencies.readEnvironment).toHaveBeenCalledTimes(2))
    trusted = false
    environment.resolve({ theme: 'dark', language: 'zh', models: [imageModel] })
    await expect(save).rejects.toThrow(/untrusted/u)
    expect([...f.journals.values()]).toEqual(before)
  })
  it('advances the draft CAS baseline only when the saved video target supplies different authored content', async () => {
    const f = fixture()
    const operationDraft = draft()
    if (operationDraft.kind !== 'video') throw Error('video fixture')
    const savedTarget = structuredClone(operationDraft.operationDraft)
    f.dependencies.readOperationDraft = vi.fn(async () => ({
      revision: 0,
      materials: [],
      draft: structuredClone(savedTarget),
    }))
    const first = await f.open('edit')
    const baseline = await f.service.read(1, first.sessionId)
    expect(baseline.draftRevision).toBe(1)
    expect(baseline.draft).toEqual(operationDraft)
    await f.service.open(2, { workspaceItemId: 'chat-original', source, initialMode: 'edit' })
    expect((await f.service.read(1, first.sessionId)).draftRevision).toBe(1)
    savedTarget.prompt = 'new authored target text'
    await f.service.open(3, { workspaceItemId: 'chat-original', source, initialMode: 'edit' })
    await expect(
      f.service.save(1, first.sessionId, { draft: operationDraft, expectedDraftRevision: baseline.draftRevision }),
    ).rejects.toThrow(/revision conflict/u)
    expect((await f.service.read(1, first.sessionId)).draftRevision).toBe(2)
    expect([...f.journals.values()][0]?.revision).toBe('original-hash')
  })
  it('reads legacy journals without changing their key/source revision and rejects stale owner author baselines', async () => {
    const f = fixture('image')
    await f.open('edit')
    const [key, initial] = [...f.journals.entries()][0]!
    f.service.close(1, f.sessions[0]!.sessionId)
    f.journals.set(key, { ...initial, draft: imageDraft() })
    const first = await f.open('edit')
    const second = await f.service.open(2, {
      workspaceItemId: 'chat-original',
      source: imageSource,
      initialMode: 'edit',
    })
    expect(await f.service.read(1, first.sessionId)).toMatchObject({ draftRevision: 0, draft: imageDraft() })
    expect(await f.service.read(2, second.sessionId)).toMatchObject({ draftRevision: 0 })
    const saved = await f.service.save(1, first.sessionId, {
      draft: { ...imageDraft(), prompt: 'new author text' },
      expectedDraftRevision: 0,
    })
    expect(saved.draftRevision).toBe(1)
    expect([...f.journals.keys()]).toEqual([key])
    expect(f.journals.get(key)?.revision).toBe(initial.revision)
    f.service.markDirty(2, second.sessionId, { dirty: true })
    // Passive owner-directed events carry the new revision, but do not authorize overwriting it.
    await expect(f.service.save(2, second.sessionId, { draft: imageDraft() })).rejects.toThrow(/revision conflict/u)
    await expect(
      f.service.submit(2, second.sessionId, {
        draft: imageDraft(),
        commandId: 'stale-author',
        expectedDraftRevision: 0,
      }),
    ).rejects.toThrow(/revision conflict/u)
    expect(f.service.isDirty(2, second.sessionId)).toBe(true)
    expect(f.dependencies.submit).not.toHaveBeenCalled()
  })
  it('rejects a save that finishes validation after its session closes, without overwriting a reopened draft', async () => {
    const f = fixture('image'),
      opened = await f.open('edit')
    const pendingEnvironment = deferred<Environment>()
    vi.mocked(f.dependencies.readEnvironment).mockImplementationOnce(() => pendingEnvironment.promise)
    const pending = f.service.save(1, opened.sessionId, { draft: imageDraft(), expectedDraftRevision: 0 })
    await vi.waitFor(() => expect(f.dependencies.readEnvironment).toHaveBeenCalledTimes(2))
    f.service.close(1, opened.sessionId)
    const reopened = await f.open('edit')
    const authored = { ...imageDraft(), prompt: 'reopened editor latest text' }
    await f.service.save(1, reopened.sessionId, { draft: authored, expectedDraftRevision: 0 })
    pendingEnvironment.resolve({ theme: 'dark', language: 'zh', models: [imageModel] })
    await expect(pending).rejects.toThrow(/closed/u)
    expect((await f.service.read(1, reopened.sessionId)).draft).toEqual(authored)
  })
  it('rejects arbitrary URLs, extra fields and cross-project sources before window creation', async () => {
    const f = fixture()
    await expect(
      f.service.open(1, {
        workspaceItemId: 'chat-original',
        source: { ...source, url: 'https://example.test' },
        initialMode: 'preview',
      }),
    ).rejects.toThrow('identity')
    await expect(
      f.service.open(1, { workspaceItemId: 'another-chat', source, initialMode: 'preview' }),
    ).rejects.toThrow('ownership')
    expect(f.sessions).toHaveLength(0)
  })
  it('deduplicates concurrent/repeated opens and focuses without overwriting a saved editor draft', async () => {
    const f = fixture()
    const [first, second] = await Promise.all([f.open(), f.open('edit')])
    expect(first).toEqual(second)
    expect(f.sessions).toHaveLength(1)
    await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft: draft() })
    await f.open('edit')
    expect(f.sessions).toHaveLength(1)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft).toEqual(draft())
  })
  it('honors a concurrent direct-edit intent while the preview window is opening', async () => {
    const f = fixture()
    const [preview, editor] = await Promise.all([f.open(), f.open('edit')])
    expect(preview).toEqual(editor)
    expect(f.sessions).toHaveLength(1)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).mode).toBe('edit')
  })
  it('uses explicit caller ownership and rejects forged and other-owner session readers', async () => {
    const f = fixture()
    await f.open()
    await expect(f.service.read(1, 'unknown-session')).rejects.toThrow('caller')
    await expect(f.service.read(2, f.sessions[0]!.sessionId)).rejects.toThrow('caller')
    await expect(f.service.save(2, f.sessions[0]!.sessionId, { draft: draft() })).rejects.toThrow('caller')
  })
  it('saving never generates and deep-copies the host-owned draft', async () => {
    const f = fixture()
    await f.open('edit')
    const value = draft()
    await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft: value })
    if (value.kind === 'video') value.operationDraft.prompt = 'Mutated outside'
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft).toEqual(draft())
    expect(f.dependencies.submit).not.toHaveBeenCalled()
  })
  it('blocks video generation inside the annotation window even when a model is configured', async () => {
    const f = fixture()
    await f.open('edit')
    await expect(
      f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'c1', draft: draft() }),
    ).rejects.toThrow('Chat input area')
    expect(f.dependencies.submit).not.toHaveBeenCalled()
  })
  it('submits once with captured original Chat/source and returns the same task for rapid/replayed commands', async () => {
    const f = fixture('image')
    await f.open('edit')
    const result = await Promise.all([
      f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
        commandId: 'generate-1',
        draft: imageDraft(),
      }),
      f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
        commandId: 'generate-1',
        draft: imageDraft(),
      }),
    ])
    expect(result[0]).toEqual(result[1])
    expect(result[0]?.status).toBe('accepted')
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
    expect(f.dependencies.submit).toHaveBeenCalledWith(
      'chat-original',
      imageSource,
      imageDraft(),
      expect.stringMatching(/^media-edit-/),
    )
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'new-command-same-input',
      draft: imageDraft(),
    })
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
    expect([...f.journals.values()][0]?.submission?.status).toBe('accepted')
  })
  it('records the dispatch barrier before generation and prevents retries after unknown acceptance/reopen', async () => {
    const f = fixture('image')
    await f.open('edit')
    vi.mocked(f.dependencies.submit).mockImplementation(async () => {
      expect([...f.journals.values()][0]?.submission?.status).toBe('submitting')
      throw Object.assign(new Error('unknown'), { code: 'video_task_create_outcome_unknown' })
    })
    expect(
      (
        await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
          commandId: 'unknown-1',
          draft: imageDraft(),
        })
      ).status,
    ).toBe('acceptance_unknown')
    f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    await f.open('edit')
    expect(
      (
        await f.service.submit(f.sessions[1]!.owner, f.sessions[1]!.sessionId, {
          commandId: 'unknown-2',
          draft: imageDraft(),
        })
      ).status,
    ).toBe('acceptance_unknown')
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
  })
  it('recovers a persisted dispatch-in-progress as unknown rather than blindly submitting', async () => {
    const f = fixture()
    await f.open('edit')
    await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft: draft() })
    const journal = [...f.journals.values()][0]!
    journal.submission = { status: 'submitting', taskId: 'media-edit-interrupted' }
    f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    await f.open('edit')
    expect((await f.service.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).submission?.status).toBe(
      'acceptance_unknown',
    )
    expect(f.dependencies.submit).not.toHaveBeenCalled()
  })
  it('preserves draft on pre-dispatch failure and permits a deliberate corrected submission', async () => {
    const f = fixture('image')
    await f.open('edit')
    vi.mocked(f.dependencies.submit).mockRejectedValueOnce(new Error('preflight failed'))
    expect(
      (
        await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
          commandId: 'bad-parameters',
          draft: imageDraft(),
        })
      ).status,
    ).toBe('failed')
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft).toEqual(imageDraft())
    expect(
      (
        await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
          commandId: 'corrected',
          draft: imageDraft(),
        })
      ).status,
    ).toBe('accepted')
  })
  it('does not label an explicitly rejected persisted task as accepted', async () => {
    const f = fixture('image')
    await f.open('edit')
    vi.mocked(f.dependencies.submit).mockRejectedValueOnce(new Error('Provider rejected parameters before acceptance'))
    vi.mocked(f.dependencies.findSubmission)
      .mockResolvedValueOnce(undefined)
      .mockImplementation(async (taskId) => ({ taskId, status: 'failed' }))
    const result = await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'explicit-rejection',
      draft: imageDraft(),
    })
    expect(result.status).toBe('failed')
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft).toEqual(imageDraft())
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
  })
  it('allows a saved changed revision after acceptance, but never repeats accepted input', async () => {
    const f = fixture('image')
    await f.open('edit')
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'first-edit',
      draft: imageDraft(),
    })
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draftMatchesSubmission).toBe(true)
    const changed = imageDraft()
    if (changed.kind === 'image') changed.prompt = 'Change the sky to orange instead'
    await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft: changed })
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draftMatchesSubmission).toBe(false)
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'explicit-new-edit',
      draft: changed,
    })
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'repeat-new-edit',
      draft: changed,
    })
    expect(f.dependencies.submit).toHaveBeenCalledTimes(2)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draftMatchesSubmission).toBe(true)
  })
  it('reconciles a later unknown provider outcome and keeps the retry barrier on reopening', async () => {
    const f = fixture('image')
    await f.open('edit')
    const accepted = await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'locally-accepted',
      draft: imageDraft(),
    })
    vi.mocked(f.dependencies.findSubmission).mockResolvedValue({
      taskId: accepted.taskId!,
      status: 'acceptance_unknown',
    })
    await f.service.synchronize()
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).submission?.status).toBe(
      'acceptance_unknown',
    )
    f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    await f.open('edit')
    expect((await f.service.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).submission?.status).toBe(
      'acceptance_unknown',
    )
    const changed = imageDraft()
    if (changed.kind === 'image') changed.prompt = 'Different edit'
    await f.service.submit(f.sessions[1]!.owner, f.sessions[1]!.sessionId, {
      commandId: 'no-blind-retry',
      draft: changed,
    })
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
  })
  it('does not erase the saved draft or unknown-acceptance barrier when an original revision changes', async () => {
    const f = fixture('image')
    await f.open('edit')
    vi.mocked(f.dependencies.submit).mockRejectedValueOnce(
      Object.assign(new Error('Unknown'), { code: 'video_task_create_outcome_unknown' }),
    )
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'unknown-before-recovery',
      draft: imageDraft(),
    })
    f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    const original = await f.dependencies.resolveSource('chat-original', imageSource)
    vi.mocked(f.dependencies.resolveSource).mockResolvedValue({ ...original, revision: 'recovered-content-revision' })
    await f.open('edit')
    const restored = await f.service.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)
    expect(restored.draft).toEqual(imageDraft())
    expect(restored.submission?.status).toBe('acceptance_unknown')
    await f.service.submit(f.sessions[1]!.owner, f.sessions[1]!.sessionId, {
      commandId: 'no-retry-after-recovery',
      draft: imageDraft(),
    })
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
  })
  it('distinguishes cancelled downloads and sends the exact bound source to the exporter', async () => {
    const f = fixture()
    await f.open()
    const before = await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    await expect(f.service.download(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).resolves.toEqual({
      cancelled: true,
    })
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).mediaUrl).toBe(before.mediaUrl)
    expect(f.dependencies.exportOriginal).toHaveBeenCalledWith(1, 'chat-original', source, f.sessions[0]!.sessionId)
    expect(f.dependencies.submit).not.toHaveBeenCalled()
  })
  it('refreshes only the resource cache key after recovery and retains authored state and the unknown barrier', async () => {
    const f = fixture('image')
    await f.open('edit')
    await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft: imageDraft() })
    vi.mocked(f.dependencies.submit).mockRejectedValueOnce(
      Object.assign(new Error('Unknown acceptance'), { code: 'video_task_create_outcome_unknown' }),
    )
    expect(
      (
        await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
          commandId: 'before-recovery',
          draft: imageDraft(),
        })
      ).status,
    ).toBe('acceptance_unknown')
    const original = await f.dependencies.resolveSource('chat-original', imageSource)
    let missing = true
    vi.mocked(f.dependencies.resolveSource).mockImplementation(async () => ({
      ...original,
      ...(missing ? { revision: `unavailable:${source.taskId}`, availability: 'local_save_failed' as const } : {}),
    }))
    const failed = await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    vi.mocked(f.dependencies.exportOriginal).mockImplementation(async () => {
      missing = false
      return { cancelled: false }
    })
    await expect(f.service.download(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).resolves.toEqual({
      cancelled: false,
    })
    const recovered = await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    expect(recovered.mediaUrl).not.toBe(failed.mediaUrl)
    expect(new URL(recovered.mediaUrl).pathname).toBe(new URL(failed.mediaUrl).pathname)
    expect(new URL(recovered.mediaUrl).searchParams.get('recovery')).toMatch(/^[0-9a-f-]{36}$/u)
    expect(new URL(recovered.mediaUrl).searchParams.get('mediaSession')).toBe(recovered.sessionId)
    expect(recovered).toMatchObject({
      sessionId: failed.sessionId,
      workspaceItemId: failed.workspaceItemId,
      source: imageSource,
      primarySource: undefined,
      availability: 'available',
      draft: failed.draft,
      submission: failed.submission,
    })
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'must-not-resubmit',
      draft: imageDraft(),
    })
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).mediaUrl).toBe(recovered.mediaUrl)
  })
  it('detects changed source content and deleted projects; never falls back to another result', async () => {
    const f = fixture()
    await f.open()
    vi.mocked(f.dependencies.resolveSource).mockRejectedValueOnce(new Error('project deleted'))
    await expect(f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).rejects.toThrow('deleted')
    const current = await f.dependencies.resolveSource('chat-original', source)
    vi.mocked(f.dependencies.resolveSource).mockResolvedValue({ ...current, revision: 'changed-file' })
    await expect(f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).rejects.toThrow('changed')
    expect(f.dependencies.submit).not.toHaveBeenCalled()
  })
  it('allows missing-original feedback/recovery without allowing edit submission', async () => {
    const f = fixture()
    await f.open()
    const current = await f.dependencies.resolveSource('chat-original', source)
    vi.mocked(f.dependencies.resolveSource).mockResolvedValue({
      ...current,
      revision: `unavailable:${source.taskId}`,
      availability: 'missing',
    })
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).availability).toBe('missing')
    await expect(f.service.download(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).resolves.toEqual({
      cancelled: true,
    })
    await expect(
      f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'missing', draft: draft() }),
    ).rejects.toThrow()
    expect(f.dependencies.submit).not.toHaveBeenCalled()
  })
  it('binds annotation capture/save/load to the session and only accepts its captured frame IDs', async () => {
    const f = fixture()
    await f.open('edit')
    await expect(
      f.service.capture(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
        source: { ...source, taskId: 'other' },
        timestamp: 1,
      }),
    ).rejects.toThrow('source')
    await expect(
      f.service.saveAnnotation(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
        source,
        keyframes: [{ frameId: 'foreign-frame', objects: [] }],
      }),
    ).rejects.toThrow('frames')
    await f.service.capture(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { source, timestamp: 1 })
    await expect(
      f.service.saveAnnotation(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
        source,
        keyframes: [{ frameId: 'captured-frame', objects: [] }],
      }),
    ).resolves.toMatchObject({ version: 1 })
    vi.mocked(f.dependencies.loadAnnotation).mockResolvedValueOnce({
      schemaVersion: 1,
      source: { ...source, taskId: 'other' },
      reference: { id: 'b'.repeat(64), sourceRevision: 'a'.repeat(64), version: 1 },
      keyframes: [],
    })
    await expect(f.service.loadAnnotation(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {})).rejects.toThrow('source')
  })
  it('closes child sessions without cancelling accepted work and rejects stale callbacks/callers', async () => {
    const f = fixture()
    await f.open()
    f.service.markDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { dirty: true })
    expect(f.service.isDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).toBe(true)
    f.service.closeOwner(1)
    await expect(f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).rejects.toThrow('caller')
    await expect(f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft: draft() })).rejects.toThrow(
      'caller',
    )
  })
  it('a closed editor submission cannot overwrite a reopened editor saved draft', async () => {
    const f = fixture('image')
    await f.open('edit')
    let finish!: (result: { taskId: string }) => void
    vi.mocked(f.dependencies.submit).mockImplementation(
      (_workspace, _source, _draft, taskId) =>
        new Promise((resolve) => {
          finish = () => resolve({ taskId })
        }),
    )
    const originalSubmission = f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'pending-before-close',
      draft: imageDraft(),
    })
    await vi.waitFor(() => expect(f.dependencies.submit).toHaveBeenCalledTimes(1))
    f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    await f.open('edit')
    const changed = imageDraft()
    if (changed.kind === 'image') changed.prompt = 'Keep the new reopened editor draft'
    await f.service.save(f.sessions[1]!.owner, f.sessions[1]!.sessionId, { draft: changed })
    finish({ taskId: 'ignored-by-fixture' })
    await originalSubmission
    expect([...f.journals.values()][0]?.draft).toEqual(changed)
    f.service.close(f.sessions[1]!.owner, f.sessions[1]!.sessionId)
    await f.open('edit')
    expect((await f.service.read(f.sessions[2]!.owner, f.sessions[2]!.sessionId)).draft).toEqual(changed)
  })
  it('atomically admits only one dispatch across two parent window sessions', async () => {
    const f = fixture('image')
    await f.open('edit')
    await f.service.open(2, { workspaceItemId: 'chat-original', source: imageSource, initialMode: 'edit' })
    let finish!: () => void
    vi.mocked(f.dependencies.submit).mockImplementation(
      (_workspace, _source, _draft, taskId) =>
        new Promise((resolve) => {
          finish = () => resolve({ taskId })
        }),
    )
    const first = f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'parent-one',
      draft: imageDraft(),
    })
    await vi.waitFor(() => expect(f.dependencies.submit).toHaveBeenCalledTimes(1))
    const second = await f.service.submit(f.sessions[1]!.owner, f.sessions[1]!.sessionId, {
      commandId: 'parent-two',
      draft: imageDraft(),
    })
    expect(second.status).toBe('submitting')
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
    finish()
    const result = await first
    expect((await f.service.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).submission).toEqual(result)
  })
  it('an old status lookup cannot regress a newer editing command or saved draft', async () => {
    const f = fixture('image')
    await f.open('edit')
    const first = await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'completed-first',
      draft: imageDraft(),
    })
    let release!: () => void
    vi.mocked(f.dependencies.findSubmission).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ taskId: first.taskId!, status: 'acceptance_unknown' })
        }),
    )
    const refresh = f.service.synchronize()
    const changed = imageDraft()
    if (changed.kind === 'image') changed.prompt = 'A deliberate new edit'
    const second = await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'completed-second',
      draft: changed,
    })
    release()
    await refresh
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).submission).toEqual(second)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft).toEqual(changed)
    expect([...f.journals.values()][0]?.draft).toEqual(changed)
  })
  it('a slow reopening lookup cannot remove a newer unknown-acceptance barrier', async () => {
    const f = fixture('image')
    await f.open('edit')
    const accepted = await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'first-accepted-locally',
      draft: imageDraft(),
    })
    let release!: () => void
    vi.mocked(f.dependencies.findSubmission).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ taskId: accepted.taskId!, status: 'accepted' })
        }),
    )
    const second = f.service.open(2, { workspaceItemId: 'chat-original', source: imageSource, initialMode: 'edit' })
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    vi.mocked(f.dependencies.findSubmission).mockResolvedValue({
      taskId: accepted.taskId!,
      status: 'acceptance_unknown',
    })
    await f.service.synchronize()
    release()
    await second
    expect((await f.service.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).submission?.status).toBe(
      'acceptance_unknown',
    )
    expect([...f.journals.values()][0]?.submission?.status).toBe('acceptance_unknown')
  })
})

describe('Chat media window environment publication ordering', () => {
  for (const olderPublisher of ['synchronize', 'setMode'] as const) {
    it(`does not broadcast delayed dark/zh after newer light/en from ${olderPublisher}`, async () => {
      const f = fixture()
      const opened = await f.open('edit')
      await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft: draft() })
      f.service.markDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { dirty: true })
      const journalsBefore = structuredClone([...f.journals.entries()])
      const delayed = deferred<Environment>()
      vi.mocked(f.dependencies.readEnvironment)
        .mockClear()
        .mockImplementationOnce(() => delayed.promise)
        .mockResolvedValue(newEnvironment)
      vi.mocked(f.dependencies.publish).mockClear()

      const older =
        olderPublisher === 'synchronize'
          ? f.service.synchronize()
          : f.service.setMode(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { mode: 'preview' })
      await vi.waitFor(() => expect(f.dependencies.readEnvironment).toHaveBeenCalledTimes(1))
      // This must finish while the previous environment read remains pending.
      await f.service.synchronize()
      expect(f.dependencies.publish).toHaveBeenCalledTimes(1)
      expect(f.dependencies.publish).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({
          sessionId: opened.sessionId,
          workspaceItemId: 'chat-original',
          source,
          theme: 'light',
          language: 'en',
          draft: draft(),
          mode: olderPublisher === 'synchronize' ? 'edit' : 'preview',
        }),
      )

      delayed.resolve(oldEnvironment)
      await older
      expect(f.dependencies.publish).toHaveBeenCalledTimes(1)
      expect([...f.journals.entries()]).toEqual(journalsBefore)
      expect(f.service.isDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).toBe(true)
      expect(f.dependencies.submit).not.toHaveBeenCalled()
    })
  }

  it('keeps publication sequences independent for simultaneously open windows', async () => {
    const f = fixture()
    const first = await f.open()
    const second = await f.service.open(2, {
      workspaceItemId: 'chat-original',
      source,
      initialMode: 'preview',
    })
    const delayed = deferred<Environment>()
    vi.mocked(f.dependencies.readEnvironment)
      .mockImplementationOnce(() => delayed.promise)
      .mockResolvedValue(oldEnvironment)
    vi.mocked(f.dependencies.publish).mockClear()
    const older = f.service.synchronize()
    await vi.waitFor(() => expect(f.dependencies.publish).toHaveBeenCalledTimes(1))
    expect(f.dependencies.publish).toHaveBeenCalledWith(
      2,
      expect.objectContaining({
        sessionId: second.sessionId,
        theme: 'dark',
        language: 'zh',
      }),
    )

    vi.mocked(f.dependencies.readEnvironment).mockResolvedValue(newEnvironment)
    await f.service.synchronize()
    expect(f.dependencies.publish).toHaveBeenCalledTimes(3)
    expect(f.dependencies.publish).toHaveBeenCalledWith(
      1,
      expect.objectContaining({
        sessionId: first.sessionId,
        theme: 'light',
        language: 'en',
      }),
    )
    expect(f.dependencies.publish).toHaveBeenLastCalledWith(
      2,
      expect.objectContaining({
        sessionId: second.sessionId,
        theme: 'light',
        language: 'en',
      }),
    )
    delayed.resolve(oldEnvironment)
    await older
    expect(f.dependencies.publish).toHaveBeenCalledTimes(3)
  })

  for (const close of ['child', 'owner'] as const) {
    it(`never delivers an old ${close}-closed session environment to a reopened window identity`, async () => {
      const f = fixture()
      const original = await f.open('edit')
      await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft: draft() })
      const delayed = deferred<Environment>()
      vi.mocked(f.dependencies.readEnvironment)
        .mockClear()
        .mockImplementationOnce(() => delayed.promise)
        .mockResolvedValue(newEnvironment)
      vi.mocked(f.dependencies.publish).mockClear()
      const older = f.service.synchronize()
      await vi.waitFor(() => expect(f.dependencies.readEnvironment).toHaveBeenCalledTimes(1))
      if (close === 'child') f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
      else f.service.closeOwner(1)
      const reopened =
        close === 'child'
          ? await f.open('edit')
          : await f.service.open(2, { workspaceItemId: 'chat-original', source, initialMode: 'edit' })
      vi.mocked(f.dependencies.publish).mockClear()
      expect(reopened.sessionId).not.toBe(original.sessionId)
      await f.service.synchronize()
      expect(f.dependencies.publish).toHaveBeenCalledTimes(1)
      expect(f.dependencies.publish).toHaveBeenLastCalledWith(
        close === 'child' ? 1 : 2,
        expect.objectContaining({
          sessionId: reopened.sessionId,
          source,
          theme: 'light',
          language: 'en',
          draft: draft(),
        }),
      )
      delayed.resolve(oldEnvironment)
      await older
      expect(f.dependencies.publish).toHaveBeenCalledTimes(1)
      expect((await f.service.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).draft).toEqual(draft())
    })
  }

  it('does not publish an opening session after its owner retires during an environment read', async () => {
    const f = fixture(),
      environment = deferred<Environment>()
    vi.mocked(f.dependencies.readEnvironment).mockImplementationOnce(() => environment.promise)
    const opening = f.open()
    await vi.waitFor(() => expect(f.dependencies.readEnvironment).toHaveBeenCalledTimes(1))
    f.service.closeOwner(1)
    environment.resolve(oldEnvironment)
    await expect(opening).rejects.toThrow(/caller|closed/u)
    expect(f.dependencies.publish).not.toHaveBeenCalled()
  })
})

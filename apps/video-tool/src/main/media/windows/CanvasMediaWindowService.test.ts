import { describe, expect, it, vi } from 'vitest'
import type {
  CanvasMediaSubmission,
  CanvasMediaWindowDraft,
  OpenCanvasMediaWindowRequest,
} from '../../../shared/ipc/canvasMediaWindow'
import {
  type CanvasMediaWindowDependencies,
  CanvasMediaWindowInputError,
  type CanvasMediaWindowJournal,
  CanvasMediaWindowService,
  canvasMediaFingerprint,
  canvasVideoEditDiagnostic,
} from './CanvasMediaWindowService'
import { trackOpenedMediaSessions } from './MediaSessionTestSupport'

const request: OpenCanvasMediaWindowRequest = {
  workspaceItemId: 'canvas-a',
  workflowId: 'workflow-a',
  nodeId: 'source-a',
  source: { kind: 'generation_artifact', runId: 'v1', artifactId: 'image-v1' },
  target: { kind: 'derived' },
  initialMode: 'preview',
}
const draft: CanvasMediaWindowDraft = {
  kind: 'image',
  modelConfigId: 'image-model',
  prompt: 'edit V1',
  size: '1024x1024',
  quality: 'auto',
  outputFormat: 'png',
}
function fixture() {
  const journals = new Map<string, CanvasMediaWindowJournal>()
  let tail = Promise.resolve()
  const dependencies: CanvasMediaWindowDependencies = {
    resolveSource: vi.fn(async () => ({
      kind: 'image' as const,
      revision: 'v1-bytes',
      mediaUrl: 'hoodmagic-image://artifact/image-v1',
      title: 'V1',
      availability: 'available' as const,
      workflowRevision: 1,
      targetFingerprint: 'target-initial',
    })),
    readEnvironment: async () => ({ theme: 'light', language: 'zh', models: [] }),
    loadJournal: async (key) => structuredClone(journals.get(key)),
    mutateJournal: (key, update) => {
      const action = tail.then(() => {
        const result = update(structuredClone(journals.get(key)))
        journals.set(key, structuredClone(result))
        return structuredClone(result)
      })
      tail = action.then(
        () => {},
        () => {},
      )
      return action
    },
    publish: vi.fn(),
    exportOriginal: vi.fn(async () => ({ cancelled: true })),
    validateDraft: vi.fn(async (_request, _source, input) => structuredClone(input as CanvasMediaWindowDraft)),
    submit: vi.fn(async (_request, _source, _draft, command) => ({
      status: 'accepted' as const,
      commandId: command.commandId,
      runId: 'canvas-run',
      taskId: 'canvas-run',
      workflowId: 'workflow-a',
      nodeId: command.targetMustExist ? command.targetNodeId : 'image-2',
    })),
    findSubmission: vi.fn(async () => undefined),
    cancelSubmission: vi.fn(async () => ({ status: 'accepted' as const, runId: 'canvas-run', runStatus: 'cancelled' })),
    captureAnnotation: vi.fn(),
    loadAnnotation: vi.fn(),
    saveAnnotation: vi.fn(),
  }
  const service = new CanvasMediaWindowService(dependencies)
  const sessions = trackOpenedMediaSessions(service)
  return { service, dependencies, journals, sessions }
}
describe('Canvas window authoritative lifecycle and command ownership', () => {
  it.each(['same-session', 'reopened-session', 'other-owner'] as const)(
    'binds a late cancellation to its captured command without replacing the newer %s draft or receipt',
    async (scope) => {
      const f = fixture(),
        opened = await f.service.open(1, request)
      vi.mocked(f.dependencies.submit).mockImplementation(async (_request, _source, _draft, command) => ({
        status: 'accepted',
        commandId: command.commandId,
        runId: `run-${command.commandId}`,
        taskId: `run-${command.commandId}`,
        workflowId: request.workflowId,
        nodeId: command.targetMustExist ? command.targetNodeId : 'image-2',
      }))
      const first = await f.service.submit(1, opened.sessionId, { commandId: 'first', draft })
      let finish!: (result: CanvasMediaSubmission) => void
      vi.mocked(f.dependencies.cancelSubmission).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
      const cancellation = f.service.cancel(1, opened.sessionId)
      await vi.waitFor(() => expect(f.dependencies.cancelSubmission).toHaveBeenCalledOnce())
      let author = { owner: 1, sessionId: opened.sessionId }
      if (scope === 'reopened-session') {
        f.service.close(1, opened.sessionId)
        author = { owner: 1, ...(await f.service.open(1, request)) }
      } else if (scope === 'other-owner') author = { owner: 2, ...(await f.service.open(2, request)) }
      const secondDraft = { ...draft, prompt: 'New author snapshot after cancellation began' }
      const second = await f.service.submit(author.owner, author.sessionId, { commandId: 'second', draft: secondDraft })
      const [key, before] = [...f.journals.entries()][0]!
      const cancelled = { ...first, runStatus: 'cancelled' }
      finish(cancelled)
      expect(await cancellation).toEqual(cancelled)
      expect(f.journals.get(key)).toEqual({
        ...before,
        commands: { ...before.commands, first: { ...before.commands!.first!, submission: cancelled } },
      })
      expect(await f.service.read(author.owner, author.sessionId)).toMatchObject({
        draft: secondDraft,
        draftRevision: before.draftRevision,
        submission: second,
        targetNodeId: second.nodeId,
      })
      expect(f.dependencies.cancelSubmission).toHaveBeenCalledWith(request, first)
    },
  )
  it.each(['commandId', 'runId'] as const)(
    'rejects a foreign image cancellation %s without changing any saved receipt',
    async (field) => {
      const f = fixture(),
        opened = await f.service.open(1, request)
      const first = await f.service.submit(1, opened.sessionId, { commandId: 'first', draft })
      const before = structuredClone([...f.journals.entries()])
      vi.mocked(f.dependencies.cancelSubmission).mockResolvedValueOnce({
        ...first,
        [field]: 'foreign-owner',
        runStatus: 'cancelled',
      })
      await expect(f.service.cancel(1, opened.sessionId)).rejects.toThrow(/owner/u)
      expect([...f.journals.entries()]).toEqual(before)
    },
  )
  it('does not dispatch cancellation after its scoped session closes during recovery', async () => {
    const f = fixture(),
      opened = await f.service.open(1, request)
    const first = await f.service.submit(1, opened.sessionId, { commandId: 'first', draft })
    let finish!: (result: CanvasMediaSubmission) => void
    vi.mocked(f.dependencies.findSubmission).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const cancellation = f.service.cancel(1, opened.sessionId)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    f.service.close(1, opened.sessionId)
    const reopened = await f.service.open(1, request)
    const before = structuredClone([...f.journals.entries()])
    finish(first)
    await expect(cancellation).rejects.toThrow(/session|caller|closed/u)
    expect(f.dependencies.cancelSubmission).not.toHaveBeenCalled()
    expect([...f.journals.entries()]).toEqual(before)
    expect((await f.service.read(1, reopened.sessionId)).submission).toEqual(first)
  })
  it('does not redirect cancellation to a newer command admitted while recovery is pending', async () => {
    const f = fixture(),
      opened = await f.service.open(1, request)
    vi.mocked(f.dependencies.submit).mockImplementation(async (_request, _source, _draft, command) => ({
      status: 'accepted',
      commandId: command.commandId,
      runId: `run-${command.commandId}`,
      workflowId: request.workflowId,
      nodeId: command.targetMustExist ? command.targetNodeId : 'image-2',
    }))
    const first = await f.service.submit(1, opened.sessionId, { commandId: 'first', draft })
    let finish!: (result: CanvasMediaSubmission) => void
    vi.mocked(f.dependencies.findSubmission).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
    const cancellation = f.service.cancel(1, opened.sessionId)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    const second = await f.service.submit(1, opened.sessionId, {
      commandId: 'second',
      draft: { ...draft, prompt: 'Second command' },
    })
    const before = structuredClone([...f.journals.entries()])
    finish(first)
    await expect(cancellation).rejects.toThrow(/owner|command/u)
    expect(f.dependencies.cancelSubmission).not.toHaveBeenCalled()
    expect([...f.journals.entries()]).toEqual(before)
    expect((await f.service.read(1, opened.sessionId)).submission).toEqual(second)
  })
  it('preserves cancellation and restart of a legacy journal without a command map', async () => {
    const f = fixture(),
      opened = await f.service.open(1, request)
    const first = await f.service.submit(1, opened.sessionId, { commandId: 'first', draft })
    const [key, journal] = [...f.journals.entries()][0]!
    const { commands: _commands, ...legacy } = journal
    f.journals.set(key, legacy)
    f.service.close(1, opened.sessionId)
    const restarted = new CanvasMediaWindowService(f.dependencies)
    const restored = await restarted.open(1, request),
      cancelled = { ...first, runStatus: 'cancelled' }
    vi.mocked(f.dependencies.cancelSubmission).mockResolvedValueOnce(cancelled)
    expect(await restarted.cancel(1, restored.sessionId)).toEqual(cancelled)
    expect(f.journals.get(key)).toEqual({ ...legacy, submission: cancelled })
    expect(f.journals.get(key)).not.toHaveProperty('commands')
    restarted.close(1, restored.sessionId)
    const reopened = await new CanvasMediaWindowService(f.dependencies).open(1, request)
    expect(reopened.sessionId).not.toBe(restored.sessionId)
    expect(f.journals.get(key)).toEqual({ ...legacy, submission: cancelled })
  })
  it('retains fixed identities but does not carry a stale acceptance warning into an acknowledged cancellation', async () => {
    const f = fixture(),
      opened = await f.service.open(1, request)
    vi.mocked(f.dependencies.submit).mockImplementationOnce(async (_request, _source, _draft, command) => ({
      status: 'acceptance_unknown',
      commandId: command.commandId,
      runId: 'known-run',
      taskId: 'known-run',
      workflowId: request.workflowId,
      nodeId: 'image-2',
      error: 'Acceptance is unknown. Recover this command; do not generate again.',
    }))
    const first = await f.service.submit(1, opened.sessionId, { commandId: 'first', draft })
    vi.mocked(f.dependencies.cancelSubmission).mockResolvedValueOnce({
      status: 'accepted',
      runId: 'known-run',
      runStatus: 'cancelled',
    })
    const cancelled = await f.service.cancel(1, opened.sessionId)
    expect(cancelled).toEqual({
      status: 'accepted',
      runId: first.runId,
      runStatus: 'cancelled',
      commandId: first.commandId,
      taskId: first.taskId,
      workflowId: first.workflowId,
      nodeId: first.nodeId,
    })
    const journal = [...f.journals.values()][0]!
    expect(journal.submission).toEqual(cancelled)
    expect(journal.commands!.first!.submission).toEqual(cancelled)
  })
  it('passes the exact scoped session identity to the native exporter', async () => {
    const f = fixture(),
      opened = await f.service.open(1, request)
    await expect(f.service.download(1, opened.sessionId)).resolves.toEqual({ cancelled: true })
    expect(f.dependencies.exportOriginal).toHaveBeenCalledWith(
      1,
      request,
      await f.dependencies.resolveSource(request),
      opened.sessionId,
    )
  })
  const videoSource = { kind: 'asset' as const, assetId: 'original-video' }
  const localVideoDraft: CanvasMediaWindowDraft = {
    kind: 'video',
    operationDraft: {
      source: videoSource,
      modelConfigId: '',
      prompt: 'Retained configuration',
      duration: -1,
      resolution: '720p',
      outputFormat: 'mp4',
      direction: 'forward',
    },
  }
  const annotationSave = {
    operationId: 'save-new-editor',
    saveAsNew: true,
    annotation: { source: videoSource, keyframes: [] },
  }
  it('keeps a late target receipt out of the reopened Canvas authored journal', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.resolveSource).mockResolvedValue({
      kind: 'video',
      revision: 'a'.repeat(64),
      mediaUrl: 'hoodmagic-media://artifact/original',
      title: 'Original',
      availability: 'available',
      workflowRevision: 1,
      primarySource: videoSource,
    })
    const opened = await f.service.open(1, request)
    await f.service.save(1, opened.sessionId, { draft: localVideoDraft })
    let finish!: (value: import('../../../shared/ipc/videoAnnotation').AnnotationSaveReceipt) => void
    f.dependencies.saveAnnotationTarget = vi.fn(
      () =>
        new Promise<import('../../../shared/ipc/videoAnnotation').AnnotationSaveReceipt>((resolve) => {
          finish = resolve
        }),
    )
    const operation = f.service.saveAnnotationTarget(1, opened.sessionId, {
      operationId: 'old-annotation-save',
      annotation: { source: videoSource, keyframes: [] },
    })
    await vi.waitFor(() => expect(f.dependencies.saveAnnotationTarget).toHaveBeenCalledOnce())
    f.service.close(1, opened.sessionId)
    const reopened = await f.service.open(1, request)
    await f.service.save(1, reopened.sessionId, { draft: localVideoDraft })
    const journal = structuredClone([...f.journals.values()][0])
    const receipt = {
      operationId: 'old-annotation-save',
      document: { id: 'b'.repeat(64), version: 1, sourceRevision: 'a'.repeat(64) },
      materials: [],
      targetRevision: 1,
      targetNodeId: 'original-annotation-target',
    }
    finish(receipt)
    expect(await operation).toEqual(receipt)
    expect([...f.journals.values()][0]).toEqual(journal)
    expect((await f.service.read(1, reopened.sessionId)).target).toEqual(request.target)
  })
  it.each(['saved-version', 'newer-version'] as const)(
    'projects a unified annotation receipt only from the authoritative %s Canvas target',
    async (version) => {
      const f = fixture(),
        original = {
          kind: 'video' as const,
          revision: 'a'.repeat(64),
          mediaUrl: 'hoodmagic-media://artifact/original',
          title: 'Original',
          availability: 'available' as const,
          workflowRevision: 1,
          primarySource: videoSource,
        }
      vi.mocked(f.dependencies.resolveSource).mockResolvedValue(original)
      const opened = await f.service.open(1, request)
      await f.service.save(1, opened.sessionId, { draft: localVideoDraft })
      if (localVideoDraft.kind !== 'video') throw Error('video fixture')
      const before = structuredClone([...f.journals.values()][0])
      const annotationPrompt = { schemaVersion: 1 as const, bindings: [] }
      const authoritative: CanvasMediaWindowDraft = {
        kind: 'video',
        operationDraft: {
          ...localVideoDraft.operationDraft,
          prompt: version === 'saved-version' ? 'Saved unified text' : 'Later author text',
          duration: 9,
          referenceAssetIds: ['latest-reference'],
          annotationPrompt,
        },
      }
      vi.mocked(f.dependencies.resolveSource).mockImplementation(async (intent) => ({
        ...original,
        ...(intent.target.kind === 'existing' ? { initialDraft: authoritative } : {}),
      }))
      const receipt = {
        operationId: `unified-${version}`,
        prompt: 'Saved unified text',
        annotationPrompt,
        document: { id: 'b'.repeat(64), version: 1, sourceRevision: 'a'.repeat(64) },
        materials: [],
        targetRevision: 4,
        targetNodeId: 'unified-editor',
      }
      f.dependencies.saveAnnotationTarget = vi.fn(async () => receipt)
      expect(
        await f.service.saveAnnotationTarget(1, opened.sessionId, {
          operationId: receipt.operationId,
          prompt: receipt.prompt,
          annotationPrompt,
          expectedPrompt: localVideoDraft.operationDraft.prompt,
          annotation: { source: videoSource, keyframes: [] },
        }),
      ).toEqual(receipt)
      if (version === 'newer-version') expect([...f.journals.values()][0]).toEqual(before)
      else expect([...f.journals.values()][0]).toMatchObject({ draft: authoritative, targetNodeId: 'unified-editor' })
    },
  )
  it('does not persist a draft for an owner revoked during async validation', async () => {
    const f = fixture(),
      opened = await f.service.open(1, request)
    let trusted = true,
      finish!: () => void
    f.dependencies.assertOwnerActive = () => {
      if (!trusted) throw Error('untrusted owner')
    }
    vi.mocked(f.dependencies.validateDraft).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      return draft
    })
    const before = structuredClone([...f.journals.values()])
    const save = f.service.save(1, opened.sessionId, { draft })
    await vi.waitFor(() => expect(f.dependencies.validateDraft).toHaveBeenCalledOnce())
    trusted = false
    finish()
    await expect(save).rejects.toThrow(/untrusted/u)
    expect([...f.journals.values()]).toEqual(before)
  })
  async function historicalVideo(status: 'accepted' | 'acceptance_unknown') {
    const f = fixture()
    vi.mocked(f.dependencies.resolveSource).mockResolvedValue({
      kind: 'video',
      revision: 'a'.repeat(64),
      mediaUrl: 'hoodmagic-media://artifact/original',
      title: 'Original',
      availability: 'available',
      workflowRevision: 1,
      primarySource: videoSource,
    })
    await f.service.open(1, request)
    const [key, journal] = [...f.journals.entries()][0]!
    const submission = {
      status,
      commandId: 'historical-run-command',
      workflowId: request.workflowId,
      nodeId: 'deleted-editor',
      ...(status === 'accepted' ? { runId: 'historical-run' } : {}),
    }
    const receipt = {
      fingerprint: 'historical-input',
      command: {
        commandId: 'historical-run-command',
        graphCommandId: 'historical-graph-command',
        targetNodeId: 'deleted-editor',
        targetMustExist: true,
      },
      submission,
    }
    f.journals.set(key, {
      ...journal,
      draft: localVideoDraft,
      targetNodeId: 'deleted-editor',
      commandId: 'historical',
      submission,
      commands: { historical: receipt },
    })
    f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    await f.service.open(1, request)
    f.dependencies.saveAnnotationTarget = vi.fn(async () => ({
      operationId: annotationSave.operationId,
      document: { id: 'b'.repeat(64), version: 1, sourceRevision: 'a'.repeat(64) },
      materials: [],
      targetRevision: 2,
      targetNodeId: 'replacement-editor',
    }))
    return { ...f, key, submission, receipt }
  }
  it.each(['accepted', 'acceptance_unknown'] as const)(
    'keeps a historical %s task bound to its deleted node after explicitly saving annotations as a new editor',
    async (status) => {
      const f = await historicalVideo(status)
      await expect(
        f.service.saveAnnotationTarget(f.sessions[1]!.owner, f.sessions[1]!.sessionId, annotationSave),
      ).resolves.toMatchObject({ targetNodeId: 'replacement-editor' })
      expect(await f.service.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).toMatchObject({
        targetNodeId: 'replacement-editor',
        submission: f.submission,
      })
      expect(await f.service.recover(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).toEqual(f.submission)
      expect(f.journals.get(f.key)).toMatchObject({
        targetNodeId: 'replacement-editor',
        submission: f.submission,
        commands: { historical: f.receipt },
      })
      f.service.close(f.sessions[1]!.owner, f.sessions[1]!.sessionId)
      const restarted = new CanvasMediaWindowService(f.dependencies)
      trackOpenedMediaSessions(restarted, f.sessions)
      await restarted.open(1, request)
      expect(await restarted.read(f.sessions[2]!.owner, f.sessions[2]!.sessionId)).toMatchObject({
        targetNodeId: 'replacement-editor',
        submission: f.submission,
      })
      await expect(
        restarted.submit(f.sessions[2]!.owner, f.sessions[2]!.sessionId, {
          commandId: 'new-generation',
          draft: localVideoDraft,
        }),
      ).rejects.toThrow(/Canvas video editor node/u)
      expect(f.dependencies.submit).not.toHaveBeenCalled()
    },
  )
  it('queries and cancels the historical run without allowing foreign receipts to redirect the replacement editor', async () => {
    const f = await historicalVideo('accepted')
    await f.service.saveAnnotationTarget(f.sessions[1]!.owner, f.sessions[1]!.sessionId, annotationSave)
    for (const nodeId of ['replacement-editor', 'foreign-editor']) {
      vi.mocked(f.dependencies.findSubmission).mockResolvedValueOnce({ ...f.submission, nodeId })
      await expect(f.service.recover(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).rejects.toThrow(/target/u)
      expect(f.journals.get(f.key)?.targetNodeId).toBe('replacement-editor')
    }
    vi.mocked(f.dependencies.findSubmission).mockResolvedValueOnce({ ...f.submission, workflowId: 'foreign-workflow' })
    await expect(f.service.recover(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).rejects.toThrow(/owner/u)
    for (const identity of [{ commandId: 'foreign-command' }, { runId: 'foreign-run' }]) {
      vi.mocked(f.dependencies.findSubmission).mockResolvedValueOnce({ ...f.submission, ...identity })
      await expect(f.service.recover(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).rejects.toThrow(/owner/u)
    }
    vi.mocked(f.dependencies.cancelSubmission).mockResolvedValueOnce({ ...f.submission, nodeId: 'replacement-editor' })
    await expect(f.service.cancel(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).rejects.toThrow(/target/u)
    const cancelled = { ...f.submission, runStatus: 'cancelled' }
    vi.mocked(f.dependencies.cancelSubmission).mockResolvedValue(cancelled)
    expect(await f.service.cancel(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).toEqual(cancelled)
    expect(f.dependencies.cancelSubmission).toHaveBeenCalledWith(request, f.submission)
    expect(f.journals.get(f.key)).toMatchObject({
      targetNodeId: 'replacement-editor',
      submission: cancelled,
      commands: { historical: { command: f.receipt.command, submission: cancelled } },
    })
  })
  it('does not retarget a new editor when an old task recovery finishes after the local save', async () => {
    const f = await historicalVideo('accepted')
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    vi.mocked(f.dependencies.findSubmission).mockImplementationOnce(async () => {
      await gate
      return { ...f.submission, runStatus: 'succeeded' }
    })
    const recovery = f.service.recover(f.sessions[1]!.owner, f.sessions[1]!.sessionId)
    await f.service.saveAnnotationTarget(f.sessions[1]!.owner, f.sessions[1]!.sessionId, annotationSave)
    release()
    expect(await recovery).toMatchObject({ nodeId: 'deleted-editor', runStatus: 'succeeded' })
    expect(await f.service.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).toMatchObject({
      targetNodeId: 'replacement-editor',
      submission: { nodeId: 'deleted-editor', runStatus: 'succeeded' },
    })
    expect(f.journals.get(f.key)?.commands?.historical?.command.targetNodeId).toBe('deleted-editor')
  })

  it('focuses a requested frame in the existing session without changing durable identity or dirty draft', async () => {
    const f = fixture(),
      first = await f.service.open(1, { ...request, initialFrameId: 'frame-one' })
    await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft })
    f.service.markDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { dirty: true })
    const journal = structuredClone([...f.journals.entries()])
    const second = await f.service.open(1, { ...request, initialMode: 'edit', initialFrameId: 'frame-two' })
    expect(second).toEqual(first)
    expect(f.sessions).toHaveLength(1)
    expect(await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).toMatchObject({
      initialFrameId: 'frame-two',
      draft,
      mode: 'edit',
    })
    expect(f.dependencies.publish).toHaveBeenLastCalledWith(
      1,
      expect.objectContaining({ initialFrameId: 'frame-two', frameSelectionRevision: 1 }),
    )
    await f.service.open(1, { ...request, initialMode: 'edit', initialFrameId: 'frame-two' })
    expect(await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).toMatchObject({
      initialFrameId: 'frame-two',
      frameSelectionRevision: 2,
    })
    expect(f.service.isDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).toBe(true)
    expect([...f.journals.entries()]).toEqual(journal)
    f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    const restarted = new CanvasMediaWindowService(f.dependencies)
    trackOpenedMediaSessions(restarted, f.sessions)
    await restarted.open(1, { ...request, initialFrameId: 'frame-three' })
    expect(await restarted.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).toMatchObject({
      initialFrameId: 'frame-three',
      draft,
    })
    expect(f.journals.size).toBe(1)
  })
  it.each(['', '../frame', 'frame/a', 'x'.repeat(257), 1, null])(
    'rejects an invalid frame focus identifier %j',
    async (initialFrameId) => {
      const f = fixture()
      await expect(f.service.open(1, { ...request, initialFrameId })).rejects.toThrow(/intent/u)
      expect(f.dependencies.resolveSource).not.toHaveBeenCalled()
    },
  )

  it('projects closed diagnostic fields without leaking exception messages, paths or URLs', () => {
    expect(
      canvasVideoEditDiagnostic(
        {
          code: 'video_edit_preflight_rejected',
          stage: 'https://private.invalid/key',
          field: 'C:/private/key',
          message: 'secret',
        },
        'safe-command',
      ),
    ).toEqual({
      code: 'video_edit_preflight_rejected',
      stage: 'preflight',
      field: 'graph',
      requestId: 'safe-command',
    })
    expect(canvasVideoEditDiagnostic({ code: 'unknown-secret' })).toBeUndefined()
  })

  it('deduplicates the same inherited video draft using the Main-normalized fingerprint while dispatch is pending', async () => {
    const f = fixture()
    const inherited: CanvasMediaWindowDraft = {
      kind: 'video',
      operationDraft: {
        source: { kind: 'asset', assetId: 'fixed' },
        modelConfigId: 'edit-model',
        prompt: 'edit video',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        outputFormat: 'mp4',
        direction: 'forward',
      },
    }
    vi.mocked(f.dependencies.validateDraft).mockImplementation(async (_request, _source, input) => {
      const value = structuredClone(input as Extract<CanvasMediaWindowDraft, { kind: 'video' }>)
      return { ...value, operationDraft: { ...value.operationDraft, aspectRatio: 'adaptive', duration: -1 } }
    })
    let release!: () => void
    const gate = new Promise<void>((accept) => {
      release = accept
    })
    const original = f.dependencies.submit
    f.dependencies.submit = vi.fn(async (...args: Parameters<CanvasMediaWindowDependencies['submit']>) => {
      await gate
      return original(...args)
    })
    await f.service.open(1, request)
    const first = f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'inherited',
      draft: inherited,
    })
    await vi.waitFor(() => expect(f.dependencies.submit).toHaveBeenCalledTimes(1))
    const second = f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'inherited',
      draft: inherited,
    })
    release()
    expect(await second).toEqual(await first)
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft).toMatchObject({
      operationDraft: { aspectRatio: 'adaptive', duration: -1 },
    })
  })
  it('reports a proven video admission rejection without creating a receipt or an unknown-acceptance lock', async () => {
    const f = fixture()
    await f.service.open(1, request)
    await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft })
    vi.mocked(f.dependencies.validateDraft).mockRejectedValueOnce(
      Object.assign(new CanvasMediaWindowInputError('video_edit_source_facts_pending'), {
        code: 'video_edit_source_facts_pending',
        stage: 'source',
        field: 'mediaFacts',
      }),
    )
    expect(
      await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'before-dispatch', draft }),
    ).toMatchObject({ status: 'failed', error: 'video_edit_source_facts_pending' })
    expect(f.dependencies.submit).not.toHaveBeenCalled()
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft).toEqual(draft)
    expect([...f.journals.values()][0]?.commands).toBeUndefined()
    expect(
      await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'explicit-retry', draft }),
    ).toMatchObject({ status: 'accepted' })
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
  })
  it('retains a safe editing failure reason with its draft and allows an explicit retry after rejection', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.submit).mockRejectedValueOnce(
      Object.assign(new CanvasMediaWindowInputError('video_edit_source_duration_invalid'), {
        code: 'video_edit_source_duration_invalid',
        stage: 'source',
        field: 'duration',
      }),
    )
    await f.service.open(1, request)
    expect(
      await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'rejected', draft }),
    ).toMatchObject({ status: 'failed', error: 'video_edit_source_duration_invalid' })
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft).toEqual(draft)
    f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    await f.service.open(1, request)
    expect((await f.service.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).draft).toEqual(draft)
    expect(
      await f.service.submit(f.sessions[1]!.owner, f.sessions[1]!.sessionId, { commandId: 'retry', draft }),
    ).toMatchObject({ status: 'accepted' })
    expect(f.dependencies.submit).toHaveBeenCalledTimes(2)
  })
  it('deduplicates parallel opens without creating a graph node; entering edit/saving do not submit', async () => {
    const f = fixture()
    const [a, b] = await Promise.all([
      f.service.open(1, request),
      f.service.open(1, { ...request, initialMode: 'edit' }),
    ])
    expect(a).toEqual(b)
    expect(f.sessions).toHaveLength(1)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).mode).toBe('edit')
    await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft })
    expect(f.dependencies.submit).not.toHaveBeenCalled()
    await f.service.open(1, request)
    expect(f.sessions).toHaveLength(1)
  })
  it('keeps V1 pinned and reuses the target across deliberate changed-draft generations', async () => {
    const f = fixture()
    await f.service.open(1, request)
    const first = await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'second',
      draft: { ...draft, prompt: 'another edit' },
    })
    const calls = vi.mocked(f.dependencies.submit).mock.calls
    expect(calls).toHaveLength(2)
    expect(calls[0]![0].source).toEqual(request.source)
    expect(calls[1]![3].targetNodeId).toBe(first.nodeId)
    expect(calls[0]![3].commandId).not.toBe(calls[1]![3].commandId)
  })
  it('rejects command reuse with changed input, including an older command after a newer one', async () => {
    const f = fixture()
    await f.service.open(1, request)
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'second',
      draft: { ...draft, prompt: 'second' },
    })
    await expect(
      f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
        commandId: 'first',
        draft: { ...draft, prompt: 'forged' },
      }),
    ).rejects.toThrow(/command/i)
    expect(f.dependencies.submit).toHaveBeenCalledTimes(2)
  })
  it('unknown acceptance blocks a second command across close/reopen/restart and recover is query-only', async () => {
    const f = fixture()
    vi.mocked(f.dependencies.submit).mockRejectedValueOnce(new Error('transport interrupted after dispatch'))
    await f.service.open(1, request)
    expect(
      (await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })).status,
    ).toBe('acceptance_unknown')
    f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    const restarted = new CanvasMediaWindowService(f.dependencies)
    trackOpenedMediaSessions(restarted, f.sessions)
    await restarted.open(1, request)
    expect(
      (
        await restarted.submit(f.sessions[1]!.owner, f.sessions[1]!.sessionId, {
          commandId: 'second',
          draft: { ...draft, prompt: 'new' },
        })
      ).status,
    ).toBe('acceptance_unknown')
    await restarted.recover(f.sessions[1]!.owner, f.sessions[1]!.sessionId)
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
  })
  it('replaying an older accepted command cannot clear a newer unknown receipt', async () => {
    const f = fixture()
    await f.service.open(1, request)
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    vi.mocked(f.dependencies.submit).mockRejectedValueOnce(new Error('lost acceptance'))
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'unknown',
      draft: { ...draft, prompt: 'second' },
    })
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    const result = await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'third',
      draft: { ...draft, prompt: 'third' },
    })
    expect(result.status).toBe('acceptance_unknown')
    expect(f.dependencies.submit).toHaveBeenCalledTimes(2)
  })
  it('retains the graph-assigned permanent target identity, not its temporary add_nodes identity', async () => {
    const f = fixture()
    await f.service.open(1, request)
    vi.mocked(f.dependencies.submit).mockResolvedValueOnce({
      status: 'accepted',
      runId: 'r1',
      nodeId: 'permanent-editor',
    })
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).targetNodeId).toBe('permanent-editor')
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'second',
      draft: { ...draft, prompt: 'second' },
    })
    expect(vi.mocked(f.dependencies.submit).mock.calls[1]![3].targetNodeId).toBe('permanent-editor')
    expect(vi.mocked(f.dependencies.submit).mock.calls[1]![3].targetMustExist).toBe(true)
  })
  it.each(['failed', 'acceptance_unknown', 'submitting'] as const)(
    'restores an old private planned-target journal (%s) without public phantom pinning or unsafe redispatch',
    async (status) => {
      const f = fixture()
      await f.service.open(1, request)
      f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
      const [key, initial] = [...f.journals.entries()][0]!
      const planned = `canvas-media-edit-${key.slice(0, 40)}`
      const submission = { status, commandId: 'legacy-run', workflowId: request.workflowId, nodeId: planned }
      f.journals.set(key, {
        ...initial,
        draft,
        targetNodeId: planned,
        targetFingerprint: undefined,
        commandId: 'legacy',
        fingerprint: canvasMediaFingerprint(draft),
        submission,
        commands: {
          legacy: {
            fingerprint: canvasMediaFingerprint(draft),
            command: { commandId: 'legacy-run', graphCommandId: 'legacy-graph', targetNodeId: planned },
            submission,
          },
        },
      })
      vi.mocked(f.dependencies.resolveSource).mockImplementation(async (intent) => {
        if (intent.target.kind === 'existing' && intent.target.nodeId !== 'image-2')
          throw new Error('No graph node exists for the private plan.')
        return {
          kind: 'image',
          revision: 'v1-bytes',
          mediaUrl: 'hoodmagic-image://artifact/image-v1',
          title: 'V1',
          availability: 'available',
          workflowRevision: 1,
          ...(intent.target.kind === 'existing' ? { targetFingerprint: 'real-target' } : {}),
        }
      })
      const restarted = new CanvasMediaWindowService(f.dependencies)
      trackOpenedMediaSessions(restarted, f.sessions)
      await restarted.open(1, request)
      const restored = await restarted.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)
      expect(restored.targetNodeId).toBeUndefined()
      expect(restored.submission?.nodeId).toBeUndefined()
      expect(f.journals.get(key)?.commands?.legacy?.command.targetNodeId).toBe(planned)
      expect(
        (await restarted.save(f.sessions[1]!.owner, f.sessions[1]!.sessionId, { draft })).targetNodeId,
      ).toBeUndefined()
      const result = await restarted.submit(f.sessions[1]!.owner, f.sessions[1]!.sessionId, {
        commandId: 'retry',
        draft: { ...draft, prompt: 'retry' },
      })
      if (status === 'failed') {
        expect(result).toMatchObject({ status: 'accepted', nodeId: 'image-2' })
        expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
      } else {
        expect(result.status).toBe('acceptance_unknown')
        expect(result.nodeId).toBeUndefined()
        await restarted.recover(f.sessions[1]!.owner, f.sessions[1]!.sessionId)
        expect(f.dependencies.submit).not.toHaveBeenCalled()
        vi.mocked(f.dependencies.findSubmission).mockResolvedValue({
          status: 'acceptance_unknown',
          commandId: 'legacy-run',
          workflowId: request.workflowId,
          nodeId: 'image-2',
        })
        expect(await restarted.recover(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).toMatchObject({
          status: 'acceptance_unknown',
          nodeId: 'image-2',
        })
        expect((await restarted.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).targetNodeId).toBe('image-2')
        expect(f.dependencies.submit).not.toHaveBeenCalled()
      }
    },
  )
  it('never retargets an established derived target from a later dispatch or recovery response', async () => {
    const f = fixture()
    await f.service.open(1, request)
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    vi.mocked(f.dependencies.submit).mockResolvedValueOnce({
      status: 'accepted',
      runId: 'foreign',
      workflowId: request.workflowId,
      nodeId: 'image-3',
    })
    await expect(
      f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
        commandId: 'second',
        draft: { ...draft, prompt: 'second' },
      }),
    ).rejects.toThrow(/target/i)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).targetNodeId).toBe('image-2')
    vi.mocked(f.dependencies.findSubmission).mockResolvedValue({
      status: 'accepted',
      runId: 'foreign',
      workflowId: request.workflowId,
      nodeId: 'image-3',
    })
    await expect(f.service.recover(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).rejects.toThrow(/target/i)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).targetNodeId).toBe('image-2')
    expect(
      vi
        .mocked(f.dependencies.publish)
        .mock.calls.every(([, session]) => !session.targetNodeId || session.targetNodeId === 'image-2'),
    ).toBe(true)
  })
  it('admits receipt 2048 exactly once, then rejects new commands without losing old replay/draft state', async () => {
    const f = fixture()
    await f.service.open(1, request)
    const [key, journal] = [...f.journals.entries()][0]!
    journal.commands = Object.fromEntries(
      Array.from({ length: 2047 }, (_, i) => [
        `old-${i}`,
        {
          fingerprint: 'b'.repeat(64),
          command: { commandId: `old-run-${i}`, graphCommandId: `old-graph-${i}`, targetNodeId: 'editor' },
          submission: { status: 'accepted' as const, nodeId: 'editor', runId: `old-result-${i}` },
        },
      ]),
    )
    f.journals.set(key, journal)
    const last = await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'last', draft })
    expect(last.status).toBe('accepted')
    expect(Object.keys(f.journals.get(key)!.commands!)).toHaveLength(2048)
    const admitted = structuredClone(f.journals.get(key))
    await expect(
      f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'overflow', draft }),
    ).rejects.toThrow(/2048/i)
    expect(f.journals.get(key)).toEqual(admitted)
    expect(
      await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'last', draft }),
    ).toEqual(last)
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
  })
  it('detects concurrent saved-draft conflicts across owners and retains both unsaved working copies', async () => {
    const f = fixture()
    await f.service.open(1, request)
    await f.service.open(2, request)
    const revision = (await f.service.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).draftRevision
    await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft, expectedDraftRevision: revision })
    await expect(
      f.service.save(f.sessions[1]!.owner, f.sessions[1]!.sessionId, {
        draft: { ...draft, prompt: 'other' },
        expectedDraftRevision: revision,
      }),
    ).rejects.toThrow(/conflict/i)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft?.kind).toBe('image')
  })
  it.each(['rejected', 'unavailable'] as const)(
    'saves an authored draft without acknowledging a deleted established target (%s)',
    async (lookup) => {
      const f = fixture()
      await f.service.open(1, request)
      const accepted = await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
        commandId: 'first',
        draft,
      })
      const [key, established] = [...f.journals.entries()][0]!
      const source = await f.dependencies.resolveSource(request)
      vi.mocked(f.dependencies.resolveSource).mockImplementation(async (intent) => {
        if (intent.target.kind !== 'existing') return source
        expect(intent.target.nodeId).toBe(accepted.nodeId)
        if (lookup === 'rejected') throw new Error('The established editor target was deleted.')
        return { ...source, availability: 'missing', targetFingerprint: undefined }
      })
      const authored = { ...draft, prompt: 'preserve work after target deletion' }
      f.service.markDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { dirty: true })
      const saved = await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
        draft: authored,
        expectedDraftRevision: established.draftRevision,
      })
      expect(saved).toMatchObject({
        draft: authored,
        draftRevision: established.draftRevision + 1,
        targetNodeId: accepted.nodeId,
        availability: 'available',
      })
      expect(f.journals.get(key)).toEqual({
        ...established,
        draft: authored,
        draftRevision: established.draftRevision + 1,
        sourceChanged: false,
      })
      expect(f.journals.get(key)?.commands?.first?.command).toMatchObject({
        targetNodeId: accepted.nodeId,
        targetMustExist: true,
      })
      expect(f.service.isDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).toBe(false)
      expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
      f.service.markDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { dirty: true })
      await expect(
        f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
          draft: { ...draft, prompt: 'stale working copy' },
          expectedDraftRevision: established.draftRevision,
        }),
      ).rejects.toThrow(/conflict/i)
      expect(f.journals.get(key)?.draft).toEqual(authored)
      expect(f.journals.get(key)?.draftRevision).toBe(saved.draftRevision)
      expect(f.service.isDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).toBe(true)
      f.service.close(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
      const restarted = new CanvasMediaWindowService(f.dependencies)
      trackOpenedMediaSessions(restarted, f.sessions)
      await restarted.open(1, request)
      expect(await restarted.read(f.sessions[1]!.owner, f.sessions[1]!.sessionId)).toMatchObject({
        draft: authored,
        draftRevision: saved.draftRevision,
        targetNodeId: accepted.nodeId,
        submission: established.submission,
      })
      expect(f.journals.get(key)?.targetFingerprint).toBe(established.targetFingerprint)
      expect(f.journals.get(key)?.commands?.first?.command).toEqual(established.commands?.first?.command)
      expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
    },
  )
  it('saves a new draft after explicit target deletion without clearing the existing target or receipt', async () => {
    const f = fixture(),
      existingRequest: OpenCanvasMediaWindowRequest = { ...request, target: { kind: 'existing', nodeId: 'editor-a' } }
    await f.service.open(1, existingRequest)
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    const [key, established] = [...f.journals.entries()][0]!
    const source = await f.dependencies.resolveSource(request)
    vi.mocked(f.dependencies.resolveSource).mockImplementation(async (intent) => {
      if (intent.target.kind === 'existing') throw new Error('The established editor target was deleted.')
      return source
    })
    const authored = { ...draft, prompt: 'independent journal survives explicit target deletion' }
    f.service.markDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { dirty: true })
    const saved = await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      draft: authored,
      expectedDraftRevision: established.draftRevision,
    })
    expect(saved).toMatchObject({
      draft: authored,
      draftRevision: established.draftRevision + 1,
      targetNodeId: 'editor-a',
      availability: 'missing',
    })
    expect(f.journals.get(key)).toEqual({
      ...established,
      draft: authored,
      draftRevision: established.draftRevision + 1,
    })
    expect(f.journals.get(key)?.commands?.first?.command).toMatchObject({
      targetNodeId: 'editor-a',
      targetMustExist: true,
    })
    expect(f.service.isDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).toBe(false)
    await expect(
      f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'after-delete', draft: authored }),
    ).rejects.toThrow(/deleted/i)
    expect(f.journals.get(key)?.draft).toEqual(authored)
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
  })
  it('saving after target deletion preserves the unknown acceptance lock and query-only recovery', async () => {
    const f = fixture()
    await f.service.open(1, request)
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    vi.mocked(f.dependencies.submit).mockRejectedValueOnce(new Error('Acceptance lost after dispatch.'))
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      commandId: 'unknown',
      draft: { ...draft, prompt: 'unknown accepted input' },
    })
    const [key, established] = [...f.journals.entries()][0]!
    expect(established.submission?.status).toBe('acceptance_unknown')
    const source = await f.dependencies.resolveSource(request)
    vi.mocked(f.dependencies.resolveSource).mockImplementation(async (intent) => {
      if (intent.target.kind === 'existing') throw new Error('The established editor target was deleted.')
      return source
    })
    const authored = { ...draft, prompt: 'preserve work without unlocking acceptance' }
    f.service.markDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { dirty: true })
    const saved = await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      draft: authored,
      expectedDraftRevision: established.draftRevision,
    })
    expect(f.journals.get(key)).toEqual({
      ...established,
      draft: authored,
      draftRevision: established.draftRevision + 1,
      sourceChanged: false,
    })
    expect(
      await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
        commandId: 'must-not-dispatch',
        draft: authored,
        expectedDraftRevision: saved.draftRevision,
      }),
    ).toEqual(established.submission)
    await f.service.recover(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    expect(f.journals.get(key)?.commands).toEqual(established.commands)
    expect(f.journals.get(key)?.targetFingerprint).toBe(established.targetFingerprint)
    expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft).toEqual(authored)
    expect(f.dependencies.submit).toHaveBeenCalledTimes(2)
  })
  it('retains the latest serialized fingerprint when a target lookup fails during Save', async () => {
    const f = fixture()
    await f.service.open(1, request)
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    const [key, established] = [...f.journals.entries()][0]!
    const source = await f.dependencies.resolveSource(request)
    let release!: () => void
    const lookup = new Promise<void>((resolveLookup) => {
      release = resolveLookup
    })
    const targetLookup = vi.fn(async () => {
      await lookup
      throw new Error('The established editor target was deleted.')
    })
    vi.mocked(f.dependencies.resolveSource).mockImplementation(async (intent) =>
      intent.target.kind === 'existing' ? targetLookup() : source,
    )
    f.service.markDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { dirty: true })
    const authored = { ...draft, prompt: 'save while an acknowledgement query is pending' }
    const pending = f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
      draft: authored,
      expectedDraftRevision: established.draftRevision,
    })
    await vi.waitFor(() => expect(targetLookup).toHaveBeenCalledTimes(1))
    const current = await f.dependencies.mutateJournal(key, (journal) => ({
      ...journal!,
      targetFingerprint: 'latest-serialized-fingerprint',
    }))
    release()
    await pending
    expect(f.journals.get(key)).toEqual({
      ...current,
      draft: authored,
      draftRevision: current.draftRevision + 1,
      sourceChanged: false,
    })
    expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
  })
  it.each(['validation', 'journal'] as const)(
    'retains the saved draft and dirty state when saving after target deletion fails (%s)',
    async (failure) => {
      const f = fixture()
      await f.service.open(1, request)
      await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
      const [key, established] = [...f.journals.entries()][0]!
      const source = await f.dependencies.resolveSource(request)
      vi.mocked(f.dependencies.resolveSource).mockImplementation(async (intent) => {
        if (intent.target.kind === 'existing') throw new Error('The established editor target was deleted.')
        return source
      })
      f.service.markDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { dirty: true })
      if (failure === 'validation')
        vi.mocked(f.dependencies.validateDraft).mockRejectedValueOnce(new Error('Invalid authored draft.'))
      else
        f.dependencies.mutateJournal = vi.fn(async () => {
          throw new Error('Journal write failed.')
        })
      await expect(
        f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, {
          draft: { ...draft, prompt: 'must remain dirty' },
          expectedDraftRevision: established.draftRevision,
        }),
      ).rejects.toThrow(failure === 'validation' ? /Invalid authored draft/u : /Journal write failed/u)
      expect(f.journals.get(key)).toEqual(established)
      expect(f.service.isDirty(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).toBe(true)
      expect((await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).draft).toEqual(draft)
      expect(f.dependencies.submit).toHaveBeenCalledTimes(1)
    },
  )
  it('preserves saved draft on source loss but rejects generation; child cannot access another session', async () => {
    const f = fixture()
    await f.service.open(1, request)
    await f.service.save(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { draft })
    vi.mocked(f.dependencies.resolveSource).mockRejectedValue(new Error('deleted owner'))
    const session = await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
    expect(session.availability).toBe('missing')
    expect(session.draft).toEqual(draft)
    expect(session.sourceIssue).toBeTruthy()
    await expect(
      f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft }),
    ).rejects.toThrow()
    await expect(f.service.read(99, 'unknown-session')).rejects.toThrow()
  })
  it('does not cancel accepted/inflight runs when owner closes; ignores late window publications', async () => {
    const f = fixture()
    await f.service.open(1, request)
    await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'first', draft })
    f.service.closeOwner(1)
    expect(f.dependencies.cancelSubmission).not.toHaveBeenCalled()
    await f.service.synchronize()
    await expect(f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)).rejects.toThrow()
  })
  it('existing targets use exactly the validated node and no derived identity', async () => {
    const f = fixture()
    await f.service.open(1, { ...request, target: { kind: 'existing', nodeId: 'editor-a' } })
    const result = await f.service.submit(f.sessions[0]!.owner, f.sessions[0]!.sessionId, { commandId: 'edit', draft })
    expect(result.nodeId).toBe('editor-a')
  })
  it.each([
    `hoodmagic-image://generation-content/${'a'.repeat(64)}`,
    `hoodmagic-image://workbench/${'a'.repeat(64)}.png`,
    `hoodmagic-media://workbench/${'a'.repeat(64)}.mp4`,
  ])(
    'projects a recoverable canonical Canvas preview without acquiring Chat resource authority: %s',
    async (mediaUrl) => {
      const f = fixture()
      vi.mocked(f.dependencies.resolveSource).mockResolvedValue({
        kind: 'image',
        revision: 'v1-bytes',
        mediaUrl,
        title: 'V1',
        availability: 'available',
        workflowRevision: 1,
      })
      await f.service.open(1, request)
      const session = await f.service.read(f.sessions[0]!.owner, f.sessions[0]!.sessionId)
      expect(new URL(session.mediaUrl).searchParams.get('recovery')).toMatch(/^[a-f0-9-]{36}$/u)
      expect(new URL(session.mediaUrl).searchParams.get('mediaSession')).toBe(session.sessionId)
      expect(session.mediaUrl.split('?')[0]).toBe(mediaUrl)
      expect(session.source).toEqual(request.source)
    },
  )
})

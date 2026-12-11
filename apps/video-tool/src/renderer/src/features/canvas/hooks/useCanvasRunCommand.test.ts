import type { GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { canvasGenerationBridgeError } from '../../../../../shared/ipc/canvasGenerationFailure'

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>()
  return {
    ...actual,
    useCallback: <Callback extends (...args: never[]) => unknown>(callback: Callback): Callback => callback,
    useRef: <Value>(initialValue: Value) => ({ current: initialValue }),
  }
})

import { useCanvasRunCommand } from './useCanvasRunCommand'

const workflow = {
  id: 'workflow-run-admission',
  revision: 3,
  nodes: [
    {
      id: 'video-1',
      type: 'video_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Video',
        prompt: 'A secure submission',
        provider: 'hoodmagic',
        model: 'video-model',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
        watermark: false,
        returnLastFrame: false,
      },
    },
  ],
  edges: [],
} as unknown as WorkflowDocument

const acceptedVideoRun = {
  id: 'video-run-1',
  commandId: 'video-command-1',
  commandFingerprint: 'video-fingerprint-1',
  workflowId: workflow.id,
  nodeId: 'video-1',
  mediaKind: 'video',
  status: 'accepted',
  revision: 0,
  submissionSequence: 1,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: workflow.revision,
  artifactIds: [],
  acceptedAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
} as GenerationRun

const deferred = <Value>() => {
  let resolve: (value: Value) => void = () => undefined
  let reject: (reason?: unknown) => void = () => undefined
  const promise = new Promise<Value>((nextResolve, nextReject) => {
    resolve = nextResolve
    reject = nextReject
  })
  return { promise, reject, resolve }
}

const createHarness = (
  flush: (workflow: WorkflowDocument) => Promise<WorkflowDocument>,
  document = workflow,
  language: 'en' | 'zh' = 'en',
) => {
  const events: string[] = []
  const startVideoGeneration = vi.fn(async () => {
    events.push('start')
    return acceptedVideoRun
  })
  const api = {
    cancelVideoGeneration: vi.fn(),
    preflightCanvasNodeGeneration: vi.fn(async () => {
      events.push('preflight')
      return {
        ok: true,
        workflowId: document.id,
        nodeId: document.nodes[0]?.id ?? 'video-1',
        workflowRevision: document.revision,
        mediaKind: document.nodes[0]?.type === 'text_generation' ? ('text' as const) : ('video' as const),
        diagnostics: [],
      }
    }),
    getVideoGenerationNodeView: vi.fn(),
    pinVideoArtifact: vi.fn(),
    resumeVideoAutoSelection: vi.fn(),
    retryVideoGeneration: vi.fn(),
    reconcileVideoGenerationResult: vi.fn(),
    startVideoGeneration,
    startCanvasNodeGeneration: startVideoGeneration,
  }
  const runningNodeIds = new Set<string>()
  const setRunningNodeIds = vi.fn((update: (current: Set<string>) => Set<string>) => {
    const next = update(runningNodeIds)
    runningNodeIds.clear()
    for (const nodeId of next) runningNodeIds.add(nodeId)
  })
  const onError = vi.fn()
  const onToast = vi.fn()
  const reportConflict = vi.fn()
  const loadRuns = vi.fn(async () => undefined)
  const setTextGenerationViews = vi.fn()
  const historyRef = { current: { present: document } }
  const command = useCanvasRunCommand({
    api: api as never,
    autosave: {
      flush: async (nextWorkflow) => {
        events.push('flush:start')
        const acknowledged = await flush(nextWorkflow)
        events.push('flush:end')
        return acknowledged
      },
      reportConflict,
    },
    clearSaveTimer: vi.fn(),
    commitDocument: vi.fn() as never,
    currentWorkflowWithAssetStatuses: () => historyRef.current.present,
    disabledReasonFor: () => undefined,
    historyRef: historyRef as never,
    languageRef: { current: language },
    loadRuns,
    onError,
    onToast,
    runStartedLabel: 'started',
    submissionInFlightLabel: 'submitting',
    setImageGenerationViews: vi.fn() as never,
    setRunningNodeIds: setRunningNodeIds as never,
    setTextGenerationViews,
    setVideoGenerationViews: vi.fn() as never,
    videoGenerationViews: new Map([['video-1', { runtimeV2Enabled: true, runs: [], artifacts: [] }]]),
  })
  return {
    api,
    command,
    events,
    onError,
    onToast,
    startVideoGeneration,
    runningNodeIds,
    reportConflict,
    loadRuns,
    setTextGenerationViews,
    historyRef,
  }
}

describe('useCanvasRunCommand', () => {
  it.each(['text', 'image', 'video', 'audio'] as const)('submits a newly saved %s node using its permanent identity', async (mediaKind) => {
    const draftId = `draft-${mediaKind}-1`, savedId = `${mediaKind}-20`
    const draft = { ...workflow, nodes: [{ id: draftId, type: `${mediaKind}_generation`, position: { x: 0, y: 0 }, data: {} }] } as WorkflowDocument
    const saved = {
      ...draft, revision: draft.revision + 1,
      nodes: [{ ...draft.nodes[0], id: `${mediaKind}-19` }, { ...draft.nodes[0], id: savedId }],
      appliedCanvasCommands: [
        { nodeIdentityAssignments: [{ draftNodeId: draftId, permanentNodeId: `${mediaKind}-19` }] },
        { nodeIdentityAssignments: [{ draftNodeId: draftId, permanentNodeId: savedId }] },
      ],
    } as WorkflowDocument
    const harness = createHarness(async () => saved, draft)
    harness.api.startCanvasNodeGeneration.mockResolvedValueOnce({ ...acceptedVideoRun, nodeId: savedId, mediaKind })
    await expect(harness.command(draftId)).resolves.toBe(true)
    expect(harness.api.preflightCanvasNodeGeneration).toHaveBeenCalledWith({ workflowId: saved.id, nodeId: savedId, expectedWorkflowRevision: saved.revision })
    expect(harness.api.startCanvasNodeGeneration).toHaveBeenCalledWith(expect.objectContaining({ workflowId: saved.id, nodeId: savedId, expectedWorkflowRevision: saved.revision }))
    expect(harness.runningNodeIds.size).toBe(0)
  })

  it('admits only one immediate V2 video submission before autosave resolves', async () => {
    const pending: Array<ReturnType<typeof deferred<WorkflowDocument>>> = []
    const harness = createHarness(() => {
      const next = deferred<WorkflowDocument>()
      pending.push(next)
      return next.promise
    })

    const first = harness.command('video-1')
    const second = harness.command('video-1')

    try {
      expect(pending).toHaveLength(1)
    } finally {
      for (const operation of pending) operation.resolve(workflow)
      await Promise.allSettled([first, second])
    }

    await expect(second).resolves.toBe(false)
    expect(harness.onError).toHaveBeenCalledExactlyOnceWith('submitting')
    expect(harness.startVideoGeneration).toHaveBeenCalledOnce()
    expect(harness.events).toEqual(['flush:start', 'flush:end', 'preflight', 'start'])
  })

  it('admits one draft/permanent double click when the document event precedes the save reply, without releasing the other invocation', async () => {
    const draftId = 'draft-text-event-before-reply', savedId = 'text-20'
    const draft = { ...workflow, nodes: [{ id: draftId, type: 'text_generation', position: { x: 0, y: 0 }, data: {} }] } as WorkflowDocument
    const saved = {
      ...draft, revision: draft.revision + 1, nodes: [{ ...draft.nodes[0], id: savedId }],
      appliedCanvasCommands: [{ nodeIdentityAssignments: [{ draftNodeId: draftId, permanentNodeId: savedId }] }],
    } as WorkflowDocument
    const draftSaveReply = deferred<WorkflowDocument>()
    const permanentSaveReply = deferred<WorkflowDocument>()
    const flush = vi.fn<(document: WorkflowDocument) => Promise<WorkflowDocument>>()
      .mockImplementationOnce(() => draftSaveReply.promise)
      .mockImplementationOnce(() => permanentSaveReply.promise)
    const harness = createHarness(flush, draft)
    harness.api.startCanvasNodeGeneration.mockResolvedValueOnce({ ...acceptedVideoRun, nodeId: savedId, mediaKind: 'text' })

    const first = harness.command(draftId)
    // Main's document_updated has remapped history/panels while its IPC reply
    // is still pending. The next user click therefore carries the permanent ID.
    harness.historyRef.current = { present: saved }
    const second = harness.command(savedId)
    expect(flush).toHaveBeenCalledTimes(2)

    draftSaveReply.resolve(saved)
    await expect(first).resolves.toBe(false)
    expect(harness.api.startCanvasNodeGeneration).not.toHaveBeenCalled()
    expect(harness.runningNodeIds.has(savedId)).toBe(true)
    // The first call's finally must not release the second call's permanent ID.
    await expect(harness.command(savedId)).resolves.toBe(false)
    expect(flush).toHaveBeenCalledTimes(2)

    permanentSaveReply.resolve(saved)
    await expect(second).resolves.toBe(true)
    expect(harness.api.preflightCanvasNodeGeneration).toHaveBeenCalledOnce()
    expect(harness.api.startCanvasNodeGeneration).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ nodeId: savedId, workflowId: saved.id }))
    expect(harness.onError.mock.calls).toEqual([['submitting'], ['submitting']])
    expect(harness.runningNodeIds.size).toBe(0)
  })

  it('holds the permanent identity during preflight after the draft save has resolved', async () => {
    const draftId = 'draft-text-preflight', savedId = 'text-21'
    const draft = { ...workflow, nodes: [{ id: draftId, type: 'text_generation', position: { x: 0, y: 0 }, data: {} }] } as WorkflowDocument
    const saved = {
      ...draft, revision: draft.revision + 1, nodes: [{ ...draft.nodes[0], id: savedId }],
      appliedCanvasCommands: [{ nodeIdentityAssignments: [{ draftNodeId: draftId, permanentNodeId: savedId }] }],
    } as WorkflowDocument
    const flush = vi.fn(async () => saved)
    const harness = createHarness(flush, draft)
    const preflight = deferred<Awaited<ReturnType<typeof harness.api.preflightCanvasNodeGeneration>>>()
    harness.api.preflightCanvasNodeGeneration.mockImplementationOnce(() => preflight.promise)
    harness.api.startCanvasNodeGeneration.mockResolvedValueOnce({ ...acceptedVideoRun, nodeId: savedId, mediaKind: 'text' })
    const first = harness.command(draftId)
    harness.historyRef.current = { present: saved }
    await vi.waitFor(() => expect(harness.api.preflightCanvasNodeGeneration).toHaveBeenCalledOnce())
    expect(harness.runningNodeIds.has(draftId)).toBe(false)
    expect(harness.runningNodeIds.has(savedId)).toBe(true)
    await expect(harness.command(savedId)).resolves.toBe(false)
    expect(flush).toHaveBeenCalledOnce()
    preflight.resolve({ ok: true, workflowId: saved.id, nodeId: savedId, workflowRevision: saved.revision, mediaKind: 'text', diagnostics: [] })
    await expect(first).resolves.toBe(true)
    expect(harness.api.startCanvasNodeGeneration).toHaveBeenCalledOnce()
    expect(harness.runningNodeIds.size).toBe(0)
  })

  it('releases the local admission after a failed submission so the user can retry', async () => {
    const first = deferred<WorkflowDocument>()
    const harness = createHarness(
      vi
        .fn<() => Promise<WorkflowDocument>>()
        .mockImplementationOnce(() => first.promise)
        .mockResolvedValueOnce(workflow),
    )

    const failed = harness.command('video-1')
    first.reject(new Error('autosave failed'))
    await expect(failed).resolves.toBe(false)
    await expect(harness.command('video-1')).resolves.toBe(true)

    expect(harness.startVideoGeneration).toHaveBeenCalledOnce()
  })

  const textWorkflow = {
    ...workflow,
    nodes: [{ id: 'text-1', type: 'text_generation', position: { x: 0, y: 0 }, data: {} }],
  } as WorkflowDocument

  it.each([
    ['zh', '原件不可用'],
    ['en', 'original file'],
  ] as const)('uses safe %s text copy for a start IPC rejection and allows retry', async (language, hint) => {
    const harness = createHarness(async (document) => document, textWorkflow, language)
    harness.api.startCanvasNodeGeneration.mockRejectedValueOnce(
      new Error(canvasGenerationBridgeError('text_material_original_missing').message),
    )
    await expect(harness.command('text-1')).resolves.toBe(false)
    expect(harness.onError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(hint))
    expect(harness.onToast).not.toHaveBeenCalled()
    expect(harness.setTextGenerationViews).not.toHaveBeenCalled()
    expect(harness.loadRuns).toHaveBeenCalledOnce()
    expect(harness.runningNodeIds.size).toBe(0)
    harness.api.startCanvasNodeGeneration.mockResolvedValueOnce({
      ...acceptedVideoRun,
      mediaKind: 'text',
      nodeId: 'text-1',
    })
    await expect(harness.command('text-1')).resolves.toBe(true)
    expect(harness.setTextGenerationViews).toHaveBeenCalledOnce()
    expect(harness.onToast).toHaveBeenCalledExactlyOnceWith('started', undefined, 'success')
  })

  it.each([
    ['material_hash_missing', 'content fingerprint'],
    ['upstream_selection_missing', 'selected'],
    ['incompatible_media', 'does not accept'],
    ['snapshot_mismatch', 'input snapshot'],
  ])('localizes text preflight %s and never submits or displays raw diagnostics', async (code, hint) => {
    const harness = createHarness(async (document) => document, textWorkflow)
    harness.api.preflightCanvasNodeGeneration.mockResolvedValueOnce({
      ok: false,
      workflowId: textWorkflow.id,
      nodeId: 'text-1',
      workflowRevision: textWorkflow.revision,
      mediaKind: 'text',
      diagnostics: [
        {
          code,
          message: 'Bearer sk-secret https://private.invalid/path?token=secret',
          nodeId: 'text-1',
          portId: 'references',
        },
      ],
    } as never)
    await expect(harness.command('text-1')).resolves.toBe(false)
    expect(harness.onError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(hint))
    expect(harness.onError.mock.calls[0]?.[0]).not.toMatch(/Bearer|secret|https?:|private/u)
    expect(harness.api.startCanvasNodeGeneration).not.toHaveBeenCalled()
    expect(harness.runningNodeIds.size).toBe(0)
  })

  it('keeps autosave conflict handling and explains it as a text-node conflict', async () => {
    const conflict = Object.assign(new Error('private stale details'), { name: 'StaleWorkflowRevisionError' })
    const harness = createHarness(async () => {
      throw conflict
    }, textWorkflow)
    await expect(harness.command('text-1')).resolves.toBe(false)
    expect(harness.reportConflict).toHaveBeenCalledExactlyOnceWith(conflict)
    expect(harness.onError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('canvas to save'))
    expect(harness.onError.mock.calls[0]?.[0]).not.toContain('private')
    expect(harness.api.startCanvasNodeGeneration).not.toHaveBeenCalled()
  })

  it('keeps unknown text start errors text-specific without copying sensitive details', async () => {
    const harness = createHarness(async (document) => document, textWorkflow)
    harness.api.startCanvasNodeGeneration.mockRejectedValueOnce(new Error('Bearer sk-secret https://private.invalid'))
    await expect(harness.command('text-1')).resolves.toBe(false)
    expect(harness.onError).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Text generation could not start'))
    expect(harness.onError.mock.calls[0]?.[0]).not.toMatch(/Bearer|secret|https?:|private/u)
  })
})

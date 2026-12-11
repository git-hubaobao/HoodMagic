import { createDefaultVideoToolSettings } from '@hoodmagic/storage'
import {
  createPrimaryWorkflow,
  type WorkflowDocument,
  type WorkflowNodeRun,
  type WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'
import { createElement, type SetStateAction } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import { createHistory } from '../../../workflow/history'
import { useCanvasRetryRunCommand } from './useCanvasRetryRunCommand'

const createdAt = '2026-07-29T00:00:00.000Z'

const mountHook = <T,>(useHook: () => T): T => {
  let result: T | undefined
  const Harness = () => {
    result = useHook()
    return null
  }
  renderToStaticMarkup(createElement(Harness))
  if (result === undefined) throw new Error('Hook harness did not render.')
  return result
}

const deferred = <T,>() => {
  let resolvePromise: (value: T | PromiseLike<T>) => void = () => undefined
  let rejectPromise: (reason?: unknown) => void = () => undefined
  const promise = new Promise<T>((resolve, reject) => {
    resolvePromise = resolve
    rejectPromise = reject
  })
  return { promise, resolve: resolvePromise, reject: rejectPromise }
}

const sourceRun = (): WorkflowVideoNodeRun => ({
  id: 'run-source',
  commandId: 'command-source',
  workflowId: 'workflow-project-1-primary',
  nodeId: 'video-1',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'A quiet city at dawn',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: 'provider-v1',
    model: 'doubao-seedance-2-0-260128',
    modelConfigId: 'video-model',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
  inputFingerprint: 'input-v1',
  request: {
    provider: 'hoodmagic',
    model: 'doubao-seedance-2-0-260128',
    prompt: 'A quiet city at dawn',
    mode: 'text_only',
    content: [{ type: 'text', text: 'A quiet city at dawn' }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  taskId: 'task-source',
  output: {
    availability: 'available',
    videoUrl: 'https://cdn.example.com/run-source.mp4',
    localFilePath: 'C:\\videos\\run-source.mp4',
    localFileUrl: 'file:///videos/run-source.mp4',
    createdAt,
  },
  createdAt,
  updatedAt: createdAt,
  completedAt: createdAt,
})

const providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto = {
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'video-model',
      mediaKind: 'video',
      display: { groupLabel: 'Profile', modelLabel: 'Video' },
      capabilities: {
        supportedResolutions: ['720p'],
        supportedRatios: ['16:9'],
        durationMin: 5,
        durationMax: 5,
        allowSmartDuration: false,
        supportsAudio: false,
        supportsWebSearch: false,
        supportsLastFrame: false,
        supportsOmniReference: false,
        supportsFirstFrame: false,
        supportsFirstLastFrame: false,
      },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
  ],
  retiredModels: [],
  defaults: {},
}

type HookOptions = Parameters<typeof useCanvasRetryRunCommand>[0]

const createHarness = (
  overrides: Partial<HookOptions> = {},
  initialRunningNodeIds: ReadonlySet<string> = new Set(),
) => {
  const workflow = createPrimaryWorkflow('project-1', createdAt)
  const run = sourceRun()
  let runningNodeIds = new Set(initialRunningNodeIds)
  const setRunningNodeIds = vi.fn((action: SetStateAction<Set<string>>) => {
    runningNodeIds = typeof action === 'function' ? action(runningNodeIds) : action
  })
  const { taskId: _taskId, output: _output, completedAt: _completedAt, ...retryRunBase } = run
  const retriedRun: WorkflowNodeRun = {
    ...retryRunBase,
    id: 'run-retried',
    commandId: 'command-retried',
    status: 'submitting',
  }
  const options: HookOptions = {
    api: {
      retryWorkflowRun: vi.fn(async () => retriedRun),
    },
    autosave: {
      flush: vi.fn(async (document: WorkflowDocument) => ({ ...document, revision: 17 })),
      reportConflict: vi.fn(),
    },
    clearSaveTimer: vi.fn(),
    historyRef: { current: createHistory(workflow) },
    imageProfileLoadError: undefined,
    imageProfilesLoadedRef: { current: true },
    imageProfilesRef: { current: [] },
    imageValidationReason: vi.fn(() => 'Image retry unavailable.'),
    loadRuns: vi.fn(async () => undefined),
    providerRuntimeCatalog,
    onError: vi.fn(),
    onToast: vi.fn(),
    persistenceRef: {
      current: { status: 'idle', acknowledgedRevision: workflow.revision },
    },
    runStartedLabel: 'Run started.',
    runningNodeIds: initialRunningNodeIds,
    runsRef: { current: [run] },
    selectionInFlightRef: { current: false },
    selectionPromiseRef: { current: undefined },
    setRunningNodeIds,
    settingsRef: {
      current: { ...createDefaultVideoToolSettings(), interfaceLanguage: 'en' },
    },
    upsertRun: vi.fn(),
    ...overrides,
  }

  return {
    options,
    retryRun: mountHook(() => useCanvasRetryRunCommand(options)),
    run,
    retriedRun,
    runningNodeIds: () => runningNodeIds,
  }
}

describe('useCanvasRetryRunCommand', () => {
  it('rejects initial ineligibility without starting submission side effects', async () => {
    const initialRunningNodeIds = new Set(['video-1'])
    const harness = createHarness({}, initialRunningNodeIds)

    await expect(harness.retryRun(harness.run)).resolves.toBe(false)

    expect(harness.options.onError).toHaveBeenCalledExactlyOnceWith(expect.any(String))
    expect(harness.options.api.retryWorkflowRun).not.toHaveBeenCalled()
    expect(harness.options.autosave.flush).not.toHaveBeenCalled()
    expect(harness.options.clearSaveTimer).not.toHaveBeenCalled()
    expect(harness.options.setRunningNodeIds).not.toHaveBeenCalled()
    expect(harness.runningNodeIds()).toEqual(initialRunningNodeIds)
  })

  it('waits for selection and autosave, then submits the acknowledged revision and handles success', async () => {
    const selection = deferred<boolean>()
    const acknowledged = deferred<WorkflowDocument>()
    const workflow = createPrimaryWorkflow('acknowledged-project', createdAt)
    const flush = vi.fn(async () => acknowledged.promise)
    const harness = createHarness({
      autosave: {
        flush,
        reportConflict: vi.fn(),
      },
      selectionPromiseRef: { current: selection.promise },
    })

    const submission = harness.retryRun(harness.run)

    expect(harness.runningNodeIds()).toEqual(new Set(['video-1']))
    expect(harness.options.clearSaveTimer).toHaveBeenCalledTimes(1)
    expect(flush).not.toHaveBeenCalled()
    expect(harness.options.api.retryWorkflowRun).not.toHaveBeenCalled()

    selection.resolve(true)
    await selection.promise
    await vi.waitFor(() => expect(flush).toHaveBeenCalledTimes(1))
    expect(flush).toHaveBeenCalledWith(harness.options.historyRef.current.present)
    expect(harness.options.api.retryWorkflowRun).not.toHaveBeenCalled()

    acknowledged.resolve({ ...workflow, revision: 37 })
    await expect(submission).resolves.toBe(true)

    expect(harness.options.api.retryWorkflowRun).toHaveBeenCalledExactlyOnceWith({
      workflowId: harness.run.workflowId,
      runId: harness.run.id,
      expectedRevision: 37,
      commandId: expect.any(String),
    })
    expect(harness.options.upsertRun).toHaveBeenCalledExactlyOnceWith(harness.retriedRun)
    expect(harness.options.onToast).toHaveBeenCalledExactlyOnceWith('Run started.', undefined, 'success')
    expect(harness.options.onError).not.toHaveBeenCalled()
    expect(harness.runningNodeIds()).toEqual(new Set())
  })

  it('reports revision conflicts, refreshes runs, routes the error, and clears running state', async () => {
    const conflict = new Error('workflow revision is stale')
    conflict.name = 'StaleWorkflowRevisionError'
    const retryWorkflowRun = vi.fn(async (): Promise<WorkflowNodeRun> => {
      throw conflict
    })
    const harness = createHarness({
      api: { retryWorkflowRun },
    })

    await expect(harness.retryRun(harness.run)).resolves.toBe(false)

    expect(harness.options.autosave.reportConflict).toHaveBeenCalledExactlyOnceWith(conflict)
    expect(harness.options.loadRuns).toHaveBeenCalledTimes(1)
    expect(harness.options.onError).toHaveBeenCalledExactlyOnceWith(
      'The workflow run failed. Check the generation configuration and try again.',
    )
    expect(harness.options.upsertRun).not.toHaveBeenCalled()
    expect(harness.options.onToast).not.toHaveBeenCalled()
    expect(harness.runningNodeIds()).toEqual(new Set())
    expect(harness.options.setRunningNodeIds).toHaveBeenCalledTimes(2)
  })

  it('clears running state in finally when autosave preflight fails', async () => {
    const autosaveError = new Error('autosave unavailable')
    const harness = createHarness({
      autosave: {
        flush: vi.fn(async () => {
          throw autosaveError
        }),
        reportConflict: vi.fn(),
      },
    })

    await expect(harness.retryRun(harness.run)).resolves.toBe(false)

    expect(harness.options.api.retryWorkflowRun).not.toHaveBeenCalled()
    expect(harness.options.loadRuns).toHaveBeenCalledTimes(1)
    expect(harness.runningNodeIds()).toEqual(new Set())
    expect(harness.options.setRunningNodeIds).toHaveBeenCalledTimes(2)
  })
})

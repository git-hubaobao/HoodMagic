import type { ImageTask, ImageTaskEvent } from '@hoodmagic/image-core'
import type { VideoTask, WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import type { TaskEventBus } from '../taskEventBus'
import type { VideoToolDataStore } from '../videoToolDataStore'
import type { WorkflowRepository } from './workflowRepository'
import { WorkflowRunner, WorkflowRunnerDisposedError, type WorkflowTaskCoordinator } from './workflowRunner'
import type { WorkflowRunnerInFlightRegistry } from './workflowRunnerInFlightRegistry'

const terminalRun = (commandId: string): WorkflowNodeRun => ({
  mediaKind: 'video',
  id: `run-${commandId}`,
  commandId,
  workflowId: 'workflow-g0-registry',
  nodeId: 'video-node',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-node',
    prompt: 'Characterize command delivery retention.',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: 'provider-profile-g0-registry',
    model: 'doubao-seedance-2-0-fast-260128',
    generationMode: 'text_only',
    resolution: '720p',
    ratio: 'adaptive',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    tokenEstimateSnapshot: {
      draftMode: 'off',
      minimumFloorRequired: false,
    },
  },
  inputFingerprint: 'workflow-input-g0-registry',
  request: {
    provider: 'hoodmagic',
    model: 'doubao-seedance-2-0-fast-260128',
    prompt: 'Characterize command delivery retention.',
    mode: 'text_only',
    content: [{ type: 'text', text: 'Characterize command delivery retention.' }],
    resolution: '720p',
    ratio: 'adaptive',
    duration: 5,
    generateAudio: false,
  },
  output: {
    availability: 'available',
    videoUrl: `https://cdn.example.com/${commandId}.mp4`,
    createdAt: '2026-07-27T00:00:00.000Z',
  },
  createdAt: '2026-07-27T00:00:00.000Z',
  updatedAt: '2026-07-27T00:00:01.000Z',
  completedAt: '2026-07-27T00:00:01.000Z',
})

const activeRun = (index: number): WorkflowNodeRun => {
  const { completedAt: _completedAt, output: _output, ...run } = terminalRun(`task-${index}`)
  return { ...run, status: 'submitting' }
}

const videoTask = (index: number, status: VideoTask['status']): VideoTask => ({
  id: `task-${index}`,
  provider: 'hoodmagic',
  status,
  model: 'doubao-seedance-2-0-fast-260128',
  prompt: 'Registry pressure test.',
  origin: {
    kind: 'workflow',
    projectId: 'project-g0-registry',
    workflowId: 'workflow-g0-registry',
    nodeId: 'video-node',
    runId: `run-task-${index}`,
  },
  createdAt: '2026-07-27T00:00:00.000Z',
  updatedAt: '2026-07-27T00:00:01.000Z',
  ...(status === 'succeeded'
    ? {
        videoUrl: `https://cdn.example.com/task-${index}.mp4`,
        completedAt: '2026-07-27T00:00:01.000Z',
      }
    : {}),
})

const eventBus = {
  subscribe: vi.fn(() => vi.fn()),
} as unknown as TaskEventBus

// Delivery lookup follows the runtime's read-freeze guard before returning a
// previously persisted command, so these retention fixtures need a workflow shell.
const deliveredWorkflow = { nodes: [] }

describe('workflow runtime registry governance', () => {
  it('releases 1,000 completed command deliveries instead of retaining every command forever', async () => {
    const repository = {
      getWorkflow: async () => deliveredWorkflow,
      withWorkflowSubmission: async <T>(_workflowId: string, operation: () => Promise<T>): Promise<T> => operation(),
      findCommandDeliveryById: async (_workflowId: string, commandId: string) => ({
        run: terminalRun(commandId),
      }),
    } as unknown as WorkflowRepository
    const runner = new WorkflowRunner({
      repository,
      dataStore: {} as VideoToolDataStore,
      coordinator: {} as WorkflowTaskCoordinator,
      taskEventBus: eventBus,
    })
    const commandCount = 1_000

    try {
      const completed = await Promise.all(
        Array.from({ length: commandCount }, (_, index) =>
          runner.runNode({
            workflowId: 'workflow-g0-registry',
            nodeId: 'video-node',
            expectedRevision: 1,
            commandId: `command-${index}`,
          }),
        ),
      )
      expect(completed).toHaveLength(commandCount)
      expect(completed.every((run) => run.status === 'succeeded')).toBe(true)

      const inFlight = (runner as unknown as { inFlight: WorkflowRunnerInFlightRegistry }).inFlight
      expect(inFlight.diagnostics().activeCommandCount).toBe(0)
    } finally {
      await runner.dispose()
    }
  })

  it('releases 1,000 terminal task bindings and clears a binding when persistence throws', async () => {
    const runs = new Map<string, WorkflowNodeRun>()
    const updateRun = vi.fn(
      async (
        _workflowId: string,
        runId: string,
        update: (run: WorkflowNodeRun) => WorkflowNodeRun | Promise<WorkflowNodeRun>,
      ) => {
        const current = runs.get(runId)
        if (!current) throw new Error(`Missing pressure-test run: ${runId}`)
        const next = await update(current)
        runs.set(runId, next)
        return next
      },
    )
    const repository = {
      updateRun,
      enrichTerminalRunOutput: vi.fn(),
    } as unknown as WorkflowRepository
    const runner = new WorkflowRunner({
      repository,
      dataStore: {} as VideoToolDataStore,
      coordinator: {} as WorkflowTaskCoordinator,
      taskEventBus: eventBus,
    })
    const applyTaskToRun = (
      runner as unknown as {
        applyTaskToRun(workflowId: string, runId: string, task: VideoTask): Promise<WorkflowNodeRun>
      }
    ).applyTaskToRun.bind(runner)
    const inFlight = (runner as unknown as { inFlight: WorkflowRunnerInFlightRegistry }).inFlight
    let maximumBindingCount = 0

    try {
      for (let index = 0; index < 1_000; index += 1) {
        const runId = `run-task-${index}`
        runs.set(runId, activeRun(index))
        await applyTaskToRun('workflow-g0-registry', runId, videoTask(index, 'running'))
        maximumBindingCount = Math.max(maximumBindingCount, inFlight.diagnostics().taskBindingCount)
        await applyTaskToRun('workflow-g0-registry', runId, videoTask(index, 'succeeded'))
        expect(inFlight.diagnostics().taskBindingCount).toBe(0)
      }
      expect(maximumBindingCount).toBe(1)

      const throwingRunId = 'run-task-1000'
      runs.set(throwingRunId, activeRun(1_000))
      await applyTaskToRun('workflow-g0-registry', throwingRunId, videoTask(1_000, 'running'))
      updateRun.mockRejectedValueOnce(new Error('simulated persistence failure'))
      await expect(
        applyTaskToRun('workflow-g0-registry', throwingRunId, videoTask(1_000, 'succeeded')),
      ).rejects.toThrow('simulated persistence failure')
      expect(inFlight.diagnostics().taskBindingCount).toBe(0)
    } finally {
      await runner.dispose()
    }
  })

  it('drains accepted work, clears every registry, and rejects work after disposal starts', async () => {
    let releaseSubmission!: () => void
    const submissionGate = new Promise<void>((resolve) => {
      releaseSubmission = resolve
    })
    const repository = {
      getWorkflow: async () => deliveredWorkflow,
      withWorkflowSubmission: async <T>(_workflowId: string, operation: () => Promise<T>): Promise<T> => {
        await submissionGate
        return operation()
      },
      findCommandDeliveryById: async (_workflowId: string, commandId: string) => ({
        run: terminalRun(commandId),
      }),
    } as unknown as WorkflowRepository
    const runner = new WorkflowRunner({
      repository,
      dataStore: {} as VideoToolDataStore,
      coordinator: {} as WorkflowTaskCoordinator,
      taskEventBus: eventBus,
    })
    const accepted = runner.runNode({
      workflowId: 'workflow-g0-registry',
      nodeId: 'video-node',
      expectedRevision: 1,
      commandId: 'accepted-before-dispose',
    })
    const inFlight = (runner as unknown as { inFlight: WorkflowRunnerInFlightRegistry }).inFlight
    void accepted.then(() => inFlight.bindTask('late-accepted-binding', { workflowId: 'late', runId: 'late' }))
    const disposed = runner.dispose()
    const afterDispose = {
      workflowId: 'workflow-g0-registry',
      nodeId: 'video-node',
      expectedRevision: 1,
      commandId: 'rejected-after-dispose',
    }

    await expect(runner.runNode(afterDispose)).rejects.toBeInstanceOf(WorkflowRunnerDisposedError)
    await expect(runner.retryRun({ ...afterDispose, runId: 'run-source' })).rejects.toBeInstanceOf(
      WorkflowRunnerDisposedError,
    )
    await expect(runner.cancelRun({ workflowId: afterDispose.workflowId, runId: 'run-source' })).rejects.toBeInstanceOf(
      WorkflowRunnerDisposedError,
    )
    await expect(runner.reconcileTask(videoTask(2_000, 'running'))).rejects.toBeInstanceOf(WorkflowRunnerDisposedError)
    await expect(runner.recoverPersistedRuns()).rejects.toBeInstanceOf(WorkflowRunnerDisposedError)
    releaseSubmission()
    await expect(accepted).resolves.toMatchObject({ commandId: 'accepted-before-dispose', status: 'succeeded' })
    await disposed

    expect(inFlight.diagnostics()).toEqual({
      activeCommandCount: 0,
      taskBindingCount: 0,
      reconciliationCount: 0,
    })
  })

  it('reports image reconciliation failures with a safe actionable diagnostic', async () => {
    let listener: ((event: ImageTaskEvent) => void) | undefined
    const repository = {
      updateRun: vi.fn(async () => {
        throw new Error('apiKey=top-secret C:\\private\\artifact.png raw-provider-payload')
      }),
    } as unknown as WorkflowRepository
    const imageTaskEventBus = {
      subscribe: vi.fn((next: (event: ImageTaskEvent) => void) => {
        listener = next
        return vi.fn()
      }),
    }
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const runner = new WorkflowRunner({
      repository,
      dataStore: {} as VideoToolDataStore,
      coordinator: {} as WorkflowTaskCoordinator,
      taskEventBus: eventBus,
      imageTaskEventBus,
      legacyImageWritesEnabled: true,
    })
    const task: ImageTask = {
      id: 'image-task-sensitive',
      type: 'image_generation',
      status: 'running',
      request: {
        providerProfileId: 'image-profile',
        modelConfigId: 'image-model',
        upstreamModelSnapshot: 'image-upstream',
        configurationFingerprint: 'image-config-fingerprint',
        prompt: 'Safe diagnostic.',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
        origin: {
          kind: 'workflow',
          workflowId: 'workflow-g0-registry',
          nodeId: 'image-node',
          runId: 'image-run',
        },
      },
      createdAt: '2026-07-27T00:00:00.000Z',
      updatedAt: '2026-07-27T00:00:01.000Z',
    }

    try {
      listener?.({ type: 'updated', task })
      await vi.waitFor(() => expect(consoleError).toHaveBeenCalledTimes(1))
      expect(consoleError).toHaveBeenCalledWith(
        '[video-tool main] workflow image reconciliation failed',
        expect.objectContaining({
          code: 'workflow_image_reconciliation_failed',
          severity: 'error',
          action: expect.stringMatching(/retry/i),
          reference: expect.stringMatching(/^[a-f0-9]{16}$/),
        }),
      )
      const serializedDiagnostic = JSON.stringify(consoleError.mock.calls)
      expect(serializedDiagnostic).not.toContain('top-secret')
      expect(serializedDiagnostic).not.toContain('artifact.png')
      expect(serializedDiagnostic).not.toContain('raw-provider-payload')
    } finally {
      await runner.dispose()
      consoleError.mockRestore()
    }
  })
})

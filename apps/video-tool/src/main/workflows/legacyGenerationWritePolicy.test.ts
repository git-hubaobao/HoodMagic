import type { ImageTask } from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'
import { ImageTaskEventBus } from '../images/imageTaskEventBus'
import { TaskEventBus } from '../taskEventBus'
import type { VideoToolDataStore } from '../videoToolDataStore'

import { LEGACY_GENERATION_WRITE_POLICY } from './legacyGenerationWritePolicy'
import type { WorkflowRepository } from './workflowRepository'
import { createWorkflowRunnerContext } from './workflowRunnerContext'
import type { WorkflowRunnerOptions } from './workflowRunnerContracts'
import { WorkflowRunner } from './workflowRunner'

describe('legacy generation write policy', () => {
  it('keeps legacy image and video projections read-only independently of V2 availability flags', () => {
    expect(LEGACY_GENERATION_WRITE_POLICY).toEqual({
      generationRuntimeV2: true,
      legacyImageWritesEnabled: false,
      legacyVideoWritesEnabled: false,
    })
  })

  it('fails closed when a runner omits isolated legacy-write authorization', () => {
    const options = {
      repository: {} as WorkflowRepository,
      dataStore: {} as VideoToolDataStore,
      coordinator: {
        createTask: async () => {
          throw new Error('The context policy test must not submit a video task.')
        },
        cancelTask: async () => undefined,
      },
      taskEventBus: new TaskEventBus(),
    } satisfies WorkflowRunnerOptions

    const context = createWorkflowRunnerContext(options)

    expect(context.legacyImageWritesEnabled).toBe(false)
    expect(context.legacyVideoWritesEnabled).toBe(false)
  })

  it.each([false, undefined])('never routes native image task events or direct reconciliation into legacy persistence (authorization=%s)', async legacyImageWritesEnabled => {
    const events = new ImageTaskEventBus()
    const subscribe = vi.spyOn(events, 'subscribe')
    const repository = { getRun: vi.fn(), updateRun: vi.fn() } as unknown as WorkflowRepository
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const runner = new WorkflowRunner({
      repository, dataStore: {} as VideoToolDataStore,
      coordinator: {} as WorkflowRunnerOptions['coordinator'], taskEventBus: new TaskEventBus(),
      imageTaskEventBus: events,
      ...(legacyImageWritesEnabled === undefined ? {} : { legacyImageWritesEnabled }),
    })
    const task: ImageTask = {
      id: '73c33e32-1376-45c4-b2af-c41921349b75', type: 'image_generation', status: 'running',
      request: {
        providerProfileId: 'native-profile', modelConfigId: 'native-model',
        upstreamModelSnapshot: 'gpt-image-2', configurationFingerprint: 'native-config',
        prompt: 'Native Canvas editor', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1,
        origin: { kind: 'workflow', workflowId: 'native-workflow', nodeId: 'image-2', runId: 'run-27620994-7e12-4b31-8a5a-87e637f44d5a' },
      },
      createdAt: '2026-10-06T00:00:00.000Z', updatedAt: '2026-10-06T00:00:01.000Z',
    }
    try {
      events.emit({ type: 'updated', task })
      expect(await runner.reconcileImageTask(task)).toBeUndefined()
      await runner.dispose()
      expect(subscribe).not.toHaveBeenCalled()
      expect(repository.getRun).not.toHaveBeenCalled()
      expect(repository.updateRun).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
    } finally { await runner.dispose(); error.mockRestore() }
  })

  it('restart recovery treats historical image projections as read-only while the native runtime owns image writes', async () => {
    const repository = {
      listAllRuns: vi.fn(async () => [{ mediaKind: 'image', id: 'historical-image', workflowId: 'workflow', nodeId: 'image-1', status: 'submitting' }]),
      updateRun: vi.fn(),
    } as unknown as WorkflowRepository
    const runner = new WorkflowRunner({
      repository, dataStore: { read: async () => ({ tasks: [] }) } as unknown as VideoToolDataStore,
      coordinator: {} as WorkflowRunnerOptions['coordinator'], taskEventBus: new TaskEventBus(),
      legacyImageWritesEnabled: false,
    })
    try {
      expect(await runner.recoverPersistedRuns()).toEqual([])
      expect(repository.updateRun).not.toHaveBeenCalled()
    } finally { await runner.dispose() }
  })
})

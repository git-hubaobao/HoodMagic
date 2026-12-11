import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { GenerationExecutor } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'

import { VideoGenerationExecutor } from './VideoGenerationExecutor'
import { VideoProviderRuntimeController } from './VideoProviderRuntimeController'
import { createVideoGenerationComposition } from './videoGenerationComposition'

const createHost = () => {
  const executors: GenerationExecutor<unknown>[] = []
  const recoveryHooks: Array<() => Promise<void>> = []
  const host = {
    registerExecutor: vi.fn((executor: GenerationExecutor<unknown>) => executors.push(executor)),
    registerPreRecoveryHook: vi.fn((hook: () => Promise<void>) => recoveryHooks.push(hook)),
    startMainAuthoredVideo: vi.fn(),
    retry: vi.fn(),
    cancel: vi.fn(),
    pinArtifact: vi.fn(),
    resumeAutoSelection: vi.fn(),
    waitForIdle: vi.fn(),
    queries: {
      requireRun: vi.fn(),
      listNodeRuns: vi.fn(),
      getSelection: vi.fn(),
      getArtifacts: vi.fn(),
      getRun: vi.fn(),
      readEvents: vi.fn(),
    },
  }
  return { host, executors, recoveryHooks }
}

const createComposition = (runtimeV2Enabled = true) => {
  const { host, executors, recoveryHooks } = createHost()
  const composition = createVideoGenerationComposition({
    getHost: () => host as never,
    getWorkflow: vi.fn(),
    resolveMediaModel: vi.fn(),
    getMediaProviderCredential: vi.fn(),
    getProviderTaskRoutingSnapshot: vi.fn(),
    createTaskService: vi.fn(),
    references: { resolve: vi.fn() },
    artifactDirectory: join(tmpdir(), `hoodmagic-video-composition-${randomUUID()}`),
    runtimeV2Enabled,
  })
  return { composition, executors, host, recoveryHooks }
}

describe('createVideoGenerationComposition', () => {
  it('registers the V2 executor and its local-artifact recovery hook exactly once', async () => {
    const { composition, executors, host, recoveryHooks } = createComposition()

    composition.registerRuntime()
    composition.registerRuntime()

    expect(executors).toHaveLength(1)
    expect(executors[0]).toBeInstanceOf(VideoGenerationExecutor)
    expect(host.registerExecutor).toHaveBeenCalledOnce()
    expect(host.registerPreRecoveryHook).toHaveBeenCalledOnce()
    expect(recoveryHooks).toHaveLength(1)
    await expect(recoveryHooks[0]?.()).resolves.toBeUndefined()
  })

  it('keeps the V2 facade observable but does not register an executor while the video flag is disabled', async () => {
    const { composition, executors, host } = createComposition(false)

    composition.registerRuntime()

    expect(executors).toEqual([])
    expect(host.registerPreRecoveryHook).not.toHaveBeenCalled()
    await expect(
      composition.getRuntime().start({
        commandId: 'command-1',
        workflowId: 'workflow-1',
        nodeId: 'video-1',
        expectedNodeRevision: 1,
      }),
    ).rejects.toThrow('Video generation V2 is disabled.')
  })

  it('disposes the shared provider runtime controller once during composition teardown', () => {
    const dispose = vi.spyOn(VideoProviderRuntimeController.prototype, 'dispose')
    try {
      const { composition } = createComposition()
      composition.registerRuntime()
      composition.dispose()
      composition.dispose()
      expect(dispose).toHaveBeenCalledOnce()
    } finally {
      dispose.mockRestore()
    }
  })
})

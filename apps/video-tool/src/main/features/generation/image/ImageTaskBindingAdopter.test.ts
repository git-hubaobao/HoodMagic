import type { GenerationRun } from '@hoodmagic/generation-core'
import type { ImageTask } from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'

import { IMAGE_TASK_BINDING_PROVIDER } from './ImageGenerationExecutor'
import { adoptImageTaskBindings } from './ImageTaskBindingAdopter'

const run = (overrides: Partial<GenerationRun> = {}): GenerationRun => ({
  id: 'run-1',
  commandId: 'command-1',
  commandFingerprint: 'fingerprint-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  mediaKind: 'image',
  status: 'submitting',
  revision: 3,
  submissionSequence: 0,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: 1,
  artifactIds: [],
  acceptedAt: '2026-07-28T00:00:00.000Z',
  updatedAt: '2026-07-28T00:00:00.000Z',
  ...overrides,
})

const task = (overrides: Partial<ImageTask> = {}): ImageTask => ({
  id: 'task-1',
  type: 'image_generation',
  status: 'running',
  request: {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'opaque-model',
    configurationFingerprint: 'configuration-fingerprint',
    prompt: 'prompt',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'workflow', workflowId: 'workflow-1', nodeId: 'node-1', runId: 'run-1' },
  },
  createdAt: '2026-07-28T00:00:00.000Z',
  updatedAt: '2026-07-28T00:00:00.000Z',
  ...overrides,
})

describe('adoptImageTaskBindings', () => {
  it('adopts an unbound V2 run from its durable coordinator origin exactly once', async () => {
    const owner = run()
    const adopted = { ...owner, providerBinding: { provider: IMAGE_TASK_BINDING_PROVIDER } } as GenerationRun
    const host = {
      getRun: vi.fn(async () => owner),
      adoptProviderBinding: vi.fn(async () => adopted),
    }

    await expect(adoptImageTaskBindings(host, { list: async () => [task()] })).resolves.toEqual([adopted])
    expect(host.adoptProviderBinding).toHaveBeenCalledExactlyOnceWith({
      workflowId: 'workflow-1',
      runId: 'run-1',
      provider: IMAGE_TASK_BINDING_PROVIDER,
      accountScope: 'profile-1',
      providerTaskId: 'task-1',
    })
  })

  it('ignores legacy/chat tasks and accepts an already matching binding', async () => {
    const bound = run({
      status: 'queued',
      providerBinding: {
        provider: IMAGE_TASK_BINDING_PROVIDER,
        accountScope: 'profile-1',
        providerTaskId: 'task-1',
        boundAt: '2026-07-28T00:00:01.000Z',
      },
    })
    const host = {
      getRun: vi.fn(async (runId: string) => (runId === bound.id ? bound : undefined)),
      adoptProviderBinding: vi.fn(),
    }
    const chat = task({
      id: 'chat-task',
      request: { ...task().request, origin: { kind: 'chat', workspaceItemId: 'item-1' } },
    })
    const legacy = task({
      id: 'legacy-task',
      request: {
        ...task().request,
        origin: { kind: 'workflow', workflowId: 'workflow-1', nodeId: 'node-1', runId: 'legacy-run' },
      },
    })

    await expect(adoptImageTaskBindings(host, { list: async () => [chat, legacy, task()] })).resolves.toEqual([])
    expect(host.adoptProviderBinding).not.toHaveBeenCalled()
  })

  it('fails closed for conflicting ownership or multiple tasks claiming one run', async () => {
    const owner = run()
    const host = {
      getRun: vi.fn(async () => owner),
      adoptProviderBinding: vi
        .fn()
        .mockResolvedValueOnce(owner)
        .mockRejectedValueOnce(new Error('Provider task is already bound.')),
    }
    const second = task({ id: 'task-2', createdAt: '2026-07-28T00:00:01.000Z' })

    await expect(adoptImageTaskBindings(host, { list: async () => [task(), second] })).rejects.toThrow('already bound')

    await expect(
      adoptImageTaskBindings(
        { ...host, getRun: async () => run({ nodeId: 'other-node' }) },
        { list: async () => [task()] },
      ),
    ).rejects.toThrow('cannot be adopted')
  })
})

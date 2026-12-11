import { isTerminalGenerationRun, type GenerationRun } from '@hoodmagic/generation-core'
import type { ImageTask } from '@hoodmagic/image-core'
import type { VideoTask } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { generationConfigurationTaskReference } from '../media/ProviderConfigurationTaskReference'
import { createMainCoreProviderConfigurationInFlightGuard } from './MainCoreProviderConfigurationInFlightGuard'

const activeRun = (overrides: Partial<GenerationRun> = {}): GenerationRun =>
  ({
    id: 'run-1',
    workflowId: 'workflow-1',
    nodeId: 'node-1',
    mediaKind: 'video',
    status: 'running',
    revision: 1,
    submissionSequence: 1,
    inputSnapshot: {},
    configurationSnapshot: {
      providerProfileId: 'profile-1',
      providerConnectionId: 'connection-1',
      modelConfigId: 'model-1',
    },
    submittedBy: 'user',
    expectedNodeRevision: 1,
    artifactIds: [],
    acceptedAt: '2026-09-08T00:00:00.000Z',
    updatedAt: '2026-09-08T00:00:00.000Z',
    ...overrides,
  }) as GenerationRun

const activeImageTask = (overrides: Partial<ImageTask> = {}): ImageTask =>
  ({
    id: 'image-task-1',
    status: 'running',
    request: {
      providerProfileId: 'profile-1',
      modelConfigId: 'image-model-1',
      runtimeBinding: {
        providerProfileId: 'profile-1',
        providerConnectionId: 'image-connection-1',
        modelConfigId: 'image-model-1',
        adapterId: 'openai.images',
        contractVersion: 1,
        upstreamModel: 'gpt-image-1',
        capabilityFingerprint: 'a'.repeat(64),
      },
    },
    ...overrides,
  }) as ImageTask

const activeVideoTask = (overrides: Partial<VideoTask> = {}): VideoTask =>
  ({
    id: 'video-task-1',
    provider: 'hoodmagic',
    status: 'running',
    model: 'seedance-2.0',
    modelConfigId: 'video-model-1',
    providerProfileId: 'profile-1',
    providerConnectionId: 'video-connection-1',
    adapterId: 'hoodmagic.seedance',
    contractVersion: 1,
    upstreamModel: 'seedance-2.0',
    origin: {
      kind: 'quick_generate',
      conversationId: 'conversation-1',
    },
    createdAt: '2026-09-08T00:00:00.000Z',
    updatedAt: '2026-09-08T00:00:00.000Z',
    ...overrides,
  }) as VideoTask

const createGuard = (
  runs: readonly GenerationRun[] = [],
  imageTasks: readonly ImageTask[] = [],
  videoTasks: readonly VideoTask[] = [],
  options: Readonly<{
    listActiveRunReferences?: () => Promise<readonly { workflowId: string; runId: string }[]>
    listVideoTasks?: () => Promise<readonly VideoTask[]>
  }> = {},
) => {
  const generationStore = {
    listProviderConfigurationTaskReferences: async () => {
      if (options.listActiveRunReferences) await options.listActiveRunReferences()
      return runs.filter(run => !isTerminalGenerationRun(run)).map(run => generationConfigurationTaskReference(run))
    },
  }
  return {
    generationStore,
    guard: createMainCoreProviderConfigurationInFlightGuard({
      getGenerationStore: () => generationStore,
      listImageTaskReferences: async () => imageTasks.map(task => ({
        taskId: task.id,
        providerProfileId: task.request.runtimeBinding?.providerProfileId ?? task.request.providerProfileId,
        providerConnectionId: task.request.runtimeBinding?.providerConnectionId,
        modelConfigId: task.request.runtimeBinding?.modelConfigId ?? task.request.modelConfigId,
        responsibility: task.status === 'submission_unknown' ? 'historical_unknown' : ['queued','running'].includes(task.status) ? 'active_execution' : 'none',
      })),
      listVideoTaskReferences: async () => (await (options.listVideoTasks?.() ?? Promise.resolve(videoTasks))).map(task => ({
        taskId: task.id, providerProfileId: task.providerProfileId, providerConnectionId: task.providerConnectionId, modelConfigId: task.modelConfigId,
        responsibility: task.status === 'unknown' ? 'recoverable_remote' : ['succeeded','failed','cancelled','interrupted'].includes(task.status) ? 'none' : 'active_execution',
      })),
    }),
  }
}

describe('createMainCoreProviderConfigurationInFlightGuard', () => {
  it('rejects a destructive mutation referenced by a nonterminal generation run', async () => {
    const { guard } = createGuard([activeRun()])

    await expect(guard.assertMutationAllowed({ modelConfigIds: ['model-1'] })).rejects.toMatchObject({
      code: 'provider_configuration_in_flight',
    })
  })

  it('uses an opaque provider-binding connection fallback and ignores terminal runs', async () => {
    const terminal = activeRun({
      status: 'succeeded',
      completedAt: '2026-09-08T00:00:01.000Z',
    })
    const bound = activeRun({
      id: 'run-2',
      configurationSnapshot: {},
      providerBinding: {
        provider: 'hoodmagic',
        accountScope: 'connection-bound-1',
        providerTaskId: 'provider-task-1',
        boundAt: '2026-09-08T00:00:00.000Z',
      },
    })
    const { guard } = createGuard([terminal, bound])

    await expect(guard.assertMutationAllowed({ modelConfigIds: ['model-1'] })).resolves.toBeUndefined()
    await expect(guard.assertMutationAllowed({ providerConnectionIds: ['connection-bound-1'] })).rejects.toMatchObject({
      code: 'provider_configuration_in_flight',
    })
  })

  it('rejects a matching nonterminal image task without inspecting provider topology', async () => {
    const { guard } = createGuard([], [activeImageTask()])

    await expect(
      guard.assertMutationAllowed({
        providerProfileIds: ['profile-1'],
        providerConnectionIds: ['image-connection-1'],
        modelConfigIds: ['image-model-1'],
      }),
    ).rejects.toMatchObject({
      code: 'provider_configuration_in_flight',
    })
  })

  it('rejects URL/key rotation, disablement, and removal for a nonterminal direct video task', async () => {
    const { guard } = createGuard([], [], [activeVideoTask()])

    await expect(guard.assertMutationAllowed({ providerProfileIds: ['profile-1'] })).rejects.toMatchObject({
      code: 'provider_configuration_in_flight',
    })
    await expect(guard.assertMutationAllowed({ providerConnectionIds: ['video-connection-1'] })).rejects.toMatchObject({
      code: 'provider_configuration_in_flight',
    })
    await expect(guard.assertMutationAllowed({ modelConfigIds: ['video-model-1'] })).rejects.toMatchObject({
      code: 'provider_configuration_in_flight',
    })
  })

  it('ignores terminal direct video tasks', async () => {
    const { guard } = createGuard(
      [],
      [],
      [
        activeVideoTask({
          status: 'succeeded',
          completedAt: '2026-09-08T00:00:01.000Z',
        }),
      ],
    )

    await expect(
      guard.assertMutationAllowed({
        providerProfileIds: ['profile-1'],
        providerConnectionIds: ['video-connection-1'],
        modelConfigIds: ['video-model-1'],
      }),
    ).resolves.toBeUndefined()
  })

  it('fails closed when durable generation state cannot be inspected', async () => {
    const { guard } = createGuard([], [], [], {
      listActiveRunReferences: async () => {
        throw new Error('generation storage unavailable')
      },
    })

    await expect(guard.assertMutationAllowed({ providerConnectionIds: ['connection-1'] })).rejects.toMatchObject({
      code: 'provider_configuration_inspection_failed',
    })
  })

  it('fails closed when direct video tasks cannot be inspected', async () => {
    const { guard } = createGuard([], [], [], {
      listVideoTasks: async () => {
        throw new Error('video task storage unavailable')
      },
    })

    await expect(guard.assertMutationAllowed({ providerConnectionIds: ['video-connection-1'] })).rejects.toMatchObject({
      code: 'provider_configuration_inspection_failed',
    })
  })
})


describe('historical synchronous image uncertainty regression', () => {
  it('releases a settled legacy timeout without changing its remote outcome', async () => {
    const historical = activeImageTask({ status: 'submission_unknown', finishedAt: '2026-09-10T15:05:12.000Z', error: {code: 'image2_request_timeout', message: 'Unknown outcome'} })
    const {guard} = createGuard([], [historical])
    await expect(guard.assertMutationAllowed({providerProfileIds: ['profile-1']})).resolves.toBeUndefined()
    expect(historical.status).toBe('submission_unknown')
  })
})


describe('task responsibility inspection', () => {
  it('keeps unified uncertain remote recovery protected, across every media kind', async () => {
    for (const mediaKind of ['text', 'image', 'video', 'audio'] as const) {
      const {guard} = createGuard([activeRun({status:'submission_unknown',mediaKind})])
      await expect(guard.assertMutationAllowed({providerProfileIds:['profile-1']})).rejects.toMatchObject({code:'provider_configuration_recoverable_remote'})
    }
  })
  it('returns unknown history identities for confirmation and matches legacy profile fallback', async () => {
    const task = activeImageTask({status:'submission_unknown',request:{providerProfileId:'legacy'} as ImageTask['request']})
    const {guard} = createGuard([], [task])
    expect(await guard.inspectMutation?.({providerProfileIds:['legacy']})).toMatchObject({state:'historical_unknown',historicalUnknownTaskIds:[task.id]})
    expect(await guard.inspectMutation?.({providerProfileIds:['another']})).toMatchObject({state:'allowed'})
  })
  it('distinguishes recovery startup and failed recovery without inspecting sources', async () => {
    for (const [recovery,state] of [['not_started','recovering'],['failed','inspection_failed']] as const) {
      const guard = createMainCoreProviderConfigurationInFlightGuard({getRecoveryStatus:()=>recovery,getGenerationStore:()=>({}),listImageTaskReferences:async()=>[],listVideoTaskReferences:async()=>[]})
      expect(await guard.inspectMutation?.({providerProfileIds:['profile-1']})).toMatchObject({state})
    }
  })
  it('does not misreport partial inspection failure as active work', async () => {
    const {guard} = createGuard([activeRun()], [], [], {listVideoTasks:async()=>{throw new Error('unreadable')}})
    expect(await guard.inspectMutation?.({providerProfileIds:['profile-1']})).toMatchObject({state:'inspection_failed',activeTaskCount:0})
  })
  it('counts hidden tasks and respects connection identity, not model names', async () => {
    const {guard} = createGuard([], [], [activeVideoTask({hidden:true})])
    expect(await guard.inspectMutation?.({providerConnectionIds:['video-connection-1']})).toMatchObject({state:'active_execution',activeTaskCount:1})
    expect(await guard.inspectMutation?.({providerConnectionIds:['other-connection']})).toMatchObject({state:'allowed'})
  })
})

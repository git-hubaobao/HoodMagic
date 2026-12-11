import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { VideoGenerationRequest, VideoTask } from '@hoodmagic/video-core'
import { addProviderModelDiscoveryRemoval, createDefaultProviderConfigurationV5, createDefaultProviderModelDiscoveryV1 } from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'

import { MediaProviderAdmissionCoordinator } from './media/mediaProviderAdmission'
import { toProviderInstallationPublicId } from './media/installations/ProviderInstallationProjection'
import { removedProviderModelBindings, stopRemovedModelLegacyTasks } from './media/ProviderModelRemoval'
import type { VideoTaskServiceLike } from './videoTaskCoordinatorContracts'
import { TaskEventBus } from './taskEventBus'
import type { ActiveResolvedVideoGenerationConfig } from './videoTaskCoordinator'
import { VideoTaskCoordinator } from './videoTaskCoordinator'
import { VideoToolDataStore } from './videoToolDataStore'
import { createCreativeProjectAdmissionBarrier } from './creative/CreativeProjectAdmissionBarrier'

const request: VideoGenerationRequest = {
  provider: 'volcengine',
  model: 'renderer-placeholder',
  modelConfigId: 'video-model-a',
  prompt: 'A paper kite over the sea',
  mode: 'text_only',
  content: [{ type: 'text', text: 'A paper kite over the sea' }],
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
}

const resolvedConfig: ActiveResolvedVideoGenerationConfig = {
  providerProfileId: 'video-provider-a',
  providerConnectionId: 'video-connection-a',
  adapterId: 'volcengine.seedance',
  contractVersion: 1,
  upstreamModel: 'upstream-video-a',
  legacyProvider: 'volcengine',
  config: {
    provider: 'volcengine',
    baseUrl: 'https://provider-a.example.test/v1',
    apiKey: 'provider-a-secret',
    defaultModel: 'upstream-video-a',
    defaultResolution: '720p',
    defaultRatio: '16:9',
    defaultDuration: 5,
    generateAudio: false,
    enableWebSearch: false,
    models: [
      {
        id: 'upstream-video-a',
        provider: 'volcengine',
        supports1080p: false,
        supportsWebSearch: false,
        supportsReturnLastFrame: false,
        durationMin: 5,
        durationMax: 5,
        allowSmartDuration: false,
      },
    ],
  },
}

const createDirectory = (): Promise<string> => mkdtemp(join(tmpdir(), 'hoodmagic-video-routing-'))

describe('VideoTaskCoordinator V5 direct routing', () => {
  it('drains native video pending preparation before deletion preflight and releases its lease before awaiting the remote response', async () => {
    const directory = await mkdtemp(join(process.cwd(), '../../tmp/creative-video-admission-'))
    let proceed!: () => void, entered!: () => void, remote!: (task: VideoTask) => void
    const route = new Promise<void>(resolve => { proceed = resolve }), preparing = new Promise<void>(resolve => { entered = resolve }), provider = new Promise<VideoTask>(resolve => { remote = resolve })
    try {
      const dataStore = new VideoToolDataStore(join(directory, 'data.json')), barrier = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: () => [] })
      const service: VideoTaskServiceLike = { createTask: vi.fn(async () => provider), refreshTask: vi.fn(), cancelTask: vi.fn() }
      let calls = 0
      const coordinator = new VideoTaskCoordinator({ dataStore, eventBus: new TaskEventBus(), createProviderService: () => service, resolveVideoGenerationConfig: async () => { if (++calls === 1) { entered(); await route } return resolvedConfig } })
      const remove = coordinator.registerCreationAdmissionGuard(({ origin }) => barrier.acquireResolved(async () => origin.kind === 'quick_generate' ? ['A'] : []))
      const creation = coordinator.createTask(request, { kind: 'quick_generate' }, { taskId: 'pending-project-video' }); await preparing
      const preflight = vi.fn(async () => { expect((await dataStore.read()).tasks).toMatchObject([{ id: 'pending-project-video', status: 'queued' }]) })
      const deletion = barrier.runDeletion('A', preflight)
      await expect(coordinator.createTask(request, { kind: 'quick_generate' }, { taskId: 'late-video' })).rejects.toMatchObject({ code: 'project_deletion_in_progress' })
      expect(preflight).not.toHaveBeenCalled(); expect(service.createTask).not.toHaveBeenCalled()
      proceed(); await deletion
      expect(preflight).toHaveBeenCalledTimes(1)
      await vi.waitFor(() => expect(service.createTask).toHaveBeenCalledTimes(1))
      remote({ id: 'provider-pending-video', provider: 'volcengine', status: 'queued', model: 'upstream-video-a', createdAt: '2026-11-07T00:00:00.000Z', updatedAt: '2026-11-07T00:00:00.000Z' })
      expect(await creation).toMatchObject({ id: 'pending-project-video' }); remove()
    } finally { proceed(); await rm(directory, { recursive: true, force: true }) }
  })

  it('rejects stale video ownership before routing or persistence and supports a releasable admission registration', async () => {
    const directory = await mkdtemp(join(process.cwd(), '../../tmp/creative-video-stale-admission-'))
    try {
      const dataStore = new VideoToolDataStore(join(directory, 'data.json')), barrier = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: () => [] })
      let answer!: (value: readonly string[]) => void, entered!: () => void
      const ownership = new Promise<readonly string[]>(resolve => { answer = resolve }), resolving = new Promise<void>(resolve => { entered = resolve })
      const resolveConfig = vi.fn(async () => resolvedConfig), service: VideoTaskServiceLike = { createTask: vi.fn(async () => ({ id: 'provider-explicit', provider: 'volcengine' as const, status: 'queued' as const, model: 'upstream-video-a', createdAt: '2026-11-07T00:00:00.000Z', updatedAt: '2026-11-07T00:00:00.000Z' })), refreshTask: vi.fn(), cancelTask: vi.fn() }
      const coordinator = new VideoTaskCoordinator({ dataStore, eventBus: new TaskEventBus(), createProviderService: () => service, resolveVideoGenerationConfig: resolveConfig })
      const remove = coordinator.registerCreationAdmissionGuard(() => barrier.acquireResolved(async () => { entered(); return ownership }))
      const pending = coordinator.createTask(request, { kind: 'quick_generate' }); await resolving
      await barrier.runDeletion('A', async () => undefined); answer(['A'])
      await expect(pending).rejects.toMatchObject({ code: 'project_admission_stale' })
      expect(resolveConfig).not.toHaveBeenCalled(); expect(service.createTask).not.toHaveBeenCalled(); expect((await dataStore.read()).tasks).toHaveLength(0)
      remove(); await coordinator.createTask(request, { kind: 'quick_generate' }, { taskId: 'explicit-after-release' }); expect(service.createTask).toHaveBeenCalledTimes(1)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })

  it('uses the provider connection for admission and persists only V5 task identity', async () => {
    const directory = await createDirectory()
    try {
      const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
      const service = {
        createTask: vi.fn(
          async (submitted: VideoGenerationRequest): Promise<VideoTask> => ({
            id: 'provider-task-a',
            providerTaskId: 'provider-task-a',
            provider: submitted.provider ?? 'volcengine',
            status: 'queued',
            model: submitted.model,
            createdAt: '2026-09-04T00:00:00.000Z',
            updatedAt: '2026-09-04T00:00:00.000Z',
          }),
        ),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }
      const admission = new MediaProviderAdmissionCoordinator()
      const coordinator = new VideoTaskCoordinator({
        dataStore,
        eventBus: new TaskEventBus(),
        createProviderService: vi.fn(() => service),
        resolveVideoGenerationConfig: vi.fn(async () => resolvedConfig),
        providerAdmission: admission,
      })

      const task = await coordinator.createTask(request, { kind: 'quick_generate' })

      expect(service.createTask).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'volcengine',
          model: 'upstream-video-a',
          modelConfigId: 'video-model-a',
        }),
        resolvedConfig.config,
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
      expect(task).toMatchObject({
        providerProfileId: 'video-provider-a',
        providerConnectionId: 'video-connection-a',
        adapterId: 'volcengine.seedance',
        contractVersion: 1,
        upstreamModel: 'upstream-video-a',
      })
      expect(task).not.toHaveProperty('providerBaseUrl')
      expect(task).not.toHaveProperty('protocol')
      expect(JSON.stringify(task)).not.toMatch(/provider-a-secret|https?:\/\//u)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('does not create a provider service for an empty model ID', async () => {
    const directory = await createDirectory()
    try {
      const createProviderService = vi.fn()
      const coordinator = new VideoTaskCoordinator({
        dataStore: new VideoToolDataStore(join(directory, 'data.json')),
        eventBus: new TaskEventBus(),
        createProviderService,
        resolveVideoGenerationConfig: vi.fn(async () => resolvedConfig),
      })

      await expect(
        coordinator.createTask({ ...request, modelConfigId: '' }, { kind: 'quick_generate' }),
      ).rejects.toThrow('Video model configuration is unavailable.')
      expect(createProviderService).not.toHaveBeenCalled()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('rejects legacy task refresh without calling a V5 resolver or provider service', async () => {
    const directory = await createDirectory()
    try {
      const resolver = vi.fn(async () => resolvedConfig)
      const service = { createTask: vi.fn(), refreshTask: vi.fn(), cancelTask: vi.fn() }
      const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
      await dataStore.transact((data) => ({
        ...data,
        tasks: [
          {
            id: 'legacy-task',
            provider: 'hoodmagic',
            providerBaseUrl: 'https://retired.example.test/v1',
            protocol: 'hoodmagic-openai-video',
            status: 'running',
            model: 'legacy-video',
            createdAt: '2026-09-04T00:00:00.000Z',
            updatedAt: '2026-09-04T00:00:00.000Z',
          },
        ],
      }))
      const coordinator = new VideoTaskCoordinator({
        dataStore,
        eventBus: new TaskEventBus(),
        createProviderService: vi.fn(() => service),
        resolveVideoGenerationConfig: resolver,
      })

      await expect(coordinator.refreshTask('legacy-task')).rejects.toMatchObject({ code: 'model_protocol_retired' })
      expect(resolver).not.toHaveBeenCalled()
      expect(service.refreshTask).not.toHaveBeenCalled()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
it('preserves safe pre-dispatch failure codes rather than marking them as an unknown paid submission', async () => {
 const { VideoProviderError } = await import('@hoodmagic/provider-adapters')
 const directory = await mkdtemp(join(process.cwd(), '../../tmp/video-safe-error-'))
 try {
  const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
  const coordinator = new VideoTaskCoordinator({ dataStore, eventBus: new TaskEventBus(), resolveVideoGenerationConfig: async () => resolvedConfig, createProviderService: () => ({ createTask: async () => { throw new VideoProviderError('official_video_endpoint_required', 'secret upstream contents') }, refreshTask: vi.fn(), cancelTask: vi.fn() }) })
  await expect(coordinator.createTask(request, { kind: 'quick_generate' })).rejects.toMatchObject({ code: 'official_video_endpoint_required' })
  const saved = (await dataStore.read()).tasks[0]!
  expect(saved.error?.code).toBe('official_video_endpoint_required')
  expect(saved.error?.message).not.toContain('secret')
 } finally { await rm(directory, { recursive: true, force: true }) }
})
it.each([
 ['explicit HTTP 400 rejection', 'third_party_video_http_error', 400, 'failed', 'http_400'],
 ['HTTP 503 after dispatch', 'third_party_video_http_error', 503, 'unknown', undefined],
 ['HTTP 408 after dispatch', 'third_party_video_http_error', 408, 'unknown', undefined],
 ['HTTP 429 after dispatch', 'third_party_video_http_error', 429, 'unknown', undefined],
 ['business error without rejection evidence', 'third_party_video_business_error', undefined, 'unknown', undefined],
] as const)('retains the original task and safe outcome for %s without resubmission', async (_scenario, code, status, outcome, expectedType) => {
 const { VideoProviderError } = await import('@hoodmagic/provider-adapters')
 const directory = await mkdtemp(join(process.cwd(), '../../tmp/video-safe-error-'))
 try {
  const dataPath = join(directory, 'data.json')
  const dataStore = new VideoToolDataStore(dataPath)
  const service: VideoTaskServiceLike = {
   createTask: vi.fn(async () => { throw new VideoProviderError(code, 'private response credential sentinel', { ...(status === undefined ? {} : { status }), responseBody: { secret: 'fixture-sensitive-value' } }) }),
   refreshTask: vi.fn(),
   cancelTask: vi.fn(),
  }
  const coordinator = new VideoTaskCoordinator({ dataStore, eventBus: new TaskEventBus(), resolveVideoGenerationConfig: async () => resolvedConfig, createProviderService: () => service })
  const taskId = 'routing-original-' + code + '-' + (status ?? 'no-status')
  let submissionError: unknown
  try { await coordinator.createTask(request, { kind: 'quick_generate' }, { taskId }) } catch (error) { submissionError = error }
  expect(submissionError).toBeInstanceOf(Error)
  expect(submissionError).toMatchObject({ code: outcome === 'unknown' ? 'video_task_create_outcome_unknown' : code })
  expect(submissionError).not.toHaveProperty('responseBody')
  expect(String(submissionError)).not.toMatch(/private response|sentinel|fixture-sensitive/)
  const savedData = await dataStore.read()
  expect(savedData.tasks).toHaveLength(1)
  const saved = savedData.tasks[0]!
  expect(saved).toMatchObject({ id: taskId, status: outcome })
  expect(saved.providerTaskId).toBeUndefined()
  if (outcome === 'failed') {
   expect(saved.error).toMatchObject({ code, type: expectedType })
   expect(saved.completedAt).toEqual(expect.any(String))
  } else {
   expect(saved.error).toMatchObject({ code: 'video_task_submission_unknown' })
   expect(saved.error).not.toHaveProperty('type')
   expect(saved.completedAt).toBeUndefined()
  }
  expect(JSON.stringify(savedData)).not.toMatch(/private response|sentinel|fixture-sensitive|provider-a-secret/)

  // Reopen Main's native store and inspect this exact task; no replacement create or guessed upstream ID.
  const reopenedStore = new VideoToolDataStore(dataPath)
  const reopenResolver = vi.fn(async () => resolvedConfig)
  const reopenProvider = vi.fn(() => service)
  const reopened = new VideoTaskCoordinator({ dataStore: reopenedStore, eventBus: new TaskEventBus(), resolveVideoGenerationConfig: reopenResolver, createProviderService: reopenProvider })
  expect(await reopenedStore.read()).toEqual(savedData)
  for (let inspection = 0; inspection < 2; inspection++) {
   await expect(reopened.refreshTask(taskId)).resolves.toMatchObject({ id: taskId, status: outcome, error: saved.error })
  }
  expect(await new VideoToolDataStore(dataPath).read()).toEqual(savedData)
  expect(service.createTask).toHaveBeenCalledTimes(1)
  expect(service.refreshTask).not.toHaveBeenCalled()
  expect(service.cancelTask).not.toHaveBeenCalled()
  expect(reopenResolver).not.toHaveBeenCalled()
  expect(reopenProvider).not.toHaveBeenCalled()
 } finally { await rm(directory, { recursive: true, force: true }) }
})


describe('provider configuration video occupancy', () => {
  it('includes hidden tasks across origins without projection writes or result downloads', async () => {
    const directory = await createDirectory()
    try {
      const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
      await dataStore.transact(data => ({...data,tasks:[
        {id:'hidden-active',provider:'hoodmagic',model:'same-model',status:'running',hidden:true,providerConnectionId:'connection-a',origin:{kind:'workflow',projectId:'project',workflowId:'other-canvas',nodeId:'node',runId:'run'},createdAt:'2026-09-29T00:00:00.000Z',updatedAt:'2026-09-29T00:00:00.000Z'},
        {id:'finished',provider:'hoodmagic',model:'same-model',status:'succeeded',providerConnectionId:'connection-b',videoUrl:'https://never-download.example/video.mp4',createdAt:'2026-09-29T00:00:00.000Z',updatedAt:'2026-09-29T00:00:00.000Z'},
      ]}))
      const transact = vi.spyOn(dataStore,'transact')
      const createProviderService = vi.fn()
      const coordinator = new VideoTaskCoordinator({dataStore,eventBus:new TaskEventBus(),createProviderService,resolveVideoGenerationConfig:vi.fn(async()=>resolvedConfig)})
      const before = await dataStore.read()
      expect(await coordinator.listProviderConfigurationTaskReferences()).toEqual([
        expect.objectContaining({taskId:'hidden-active',providerConnectionId:'connection-a',responsibility:'active_execution'}),
        expect.objectContaining({taskId:'finished',providerConnectionId:'connection-b',responsibility:'none'}),
      ])
      expect(transact).not.toHaveBeenCalled()
      expect(createProviderService).not.toHaveBeenCalled()
      expect(await dataStore.read()).toEqual(before)
      await dataStore.transact(data=>({...data,tasks:data.tasks.map(task=>task.id==='hidden-active'?{...task,origin:{kind:'quick_generate' as const}}:task)}))
      await expect(coordinator.deleteTask('hidden-active')).rejects.toMatchObject({code:'task_not_deletable'})
      expect((await coordinator.listProviderConfigurationTaskReferences())[0]?.responsibility).toBe('active_execution')
    } finally {await rm(directory,{recursive:true,force:true})}
  })
})


it('protects an already-started terminal usage refresh but releases it after completion', async () => {
  const directory = await createDirectory()
  try {
    const dataStore = new VideoToolDataStore(join(directory,'data.json'))
    const task: VideoTask = {id:'terminal-refresh',adapterId:'volcengine.seedance',contractVersion:1,upstreamModel:'upstream-video-a',provider:'volcengine',model:'upstream-video-a',status:'succeeded',providerTaskId:'upstream',providerProfileId:'video-provider-a',providerConnectionId:'video-connection-a',modelConfigId:'video-model-a',createdAt:'2026-09-29T00:00:00.000Z',updatedAt:'2026-09-29T00:00:00.000Z'}
    await dataStore.transact(data=>({...data,tasks:[task],usageRecords:[{id:'usage',mediaKind:'video',taskId:task.id,providerProfileId:'video-provider-a',modelConfigId:'video-model-a',modelLabel:'model',upstreamModel:'same-model',status:'succeeded',tokenAccuracy:'estimated',createdAt:task.createdAt,updatedAt:task.updatedAt} as never]}))
    let resolve!: (task:VideoTask)=>void
    const gate = new Promise<VideoTask>(r=>{resolve=r})
    const originalRead = dataStore.read.bind(dataStore)
    vi.spyOn(dataStore,'read').mockImplementation(async()=>({...await originalRead(), usageRecords:[{mediaKind:'video',taskId:task.id,tokenAccuracy:'estimated'} as never]}))
    const refreshTask = vi.fn(async()=>gate)
    const coordinator = new VideoTaskCoordinator({dataStore,eventBus:new TaskEventBus(),providerAdmission:new MediaProviderAdmissionCoordinator(),createProviderService:()=>({createTask:vi.fn(),cancelTask:vi.fn(),refreshTask}),resolveVideoGenerationConfig:vi.fn(async()=>resolvedConfig)})
    expect((await coordinator.listProviderConfigurationTaskReferences())[0]?.responsibility).toBe('none')
    let refreshFailure: unknown
    const pending = coordinator.refreshTask(task.id).catch(error => { refreshFailure = error; return undefined })
    await vi.waitFor(() => {
      if (refreshFailure) throw refreshFailure
      expect(refreshTask).toHaveBeenCalledOnce()
    })
    expect((await coordinator.listProviderConfigurationTaskReferences())[0]?.responsibility).toBe('active_execution')
    resolve(task)
    expect(await pending).toMatchObject({ id: task.id, status: 'succeeded' })
    expect(refreshFailure).toBeUndefined()
    expect((await coordinator.listProviderConfigurationTaskReferences())[0]?.responsibility).toBe('none')
  } finally {await rm(directory,{recursive:true,force:true})}
})

describe('removed legacy video model transport cancellation', () => {
  const removedBinding = { modelConfigId: 'video-model-a', providerProfileId: 'video-provider-a', providerConnectionId: 'video-connection-a', adapterId: 'volcengine.seedance' as const, upstreamModel: 'upstream-video-a', removedAt: '2026-10-21T00:00:00.000Z' }
  const taskFor = (id: string, modelConfigId: string): VideoTask => ({ ...removedBinding, id, contractVersion: 1, modelConfigId, upstreamModel: modelConfigId === 'video-model-a' ? 'upstream-video-a' : 'upstream-video-b', provider: 'volcengine', model: modelConfigId === 'video-model-a' ? 'upstream-video-a' : 'upstream-video-b', status: 'queued', providerTaskId: id, createdAt: removedBinding.removedAt, updatedAt: removedBinding.removedAt })
  const persistCatalog = async (store: VideoToolDataStore, removed: boolean) => store.transact(data => ({ ...data,
    providerConfigurationV5: { ...createDefaultProviderConfigurationV5(),
      providerProfiles: [{ id: removedBinding.providerProfileId, name: 'Shared connection', providerDefinitionId: 'volcengine', enabled: true }],
      providerConnections: [{ id: removedBinding.providerConnectionId, providerProfileId: removedBinding.providerProfileId, slotId: 'video-generation', endpointSchemaId: 'endpoint.volcengine-ark.v1', endpointConfig: {}, credentialSchemaId: 'credential.volcengine-ark.v1', credentialBindingId: 'fixture-only', enabled: true }],
      mediaModelConfigs: ['a', 'b'].map(suffix => ({ id: 'video-model-' + suffix, providerConnectionId: removedBinding.providerConnectionId, adapterId: removedBinding.adapterId, contractVersion: 1, upstreamModel: 'upstream-video-' + suffix, label: suffix, mediaKind: 'video', enabled: !(removed && suffix === 'a'), capabilitySchemaId: 'capability.volcengine.seedance.v1', capabilityValues: {} })),
    },
    providerModelDiscoveryV1: removed ? addProviderModelDiscoveryRemoval(data.providerModelDiscoveryV1 ?? createDefaultProviderModelDiscoveryV1(), { providerInstallationId: toProviderInstallationPublicId(removedBinding.providerProfileId), providerConnectionId: removedBinding.providerConnectionId, adapterId: removedBinding.adapterId, contractVersion: 1, upstreamModel: removedBinding.upstreamModel }, removedBinding.removedAt) : createDefaultProviderModelDiscoveryV1(),
  }))
  const resolver = async (modelConfigId: string): Promise<ActiveResolvedVideoGenerationConfig> => {
    const upstreamModel = modelConfigId === 'video-model-a' ? 'upstream-video-a' : 'upstream-video-b'
    return { ...resolvedConfig, adapterId: 'volcengine.seedance', legacyProvider: 'volcengine', upstreamModel, config: { ...resolvedConfig.config, provider: 'volcengine', defaultModel: upstreamModel, models: [{ ...resolvedConfig.config.models[0]!, provider: 'volcengine', id: upstreamModel }] } }
  }

  it.each(['createTask', 'refreshTask', 'cancelTask'] as const)('aborts %s only for the removed exact model and rejects a late result', async method => {
    const directory = await mkdtemp(join(process.cwd(), '../../tmp/video-model-abort-'))
    try {
      const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
      await persistCatalog(dataStore, false)
      const gates = new Map<string, { signal: AbortSignal; resolve(task: VideoTask): void }>()
      const pending = (modelConfigId: string, signal: AbortSignal | undefined) => new Promise<VideoTask>(resolve => {
        if (!signal) throw Error('Main did not forward the provider cancellation signal.')
        gates.set(modelConfigId, { signal, resolve })
      })
      const service: VideoTaskServiceLike = {
        createTask: vi.fn((submitted, _config, options) => pending(submitted.modelConfigId!, options?.signal)),
        refreshTask: vi.fn((task, _config, options) => pending(task.modelConfigId!, options?.signal)),
        cancelTask: vi.fn((task, _config, options) => pending(task.modelConfigId!, options?.signal)),
      }
      const coordinator = new VideoTaskCoordinator({ dataStore, eventBus: new TaskEventBus(), providerAdmission: new MediaProviderAdmissionCoordinator(), createProviderService: () => service, resolveVideoGenerationConfig: resolver })
      if (method !== 'createTask') await dataStore.transact(data => ({ ...data, tasks: [taskFor('target', 'video-model-a'), taskFor('other', 'video-model-b')] }))
      const activeTarget = method === 'createTask' ? coordinator.createTask(request, { kind: 'quick_generate' }, { taskId: 'target' }) : coordinator[method]('target')
      const activeOther = method === 'createTask' ? coordinator.createTask({ ...request, modelConfigId: 'video-model-b' }, { kind: 'quick_generate' }, { taskId: 'other' }) : coordinator[method]('other')
      await vi.waitFor(() => expect(gates.size).toBe(2))
      await persistCatalog(dataStore, true)
      const removedState = await dataStore.read()
      expect(removedProviderModelBindings(removedState), JSON.stringify({ catalog: removedState.providerConfigurationV5, discovery: removedState.providerModelDiscoveryV1 })).toEqual([removedBinding])
      // The removal service publishes the tombstone and local task stop in its
      // configuration transaction before dispatching this observer callback.
      await dataStore.transact(stopRemovedModelLegacyTasks)
      expect((await dataStore.read()).tasks.find(task => task.id === 'target')).toMatchObject({ status: 'failed', error: { code: 'model_removed' } })
      await coordinator.stopForRemovedModels([removedBinding])
      expect(gates.get('video-model-a')?.signal.aborted).toBe(true)
      expect(gates.get('video-model-b')?.signal.aborted).toBe(false)
      // The mock intentionally ignores its signal. The local operation must
      // still settle without a remote response or cancellation acknowledgement.
      expect(await activeTarget).toMatchObject({ id: 'target', status: 'failed', error: { code: 'model_removed' } })
      gates.get('video-model-a')!.resolve({ ...taskFor('target', 'video-model-a'), status: 'succeeded', videoUrl: 'https://never-download.invalid/late.mp4' })
      gates.get('video-model-b')!.resolve({ ...taskFor('other', 'video-model-b'), status: method === 'cancelTask' ? 'cancelled' : 'running' })
      expect(await activeOther).toMatchObject({ id: 'other', status: method === 'cancelTask' ? 'cancelled' : 'running' })
      await Promise.resolve()
      const stored = await dataStore.read()
      expect(stored.tasks.find(task => task.id === 'target')).toMatchObject({ status: 'failed', error: { code: 'model_removed' } })
      expect(stored.tasks.find(task => task.id === 'target')).not.toHaveProperty('videoUrl')
      expect(JSON.stringify(stored.tasks)).not.toContain('signal')
      expect((await coordinator.listProviderConfigurationTaskReferences()).find(task => task.taskId === 'target')?.responsibility).toBe('none')
      const before = vi.mocked(service.refreshTask).mock.calls.length
      expect(await coordinator.refreshTask('target')).toMatchObject({ status: 'failed', error: { code: 'model_removed' } })
      expect(vi.mocked(service.refreshTask).mock.calls.length).toBe(before)
    } finally { await rm(directory, { recursive: true, force: true }) }
  })
})

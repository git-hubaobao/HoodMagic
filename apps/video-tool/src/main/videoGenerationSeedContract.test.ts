import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createVolcengineSeedanceProvider, VideoProviderError, VideoTaskService } from '@hoodmagic/provider-adapters'
import type { ProviderHttpClient, ProviderHttpRequest, ProviderHttpResponse, VideoGenerationRequest } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { resolveVideoV5GatewayBinding } from './features/generation/video/VideoV5RuntimeBinding'
import type { MainOnlyResolvedProviderRuntimeBinding } from './media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistry } from './media/registry/builtInProviderCapabilityRegistry'
import { TaskEventBus } from './taskEventBus'
import { resolveVideoGenerationConfig } from './videoGenerationConfig'
import { VideoTaskCoordinator } from './videoTaskCoordinator'
import { VideoToolDataStore } from './videoToolDataStore'

const seedance25 = 'doubao-seedance-2-5-260628'
const seedance15 = 'doubao-seedance-1-5-Pro-251215'
const registry = createBuiltInProviderCapabilityRegistry()

const bindingFromPreset = (model: string): MainOnlyResolvedProviderRuntimeBinding => {
  const preset = registry.modelPresets.list().find(item =>
    item.upstreamModel === model && item.mediaKind === 'video' && item.providerDefinitionId !== 'third-party-compatible')
  if (!preset) throw new Error(`Reviewed video fixture is missing: ${model}`)
  const wan = preset.adapterId === 'bailian.wan'
  return {
    providerDefinitionId: preset.providerDefinitionId,
    modelConfigId: 'seed-contract-model',
    providerProfileId: 'seed-contract-profile',
    providerConnectionId: 'seed-contract-connection',
    adapterId: preset.adapterId,
    contractVersion: preset.contractVersion,
    mediaKind: 'video',
    upstreamModel: preset.upstreamModel,
    endpointSchemaId: wan ? 'endpoint.bailian-wan.v1' : 'endpoint.volcengine-ark.v1',
    endpointConfig: wan ? { baseUrl: 'https://dashscope.aliyuncs.com' } : { region: 'cn-beijing' },
    credentials: { apiKey: 'test-seed-contract-not-a-secret' },
    capabilitySchemaId: preset.capabilitySchemaId,
    capabilityValues: preset.capabilityValues,
  }
}

const resolveConfig = (binding: MainOnlyResolvedProviderRuntimeBinding) =>
  resolveVideoGenerationConfig(binding.modelConfigId, {
    directTaskRuntime: true,
    resolveRuntimeBinding: async () => binding,
  })

const requestFor = (model: string, seed?: number): VideoGenerationRequest => ({
  modelConfigId: 'seed-contract-model',
  provider: 'volcengine',
  model,
  mode: 'text_only',
  prompt: 'Synthetic seed contract prompt',
  content: [{ type: 'text', text: 'Synthetic seed contract prompt' }],
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
  watermark: false,
  returnLastFrame: false,
  ...(seed === undefined ? {} : { seed }),
})

const syntheticTransport = () => {
  const request = vi.fn(async (_request: ProviderHttpRequest): Promise<ProviderHttpResponse> => ({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode(JSON.stringify({ id: 'synthetic-seed-task', status: 'queued' })),
    elapsedMs: 1,
  }))
  const httpClient: ProviderHttpClient = { request }
  const service = new VideoTaskService(createVolcengineSeedanceProvider(undefined, { httpClient }))
  return { request, service }
}

const withTemporaryDataStore = async (
  run: (dataStore: VideoToolDataStore, dataPath: string) => Promise<void>,
) => {
  const temporaryRoot = resolve(fileURLToPath(new URL('../../../../tmp/chat-result-transfer/', import.meta.url)))
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'seed-predispatch-'))
  try {
    const dataPath = join(directory, 'data.json')
    await run(new VideoToolDataStore(dataPath), dataPath)
  } finally {
    const ownedPath = relative(temporaryRoot, resolve(directory))
    if (!ownedPath || isAbsolute(ownedPath) || ownedPath.startsWith('..'))
      throw new Error('Refusing to remove a seed fixture outside the repository temporary root')
    await rm(directory, { recursive: true, force: true })
  }
}

describe('reviewed seed capability through Main V5 config and real VideoTaskService', () => {
  it.each([
    { model: seedance25, supportsSeed: false },
    { model: seedance15, supportsSeed: true },
    { model: 'wan3.0-video', supportsSeed: true },
    { model: 'wan3.0-video-prime', supportsSeed: true },
  ])('preserves $model supportsSeed=$supportsSeed in both Chat and Canvas projection', async ({ model, supportsSeed }) => {
    const binding = bindingFromPreset(model)
    expect(binding.capabilityValues.supportsSeed).toBe(supportsSeed)
    const chat = await resolveConfig(binding)
    const canvas = resolveVideoV5GatewayBinding(binding)
    expect(chat.config.models).toHaveLength(1)
    expect(chat.config.models?.[0]).toMatchObject({ id: model, supportsSeed })
    expect(canvas.config.models?.[0]).toMatchObject({ id: model, supportsSeed })
  })

  it('fails closed when an old persisted binding omits the optional seed capability', async () => {
    const original = bindingFromPreset(seedance15)
    const { supportsSeed: _omitted, ...capabilityValues } = original.capabilityValues
    const binding = { ...original, capabilityValues }
    const resolved = await resolveConfig(binding)
    expect(resolved.config.models?.[0]?.supportsSeed).toBe(false)
    expect(binding.capabilityValues).not.toHaveProperty('supportsSeed')
  })

  it('rejects a forged seed capability for exact Seedance 2.5 instead of enabling the fixture', async () => {
    const original = bindingFromPreset(seedance25)
    await expect(resolveConfig({
      ...original,
      capabilityValues: { ...original.capabilityValues, supportsSeed: true },
    })).rejects.toMatchObject({ code: 'video_generation_runtime_binding_invalid' })
  })

  it.each([-1, 0])('rejects Seedance 2.5 explicit seed=%s before any POST without mutating the request', async seed => {
    const resolved = await resolveConfig(bindingFromPreset(seedance25))
    const { request: transport, service } = syntheticTransport()
    const request = requestFor(seedance25, seed)
    const before = structuredClone(request)
    const submission = service.createTask(request, resolved.config)
    await expect(submission).rejects.toThrow('This model does not support seed.')
    await expect(submission).rejects.toMatchObject({
      name: 'VideoProviderError', code: 'video_generation_request_invalid',
    })
    expect(transport).not.toHaveBeenCalled()
    expect(request).toEqual(before)
  })

  it('allows Seedance 2.5 with seed omitted through the real adapter to the synthetic POST', async () => {
    const resolved = await resolveConfig(bindingFromPreset(seedance25))
    const { request: transport, service } = syntheticTransport()
    const request = requestFor(seedance25)
    await expect(service.createTask(request, resolved.config)).resolves.toMatchObject({
      providerTaskId: 'synthetic-seed-task', status: 'queued', model: seedance25,
    })
    expect(transport).toHaveBeenCalledTimes(1)
    const posted = transport.mock.calls[0]![0]
    expect(posted.method).toBe('POST')
    expect(typeof posted.body).toBe('string')
    if (typeof posted.body !== 'string') throw new Error('Expected a JSON request body')
    expect(JSON.parse(posted.body)).toMatchObject({ model: seedance25, duration: 5, generate_audio: false })
    expect(JSON.parse(posted.body)).not.toHaveProperty('seed')
    expect(request).not.toHaveProperty('seed')
  })

  it.each([-1, 0])('sends supported Seedance 1.5 Pro seed=%s unchanged through the real service and adapter', async seed => {
    const resolved = await resolveConfig(bindingFromPreset(seedance15))
    const { request: transport, service } = syntheticTransport()
    await service.createTask(requestFor(seedance15, seed), resolved.config)
    expect(transport).toHaveBeenCalledTimes(1)
    const posted = transport.mock.calls[0]![0]
    if (typeof posted.body !== 'string') throw new Error('Expected a JSON request body')
    expect(JSON.parse(posted.body)).toMatchObject({ model: seedance15, seed })
  })

  it.each([-1, 0])('records Seedance 2.5 seed=%s rejection as typed predispatch, not uncertain supplier acceptance', async seed => {
    await withTemporaryDataStore(async (dataStore, dataPath) => {
      const resolved = await resolveConfig(bindingFromPreset(seedance25))
      const { request: transport, service } = syntheticTransport()
      const coordinator = new VideoTaskCoordinator({
        dataStore,
        eventBus: new TaskEventBus(),
        createProviderService: () => service,
        resolveVideoGenerationConfig: async () => resolved,
      })
      const request = requestFor(seedance25, seed)
      const error = await coordinator.createTask(request, { kind: 'quick_generate' }).catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(VideoProviderError)
      expect(error).toMatchObject({ code: 'video_generation_request_invalid' })
      expect(transport).not.toHaveBeenCalled()
      expect(request.seed).toBe(seed)

      // Read through a new store instance, not the Coordinator's current draft.
      const tasks = (await new VideoToolDataStore(dataPath).read()).tasks
      expect(tasks).toHaveLength(1)
      expect(tasks[0]).toMatchObject({
        status: 'failed',
        error: { code: 'video_generation_request_invalid', message: 'Video request was rejected before submission.' },
        acceptedRecipe: { configurationSnapshot: { seed } },
      })
    })
  })

  it('keeps a transport failure after POST as outcome unknown instead of widening the predispatch allowlist', async () => {
    await withTemporaryDataStore(async (dataStore, dataPath) => {
      const resolved = await resolveConfig(bindingFromPreset(seedance25))
      const { request: transport, service } = syntheticTransport()
      transport.mockRejectedValueOnce(new Error('Synthetic interrupted transport after dispatch'))
      const coordinator = new VideoTaskCoordinator({
        dataStore,
        eventBus: new TaskEventBus(),
        createProviderService: () => service,
        resolveVideoGenerationConfig: async () => resolved,
      })
      await expect(coordinator.createTask(requestFor(seedance25), { kind: 'quick_generate' })).rejects.toMatchObject({
        name: 'VideoTaskCreateOutcomeUnknownError', code: 'video_task_create_outcome_unknown',
      })
      expect(transport).toHaveBeenCalledTimes(1)
      const tasks = (await new VideoToolDataStore(dataPath).read()).tasks
      expect(tasks).toHaveLength(1)
      expect(tasks[0]).toMatchObject({
        status: 'unknown',
        error: { code: 'video_task_submission_unknown', message: 'The provider may have accepted the original video submission; inspect this task without submitting a replacement.' },
      })
      expect(tasks[0]?.completedAt).toBeUndefined()
      expect(tasks[0]?.providerTaskId).toBeUndefined()
      expect(tasks[0]?.acceptedRecipe?.configurationSnapshot).not.toHaveProperty('seed')

      // Reopen the persisted original and inspect it; an unacknowledged POST cannot supply a polling ID.
      const restarted = new VideoTaskCoordinator({
        dataStore: new VideoToolDataStore(dataPath),
        eventBus: new TaskEventBus(),
        createProviderService: () => service,
        resolveVideoGenerationConfig: async () => resolved,
      })
      for (let attempt = 0; attempt < 2; attempt++) {
        await expect(restarted.refreshTask(tasks[0]!.id)).resolves.toMatchObject({
          id: tasks[0]!.id, status: 'unknown', error: { code: 'video_task_submission_unknown' },
        })
      }
      expect(transport).toHaveBeenCalledTimes(1)
      expect(transport.mock.calls[0]![0].method).toBe('POST')
      expect((await new VideoToolDataStore(dataPath).read()).tasks).toEqual(tasks)
    })
  })
})

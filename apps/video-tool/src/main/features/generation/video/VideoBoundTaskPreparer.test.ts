import type { GenerationRun, GenerationRunStatus, JsonObject, ProviderBinding } from '@hoodmagic/generation-core'
import type { VideoGenerationRequest, VideoProviderConfig, VideoRatio, VideoResolution } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import {
  VideoBoundTaskPreparer,
  type VideoBoundTaskPreparerDependencies,
  VideoBoundTaskPreparerError,
} from './VideoBoundTaskPreparer'
import type { VideoProviderGatewayBinding } from './VideoProviderGateway'
import { encodeVideoProviderTaskRoutingSnapshot } from './VideoProviderTaskRoutingSnapshot'

const now = '2026-07-31T00:00:00.000Z'

const request: VideoGenerationRequest = Object.freeze({
  provider: 'volcengine',
  modelConfigId: 'video-model-config-1',
  model: 'doubao-seedance-2-0-260128',
  prompt: 'A lighthouse in fog',
  mode: 'first_frame',
  content: [
    Object.freeze({ type: 'text' as const, text: 'A lighthouse in fog' }),
    Object.freeze({
      type: 'image_url' as const,
      image_url: Object.freeze({ url: 'https://media.example.test/input.png?signature=short-lived' }),
      role: 'first_frame' as const,
      assetType: 'Image' as const,
    }),
  ],
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
})

const config: VideoProviderConfig & Readonly<{ provider: 'volcengine' }> = Object.freeze({
  provider: 'volcengine',
  baseUrl: 'https://provider.example.test/v1',
  apiKey: 'test-video-preparer-credential',
  defaultModel: 'doubao-seedance-2-0-260128',
  defaultResolution: '720p',
  defaultRatio: '16:9',
  defaultDuration: 5,
  generateAudio: true,
  enableWebSearch: true,
  models: [
    Object.freeze({
      id: 'doubao-seedance-2-0-260128',
      provider: 'volcengine',
      supportedResolutions: ['720p', '1080p'] as VideoResolution[],
      supportedRatios: ['16:9', '9:16'] as VideoRatio[],
      supports1080p: true,
      supportsAudio: true,
      supportsWebSearch: true,
      supportsReturnLastFrame: true,
      supportsOmniReference: true,
      supportsFirstFrame: true,
      supportsFirstLastFrame: true,
      durationMin: 4,
      durationMax: 12,
      allowSmartDuration: true,
    }),
  ],
})

const binding: VideoProviderGatewayBinding = Object.freeze({
  provider: 'volcengine',
  accountScope: 'provider-connection-1',
  providerProfileId: 'provider-profile-1',
  modelConfigId: 'video-model-config-1',
  adapterId: 'volcengine.seedance',
  contractVersion: 1,
  contract: 'third-party.volcengine.v1',
  config,
})

const providerBinding = (overrides: Partial<ProviderBinding> = {}): ProviderBinding =>
  Object.freeze({
    provider: 'volcengine',
    accountScope: 'provider-connection-1',
    providerTaskId: 'provider-task-1',
    boundAt: now,
    ...overrides,
  })

const run = (status: GenerationRunStatus = 'running', overrides: Partial<GenerationRun> = {}): GenerationRun =>
  Object.freeze({
    id: 'run-1',
    commandId: 'command-1',
    commandFingerprint: 'fingerprint-1',
    workflowId: 'workflow-1',
    nodeId: 'node-1',
    mediaKind: 'video',
    status,
    revision: 3,
    submissionSequence: 0,
    inputSnapshot: {
      prompt: 'A lighthouse in fog',
      references: [
        {
          kind: 'asset',
          assetId: 'missing-now-is-irrelevant',
          contentIdentity: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          mediaKind: 'image',
          role: 'first_frame',
          order: 0,
        },
      ],
    },
    configurationSnapshot: {
      providerId: 'provider-profile-1',
      modelId: 'doubao-seedance-2-0-260128',
      modelConfigId: 'video-model-config-1',
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      enableWebSearch: true,
      watermark: false,
      returnLastFrame: false,
      generationMode: 'first_frame',
    },
    submittedBy: 'user',
    expectedNodeRevision: 2,
    artifactIds: [],
    providerBinding: providerBinding(),
    acceptedAt: now,
    updatedAt: now,
    ...overrides,
  })

const routingSnapshot = () => encodeVideoProviderTaskRoutingSnapshot({ binding, request })

const runtimeBinding = (
  overrides: Partial<MainOnlyResolvedProviderRuntimeBinding> = {},
): MainOnlyResolvedProviderRuntimeBinding =>
  Object.freeze({
    providerDefinitionId: 'third-party-compatible',
    mediaKind: 'video',
    modelConfigId: 'video-model-config-1',
    providerProfileId: 'provider-profile-1',
    providerConnectionId: 'provider-connection-1',
    adapterId: 'volcengine.seedance',
    contractVersion: 1,
    upstreamModel: 'doubao-seedance-2-0-260128',
    endpointSchemaId: 'endpoint.volcengine-seedance-url.v1',
    endpointConfig: Object.freeze({ baseUrl: 'https://provider.example.test/v1' }),
    credentials: Object.freeze({ apiKey: 'rotated-credential-read-at-reconcile-time' }),
    capabilitySchemaId: 'capability.video.seedance.v1',
    capabilityValues: Object.freeze({
      supportedResolutions: ['720p', '1080p'],
      supportedRatios: ['16:9', '9:16'],
      durationMin: 4,
      durationMax: 12,
      supportsAudio: true,
      supportsWebSearch: true,
      supportsLastFrame: true,
      supportsOmniReference: true,
      supportsFirstFrame: true,
      supportsFirstLastFrame: true,
      allowSmartDuration: true,
    }),
    ...overrides,
  })

const setup = (...snapshotArgument: [] | [JsonObject | undefined]) => {
  const snapshot = snapshotArgument.length === 0 ? routingSnapshot() : snapshotArgument[0]
  const routingSnapshots = {
    getProviderTaskRoutingSnapshot: vi.fn(async () => snapshot),
  }
  const resolveRuntimeBinding = vi.fn(async (): Promise<MainOnlyResolvedProviderRuntimeBinding> => runtimeBinding())
  const dependencies = {
    routingSnapshots,
    resolveRuntimeBinding,
  } satisfies VideoBoundTaskPreparerDependencies
  return {
    dependencies,
    preparer: new VideoBoundTaskPreparer(dependencies),
  }
}

describe('VideoBoundTaskPreparer', () => {
  it('rebuilds a task-only binding from the URL-free sidecar plus fresh account runtime values', async () => {
    const owner = run()
    const { dependencies, preparer } = setup()

    await expect(preparer.prepare(owner)).resolves.toEqual({
      binding: {
        provider: 'volcengine',
        accountScope: 'provider-connection-1',
        providerProfileId: 'provider-profile-1',
        modelConfigId: 'video-model-config-1',
        adapterId: 'volcengine.seedance',
        contractVersion: 1,
        contract: 'third-party.volcengine.v1',
        config: {
          provider: 'volcengine',
          routingScope: 'provider-connection-1',
          transportContract: 'third-party-video-v1',
          baseUrl: 'https://provider.example.test/v1',
          apiKey: 'rotated-credential-read-at-reconcile-time',
          defaultModel: 'doubao-seedance-2-0-260128',
          defaultResolution: '720p',
          defaultRatio: '16:9',
          defaultDuration: 5,
          // Account-level defaults remain conservative even when the model
          // advertises these capabilities. A task's frozen configuration
          // snapshot carries any explicit user opt-in.
          generateAudio: false,
          enableWebSearch: false,
          models: [
            {
              id: 'doubao-seedance-2-0-260128',
              provider: 'volcengine',
              supportedResolutions: ['720p', '1080p'],
              supportedRatios: ['16:9', '9:16'],
              supports1080p: true,
              supportsAudio: true,
              supportsSeed: false,
              supportsWatermark: false,
              supportsCameraFixed: false,
              supportsWebSearch: true,
              supportsReturnLastFrame: true,
              supportsOmniReference: true,
              supportsFirstFrame: true,
              supportsFirstLastFrame: true,
              supportsTextToVideo: true,
              supportsAvatar: false,
              supportsLipSync: false,
              supportsMotionControl: false,
              supportsEdit: false,
              supportsExtend: false,
              durationMin: 4,
              durationMax: 12,
              allowSmartDuration: true,
            },
          ],
        },
      },
      providerTaskId: 'provider-task-1',
      model: 'doubao-seedance-2-0-260128',
    })
    expect(dependencies.routingSnapshots.getProviderTaskRoutingSnapshot).toHaveBeenCalledExactlyOnceWith(owner.id)
    expect(dependencies.resolveRuntimeBinding).toHaveBeenCalledExactlyOnceWith('video-model-config-1', 'video')
    expect(Object.keys(dependencies).sort()).toEqual(['resolveRuntimeBinding', 'routingSnapshots'])
  })

  it('uses the rotated credential and current runtime endpoint after provider acceptance', async () => {
    const owner = run('finalizing', {
      inputSnapshot: { prompt: 'input artifacts have since been deleted', references: [] },
    })
    const { dependencies, preparer } = setup()
    dependencies.resolveRuntimeBinding.mockResolvedValueOnce(
      runtimeBinding({
        endpointConfig: Object.freeze({ baseUrl: 'https://rotated.example.test/v1' }),
        credentials: Object.freeze({ apiKey: 'newly-rotated-key' }),
      }),
    )

    await expect(preparer.prepare(owner)).resolves.toMatchObject({
      binding: {
        accountScope: 'provider-connection-1',
        config: {
          baseUrl: 'https://rotated.example.test/v1',
          apiKey: 'newly-rotated-key',
        },
      },
    })
  })

  it.each([
    [
      'a missing sidecar',
      () => ({ owner: run(), snapshot: undefined, mutate: (setupResult: ReturnType<typeof setup>) => setupResult }),
    ],
    [
      'a provider binding drift',
      () => ({
        owner: run('running', { providerBinding: providerBinding({ accountScope: 'other-account' }) }),
        snapshot: routingSnapshot(),
        mutate: (setupResult: ReturnType<typeof setup>) => setupResult,
      }),
    ],
    [
      'a configuration model drift',
      () => ({
        owner: run('running', { configurationSnapshot: { ...run().configurationSnapshot, modelId: 'other-model' } }),
        snapshot: routingSnapshot(),
        mutate: (setupResult: ReturnType<typeof setup>) => setupResult,
      }),
    ],
  ])('fails closed for %s before a task-only provider call', async (_label, createCase) => {
    const { owner, snapshot } = createCase()
    const { dependencies, preparer } = setup(snapshot)

    await expect(preparer.prepare(owner)).rejects.toBeInstanceOf(VideoBoundTaskPreparerError)
    if (snapshot === undefined || owner.providerBinding?.accountScope !== 'provider-connection-1') {
      expect(dependencies.resolveRuntimeBinding).not.toHaveBeenCalled()
    }
  })

  it('rejects V5 runtime binding identity drift without provider I/O', async () => {
    const { dependencies, preparer } = setup()
    dependencies.resolveRuntimeBinding.mockResolvedValueOnce(
      runtimeBinding({ providerConnectionId: 'other-connection' }),
    )
    await expect(preparer.prepare(run())).rejects.toMatchObject({ code: 'video_bound_task_binding_invalid' })

    dependencies.resolveRuntimeBinding.mockResolvedValueOnce(runtimeBinding({ providerProfileId: 'other-profile' }))
    await expect(preparer.prepare(run())).rejects.toMatchObject({ code: 'video_bound_task_binding_invalid' })

    dependencies.resolveRuntimeBinding.mockResolvedValueOnce(runtimeBinding({ adapterId: 'minimax.h3' }))
    await expect(preparer.prepare(run())).rejects.toMatchObject({ code: 'video_bound_task_binding_invalid' })

    dependencies.resolveRuntimeBinding.mockResolvedValueOnce(runtimeBinding({ contractVersion: 2 as never }))
    await expect(preparer.prepare(run())).rejects.toMatchObject({ code: 'video_bound_task_binding_invalid' })

    dependencies.resolveRuntimeBinding.mockResolvedValueOnce(runtimeBinding({ upstreamModel: 'seedance-v3' }))
    await expect(preparer.prepare(run())).rejects.toMatchObject({ code: 'video_bound_task_binding_invalid' })
  })

  it('rejects invalid V5 endpoint and credential bindings before provider I/O', async () => {
    const { dependencies, preparer } = setup()
    dependencies.resolveRuntimeBinding.mockResolvedValueOnce(
      runtimeBinding({
        endpointConfig: Object.freeze({ baseUrl: 'https://provider.example.test/v1?signature=unsafe' }),
      }),
    )
    await expect(preparer.prepare(run())).rejects.toMatchObject({ code: 'video_bound_task_binding_invalid' })

    dependencies.resolveRuntimeBinding.mockResolvedValueOnce(
      runtimeBinding({ credentials: Object.freeze({ apiKey: ' ' }) }),
    )
    await expect(preparer.prepare(run())).rejects.toMatchObject({ code: 'video_bound_task_binding_invalid' })
  })

  it.each([
    ['the private routing snapshot store', 'video_bound_task_routing_snapshot_unavailable', 'routingSnapshots'],
    ['the V5 runtime binding resolver', 'video_bound_task_routing_snapshot_unavailable', 'runtimeBinding'],
  ] as const)(
    'keeps a transient %s failure distinct from a missing or invalid binding',
    async (_label, code, source) => {
      const { dependencies, preparer } = setup()
      if (source === 'routingSnapshots') {
        dependencies.routingSnapshots.getProviderTaskRoutingSnapshot.mockRejectedValueOnce(new Error('database locked'))
      } else {
        dependencies.resolveRuntimeBinding.mockRejectedValueOnce(new Error('runtime binding temporarily unavailable'))
      }

      await expect(preparer.prepare(run())).rejects.toMatchObject({ code })
    },
  )

  it('preserves the stable retired-protocol reason from the V5 runtime resolver', async () => {
    const { dependencies, preparer } = setup()
    dependencies.resolveRuntimeBinding.mockRejectedValueOnce({ code: 'model_protocol_retired' })

    await expect(preparer.prepare(run())).rejects.toMatchObject({ code: 'model_protocol_retired' })
  })
})

it('resumes an accepted operation snapshot without resolving source media or dropping added parameters',async()=>{
 const original=run(),owner=run('running',{configurationSnapshot:{...original.configurationSnapshot,generationMode:'extend',primarySource:{kind:'asset',assetId:'source-stable'},extendDirection:'forward',outputFormat:'mov',attachments:[{kind:'document_asset',assetId:'doc-stable'}]}})
 const {preparer,dependencies}=setup()
 await expect(preparer.prepare(owner)).resolves.toMatchObject({providerTaskId:'provider-task-1'})
 expect(dependencies.resolveRuntimeBinding).toHaveBeenCalledTimes(1)
})

it.each([
  {provider:'kling' as const,adapterId:'kling.video' as const,contract:'kling.video.v1' as const,model:'kling-3.0',endpointSchemaId:'endpoint.kling.v1',baseUrl:'https://api-beijing.klingai.com'},
  {provider:'google' as const,adapterId:'google.video' as const,contract:'google.video.v1' as const,model:'gemini-omni-1.1-flash',endpointSchemaId:'endpoint.google-gemini.v1',baseUrl:'https://generativelanguage.googleapis.com'},
])('resumes accepted $provider task from exact frozen route without create or source reads',async({provider,adapterId,contract,model,endpointSchemaId,baseUrl})=>{
 const resolutions:VideoResolution[]=provider==='google'?['360p','720p']:['720p']
 const cfg:VideoProviderConfig={...config,provider,defaultModel:model,baseUrl,models:config.models.map(item=>({...item,id:model,provider,supportedResolutions:resolutions}))}
 const route:VideoProviderGatewayBinding={...binding,provider,adapterId,contract,config:cfg}
 const snapshot=encodeVideoProviderTaskRoutingSnapshot({binding:route,request:{...request,provider,model}})
 const original=run(),owner=run('running',{providerBinding:providerBinding({provider}),configurationSnapshot:{...original.configurationSnapshot,modelId:model}})
 const {dependencies,preparer}=setup(snapshot)
 dependencies.resolveRuntimeBinding.mockResolvedValueOnce(runtimeBinding({providerDefinitionId:provider,adapterId,upstreamModel:model,endpointSchemaId,endpointConfig:{baseUrl},capabilityValues:{...runtimeBinding().capabilityValues,supportedResolutions:resolutions}}))
 const prepared=await preparer.prepare(owner)
 expect(prepared).toMatchObject({providerTaskId:'provider-task-1',model,binding:{provider,adapterId,contract,accountScope:'provider-connection-1'}})
 expect(prepared.binding.config.apiKey).toBe('rotated-credential-read-at-reconcile-time')
 expect(JSON.stringify(snapshot)).not.toContain(baseUrl)
})

it('blocks retired accepted tasks before reading credentials or querying a provider', async () => {
 const {dependencies,preparer}=setup()
 await expect(preparer.prepare(run('running',{providerBinding:providerBinding({provider:'moyu'})}))).rejects.toMatchObject({code:'model_protocol_retired'})
 expect(dependencies.resolveRuntimeBinding).not.toHaveBeenCalled()
 expect(dependencies.routingSnapshots.getProviderTaskRoutingSnapshot).not.toHaveBeenCalled()
})

import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve as resolvePath } from 'node:path'

import {
  createAcceptedGenerationRun,
  type GenerationArtifact,
  type GenerationRun,
  type JsonObject,
  type JsonValue,
} from '@hoodmagic/generation-core'
import type { MediaModelConfig, MediaProviderProfile, MediaVideoModelConfig } from '@hoodmagic/image-core'
import {
  type CanvasCatalogModelCapability,
  compileCanvasGraphGenerationInput,
  encodeWorkflowMaterialMention,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { compileFrames, frameFixture } from '@hoodmagic/video-core/src/test-support/frameInputsFixture'
import { describe, expect, it, vi } from 'vitest'

// Exercise the complete historical transport matrix below the new-create gate.
// VideoProductExecution.integration.test.ts uses the real gate, including rejection before media resolution.
vi.mock('./VideoCreationAdmission', () => ({ videoCreationDenial: () => undefined, videoSubmissionDenial: () => undefined }))
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { officialVideoCapabilityValues } from '../../../media/registry/officialVideoManifests'
import * as admission from './CanvasVideoCreationAdmission'
import { validateCanvasFrameInputChanges } from '../../../workflows/CanvasFrameInputValidation'
import { CanvasGenerationApplicationService } from '../canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../canvas/CanvasGenerationPreflightService'
import { createAuthoritativeVideoReferenceResolver } from './authoritativeVideoReferenceResolver'
import { VideoGenerationExecutor } from './VideoGenerationExecutor'
import { createMainAuthoredVideoGenerationCommand } from './VideoGenerationInputCompiler'
import {
  normalizeVideoGenerationReferences,
  videoGenerationBindingsFromReferences,
} from './VideoGenerationInputReferences'
import {
  type CanonicalVideoGenerationReference,
  type ResolvedVideoGenerationReference,
  type VideoGenerationReferenceResolver,
  VideoGenerationRequestPreparer,
  type VideoGenerationRequestPreparerDependencies,
} from './VideoGenerationRequestPreparer'
import type { VideoProviderGateway } from './VideoProviderGateway'
import { VideoReferencePreparationError } from '../../../videos/VideoReferencePreparationError'

const PROVIDER_ID = 'provider-video-v2'
const MODEL_ID = 'doubao-seedance-2-0-260128'
const MODEL_CONFIG_ID = 'video-model-config-v2'

const contentHash = (value: string): string => createHash('sha256').update(value).digest('hex')
const contentIdentity = (value: string): string => `sha256:${contentHash(value)}`

let sequence = 0

const videoModel = (overrides: Partial<MediaVideoModelConfig> = {}): MediaVideoModelConfig => ({
  id: MODEL_CONFIG_ID,
  providerId: PROVIDER_ID,
  mediaKind: 'video',
  label: 'V2 Video',
  upstreamModel: MODEL_ID,
  protocol: 'volcengine-seedance',
  enabled: true,
  capabilities: {
    supportedResolutions: ['480p', '720p', '1080p'],
    supportedRatios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
    durationMin: 4,
    durationMax: 15,
    supportsAudio: true,
    supportsWebSearch: true,
    supportsLastFrame: true,
  },
  ...overrides,
})

const providerFor = (model: MediaModelConfig, overrides: Partial<MediaProviderProfile> = {}): MediaProviderProfile => ({
  id: PROVIDER_ID,
  name: 'Configured provider display name is not routing input',
  baseUrl: 'https://api.example.test/v1',
  credentialId: 'credential-video-v2',
  enabled: true,
  modelConfigs: [model],
  ...overrides,
})

const assetReference = (mediaKind: 'image' | 'video' | 'audio', order: number): CanonicalVideoGenerationReference => {
  const identity = `${mediaKind}-identity`
  return {
    kind: 'asset',
    origin: 'uploaded_asset',
    assetId: `asset-${mediaKind}`,
    contentIdentity: contentIdentity(identity),
    contentHash: contentHash(identity),
    mediaKind,
    role: mediaKind === 'image' ? 'reference_image' : mediaKind === 'video' ? 'reference_video' : 'reference_audio',
    order,
  }
}

const artifactReference = (): CanonicalVideoGenerationReference => {
  const identity = 'source-video-identity'
  return {
    kind: 'generation_artifact',
    origin: 'provider_generation',
    artifactId: 'artifact-video-source',
    runId: 'source-run-video',
    contentIdentity: contentIdentity(identity),
    contentHash: contentHash(identity),
    mediaKind: 'video',
    role: 'reference_video',
    order: 0,
  }
}

const canonicalInput = (
  references: readonly CanonicalVideoGenerationReference[] = [assetReference('image', 0)],
  options: Readonly<{ prompt?: string; mentions?: readonly Record<string, unknown>[] }> = {},
): JsonObject => ({
  prompt: options.prompt ?? 'Animate the immutable V2 references.',
  references: references as unknown as JsonObject['references'],
  ...(options.mentions && options.mentions.length > 0
    ? { mentions: options.mentions as unknown as JsonObject['references'] }
    : {}),
})

const canonicalConfiguration = (overrides: JsonObject = {}): JsonObject => ({
  providerId: PROVIDER_ID,
  modelId: MODEL_ID,
  modelConfigId: MODEL_CONFIG_ID,
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
  enableWebSearch: false,
  watermark: false,
  returnLastFrame: false,
  generationMode: 'reference',
  ...overrides,
})

const fastCapabilityValues: Readonly<Record<string, JsonValue>> = Object.freeze({
  supportedResolutions: ['480p', '720p'],
  supportedRatios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
  durationMin: 4,
  durationMax: 15,
  allowSmartDuration: true,
  supportsAudio: true,
  supportsWebSearch: true,
  supportsLastFrame: true,
  supportsOmniReference: true,
  supportsFirstFrame: true,
  supportsFirstLastFrame: true,
})

const videoRun = (
  inputSnapshot: JsonObject = canonicalInput(),
  configurationSnapshot: JsonObject = canonicalConfiguration(),
): GenerationRun =>
  createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: `command-video-${++sequence}`,
      workflowId: 'workflow-video-v2',
      nodeId: 'video-node-v2',
      mediaKind: 'video',
      inputSnapshot,
      configurationSnapshot,
      submittedBy: 'user',
      expectedNodeRevision: 5,
    },
    sequence,
    {
      clock: { now: () => '2026-07-31T00:00:00.000Z' },
      ids: { nextId: (scope) => `${scope}-${sequence}` },
    },
  )

const resolvedFor = (reference: CanonicalVideoGenerationReference): ResolvedVideoGenerationReference => {
  if (reference.kind === 'storyboard_cell_content') throw Error('Cell originals require the accepted cell transport fixture.')
  const url = `https://media.example.test/${reference.kind}/${reference.order}?signature=${reference.order}`
  if (reference.kind === 'workbench_content')
    return {
      kind: 'workbench_content',
      origin: 'storyboard',
      snapshotId: reference.snapshotId,
      contentId: reference.contentId,
      bookId: reference.bookId,
      rowId: reference.rowId,
      workflowId: 'workflow-video-v2',
      nodeId: reference.ownerNodeId,
      contentIdentity: reference.contentIdentity,
      contentHash: reference.contentHash,
      mediaKind: reference.mediaKind,
      availability: 'available',
      url,
    mediaFacts: reference.mediaKind === 'image' ? { mimeType: 'image/png', sizeBytes: 1024, width: 768, height: 768 } : reference.mediaKind === 'video' ? { mimeType: 'video/mp4', sizeBytes: 2048, width: 768, height: 768, durationSeconds: 5, framesPerSecond: 24, codec: 'avc1' } : { mimeType: 'audio/mpeg', sizeBytes: 1024, durationSeconds: 5 },
    }
  if (reference.kind === 'asset') {
    return {
      kind: 'asset',
      origin: reference.origin,
      assetId: reference.assetId,
      contentIdentity: reference.contentIdentity,
      contentHash: reference.contentHash,
      mediaKind: reference.mediaKind,
      availability: 'available',
      url,
    mediaFacts: reference.mediaKind === 'image' ? { mimeType: 'image/png', sizeBytes: 1024, width: 768, height: 768 } : reference.mediaKind === 'video' ? { mimeType: 'video/mp4', sizeBytes: 2048, width: 768, height: 768, durationSeconds: 5, framesPerSecond: 24, codec: 'avc1' } : { mimeType: 'audio/mpeg', sizeBytes: 1024, durationSeconds: 5 },
    }
  }
  return {
    kind: 'generation_artifact',
    origin: 'provider_generation',
    artifactId: reference.artifactId,
    runId: reference.runId,
    workflowId: 'workflow-video-v2',
    nodeId: 'source-video-node',
    contentIdentity: reference.contentIdentity,
    contentHash: reference.contentHash,
    mediaKind: reference.mediaKind,
    availability: 'available',
    url,
    mediaFacts: reference.mediaKind === 'image' ? { mimeType: 'image/png', sizeBytes: 1024, width: 768, height: 768 } : reference.mediaKind === 'video' ? { mimeType: 'video/mp4', sizeBytes: 2048, width: 768, height: 768, durationSeconds: 5, framesPerSecond: 24, codec: 'avc1' } : { mimeType: 'audio/mpeg', sizeBytes: 1024, durationSeconds: 5 },
  }
}

const fixture = (
  options: {
    resolveAnnotation?: VideoGenerationRequestPreparerDependencies['resolveAnnotation']
    resolveAttachments?: VideoGenerationRequestPreparerDependencies['resolveAttachments']
    model?: MediaModelConfig
    provider?: MediaProviderProfile
    resolveReference?: VideoGenerationReferenceResolver['resolve']
    capabilityValues?: Readonly<Record<string, JsonValue>>
    adapterId?: MainOnlyResolvedProviderRuntimeBinding['adapterId']
    endpointSchemaId?: string
    capabilitySchemaId?: string
  } = {},
) => {
  const model = options.model ?? videoModel()
  const provider = options.provider ?? providerFor(model)
  const resolveMediaModel = vi.fn<VideoGenerationRequestPreparerDependencies['resolveMediaModel']>(async () => ({
    provider,
    model,
  }))
  const getMediaProviderCredential = vi.fn<VideoGenerationRequestPreparerDependencies['getMediaProviderCredential']>(
    async () => ({ providerId: provider.id, apiKey: 'video-api-key' }),
  )
  const resolveRuntimeBinding = vi.fn<NonNullable<VideoGenerationRequestPreparerDependencies['resolveRuntimeBinding']>>(
    async () => {
      if (!provider.enabled || !model.enabled || model.mediaKind !== 'video') throw new Error('V5 model unavailable')
      return Object.freeze({
        modelConfigId: model.id,
        providerProfileId: provider.id,
        providerConnectionId: 'video-connection-v5',
        adapterId: options.adapterId ?? 'volcengine.seedance',
        contractVersion: 1,
        mediaKind: 'video',
        upstreamModel: (model as MediaVideoModelConfig).upstreamModel,
        endpointSchemaId: options.endpointSchemaId ?? 'endpoint.volcengine-ark.v1',
        endpointConfig: Object.freeze({
          baseUrl: provider.baseUrl,
          ...(!options.adapterId || options.adapterId === 'volcengine.seedance' ? { region: 'cn-beijing' } : {}),
        }),
        credentials: Object.freeze({ apiKey: 'video-api-key' }),
        capabilitySchemaId: options.capabilitySchemaId ?? 'capability.volcengine.seedance.v1',
        capabilityValues: Object.freeze({
          ...(model as MediaVideoModelConfig).capabilities,
          allowSmartDuration: (model as MediaVideoModelConfig).capabilities.allowSmartDuration ?? false,
          supportsOmniReference: true,
          supportsFirstFrame: true,
          supportsFirstLastFrame: true,
          ...options.capabilityValues,
        }),
      } satisfies MainOnlyResolvedProviderRuntimeBinding)
    },
  )
  const resolve = vi.fn<VideoGenerationReferenceResolver['resolve']>(
    options.resolveReference ?? (async ({ reference }) => resolvedFor(reference)),
  )
  const dependencies: VideoGenerationRequestPreparerDependencies = {
    ...(options.resolveAnnotation ? { resolveAnnotation: options.resolveAnnotation } : {}),
    ...(options.resolveAttachments ? { resolveAttachments: options.resolveAttachments } : {}),
    resolveRuntimeBinding,
    resolveMediaModel,
    getMediaProviderCredential,
    references: { resolve },
  }
  return {
    dependencies,
    preparer: new VideoGenerationRequestPreparer(dependencies),
    resolveMediaModel,
    resolveRuntimeBinding,
    getMediaProviderCredential,
    resolve,
  }
}

describe('VideoGenerationRequestPreparer', () => {
  it('keeps the typed original transport failure instead of replacing its stage with unavailable', async () => {
    const failure = new VideoReferencePreparationError('video_reference_storage_unconfigured')
    const { preparer, resolve } = fixture({ resolveReference: async () => { throw failure } })
    const owner = videoRun(canonicalInput())
    const snapshot = structuredClone(owner.inputSnapshot)
    await expect(preparer.prepare(owner)).rejects.toBe(failure)
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(owner.inputSnapshot).toEqual(snapshot)
  })
  it.each(['doubao-seedance-2-0-260128', 'doubao-seedance-2-5-260628'])('freezes and resolves a Canvas official registration for %s without ordinary URL promotion', async modelId => {
    const active = fixture({ model: videoModel({upstreamModel:modelId}), capabilityValues:getReviewedVideoModelCapabilities(modelId)! })
    const selection = {kind:'official_registration', registrationId:'portrait-canvas',mediaKind:'image',role:'reference_image'} as const
    const resolveOfficialPortrait = vi.fn(async () => ({registrationId:selection.registrationId,assetId:'asset-canvas',contentIdentity:`sha256:${'a'.repeat(64)}`,
      scope:{connectionId:'video-connection-v5',managementScope:'managed-account',projectName:'default',region:'cn-beijing'},verifiedAt:'2026-10-28T00:00:00Z',mediaFacts:{mimeType:'image/png',sizeBytes:1000,width:512,height:512}}))
    const dependencies = {...active.dependencies, resolveRuntimeBinding:async()=>({...await active.resolveRuntimeBinding(MODEL_CONFIG_ID,'video'),providerDefinitionId:'volcengine'}),resolveOfficialPortrait}
    const run = videoRun(canonicalInput([]),canonicalConfiguration({modelId,officialRegistrations:[selection]})), before = JSON.stringify(run)
    const prepared = await new VideoGenerationRequestPreparer(dependencies).prepare(run)
    const {buildVolcengineSeedanceRequestBody} = await import('@hoodmagic/provider-adapters')
    const {encodeVideoProviderTaskRoutingSnapshot, decodeVideoProviderTaskRoutingSnapshot} = await import('./VideoProviderTaskRoutingSnapshot')
    const snapshot = encodeVideoProviderTaskRoutingSnapshot(prepared)
    const restored = decodeVideoProviderTaskRoutingSnapshot(JSON.parse(JSON.stringify(snapshot)))
    expect(restored.officialAssetReferences?.[0]).toMatchObject({assetId:'asset-canvas',contentIdentity:`sha256:${'a'.repeat(64)}`})
    expect(JSON.stringify(snapshot)).not.toContain('video-api-key')
    expect(Object.isFrozen(restored.officialAssetReferences?.[0])).toBe(true)
    expect(() => decodeVideoProviderTaskRoutingSnapshot({...snapshot,providerConnectionId:'another-account'})).toThrow()
    expect(buildVolcengineSeedanceRequestBody(prepared.request).content).toContainEqual({type:'image_url',image_url:{url:'asset://asset-canvas'},role:'reference_image'})
    expect(active.resolve).not.toHaveBeenCalled()
    expect(resolveOfficialPortrait).toHaveBeenCalledOnce()
    expect(JSON.stringify(run)).toBe(before)
    await expect(new VideoGenerationRequestPreparer({...dependencies,resolveOfficialPortrait:async()=>{throw new Error('ark_portrait_account_unverified')}}).prepare(run)).rejects.toThrow('account_unverified')
  })
  const lipCapabilities = officialVideoCapabilityValues('kling-lip-sync')
  if (!lipCapabilities) throw Error('Reviewed lip-sync fixture unavailable')
  it.each(['asset', 'generation_artifact'] as const)(
    'projects lip-sync %s primary identity without edit-only wire parameters',
    async (kind) => {
      const video = kind === 'asset' ? assetReference('video', 1) : { ...artifactReference(), order: 1 }
      const audio = assetReference('audio', 0)
      const primarySource =
        video.kind === 'asset'
          ? { kind: 'asset', assetId: video.assetId }
          : { kind: 'generation_artifact', runId: 'source-run-video', artifactId: 'artifact-video-source' }
      const model = videoModel({ upstreamModel: 'kling-lip-sync' })
      const active = fixture({
        model,
        provider: providerFor(model, { baseUrl: 'https://api-beijing.klingai.com' }),
        adapterId: 'kling.video',
        endpointSchemaId: 'endpoint.kling.v1',
        capabilityValues: lipCapabilities,
        resolveReference: async ({ reference }) => ({
          ...resolvedFor(reference),
          mediaFacts: {
            sizeBytes: 1000,
            mimeType: reference.mediaKind === 'video' ? 'video/mp4' : 'audio/mpeg',
            durationSeconds: 5,
            ...(reference.mediaKind === 'video'
              ? { width: 1280, height: 720, framesPerSecond: 25, codec: 'avc1' }
              : {}),
          },
        }),
      })
      const run = videoRun(
        canonicalInput([audio, video]),
        canonicalConfiguration({
          modelId: 'kling-lip-sync',
          generationMode: 'lip_sync',
          duration: 2,
          ratio: 'adaptive',
          primarySource,
          lipSync: {
            detectionId: 'scoped-detection',
            faceId: 'face-1',
            audioStartMs: 0,
            audioEndMs: 3000,
            insertAtMs: 0,
          },
        }),
      )
      const result = await active.preparer.prepare(run)
      expect(result.request.primarySource).toBeUndefined()
      expect(result.request.lipSync).toEqual(run.configurationSnapshot.lipSync)
      expect(result.request).toHaveProperty(
        'providerMedia',
        expect.arrayContaining([
          expect.objectContaining({ kind: 'video', contentIdentity: video.contentIdentity }),
          expect.objectContaining({ kind: 'audio', contentIdentity: audio.contentIdentity }),
        ]),
      )
      expect(run.configurationSnapshot.primarySource).toEqual(primarySource)
      expect(active.resolve).toHaveBeenCalledTimes(2)
    },
  )
  it('rejects a stale lip-sync primary before resolving or promoting any media', async () => {
    const model = videoModel({ upstreamModel: 'kling-lip-sync' })
    const active = fixture({
      model,
      adapterId: 'kling.video',
      endpointSchemaId: 'endpoint.kling.v1',
      provider: providerFor(model, { baseUrl: 'https://api-beijing.klingai.com' }),
      capabilityValues: lipCapabilities,
    })
    const run = videoRun(
      canonicalInput([assetReference('audio', 0), assetReference('video', 1)]),
      canonicalConfiguration({
        modelId: 'kling-lip-sync',
        generationMode: 'lip_sync',
        duration: 2,
        primarySource: { kind: 'asset', assetId: 'foreign-video' },
        lipSync: { detectionId: 'scoped-detection', faceId: 'face-1' },
      }),
    )
    await expect(active.preparer.prepare(run)).rejects.toMatchObject({ code: 'video_generation_input_invalid' })
    expect(active.resolve).not.toHaveBeenCalled()
  })

  it('submits exactly pinned A/V1 second artifact and B/V2 with roles; outputless C is never resolved or run', async () => {
    const compiled = compileFrames()
    if (!compiled.ok) throw new Error('Frame fixture failed compilation')
    const refs = normalizeVideoGenerationReferences(compiled.snapshot.references, 'first_last_frame', true)!
    const canonical = videoGenerationBindingsFromReferences(refs)!
    const owner = {
      ...videoRun(
        { prompt: 'Animate', references: canonical },
        canonicalConfiguration({ generationMode: 'first_last_frame' }),
      ),
      workflowId: 'frames',
      nodeId: 'video',
    }
    const sourceRuns = refs.map((ref) => ({
      ...owner,
      id: ref.runId!,
      nodeId: ref.sourceNodeId,
      mediaKind: 'image' as const,
      status: 'succeeded' as const,
      artifactIds: [ref.artifactId!],
    }))
    const sourceArtifacts: GenerationArtifact[] = refs.map((ref) => ({
      id: ref.artifactId!,
      runId: ref.runId!,
      workflowId: owner.workflowId,
      nodeId: ref.sourceNodeId,
      mediaKind: 'image',
      role: 'image',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      origin: 'provider_generation',
      contentIdentity: ref.contentIdentity,
      metadata: { contentHash: ref.contentHash },
      locator: { kind: 'controlled_local', url: `hoodmagic-image://artifact/${ref.artifactId}` },
      createdAt: owner.acceptedAt,
    }))
    const getRun = vi.fn(async (id: string) => sourceRuns.find((run) => run.id === id))
    const queries = {
      getRun,
      getArtifacts: vi.fn(async (id: string) => sourceArtifacts.filter((artifact) => artifact.runId === id)),
      getSelection: vi.fn(async () => {
        throw new Error('No active version or C may be queried')
      }),
    }
    const graph = frameFixture(),
      empty = frameFixture()
    const emptyTarget = empty.nodes.find((node) => node.type === 'video_generation')!
    emptyTarget.data.frameInputs = { version: 1, slots: [] }
    const verified = await validateCanvasFrameInputChanges(empty, graph, {
      ...queries,
      getAsset: vi.fn(),
      verifyAssetIdentity: vi.fn(),
      verifyArtifactIdentity: async (artifact) => artifact.contentIdentity,
    })
    const preflightService = new CanvasGenerationPreflightService({
      getWorkflow: async () => verified,
      bindings: new CanvasGenerationBindingResolver({ queries }),
      resolveCatalogCapability: async () => ({
        providerId: PROVIDER_ID,
        modelId: MODEL_ID,
        modelConfigId: MODEL_CONFIG_ID,
        outputMediaKind: 'video',
        acceptedInputMediaKinds: ['image'],
      }),
      resolveStaticAssetContentIdentity: vi.fn(),
    })
    const rejected = await preflightService.preflight({
      workflowId: graph.id,
      nodeId: 'video',
      expectedWorkflowRevision: graph.revision,
    })
    expect(rejected).toMatchObject({ok:false, diagnostics:[{path:'nodes.video.data.generationMode'}]})
    const historical = vi.spyOn(admission, 'canvasVideoCreationDenial').mockReturnValue(undefined)
    const preflight = await preflightService.preflight({
      workflowId: graph.id,
      nodeId: 'video',
      expectedWorkflowRevision: graph.revision,
    })
    if (!preflight.ok || !preflight.snapshot) throw new Error('Main frame preflight must pass with outputless C')
    const startCanvas = vi.fn(
      async (
        command: Parameters<
          ConstructorParameters<typeof CanvasGenerationApplicationService>[0]['generationHost']['startCanvas']
        >[0],
      ) => {
        owner.inputSnapshot = command.inputSnapshot
        owner.configurationSnapshot = command.configurationSnapshot
        return owner
      },
    )
    const application = new CanvasGenerationApplicationService({
      preflight: preflightService,
      generationHost: { startCanvas },
    })
    const start = {
      commandId: 'frame-application-dispatch',
      workflowId: graph.id,
      nodeId: 'video',
      expectedWorkflowRevision: graph.revision,
    }
    expect(await application.start(start)).toBe(owner)
    expect(await application.start(start)).toBe(owner)
    historical.mockRestore()
    expect(startCanvas).toHaveBeenCalledTimes(1)
    expect(startCanvas.mock.calls[0]![0].nodeId).toBe('video')
    expect(startCanvas.mock.calls[0]![0].inputSnapshot.references).toEqual(canonical)
    expect(queries.getSelection).not.toHaveBeenCalled()
    const mainResolvedRunIds = getRun.mock.calls.map((call) => call[0])
    const mainResolvedArtifactRunIds = queries.getArtifacts.mock.calls.map((call) => call[0])
    expect([...new Set(mainResolvedRunIds)].sort()).toEqual(['A-V1', 'B-V2'])
    expect([...new Set(mainResolvedArtifactRunIds)].sort()).toEqual(['A-V1', 'B-V2'])
    getRun.mockClear()
    queries.getArtifacts.mockClear()
    const promote = vi.fn(
      async (input: { artifactId: string }) => `https://fixture.example.test/${input.artifactId}.png`,
    )
    const references = createAuthoritativeVideoReferenceResolver({
      queries,
      readAsset: vi.fn(),
      promoteLocalAsset: vi.fn(),
      resolvePublicAsset: vi.fn(),
      promoteGenerationArtifact: promote,
      resolveGenerationArtifactMediaFacts: async () => ({ mimeType: 'image/png', sizeBytes: 1024, width: 768, height: 768 }),
    })
    const { preparer } = fixture({ resolveReference: (input) => references.resolve(input) })
    const create = vi.fn<VideoProviderGateway['create']>(async ({ binding, request }) => ({
      provider: binding.provider,
      model: request.model,
      providerTaskId: 'local-frame-task',
      status: 'queued',
    }))
    const executor = new VideoGenerationExecutor({
      requestPreparer: preparer,
      boundTaskPreparer: { prepare: vi.fn() },
      gateway: { create, cancel: vi.fn(), reconcile: vi.fn() },
      materializer: { materialize: vi.fn() },
    })
    const context = {
      run: owner,
      clock: { now: () => owner.acceptedAt },
      ids: { nextId: () => 'fixture' },
      cancellation: { aborted: false, throwIfAborted: vi.fn() },
    }
    const prepared = await executor.prepare(context)
    expect((await executor.submit(prepared, context)).disposition).toBe('provider_accepted')
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0]![0].request.content.filter((item) => item.type === 'image_url')).toEqual([
      {
        type: 'image_url',
        image_url: { url: 'https://fixture.example.test/A-V1-image-2.png' },
        role: 'first_frame',
        assetType: 'Image',
      },
      {
        type: 'image_url',
        image_url: { url: 'https://fixture.example.test/B-V2-image.png' },
        role: 'last_frame',
        assetType: 'Image',
      },
    ])
    expect(getRun.mock.calls.map((call) => call[0])).toEqual(['A-V1', 'B-V2'])
    expect(queries.getArtifacts.mock.calls.map((call) => call[0])).toEqual(['A-V1', 'B-V2'])
    expect(queries.getSelection).not.toHaveBeenCalled()
    expect(promote.mock.calls.map((call) => call[0].artifactId)).toEqual(['A-V1-image-2', 'B-V2-image'])
    expect(JSON.stringify(create.mock.calls[0]![0].request)).not.toContain('ownerNodeId')
    const output = resolvePath('..', '..', 'output', 'ui-interaction-2026-10-06', 'frame')
    await mkdir(output, { recursive: true })
    // Fixture-only evidence: deliberately exclude runtime bindings, credentials
    // and the rest of the provider request.
    await writeFile(
      resolvePath(output, 'application-dispatch-request.json'),
      JSON.stringify(
        {
          status: 'Passed',
          evidenceKind: 'real-main-services-simulated-gateway',
          workflowId: graph.id,
          generationTarget: startCanvas.mock.calls[0]![0].nodeId,
          startAttempts: 2,
          acceptedGenerationCommands: startCanvas.mock.calls.length,
          providerGatewayCalls: create.mock.calls.length,
          mainResolvedRunIds,
          mainResolvedArtifactRunIds,
          dispatchResolvedRunIds: getRun.mock.calls.map((call) => call[0]),
          dispatchResolvedArtifactRunIds: queries.getArtifacts.mock.calls.map((call) => call[0]),
          activeSelectionQueries: queries.getSelection.mock.calls.length,
          promotedArtifactIds: promote.mock.calls.map((call) => call[0].artifactId),
          requestImages: create.mock.calls[0]![0].request.content.filter((item) => item.type === 'image_url'),
          realProviderCalls: 0,
        },
        null,
        2,
      ),
      'utf8',
    )
  })
  it('sends the exact Seedance material prompt in both request text locations without leaking bindings', async () => {
    const references = [assetReference('image', 0), assetReference('video', 1), assetReference('audio', 2)]
    const prompt = '将 @图片1 中的人物定义为主体1。参考 @视频1 的平稳推进运镜，环境音与 @音频1 自然融合。'
    const mentions = references.map((reference, index) => ({
      bindingId: `edge:edge-${reference.mediaKind}-mention-${index}`,
      mediaKind: reference.mediaKind,
      ordinal: 1,
      sourceNodeId: `${reference.mediaKind}-source-${index}`,
      contentIdentity: reference.contentIdentity,
      contentHash: reference.contentHash,
      bindingMode: 'follow_active',
    }))
    const owner = videoRun(canonicalInput(references, { prompt, mentions }))
    const { preparer } = fixture()

    const prepared = await preparer.prepare(owner)

    expect(prepared.request.prompt).toBe(prompt)
    expect(prepared.request.content[0]).toEqual({ type: 'text', text: prompt })
    expect(prepared.request.content.slice(1).map((item) => ('role' in item ? item.role : undefined))).toEqual([
      'reference_image',
      'reference_video',
      'reference_audio',
    ])
    expect(JSON.stringify(prepared.request)).not.toContain('hoodmagic:material-ref')
    expect(JSON.stringify(prepared.request)).not.toContain('edge:edge-')
    expect(JSON.stringify(prepared.request)).not.toContain(references[0]?.contentHash ?? '')
  })

  it('rejects a run whose material mention identity does not match the frozen reference', async () => {
    const reference = assetReference('image', 0)
    const owner = videoRun(
      canonicalInput([reference], {
        prompt: '@图片1',
        mentions: [
          {
            bindingId: 'edge:edge-image-mismatch',
            mediaKind: 'image',
            ordinal: 1,
            sourceNodeId: 'image-source',
            contentIdentity: reference.contentIdentity,
            contentHash: 'e'.repeat(64),
            bindingMode: 'follow_active',
          },
        ],
      }),
    )
    const { preparer, resolveMediaModel, resolve, getMediaProviderCredential } = fixture()

    await expect(preparer.prepare(owner)).rejects.toMatchObject({ code: 'video_generation_snapshot_invalid' })
    expect(resolveMediaModel).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
  })

  it('promotes an exact selected image artifact only during Seedance request preparation', async () => {
    const selectedSourceHash = contentHash('selected-source-image')
    const selectedImageReference: CanonicalVideoGenerationReference = {
      kind: 'generation_artifact',
      origin: 'provider_generation',
      artifactId: 'artifact-source-image',
      runId: 'run-source-image',
      contentIdentity: `sha256:${selectedSourceHash}`,
      contentHash: selectedSourceHash,
      mediaKind: 'image',
      role: 'reference_image',
      order: 0,
    }
    const owner = {
      ...videoRun(canonicalInput([selectedImageReference])),
      graphSnapshot: {
        references: [selectedImageReference] as unknown as JsonObject['references'],
      },
    }
    const persistedSnapshot = JSON.stringify({
      inputSnapshot: owner.inputSnapshot,
      configurationSnapshot: owner.configurationSnapshot,
      graphSnapshot: owner.graphSnapshot,
    })
    expect(owner.graphSnapshot).toEqual({ references: [selectedImageReference] })
    expect(persistedSnapshot).not.toMatch(/(?:https?:\/\/|resolvedUrl|"url")/u)

    const sourceRun = {
      id: selectedImageReference.runId,
      workflowId: owner.workflowId,
      nodeId: 'image-node-source',
      mediaKind: 'image',
      status: 'succeeded',
      artifactIds: [selectedImageReference.artifactId],
    } as unknown as GenerationRun
    const sourceArtifact = {
      id: selectedImageReference.artifactId,
      runId: selectedImageReference.runId,
      workflowId: owner.workflowId,
      nodeId: 'image-node-source',
      mediaKind: 'image',
      availability: 'available',
      contentIdentity: selectedImageReference.contentIdentity,
      origin: 'provider_generation',
      metadata: { contentHash: selectedSourceHash },
      locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/source-image' },
    } as unknown as GenerationArtifact
    const getRun = vi.fn(async () => sourceRun)
    const getArtifacts = vi.fn(async () => [sourceArtifact])
    const promoteGenerationArtifact = vi.fn(async () => 'https://media.example.test/reference/source-image.png')
    const authoritativeReferences = createAuthoritativeVideoReferenceResolver({
      queries: { getRun, getArtifacts },
      readAsset: vi.fn(),
      promoteLocalAsset: vi.fn(),
      resolvePublicAsset: vi.fn(),
      promoteGenerationArtifact,
      resolveGenerationArtifactMediaFacts: async () => ({ mimeType: 'image/png', sizeBytes: 1024, width: 768, height: 768 }),
    })
    const { preparer, getMediaProviderCredential } = fixture({ resolveReference: authoritativeReferences.resolve })

    const prepared = await preparer.prepare(owner)

    expect(getRun).toHaveBeenCalledExactlyOnceWith(selectedImageReference.runId)
    expect(getArtifacts).toHaveBeenCalledExactlyOnceWith(selectedImageReference.runId)
    expect(promoteGenerationArtifact).toHaveBeenCalledExactlyOnceWith({
      workflowId: owner.workflowId,
      runId: selectedImageReference.runId,
      nodeId: 'image-node-source',
      artifactId: selectedImageReference.artifactId,
      mediaKind: 'image',
      contentIdentity: selectedImageReference.contentIdentity,
    })
    expect(prepared.binding.contract).toBe('volcengine.seedance.v1')
    expect(prepared.request.content).toContainEqual({
      type: 'image_url',
      image_url: { url: 'https://media.example.test/reference/source-image.png' },
      role: 'reference_image',
      assetType: 'Image',
    })
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
    expect(persistedSnapshot).not.toContain('https://media.example.test/reference/source-image.png')
  })

  it('re-resolves image, video, and audio identities into one frozen canonical provider request', async () => {
    const references = [assetReference('image', 0), assetReference('video', 1), assetReference('audio', 2)]
    const owner = videoRun(canonicalInput(references))
    const before = JSON.stringify(owner)
    const { preparer, resolve, getMediaProviderCredential } = fixture()

    const prepared = await preparer.prepare(owner)

    expect(resolve).toHaveBeenCalledTimes(3)
    expect(resolve.mock.calls.map(([input]) => input.reference)).toEqual(references)
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
    expect(prepared.binding).toMatchObject({
      provider: 'volcengine',
      accountScope: 'video-connection-v5',
      contract: 'volcengine.seedance.v1',
    })
    expect(prepared.request).toEqual({
      provider: 'volcengine',
      modelConfigId: MODEL_CONFIG_ID,
      model: MODEL_ID,
      prompt: 'Animate the immutable V2 references.',
      mode: 'reference',
      content: [
        { type: 'text', text: 'Animate the immutable V2 references.' },
        {
          type: 'image_url',
          image_url: { url: 'https://media.example.test/asset/0?signature=0' },
          role: 'reference_image',
          assetType: 'Image',
        },
        {
          type: 'video_url',
          video_url: { url: 'https://media.example.test/asset/1?signature=1' },
          role: 'reference_video',
          assetType: 'Video',
        },
        {
          type: 'audio_url',
          audio_url: { url: 'https://media.example.test/asset/2?signature=2' },
          role: 'reference_audio',
          assetType: 'Audio',
        },
      ],
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      watermark: false,
      returnLastFrame: false,
    })
    expect(Object.isFrozen(prepared)).toBe(true)
    expect(Object.isFrozen(prepared.request)).toBe(true)
    expect(Object.isFrozen(prepared.request.content)).toBe(true)
    expect(JSON.stringify(owner)).toBe(before)
    expect(JSON.stringify(owner)).not.toContain('signature=')
  })

  it('preserves first and last frame roles in canonical global order', async () => {
    const first = { ...assetReference('image', 0), role: 'first_frame' as const }
    const last = { ...assetReference('image', 1), assetId: 'asset-last-frame', role: 'last_frame' as const }
    const owner = videoRun(
      canonicalInput([first, last]),
      canonicalConfiguration({ generationMode: 'first_last_frame' }),
    )
    const { preparer } = fixture()

    const prepared = await preparer.prepare(owner)

    expect(prepared.request.mode).toBe('first_last_frame')
    expect(prepared.request.content.slice(1)).toEqual([
      {
        type: 'image_url',
        image_url: { url: 'https://media.example.test/asset/0?signature=0' },
        role: 'first_frame',
        assetType: 'Image',
      },
      {
        type: 'image_url',
        image_url: { url: 'https://media.example.test/asset/1?signature=1' },
        role: 'last_frame',
        assetType: 'Image',
      },
    ])
  })

  it.each([
    {
      name: 'an unknown input snapshot field',
      input: () => ({ ...canonicalInput(), injectedUrl: 'https://attacker.example.test/input' }),
      configuration: canonicalConfiguration(),
    },
    {
      name: 'a missing modelConfigId',
      input: () => canonicalInput(),
      configuration: (() => {
        const value = canonicalConfiguration() as Record<string, unknown>
        delete value.modelConfigId
        return value as JsonObject
      })(),
    },
    {
      name: 'an unknown configuration snapshot field',
      input: () => canonicalInput(),
      configuration: canonicalConfiguration({ callbackUrl: 'https://attacker.example.test/callback' }),
    },
  ])('fails closed before catalog lookup for $name', async ({ input, configuration }) => {
    const { preparer, resolveMediaModel, resolve, getMediaProviderCredential } = fixture()

    await expect(preparer.prepare(videoRun(input(), configuration))).rejects.toMatchObject({
      code: 'video_generation_snapshot_invalid',
    })
    expect(resolveMediaModel).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
  })

  it('rejects a source/origin mismatch before resolving an uploaded reference transport', async () => {
    const { preparer, resolveMediaModel, resolve, getMediaProviderCredential } = fixture()
    const invalidReference = {
      ...assetReference('image', 0),
      origin: 'provider_generation',
    } as unknown as CanonicalVideoGenerationReference

    await expect(preparer.prepare(videoRun(canonicalInput([invalidReference])))).rejects.toMatchObject({
      code: 'video_generation_snapshot_invalid',
    })
    expect(resolveMediaModel).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'provider identity mismatch',
      create: () => {
        const model = videoModel()
        return { model, provider: providerFor(model, { id: 'other-provider' }) }
      },
    },
    {
      name: 'upstream model mismatch',
      create: () => {
        const model = videoModel({ upstreamModel: 'other-upstream-model' })
        return { model, provider: providerFor(model) }
      },
    },
    {
      name: 'model config identity mismatch',
      create: () => {
        const model = videoModel({ id: 'other-model-config' })
        return { model, provider: providerFor(model) }
      },
    },
    {
      name: 'disabled provider',
      create: () => {
        const model = videoModel()
        return { model, provider: providerFor(model, { enabled: false }) }
      },
    },
    {
      name: 'disabled model',
      create: () => {
        const model = videoModel({ enabled: false })
        return { model, provider: providerFor(model) }
      },
    },
    {
      name: 'non-video model',
      create: () => {
        const model = {
          ...videoModel(),
          mediaKind: 'image',
        } as unknown as MediaModelConfig
        return { model, provider: providerFor(model) }
      },
    },
  ])('rejects a catalog $name without reading a credential', async ({ create }) => {
    const { model, provider } = create()
    const { preparer, resolve, getMediaProviderCredential } = fixture({ model, provider })

    await expect(preparer.prepare(videoRun())).rejects.toMatchObject({ code: 'video_generation_catalog_invalid' })
    expect(resolve).not.toHaveBeenCalled()
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'a role that conflicts with reference mode',
      input: () => canonicalInput([{ ...assetReference('image', 0), role: 'first_frame' }]),
      configuration: canonicalConfiguration(),
    },
    {
      name: 'a non-canonical reference order',
      input: () => canonicalInput([{ ...assetReference('image', 0), order: 1 }]),
      configuration: canonicalConfiguration(),
    },
    {
      name: 'reference media under text-only mode',
      input: () => canonicalInput([assetReference('image', 0)]),
      configuration: canonicalConfiguration({ generationMode: 'text_only' }),
    },
    {
      name: 'audio-only reference mode',
      input: () => canonicalInput([assetReference('audio', 0)]),
      configuration: canonicalConfiguration(),
    },
  ])('rejects $name before any mutable resolver or credential access', async ({ input, configuration }) => {
    const { preparer, resolveMediaModel, resolve, getMediaProviderCredential } = fixture()

    await expect(preparer.prepare(videoRun(input(), configuration))).rejects.toMatchObject({
      code: 'video_generation_snapshot_invalid',
    })
    expect(resolveMediaModel).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
  })

  it.each([
    {
      name: 'an asset with a different identity',
      reference: assetReference('image', 0),
      resolved: (reference: CanonicalVideoGenerationReference) => ({
        ...resolvedFor(reference),
        assetId: 'asset-substitution',
      }),
    },
    {
      name: 'an asset with changed content identity',
      reference: assetReference('image', 0),
      resolved: (reference: CanonicalVideoGenerationReference) => ({
        ...resolvedFor(reference),
        contentIdentity: contentIdentity('changed'),
      }),
    },
    {
      name: 'an unavailable asset',
      reference: assetReference('image', 0),
      resolved: (reference: CanonicalVideoGenerationReference) => ({
        ...resolvedFor(reference),
        availability: 'missing' as const,
      }),
    },
    {
      name: 'a generated artifact from another workflow',
      reference: artifactReference(),
      resolved: (reference: CanonicalVideoGenerationReference) => ({
        ...resolvedFor(reference),
        workflowId: 'other-workflow',
      }),
    },
    {
      name: 'a generated artifact with a different source run',
      reference: artifactReference(),
      resolved: (reference: CanonicalVideoGenerationReference) => ({
        ...resolvedFor(reference),
        runId: 'other-run',
      }),
    },
    {
      name: 'a generated artifact without a source node identity',
      reference: artifactReference(),
      resolved: (reference: CanonicalVideoGenerationReference) => ({
        ...resolvedFor(reference),
        nodeId: '',
      }),
    },
    {
      name: 'a generated artifact with the wrong media kind',
      reference: artifactReference(),
      resolved: (reference: CanonicalVideoGenerationReference) => ({
        ...resolvedFor(reference),
        mediaKind: 'image' as const,
      }),
    },
  ])('rejects $name after stable re-resolution and before credential access', async ({ reference, resolved }) => {
    const { preparer, getMediaProviderCredential } = fixture({
      resolveReference: async ({ reference: candidate }) => resolved(candidate) as ResolvedVideoGenerationReference,
    })

    await expect(preparer.prepare(videoRun(canonicalInput([reference])))).rejects.toMatchObject({
      code: 'video_generation_input_invalid',
    })
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
  })

  it.each([
    'file:///C:/private/reference.png',
    'hoodmagic-image://artifact/private-image',
    'hoodmagic-media://artifact/private-media',
    'C:\\Users\\private\\reference.mp4',
    '\\\\server\\share\\reference.mp4',
    'javascript:alert(1)',
    'https://user:password@media.example.test/reference.mp4',
    'https://media.example.test/reference.mp4#fragment',
    'https://127.0.0.1/reference.mp4',
    'https://[::1]/reference.mp4',
    'https://[::]/reference.mp4',
    'https://[::ffff:127.0.0.1]/reference.mp4',
    'https://[::ffff:10.0.0.1]/reference.mp4',
    'https://[fc00::1]/reference.mp4',
    'https://[fe80::1]/reference.mp4',
    'https://[ff00::1]/reference.mp4',
  ])('never sends unsafe transport %s to a provider', async (url) => {
    const { preparer, getMediaProviderCredential } = fixture({
      resolveReference: async ({ reference }) => ({ ...resolvedFor(reference), url }),
    })

    await expect(preparer.prepare(videoRun())).rejects.toMatchObject({ code: 'video_generation_transport_invalid' })
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
  })

  describe.each([
    'doubao-seedance-2-0-260128',
    'doubao-seedance-2-0-fast-260128',
    'doubao-seedance-2-0-mini-260615',
  ])('official Ark registered-resource boundary: %s', (modelId) => {
    const officialFixture = (resolveReference?: VideoGenerationReferenceResolver['resolve']) => {
      const model = videoModel({ upstreamModel: modelId })
      return fixture({
        model,
        provider: providerFor(model, { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' }),
        adapterId: 'volcengine.seedance',
        endpointSchemaId: 'endpoint.volcengine-ark.v1',
        capabilitySchemaId: 'capability.volcengine.seedance.v1',
        capabilityValues: getReviewedVideoModelCapabilities(modelId)!,
        ...(resolveReference ? { resolveReference } : {}),
      })
    }

    it('rejects a raw asset URI even when local reference identity and availability match', async () => {
      const active = officialFixture(async ({ reference }) => ({
        ...resolvedFor(reference),
        url: 'asset://synthetic-unverified-portrait',
      }))
      const run = videoRun(canonicalInput(), canonicalConfiguration({ modelId }))
      const before = JSON.stringify(run)

      await expect(active.preparer.prepare(run)).rejects.toMatchObject({
        code: 'video_generation_transport_invalid',
      })

      expect(active.resolve).toHaveBeenCalledOnce()
      expect(active.getMediaProviderCredential).not.toHaveBeenCalled()
      expect(JSON.stringify(run)).toBe(before)
      expect(JSON.stringify(run)).not.toContain('asset://synthetic-unverified-portrait')
    })

    it('does not promote a provider-resource-shaped claim to official Ark authority', async () => {
      const active = officialFixture()
      const run = videoRun(
        canonicalInput([]),
        canonicalConfiguration({
          modelId,
          providerResources: [{
            kind: 'provider_resource',
            receiptId: 'synthetic-unverified-portrait',
            scope: 'a'.repeat(64),
            version: 'b'.repeat(64),
            mediaKind: 'image',
          }],
        }),
      )
      const before = JSON.stringify(run)

      await expect(active.preparer.prepare(run)).rejects.toMatchObject({
        code: 'model_protocol_retired',
      })

      expect(active.resolve).not.toHaveBeenCalled()
      expect(active.getMediaProviderCredential).not.toHaveBeenCalled()
      expect(JSON.stringify(run)).toBe(before)
    })
  })

  it('accepts a public IPv6 literal transport', async () => {
    const url = 'https://[2606:4700:4700::1111]/reference.mp4'
    const { preparer, getMediaProviderCredential } = fixture({
      resolveReference: async ({ reference }) => ({ ...resolvedFor(reference), url }),
    })

    const prepared = await preparer.prepare(videoRun())

    expect(prepared.request.content).toContainEqual({
      type: 'image_url',
      image_url: { url },
      role: 'reference_image',
      assetType: 'Image',
    })
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
  })

  it('ignores graph resolvedUrl and uses only the freshly resolved stable transport', async () => {
    const owner = {
      ...videoRun(),
      graphSnapshot: {
        references: [
          {
            resolvedUrl: 'file:///C:/private/attacker-controlled-video.mp4',
            assetId: 'asset-image',
          },
        ],
      },
    }
    const { preparer } = fixture()

    const prepared = await preparer.prepare(owner)

    expect(JSON.stringify(prepared.request)).not.toContain('attacker-controlled-video')
  })

  it('fails the final capability validation instead of silently changing the durable controls', async () => {
    const model = videoModel({
      capabilities: {
        ...videoModel().capabilities,
        supportsAudio: false,
      },
    })
    const { preparer } = fixture({ model, provider: providerFor(model) })

    await expect(
      preparer.prepare(videoRun(canonicalInput(), canonicalConfiguration({ generateAudio: true }))),
    ).rejects.toMatchObject({ code: 'video_generation_request_invalid' })
  })

  it('preserves web search in reference mode when the model supports it', async () => {
    const { preparer, resolve, getMediaProviderCredential } = fixture({
      capabilityValues: { ...fastCapabilityValues, supportsWatermark: true },
    })

    await expect(
      preparer.prepare(videoRun(canonicalInput(), canonicalConfiguration({ enableWebSearch: true }))),
    ).resolves.toMatchObject({ request: { mode: 'reference', tools: [{ type: 'web_search' }] } })
    expect(resolve).toHaveBeenCalled()
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
  })

  it('prepares a contract-valid text-only Fast request with every reviewed Main control', async () => {
    const { preparer, resolve, getMediaProviderCredential } = fixture({
      capabilityValues: { ...fastCapabilityValues, supportsWatermark: true },
    })
    const owner = videoRun(
      canonicalInput([]),
      canonicalConfiguration({
        resolution: '480p',
        ratio: '3:4',
        duration: -1,
        generateAudio: true,
        enableWebSearch: true,
        watermark: true,
        returnLastFrame: true,
        generationMode: 'text_only',
      }),
    )

    await expect(preparer.prepare(owner)).resolves.toMatchObject({
      request: {
        provider: 'volcengine',
        modelConfigId: MODEL_CONFIG_ID,
        model: MODEL_ID,
        mode: 'text_only',
        content: [{ type: 'text', text: 'Animate the immutable V2 references.' }],
        resolution: '480p',
        ratio: '3:4',
        duration: -1,
        generateAudio: true,
        watermark: true,
        returnLastFrame: true,
        tools: [{ type: 'web_search' }],
      },
    })
    expect(resolve).not.toHaveBeenCalled()
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
  })

  it('accepts and serializes the reviewed MiniMax H3 768p request without a 720p fallback', async () => {
    const model = videoModel({
      upstreamModel: 'MiniMax-H3',
    })
    const { preparer } = fixture({
      model,
      adapterId: 'minimax.h3',
      endpointSchemaId: 'endpoint.minimax-h3.v1',
      capabilitySchemaId: 'capability.minimax.h3.v1',
      capabilityValues: {
        supportedResolutions: ['768p', '2k'],
        supportedRatios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        durationMin: 4,
        durationMax: 15,
        supportsAudio: false,
        supportsWebSearch: false,
        supportsLastFrame: false,
        supportsOmniReference: true,
        supportsFirstFrame: true,
        supportsFirstLastFrame: true,
      },
    })

    const prepared = await preparer.prepare(
      videoRun(
        canonicalInput([]),
        canonicalConfiguration({
          modelId: 'MiniMax-H3',
          resolution: '768p',
          ratio: '16:9',
          duration: 4,
          generationMode: 'text_only',
        }),
      ),
    )

    expect(prepared.request).toMatchObject({ model: 'MiniMax-H3', resolution: '768p', ratio: '16:9', duration: 4 })
    expect(JSON.parse(JSON.stringify(prepared.request))).toMatchObject({ resolution: '768p' })
  })

  it.each([
    {
      name: 'a disabled first-frame mode',
      input: () => canonicalInput([{ ...assetReference('image', 0), role: 'first_frame' }]),
      configuration: canonicalConfiguration({ generationMode: 'first_frame' }),
      capabilityValues: { supportsFirstFrame: false },
    },
    {
      name: '1080p for Fast',
      input: () => canonicalInput(),
      configuration: canonicalConfiguration({ resolution: '1080p' }),
      capabilityValues: { ...fastCapabilityValues, supportsWatermark: true },
    },
    {
      name: 'a three-second Fast request',
      input: () => canonicalInput(),
      configuration: canonicalConfiguration({ duration: 3 }),
      capabilityValues: { ...fastCapabilityValues, supportsWatermark: true },
    },
    {
      name: 'a sixteen-second Fast request',
      input: () => canonicalInput(),
      configuration: canonicalConfiguration({ duration: 16 }),
      capabilityValues: { ...fastCapabilityValues, supportsWatermark: true },
    },
  ])('rejects $name with a stable Main-only capability reason', async ({ input, configuration, capabilityValues }) => {
    const { preparer } = fixture({ capabilityValues })

    await expect(preparer.prepare(videoRun(input(), configuration))).rejects.toMatchObject({
      code: 'video_generation_request_invalid',
    })
  })

  it('supports a uniform no-op discard without retaining request transports', async () => {
    const { preparer } = fixture()
    const prepared = await preparer.prepare(videoRun())

    await expect(preparer.discard(prepared)).resolves.toBeUndefined()
  })
})
it('carries the persisted optional Canvas seed into the final request only when supported', async () => {
  const upstreamModel = 'doubao-seedance-1-5-Pro-251215'
  const capabilities = { supportedResolutions: ['720p'], supportedRatios: ['16:9'], durationMin: 4, durationMax: 12, allowSmartDuration: false, supportsAudio: true, supportsWebSearch: false, supportsLastFrame: true, supportsOmniReference: false, supportsFirstFrame: true, supportsFirstLastFrame: true, supportsSeed: true }
  const allowed = fixture({ model: videoModel({ upstreamModel }), capabilityValues: capabilities })
  const run = videoRun(canonicalInput([]), canonicalConfiguration({ modelId: upstreamModel, generationMode: 'text_only', seed: 42 }))
  await expect(allowed.preparer.prepare(run)).resolves.toMatchObject({ request: { seed: 42 } })
  const denied = fixture({ model: videoModel({ upstreamModel }), capabilityValues: { ...capabilities, supportsSeed: false } })
  await expect(denied.preparer.prepare(run)).rejects.toMatchObject({ code: 'video_generation_request_invalid' })
})

// These cases enter the Main snapshot preparer before invoking the production native transport.
import {
  createBailianWanVideoProvider,
  createMiniMaxH3VideoProvider,
  createVolcengineSeedanceProvider,
} from '@hoodmagic/provider-adapters'
import {
  getReviewedVideoModelCapabilities,
  type ProviderHttpClient,
  type ProviderHttpRequest,
  type VideoGenerationMode,
} from '@hoodmagic/video-core'

const reviewedModels = [
  'doubao-seedance-2-0-260128',
  'doubao-seedance-2-0-fast-260128',
  'doubao-seedance-2-0-mini-260615',
  'doubao-seedance-2-5-260628',
  'MiniMax-H3',
  'MiniMax-H3-Max',
  'wan3.0-video',
  'wan3.0-video-prime',
]
describe('reviewed video semantic selection to native HTTP', () => {
  it.each(
    reviewedModels.flatMap((model) =>
      (
        [
          'text_only',
          'first_frame',
          'first_last_frame',
          ...(model === 'MiniMax-H3-Max' ? [] : ['reference']),
        ] as VideoGenerationMode[]
      ).map((mode) => ({ model, mode })),
    ),
  )('$model / $mode preserves Main intent and native request', async ({ model, mode }) => {
    const minimax = model.startsWith('MiniMax'),
      wan = model.startsWith('wan3.'),
      sd25 = model.includes('2-5')
    const values = getReviewedVideoModelCapabilities(model)!
    const references = mode === 'text_only' ? [] : [assetReference('image', 0)]
    if (mode === 'first_frame') references[0] = { ...references[0]!, role: 'first_frame' }
    if (mode === 'first_last_frame') {
      references[0] = { ...references[0]!, role: 'first_frame' }
      const secondFrame = assetReference('image', 1)
      if (secondFrame.kind !== 'asset') throw new Error('Expected asset fixture')
      references.push({ ...secondFrame, assetId: 'second-frame', role: 'last_frame' })
    }
    const ratio = (minimax || sd25) && mode.startsWith('first_') ? 'adaptive' : '3:4'
    const duration = wan || sd25 ? 30 : 5
    const resolution = minimax ? (model.endsWith('-Max') ? '480p' : '2k') : '720p'
    const adapterId = minimax ? 'minimax.h3' : wan ? 'bailian.wan' : 'volcengine.seedance'
    const provider = providerFor(videoModel({ upstreamModel: model }), {
      baseUrl: minimax
        ? 'https://api.minimax.cn/v1'
        : wan
          ? 'https://workspace.cn-beijing.maas.aliyuncs.com'
          : 'https://ark.cn-beijing.volces.com/api/v3',
    })
    const f = fixture({
      model: videoModel({ upstreamModel: model }),
      provider,
      adapterId,
      endpointSchemaId: minimax
        ? 'endpoint.minimax-h3.v1'
        : wan
          ? 'endpoint.bailian-wan.v1'
          : 'endpoint.volcengine-ark.v1',
      capabilitySchemaId: `capability.${adapterId}.v1`,
      capabilityValues: values,
      resolveReference: async ({ reference }) => ({
        ...resolvedFor(reference),
        mediaFacts: { mimeType: 'image/png', sizeBytes: 1024, width: 768, height: 768 },
      }),
    })
    const run = videoRun(
      canonicalInput(references, { prompt: 'Ordinary 图片1 is preserved.' }),
      canonicalConfiguration({ modelId: model, generationMode: mode, ratio, duration, resolution }),
    )
    const prepared = await f.preparer.prepare(run)
    const requests: ProviderHttpRequest[] = []
    const client: ProviderHttpClient = {
      async request(request) {
        requests.push(request)
        const response = minimax
          ? { task_id: 'accepted-1' }
          : wan
            ? { output: { task_id: 'accepted-1', task_status: 'PENDING' } }
            : { id: 'accepted-1' }
        return {
          status: 200,
          headers: {},
          elapsedMs: 0,
          correlationId: request.correlationId,
          body: new TextEncoder().encode(JSON.stringify(response)),
        }
      },
    }
    const adapter = minimax
      ? createMiniMaxH3VideoProvider(undefined, { httpClient: client })
      : wan
        ? createBailianWanVideoProvider(client)
        : createVolcengineSeedanceProvider(undefined, { httpClient: client })
    const task = await adapter.createTask(prepared.request, prepared.binding.config)
    expect(task.providerTaskId).toBe('accepted-1')
    expect(requests).toHaveLength(1)
    const sent = requests[0]!,
      body = JSON.parse(sent.body as string)
    expect(sent.url.pathname).toBe(
      minimax
        ? '/v2/video_generation'
        : wan
          ? '/api/v1/services/aigc/video-generation/video-synthesis'
          : '/api/v3/contents/generations/tasks',
    )
    expect(body.model).toBe(model)
    expect(wan ? body.parameters : body).toMatchObject({
      ratio,
      duration,
      resolution: minimax || wan ? resolution.toUpperCase() : resolution,
    })
    if (wan) {
      expect(sent.headers?.['X-DashScope-Async']).toBe('enable')
      expect(body.input.prompt).toBe('Ordinary 图片1 is preserved.')
      expect(body.input.media?.map((item: { type: string }) => item.type) ?? []).toEqual(
        references.map((item) => item.role),
      )
    } else {
      expect(
        body.content
          .filter((item: { type: string }) => item.type !== 'text')
          .map((item: { role: string }) => item.role),
      ).toEqual(references.map((item) => item.role))
      if (minimax) expect(body).not.toHaveProperty('generate_audio')
    }
    expect(Object.isFrozen(prepared.request)).toBe(true)
    expect(prepared.binding.config.defaultModel).toBe(model)
  })
})

import { validateVideoGenerationRequest } from '@hoodmagic/video-core'

describe('native-video unsupported semantic selections', () => {
  it('accepts the reviewed H3-Max reference mode within its exact media budget', () => {
    expect(
      validateVideoGenerationRequest({
        model: 'MiniMax-H3-Max',
        prompt: 'test',
        mode: 'reference',
        resolution: '768p',
        ratio: '3:4',
        duration: 5,
        generateAudio: false,
        content: [
          { type: 'text', text: 'test' },
          { type: 'image_url', image_url: { url: 'https://media.test/a.png' }, role: 'reference_image' },
        ],
      }).ok,
    ).toBe(true)
  })

  it.each([
    ['doubao-seedance-2-0-fast-260128', { resolution: '1080p' }],
    ['doubao-seedance-2-0-mini-260615', { resolution: '4k' }],
    [
      'MiniMax-H3-Max',
      {
        mode: 'reference',
        content: [
          { type: 'text', text: 'test' },
          ...Array.from({ length: 10 }, (_, index) => ({
            type: 'image_url',
            image_url: { url: `https://media.test/${index}.png` },
            role: 'reference_image',
          })),
        ],
      },
    ],
    ['MiniMax-H3', { ratio: 'adaptive' }],
    ['MiniMax-H3', { generateAudio: true }],
    ['wan3.0-video', { ratio: '21:9' }],
    ['wan3.0-video-prime', { returnLastFrame: true }],
  ])('%s rejects incompatible intent', (model, invalid) => {
    expect(
      validateVideoGenerationRequest({
        model: model as string,
        prompt: 'test',
        content: [{ type: 'text', text: 'test' }],
        mode: 'text_only',
        resolution: (model as string).startsWith('MiniMax') ? '768p' : '720p',
        ratio: '3:4',
        duration: 5,
        generateAudio: false,
        ...(invalid as object),
      }).ok,
    ).toBe(false)
  })
})

describe('advanced video operation snapshots to native HTTP', () => {
  it('rejects a primary video duplicated under a different asset identity before any reference promotion', async () => {
    const model = 'doubao-seedance-2-5-260628'
    const primary = assetReference('video', 0)
    const duplicate = { ...primary, assetId: 'same-bytes-another-id', order: 1 } as CanonicalVideoGenerationReference
    const f = fixture({
      model: videoModel({ upstreamModel: model }),
      adapterId: 'volcengine.seedance',
      endpointSchemaId: 'endpoint.volcengine-ark.v1',
      capabilityValues: getReviewedVideoModelCapabilities(model)!,
      resolveReference: async ({ reference }) => ({
        ...resolvedFor(reference),
        mediaFacts: {
          mimeType: 'video/mp4',
          sizeBytes: 1024,
          width: 1280,
          height: 720,
          framesPerSecond: 24,
          codec: 'avc1',
          durationSeconds: 5,
        },
      }),
    })
    const run = videoRun(
      canonicalInput([primary, duplicate]),
      canonicalConfiguration({
        modelId: model,
        generationMode: 'edit',
        ratio: 'adaptive',
        duration: -1,
        primarySource: { kind: 'asset', assetId: 'asset-video' },
      }),
    )
    await expect(f.preparer.prepare(run)).rejects.toMatchObject({ code: 'video_generation_input_invalid' })
    expect(f.resolve).not.toHaveBeenCalled()
  })
  it.each(
    ['doubao-seedance-2-5-260628', 'wan3.0-video', 'wan3.0-video-prime'].flatMap((model) =>
      (['edit', 'extend'] as const).flatMap((mode) =>
        (mode === 'extend' ? [4, 15, -1] : [5]).map((duration) => ({ model, mode, duration })),
      ),
    ),
  )(
    '$model $mode duration=$duration preserves source identity, intent and native semantics',
    async ({ model, mode, duration }) => {
      const wan = model.startsWith('wan')
      const source = assetReference('video', 0)
      const values = getReviewedVideoModelCapabilities(model)!
      const f = fixture({
        model: videoModel({ upstreamModel: model }),
        provider: providerFor(videoModel({ upstreamModel: model }), {
          baseUrl: wan ? 'https://workspace.cn-beijing.maas.aliyuncs.com' : 'https://ark.cn-beijing.volces.com',
        }),
        adapterId: wan ? 'bailian.wan' : 'volcengine.seedance',
        endpointSchemaId: wan ? 'endpoint.bailian-wan.v1' : 'endpoint.volcengine-ark.v1',
        capabilityValues: values,
        resolveReference: async ({ reference }) => ({
          ...resolvedFor(reference),
          mediaFacts: {
            mimeType: 'video/mp4',
            sizeBytes: 1024,
            width: 1280,
            height: 720,
            framesPerSecond: 24,
            codec: 'avc1',
            durationSeconds: 10,
          },
        }),
      })
      const run = videoRun(
        canonicalInput([source], { prompt: '保留普通图片1文字，日落变成清晨。' }),
        canonicalConfiguration({
          modelId: model,
          generationMode: mode,
          ratio: 'adaptive',
          duration: !wan && mode === 'edit' ? -1 : duration,
          outputFormat: wan ? 'mp4' : 'mov',
          primarySource: { kind: 'asset', assetId: 'asset-video' },
          ...(mode === 'extend' ? { extendDirection: 'forward' } : { editRange: { startSeconds: 1, endSeconds: 4 } }),
        }),
      )
      const prepared = await f.preparer.prepare(run)
      expect(prepared.request.prompt).toBe('保留普通图片1文字，日落变成清晨。')
      expect(prepared.request.content[0]).toMatchObject({
        text: expect.stringContaining(`${mode === 'edit' ? '编辑' : '向后延长'}主源${wan ? '' : '@'}视频1`),
      })
      const requests: ProviderHttpRequest[] = []
      const client: ProviderHttpClient = {
        async request(r) {
          requests.push(r)
          return {
            status: 200,
            headers: {},
            elapsedMs: 0,
            correlationId: r.correlationId,
            body: new TextEncoder().encode(
              JSON.stringify(
                wan ? { output: { task_id: 'advanced-1', task_status: 'PENDING' } } : { id: 'advanced-1' },
              ),
            ),
          }
        },
      }
      const adapter = wan
        ? createBailianWanVideoProvider(client)
        : createVolcengineSeedanceProvider(undefined, { httpClient: client })
      await adapter.createTask(prepared.request, prepared.binding.config)
      const body = JSON.parse(requests[0]!.body as string)
      if (wan) {
        expect(body).not.toHaveProperty('omni_reference_task_type')
        expect(body.parameters).not.toHaveProperty('prompt_extend')
        expect(body.input.media[0].type).toBe('reference_video')
        expect(body.parameters.duration).toBe(duration)
        expect(body.input.prompt).toContain(mode === 'extend' ? '向后延长主源视频1' : '编辑主源视频1')
      } else
        expect(body).toMatchObject({
          omni_reference_task_type: mode,
          output_format: 'mov',
          ratio: 'adaptive',
          duration: mode === 'edit' ? -1 : duration,
        })
      expect(body).not.toHaveProperty('primarySource')
      expect(requests).toHaveLength(1)
    },
  )
})

describe('Wan attachment-only Main preparation to native HTTP', () => {
  it.each(['web_link', 'document_asset'] as const)(
    '%s is resolved by Main into native media without fake image references',
    async (kind) => {
      const model = 'wan3.0-video',
        attachment =
          kind === 'web_link' ? { kind, url: 'https://public.example.test/article' } : { kind, assetId: 'document-one' }
      const f = fixture({
        model: videoModel({ upstreamModel: model }),
        provider: providerFor(videoModel({ upstreamModel: model }), {
          baseUrl: 'https://workspace.cn-beijing.maas.aliyuncs.com',
        }),
        adapterId: 'bailian.wan',
        endpointSchemaId: 'endpoint.bailian-wan.v1',
        capabilityValues: getReviewedVideoModelCapabilities(model)!,
        resolveAttachments: async (input) => {
          expect(input).toMatchObject({
            modelConfigId: MODEL_CONFIG_ID,
            providerConnectionId: 'video-connection-v5',
            attachments: [attachment],
          })
          return [
            {
              type: kind === 'web_link' ? 'link' : 'file',
              url:
                kind === 'web_link'
                  ? 'https://public.example.test/article'
                  : 'https://storage.example.test/document.pdf',
            },
          ]
        },
      })
      const run = videoRun(
        canonicalInput([], { prompt: 'Create a visual summary.' }),
        canonicalConfiguration({ modelId: model, generationMode: 'reference', attachments: [attachment] }),
      )
      const prepared = await f.preparer.prepare(run)
      const requests: ProviderHttpRequest[] = []
      const client: ProviderHttpClient = {
        async request(r) {
          requests.push(r)
          return {
            status: 200,
            headers: {},
            elapsedMs: 0,
            correlationId: r.correlationId,
            body: new TextEncoder().encode(
              JSON.stringify({ output: { task_id: 'file-task', task_status: 'PENDING' } }),
            ),
          }
        },
      }
      await createBailianWanVideoProvider(client).createTask(prepared.request, prepared.binding.config)
      const body = JSON.parse(requests[0]!.body as string)
      expect(body.input.media).toEqual([
        {
          type: kind === 'web_link' ? 'link' : 'file',
          url:
            kind === 'web_link' ? 'https://public.example.test/article' : 'https://storage.example.test/document.pdf',
        },
      ])
      expect(body).not.toHaveProperty('attachments')
      expect(body).not.toHaveProperty('primarySource')
    },
  )
})

describe('annotation image references through Canvas native preparation', () => {
  it('compiles mixed direct/edge and frame mentions through the graph and final deduplicated native HTTP body', async () => {
    const f = setup()
    const ordinary = assetReference('image', 1)
    if (ordinary.kind !== 'asset') throw Error('Expected asset fixture')
    const frames = [
      {
        ...frame,
        entryId: 'same-pixels',
        contentHash: ordinary.contentHash,
        assetId: `video-annotation-${ordinary.contentHash}`,
        description: 'obsolete same',
      },
      {
        ...frame,
        entryId: 'different',
        frameId: 'different-frame',
        timestamp: 2.50001,
        description: 'obsolete different',
      },
    ]
    f.resolveAnnotation.mockResolvedValueOnce({ frames })
    const annotationPrompt = {
      schemaVersion: 1 as const,
      bindings: frames.map((item) => ({
        bindingId: `annotation-${item.entryId}`,
        entryId: item.entryId,
        frameId: item.frameId,
        sourceRevision: ref.sourceRevision,
        timestamp: item.timestamp,
      })),
    }
    const prompt = `普通 ${encodeWorkflowMaterialMention('edge:ordinary-edge')}，后帧 {{hoodmagic:material-ref:annotation-different}}，前帧 {{hoodmagic:material-ref:annotation-same-pixels}}，原视频 ${encodeWorkflowMaterialMention('direct:video-node-v2')}。`
    const workflow: WorkflowDocument = {
      id: 'workflow-video-v2',
      projectId: 'canvas',
      name: 'Unified request',
      version: 1,
      revision: 5,
      viewport: { x: 0, y: 0, zoom: 1 },
      createdAt: '2026-10-12T00:00:00.000Z',
      updatedAt: '2026-10-12T00:00:00.000Z',
      nodes: [
        {
          id: 'ordinary-node',
          type: 'image_asset',
          position: { x: 0, y: 0 },
          data: {
            assetId: ordinary.assetId,
            assetUrl: 'asset://ordinary',
            name: 'Ordinary',
            status: 'Active',
            namespace: 'hoodmagic',
          },
        },
        {
          id: 'video-node-v2',
          type: 'video_generation',
          position: { x: 1, y: 0 },
          data: {
            label: 'Video editor',
            functionMode: 'video_editor',
            generationMode: 'edit',
            model: model,
            provider: 'volcengine',
            modelConfigId: MODEL_CONFIG_ID,
            prompt,
            primarySource: { kind: 'asset', assetId: 'asset-video' },
            annotationDocument: ref,
            annotationPrompt,
            resolution: '720p',
            ratio: 'adaptive',
            duration: -1,
            generateAudio: false,
            enableWebSearch: false,
            watermark: false,
            returnLastFrame: false,
            sourceAsset: {
              assetId: 'asset-video',
              assetUrl: 'asset://video',
              name: 'Source',
              status: 'Active',
              namespace: 'hoodmagic',
            },
          },
        },
      ],
      edges: [
        {
          id: 'ordinary-edge',
          sourceNodeId: 'ordinary-node',
          sourceHandle: 'image',
          targetNodeId: 'video-node-v2',
          targetHandle: 'referenceImages',
          order: 0,
        },
      ],
    }
    const capability: CanvasCatalogModelCapability = {
      providerId: PROVIDER_ID,
      modelId: model,
      modelConfigId: MODEL_CONFIG_ID,
      outputMediaKind: 'video',
      acceptedInputMediaKinds: ['image', 'video', 'audio'],
      annotationEditing: true,
      promptMaterialMentionDialect: 'seedance_at_material',
    }
    const graph = compileCanvasGraphGenerationInput({
      workflow,
      targetNodeId: 'video-node-v2',
      catalog: () => capability,
      selections: {},
      candidates: {},
      artifacts: {},
      assetMediaKinds: { [ordinary.assetId]: 'image', 'asset-video': 'video' },
      staticAssetContentIdentities: {
        [ordinary.assetId]: ordinary.contentIdentity,
        'asset-video': assetReference('video', 0).contentIdentity,
      },
    })
    if (!graph.ok) throw Error(JSON.stringify(graph.diagnostics))
    const command = createMainAuthoredVideoGenerationCommand(
      { commandId: 'mixed-mentions', workflowId: workflow.id, nodeId: 'video-node-v2', expectedNodeRevision: 5 },
      graph.snapshot,
      capability,
    )
    expect(command).toBeDefined()
    const run = videoRun(command!.command.inputSnapshot, command!.command.configurationSnapshot)
    const prepared = await f.preparer.prepare(run)
    const requests: ProviderHttpRequest[] = []
    const client: ProviderHttpClient = {
      async request(request) {
        requests.push(request)
        return {
          status: 200,
          headers: {},
          elapsedMs: 0,
          correlationId: request.correlationId,
          body: new TextEncoder().encode('{"id":"mixed-mentions","status":"queued"}'),
        }
      },
    }
    await createVolcengineSeedanceProvider(undefined, { httpClient: client }).createTask(
      prepared.request,
      prepared.binding.config,
    )
    const body = JSON.parse(requests[0]!.body as string)
    const images = body.content.filter((item: { type: string }) => item.type === 'image_url')
    expect(images).toHaveLength(2)
    expect(images.map((item: { image_url: { url: string } }) => item.image_url.url)).toEqual([
      `https://media.test/${ordinary.assetId}`,
      `https://media.test/${frame.assetId}`,
    ])
    expect(body.content[0].text).toContain(
      '普通 @图片1，后帧 @图片2 对应主源@视频1第 2.50001 秒，前帧 @图片1 对应主源@视频1第 1.250 秒，原视频 @视频1。',
    )
    expect(body.content[0].text).not.toMatch(/hoodmagic:|obsolete/u)
    expect(body).not.toHaveProperty('annotationPrompt')
    expect(body).not.toHaveProperty('annotationDocument')
  })
  it('submits the unified authored order and deduplicated final image mapping while excluding deleted bindings', async () => {
    const f = setup()
    const ordinary = assetReference('image', 1)
    const frames = [
      {
        ...frame,
        entryId: 'first',
        contentHash: ordinary.contentHash,
        assetId: `video-annotation-${ordinary.contentHash}`,
        description: 'old-first',
      },
      { ...frame, entryId: 'second', frameId: 'second-frame', timestamp: 2.5, description: 'old-second' },
      {
        ...frame,
        entryId: 'deleted',
        frameId: 'deleted-frame',
        timestamp: 3,
        contentHash: 'e'.repeat(64),
        assetId: `video-annotation-${'e'.repeat(64)}`,
        description: 'old-deleted',
      },
    ]
    f.resolveAnnotation.mockResolvedValueOnce({ frames })
    const annotationPrompt = {
      schemaVersion: 1,
      bindings: frames.map((item) => ({
        bindingId: `annotation-${item.entryId}`,
        entryId: item.entryId,
        frameId: item.frameId,
        sourceRevision: ref.sourceRevision,
        timestamp: item.timestamp,
      })),
    }
    const prompt =
      'before {{hoodmagic:material-ref:annotation-second}} second, {{hoodmagic:material-ref:annotation-first}} first, {{hoodmagic:material-ref:annotation-second}} again. @图片1 remains.'
    const run = {
      ...f.run,
      inputSnapshot: { ...f.run.inputSnapshot, prompt },
      configurationSnapshot: { ...f.run.configurationSnapshot, annotationPrompt },
    }
    const prepared = await f.preparer.prepare(run)
    expect(prepared.request.content.filter((item) => item.type === 'image_url')).toHaveLength(2)
    expect(f.resolveReference).toHaveBeenCalledTimes(3)
    const text = (prepared.request.content[0] as { text: string }).text
    expect(text).toContain(
      'before @图片2 对应主源@视频1第 2.500 秒 second, @图片1 对应主源@视频1第 1.250 秒 first, @图片2 对应主源@视频1第 2.500 秒 again. @图片1 remains.',
    )
    expect(text).not.toContain('old-')
    expect(
      f.resolveReference.mock.calls.some(([input]) => input.reference.contentHash === frames[2]!.contentHash),
    ).toBe(false)
    expect(prepared.request.annotationPrompt).toEqual(annotationPrompt)
  })
  it('deduplicates ordinary/annotation pixels, preserves all entry/time/description mappings and allows description-only intent', async () => {
    const f = setup()
    const ordinary = assetReference('image', 1)
    f.resolveAnnotation.mockResolvedValueOnce({
      frames: [
        {
          ...frame,
          assetId: `video-annotation-${ordinary.contentHash}`,
          contentHash: ordinary.contentHash,
          entryId: 'one',
          description: '第一帧替换黑狗',
        },
        {
          ...frame,
          assetId: `video-annotation-${ordinary.contentHash}`,
          contentHash: ordinary.contentHash,
          frameId: 'second',
          timestamp: 2.5,
          entryId: 'two',
          description: '第二帧保持背景',
        },
      ],
      editRange: { startSeconds: 1, endSeconds: 4 },
    })
    const run = { ...f.run, inputSnapshot: { ...f.run.inputSnapshot, prompt: '' } }
    const prepared = await f.preparer.prepare(run)
    expect(f.resolveReference).toHaveBeenCalledTimes(2)
    expect(prepared.request.content.filter((item) => item.type === 'image_url')).toHaveLength(1)
    expect(prepared.request.content.filter((item) => item.type === 'video_url')).toHaveLength(1)
    expect(prepared.request.content[0]).toMatchObject({
      text: expect.stringContaining('@图片1 对应主源@视频1第 1.250 秒'),
    })
    expect(prepared.request.content[0]).toMatchObject({
      text: expect.stringContaining('@图片1 对应主源@视频1第 2.500 秒'),
    })
    expect(prepared.request.content[0]).toMatchObject({ text: expect.stringContaining('第一帧替换黑狗') })
    expect(prepared.request.content[0]).toMatchObject({ text: expect.stringContaining('第二帧保持背景') })
    expect(prepared.request.prompt).toBe('')
  })
  it('rejects the full compiled prompt budget before any media resolution', async () => {
    const f = setup()
    const run = { ...f.run, inputSnapshot: { ...f.run.inputSnapshot, prompt: 'x'.repeat(19990) } }
    await expect(f.preparer.prepare(run)).rejects.toMatchObject({ code: 'video_annotation_prompt_too_long' })
    expect(f.resolveReference).not.toHaveBeenCalled()
  })
  it('rejects marks-only empty intent before resolving or uploading even the original video', async () => {
    const f = setup()
    const run = { ...f.run, inputSnapshot: { ...f.run.inputSnapshot, prompt: '  ' } }
    await expect(f.preparer.prepare(run)).rejects.toMatchObject({ code: 'video_annotation_requirement_missing' })
    expect(f.resolveReference).not.toHaveBeenCalled()
  })

  const model = 'doubao-seedance-2-5-260628'
  const ref = { id: 'doc-one', version: 2, sourceRevision: 'revision-one' }
  const frame = {
    assetId: `video-annotation-${'a'.repeat(64)}`,
    contentHash: 'a'.repeat(64),
    timestamp: 1.25,
    frameId: 'frame-one',
  }
  const setup = (imageCount = 1, mode = 'edit', upstreamModel = model) => {
    const resolveAnnotation = vi.fn<NonNullable<VideoGenerationRequestPreparerDependencies['resolveAnnotation']>>(
      async () => ({ frames: [frame], editRange: { startSeconds: 1, endSeconds: 4 } }),
    )
    const resolveReference = vi.fn(async ({ reference }: { reference: CanonicalVideoGenerationReference }) => ({
      ...resolvedFor(reference),
      url: `https://media.test/${reference.kind === 'asset' ? reference.assetId : reference.kind === 'workbench_content' || reference.kind === 'storyboard_cell_content' ? reference.contentId : reference.artifactId}`,
      mediaFacts:
        reference.mediaKind === 'video'
          ? {
              mimeType: 'video/mp4',
              sizeBytes: 1024,
              width: 1280,
              height: 720,
              framesPerSecond: 24,
              codec: 'avc1',
              durationSeconds: 10,
            }
          : { mimeType: 'image/png', sizeBytes: 1024, width: 1280, height: 720 },
    }))
    const f = fixture({
      model: videoModel({ upstreamModel }),
      provider: providerFor(videoModel({ upstreamModel }), { baseUrl: 'https://ark.cn-beijing.volces.com' }),
      adapterId: 'volcengine.seedance',
      endpointSchemaId: 'endpoint.volcengine-ark.v1',
      capabilityValues: getReviewedVideoModelCapabilities(upstreamModel)!,
      resolveAnnotation,
      resolveReference,
    })
    const references = [
      assetReference('video', 0),
      ...Array.from({ length: imageCount }, (_, i) => ({ ...assetReference('image', i + 1), assetId: `aux-${i}` })),
    ]
    const run = videoRun(
      canonicalInput(references, { prompt: '保留自由文本图片1和@图片1。' }),
      canonicalConfiguration({
        modelId: upstreamModel,
        generationMode: mode,
        ratio: 'adaptive',
        duration: mode === 'edit' ? -1 : 5,
        outputFormat: 'mov',
        primarySource: { kind: 'asset', assetId: 'asset-video' },
        annotationDocument: ref,
        editRange: { startSeconds: 1, endSeconds: 4 },
      }),
    )
    return { ...f, run, resolveAnnotation, resolveReference }
  }
  it('appends real derived images and compiles final image/video ordinals without rewriting user text', async () => {
    const f = setup()
    const prepared = await f.preparer.prepare(f.run)
    expect(f.resolveAnnotation).toHaveBeenCalledWith(ref, { kind: 'asset', assetId: 'asset-video' })
    expect(prepared.request.content[0]).toMatchObject({
      text: expect.stringContaining('@图片2 对应主源@视频1第 1.250 秒'),
    })
    expect(prepared.request.prompt).toBe('保留自由文本图片1和@图片1。')
    expect(prepared.request.content[0]).toMatchObject({ text: expect.stringContaining('不应出现在成片中') })
    expect(prepared.request.content[0]).toMatchObject({ text: expect.stringContaining('1–4 秒') })
    expect(prepared.request.annotationDocument).toEqual(ref)
    const requests: ProviderHttpRequest[] = []
    const client: ProviderHttpClient = {
      async request(r) {
        requests.push(r)
        return {
          status: 200,
          headers: {},
          elapsedMs: 0,
          correlationId: r.correlationId,
          body: new TextEncoder().encode('{"id":"annotation-local"}'),
        }
      },
    }
    await createVolcengineSeedanceProvider(undefined, { httpClient: client }).createTask(
      prepared.request,
      prepared.binding.config,
    )
    const body = JSON.parse(requests[0]!.body as string)
    expect(body).toMatchObject({
      omni_reference_task_type: 'edit',
      ratio: 'adaptive',
      duration: -1,
      output_format: 'mov',
    })
    expect(body.content.filter((item: { type: string }) => item.type === 'image_url')).toHaveLength(2)
    expect(body.content[0].text).not.toMatch(/该帧修改要求：|用户要求：/u)
    expect(body.content[0].text).toContain('保留自由文本图片1和@图片1。')
    expect(body).not.toHaveProperty('annotationDocument')
    expect(body).not.toHaveProperty('mask')
  })
  it('checks combined image budget before resolving or uploading any reference', async () => {
    const f = setup(30)
    await expect(f.preparer.prepare(f.run)).rejects.toMatchObject({ code: 'video_generation_request_invalid' })
    expect(f.resolveReference).not.toHaveBeenCalled()
  })
  it.each([
    ['extend', model],
    ['edit', 'doubao-seedance-2-0-260128'],
  ])('rejects annotation for %s / %s before export', async (mode, upstream) => {
    const f = setup(0, mode, upstream)
    await expect(f.preparer.prepare(f.run)).rejects.toBeDefined()
    expect(f.resolveAnnotation).not.toHaveBeenCalled()
  })
})
it('uses a verified local image inline for declared third-party Seedance without changing persisted snapshots', async () => {
  const reference = { ...assetReference('image', 0), role: 'first_frame' as const }
  const modelId = 'doubao-seedance-2-0-fast-260128'
  const owner = videoRun(
    canonicalInput([reference]),
    canonicalConfiguration({ modelId, generationMode: 'first_frame', duration: 4, resolution: '480p' }),
  )
  const before = JSON.stringify(owner)
  const inline = 'data:image/png;base64,aGVsbG8='
  const { preparer, resolveRuntimeBinding } = fixture({
    model: videoModel({ upstreamModel: modelId }),
    adapterId: 'volcengine.seedance',
    capabilityValues: { ...fastCapabilityValues, supportsLastFrame: false },
    resolveReference: async ({ reference }) => ({
      ...resolvedFor(reference),
      url: inline,
      mediaFacts: { mimeType: 'image/png', sizeBytes: 100, width: 512, height: 512 },
    }),
  })
  const original = await resolveRuntimeBinding(MODEL_CONFIG_ID, 'video')
  resolveRuntimeBinding.mockResolvedValue({
    ...original,
    providerDefinitionId: 'third-party-compatible',
    endpointSchemaId: 'endpoint.openai-compatible.v1',
  })
  const prepared = await preparer.prepare(owner)
  expect(prepared.request.content[1]).toMatchObject({ image_url: { url: inline }, role: 'first_frame' })
  expect(JSON.stringify(owner)).toBe(before)
  expect(JSON.stringify(owner)).not.toContain('data:image')
  resolveRuntimeBinding.mockResolvedValue({ ...original, endpointSchemaId: 'endpoint.volcengine-ark.v1' })
  await expect(preparer.prepare(owner)).rejects.toMatchObject({ code: 'video_generation_transport_invalid' })
})

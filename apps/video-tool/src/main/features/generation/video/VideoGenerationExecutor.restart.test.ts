import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAcceptedGenerationRun, type GenerationArtifact, type GenerationRun } from '@hoodmagic/generation-core'
import type { VideoGenerationRequest, VideoProviderConfig, VideoRatio, VideoResolution } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { SqliteGenerationRepository } from '../sqlite/SqliteGenerationRepository'
import type { VideoArtifactMaterializer } from './VideoArtifactMaterializer'
import { VideoBoundTaskPreparer, type VideoBoundTaskPreparerDependencies } from './VideoBoundTaskPreparer'
import { VideoGenerationExecutor } from './VideoGenerationExecutor'
import { VideoGenerationRequestPreparer } from './VideoGenerationRequestPreparer'
import type {
  VideoProviderGateway,
  VideoProviderGatewayBinding,
  VideoProviderGatewayTask,
} from './VideoProviderGateway'
import { encodeVideoProviderTaskRoutingSnapshot } from './VideoProviderTaskRoutingSnapshot'

const now = '2026-07-31T00:00:00.000Z'
const directories: string[] = []
const repositories: SqliteGenerationRepository[] = []

afterEach(async () => {
  await Promise.all(repositories.splice(0).map((repository) => repository.close()))
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const contentIdentity = (value: string): string => `sha256:${createHash('sha256').update(value).digest('hex')}`

const providerConfig: VideoProviderConfig & Readonly<{ provider: 'volcengine' }> = Object.freeze({
  provider: 'volcengine',
  baseUrl: 'https://submit-time.example.test/v1',
  apiKey: 'test-video-restart-credential',
  defaultModel: 'doubao-seedance-2-0-260128',
  defaultResolution: '720p',
  defaultRatio: '16:9',
  defaultDuration: 4,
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
      durationMin: 4,
      durationMax: 12,
      allowSmartDuration: true,
    }),
  ],
})

const gatewayBinding: VideoProviderGatewayBinding = Object.freeze({
  provider: 'volcengine',
  accountScope: 'provider-connection-1',
  providerProfileId: 'provider-profile-1',
  modelConfigId: 'video-model-config-1',
  adapterId: 'volcengine.seedance',
  contractVersion: 1,
  contract: 'third-party.volcengine.v1',
  config: providerConfig,
})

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
      image_url: Object.freeze({ url: 'https://input.example.test/frame.png?signature=submit-only' }),
      role: 'first_frame' as const,
      assetType: 'Image' as const,
    }),
  ],
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
  watermark: false,
  returnLastFrame: false,
})

const acceptedRun = (): GenerationRun =>
  createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: 'command-video-restart',
      workflowId: 'workflow-video-restart',
      nodeId: 'node-video-restart',
      mediaKind: 'video',
      inputSnapshot: {
        prompt: 'A lighthouse in fog',
        references: [
          {
            kind: 'asset',
            assetId: 'input-asset-verified-at-submit',
            contentIdentity: contentIdentity('input-frame-bytes'),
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
    },
    0,
    {
      clock: { now: () => now },
      ids: { nextId: () => 'run-video-restart' },
    },
  )

const task = (videoUrl?: string): VideoProviderGatewayTask =>
  Object.freeze({
    provider: 'volcengine',
    providerTaskId: 'provider-task-restart',
    status: 'succeeded',
    model: 'doubao-seedance-2-0-260128',
    ...(videoUrl ? { videoUrl } : {}),
  })

const artifactFor = (run: GenerationRun): GenerationArtifact =>
  Object.freeze({
    id: 'artifact-video-restart',
    runId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    mediaKind: 'video',
    role: 'primary',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: Object.freeze({ kind: 'controlled_local', url: 'hoodmagic-media://video/artifact-video-restart' }),
    contentIdentity: contentIdentity('materialized-video-bytes'),
    metadata: Object.freeze({ storage: 'managed_local' }),
    createdAt: now,
  })

const contextFor = (run: GenerationRun) => ({
  run,
  clock: { now: () => now },
  ids: { nextId: (scope: string) => `${scope}-video-restart` },
  cancellation: { aborted: false, throwIfAborted: vi.fn() },
})

const rotatedRuntimeBinding = (): MainOnlyResolvedProviderRuntimeBinding =>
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
    endpointConfig: Object.freeze({ baseUrl: 'https://rotated.example.test/video' }),
    credentials: Object.freeze({ apiKey: 'rotated-after-restart-secret' }),
    capabilitySchemaId: 'capability.video.seedance.v1',
    capabilityValues: Object.freeze({
      supportedResolutions: ['720p', '1080p'],
      supportedRatios: ['16:9', '9:16'],
      durationMin: 4,
      durationMax: 12,
      supportsAudio: true,
      supportsWebSearch: true,
      supportsLastFrame: true,
      allowSmartDuration: true,
    }),
  })

describe('VideoGenerationExecutor SQLite restart recovery', () => {
  it('rebuilds a bound task from URL-free durable state without resolving the original input request', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-restart-'))
    directories.push(directory)
    const databasePath = join(directory, 'generation.db')
    const initial = new SqliteGenerationRepository(databasePath)
    repositories.push(initial)
    const accepted = acceptedRun()
    const routingSnapshot = encodeVideoProviderTaskRoutingSnapshot({ binding: gatewayBinding, request })

    const bound = await initial.transact(accepted.workflowId, async (unitOfWork) => {
      await unitOfWork.insertRun(accepted)
      let run = await unitOfWork.transitionRun(accepted.id, accepted.revision, {
        type: 'advance',
        status: 'preparing',
        at: '2026-07-31T00:00:01.000Z',
      })
      run = await unitOfWork.transitionRun(run.id, run.revision, {
        type: 'advance',
        status: 'prepared',
        at: '2026-07-31T00:00:02.000Z',
      })
      run = await unitOfWork.transitionRun(run.id, run.revision, {
        type: 'advance',
        status: 'submitting',
        at: '2026-07-31T00:00:03.000Z',
      })
      run = await unitOfWork.transitionRun(run.id, run.revision, {
        type: 'bind_provider',
        binding: {
          provider: 'volcengine',
          accountScope: 'provider-connection-1',
          providerTaskId: 'provider-task-restart',
          boundAt: '2026-07-31T00:00:04.000Z',
        },
        at: '2026-07-31T00:00:04.000Z',
      })
      await unitOfWork.putProviderTaskRoutingSnapshot(run.id, routingSnapshot)
      return unitOfWork.transitionRun(run.id, run.revision, {
        type: 'advance',
        status: 'finalizing',
        at: '2026-07-31T00:00:05.000Z',
      })
    })

    expect(JSON.stringify({ bound, routingSnapshot })).not.toContain('input.example.test')
    expect(JSON.stringify({ bound, routingSnapshot })).not.toContain('submit-time.example.test')
    expect(JSON.stringify({ bound, routingSnapshot })).not.toContain('test-video-restart-credential')

    await initial.close()
    repositories.splice(repositories.indexOf(initial), 1)
    const reopened = new SqliteGenerationRepository(databasePath)
    repositories.push(reopened)
    const recovered = await reopened.transact(bound.workflowId, (unitOfWork) => unitOfWork.getRun(bound.id))
    if (!recovered) throw new Error('Expected bound video run after SQLite restart.')
    const recoveredSidecar = await reopened.transact(recovered.workflowId, (unitOfWork) =>
      unitOfWork.getProviderTaskRoutingSnapshot(recovered.id),
    )

    expect(recovered).toMatchObject({
      id: bound.id,
      status: 'finalizing',
      providerBinding: {
        provider: 'volcengine',
        accountScope: 'provider-connection-1',
        providerTaskId: 'provider-task-restart',
      },
    })
    expect(recoveredSidecar).toEqual(routingSnapshot)
    expect(JSON.stringify({ recovered, recoveredSidecar })).not.toContain('input.example.test')
    expect(JSON.stringify({ recovered, recoveredSidecar })).not.toContain('submit-time.example.test')
    expect(JSON.stringify({ recovered, recoveredSidecar })).not.toContain('test-video-restart-credential')

    const resolveReference = vi.fn(async () => undefined)
    const resolveMediaModel = vi.fn(async (_modelConfigId: string, _mediaKind: 'video') => {
      throw new Error('Unexpected video request preparation after restart.')
    })
    const getMediaProviderCredential = vi.fn(async (_providerId: string) => {
      throw new Error('Unexpected video credential read after restart.')
    })
    const requestPreparer = new VideoGenerationRequestPreparer({
      resolveMediaModel,
      getMediaProviderCredential,
      references: { resolve: resolveReference },
    })
    const prepareRequest = vi.spyOn(requestPreparer, 'prepare')
    const resolveRuntimeBinding = vi.fn(
      async (): Promise<MainOnlyResolvedProviderRuntimeBinding> => rotatedRuntimeBinding(),
    )
    const boundTaskPreparerDependencies = {
      routingSnapshots: {
        getProviderTaskRoutingSnapshot: (runId) =>
          reopened.transact(recovered.workflowId, (unitOfWork) => unitOfWork.getProviderTaskRoutingSnapshot(runId)),
      },
      resolveRuntimeBinding,
    } satisfies VideoBoundTaskPreparerDependencies
    const boundTaskPreparer = new VideoBoundTaskPreparer(boundTaskPreparerDependencies)
    const gateway = {
      create: vi.fn(),
      cancel: vi.fn(),
      reconcile: vi
        .fn()
        .mockResolvedValueOnce(task())
        .mockResolvedValueOnce(task('https://output.example.test/generated.mp4?signature=ephemeral')),
    } satisfies VideoProviderGateway
    const materialize = vi.fn(async () => artifactFor(recovered))
    const executor = new VideoGenerationExecutor({
      requestPreparer,
      boundTaskPreparer,
      gateway,
      materializer: { materialize } satisfies Pick<VideoArtifactMaterializer, 'materialize'>,
    })

    await expect(executor.reconcile(recovered, contextFor(recovered))).resolves.toEqual({
      status: 'provider_succeeded',
    })
    await expect(executor.materialize(recovered, contextFor(recovered))).resolves.toEqual([artifactFor(recovered)])

    expect(prepareRequest).not.toHaveBeenCalled()
    expect(resolveReference).not.toHaveBeenCalled()
    expect(resolveMediaModel).not.toHaveBeenCalled()
    expect(getMediaProviderCredential).not.toHaveBeenCalled()
    expect(resolveRuntimeBinding).toHaveBeenCalledTimes(2)
    expect(resolveRuntimeBinding).toHaveBeenNthCalledWith(1, 'video-model-config-1', 'video')
    expect(gateway.reconcile).toHaveBeenCalledTimes(2)
    expect(gateway.reconcile).toHaveBeenNthCalledWith(
      1,
      {
        binding: expect.objectContaining({
          provider: 'volcengine',
          accountScope: 'provider-connection-1',
          providerProfileId: 'provider-profile-1',
          modelConfigId: 'video-model-config-1',
          adapterId: 'volcengine.seedance',
          contractVersion: 1,
          contract: 'third-party.volcengine.v1',
          config: expect.objectContaining({
            baseUrl: 'https://rotated.example.test/video',
            apiKey: 'rotated-after-restart-secret',
          }),
        }),
        task: {
          provider: 'volcengine',
          providerTaskId: 'provider-task-restart',
          status: 'succeeded',
          model: 'doubao-seedance-2-0-260128',
        },
      },
      undefined,
    )
    expect(materialize).toHaveBeenCalledExactlyOnceWith({
      artifactId: 'artifact-video-restart',
      run: recovered,
      outputUrl: 'https://output.example.test/generated.mp4?signature=ephemeral',
      createdAt: now,
    })
  })
})

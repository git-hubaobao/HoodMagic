import { createHash } from 'node:crypto'

import type {
  GenerationArtifact,
  GenerationRun,
  GenerationRunStatus,
  ProviderBinding,
} from '@hoodmagic/generation-core'
import type { VideoGenerationRequest, VideoProviderConfig } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

// Synthetic pre-product prepared requests exercise transport and restart errors below admission.
vi.mock('./VideoCreationAdmission', () => ({ videoSubmissionDenial: () => undefined }))

import { VideoResultStoreError } from '../../../videos/videoResultStore'
import type { VideoArtifactMaterializer } from './VideoArtifactMaterializer'
import { type VideoBoundTaskPreparer, VideoBoundTaskPreparerError } from './VideoBoundTaskPreparer'
import {
  VIDEO_PROVIDER_TASK_LIFETIME_MS,
  VideoGenerationExecutor,
  type VideoGenerationExecutorDependencies,
} from './VideoGenerationExecutor'
import type { PreparedVideoExecution, VideoGenerationRequestPreparer } from './VideoGenerationRequestPreparer'
import {
  type VideoProviderGateway,
  type VideoProviderGatewayBinding,
  VideoProviderGatewayError,
  type VideoProviderGatewayTask,
} from './VideoProviderGateway'

const now = '2026-07-31T00:00:00.000Z'

const contentIdentity = (value: string): string => `sha256:${createHash('sha256').update(value).digest('hex')}`

const providerConfig: VideoProviderConfig & Readonly<{ provider: 'volcengine' }> = {
  provider: 'volcengine',
  baseUrl: 'https://provider.example.test',
  apiKey: 'credential-only-in-memory',
  defaultModel: 'video-model-1',
  defaultResolution: '720p',
  defaultRatio: '16:9',
  defaultDuration: 5,
  generateAudio: false,
  enableWebSearch: false,
  models: [
    {
      id: 'video-model-1',
      provider: 'volcengine',
      supportedResolutions: ['720p', '1080p'],
      supportedRatios: ['16:9'],
      supports1080p: true,
      supportsAudio: false,
      supportsWebSearch: false,
      supportsReturnLastFrame: true,
      durationMin: 5,
      durationMax: 10,
      allowSmartDuration: false,
    },
  ],
}

const gatewayBinding: VideoProviderGatewayBinding = Object.freeze({
  provider: 'volcengine',
  accountScope: 'provider-connection-1',
  providerProfileId: 'provider-profile-1',
  modelConfigId: 'model-config-1',
  adapterId: 'volcengine.seedance',
  contractVersion: 1,
  contract: 'volcengine.seedance.v1',
  config: providerConfig,
})

const request = (): VideoGenerationRequest =>
  Object.freeze({
    provider: 'volcengine',
    modelConfigId: 'model-config-1',
    model: 'video-model-1',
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
    watermark: false,
    returnLastFrame: false,
  })

const prepared = (): PreparedVideoExecution =>
  Object.freeze({
    binding: gatewayBinding,
    request: request(),
  })

const boundTask = () =>
  Object.freeze({
    binding: gatewayBinding,
    providerTaskId: 'provider-task-1',
    model: 'video-model-1',
  })

const providerBinding = (providerTaskId = 'provider-task-1'): ProviderBinding =>
  Object.freeze({
    provider: 'volcengine',
    accountScope: gatewayBinding.accountScope,
    providerTaskId,
    boundAt: now,
  })

const run = (status: GenerationRunStatus = 'queued', overrides: Partial<GenerationRun> = {}): GenerationRun => ({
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
        assetId: 'asset-1',
        contentIdentity: contentIdentity('input'),
        mediaKind: 'image',
        role: 'first_frame',
        order: 0,
      },
    ],
  },
  configurationSnapshot: {
    providerId: 'provider-profile-1',
    modelId: 'video-model-1',
    modelConfigId: 'model-config-1',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    generationMode: 'first_frame',
  },
  submittedBy: 'user',
  expectedNodeRevision: 2,
  artifactIds: [],
  ...(status === 'queued' || status === 'running' || status === 'finalizing' || status === 'submission_unknown'
    ? { providerBinding: providerBinding() }
    : {}),
  acceptedAt: now,
  updatedAt: now,
  ...overrides,
})

const gatewayTask = (overrides: Partial<VideoProviderGatewayTask> = {}): VideoProviderGatewayTask =>
  Object.freeze({
    provider: 'volcengine',
    providerTaskId: 'provider-task-1',
    status: 'queued',
    model: 'video-model-1',
    ...overrides,
  })

const artifact = (owner: GenerationRun): GenerationArtifact =>
  Object.freeze({
    id: 'artifact-1',
    runId: owner.id,
    workflowId: owner.workflowId,
    nodeId: owner.nodeId,
    mediaKind: 'video',
    role: 'primary',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: Object.freeze({ kind: 'controlled_local', url: 'hoodmagic-media://artifact/artifact-1' }),
    contentIdentity: contentIdentity('video-output'),
    metadata: Object.freeze({ storage: 'managed_local' }),
    createdAt: now,
  })

const context = (owner: GenerationRun, observedAt = now) => ({
  run: owner,
  clock: { now: () => observedAt },
  ids: { nextId: (scope: string) => `${scope}-1` },
  cancellation: { aborted: false, throwIfAborted: vi.fn() },
})

const setup = (owner = run(), relatedRuns: readonly GenerationRun[] = []) => {
  const execution = prepared()
  const dependencies = {
    requestPreparer: {
      prepare: vi.fn(async () => execution),
      discard: vi.fn(async () => undefined),
    },
    boundTaskPreparer: {
      prepare: vi.fn(async () => boundTask()),
    },
    gateway: {
      create: vi.fn(async () => gatewayTask()),
      reconcile: vi.fn(async () => gatewayTask()),
      cancel: vi.fn(async () => gatewayTask({ status: 'cancelled' })),
    },
    materializer: {
      materialize: vi.fn(async () => artifact(owner)),
    },
    getRun: vi.fn(async (runId: string) => [owner, ...relatedRuns].find((candidate) => candidate.id === runId)),
  } satisfies VideoGenerationExecutorDependencies
  return {
    owner,
    execution,
    dependencies,
    executor: new VideoGenerationExecutor(dependencies),
  }
}

describe('VideoGenerationExecutor', () => {
  it.each(['hoodmagic', 'minimax'] as const)(
    'rejects a mismatched %s provider with the Ark adapter before submitting',
    async (provider) => {
      const owner = run('preparing')
      const { dependencies, execution, executor } = setup(owner)
      dependencies.requestPreparer.prepare.mockResolvedValueOnce({
        ...execution,
        request: { ...execution.request, provider },
        binding: { ...execution.binding, provider },
      } as PreparedVideoExecution)
      await expect(executor.prepare(context(owner))).rejects.toMatchObject({
        code: 'video_generation_prepared_request_invalid',
      })
      expect(dependencies.gateway.create).not.toHaveBeenCalled()
    },
  )
  it.each([
    {provider:'kling' as const,adapterId:'kling.video' as const,contract:'kling.video.v1' as const},
    {provider:'google' as const,adapterId:'google.video' as const,contract:'google.video.v1' as const},
    {provider:'moyu' as const,adapterId:'moyu.video' as const,contract:'moyu.video.v1' as const},
    {provider:'bailian' as const,adapterId:'bailian.wan' as const,contract:'bailian.wan.v1' as const},
    {provider:'minimax' as const,adapterId:'minimax.h3' as const,contract:'minimax.h3.v1' as const},
  ])('submits an admitted $provider native route and freezes its original binding',async({provider,adapterId,contract})=>{
    const owner=run('submitting'),{dependencies,execution,executor}=setup(owner)
    const config={...providerConfig,provider,models:providerConfig.models.map(model=>({...model,provider}))}
    const native={request:{...execution.request,provider},binding:{...execution.binding,provider,adapterId,contract,config}}
    dependencies.requestPreparer.prepare.mockResolvedValueOnce(native)
    dependencies.gateway.create.mockResolvedValueOnce({...gatewayTask(),provider})
    const ready=await executor.prepare(context(owner))
    const result=await executor.submit(ready,context(owner))
    expect(result).toMatchObject({disposition:'provider_accepted',provider,providerTaskRoutingSnapshot:{provider,adapterId,contract,providerConnectionId:gatewayBinding.accountScope}})
    expect(dependencies.gateway.create).toHaveBeenCalledWith(native,undefined)
    const mismatched={...native,binding:{...native.binding,adapterId:'volcengine.seedance',contract:'volcengine.seedance.v1'}} as PreparedVideoExecution
    dependencies.requestPreparer.prepare.mockResolvedValueOnce(mismatched)
    await expect(executor.prepare(context(owner))).rejects.toMatchObject({code:'video_generation_prepared_request_invalid'})
    expect(dependencies.gateway.create).toHaveBeenCalledTimes(1)
  })
  it('declares the asynchronous, single-output video capability surface', () => {
    const { executor } = setup()
    expect(executor.capabilities).toEqual({
      mediaKind: 'video',
      asynchronous: true,
      supportsCancellation: true,
      supportsReconciliation: true,
      supportsMultipleOutputs: false,
      supportsIdempotencyKey: false,
      maxOutputs: 1,
      acceptedInputMedia: ['text', 'image', 'video', 'audio'],
    })
  })

  it('prepares only a video run through the Main-only request preparer', async () => {
    const owner = run('preparing')
    const { dependencies, execution, executor } = setup(owner)

    await expect(executor.prepare(context(owner))).resolves.toBe(execution)
    expect(dependencies.requestPreparer.prepare).toHaveBeenCalledExactlyOnceWith(owner, undefined)

    dependencies.requestPreparer.prepare.mockResolvedValueOnce({} as PreparedVideoExecution)
    await expect(executor.prepare(context(owner))).rejects.toMatchObject({
      code: 'video_generation_prepared_request_invalid',
    })
  })

  it('returns the durable provider binding plus a secret-free private routing sidecar after submission', async () => {
    const owner = run('submitting')
    const { dependencies, execution, executor } = setup(owner)

    const result = await executor.submit(execution, context(owner))
    expect(result).toMatchObject({
      disposition: 'provider_accepted',
      provider: 'volcengine',
      accountScope: 'provider-connection-1',
      providerTaskId: 'provider-task-1',
      providerTaskRoutingSnapshot: {
        version: 2,
        provider: 'volcengine',
        providerProfileId: 'provider-profile-1',
        providerConnectionId: 'provider-connection-1',
        adapterId: 'volcengine.seedance',
        contractVersion: 1,
        contract: 'volcengine.seedance.v1',
        modelConfigId: 'model-config-1',
        upstreamModel: 'video-model-1',
      },
    })
    expect(JSON.stringify(result.providerTaskRoutingSnapshot)).not.toContain('credential-only-in-memory')
    expect(JSON.stringify(result.providerTaskRoutingSnapshot)).not.toContain('signature=short-lived')
    expect(dependencies.gateway.create).toHaveBeenCalledExactlyOnceWith(
      { binding: execution.binding, request: execution.request },
      undefined,
    )
  })

  it('keeps a returned provider task identity when local cancellation follows the create response', async () => {
    const owner = run('submitting')
    const { dependencies, execution, executor } = setup(owner)
    let aborted = false
    dependencies.gateway.create.mockImplementationOnce(async () => {
      aborted = true
      return gatewayTask()
    })
    const cancellation = {
      get aborted(): boolean {
        return aborted
      },
      throwIfAborted: (): void => {
        if (aborted) throw new Error('cancelled')
      },
    }

    await expect(
      executor.submit(execution, {
        ...context(owner),
        cancellation,
      }),
    ).resolves.toMatchObject({
      disposition: 'provider_accepted',
      providerTaskId: 'provider-task-1',
    })
  })

  it('marks ambiguous create transport outcomes as submission_unknown without leaking transport details', async () => {
    const owner = run('submitting')
    const { dependencies, execution, executor } = setup(owner)
    dependencies.gateway.create.mockRejectedValueOnce(
      new VideoProviderGatewayError(
        'video_provider_submission_unknown',
        'https://provider.example.test/create?signature=short-lived',
        { retryable: true, submissionOutcomeUnknown: true, providerCode: 'provider_503' },
      ),
    )

    await expect(executor.submit(execution, context(owner))).resolves.toEqual({ disposition: 'submission_unknown' })
  })

  it('keeps an in-flight create cancellation recoverable because provider acceptance cannot be disproven', async () => {
    const owner = run('submitting')
    const { dependencies, execution, executor } = setup(owner)
    dependencies.gateway.create.mockRejectedValueOnce(
      new VideoProviderGatewayError('video_provider_operation_cancelled', 'local request aborted', {
        retryable: false,
      }),
    )

    await expect(executor.submit(execution, context(owner))).resolves.toEqual({ disposition: 'submission_unknown' })
  })

  it('maps a known create rejection to a safe failed result', async () => {
    const owner = run('submitting')
    const { dependencies, execution, executor } = setup(owner)
    dependencies.gateway.create.mockRejectedValueOnce(
      new VideoProviderGatewayError('video_provider_create_rejected', 'secret request body', {
        retryable: false,
        providerCode: 'invalid_request',
      }),
    )

    await expect(executor.submit(execution, context(owner))).resolves.toEqual({
      disposition: 'failed',
      error: {
        code: 'video_provider_create_rejected',
        message: 'Video provider rejected the create request.',
        retryable: false,
        providerCode: 'invalid_request',
      },
    })
  })

  it('projects an authorization rejection into a closed, URL-free diagnostic category', async () => {
    const owner = run('submitting')
    const { dependencies, execution, executor } = setup(owner)
    dependencies.gateway.create.mockRejectedValueOnce(
      new VideoProviderGatewayError('video_provider_create_rejected', 'provider response must not persist', {
        retryable: false,
        status: 403,
        providerCode: 'access_denied',
      }),
    )

    await expect(executor.submit(execution, context(owner))).resolves.toEqual({
      disposition: 'failed',
      error: {
        code: 'video_provider_create_rejected',
        message: 'Video provider rejected the create request.',
        retryable: false,
        providerCode: 'access_denied',
        providerFailureCategory: 'authorization',
        providerDiagnosticCategory: 'authorization',
      },
    })
  })

  it('projects a semantic input rejection into a closed diagnostic without persisting the response status', async () => {
    const owner = run('submitting')
    const { dependencies, execution, executor } = setup(owner)
    dependencies.gateway.create.mockRejectedValueOnce(
      new VideoProviderGatewayError('video_provider_create_rejected', 'provider body must not persist', {
        retryable: false,
        status: 422,
      }),
    )

    await expect(executor.submit(execution, context(owner))).resolves.toEqual({
      disposition: 'failed',
      error: {
        code: 'video_provider_create_rejected',
        message: 'Video provider rejected the create request.',
        retryable: false,
        providerFailureCategory: 'request_rejected',
        providerDiagnosticCategory: 'provider_input_rejected',
      },
    })
  })

  it('projects a protocol transport failure into a closed diagnostic without retaining provider detail', async () => {
    const owner = run('submitting')
    const { dependencies, execution, executor } = setup(owner)
    dependencies.gateway.create.mockRejectedValueOnce(
      new VideoProviderGatewayError('video_provider_create_rejected', 'provider body must not persist', {
        retryable: false,
        providerCode: 'PROVIDER_PROTOCOL_ERROR',
        transportCode: 'PROVIDER_PROTOCOL_ERROR',
      }),
    )

    await expect(executor.submit(execution, context(owner))).resolves.toEqual({
      disposition: 'failed',
      error: {
        code: 'video_provider_create_rejected',
        message: 'Video provider rejected the create request.',
        retryable: false,
        providerCode: 'PROVIDER_PROTOCOL_ERROR',
        providerDiagnosticCategory: 'provider_protocol',
      },
    })
  })

  it.each(['queued', 'running'] as const)('reconciles a %s provider task', async (status) => {
    const owner = run(status)
    const { dependencies, executor } = setup(owner)
    dependencies.gateway.reconcile.mockResolvedValueOnce(gatewayTask({ status }))

    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({ status })
    expect(dependencies.requestPreparer.prepare).not.toHaveBeenCalled()
    expect(dependencies.boundTaskPreparer.prepare).toHaveBeenCalledExactlyOnceWith(owner, undefined)
  })

  it('reconciles and materializes a recovery run through the source binding without creating a provider task', async () => {
    const source = run('failed', {
      id: 'run-source',
      providerBinding: providerBinding(),
      error: {
        code: 'video_provider_contract_invalid',
        message: 'Provider result was temporarily undecodable.',
        retryable: false,
      },
    })
    const recovery = run('failed', {
      id: 'run-recovery',
      commandId: 'command-recovery',
      status: 'queued',
      submittedBy: 'recovery',
      retryMode: 'same_snapshot',
      retrySourceRunId: source.id,
    })
    const { dependencies, executor } = setup(recovery, [source])
    dependencies.gateway.reconcile.mockResolvedValueOnce(gatewayTask({ status: 'running' }))

    await expect(executor.reconcile(recovery, context(recovery))).resolves.toEqual({ status: 'running' })
    expect(dependencies.getRun).toHaveBeenCalledWith(source.id)
    expect(dependencies.boundTaskPreparer.prepare).toHaveBeenCalledWith(source, undefined)
    expect(dependencies.gateway.create).not.toHaveBeenCalled()
    expect(dependencies.gateway.reconcile).toHaveBeenCalledWith(
      expect.objectContaining({
        task: expect.objectContaining({ providerTaskId: source.providerBinding?.providerTaskId }),
      }),
      undefined,
    )

    dependencies.gateway.reconcile.mockResolvedValueOnce(
      gatewayTask({ status: 'succeeded', videoUrl: 'https://private.example.test/output.mp4?token=short-lived' }),
    )
    await expect(executor.materialize(recovery, context(recovery))).resolves.toEqual([
      expect.objectContaining({ runId: recovery.id, workflowId: recovery.workflowId, nodeId: recovery.nodeId }),
    ])
    expect(dependencies.gateway.create).not.toHaveBeenCalled()
    expect(dependencies.gateway.reconcile).toHaveBeenCalledTimes(2)
    expect(dependencies.materializer.materialize).toHaveBeenCalledWith(expect.objectContaining({ run: recovery }))
  })

  it('does not put a signed output URL into a reconciliation result', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    dependencies.gateway.reconcile.mockResolvedValueOnce(
      gatewayTask({
        status: 'succeeded',
        videoUrl: 'https://media.example.test/output.mp4?signature=short-lived',
      }),
    )

    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({ status: 'provider_succeeded' })
  })

  it('maps terminal provider task failure without retaining the provider error message', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    dependencies.gateway.reconcile.mockResolvedValueOnce(
      gatewayTask({
        status: 'failed',
        error: { code: 'upstream_rejected', message: 'prompt=https://private.example.test/?secret=1' },
      }),
    )

    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({
      status: 'failed',
      error: {
        code: 'video_provider_task_failed',
        message: 'Video provider reported that video generation failed.',
        retryable: false,
        providerCode: 'upstream_rejected',
      },
    })
  })

  it('keeps a retryable reconciliation transport failure non-terminal for scheduled recovery', async () => {
    const owner = run('queued')
    const { dependencies, executor } = setup(owner)
    dependencies.gateway.reconcile.mockRejectedValueOnce(
      new VideoProviderGatewayError('video_provider_reconcile_failed', 'https://private.example.test/?secret=1', {
        retryable: true,
      }),
    )

    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({ status: 'unknown' })
  })

  it('keeps a contract mismatch non-terminal after 30 seconds while the provider task is still active', async () => {
    const owner = run('queued', {
      providerBinding: {
        ...providerBinding(),
        boundAt: '2026-07-30T23:59:29.999Z',
      },
    })
    const { dependencies, executor } = setup(owner)
    dependencies.gateway.reconcile.mockRejectedValueOnce(
      new VideoProviderGatewayError('video_provider_contract_invalid', 'unsafe provider body', {
        retryable: false,
        providerCode: 'hoodmagic_contract_decode_failed',
        contractPath: 'data.task_id',
        contractExpected: 'non-empty string',
      }),
    )

    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({ status: 'unknown' })
  })

  it('times out a persistent contract mismatch only after the provider task lifetime expires', async () => {
    const owner = run('queued', {
      providerBinding: {
        ...providerBinding(),
        boundAt: new Date(Date.parse(now) - VIDEO_PROVIDER_TASK_LIFETIME_MS - 1).toISOString(),
      },
    })
    const { dependencies, executor } = setup(owner)
    dependencies.gateway.reconcile.mockRejectedValueOnce(
      new VideoProviderGatewayError('video_provider_contract_invalid', 'unsafe provider body', {
        retryable: false,
        providerCode: 'hoodmagic_contract_decode_failed',
        contractPath: 'data.task_id',
        contractExpected: 'non-empty string',
      }),
    )

    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({
      status: 'failed',
      error: {
        code: 'video_provider_reconcile_timeout',
        message: 'Timed out waiting for the video provider result.',
        retryable: true,
        providerCode: 'hoodmagic_contract_decode_failed',
        contractPath: 'data.task_id',
        contractExpected: 'non-empty string',
      },
    })
  })

  it('keeps a valid running task active for eight minutes and times it out after fifteen minutes', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    dependencies.gateway.reconcile.mockResolvedValue(gatewayTask({ status: 'running' }))

    await expect(
      executor.reconcile(owner, context(owner, new Date(Date.parse(now) + 8 * 60_000).toISOString())),
    ).resolves.toEqual({ status: 'running' })
    await expect(
      executor.reconcile(
        owner,
        context(owner, new Date(Date.parse(now) + VIDEO_PROVIDER_TASK_LIFETIME_MS + 1).toISOString()),
      ),
    ).resolves.toEqual({
      status: 'failed',
      error: {
        code: 'video_provider_reconcile_timeout',
        message: 'Timed out waiting for the video provider result.',
        retryable: true,
      },
    })
  })

  it('keeps a succeeded task without a propagated output non-terminal within its lifetime', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    dependencies.gateway.reconcile.mockRejectedValueOnce(
      new VideoProviderGatewayError('video_provider_output_missing', 'signed output not visible yet', {
        retryable: false,
      }),
    )

    await expect(
      executor.reconcile(owner, context(owner, new Date(Date.parse(now) + 115_000).toISOString())),
    ).resolves.toEqual({ status: 'unknown' })
  })

  it.each(['video_bound_task_routing_snapshot_unavailable', 'video_bound_task_credential_unavailable'] as const)(
    'keeps a transient %s preparation failure non-terminal for scheduled recovery',
    async (code) => {
      const owner = run('queued')
      const { dependencies, executor } = setup(owner)
      dependencies.boundTaskPreparer.prepare.mockRejectedValueOnce(new VideoBoundTaskPreparerError(code))

      await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({ status: 'unknown' })
      expect(dependencies.gateway.reconcile).not.toHaveBeenCalled()
    },
  )

  it('uses the same verified binding for cancellation and classifies terminal responses', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)

    await expect(executor.cancel(owner, context(owner))).resolves.toEqual({ disposition: 'cancelled' })
    expect(dependencies.requestPreparer.prepare).not.toHaveBeenCalled()
    expect(dependencies.boundTaskPreparer.prepare).toHaveBeenCalledExactlyOnceWith(owner, undefined)

    dependencies.gateway.cancel.mockResolvedValueOnce(gatewayTask({ status: 'succeeded' }))
    await expect(executor.cancel(owner, context(owner))).resolves.toEqual({ disposition: 'already_terminal' })
  })

  it('re-queries and immediately materializes the ephemeral provider output URL', async () => {
    const owner = run('finalizing')
    const { dependencies, executor } = setup(owner)
    dependencies.gateway.reconcile.mockResolvedValueOnce(
      gatewayTask({
        status: 'succeeded',
        videoUrl: 'https://media.example.test/output.mp4?signature=short-lived',
      }),
    )

    await expect(executor.materialize(owner, context(owner))).resolves.toEqual([artifact(owner)])
    expect(dependencies.materializer.materialize).toHaveBeenCalledExactlyOnceWith({
      artifactId: 'artifact-1',
      run: owner,
      outputUrl: 'https://media.example.test/output.mp4?signature=short-lived',
      createdAt: now,
    })
    expect(dependencies.requestPreparer.prepare).not.toHaveBeenCalled()
    expect(dependencies.boundTaskPreparer.prepare).toHaveBeenCalledExactlyOnceWith(owner, undefined)
  })

  it('refuses a materialization attempt without a succeeded provider output', async () => {
    const owner = run('finalizing')
    const { dependencies, executor } = setup(owner)
    dependencies.gateway.reconcile.mockResolvedValueOnce(gatewayTask({ status: 'running' }))

    await expect(executor.materialize(owner, context(owner))).rejects.toMatchObject({
      code: 'video_generation_materialization_invalid',
    })
  })

  it.each(['video_download_failed', 'video_download_timeout'] as const)(
    'preserves retryable %s result-store failures for finalization recovery',
    async (code) => {
      const owner = run('finalizing')
      const { dependencies, executor } = setup(owner)
      const resultStoreError = new VideoResultStoreError(code)
      dependencies.gateway.reconcile.mockResolvedValueOnce(
        gatewayTask({
          status: 'succeeded',
          videoUrl: 'https://media.example.test/output.mp4?signature=short-lived',
        }),
      )
      dependencies.materializer.materialize.mockRejectedValueOnce(resultStoreError)

      await expect(executor.materialize(owner, context(owner))).rejects.toBe(resultStoreError)
      expect(resultStoreError).toMatchObject({ code, retryable: true })
    },
  )

  it('preserves non-retryable result validation without reopening finalization', async () => {
    const owner = run('finalizing')
    const { dependencies, executor } = setup(owner)
    const resultStoreError = new VideoResultStoreError('video_mime_invalid')
    dependencies.gateway.reconcile.mockResolvedValueOnce(
      gatewayTask({
        status: 'succeeded',
        videoUrl: 'https://media.example.test/output.mp4?signature=short-lived',
      }),
    )
    dependencies.materializer.materialize.mockRejectedValueOnce(resultStoreError)

    await expect(executor.materialize(owner, context(owner))).rejects.toBe(resultStoreError)
    expect(resultStoreError).toMatchObject({ code: 'video_mime_invalid', retryable: false })
  })

  it('turns a transient result download into a terminal timeout after the provider task lifetime', async () => {
    const owner = run('finalizing')
    const { dependencies } = setup(owner)
    const executor = new VideoGenerationExecutor({
      ...dependencies,
      providerTaskLifetimeMs: 1_000,
    })
    dependencies.gateway.reconcile.mockResolvedValueOnce(
      gatewayTask({
        status: 'succeeded',
        videoUrl: 'https://media.example.test/output.mp4?signature=short-lived',
      }),
    )
    dependencies.materializer.materialize.mockRejectedValueOnce(new VideoResultStoreError('video_download_failed'))

    await expect(
      executor.materialize(owner, context(owner, new Date(Date.parse(now) + 1_001).toISOString())),
    ).rejects.toMatchObject({
      code: 'video_download_timeout',
      retryable: false,
    })
  })

  it('has only the expected runtime dependency seams', () => {
    const dependencyShape: VideoGenerationExecutorDependencies = {
      requestPreparer: {} as Pick<VideoGenerationRequestPreparer, 'discard' | 'prepare'>,
      boundTaskPreparer: {} as Pick<VideoBoundTaskPreparer, 'prepare'>,
      gateway: {} as VideoProviderGateway,
      materializer: {} as Pick<VideoArtifactMaterializer, 'materialize'>,
    }
    expect(Object.keys(dependencyShape).sort()).toEqual([
      'boundTaskPreparer',
      'gateway',
      'materializer',
      'requestPreparer',
    ])
  })
})


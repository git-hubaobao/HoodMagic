import type {
  GenerationArtifact,
  GenerationRun,
  GenerationRunStatus,
  ProviderBinding,
} from '@hoodmagic/generation-core'
import type {
  CreateImageTaskRequest,
  ImageArtifact,
  ImageTask,
  ImageTaskRuntimeBindingSnapshot,
  ImageTaskStatus,
} from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'
import { type ImageArtifactMaterializer, ImageArtifactMaterializerError } from './ImageArtifactMaterializer'
import {
  IMAGE_TASK_BINDING_PROVIDER,
  ImageGenerationExecutor,
  type ImageGenerationExecutorDependencies,
  projectImageTaskArtifacts,
} from './ImageGenerationExecutor'

const now = '2026-07-28T00:00:00.000Z'
const runtimeBinding: ImageTaskRuntimeBindingSnapshot = {
  providerProfileId: 'profile-1',
  modelConfigId: 'model-1',
  providerConnectionId: 'connection-1',
  adapterId: 'openai.images' as const,
  contractVersion: 1 as const,
  upstreamModel: 'image-model-1',
  capabilityFingerprint: 'a'.repeat(64),
}

const requestFor = (run: GenerationRun): CreateImageTaskRequest => ({
  providerProfileId: 'profile-1',
  modelConfigId: 'model-1',
  runtimeBinding,
  prompt: 'A lighthouse in a storm',
  size: '1024x1024',
  quality: 'high',
  outputFormat: 'png',
  count: 2,
  origin: {
    kind: 'workflow',
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    runId: run.id,
  },
})

const providerBinding = (taskId = 'task-1'): ProviderBinding => ({
  provider: IMAGE_TASK_BINDING_PROVIDER,
  accountScope: 'profile-1',
  providerTaskId: taskId,
  boundAt: now,
})

const run = (status: GenerationRunStatus = 'queued', overrides: Partial<GenerationRun> = {}): GenerationRun => ({
  id: 'run-1',
  commandId: 'command-1',
  commandFingerprint: 'fingerprint-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  mediaKind: 'image',
  status,
  revision: 4,
  submissionSequence: 0,
  inputSnapshot: { prompt: 'A lighthouse in a storm', mode: { type: 'text_to_image' } },
  configurationSnapshot: { providerProfileId: 'profile-1', modelConfigId: 'model-1' },
  submittedBy: 'user',
  expectedNodeRevision: 3,
  artifactIds: [],
  ...(status === 'queued' || status === 'running' || status === 'finalizing'
    ? { providerBinding: providerBinding() }
    : {}),
  acceptedAt: now,
  updatedAt: now,
  ...overrides,
})

const task = (
  owner: GenerationRun,
  status: ImageTaskStatus = 'queued',
  overrides: Partial<ImageTask> = {},
): ImageTask => ({
  id: owner.providerBinding?.providerTaskId ?? 'task-1',
  type: 'image_generation',
  status,
  request: {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'image-model-1',
    configurationFingerprint: 'configuration-fingerprint',
    prompt: 'A lighthouse in a storm',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 2,
    origin: {
      kind: 'workflow',
      workflowId: owner.workflowId,
      nodeId: owner.nodeId,
      runId: owner.id,
    },
  },
  createdAt: now,
  updatedAt: now,
  ...overrides,
})

const imageArtifact = (id: string, outputIndex: number, overrides: Partial<ImageArtifact> = {}): ImageArtifact => ({
  id,
  taskId: 'task-1',
  outputId: `output-${outputIndex}`,
  outputIndex,
  filePath: `C:/controlled/${id}.png`,
  fileUrl: `file:///C:/controlled/${id}.png`,
  mimeType: 'image/png',
  width: 1024,
  height: 1024,
  sizeBytes: 4_096,
  source: 'provider_url',
  contentHash: `${outputIndex}`.repeat(64),
  contentIdentity: `sha256:${`${outputIndex}`.repeat(64)}`,
  promotions: [],
  createdAt: now,
  ...overrides,
})

const context = <T extends GenerationRun>(owner: T) => ({
  run: owner,
  clock: { now: () => now },
  ids: { nextId: (scope: string) => `${scope}-1` },
  cancellation: { aborted: false, throwIfAborted: vi.fn() },
})

const nativeArtifactMaterializer = () =>
  ({
    materialize: vi.fn(
      async (
        owner: GenerationRun,
        candidates: readonly import('./ImageArtifactMaterializer').ImageArtifactMaterializationCandidate[],
      ): Promise<readonly GenerationArtifact[]> =>
        Object.freeze(
          [...candidates]
            .sort((left, right) => left.outputIndex - right.outputIndex)
            .map((candidate, index) =>
              Object.freeze({
                id: `native-artifact-${candidate.outputIndex}`,
                runId: owner.id,
                workflowId: owner.workflowId,
                nodeId: owner.nodeId,
                mediaKind: 'image' as const,
                role: index === 0 ? 'primary' : 'alternate',
                outputIndex: candidate.outputIndex,
                isPrimary: index === 0,
                availability: 'available' as const,
                locator: {
                  kind: 'controlled_local' as const,
                  url: `hoodmagic-image://generation-content/${candidate.content.contentHash}`,
                },
                contentIdentity: candidate.content.contentIdentity,
                metadata: {
                  storage: 'managed_local',
                  contentHash: candidate.content.contentHash,
                  mimeType: candidate.content.mimeType,
                  sizeBytes: candidate.content.sizeBytes,
                  width: candidate.content.width ?? 1,
                  height: candidate.content.height ?? 1,
                  outputIndex: candidate.outputIndex,
                },
                createdAt: now,
                remoteAssetLinks: [],
              }),
            ),
        ),
    ),
  }) satisfies Pick<ImageArtifactMaterializer, 'materialize'>

const setup = (owner = run()) => {
  const prepared = { request: requestFor(owner) }
  const dependencies = {
    requestPreparer: {
      prepare: vi.fn(async () => prepared),
      discard: vi.fn(async () => undefined),
    },
    resolveRuntimeBinding: vi.fn(async (_modelConfigId: string) => ({
      ...runtimeBinding,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
    })),
    coordinator: {
      create: vi.fn(async () => task(owner)),
      cancel: vi.fn(async () => task(owner, 'cancelled')),
      list: vi.fn(async () => [task(owner)]),
    },
    artifacts: {
      getArtifact: vi.fn<(artifactId: string) => Promise<ImageArtifact | undefined>>(async () => undefined),
      readArtifact: vi.fn(async () => new Uint8Array([1, 2, 3])),
    },
    artifactMaterializer: nativeArtifactMaterializer(),
  } satisfies ImageGenerationExecutorDependencies
  return { dependencies, executor: new ImageGenerationExecutor(dependencies), owner, prepared }
}

describe('ImageGenerationExecutor', () => {
  it('declares the asynchronous multi-output image capability surface', () => {
    const { executor } = setup()
    expect(executor.capabilities).toEqual({
      mediaKind: 'image',
      asynchronous: true,
      supportsCancellation: true,
      supportsReconciliation: true,
      supportsMultipleOutputs: true,
      supportsIdempotencyKey: false,
      // A reviewed layer decomposition may materialize a base plus 16 layers.
      maxOutputs: 17,
      acceptedInputMedia: ['text', 'image'],
    })
  })

  it.each([0, 1.5, 17])(
    'rejects request count %s before submission despite the 17-artifact layer ceiling',
    async (count) => {
      const preparing = run('preparing')
      const { dependencies, executor, prepared } = setup(preparing)
      prepared.request.count = count

      await expect(executor.prepare(context(preparing))).rejects.toThrow('integer between 1 and 16')
      await expect(executor.submit(prepared, context(preparing))).rejects.toThrow('integer between 1 and 16')
      expect(dependencies.resolveRuntimeBinding).not.toHaveBeenCalled()
      expect(dependencies.coordinator.create).not.toHaveBeenCalled()
    },
  )

  it('materializes the complete base-plus-16-layer set without dropping layer identity', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    const artifacts = Array.from({ length: 17 }, (_, outputIndex) => {
      const contentHash = outputIndex.toString(16).padStart(64, '0')
      return imageArtifact(`layer-${outputIndex}`, outputIndex, {
        contentHash,
        contentIdentity: `sha256:${contentHash}`,
        layer: {
          zIndex: outputIndex,
          name: `Layer ${outputIndex}`,
          description: 'Layer fixture',
          ...(outputIndex > 0
            ? {
                boundingBox: {
                  absolute: [0, 0, 1024, 1024] as const,
                  normalized: [0, 0, 1000, 1000] as const,
                },
              }
            : {}),
        },
      })
    })
    const completed = task(owner, 'succeeded', {
      request: {
        ...task(owner).request,
        count: 1,
        runtimeBinding: { ...runtimeBinding, adapterId: 'volcengine.ark-images' },
        advancedOptions: { layerDecomposition: true },
      },
      result: { artifactIds: artifacts.map((artifact) => artifact.id), outputCount: 17, failedOutputCount: 0 },
    })
    dependencies.coordinator.list.mockResolvedValue([completed])
    dependencies.artifacts.getArtifact.mockImplementation(async (id) =>
      artifacts.find((artifact) => artifact.id === id),
    )

    const result = await executor.reconcile(owner, context(owner))

    expect(result.status).toBe('provider_succeeded')
    if (result.status !== 'provider_succeeded') throw new Error('Expected complete layered output')
    expect(result.artifacts).toHaveLength(17)
    const candidates = dependencies.artifactMaterializer.materialize.mock.calls[0]?.[1]
    expect(candidates?.map((candidate) => candidate.outputIndex)).toEqual(
      artifacts.map((artifact) => artifact.outputIndex),
    )
    expect(candidates?.map((candidate) => candidate.content.layer)).toEqual(artifacts.map((artifact) => artifact.layer))
  })

  it('prepares through the injected compiler and rejects a mismatched durable origin', async () => {
    const preparing = run('preparing')
    const { dependencies, executor } = setup(preparing)
    const prepareContext = context(preparing)
    await expect(executor.prepare(prepareContext)).resolves.toEqual({
      request: requestFor(preparing),
    })
    expect(dependencies.requestPreparer.prepare).toHaveBeenCalledWith(preparing, prepareContext)

    dependencies.requestPreparer.prepare.mockResolvedValueOnce({
      request: {
        ...requestFor(preparing),
        origin: { kind: 'workflow', workflowId: preparing.workflowId, nodeId: 'other-node', runId: preparing.id },
      },
    })
    await expect(executor.prepare(context(preparing))).rejects.toThrow(
      'Prepared image task origin does not match the generation run',
    )
  })

  it('re-resolves the V5 binding before coordinator submission and exposes its durable local task binding', async () => {
    const submitting = run('submitting')
    const { dependencies, executor, prepared } = setup(submitting)
    await expect(executor.submit(prepared, context(submitting))).resolves.toEqual({
      disposition: 'provider_accepted',
      provider: IMAGE_TASK_BINDING_PROVIDER,
      accountScope: 'profile-1',
      providerTaskId: 'task-1',
    })
    expect(dependencies.coordinator.create).toHaveBeenCalledTimes(1)
    expect(dependencies.coordinator.create).toHaveBeenCalledWith(prepared.request)
    expect(dependencies.resolveRuntimeBinding).toHaveBeenCalledWith('model-1')
  })

  it('rejects a retired or changed runtime binding before the coordinator can call a provider', async () => {
    const { dependencies, executor, owner, prepared } = setup(run('submitting'))
    dependencies.resolveRuntimeBinding.mockRejectedValueOnce(
      Object.assign(new Error('retired'), { code: 'model_protocol_retired' }),
    )
    await expect(executor.submit(prepared, context(owner))).resolves.toMatchObject({
      disposition: 'failed',
      error: { code: 'model_protocol_retired', retryable: false },
    })
    expect(dependencies.coordinator.create).not.toHaveBeenCalled()

    dependencies.resolveRuntimeBinding.mockResolvedValueOnce({
      ...runtimeBinding,
      providerConnectionId: 'different-connection',
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
    })
    await expect(executor.submit(prepared, context(owner))).resolves.toMatchObject({
      disposition: 'failed',
      error: { code: 'model_runtime_binding_changed', retryable: false },
    })
    expect(dependencies.coordinator.create).not.toHaveBeenCalled()
  })

  it('returns prepared staging ownership to the compiler when submission is skipped', async () => {
    const preparing = run('preparing')
    const { dependencies, executor, prepared } = setup(preparing)
    const prepareContext = context(preparing)

    await executor.discardPrepared(prepared, prepareContext)

    expect(dependencies.requestPreparer.discard).toHaveBeenCalledExactlyOnceWith(prepared)
    expect(prepareContext.cancellation.throwIfAborted).not.toHaveBeenCalled()
  })

  it('classifies only known pre-submission coordinator failures as definitive', async () => {
    const submitting = run('submitting')
    const { dependencies, executor, prepared } = setup(submitting)
    dependencies.coordinator.create.mockRejectedValueOnce(
      Object.assign(new Error('Image task preparation failed.'), { code: 'image_task_prepare_failed' }),
    )
    await expect(executor.submit(prepared, context(submitting))).resolves.toEqual({
      disposition: 'failed',
      error: {
        code: 'image_task_prepare_failed',
        message: 'Image task preparation failed.',
        retryable: false,
      },
    })

    dependencies.coordinator.create.mockRejectedValueOnce(
      Object.assign(new Error('Transport outcome unknown.'), { code: 'network' }),
    )
    await expect(executor.submit(prepared, context(submitting))).rejects.toThrow('Transport outcome unknown.')
  })

  it.each(['queued', 'running'] as const)('reconciles a %s task without inventing progress', async (status) => {
    const owner = run(status)
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([task(owner, status)])
    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({ status })
  })

  it('materializes succeeded task artifacts into native controlled local outputs in stable order', async () => {
    const owner = run('running')
    const high = imageArtifact('artifact-high', 2)
    const low = imageArtifact('artifact-low', 0)
    const succeeded = task(owner, 'succeeded', {
      result: { artifactIds: [high.id, low.id], outputCount: 2, failedOutputCount: 1, outputContractVersion: 1 },
      finishedAt: now,
    })
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([succeeded])
    dependencies.artifacts.getArtifact.mockImplementation(async (artifactId) =>
      artifactId === low.id ? low : artifactId === high.id ? high : undefined,
    )

    const result = await executor.reconcile(owner, context(owner))
    expect(result.status).toBe('provider_succeeded')
    expect(result.outputSummary).toEqual({ failedOutputCount: 1 })
    expect(result.artifacts?.map((artifact) => [artifact.id, artifact.outputIndex, artifact.isPrimary])).toEqual([
      ['native-artifact-0', 0, true],
      ['native-artifact-2', 2, false],
    ])
    expect(result.artifacts?.[0]).toMatchObject({
      runId: owner.id,
      workflowId: owner.workflowId,
      nodeId: owner.nodeId,
      mediaKind: 'image',
      role: 'primary',
      locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${low.contentHash}` },
      metadata: {
        storage: 'managed_local',
        mimeType: 'image/png',
      },
    })
    expect(JSON.stringify(result)).not.toMatch(/legacyArtifactId|legacyTaskId|task-1|outputId/u)
    expect(dependencies.artifacts.readArtifact).toHaveBeenCalledWith(low)
    expect(dependencies.artifactMaterializer.materialize).toHaveBeenCalledWith(
      owner,
      expect.arrayContaining([
        expect.objectContaining({ outputIndex: 0, bytes: new Uint8Array([1, 2, 3]) }),
        expect.objectContaining({ outputIndex: 2, bytes: new Uint8Array([1, 2, 3]) }),
      ]),
      expect.any(Object),
      {
        kind: 'fixed',
        mode: 'generation',
        expected: { width: 1024, height: 1024 },
      },
    )
  })

  it('preserves only safe output-size facts from the materializer as a fixed Main error', async () => {
    const owner = run('running')
    const source = imageArtifact('artifact-1', 0)
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([
      task(owner, 'succeeded', { result: { artifactIds: [source.id] } }),
    ])
    dependencies.artifacts.getArtifact.mockResolvedValueOnce(source)
    dependencies.artifactMaterializer.materialize.mockRejectedValueOnce(
      new ImageArtifactMaterializerError('image_output_size_mismatch', {
        outputSize: {
          expected: { width: 1536, height: 2048 },
          actual: { width: 1536, height: 1024 },
        },
      }),
    )

    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({
      status: 'failed',
      error: {
        code: 'image_output_size_mismatch',
        message: 'Image output dimensions do not match the requested output size.',
        retryable: false,
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
      },
    })
  })

  it('fails closed when a succeeded task has missing, duplicate, or foreign outputs', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    const succeeded = task(owner, 'succeeded', { result: { artifactIds: ['artifact-1'] } })
    dependencies.coordinator.list.mockResolvedValue([succeeded])

    await expect(executor.reconcile(owner, context(owner))).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'image_task_output_invalid', retryable: false },
    })

    dependencies.artifacts.getArtifact.mockResolvedValueOnce(imageArtifact('artifact-1', 0, { taskId: 'other-task' }))
    await expect(executor.reconcile(owner, context(owner))).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'image_task_output_invalid', retryable: false },
    })
  })

  it.each([-1, 1.5, 3])('fails closed for an invalid failed output count of %s', async (failedOutputCount) => {
    const owner = run('running')
    const source = imageArtifact('artifact-1', 0)
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([
      task(owner, 'succeeded', { result: { artifactIds: [source.id], failedOutputCount } }),
    ])
    dependencies.artifacts.getArtifact.mockResolvedValueOnce(source)

    await expect(executor.reconcile(owner, context(owner))).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'image_task_output_invalid', retryable: false },
    })
  })

  it('maps terminal task errors and cancellation without leaking request details', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([
      task(owner, 'failed', {
        error: {
          code: 'provider_rejected',
          message: 'Provider rejected the image request.',
          status: 429,
          endpoint: 'https://secret.example/path?token=secret',
        },
      }),
    ])
    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({
      status: 'failed',
      error: {
        code: 'provider_rejected',
        message: 'Provider rejected the image request.',
        retryable: true,
        providerCode: 'provider_rejected',
        providerFailureCategory: 'quota',
        providerDiagnosticCategory: 'quota',
      },
    })

    dependencies.coordinator.list.mockResolvedValueOnce([
      task(owner, 'failed', {
        error: {
          code: 'image_output_size_mismatch',
          message: 'Provider response dimensions did not match.',
          outputSize: {
            expectedWidth: 1536,
            expectedHeight: 2048,
            actualWidth: 1536,
            actualHeight: 1024,
          },
          endpoint: 'https://provider.example/private?api_key=sentinel',
          rawResponse: '{"private":"response-sentinel"}',
          filePath: 'C:\\private\\output.png',
          contentHash: 'f'.repeat(64),
        } as unknown as NonNullable<ImageTask['error']>,
      }),
    ])
    const mismatch = await executor.reconcile(owner, context(owner))
    expect(mismatch).toEqual({
      status: 'failed',
      error: {
        code: 'image_output_size_mismatch',
        message: 'Image output dimensions do not match the requested output size.',
        retryable: false,
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
      },
    })
    expect(JSON.stringify(mismatch)).not.toMatch(/provider\.example|response-sentinel|C:\\private|f{64}/u)

    dependencies.coordinator.list.mockResolvedValueOnce([task(owner, 'cancelled')])
    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({
      status: 'cancelled',
      cancellationReason: 'user',
    })
  })

  it('projects only closed categories for terminal provider rejections', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([
      task(owner, 'failed', {
        error: {
          code: 'image2_upstream_error',
          message: 'Provider rejected a source image.',
          status: 400,
          upstreamCode: 'invalid_image',
          endpoint: 'https://secret.example/edits?token=secret',
        },
      }),
    ])

    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({
      status: 'failed',
      error: {
        code: 'image2_upstream_error',
        message:
          "Image provider rejected the request (HTTP 400). Check the model ID, image size and optional parameters against this provider's API contract. The status alone does not identify the invalid field; no automatic retry was sent.",
        retryable: false,
        providerCode: 'image2_upstream_error',
        providerFailureCategory: 'request_rejected',
        providerDiagnosticCategory: 'provider_input_rejected',
      },
    })
  })

  it('keeps a 503 distinct from parameter rejection without leaking saved upstream messages', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([
      task(owner, 'failed', {
        error: {
          code: 'image2_upstream_error',
          status: 503,
          message: 'private prompt https://user:password@provider/secret',
          upstreamCode: 'private_secret',
        },
      }),
    ])
    const result = await executor.reconcile(owner, context(owner))
    expect(result).toMatchObject({
      status: 'failed',
      error: {
        retryable: true,
        message:
          'Image provider is temporarily unavailable (HTTP 503). Retry manually later; check the provider task or billing history first if submission acceptance is unclear.',
        providerCode: 'image2_upstream_error',
      },
    })
    expect(JSON.stringify(result)).not.toMatch(/private|password|provider_input_rejected|request_rejected/)
    expect(dependencies.coordinator.create).not.toHaveBeenCalled()
  })

  it('projects protocol failures as a closed diagnostic category', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([
      task(owner, 'failed', {
        error: {
          code: 'image2_protocol_error',
          message: 'Provider response was invalid.',
          status: 200,
          endpoint: 'https://secret.example/images',
        },
      }),
    ])

    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({
      status: 'failed',
      error: {
        code: 'image2_protocol_error',
        message:
          'Image provider returned an invalid response. Check that the API URL and selected model use the supported image protocol.',
        retryable: false,
        providerCode: 'image2_protocol_error',
        providerDiagnosticCategory: 'provider_protocol',
      },
    })
  })

  it('keeps an image provider timeout submission_unknown so recovery cannot replay it', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([
      task(owner, 'submission_unknown', {
        error: {
          code: 'image2_request_timeout',
          message: 'Image provider request timed out; upstream acceptance and charging are unknown.',
        },
      }),
    ])

    await expect(executor.reconcile(owner, context(owner))).resolves.toEqual({ status: 'submission_unknown' })
  })

  it('fails reconciliation for missing or wrong-origin durable tasks', async () => {
    const owner = run('queued')
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([])
    await expect(executor.reconcile(owner, context(owner))).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'image_task_output_invalid', message: expect.stringContaining('unavailable') },
    })

    dependencies.coordinator.list.mockResolvedValueOnce([
      task(owner, 'queued', {
        request: {
          ...task(owner).request,
          origin: { kind: 'workflow', workflowId: owner.workflowId, nodeId: 'other-node', runId: owner.id },
        },
      }),
    ])
    await expect(executor.reconcile(owner, context(owner))).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'image_task_output_invalid', message: expect.stringContaining('origin') },
    })
  })

  it('maps coordinator cancellation results and refuses unrelated tasks', async () => {
    const owner = run('running')
    const { dependencies, executor } = setup(owner)
    await expect(executor.cancel(owner, context(owner))).resolves.toEqual({ disposition: 'cancelled' })

    dependencies.coordinator.cancel.mockResolvedValueOnce(task(owner, 'succeeded'))
    await expect(executor.cancel(owner, context(owner))).resolves.toEqual({ disposition: 'already_terminal' })

    dependencies.coordinator.cancel.mockResolvedValueOnce(
      task(owner, 'cancelled', {
        request: {
          ...task(owner).request,
          origin: { kind: 'workflow', workflowId: owner.workflowId, nodeId: 'other-node', runId: owner.id },
        },
      }),
    )
    await expect(executor.cancel(owner, context(owner))).resolves.toEqual({ disposition: 'unknown' })
  })

  it('rebuilds finalizing artifacts from the durable task through the read-only legacy byte adapter', async () => {
    const owner = run('finalizing')
    const artifact = imageArtifact('artifact-1', 0)
    const succeeded = task(owner, 'succeeded', { result: { artifactIds: [artifact.id] } })
    const { dependencies, executor } = setup(owner)
    dependencies.coordinator.list.mockResolvedValueOnce([succeeded])
    dependencies.artifacts.getArtifact.mockResolvedValueOnce(artifact)

    await expect(executor.materialize(owner, context(owner))).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'native-artifact-0',
          locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${artifact.contentHash}` },
        }),
      ]),
    )
  })
})

describe('projectImageTaskArtifacts', () => {
  it('uses legacy artifacts only as a read-only byte source while returning native V2 identities', async () => {
    const owner = run('finalizing')
    const artifact = imageArtifact('legacy-artifact', 0)
    const succeeded = task(owner, 'succeeded', { result: { artifactIds: [artifact.id] } })
    const materializer = nativeArtifactMaterializer()
    const projected = await projectImageTaskArtifacts(
      owner,
      succeeded,
      {
        getArtifact: async () => artifact,
        readArtifact: async () => new Uint8Array([1, 2, 3]),
      },
      materializer,
      context(owner),
    )
    expect(projected).toHaveLength(1)
    expect(projected[0]).toEqual(
      expect.objectContaining<Partial<GenerationArtifact>>({
        id: 'native-artifact-0',
        runId: owner.id,
      }),
    )
    expect(JSON.stringify(projected)).not.toContain('legacy-artifact')
  })
})

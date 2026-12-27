import {
  type CreateImageTaskRequest,
  createImageTask,
  type ImageArtifact,
  type ImageProviderProfile,
  type ImageTask,
  type ImageTaskEvent,
  markImageTaskRunning,
  type ResolvedImageProviderRequest,
  type ResolvedImageReferenceInput,
} from '@hoodmagic/image-core'
import type { Image2GenerateResult } from '@hoodmagic/provider-adapters'
import { createDefaultVideoToolData, type VideoToolData } from '@hoodmagic/storage'
import { describe, expect, it, vi } from 'vitest'
import { MediaProviderAdmissionCoordinator } from '../media/mediaProviderAdmission'
import { ImageArtifactStoreError } from './imageArtifactStore'
import type { PreparedImageProviderRequest } from './imageProviderService'
import { ImageProviderServiceError } from './imageProviderService.errors'
import { ImageTaskCoordinator } from './imageTaskCoordinator'
import { ImageTaskEventBus } from './imageTaskEventBus'
import { installCanonicalUsageReceiptWriter, type CanonicalUsageReceipt } from '../usage/CanonicalUsageReceiptEvents'
import type { ImageProviderExecutionOptions } from './imageProviderService.types'
import { createCreativeProjectAdmissionBarrier } from '../creative/CreativeProjectAdmissionBarrier'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const waitFor = async (predicate: () => boolean | Promise<boolean>): Promise<void> => {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error('waitFor timed out')
}

class MemoryDataStore {
  data: VideoToolData
  readonly snapshots: VideoToolData[] = []
  readonly log: string[]
  private transactionTail: Promise<void> = Promise.resolve()
  private nextTransactionGate: (() => Promise<void>) | undefined

  constructor(data: VideoToolData, log: string[] = []) {
    this.data = structuredClone(data)
    this.log = log
  }

  async read(): Promise<VideoToolData> {
    await this.transactionTail
    return structuredClone(this.data)
  }

  async transact(mutator: (data: VideoToolData) => VideoToolData | Promise<VideoToolData>): Promise<VideoToolData> {
    const gate = this.nextTransactionGate
    this.nextTransactionGate = undefined
    if (gate) await gate()
    const operation = this.transactionTail.then(async () => {
      this.data = structuredClone(await mutator(structuredClone(this.data)))
      this.snapshots.push(structuredClone(this.data))
      const latest = this.data.imageTasks.at(-1)
      this.log.push(`persist:${latest?.id ?? 'none'}:${latest?.status ?? 'none'}`)
      return structuredClone(this.data)
    })
    this.transactionTail = operation.then(
      () => undefined,
      () => undefined,
    )
    return operation
  }

  gateNextTransaction(entered: ReturnType<typeof deferred<void>>, resume: ReturnType<typeof deferred<void>>): void {
    this.nextTransactionGate = async () => {
      entered.resolve(undefined)
      await resume.promise
    }
  }
}

const providerProfile = (id: string, concurrency: number, modelId = `model-${id}`): ImageProviderProfile => ({
  id,
  name: `Provider ${id}`,
  adapterKind: 'openai-images-compatible',
  baseUrl: `https://${id}.example.test`,
  credentialId: `credential-${id}`,
  defaultModelConfigId: modelId,
  modelConfigs: [
    {
      id: modelId,
      label: `Model ${id}`,
      upstreamModel: `opaque/${id}`,
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: true },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['low'],
      supportedFormats: ['png'],
      maxOutputCount: 4,
      maxReferenceImages: 4,
    },
  ],
  timeoutMs: 20_000,
  concurrency,
  sendOutputFormat: true,
  sendResponseFormat: false,
  enabled: true,
})

const initialData = (
  profiles: ImageProviderProfile[] = [providerProfile('profile-a', 1), providerProfile('profile-b', 1)],
): VideoToolData => ({
  ...createDefaultVideoToolData(),
  imageProviderProfiles: profiles,
})

const request = (
  providerProfileId = 'profile-a',
  overrides: Partial<CreateImageTaskRequest> = {},
): CreateImageTaskRequest => ({
  providerProfileId,
  modelConfigId: `model-${providerProfileId}`,
  prompt: `Prompt for ${providerProfileId}`,
  size: '1024x1024',
  quality: 'low',
  outputFormat: 'png',
  count: 1,
  origin: { kind: 'chat', workspaceItemId: `chat-${providerProfileId}` },
  ...overrides,
})

const resolvedRequest = (providerProfileId = 'profile-a'): ResolvedImageProviderRequest => {
  const { referenceImages: _references, mask: _mask, ...safeRequest } = request(providerProfileId)
  return {
    ...safeRequest,
    origin: { kind: 'workflow', workflowId: 'workflow', nodeId: 'image', runId: 'run' },
    upstreamModel: `opaque/${providerProfileId}`,
    configurationFingerprint: 'fingerprint-1',
  }
}

const resolvedReference = (referenceId: string): ResolvedImageReferenceInput => ({
  source: 'staged_file',
  referenceId,
  name: `${referenceId}.png`,
  mimeType: 'image/png',
  size: 12,
  width: 2,
  height: 2,
  filePath: `C:\\private-staging\\${referenceId}.png`,
})

const result = (
  images: Image2GenerateResult['images'] = [{ url: 'https://provider/result.png' }],
): Image2GenerateResult => ({
  images,
  request: { model: 'opaque', size: '1024x1024', n: images.length },
})

const artifact = (taskId: string, outputIndex: number, revisedPrompt?: string): ImageArtifact => ({
  id: `artifact-${taskId}-${outputIndex}`,
  taskId,
  outputId: `output-${taskId}-${outputIndex}`,
  outputIndex,
  filePath: `C:\\private-artifacts\\${taskId}-${outputIndex}.png`,
  fileUrl: `file:///C:/private-artifacts/${taskId}-${outputIndex}.png`,
  mimeType: 'image/png',
  width: 2,
  height: 2,
  sizeBytes: 12,
  source: 'provider_url',
  contentHash: `hash-${taskId}-${outputIndex}`,
  contentIdentity: `sha256:hash-${taskId}-${outputIndex}`,
  ...(revisedPrompt !== undefined ? { revisedPrompt } : {}),
  promotions: [],
  createdAt: '2026-07-17T00:00:00.000Z',
})

type HarnessOptions = {
  data?: VideoToolData
  ids?: string[]
  fingerprints?: (taskId: string, call: number) => string
  execute?: (prepared: PreparedImageProviderRequest, signal?: AbortSignal) => Promise<Image2GenerateResult>
  persist?: (
    taskId: string,
    outputIndex: number,
    image: Image2GenerateResult['images'][number],
  ) => Promise<ImageArtifact>
  acquire?: (referenceIds: readonly string[], taskId: string) => Promise<ResolvedImageReferenceInput[]>
  beforePrepare?: (request: CreateImageTaskRequest, taskId: string, call: number) => Promise<void>
  providerAdmission?: MediaProviderAdmissionCoordinator
}

const harness = (options: HarnessOptions = {}) => {
  const log: string[] = []
  const dataStore = new MemoryDataStore(options.data ?? initialData(), log)
  const ids = [...(options.ids ?? ['task-1', 'task-2', 'task-3', 'task-4'])]
  const prepareCalls = new Map<string, number>()
  const stagingService = {
    acquire: vi.fn(
      options.acquire ??
        (async (referenceIds: readonly string[], taskId: string) => {
          log.push(`acquire:${taskId}:${referenceIds.join(',')}`)
          return referenceIds.map(resolvedReference)
        }),
    ),
    releaseTask: vi.fn(async (taskId: string) => {
      log.push(`release:${taskId}`)
    }),
  }
  const providerService = {
    prepare: vi.fn(
      async (
        publicRequest: CreateImageTaskRequest,
        context: {
          taskId: string
          resolvedReferences: readonly ResolvedImageReferenceInput[]
          resolvedMask?: ResolvedImageReferenceInput
        },
      ): Promise<PreparedImageProviderRequest> => {
        const call = (prepareCalls.get(context.taskId) ?? 0) + 1
        prepareCalls.set(context.taskId, call)
        log.push(`prepare:${context.taskId}:${call}`)
        await options.beforePrepare?.(publicRequest, context.taskId, call)
        const { referenceImages: _references, mask: _mask, ...safeRequest } = publicRequest
        const resolved: ResolvedImageProviderRequest = {
          ...safeRequest,
          upstreamModel: publicRequest.runtimeBinding?.upstreamModel ?? `opaque/${publicRequest.providerProfileId}`,
          configurationFingerprint: options.fingerprints?.(context.taskId, call) ?? 'fingerprint-1',
          ...(context.resolvedReferences.length > 0 ? { referenceImages: context.resolvedReferences } : {}),
          ...(context.resolvedMask ? { mask: context.resolvedMask } : {}),
        }
        return {
          task: createImageTask(resolved, { taskId: context.taskId }),
          resolvedRequest: resolved,
          execution: {
            adapterId: publicRequest.runtimeBinding?.adapterId ?? 'openai.images',
            baseUrl: `https://${publicRequest.providerProfileId}.example.test`,
            credentialId: `credential-${publicRequest.providerProfileId}`,
            timeoutMs: 20_000,
            sendOutputFormat: true,
            sendResponseFormat: false,
          },
        }
      },
    ),
    execute: vi.fn(async (prepared: PreparedImageProviderRequest, executionOptions?: { signal?: AbortSignal }) => {
      log.push(`provider:${prepared.task.id}`)
      return options.execute ? options.execute(prepared, executionOptions?.signal) : result()
    }),
  }
  const artifactStore = {
    persist: vi.fn(async (taskId: string, outputIndex: number, image: Image2GenerateResult['images'][number]) => {
      log.push(`artifact:${taskId}:${outputIndex}`)
      return options.persist
        ? options.persist(taskId, outputIndex, image)
        : artifact(taskId, outputIndex, image.revisedPrompt)
    }),
  }
  const eventBus = new ImageTaskEventBus()
  const events: ImageTaskEvent[] = []
  eventBus.subscribe((event) => {
    log.push(`event:${event.type}:${event.task.id}`)
    events.push(event)
  })
  const coordinator = new ImageTaskCoordinator({
    dataStore,
    stagingService,
    providerService,
    artifactStore,
    eventBus,
    createTaskId: () => ids.shift() ?? 'generated-task',
    ...(options.providerAdmission ? { providerAdmission: options.providerAdmission } : {}),
  } as never)
  return {
    coordinator,
    dataStore,
    stagingService,
    providerService,
    artifactStore,
    eventBus,
    events,
    log,
  }
}

const waitForTerminal = async (setup: ReturnType<typeof harness>, taskId: string): Promise<ImageTask> => {
  let found: ImageTask | undefined
  await waitFor(async () => {
    found = (await setup.coordinator.list()).find((candidate) => candidate.id === taskId)
    return Boolean(found && ['succeeded', 'failed', 'cancelled', 'submission_unknown'].includes(found.status))
  })
  return found!
}

describe('ImageTaskCoordinator creation and scheduling', () => {
  it('holds project deletion admission across native Chat preparation until its task is durable, then releases without waiting for generation', async () => {
    const entered = deferred<void>(), proceed = deferred<void>(), remote = deferred<Image2GenerateResult>()
    const setup = harness({ ids: ['project-pending-image'], beforePrepare: async (_request, _taskId, call) => { if (call === 1) { entered.resolve(undefined); await proceed.promise } }, execute: async () => remote.promise })
    const barrier = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: () => [] })
    const remove = setup.coordinator.registerCreationAdmissionGuard(({ request: input }) => barrier.acquireResolved(async () => input.origin.kind === 'chat' && input.origin.workspaceItemId === 'chat-profile-a' ? ['A'] : []))
    try {
      const creation = setup.coordinator.create(request()); await entered.promise
      const preflight = vi.fn(async () => { expect((await setup.dataStore.read()).imageTasks.some(task => task.id === 'project-pending-image')).toBe(true) })
      const deletion = barrier.runDeletion('A', preflight)
      await expect(setup.coordinator.create(request())).rejects.toMatchObject({ code: 'project_deletion_in_progress' })
      expect(preflight).not.toHaveBeenCalled(); expect(setup.stagingService.acquire).toHaveBeenCalledTimes(1)
      proceed.resolve(undefined); const task = await creation; await deletion
      expect(preflight).toHaveBeenCalledTimes(1)
      remote.resolve(result()); await waitForTerminal(setup, task.id)
      remove()
    } finally { proceed.resolve(undefined); remote.resolve(result()); await setup.coordinator.dispose() }
  })

  it('rejects a stale Chat ownership lookup after deletion and permits explicit creation after guard removal', async () => {
    const setup = harness(), answer = deferred<readonly string[]>(), entered = deferred<void>(), barrier = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: () => [] })
    const remove = setup.coordinator.registerCreationAdmissionGuard(() => barrier.acquireResolved(async () => { entered.resolve(undefined); return answer.promise }))
    try {
      const pending = setup.coordinator.create(request()); await entered.promise
      await barrier.runDeletion('A', async () => undefined); answer.resolve(['A'])
      await expect(pending).rejects.toMatchObject({ code: 'project_admission_stale' })
      expect(setup.stagingService.acquire).not.toHaveBeenCalled(); expect(setup.providerService.prepare).not.toHaveBeenCalled(); expect(setup.providerService.execute).not.toHaveBeenCalled()
      expect((await setup.dataStore.read()).imageTasks).toHaveLength(0)
      remove(); const task = await setup.coordinator.create(request()); await waitForTerminal(setup, task.id)
    } finally { answer.resolve([]); remove(); await setup.coordinator.dispose() }
  })

  it('journals one provider usage receipt before saving a multi-image task', async () => {
    const setup = harness({ ids: ['multi-image-usage'] })
    const receipt = vi.fn(async (_value: CanonicalUsageReceipt) => { setup.log.push('usage-journal') })
    const uninstall = installCanonicalUsageReceiptWriter(receipt)
    setup.providerService.execute.mockImplementation(async (_prepared, options?: ImageProviderExecutionOptions) => {
      await options?.onUsage?.({ contract: 'openai-images', payload: { usage: { input_tokens: 0, output_tokens: 12, total_tokens: 12 } } })
      return result([{ url: 'https://provider/result-1.png' }, { url: 'https://provider/result-2.png' }])
    })
    try {
      const created = await setup.coordinator.create(request('profile-a', { count: 2 }))
      const completed = await waitForTerminal(setup, created.id)
      expect(completed.result?.outputCount).toBe(2)
      expect(receipt).toHaveBeenCalledOnce()
      expect(receipt.mock.calls[0]?.[0]).toMatchObject({ target: { kind: 'legacy_image_task', id: created.id }, metrics: [{ name: 'input_tokens', value: 0 }, { name: 'output_tokens', value: 12 }, { name: 'total_tokens', value: 12 }] })
      expect(setup.log.indexOf('usage-journal')).toBeLessThan(setup.log.findIndex(entry => entry.startsWith('artifact:')))
    } finally {
      await setup.coordinator.dispose()
      uninstall()
    }
  })
  it('holds provider admission from initial prepare through queued persistence', async () => {
    const admission = new MediaProviderAdmissionCoordinator()
    const prepareEntered = deferred<void>()
    const resumePrepare = deferred<void>()
    const setup = harness({
      ids: ['admitted-task'],
      providerAdmission: admission,
      beforePrepare: async (_request, _taskId, call) => {
        if (call !== 1) return
        prepareEntered.resolve(undefined)
        await resumePrepare.promise
      },
    })

    const creation = setup.coordinator.create(request('profile-a'))
    await prepareEntered.promise
    let mutationEntered = false
    const mutation = admission.run('profile-a', async () => {
      mutationEntered = true
      setup.log.push('mutation:profile-a')
    })
    await Promise.resolve()
    await Promise.resolve()
    const mutationWasBlocked = !mutationEntered

    resumePrepare.resolve(undefined)
    const created = await creation
    await mutation
    await waitForTerminal(setup, created.id)

    expect(mutationWasBlocked).toBe(true)
    expect(setup.log.indexOf(`persist:${created.id}:queued`)).toBeLessThan(setup.log.indexOf('mutation:profile-a'))
  })

  it('waits for an earlier provider mutation before preparing an image task', async () => {
    const admission = new MediaProviderAdmissionCoordinator()
    const mutationEntered = deferred<void>()
    const resumeMutation = deferred<void>()
    const mutation = admission.run('profile-a', async () => {
      mutationEntered.resolve(undefined)
      await resumeMutation.promise
    })
    await mutationEntered.promise
    const setup = harness({ providerAdmission: admission })

    const creation = setup.coordinator.create(request('profile-a'))
    await Promise.resolve()
    await Promise.resolve()
    const preparedBeforeMutationFinished = setup.providerService.prepare.mock.calls.length > 0

    resumeMutation.resolve(undefined)
    await mutation
    const created = await creation
    await waitForTerminal(setup, created.id)

    expect(preparedBeforeMutationFinished).toBe(false)
    expect(setup.providerService.prepare).toHaveBeenCalled()
  })

  it('passes one generated ID unchanged through ordered reference/mask acquire, prepare, persist, and lease release', async () => {
    const setup = harness({ ids: ['main-task-id'] })
    const created = await setup.coordinator.create(
      request('profile-a', {
        referenceImages: [
          { source: 'staged_file', referenceId: 'reference-2' },
          { source: 'staged_file', referenceId: 'reference-1' },
        ],
        mask: { source: 'staged_file', referenceId: 'mask-1' },
        editMode: 'masked_edit',
      }),
    )
    const terminal = await waitForTerminal(setup, created.id)

    expect(created.id).toBe('main-task-id')
    expect(setup.stagingService.acquire.mock.calls).toEqual([
      [['reference-2', 'reference-1'], 'main-task-id'],
      [['mask-1'], 'main-task-id'],
      [['reference-2', 'reference-1'], 'main-task-id'],
      [['mask-1'], 'main-task-id'],
    ])
    expect(setup.providerService.prepare.mock.calls[0]?.[1]).toMatchObject({
      taskId: 'main-task-id',
      resolvedReferences: [
        expect.objectContaining({ referenceId: 'reference-2' }),
        expect.objectContaining({ referenceId: 'reference-1' }),
      ],
      resolvedMask: expect.objectContaining({ referenceId: 'mask-1' }),
    })
    expect(setup.artifactStore.persist).toHaveBeenCalledWith(
      'main-task-id',
      0,
      expect.objectContaining({ url: 'https://provider/result.png' }),
      { kind: 'provider_defined', mode: 'masked_edit' },
    )
    expect(terminal.status).toBe('succeeded')
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith('main-task-id')
  })

  it('persists queued before created delivery, return observation, or Provider execution', async () => {
    const setup = harness()
    const created = await setup.coordinator.create(request())
    expect(created.status).toBe('queued')
    await waitForTerminal(setup, created.id)

    const queuedPersist = setup.log.indexOf(`persist:${created.id}:queued`)
    const createdEvent = setup.log.indexOf(`event:created:${created.id}`)
    const provider = setup.log.indexOf(`provider:${created.id}`)
    expect(queuedPersist).toBeGreaterThanOrEqual(0)
    expect(queuedPersist).toBeLessThan(createdEvent)
    expect(createdEvent).toBeLessThan(provider)
    for (const status of ['queued', 'running', 'succeeded'] as const) {
      const snapshot = setup.dataStore.snapshots.find((candidate) =>
        candidate.imageTasks.some((task) => task.id === created.id && task.status === status),
      )
      expect(snapshot?.usageRecords).toContainEqual(
        expect.objectContaining({
          taskId: created.id,
          mediaKind: 'image',
          status,
        }),
      )
    }
    expect(setup.dataStore.data.usageRecords).toContainEqual(
      expect.objectContaining({
        taskId: created.id,
        requestedImages: 1,
        successfulImages: 1,
      }),
    )
  })

  it('runs per-profile FIFO at configured concurrency while different profiles run independently', async () => {
    const gates = new Map<string, ReturnType<typeof deferred<Image2GenerateResult>>>()
    const starts: string[] = []
    const setup = harness({
      ids: ['a-1', 'a-2', 'b-1'],
      execute: async (prepared) => {
        starts.push(prepared.task.id)
        const gate = deferred<Image2GenerateResult>()
        gates.set(prepared.task.id, gate)
        return gate.promise
      },
    })
    await setup.coordinator.create(request('profile-a'))
    await setup.coordinator.create(request('profile-a'))
    await setup.coordinator.create(request('profile-b'))
    await waitFor(() => starts.length === 2)
    expect(starts).toEqual(['a-1', 'b-1'])

    gates.get('a-1')!.resolve(result())
    await waitFor(() => starts.includes('a-2'))
    expect(starts).toEqual(['a-1', 'b-1', 'a-2'])
    gates.get('a-2')!.resolve(result())
    gates.get('b-1')!.resolve(result())
    await Promise.all(['a-1', 'a-2', 'b-1'].map((id) => waitForTerminal(setup, id)))
  })

  it('uses configured concurrency above one and safely falls back to one for invalid persisted values', async () => {
    const gates = new Map<string, ReturnType<typeof deferred<Image2GenerateResult>>>()
    const starts: string[] = []
    const data = initialData([providerProfile('profile-a', 2), providerProfile('profile-b', 0)])
    const setup = harness({
      data,
      ids: ['a-1', 'a-2', 'a-3', 'b-1', 'b-2'],
      execute: async (prepared) => {
        starts.push(prepared.task.id)
        const gate = deferred<Image2GenerateResult>()
        gates.set(prepared.task.id, gate)
        return gate.promise
      },
    })
    await Promise.all([
      setup.coordinator.create(request('profile-a')),
      setup.coordinator.create(request('profile-a')),
      setup.coordinator.create(request('profile-a')),
      setup.coordinator.create(request('profile-b')),
      setup.coordinator.create(request('profile-b')),
    ])
    await waitFor(() => starts.length === 3)
    expect(starts).toEqual(expect.arrayContaining(['a-1', 'a-2', 'b-1']))
    expect(starts).not.toContain('a-3')
    expect(starts).not.toContain('b-2')

    for (const id of ['a-1', 'a-2', 'b-1']) gates.get(id)!.resolve(result())
    await waitFor(() => starts.includes('a-3') && starts.includes('b-2'))
    gates.get('a-3')!.resolve(result())
    gates.get('b-2')!.resolve(result())
    await Promise.all(['a-1', 'a-2', 'a-3', 'b-1', 'b-2'].map((id) => waitForTerminal(setup, id)))
  })

  it('releases a failed slot and never automatically retries Provider rejection', async () => {
    let attempts = 0
    const setup = harness({
      ids: ['first', 'second'],
      execute: async () => {
        attempts += 1
        if (attempts === 1) {
          throw Object.assign(new Error('private provider failure sentinel'), {
            code: 'provider_private_code',
          })
        }
        return result()
      },
    })
    await setup.coordinator.create(request())
    await setup.coordinator.create(request())
    expect(await waitForTerminal(setup, 'first')).toMatchObject({
      status: 'failed',
      error: {
        code: 'image_provider_request_failed',
        message: 'Image provider request failed; upstream acceptance and charging may be unknown.',
      },
    })
    expect((await waitForTerminal(setup, 'second')).status).toBe('succeeded')
    expect(JSON.stringify(setup.dataStore.data.imageTasks)).not.toMatch(
      /private provider failure sentinel|provider_private_code/,
    )
    expect(setup.providerService.execute).toHaveBeenCalledTimes(2)
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith('first')
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith('second')
  })

  it('persists a classified provider rejection without retaining provider details or URLs', async () => {
    const setup = harness({
      execute: async () => {
        throw new ImageProviderServiceError({
          code: 'image2_upstream_error',
          message: 'Provider rejected prompt: private image prompt',
          status: 429,
          upstreamCode: 'rate_limit',
          endpoint: 'https://images.example.test/v1/images/generations',
          requestSummary: {
            model: 'b15-image-model',
            size: '1024x1024',
            quality: 'high',
            outputFormat: 'png',
            responseFormat: 'b64_json',
            finalEndpoint: 'https://images.example.test/v1/images/generations',
          },
        })
      },
    })

    const created = await setup.coordinator.create(request())
    await expect(waitForTerminal(setup, created.id)).resolves.toMatchObject({
      status: 'failed',
      error: {
        code: 'image2_upstream_error',
        message:
          'Image provider rate or quota limit reached (HTTP 429). Check account limits and retry manually after waiting.',
        status: 429,
        upstreamCode: 'rate_limit',
      },
    })
    const serialized = JSON.stringify(setup.dataStore.data.imageTasks)
    expect(serialized).not.toContain('private image prompt')
    expect(serialized).not.toContain('images.example.test')
  })

  it('records transport timeouts as submission_unknown without an automatic retry', async () => {
    const setup = harness({
      execute: async () => {
        throw new ImageProviderServiceError({
          code: 'image2_request_timeout',
          message: 'Provider timed out after private prompt upload',
          endpoint: 'https://images.example.test/v1/images/generations',
        })
      },
    })

    const created = await setup.coordinator.create(request())
    await expect(waitForTerminal(setup, created.id)).resolves.toMatchObject({
      status: 'submission_unknown',
      error: {
        code: 'image2_request_timeout',
        message:
          'Image provider request timed out; upstream acceptance and charging are unknown. Check provider history before retrying manually.',
      },
    })
    expect(setup.providerService.execute).toHaveBeenCalledTimes(1)
    expect(setup.events).toContainEqual(
      expect.objectContaining({ type: 'submission_unknown', task: expect.objectContaining({ id: created.id }) }),
    )
    expect(JSON.stringify(setup.dataStore.data.imageTasks)).not.toContain('private prompt')
    await waitFor(async () => (await setup.coordinator.listProviderConfigurationTaskReferences())[0]?.responsibility === 'historical_unknown')
    const restart = harness({data: setup.dataStore.data})
    await restart.coordinator.recover()
    expect(await restart.coordinator.listProviderConfigurationTaskReferences()).toEqual([expect.objectContaining({taskId: created.id, responsibility: 'historical_unknown'})])
    expect(restart.providerService.execute).not.toHaveBeenCalled()
    expect((await restart.coordinator.list())[0]?.status).toBe('submission_unknown')
  })

  it('re-reads and re-prepares before execution and fails closed on a changed fingerprint', async () => {
    const setup = harness({
      fingerprints: (_taskId, call) => (call === 1 ? 'fingerprint-before' : 'fingerprint-after'),
    })
    const created = await setup.coordinator.create(request())
    const failed = await waitForTerminal(setup, created.id)
    expect(failed).toMatchObject({
      status: 'failed',
      error: { code: 'image_task_configuration_changed' },
    })
    expect(setup.providerService.prepare).toHaveBeenCalledTimes(2)
    expect(setup.providerService.execute).not.toHaveBeenCalled()
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith(created.id)
  })
})

describe('ImageTaskCoordinator outputs and terminal races', () => {
  it('persists each distinct output in stable order and commits result, artifacts and evidence atomically', async () => {
    const setup = harness({
      execute: async () =>
        result([
          { url: 'https://provider/0.png', revisedPrompt: 'revised zero' },
          { b64Json: 'base64-one', revisedPrompt: 'revised one' },
          { url: 'https://provider/2.png', revisedPrompt: 'revised two' },
        ]),
      persist: async (taskId, outputIndex, image) => {
        if (outputIndex === 1)
          throw Object.assign(new Error('C:\\private\\failure'), { code: 'image_artifact_write_failed' })
        return { ...artifact(taskId, outputIndex, image.revisedPrompt), width: 1024, height: 1024 }
      },
    })
    const created = await setup.coordinator.create(request('profile-a', { count: 3 }))
    const terminal = await waitForTerminal(setup, created.id)

    expect(setup.artifactStore.persist.mock.calls.map((call) => [call[1], call[2].revisedPrompt])).toEqual([
      [0, 'revised zero'],
      [1, 'revised one'],
      [2, 'revised two'],
    ])
    expect(terminal).toMatchObject({
      status: 'succeeded',
      result: {
        artifactIds: [`artifact-${created.id}-0`, `artifact-${created.id}-2`],
        outputCount: 2,
        failedOutputCount: 1,
        warnings: [
          {
            code: 'image_output_persist_failed',
            message: 'Image output 2 could not be persisted.',
          },
        ],
      },
    })
    expect(JSON.stringify(terminal)).not.toMatch(/private|image_artifact_write_failed/)
    expect(setup.dataStore.data.imageArtifacts.map((item) => item.outputIndex)).toEqual([0, 2])
    expect(
      setup.dataStore.snapshots.some(
        (snapshot) =>
          snapshot.imageArtifacts.some((item) => item.outputIndex === 0) &&
          snapshot.imageTasks.find((item) => item.id === created.id)?.status === 'running',
      ),
    ).toBe(false)
    expect(
      setup.dataStore.snapshots.some(
        (snapshot) =>
          snapshot.imageTasks.find((item) => item.id === created.id)?.status === 'succeeded' &&
          snapshot.imageArtifacts.filter((item) => item.taskId === created.id).length !== 2,
      ),
    ).toBe(false)
  })

  it('counts short results as failed outputs and never fabricates missing artifacts', async () => {
    const setup = harness({
      execute: async () => result([{ url: 'https://provider/only.png' }]),
    })
    const created = await setup.coordinator.create(request('profile-a', { count: 3 }))
    const terminal = await waitForTerminal(setup, created.id)
    expect(terminal).toMatchObject({
      status: 'succeeded',
      result: { outputCount: 1, failedOutputCount: 2 },
    })
    expect(setup.artifactStore.persist).toHaveBeenCalledTimes(1)
    expect(setup.dataStore.data.imageArtifacts).toHaveLength(1)
  })

  it('fails with a stable zero-success error and retains no fabricated artifact', async () => {
    const setup = harness({ execute: async () => result([]) })
    const created = await setup.coordinator.create(request())
    const terminal = await waitForTerminal(setup, created.id)
    expect(terminal).toMatchObject({
      status: 'failed',
      error: { code: 'image_no_successful_outputs' },
    })
    expect(setup.artifactStore.persist).not.toHaveBeenCalled()
    expect(setup.providerService.execute).toHaveBeenCalledTimes(1)
  })

  it('emits failed without replacing prior artifacts when every output is corrupt', async () => {
    const prior = artifact('prior-task', 0)
    const setup = harness({
      data: {
        ...initialData(),
        imageArtifacts: [prior],
      },
      persist: async () => {
        throw new ImageArtifactStoreError('invalid_image_binary')
      },
    })

    const created = await setup.coordinator.create(request())
    const terminal = await waitForTerminal(setup, created.id)

    expect(terminal).toMatchObject({
      status: 'failed',
      error: {
        code: 'image_no_successful_outputs',
        message: 'The image provider returned no output that could be persisted.',
      },
    })
    expect(setup.events).toContainEqual(
      expect.objectContaining({ type: 'failed', task: expect.objectContaining({ id: created.id }) }),
    )
    expect(setup.events).not.toContainEqual(
      expect.objectContaining({ type: 'succeeded', task: expect.objectContaining({ id: created.id }) }),
    )
    expect(setup.dataStore.data.imageArtifacts).toEqual([prior])
  })

  it('cancels queued and running work once, aborts only local waiting, and ignores late success/error', async () => {
    const firstGate = deferred<Image2GenerateResult>()
    let runningSignal: AbortSignal | undefined
    const setup = harness({
      ids: ['running-task', 'queued-task'],
      execute: async (prepared, signal) => {
        if (prepared.task.id === 'running-task') {
          runningSignal = signal
          return firstGate.promise
        }
        return result()
      },
    })
    await setup.coordinator.create(request())
    await waitFor(() => Boolean(runningSignal))
    await setup.coordinator.create(request())

    const queuedCancelled = await setup.coordinator.cancel('queued-task')
    const runningCancelled = await setup.coordinator.cancel('running-task')
    expect(queuedCancelled?.status).toBe('cancelled')
    expect(runningCancelled?.status).toBe('cancelled')
    expect(runningSignal?.aborted).toBe(true)
    expect(JSON.stringify([queuedCancelled, runningCancelled])).not.toMatch(/upstream cancelled|charge cancelled/i)
    expect(await setup.coordinator.listProviderConfigurationTaskReferences()).toContainEqual(expect.objectContaining({taskId:'running-task',responsibility:'active_execution'}))
    await expect(setup.coordinator.delete('running-task')).rejects.toMatchObject({code:'image_task_active'})
    firstGate.resolve(result([{ url: 'https://provider/late.png' }]))
    await waitFor(async () => (await setup.coordinator.listProviderConfigurationTaskReferences()).every(task => task.responsibility === 'none'))
    await waitFor(() => setup.stagingService.releaseTask.mock.calls.length >= 2)
    expect((await setup.coordinator.list()).map((item) => [item.id, item.status])).toEqual([
      ['running-task', 'cancelled'],
      ['queued-task', 'cancelled'],
    ])
    expect(setup.events.filter((event) => event.type === 'cancelled')).toHaveLength(2)
    expect(setup.artifactStore.persist).not.toHaveBeenCalled()
    expect(await setup.coordinator.cancel('unknown')).toBeUndefined()
    expect((await setup.coordinator.cancel('running-task'))?.status).toBe('cancelled')
    expect(setup.events.filter((event) => event.type === 'cancelled')).toHaveLength(2)
  })

  it('uses a new task ID for an explicit recreate and never silently retries or remaps the failed task', async () => {
    let executions = 0
    const setup = harness({
      ids: ['attempt-1', 'attempt-2'],
      execute: async () => {
        executions += 1
        if (executions === 1) throw Object.assign(new Error('ambiguous timeout'), { code: 'image2_request_timeout' })
        return result()
      },
    })
    const first = await setup.coordinator.create(request())
    expect((await waitForTerminal(setup, first.id)).status).toBe('failed')
    expect(executions).toBe(1)
    const second = await setup.coordinator.create(request())
    expect(second.id).toBe('attempt-2')
    expect(second.id).not.toBe(first.id)
    expect((await waitForTerminal(setup, second.id)).status).toBe('succeeded')
    expect(executions).toBe(2)
  })

  it('rejects active deletion, then deletes terminal state idempotently while retaining artifacts and resisting late resurrection', async () => {
    const gate = deferred<Image2GenerateResult>()
    const setup = harness({ execute: async () => gate.promise })
    const created = await setup.coordinator.create(request())
    await waitFor(async () => (await setup.coordinator.list())[0]?.status === 'running')
    await expect(setup.coordinator.delete(created.id)).rejects.toMatchObject({ code: 'image_task_active' })
    await setup.coordinator.cancel(created.id)
    await expect(setup.coordinator.delete(created.id)).rejects.toMatchObject({code:'image_task_active'})
    gate.reject(new Error('late provider error'))
    await waitFor(async () => (await setup.coordinator.listProviderConfigurationTaskReferences())[0]?.responsibility === 'none')
    await setup.coordinator.delete(created.id)
    await setup.coordinator.delete(created.id)
    expect(await setup.coordinator.list()).toEqual([])
    expect(setup.events.filter((event) => event.type === 'deleted')).toHaveLength(1)
  })

  it('deletes a completed task once while retaining every persisted artifact', async () => {
    const setup = harness()
    const created = await setup.coordinator.create(request())
    expect((await waitForTerminal(setup, created.id)).status).toBe('succeeded')
    const retained = structuredClone(setup.dataStore.data.imageArtifacts)

    await setup.coordinator.delete(created.id)
    await setup.coordinator.delete(created.id)

    expect(await setup.coordinator.list()).toEqual([])
    expect(setup.dataStore.data.imageArtifacts).toEqual(retained)
    expect(retained).toHaveLength(1)
    expect(setup.events.filter((event) => event.type === 'deleted')).toHaveLength(1)
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith(created.id)
  })
})

describe('ImageTaskCoordinator recovery and disposal', () => {
  it('keeps legacy Chat queued and running records offline without losing their original state', async () => {
    const legacy = { ...resolvedRequest(), origin: { kind: 'chat' as const, workspaceItemId: 'legacy' } }
    const queued = createImageTask(legacy, { taskId: 'legacy-queued' })
    const running = markImageTaskRunning(createImageTask(legacy, { taskId: 'legacy-running' }))
    const setup = harness({ data: { ...initialData(), imageTasks: [queued, running] } })
    await setup.coordinator.recover()
    expect(setup.dataStore.data.imageTasks).toEqual([queued, running])
    expect(setup.providerService.prepare).not.toHaveBeenCalled()
    expect(setup.providerService.execute).not.toHaveBeenCalled()
    expect(setup.stagingService.releaseTask).not.toHaveBeenCalled()
  })
  it('requeues persisted queued tasks in order without duplicate created events and is idempotent', async () => {
    const queuedOne = createImageTask(resolvedRequest(), { taskId: 'queued-1' })
    const queuedTwo = createImageTask(resolvedRequest(), { taskId: 'queued-2' })
    const firstGate = deferred<Image2GenerateResult>()
    const starts: string[] = []
    const setup = harness({
      data: { ...initialData(), imageTasks: [queuedOne, queuedTwo] },
      execute: async (prepared) => {
        starts.push(prepared.task.id)
        return prepared.task.id === 'queued-1' ? firstGate.promise : result()
      },
    })
    await Promise.all([setup.coordinator.recover(), setup.coordinator.recover()])
    await waitFor(() => starts.length === 1)
    expect(starts).toEqual(['queued-1'])
    expect(setup.events.filter((event) => event.type === 'created')).toHaveLength(0)
    firstGate.resolve(result())
    await Promise.all(['queued-1', 'queued-2'].map((id) => waitForTerminal(setup, id)))
    expect(starts).toEqual(['queued-1', 'queued-2'])
    expect(setup.providerService.execute).toHaveBeenCalledTimes(2)
  })

  it('atomically fails recovered running tasks as interrupted ambiguous, retains partial artifacts, releases leases, and never retries', async () => {
    const queued = createImageTask(resolvedRequest(), { taskId: 'running-before-crash' })
    const running = markImageTaskRunning(queued)
    const partial = artifact(running.id, 0)
    const setup = harness({
      data: { ...initialData(), imageTasks: [running], imageArtifacts: [partial] },
    })
    await setup.coordinator.recover()

    const recovered = (await setup.coordinator.list())[0]!
    expect(recovered).toMatchObject({
      status: 'failed',
      error: {
        code: 'interrupted_ambiguous',
        message: expect.stringMatching(/acceptance.*charging.*unknown/i),
      },
    })
    expect(setup.dataStore.data.imageArtifacts).toEqual([partial])
    expect(setup.events.filter((event) => event.type === 'failed')).toHaveLength(1)
    expect(setup.providerService.execute).not.toHaveBeenCalled()
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith(running.id)
    await setup.coordinator.recover()
    expect(setup.events.filter((event) => event.type === 'failed')).toHaveLength(1)
  })

  it('disposes idempotently by locally cancelling owned queued/running jobs, aborting, draining, and releasing every lease', async () => {
    const gate = deferred<Image2GenerateResult>()
    let signal: AbortSignal | undefined
    const setup = harness({
      ids: ['running-on-dispose', 'queued-on-dispose'],
      execute: async (_prepared, nextSignal) => {
        signal = nextSignal
        nextSignal?.addEventListener('abort', () => gate.reject(new Error('locally aborted')), { once: true })
        return gate.promise
      },
    })
    await setup.coordinator.create(request())
    await waitFor(() => Boolean(signal))
    await setup.coordinator.create(request())
    await Promise.all([setup.coordinator.dispose(), setup.coordinator.dispose()])

    expect(signal?.aborted).toBe(true)
    expect((await setup.coordinator.list()).map((item) => item.status)).toEqual(['cancelled', 'cancelled'])
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith('running-on-dispose')
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith('queued-on-dispose')
    await expect(setup.coordinator.create(request())).rejects.toMatchObject({
      code: 'image_task_coordinator_disposed',
    })
  })

  it('releases a lease when initial prepare fails before anything is persisted', async () => {
    const setup = harness()
    setup.providerService.prepare.mockRejectedValueOnce(
      Object.assign(new Error('provider prepare private path'), { code: 'image_provider_not_found' }),
    )
    await expect(setup.coordinator.create(request())).rejects.toMatchObject({ code: 'image_task_prepare_failed' })
    expect(setup.dataStore.data.imageTasks).toEqual([])
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith('task-1')
  })

  it('lets dispose win after create passed its initial check but before queued persistence', async () => {
    const setup = harness({ ids: ['create-dispose-race'] })
    const entered = deferred<void>()
    const resume = deferred<void>()
    setup.dataStore.gateNextTransaction(entered, resume)

    const createPromise = setup.coordinator.create(request())
    await entered.promise
    const disposePromise = setup.coordinator.dispose()
    resume.resolve(undefined)
    const [createResult, disposeResult] = await Promise.allSettled([createPromise, disposePromise])

    expect(createResult.status).toBe('rejected')
    if (createResult.status === 'rejected') {
      expect(createResult.reason).toMatchObject({ code: 'image_task_coordinator_disposed' })
    }
    expect(disposeResult.status).toBe('fulfilled')
    expect((await setup.coordinator.list()).some((task) => task.status === 'queued')).toBe(false)
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith('create-dispose-race')
  })

  it('waits for in-flight recovery registration before disposal cancels recovered queued work', async () => {
    const queued = createImageTask(resolvedRequest(), { taskId: 'recover-dispose-race' })
    const setup = harness({ data: { ...initialData(), imageTasks: [queued] } })
    const entered = deferred<void>()
    const resume = deferred<void>()
    setup.dataStore.gateNextTransaction(entered, resume)

    const recoverPromise = setup.coordinator.recover()
    await entered.promise
    const disposePromise = setup.coordinator.dispose()
    resume.resolve(undefined)
    await Promise.all([recoverPromise, disposePromise])

    expect((await setup.coordinator.list()).find((task) => task.id === queued.id)?.status).toBe('cancelled')
    expect(setup.providerService.execute).not.toHaveBeenCalled()
    expect(setup.stagingService.releaseTask).toHaveBeenCalledWith(queued.id)
  })
})

describe('ImageTaskCoordinator storage error boundaries', () => {
  const unsafeStorageError = () =>
    Object.assign(new Error('storage failed at C:\\private-data\\data.json'), {
      dataPath: 'C:\\private-data\\data.json',
      path: 'C:\\private-data\\data.json',
      recoveryCause: { cause: 'nested-private-sentinel' },
      cause: { message: 'private-cause-sentinel' },
    })

  const expectSafeStorageError = async (promise: Promise<unknown>): Promise<void> => {
    const error = await promise.catch((value) => value)
    expect(error).toMatchObject({
      code: 'image_task_storage_failed',
      message: 'Image task storage operation failed.',
    })
    expect(JSON.stringify(error)).not.toMatch(/private-data|nested-private|private-cause|dataPath|recoveryCause/i)
    expect(error).not.toHaveProperty('cause')
    expect(error).not.toHaveProperty('path')
  }

  it('rebuilds unknown create/cancel/delete transaction errors without paths or causes', async () => {
    const createSetup = harness()
    createSetup.dataStore.transact = vi.fn(async () => {
      throw unsafeStorageError()
    })
    await expectSafeStorageError(createSetup.coordinator.create(request()))
    expect(createSetup.stagingService.releaseTask).toHaveBeenCalledWith('task-1')

    const queued = createImageTask(resolvedRequest(), { taskId: 'queued-storage-error' })
    const cancelSetup = harness({ data: { ...initialData(), imageTasks: [queued] } })
    cancelSetup.dataStore.transact = vi.fn(async () => {
      throw unsafeStorageError()
    })
    await expectSafeStorageError(cancelSetup.coordinator.cancel(queued.id))

    const failed = { ...queued, status: 'failed' as const, error: { message: 'safe failure' } }
    const deleteSetup = harness({ data: { ...initialData(), imageTasks: [failed] } })
    deleteSetup.dataStore.transact = vi.fn(async () => {
      throw unsafeStorageError()
    })
    await expectSafeStorageError(deleteSetup.coordinator.delete(failed.id))
  })

  it('rebuilds unknown list/recover storage errors and keeps dispose cleanup path-free', async () => {
    const listSetup = harness()
    listSetup.dataStore.read = vi.fn(async () => {
      throw unsafeStorageError()
    })
    await expectSafeStorageError(listSetup.coordinator.list())

    const recoverSetup = harness()
    recoverSetup.dataStore.transact = vi.fn(async () => {
      throw unsafeStorageError()
    })
    await expectSafeStorageError(recoverSetup.coordinator.recover())

    const gate = deferred<Image2GenerateResult>()
    const disposeSetup = harness({
      execute: async (_prepared, signal) => {
        signal?.addEventListener('abort', () => gate.reject(unsafeStorageError()), { once: true })
        return gate.promise
      },
    })
    await disposeSetup.coordinator.create(request())
    await waitFor(async () => (await disposeSetup.coordinator.list())[0]?.status === 'running')
    disposeSetup.dataStore.transact = vi.fn(async () => {
      throw unsafeStorageError()
    })
    await expect(disposeSetup.coordinator.dispose()).resolves.toBeUndefined()
    expect(disposeSetup.stagingService.releaseTask).toHaveBeenCalledWith('task-1')
  })
})

it.each(['bailian.images', 'volcengine.ark-images'] as const)('does not treat fewer native group outputs as failures for %s', async adapterId => {
  const h = harness()
  const model = adapterId === 'bailian.images' ? 'wan2.7-image' : 'doubao-seedream-4-5-251128'
  const task = await h.coordinator.create(request('profile-a', {
    count: 4, advancedOptions: adapterId === 'bailian.images' ? { sequential: true } : {},
    runtimeBinding: { providerProfileId: 'profile-a', modelConfigId: 'model-profile-a', providerConnectionId: 'connection', adapterId, contractVersion: 1, upstreamModel: model, capabilityFingerprint: 'a'.repeat(64) },
  }))
  const ended = await waitForTerminal(h, task.id)
  expect(ended.status).toBe('succeeded')
  expect(ended.result?.outputCount).toBe(1)
  expect(ended.result?.failedOutputCount).toBe(0)
  expect(ended.result?.warnings?.some(warning => warning.code === 'image_output_missing')).not.toBe(true)
  await h.coordinator.dispose()
})

describe('complete Seedream layer output sets', () => {
  const layerRequest = () => request('profile-a', { count: 1, advancedOptions: { layerDecomposition: true },
    runtimeBinding: { providerProfileId: 'profile-a', modelConfigId: 'model-profile-a', providerConnectionId: 'connection', adapterId: 'volcengine.ark-images', contractVersion: 1, upstreamModel: 'doubao-seedream-5-0-pro-260628', capabilityFingerprint: 'a'.repeat(64) } })
  const layers = () => Array.from({ length: 17 }, (_, zIndex) => ({ outputIndex: zIndex, url: 'https://provider/layer-' + zIndex + '.png', layer: { zIndex, name: 'Layer ' + zIndex, description: '', ...(zIndex ? { boundingBox: { absolute: [0,0,2,2] as const, normalized: [0,0,1000,1000] as const } } : {}) } }))
  it('commits the base and all sixteen layers without output-excess or requested-size warnings', async () => {
    const h = harness({ execute: async () => result(layers()), persist: async (taskId, outputIndex, image) => ({ ...artifact(taskId, outputIndex), layer: image.layer! }) })
    const task = await h.coordinator.create(layerRequest())
    const ended = await waitForTerminal(h, task.id)
    expect(ended.status).toBe('succeeded')
    expect(ended.result).toMatchObject({ outputCount: 17, failedOutputCount: 0 })
    expect(ended.result?.warnings).toBeUndefined()
    expect(h.dataStore.data.imageArtifacts).toHaveLength(17)
    expect(h.dataStore.data.imageArtifacts[16]?.layer?.zIndex).toBe(16)
    await h.coordinator.dispose()
  })
  it.each(['missing', 'persist-failed', 'outside-base'] as const)('never commits partial or invalid layer set: %s', async scenario => {
    const images = layers()
    if (scenario === 'missing') images[3]!.layer.zIndex = 9
    const h = harness({ execute: async () => result(images), persist: async (taskId, outputIndex, image) => {
      if (scenario === 'persist-failed' && outputIndex === 3) throw new ImageArtifactStoreError('invalid_image_binary')
      return { ...artifact(taskId, outputIndex), ...(scenario === 'outside-base' ? { width: 1 } : {}), layer: image.layer! }
    } })
    const task = await h.coordinator.create(layerRequest())
    expect((await waitForTerminal(h, task.id)).status).toBe('failed')
    expect(h.dataStore.data.imageArtifacts).toHaveLength(0)
    await h.coordinator.dispose()
  })
})

describe('streaming previews remain outside durable outputs', () => {
  it.each(['complete','fail','cancel'] as const)('keeps previews temporary until %s', async outcome => {
    const h = harness()
    const bytes = await (await import('sharp')).default({create:{width:32,height:16,channels:4,background:'#123456'}}).png().toBuffer()
    const gate = deferred<Image2GenerateResult>()
    h.providerService.execute.mockImplementation(async (_prepared, options: ImageProviderExecutionOptions = {}) => {
      await options.onPreview?.({b64Json:bytes.toString('base64'),outputIndex:0,partialIndex:0,kind:'partial'})
      return gate.promise
    })
    const task = await h.coordinator.create(request('profile-a',{advancedOptions:{stream:true,partialImages:1}}))
    await waitFor(()=>h.events.some(event=>event.type==='preview'))
    const preview = h.events.find(event=>event.type==='preview')!
    expect(preview.preview).toMatchObject({sequence:1,width:32,height:16})
    expect(preview.task.status).toBe('running')
    expect(h.artifactStore.persist).not.toHaveBeenCalled()
    expect(JSON.stringify(await h.dataStore.read())).not.toContain('data:image/')
    expect(JSON.stringify(await h.dataStore.read())).not.toContain(bytes.toString('base64'))
    if(outcome==='cancel') await h.coordinator.cancel(task.id)
    if(outcome==='fail') gate.reject(new Error('truncated stream'))
    else gate.resolve(result([{b64Json:bytes.toString('base64')}]))
    await waitFor(async()=>['succeeded','failed','cancelled'].includes((await h.dataStore.read()).imageTasks[0]?.status ?? ''))
    if(outcome==='complete') expect(h.artifactStore.persist).toHaveBeenCalledOnce()
    else expect(h.artifactStore.persist).not.toHaveBeenCalled()
    await h.coordinator.dispose()
  })
})

import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { VideoProviderError } from '@hoodmagic/provider-adapters'
import { createDefaultLegacyVideoToolSettings } from '@hoodmagic/storage'
import type {
  VideoGenerationRequest,
  VideoProviderConfig,
  VideoTask,
  VideoTaskEvent,
  VideoTaskOrigin,
} from '@hoodmagic/video-core'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { atomicWriteJson } from './persistence/atomicJson'
import { TaskEventBus } from './taskEventBus'
import {
  type ActiveResolvedVideoGenerationConfig,
  VideoTaskCoordinator as BaseVideoTaskCoordinator,
  type VideoTaskCoordinatorOptions,
} from './videoTaskCoordinator'
import { VideoToolDataStore } from './videoToolDataStore'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    rename: vi.fn(actual.rename),
  }
})

const publicDnsLookup = vi.hoisted(() => vi.fn(async () => [{ address: '93.184.216.34', family: 4 as const }]))

vi.mock('node:dns/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:dns/promises')>()
  return {
    ...actual,
    lookup: publicDnsLookup,
  }
})

const temporaryDirectories: string[] = []
const mockedRename = vi.mocked(rename)
const validMp4Bytes = new Uint8Array([
  0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x00, 0x00,
])
const validMp4Response = (): Response =>
  new Response(validMp4Bytes, { status: 200, headers: { 'content-type': 'video/mp4' } })

const createTemporaryDataPath = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-video-tool-'))
  temporaryDirectories.push(directory)
  return join(directory, 'data.json')
}

const quickGenerateRequest: VideoGenerationRequest = {
  provider: 'volcengine',
  model: 'doubao-seedance-2-0-260128',
  modelConfigId: 'test-video-model',
  prompt: 'A paper kite over the sea',
  mode: 'text_only',
  content: [{ type: 'text', text: 'A paper kite over the sea' }],
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
}

const legacyDefaults = createDefaultLegacyVideoToolSettings()
const testLegacyConfig: VideoProviderConfig = {
  ...legacyDefaults.providers.volcengine,
  baseUrl: 'https://video.example.test',
  apiKey: 'test-key',
}
const testResolvedConfig: ActiveResolvedVideoGenerationConfig = {
  providerProfileId: 'test-video-provider',
  providerConnectionId: 'test-video-connection',
  adapterId: 'volcengine.seedance',
  contractVersion: 1,
  upstreamModel: quickGenerateRequest.model,
  legacyProvider: 'volcengine',
  config: testLegacyConfig,
}

class VideoTaskCoordinator extends BaseVideoTaskCoordinator {
  constructor(options: VideoTaskCoordinatorOptions) {
    super({
      ...options,
      resolveVideoGenerationConfig: async () => testResolvedConfig,
    })
  }
}

const withActiveV5Binding = (task: VideoTask): VideoTask => ({
  ...task,
  provider: testResolvedConfig.legacyProvider,
  modelConfigId: quickGenerateRequest.modelConfigId ?? 'test-video-model',
  providerProfileId: testResolvedConfig.providerProfileId,
  providerConnectionId: testResolvedConfig.providerConnectionId,
  adapterId: testResolvedConfig.adapterId,
  contractVersion: testResolvedConfig.contractVersion,
  upstreamModel: testResolvedConfig.upstreamModel,
  model: testResolvedConfig.upstreamModel,
})

const configureOfficial = async (dataStore: VideoToolDataStore): Promise<void> => {
  await dataStore.transact((data) => ({
    ...data,
    settings: {
      ...data.settings,
      defaultVideoModelId: 'test-video-model',
    },
  }))
}

beforeEach(() => {
  mockedRename.mockClear()
  publicDnsLookup.mockClear()
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })),
  )
})

describe('VideoToolDataStore', () => {
  test('serializes the complete read-modify-write transaction for one absolute path', async () => {
    const dataPath = await createTemporaryDataPath()
    const firstStore = new VideoToolDataStore(dataPath)
    const secondStore = new VideoToolDataStore(dataPath)
    const initialRefreshWindow = (await firstStore.read()).settings.objectStorage.credentialRefreshBeforeExpireSeconds
    const mutatorOrder: string[] = []
    let releaseFirstMutation: () => void = () => undefined
    const firstMutationReleased = new Promise<void>((resolve) => {
      releaseFirstMutation = resolve
    })
    let markFirstMutationEntered: () => void = () => undefined
    const firstMutationEntered = new Promise<void>((resolve) => {
      markFirstMutationEntered = resolve
    })

    const firstTransaction = firstStore.transact(async (data) => {
      mutatorOrder.push('first')
      markFirstMutationEntered()
      await firstMutationReleased
      return {
        ...data,
        settings: {
          ...data.settings,
          objectStorage: {
            ...data.settings.objectStorage,
            credentialRefreshBeforeExpireSeconds: data.settings.objectStorage.credentialRefreshBeforeExpireSeconds + 1,
          },
        },
      }
    })

    await firstMutationEntered
    const secondTransaction = secondStore.transact((data) => {
      mutatorOrder.push('second')
      return {
        ...data,
        settings: {
          ...data.settings,
          objectStorage: {
            ...data.settings.objectStorage,
            credentialRefreshBeforeExpireSeconds: data.settings.objectStorage.credentialRefreshBeforeExpireSeconds + 1,
          },
        },
      }
    })

    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(mutatorOrder).toEqual(['first'])

    releaseFirstMutation()
    await Promise.all([firstTransaction, secondTransaction])

    expect((await firstStore.read()).settings.objectStorage.credentialRefreshBeforeExpireSeconds).toBe(
      initialRefreshWindow + 2,
    )
  })
})

describe('atomicWriteJson', () => {
  test('leaves the previous JSON readable when temporary-file replacement is interrupted', async () => {
    const dataPath = await createTemporaryDataPath()
    await writeFile(dataPath, JSON.stringify({ count: 1 }), 'utf8')
    mockedRename.mockRejectedValueOnce(new Error('simulated replacement interruption'))

    await expect(atomicWriteJson(dataPath, { count: 2 })).rejects.toThrow('simulated replacement interruption')

    expect(JSON.parse(await readFile(dataPath, 'utf8'))).toEqual({ count: 1 })
  })
})

describe('VideoTaskCoordinator', () => {
  test('creates a locally identified task, persists its origin, then emits one created event', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const eventBus = new TaskEventBus()
    const providerTask: VideoTask = {
      id: 'provider-task-42',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'queued',
      model: quickGenerateRequest.model,
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:00:00.000Z',
    }
    const providerService = {
      createTask: vi.fn(async () => {
        const queuedData = await dataStore.read()
        const queuedTask = queuedData.tasks.find((task) => task.status === 'queued')
        expect(queuedTask).toMatchObject({
          provider: 'volcengine',
          model: quickGenerateRequest.model,
          modelConfigId: 'test-video-model',
          providerProfileId: 'test-video-provider',
          providerConnectionId: 'test-video-connection',
          adapterId: 'volcengine.seedance',
          contractVersion: 1,
          upstreamModel: quickGenerateRequest.model,
          tokenEstimateSnapshot: {
            draftMode: 'off',
            outputVideoDurationSeconds: 5,
            outputWidth: 1280,
            outputHeight: 720,
            framesPerSecond: 24,
            minimumFloorRequired: false,
          },
        })
        expect(queuedTask).not.toHaveProperty('providerBaseUrl')
        expect(queuedTask).not.toHaveProperty('protocol')
        expect(queuedData.usageRecords).toContainEqual(
          expect.objectContaining({
            taskId: queuedTask?.id,
            mediaKind: 'video',
            status: 'queued',
            tokenAccuracy: 'unavailable',
          }),
        )
        return providerTask
      }),
      refreshTask: vi.fn(),
      cancelTask: vi.fn(),
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => providerService,
    })
    const origin: VideoTaskOrigin = {
      kind: 'workflow',
      projectId: 'project-1',
      workflowId: 'workflow-1',
      nodeId: 'video-node-1',
      runId: 'run-1',
    }
    const events: VideoTaskEvent[] = []
    const persistedWhenEmitted: Array<Promise<VideoTask | undefined>> = []
    eventBus.subscribe((event) => {
      events.push(event)
      persistedWhenEmitted.push(dataStore.read().then((data) => data.tasks.find((task) => task.id === event.task.id)))
    })

    const created = await coordinator.createTask(quickGenerateRequest, origin)

    expect(created.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
    expect(created.id).not.toBe(providerTask.id)
    expect(created.providerTaskId).toBe('provider-task-42')
    expect(created.origin).toEqual(origin)
    expect((await dataStore.read()).tasks).toContainEqual(expect.objectContaining(created))
    expect(created).not.toHaveProperty('acceptedRecipe')
    expect((await dataStore.read()).usageRecords).toContainEqual(
      expect.objectContaining({
        taskId: created.id,
        status: 'queued',
      }),
    )
    expect(events).toHaveLength(2)
    expect(events[0]).toEqual({
      type: 'created',
      task: expect.objectContaining({ id: created.id, status: 'queued' }),
    })
    expect(events[0]?.task.providerTaskId).toBeUndefined()
    expect(events[1]).toEqual({ type: 'updated', task: created })
    const acceptedRecipe = (await dataStore.read()).tasks.find(task => task.id === created.id)?.acceptedRecipe
    expect(acceptedRecipe).toMatchObject({ version: 1, inputSnapshot: { prompt: quickGenerateRequest.prompt, references: [] } })
    expect(events.every(event => !Object.hasOwn(event.task, 'acceptedRecipe'))).toBe(true)
    await expect(Promise.all(persistedWhenEmitted)).resolves.toEqual([
      expect.objectContaining({ id: created.id, status: 'queued' }),
      { ...created, acceptedRecipe },
    ])
  })

  test('keeps the original unknown task and usage audit when submission loses its acknowledgement, without polling an unconfirmed provider ID', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const providerService = {
      createTask: vi.fn(async () => {
        throw new Error('transport failed')
      }),
      refreshTask: vi.fn(),
      cancelTask: vi.fn(),
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => providerService,
    })

    await expect(coordinator.createTask(quickGenerateRequest, { kind: 'quick_generate' })).rejects.toMatchObject({
      code: 'video_task_create_outcome_unknown',
    })

    const data = await dataStore.read()
    expect(data.tasks).toHaveLength(1)
    expect(data.tasks[0]).toMatchObject({ status: 'unknown', provider: 'volcengine', error: { code: 'video_task_submission_unknown' } })
    expect(data.tasks[0]?.completedAt).toBeUndefined()
    await expect(coordinator.refreshTask(data.tasks[0]!.id)).resolves.toMatchObject({ id: data.tasks[0]!.id, status: 'unknown' })
    expect(providerService.createTask).toHaveBeenCalledTimes(1)
    expect(providerService.refreshTask).not.toHaveBeenCalled()
    expect(data.usageRecords).toEqual([
      expect.objectContaining({
        taskId: data.tasks[0]?.id,
        mediaKind: 'video',
        status: 'submission_unknown',
        tokenAccuracy: 'unavailable',
      }),
    ])
  })

  test('returns a credential-free provider rejection to renderer callers', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const secret = 'private-provider-credential-sentinel'
    const providerService = {
      createTask: vi.fn(async () => {
        throw new VideoProviderError('provider_request_rejected', `Authorization: Bearer ${secret}`, {
          status: 401,
          responseBody: { error: { message: `api_key=${secret}` } },
        })
      }),
      refreshTask: vi.fn(),
      cancelTask: vi.fn(),
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => providerService,
    })

    const error = await coordinator
      .createTask(quickGenerateRequest, { kind: 'quick_generate' })
      .catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      name: 'VideoProviderError',
      code: 'provider_request_rejected',
      status: 401,
    })
    expect(error).not.toHaveProperty('responseBody')
    expect(JSON.stringify(error)).not.toContain(secret)
    expect((error as Error).message).not.toContain(secret)
  })

  test('keeps provider result URLs and raw error details inside Main-only task persistence', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    const storedTask = withActiveV5Binding({
      id: 'safe-projection-task',
      providerTaskId: 'provider-safe-projection-task',
      provider: 'volcengine',
      status: 'running',
      model: quickGenerateRequest.model,
      createdAt: '2026-09-04T00:00:00.000Z',
      updatedAt: '2026-09-04T00:00:00.000Z',
    })
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    const eventBus = new TaskEventBus()
    const events: VideoTaskEvent[] = []
    eventBus.subscribe((event) => events.push(event))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(async () => ({
          ...storedTask,
          status: 'failed' as const,
          videoUrl: 'https://provider.example.test/result.mp4?signature=main-only',
          error: { code: 'provider_failure', message: 'Authorization: Bearer main-only-secret' },
          raw: { signedUrl: 'https://provider.example.test/raw?signature=main-only' },
          updatedAt: '2026-09-04T00:01:00.000Z',
        })),
        cancelTask: vi.fn(),
      }),
    })

    await coordinator.refreshTask(storedTask.id)

    const persisted = (await dataStore.read()).tasks[0]
    expect(persisted?.videoUrl).toContain('signature=main-only')
    expect(persisted?.error).toEqual({ code: 'provider_failure', message: 'Video provider task failed.' })
    expect(events).toEqual([
      {
        type: 'updated',
        task: expect.objectContaining({ id: storedTask.id, status: 'failed' }),
      },
    ])
    expect(JSON.stringify(events)).not.toMatch(/provider\.example|signature=main-only|main-only-secret|Authorization/u)
    expect(events[0]?.task).not.toHaveProperty('videoUrl')
    expect(events[0]?.task).not.toHaveProperty('raw')
  })

  test('explicitly reconciles a succeeded unavailable usage record to exact completion tokens', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const storedTask = withActiveV5Binding({
      id: 'local-terminal-task',
      providerTaskId: 'provider-terminal-task',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      prompt: quickGenerateRequest.prompt,
      mode: quickGenerateRequest.mode,
      request: quickGenerateRequest,
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:01:00.000Z',
      completedAt: '2026-07-12T00:01:00.000Z',
    })
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    const usageId = (await dataStore.read()).usageRecords[0]?.id
    const providerService = {
      createTask: vi.fn(),
      refreshTask: vi.fn(async () => ({
        ...storedTask,
        usage: { completionTokens: 108900, totalTokens: 108900 },
        updatedAt: '2026-07-12T00:02:00.000Z',
      })),
      cancelTask: vi.fn(),
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => providerService,
    })

    await coordinator.refreshTask(storedTask.id)

    expect(providerService.refreshTask).toHaveBeenCalledOnce()
    expect((await dataStore.read()).usageRecords).toContainEqual(
      expect.objectContaining({
        id: usageId,
        taskId: storedTask.id,
        tokenAccuracy: 'exact',
        tokenSource: 'provider_usage',
        completionTokens: 108900,
      }),
    )
  })

  test('keeps a successful command resolved when one task event subscriber throws', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const eventBus = new TaskEventBus()
    const subscriberError = new Error('broken subscriber')
    const failingSubscriber = vi.fn(() => {
      throw subscriberError
    })
    const healthySubscriber = vi.fn()
    eventBus.subscribe(failingSubscriber)
    eventBus.subscribe(healthySubscriber)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const providerTask: VideoTask = {
      id: 'provider-task-42',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'queued',
      model: quickGenerateRequest.model,
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:00:00.000Z',
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => ({
        createTask: vi.fn(async () => providerTask),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
    })

    const created = await coordinator.createTask(quickGenerateRequest, { kind: 'quick_generate' })

    expect((await dataStore.read()).tasks).toContainEqual(expect.objectContaining(created))
    expect(created).not.toHaveProperty('acceptedRecipe')
    expect(failingSubscriber).toHaveBeenCalledWith({
      type: 'created',
      task: expect.objectContaining({ id: created.id, status: 'queued' }),
    })
    expect(healthySubscriber).toHaveBeenCalledWith({
      type: 'created',
      task: expect.objectContaining({ id: created.id, status: 'queued' }),
    })
    expect(healthySubscriber).toHaveBeenCalledWith({ type: 'updated', task: created })
    expect(consoleError).toHaveBeenCalledWith(
      '[video-tool main] task event subscriber failed',
      expect.objectContaining({ name: 'Error', message: 'broken subscriber' }),
    )
    consoleError.mockRestore()
  })

  test('refreshes a non-terminal task while preserving its local identity and origin', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const origin: VideoTaskOrigin = {
      kind: 'workflow',
      projectId: 'project-1',
      workflowId: 'workflow-1',
      nodeId: 'video-node-1',
      runId: 'run-1',
    }
    const storedTask = withActiveV5Binding({
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'queued',
      model: quickGenerateRequest.model,
      prompt: quickGenerateRequest.prompt,
      mode: quickGenerateRequest.mode,
      request: quickGenerateRequest,
      origin,
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:00:00.000Z',
    })
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    const { origin: _storedOrigin, ...providerTaskWithoutOrigin } = storedTask
    const providerService = {
      createTask: vi.fn(),
      refreshTask: vi.fn(async () => ({
        ...providerTaskWithoutOrigin,
        id: 'provider-task-reassigned',
        providerTaskId: 'provider-task-reassigned',
        status: 'running' as const,
        progress: '50%',
        updatedAt: '2026-07-12T00:01:00.000Z',
      })),
      cancelTask: vi.fn(),
    }
    const eventBus = new TaskEventBus()
    const events: VideoTaskEvent[] = []
    eventBus.subscribe((event) => events.push(event))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => providerService,
    })

    const refreshed = await coordinator.refreshTask(storedTask.id)

    expect(providerService.refreshTask).toHaveBeenCalledWith(
      storedTask,
      expect.objectContaining({ provider: 'volcengine', apiKey: 'test-key' }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    expect(refreshed).toMatchObject({
      id: storedTask.id,
      providerTaskId: storedTask.providerTaskId,
      origin,
      status: 'running',
      progress: '50%',
    })
    expect((await dataStore.read()).tasks).toContainEqual(refreshed)
    expect(events).toEqual([{ type: 'updated', task: refreshed }])
  })

  test('merges a refresh response into the latest task without overwriting concurrent local updates', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const storedTask = withActiveV5Binding({
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'queued',
      model: quickGenerateRequest.model,
      prompt: 'original prompt',
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:00:00.000Z',
    })
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    let signalProviderEntered: () => void = () => undefined
    const providerEntered = new Promise<void>((resolve) => {
      signalProviderEntered = resolve
    })
    let releaseProvider: () => void = () => undefined
    const providerReleased = new Promise<void>((resolve) => {
      releaseProvider = resolve
    })
    const providerService = {
      createTask: vi.fn(),
      refreshTask: vi.fn(async () => {
        signalProviderEntered()
        await providerReleased
        return {
          ...storedTask,
          providerTaskId: 'provider-task-reassigned',
          status: 'running' as const,
          progress: '50%',
          updatedAt: '2026-07-12T00:01:00.000Z',
        }
      }),
      cancelTask: vi.fn(),
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => providerService,
    })

    const refresh = coordinator.refreshTask(storedTask.id)
    await providerEntered
    await dataStore.transact((data) => ({
      ...data,
      tasks: data.tasks.map((task) =>
        task.id === storedTask.id
          ? {
              ...task,
              prompt: 'edited while refresh was in flight',
              localFilePath: 'C:\\previews\\newer.mp4',
              updatedAt: '2026-07-12T00:00:30.000Z',
            }
          : task,
      ),
    }))
    releaseProvider()

    const refreshed = await refresh

    expect(refreshed).toMatchObject({
      id: storedTask.id,
      providerTaskId: storedTask.providerTaskId,
      prompt: 'edited while refresh was in flight',
      status: 'running',
      progress: '50%',
    })
    expect(refreshed).not.toHaveProperty('localFilePath')
    expect((await dataStore.read()).tasks).toContainEqual(
      expect.objectContaining({
        ...refreshed,
        localFilePath: 'C:\\previews\\newer.mp4',
      }),
    )
  })

  test('does not resurrect a task deleted while refresh is in flight', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const storedTask = withActiveV5Binding({
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'queued',
      model: quickGenerateRequest.model,
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:00:00.000Z',
    })
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    let signalProviderEntered: () => void = () => undefined
    const providerEntered = new Promise<void>((resolve) => {
      signalProviderEntered = resolve
    })
    let releaseProvider: () => void = () => undefined
    const providerReleased = new Promise<void>((resolve) => {
      releaseProvider = resolve
    })
    const eventBus = new TaskEventBus()
    const events: VideoTaskEvent[] = []
    eventBus.subscribe((event) => events.push(event))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(async () => {
          signalProviderEntered()
          await providerReleased
          return {
            ...storedTask,
            status: 'running' as const,
            updatedAt: '2026-07-12T00:01:00.000Z',
          }
        }),
        cancelTask: vi.fn(),
      }),
    })

    const refresh = coordinator.refreshTask(storedTask.id)
    await providerEntered
    await dataStore.transact((data) => ({ ...data, tasks: [] }))
    releaseProvider()

    await expect(refresh).resolves.toBeUndefined()
    expect((await dataStore.read()).tasks).toEqual([])
    expect(events).toEqual([])
  })

  test('cancels a cancellable task and persists the provider result under its local identity', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const origin: VideoTaskOrigin = {
      kind: 'workflow',
      projectId: 'project-1',
      workflowId: 'workflow-1',
      nodeId: 'video-node-1',
      runId: 'run-1',
    }
    const storedTask = withActiveV5Binding({
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'queued',
      model: quickGenerateRequest.model,
      origin,
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:00:00.000Z',
    })
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    const { origin: _storedOrigin, ...providerTaskWithoutOrigin } = storedTask
    const providerService = {
      createTask: vi.fn(),
      refreshTask: vi.fn(),
      cancelTask: vi.fn(async () => ({
        ...providerTaskWithoutOrigin,
        id: 'provider-task-reassigned',
        providerTaskId: 'provider-task-reassigned',
        status: 'cancelled' as const,
        updatedAt: '2026-07-12T00:02:00.000Z',
        completedAt: '2026-07-12T00:02:00.000Z',
      })),
    }
    const eventBus = new TaskEventBus()
    const events: VideoTaskEvent[] = []
    eventBus.subscribe((event) => events.push(event))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => providerService,
    })

    const cancelled = await coordinator.cancelTask(storedTask.id)

    expect(providerService.cancelTask).toHaveBeenCalledWith(
      storedTask,
      expect.objectContaining({ provider: 'volcengine', apiKey: 'test-key' }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    expect(cancelled).toMatchObject({
      id: storedTask.id,
      providerTaskId: storedTask.providerTaskId,
      origin,
      status: 'cancelled',
    })
    expect((await dataStore.read()).tasks).toContainEqual(cancelled)
    expect(events).toEqual([{ type: 'updated', task: cancelled }])
  })

  test('merges a cancellation response into the latest task without overwriting concurrent local updates', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const storedTask = withActiveV5Binding({
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'queued',
      model: quickGenerateRequest.model,
      prompt: 'original prompt',
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:00:00.000Z',
    })
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    let signalProviderEntered: () => void = () => undefined
    const providerEntered = new Promise<void>((resolve) => {
      signalProviderEntered = resolve
    })
    let releaseProvider: () => void = () => undefined
    const providerReleased = new Promise<void>((resolve) => {
      releaseProvider = resolve
    })
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(async () => {
          signalProviderEntered()
          await providerReleased
          return {
            ...storedTask,
            providerTaskId: 'provider-task-reassigned',
            status: 'cancelled' as const,
            updatedAt: '2026-07-12T00:01:00.000Z',
            completedAt: '2026-07-12T00:01:00.000Z',
          }
        }),
      }),
    })

    const cancellation = coordinator.cancelTask(storedTask.id)
    await providerEntered
    await dataStore.transact((data) => ({
      ...data,
      tasks: data.tasks.map((task) =>
        task.id === storedTask.id
          ? { ...task, prompt: 'edited while cancellation was in flight', localFilePath: 'C:\\previews\\newer.mp4' }
          : task,
      ),
    }))
    releaseProvider()

    const cancelled = await cancellation
    expect(cancelled).toMatchObject({
      providerTaskId: storedTask.providerTaskId,
      prompt: 'edited while cancellation was in flight',
      status: 'cancelled',
    })
    expect(cancelled).not.toHaveProperty('localFilePath')
    expect((await dataStore.read()).tasks[0]).toMatchObject({
      providerTaskId: storedTask.providerTaskId,
      prompt: 'edited while cancellation was in flight',
      localFilePath: 'C:\\previews\\newer.mp4',
      status: 'cancelled',
    })
  })

  test('does not resurrect a task deleted while cancellation is in flight', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    await configureOfficial(dataStore)
    const storedTask = withActiveV5Binding({
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'queued',
      model: quickGenerateRequest.model,
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:00:00.000Z',
    })
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    let signalProviderEntered: () => void = () => undefined
    const providerEntered = new Promise<void>((resolve) => {
      signalProviderEntered = resolve
    })
    let releaseProvider: () => void = () => undefined
    const providerReleased = new Promise<void>((resolve) => {
      releaseProvider = resolve
    })
    const eventBus = new TaskEventBus()
    const events: VideoTaskEvent[] = []
    eventBus.subscribe((event) => events.push(event))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(async () => {
          signalProviderEntered()
          await providerReleased
          return { ...storedTask, status: 'cancelled' as const, updatedAt: '2026-07-12T00:01:00.000Z' }
        }),
      }),
    })

    const cancellation = coordinator.cancelTask(storedTask.id)
    await providerEntered
    await dataStore.transact((data) => ({ ...data, tasks: [] }))
    releaseProvider()

    await expect(cancellation).resolves.toBeUndefined()
    expect((await dataStore.read()).tasks).toEqual([])
    expect(events).toEqual([])
  })

  test('rejects cancellation before provider dispatch when the task status is not cancellable', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    const storedTask: VideoTask = {
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'running',
      model: quickGenerateRequest.model,
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:00:00.000Z',
    }
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    const providerService = {
      createTask: vi.fn(),
      refreshTask: vi.fn(),
      cancelTask: vi.fn(),
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => providerService,
    })

    await expect(coordinator.cancelTask(storedTask.id)).rejects.toMatchObject({
      name: 'VideoProviderError',
      code: 'task_not_cancellable',
    })
    expect(providerService.cancelTask).not.toHaveBeenCalled()
  })

  test('keeps a legacy task readable but rejects refresh and cancellation before provider dispatch', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    const legacyTask: VideoTask = {
      id: 'legacy-task',
      providerTaskId: 'legacy-provider-task',
      provider: 'hoodmagic',
      providerBaseUrl: 'https://retired.example.test/v1',
      protocol: 'hoodmagic-openai-video',
      status: 'running',
      model: 'retired-model',
      createdAt: '2026-09-04T00:00:00.000Z',
      updatedAt: '2026-09-04T00:00:00.000Z',
    }
    await dataStore.transact((data) => ({ ...data, tasks: [legacyTask] }))
    const providerService = {
      createTask: vi.fn(),
      refreshTask: vi.fn(),
      cancelTask: vi.fn(),
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => providerService,
    })

    await expect(coordinator.listTasks()).resolves.toEqual([
      expect.objectContaining({ id: legacyTask.id, provider: 'hoodmagic' }),
    ])
    await expect(coordinator.refreshTask(legacyTask.id)).rejects.toMatchObject({ code: 'model_protocol_retired' })
    await expect(coordinator.cancelTask(legacyTask.id)).rejects.toMatchObject({ code: 'model_protocol_retired' })
    expect(providerService.refreshTask).not.toHaveBeenCalled()
    expect(providerService.cancelTask).not.toHaveBeenCalled()
  })

  test('physically deletes a persisted Quick Generate task before emitting its deleted event', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    const storedTask: VideoTask = {
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      origin: { kind: 'quick_generate', conversationId: 'conversation-1' },
      conversationId: 'conversation-1',
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    }
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    const persistedTask = (await dataStore.read()).tasks[0]
    if (!persistedTask) throw new Error('Expected the task to be persisted before deletion.')
    const eventBus = new TaskEventBus()
    const events: VideoTaskEvent[] = []
    const persistedWhenEmitted: Array<Promise<VideoTask | undefined>> = []
    eventBus.subscribe((event) => {
      events.push(event)
      persistedWhenEmitted.push(dataStore.read().then((data) => data.tasks.find((task) => task.id === event.task.id)))
    })
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
    })

    await coordinator.deleteTask(storedTask.id)

    expect((await dataStore.read()).tasks).toEqual([])
    expect(events).toEqual([{ type: 'deleted', task: persistedTask }])
    await expect(Promise.all(persistedWhenEmitted)).resolves.toEqual([undefined])
  })

  test('hides a workflow task while preserving polling, cancellation, and download identity', async () => {
    const dataPath = await createTemporaryDataPath()
    const localFilePath = join(dirname(dataPath), 'workflow-history.mp4')
    await writeFile(localFilePath, new Uint8Array([4, 5, 6]))
    const dataStore = new VideoToolDataStore(dataPath)
    await configureOfficial(dataStore)
    const workflowTask = withActiveV5Binding({
      id: 'workflow-task-hidden',
      providerTaskId: 'provider-workflow-task-hidden',
      provider: 'volcengine',
      status: 'queued',
      model: quickGenerateRequest.model,
      localFilePath,
      localFileUrl: pathToFileURL(localFilePath).toString(),
      origin: {
        kind: 'workflow',
        projectId: 'project-1',
        workflowId: 'workflow-1',
        nodeId: 'video-1',
        runId: 'run-1',
      },
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    })
    await dataStore.transact((data) => ({ ...data, tasks: [workflowTask] }))
    const refreshedTask: VideoTask = { ...workflowTask, status: 'queued', progress: '42%' }
    const cancelledTask: VideoTask = {
      ...workflowTask,
      status: 'cancelled',
      completedAt: '2026-07-12T00:03:00.000Z',
    }
    const providerService = {
      createTask: vi.fn(),
      refreshTask: vi.fn(async () => refreshedTask),
      cancelTask: vi.fn(async () => cancelledTask),
    }
    const events: VideoTaskEvent[] = []
    const eventBus = new TaskEventBus()
    eventBus.subscribe((event) => events.push(event))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => providerService,
    })

    await coordinator.deleteTask(workflowTask.id)

    const hidden = (await dataStore.read()).tasks[0] as VideoTask & { hidden?: boolean }
    expect(hidden).toMatchObject({ id: workflowTask.id, hidden: true })
    await expect(coordinator.listTasks()).resolves.toEqual([])
    expect(events).toEqual([{ type: 'deleted', task: expect.objectContaining({ id: workflowTask.id, hidden: true }) }])

    events.length = 0
    await coordinator.pollActiveTasks()
    expect(providerService.refreshTask).toHaveBeenCalledOnce()
    expect((await dataStore.read()).tasks[0]).toMatchObject({
      id: workflowTask.id,
      hidden: true,
      status: 'queued',
    })
    expect(events).toEqual([
      { type: 'updated', task: expect.objectContaining({ id: workflowTask.id, hidden: true, status: 'queued' }) },
    ])

    events.length = 0
    await expect(coordinator.downloadTask(workflowTask.id)).resolves.toEqual({ filePath: localFilePath })
    await expect(coordinator.cancelTask(workflowTask.id)).resolves.toMatchObject({
      id: workflowTask.id,
      hidden: true,
      status: 'cancelled',
    })
    expect(providerService.cancelTask).toHaveBeenCalledOnce()
    expect(events).toEqual([
      {
        type: 'updated',
        task: expect.objectContaining({
          id: workflowTask.id,
          hidden: true,
          status: 'queued',
          localFileUrl: 'hoodmagic-media://artifact/workflow-task-hidden',
        }),
      },
      { type: 'updated', task: expect.objectContaining({ id: workflowTask.id, hidden: true, status: 'cancelled' }) },
    ])
    expect(events.every((event) => !Object.hasOwn(event.task, 'localFilePath'))).toBe(true)
  })

  test('physically deletes Quick Generate tasks', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    const quickTask: VideoTask = {
      id: 'quick-task-delete',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      origin: { kind: 'quick_generate', conversationId: 'conversation-1' },
      conversationId: 'conversation-1',
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    }
    await dataStore.transact((data) => ({ ...data, tasks: [quickTask] }))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
    })

    await coordinator.deleteTask(quickTask.id)

    expect((await dataStore.read()).tasks).toEqual([])
  })

  test('repairs legacy file URLs while redacting absolute paths from renderer-facing task DTOs', async () => {
    const dataPath = await createTemporaryDataPath()
    const localFilePath = join(dirname(dataPath), 'legacy-local.mp4')
    const dataStore = new VideoToolDataStore(dataPath)
    const localTask: VideoTask = {
      id: 'legacy-local-task',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      localFilePath,
      localFileUrl: pathToFileURL(localFilePath).toString(),
      raw: { authorization: 'legacy-provider-secret' },
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    }
    const { localFilePath: _localFilePath, ...taskWithoutLocalFilePath } = localTask
    const orphanedFileUrlTask: VideoTask = {
      ...taskWithoutLocalFilePath,
      id: 'orphaned-file-url-task',
      localFileUrl: 'file:///C:/private/orphaned.mp4',
    }
    const rawOnlyTask: VideoTask = {
      id: 'legacy-raw-only-task',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      raw: {
        authorization: 'legacy-raw-provider-secret',
        data: { data: { content: { video_url: 'https://example.test/raw-only-result.mp4' } } },
      },
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    }
    await dataStore.transact((data) => ({ ...data, tasks: [localTask, orphanedFileUrlTask, rawOnlyTask] }))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
    })

    const rendererTasks = await coordinator.listTasks()

    expect(rendererTasks).toEqual([
      expect.objectContaining({
        id: localTask.id,
        localFileUrl: 'hoodmagic-media://artifact/legacy-local-task',
      }),
      expect.objectContaining({ id: orphanedFileUrlTask.id }),
      expect.objectContaining({ id: rawOnlyTask.id }),
    ])
    expect(rendererTasks[0]).not.toHaveProperty('localFilePath')
    expect(rendererTasks[1]).not.toHaveProperty('localFilePath')
    expect(rendererTasks[1]).not.toHaveProperty('localFileUrl')
    expect(rendererTasks[2]).not.toHaveProperty('raw')
    expect(rendererTasks[2]).not.toHaveProperty('videoUrl')
    expect(JSON.stringify(rendererTasks)).not.toContain(dirname(dataPath))
    expect(JSON.stringify(rendererTasks)).not.toContain('legacy-raw-provider-secret')
    expect(JSON.stringify(rendererTasks)).not.toContain('raw-only-result.mp4')
    const persistedTasks = (await dataStore.read()).tasks
    expect(persistedTasks).toEqual([
      expect.objectContaining({
        id: localTask.id,
        localFilePath,
        localFileUrl: 'hoodmagic-media://artifact/legacy-local-task',
      }),
      expect.not.objectContaining({ localFileUrl: expect.stringMatching(/^file:/u) }),
      expect.objectContaining({ id: rawOnlyTask.id }),
    ])
    for (const task of persistedTasks) expect(task).not.toHaveProperty('raw')
  })

  test('resolves supported persisted video artifacts only for the main protocol boundary', async () => {
    const dataPath = await createTemporaryDataPath()
    const localFilePath = join(dirname(dataPath), 'resolved-video.WEBM')
    const dataStore = new VideoToolDataStore(dataPath)
    const task: VideoTask = {
      id: 'resolved-video-task',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      localFilePath,
      localFileUrl: pathToFileURL(localFilePath).toString(),
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    }
    await dataStore.transact((data) => ({
      ...data,
      tasks: [task, { ...task, id: 'unsafe-extension-task', localFilePath: `${localFilePath}.exe` }],
    }))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
    })

    await expect(coordinator.resolveMediaArtifact(task.id)).resolves.toEqual({
      filePath: localFilePath,
      mimeType: 'video/webm',
    })
    await expect(coordinator.resolveMediaArtifact('unsafe-extension-task')).resolves.toBeUndefined()
    await expect(coordinator.resolveMediaArtifact('../escape')).resolves.toBeUndefined()
    await expect(coordinator.resolveMediaArtifact('unknown-task')).resolves.toBeUndefined()
  })

  test('downloads task video content and persists its local preview location', async () => {
    const dataPath = await createTemporaryDataPath()
    const downloadDirectory = join(dirname(dataPath), 'downloads')
    const dataStore = new VideoToolDataStore(dataPath)
    const storedTask: VideoTask = {
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      videoUrl: 'https://cdn.example.test/result.mp4',
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    }
    await dataStore.transact((data) => ({
      ...data,
      settings: { ...data.settings, downloadDirectory },
      tasks: [storedTask],
    }))
    const downloadedBytes = validMp4Bytes
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => validMp4Response()),
    )
    const eventBus = new TaskEventBus()
    const events: VideoTaskEvent[] = []
    eventBus.subscribe((event) => events.push(event))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
    })

    const result = await coordinator.downloadTask(storedTask.id)

    const expectedFilePath = join(downloadDirectory, `${storedTask.id}.mp4`)
    expect(result).toEqual({ filePath: expectedFilePath })
    expect([...(await readFile(expectedFilePath))]).toEqual([...downloadedBytes])
    const savedTask = (await dataStore.read()).tasks.find((task) => task.id === storedTask.id)
    expect(savedTask).toMatchObject({
      localFilePath: expectedFilePath,
      localFileUrl: 'hoodmagic-media://artifact/local-task-1',
    })
    expect(events).toEqual([
      {
        type: 'updated',
        task: expect.objectContaining({
          id: savedTask?.id,
          localFileUrl: expect.stringMatching(
            /^hoodmagic-media:\/\/artifact\/local-task-1(?:\?recovery=[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})?$/u,
          ),
        }),
      },
    ])
    expect(events[0]?.task).not.toHaveProperty('localFilePath')
  })

  test('returns an existing local historical video without fetching the remote URL', async () => {
    const dataPath = await createTemporaryDataPath()
    const localFilePath = join(dirname(dataPath), 'historical.mp4')
    await writeFile(localFilePath, new Uint8Array([9, 8, 7]))
    const dataStore = new VideoToolDataStore(dataPath)
    const storedTask: VideoTask = {
      id: 'historical-local-task',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      videoUrl: 'https://expired.example.test/historical.mp4',
      localFilePath,
      localFileUrl: pathToFileURL(localFilePath).toString(),
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    }
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
    })

    await expect(coordinator.downloadTask(storedTask.id)).resolves.toEqual({ filePath: localFilePath })
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await dataStore.read()).tasks[0]).toMatchObject({
      localFilePath,
      localFileUrl: 'hoodmagic-media://artifact/historical-local-task',
      localSaveStatus: 'saved',
    })
  })

  test('falls back to remote download when a persisted local historical path is missing', async () => {
    const dataPath = await createTemporaryDataPath()
    const downloadDirectory = join(dirname(dataPath), 'downloads')
    const missingPath = join(downloadDirectory, 'missing-historical.mp4')
    const dataStore = new VideoToolDataStore(dataPath)
    const storedTask: VideoTask = {
      id: 'historical-missing-task',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      videoUrl: 'https://cdn.example.test/historical.mp4',
      localFilePath: missingPath,
      localFileUrl: pathToFileURL(missingPath).toString(),
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    }
    await dataStore.transact((data) => ({
      ...data,
      settings: { ...data.settings, downloadDirectory },
      tasks: [storedTask],
    }))
    const fetchMock = vi.fn(async () => validMp4Response())
    vi.stubGlobal('fetch', fetchMock)
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
    })

    const result = await coordinator.downloadTask(storedTask.id)

    expect(result).toEqual({ filePath: join(downloadDirectory, `${storedTask.id}.mp4`) })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect((await dataStore.read()).tasks[0]).toMatchObject({
      localFilePath: result.filePath,
      localFileUrl: 'hoodmagic-media://artifact/historical-missing-task',
    })
  })

  test('persists a download into the latest task without overwriting concurrent local updates', async () => {
    const dataPath = await createTemporaryDataPath()
    const downloadDirectory = join(dirname(dataPath), 'downloads')
    const dataStore = new VideoToolDataStore(dataPath)
    const storedTask: VideoTask = {
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      prompt: 'original prompt',
      videoUrl: 'https://cdn.example.test/result.mp4',
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    }
    await dataStore.transact((data) => ({
      ...data,
      settings: { ...data.settings, downloadDirectory },
      tasks: [storedTask],
    }))
    let signalFetchEntered: () => void = () => undefined
    const fetchEntered = new Promise<void>((resolve) => {
      signalFetchEntered = resolve
    })
    let releaseFetch: () => void = () => undefined
    const fetchReleased = new Promise<void>((resolve) => {
      releaseFetch = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        signalFetchEntered()
        await fetchReleased
        return validMp4Response()
      }),
    )
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
    })

    const download = coordinator.downloadTask(storedTask.id)
    await fetchEntered
    await dataStore.transact((data) => ({
      ...data,
      tasks: data.tasks.map((task) =>
        task.id === storedTask.id ? { ...task, prompt: 'edited while download was in flight' } : task,
      ),
    }))
    releaseFetch()

    await expect(download).resolves.toEqual({ filePath: join(downloadDirectory, `${storedTask.id}.mp4`) })
    expect((await dataStore.read()).tasks.find((task) => task.id === storedTask.id)).toMatchObject({
      prompt: 'edited while download was in flight',
      localFilePath: join(downloadDirectory, `${storedTask.id}.mp4`),
    })
  })

  test('does not resurrect a task deleted while download is in flight', async () => {
    const dataPath = await createTemporaryDataPath()
    const downloadDirectory = join(dirname(dataPath), 'downloads')
    const dataStore = new VideoToolDataStore(dataPath)
    const storedTask: VideoTask = {
      id: 'local-task-1',
      providerTaskId: 'provider-task-42',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      videoUrl: 'https://cdn.example.test/result.mp4',
      createdAt: '2026-07-12T00:00:00.000Z',
      updatedAt: '2026-07-12T00:02:00.000Z',
    }
    await dataStore.transact((data) => ({
      ...data,
      settings: { ...data.settings, downloadDirectory },
      tasks: [storedTask],
    }))
    let signalFetchEntered: () => void = () => undefined
    const fetchEntered = new Promise<void>((resolve) => {
      signalFetchEntered = resolve
    })
    let releaseFetch: () => void = () => undefined
    const fetchReleased = new Promise<void>((resolve) => {
      releaseFetch = resolve
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        signalFetchEntered()
        await fetchReleased
        return validMp4Response()
      }),
    )
    const eventBus = new TaskEventBus()
    const events: VideoTaskEvent[] = []
    eventBus.subscribe((event) => events.push(event))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
    })

    const download = coordinator.downloadTask(storedTask.id)
    await fetchEntered
    await dataStore.transact((data) => ({ ...data, tasks: [] }))
    releaseFetch()

    await expect(download).rejects.toThrow('Task not found.')
    expect((await dataStore.read()).tasks).toEqual([])
    expect(events).toEqual([])
  })

  test('persists a succeeded provider result as pending before publishing its stable local path', async () => {
    const dataPath = await createTemporaryDataPath()
    const dataStore = new VideoToolDataStore(dataPath)
    const storedTask = withActiveV5Binding({
      id: 'automatic-local-save',
      provider: 'volcengine',
      status: 'running',
      model: quickGenerateRequest.model,
      createdAt: '2026-07-22T00:00:00.000Z',
      updatedAt: '2026-07-22T00:01:00.000Z',
    })
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    const localFilePath = join(dirname(dataPath), 'generated-results', 'automatic-local-save.mp4')
    let releasePersist: () => void = () => undefined
    const persistReleased = new Promise<void>((resolve) => {
      releasePersist = resolve
    })
    let markPersistEntered: () => void = () => undefined
    const persistEntered = new Promise<void>((resolve) => {
      markPersistEntered = resolve
    })
    let statusAtPersist: VideoTask['localSaveStatus']
    const videoResultStore = {
      persist: vi.fn(async () => {
        statusAtPersist = (await dataStore.read()).tasks[0]?.localSaveStatus
        markPersistEntered()
        await persistReleased
        return { filePath: localFilePath, fileUrl: pathToFileURL(localFilePath).toString() }
      }),
    }
    const eventBus = new TaskEventBus()
    const events: VideoTaskEvent[] = []
    eventBus.subscribe((event) => events.push(event))
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus,
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(async () => ({
          ...storedTask,
          status: 'succeeded' as const,
          videoUrl: 'https://cdn.example.test/automatic.mp4',
          updatedAt: '2026-07-22T00:02:00.000Z',
        })),
        cancelTask: vi.fn(),
      }),
      videoResultStore,
    })

    const refreshed = await coordinator.refreshTask(storedTask.id)
    await persistEntered

    expect(refreshed).toMatchObject({ status: 'succeeded', localSaveStatus: 'pending' })
    expect(statusAtPersist).toBe('pending')
    releasePersist()
    await vi.waitFor(async () => {
      expect((await dataStore.read()).tasks[0]).toMatchObject({
        status: 'succeeded',
        localSaveStatus: 'saved',
        localFilePath,
        localFileUrl: 'hoodmagic-media://artifact/automatic-local-save',
      })
    })
    expect(events.map((event) => event.task.localSaveStatus)).toEqual(['pending', 'saved'])
  })

  test('keeps generation succeeded, stores a safe failure, and bounds automatic retries', async () => {
    const dataPath = await createTemporaryDataPath()
    const dataStore = new VideoToolDataStore(dataPath)
    const storedTask: VideoTask = {
      id: 'bounded-local-save-retry',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      videoUrl: 'https://cdn.example.test/private.mp4',
      createdAt: '2026-07-22T00:00:00.000Z',
      updatedAt: '2026-07-22T00:01:00.000Z',
    }
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    const scheduled: Array<{ callback: () => Promise<void>; delayMs: number }> = []
    const videoResultStore = {
      persist: vi.fn(async () => {
        throw new Error('private provider response and C:\\secret\\path')
      }),
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
      videoResultStore,
      localSaveRetryDelaysMs: [10, 20],
      scheduleLocalSaveRetry: (callback, delayMs) => scheduled.push({ callback, delayMs }),
    })

    await coordinator.recoverLocalResults()

    expect((await dataStore.read()).tasks[0]).toMatchObject({
      status: 'succeeded',
      localSaveStatus: 'failed',
      localSaveError: {
        code: 'video_result_save_failed',
        message: 'Video result could not be saved locally. Retry while the provider result is still available.',
      },
    })
    expect(JSON.stringify((await dataStore.read()).tasks[0]?.localSaveError)).not.toMatch(/signature|secret|private/u)
    expect(scheduled.map((item) => item.delayMs)).toEqual([10])

    await scheduled[0]?.callback()
    await vi.waitFor(() => expect(scheduled).toHaveLength(2))
    await scheduled[1]?.callback()

    expect(videoResultStore.persist).toHaveBeenCalledTimes(3)
    expect((await dataStore.read()).tasks[0]).toMatchObject({
      status: 'succeeded',
      localSaveStatus: 'failed',
    })
    expect(scheduled.map((item) => item.delayMs)).toEqual([10, 20])
  })

  test('deduplicates concurrent manual retries and marks a failed local save as saved', async () => {
    const dataPath = await createTemporaryDataPath()
    const dataStore = new VideoToolDataStore(dataPath)
    const storedTask: VideoTask = {
      id: 'manual-local-save-retry',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      videoUrl: 'https://cdn.example.test/manual.mp4',
      localSaveStatus: 'failed',
      localSaveError: {
        code: 'video_result_save_failed',
        message: 'Video result could not be saved locally.',
      },
      createdAt: '2026-07-22T00:00:00.000Z',
      updatedAt: '2026-07-22T00:01:00.000Z',
    }
    await dataStore.transact((data) => ({ ...data, tasks: [storedTask] }))
    const localFilePath = join(dirname(dataPath), 'generated-results', 'manual-local-save-retry.mp4')
    let releasePersist: () => void = () => undefined
    const persistReleased = new Promise<void>((resolve) => {
      releasePersist = resolve
    })
    let markPersistEntered: () => void = () => undefined
    const persistEntered = new Promise<void>((resolve) => {
      markPersistEntered = resolve
    })
    const videoResultStore = {
      persist: vi.fn(async () => {
        markPersistEntered()
        await persistReleased
        return { filePath: localFilePath, fileUrl: pathToFileURL(localFilePath).toString() }
      }),
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
      videoResultStore,
    })

    const first = coordinator.downloadTask(storedTask.id)
    const second = coordinator.downloadTask(storedTask.id)
    await persistEntered
    expect(videoResultStore.persist).toHaveBeenCalledOnce()
    releasePersist()

    await expect(Promise.all([first, second])).resolves.toEqual([
      { filePath: localFilePath },
      { filePath: localFilePath },
    ])
    expect((await dataStore.read()).tasks[0]).toMatchObject({
      localSaveStatus: 'saved',
      localFilePath,
    })
    expect((await dataStore.read()).tasks[0]).not.toHaveProperty('localSaveError')
  })

  test('recovers legacy succeeded tasks without replacing an existing local result', async () => {
    const dataPath = await createTemporaryDataPath()
    const dataStore = new VideoToolDataStore(dataPath)
    const existingFilePath = join(dirname(dataPath), 'existing.mp4')
    await writeFile(existingFilePath, new Uint8Array([1, 2, 3]))
    const legacyTask: VideoTask = {
      id: 'legacy-result-without-local-file',
      provider: 'volcengine',
      status: 'succeeded',
      model: quickGenerateRequest.model,
      videoUrl: 'https://cdn.example.test/legacy.mp4',
      createdAt: '2026-07-22T00:00:00.000Z',
      updatedAt: '2026-07-22T00:01:00.000Z',
    }
    const existingTask: VideoTask = {
      ...legacyTask,
      id: 'existing-local-result',
      localFilePath: existingFilePath,
      localFileUrl: pathToFileURL(existingFilePath).toString(),
      localSaveStatus: 'saved',
    }
    await dataStore.transact((data) => ({ ...data, tasks: [legacyTask, existingTask] }))
    const recoveredFilePath = join(dirname(dataPath), 'generated-results', 'legacy-result-without-local-file.mp4')
    const videoResultStore = {
      persist: vi.fn(async () => ({
        filePath: recoveredFilePath,
        fileUrl: pathToFileURL(recoveredFilePath).toString(),
      })),
    }
    const coordinator = new VideoTaskCoordinator({
      dataStore,
      eventBus: new TaskEventBus(),
      createProviderService: () => ({
        createTask: vi.fn(),
        refreshTask: vi.fn(),
        cancelTask: vi.fn(),
      }),
      videoResultStore,
    })

    await coordinator.recoverLocalResults()

    expect(videoResultStore.persist).toHaveBeenCalledOnce()
    expect(videoResultStore.persist).toHaveBeenCalledWith(legacyTask.id, legacyTask.videoUrl)
    expect((await dataStore.read()).tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: legacyTask.id,
          localSaveStatus: 'saved',
          localFilePath: recoveredFilePath,
        }),
        expect.objectContaining({
          id: existingTask.id,
          localSaveStatus: 'saved',
          localFilePath: existingFilePath,
          localFileUrl: 'hoodmagic-media://artifact/existing-local-result',
        }),
      ]),
    )
  })
})

describe('Main-owned official portrait references', () => {
  const origin: VideoTaskOrigin = { kind: 'workflow', projectId: 'p', workflowId: 'w', nodeId: 'n', runId: 'r' }
  const selection = { kind: 'official_registration' as const, registrationId: 'registration-1', mediaKind: 'image' as const, role: 'reference_image' as const }
  const proof = { ...selection, assetId: 'official-asset-1', contentIdentity: 'sha256:' + 'a'.repeat(64), scope: { connectionId: 'test-video-connection', managementScope: 'account-one', projectName: 'default', region: 'cn-beijing' }, verifiedAt: '2026-10-28T00:00:00.000Z', mediaFacts: { mimeType: 'image/png', sizeBytes: 1024, width: 768, height: 768 } }
  test('resolves a portable registration in Main, dispatches its proof and persists selection in the frozen recipe', async () => {
    const dataPath = await createTemporaryDataPath()
    const dataStore = new VideoToolDataStore(dataPath)
    const resolveOfficialReferences = vi.fn(async () => [structuredClone(proof)])
    const providerService = { createTask: vi.fn(async () => ({ id: 'official-task', providerTaskId: 'official-task', provider: 'volcengine' as const, model: quickGenerateRequest.model, status: 'queued' as const, createdAt: '2026-10-28T00:00:00.000Z', updatedAt: '2026-10-28T00:00:00.000Z' })), refreshTask: vi.fn(), cancelTask: vi.fn() }
    const coordinator = new VideoTaskCoordinator({ dataStore, eventBus: new TaskEventBus(), resolveOfficialReferences, createProviderService: () => providerService })
    const request = { ...quickGenerateRequest, mode: 'reference' as const, officialRegistrations: [structuredClone(selection)] }
    const created = await coordinator.createTask(request, origin)
    expect(resolveOfficialReferences).toHaveBeenCalledOnce()
    expect(providerService.createTask).toHaveBeenCalledWith(expect.objectContaining({ officialAssetReferences: [proof], officialRegistrations: [selection] }), expect.anything(), expect.anything())
    request.officialRegistrations[0]!.registrationId = 'changed-after-submit'
    const reopened = await new VideoToolDataStore(dataPath).readStrict()
    expect(reopened.tasks.find(task => task.id === created.id)?.acceptedRecipe?.configurationSnapshot.officialRegistrations).toEqual([selection])
  })
  test('rejects Renderer-authored official proof before callbacks, persistence or dispatch', async () => {
    const dataStore = new VideoToolDataStore(await createTemporaryDataPath())
    const resolveOfficialReferences = vi.fn()
    const createProviderService = vi.fn()
    const coordinator = new VideoTaskCoordinator({ dataStore, eventBus: new TaskEventBus(), resolveOfficialReferences, createProviderService })
    await expect(coordinator.createTask({ ...quickGenerateRequest, officialAssetReferences: [proof] }, origin)).rejects.toThrow('Main-only')
    expect(resolveOfficialReferences).not.toHaveBeenCalled()
    expect(createProviderService).not.toHaveBeenCalled()
    expect((await dataStore.read()).tasks).toEqual([])
  })
})

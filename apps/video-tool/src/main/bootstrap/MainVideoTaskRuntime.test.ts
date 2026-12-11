import { join } from 'node:path'
import type {
  ProviderHttpClient,
  ProviderHttpRequest,
  ProviderHttpResponse,
  VideoGenerationRequest,
  VideoProviderConfig,
  VideoProviderType,
  VideoTask,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}))
vi.mock('../features/generation/video/videoGenerationComposition', () => ({
  createVideoGenerationComposition: vi.fn(() => ({})),
}))

import { createVideoGenerationComposition } from '../features/generation/video/videoGenerationComposition'
import { createMainVideoGenerationRuntimeComposition } from './MainVideoGenerationRuntimeComposition'
import { createMainVideoTaskRuntime } from './MainVideoTaskRuntime'

const encodeJson = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))

const jsonResponse = (value: unknown): ProviderHttpResponse => ({
  status: 200,
  headers: { 'content-type': 'application/json' },
  body: encodeJson(value),
  elapsedMs: 1,
})

const request: VideoGenerationRequest = {
  provider: 'volcengine',
  modelConfigId: 'selected-volcengine-seedance',
  model: 'doubao-seedance-2-0-fast-260128',
  prompt: 'A paper kite over the sea',
  mode: 'text_only',
  content: [{ type: 'text', text: 'A paper kite over the sea' }],
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
}

const config: VideoProviderConfig = {
  provider: 'volcengine',
  baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  apiKey: 'test-video-key',
  defaultModel: request.model,
  defaultResolution: '720p',
  defaultRatio: '16:9',
  defaultDuration: 5,
  generateAudio: false,
  enableWebSearch: false,
  models: [],
}

const queuedTask: VideoTask = {
  id: 'local-video-task',
  providerTaskId: 'volcengine-task-1',
  provider: 'volcengine',
  status: 'queued',
  model: request.model,
  createdAt: '2026-09-09T01:00:00.000Z',
  updatedAt: '2026-09-09T01:00:00.000Z',
}

const createProviderFactory = (surface: 'chat' | 'canvas', providerHttpClient: ProviderHttpClient) => {
  if (surface === 'canvas') {
    createMainVideoGenerationRuntimeComposition({
      getHost: vi.fn(),
      getWorkflow: vi.fn(),
      readVideoToolData: vi.fn(),
      getGenerationStorageRuntime: vi.fn(),
      generationAdapterRegistry: {} as never,
      providerHttpClient,
      getGeneratedVideoResultsDir: () => join(process.cwd(), '../../tmp/main-video-runtime-tests'),
      getLocalAssetResultsDir: () => 'C:\\HoodMagic\\assets',
      getVideoResultStore: vi.fn(),
      objectStorageService: {} as never,
    })
    const options = vi.mocked(createVideoGenerationComposition).mock.calls.at(-1)?.[0]
    if (!options) throw new Error('Canvas video runtime was not composed.')
    return (provider: VideoProviderType) =>
      options.createTaskService({
        provider,
        contract: 'volcengine.seedance.v1',
        createPath: '/api/v3/contents/generations/tasks',
        reconcilePath: '/api/v3/contents/generations/tasks/{task_id}',
        cancelPath: '/api/v3/contents/generations/tasks/{task_id}',
      })
  }
  return createMainVideoTaskRuntime({
    getVideoToolDataStore: () => {
      throw new Error('Direct provider composition must not read the catalog.')
    },
    getCredentialStore: () => {
      throw new Error('Direct provider composition must not read credentials.')
    },
    providerAdmission: {} as never,
    getGeneratedVideoResultsDir: () => join(process.cwd(), '../../tmp/main-video-runtime-tests'),
    taskEventBus: { subscribe: vi.fn() } as never,
    providerHttpClient,
  }).createProviderService
}

describe.each(['chat', 'canvas'] as const)('Main %s video runtime', (surface) => {
  it.each(['volcengine', 'minimax', 'bailian'] as const)(
    'uses the declared third-party %s route in the real composition',
    async (provider) => {
      const calls: ProviderHttpRequest[] = []
      const http: ProviderHttpClient = {
        request: vi.fn(async (call) => {
          calls.push(call)
          return jsonResponse(
            call.method === 'POST'
              ? { id: `relay-${surface}-${provider}`, status: '' }
              : {
                  code: 'success',
                  data: {
                    task_id: `relay-${surface}-${provider}`,
                    status: 'SUCCESS',
                    result_url: 'https://cdn.test/result.mp4',
                  },
                },
          )
        }),
      }
      const model = provider === 'volcengine' ? request.model : provider === 'minimax' ? 'MiniMax-H3' : 'wan3.0-video'
      const resolution = provider === 'minimax' ? '768p' : '720p'
      const providerConfig: VideoProviderConfig = {
        ...config,
        provider,
        baseUrl: 'https://relay.test/proxy/v1',
        transportContract: 'third-party-video-v1',
        routingScope: `connection-${surface}-${provider}`,
        defaultModel: model,
        defaultResolution: resolution,
      }
      const task = await createProviderFactory(
        surface,
        http,
      )(provider).createTask({ ...request, provider, model, resolution }, providerConfig)
      const result = await createProviderFactory(
        surface,
        http,
      )(provider).refreshTask(task, { ...providerConfig, baseUrl: 'https://changed.test/v1' })
      expect(result).toMatchObject({ status: 'succeeded', videoUrl: 'https://cdn.test/result.mp4' })
      expect(calls.map((call) => [call.method, call.url.origin])).toEqual([
        ['POST', 'https://relay.test'],
        ['GET', 'https://relay.test'],
      ])
      expect(calls[0]!.url.pathname).toBe('/proxy/v1/video/generations')
      expect(JSON.parse(calls[0]!.body as string)).toMatchObject({ model, prompt: request.prompt })
    },
  )
  it.each(['minimax', 'bailian'] as const)('submits and recovers the official %s route', async (provider) => {
    const calls: ProviderHttpRequest[] = []
    const http: ProviderHttpClient = {
      request: vi.fn(async (call) => {
        calls.push(call)
        return jsonResponse(
          provider === 'bailian'
            ? { output: { task_id: 'official-task', task_status: call.method === 'POST' ? 'PENDING' : 'RUNNING' } }
            : {
                task_id: 'official-task',
                task: { id: 'official-task', status: 'running' },
                base_resp: { status_code: 0, status_msg: 'success' },
              },
        )
      }),
    }
    const service = createProviderFactory(surface, http)(provider)
    const model = provider === 'bailian' ? 'wan3.0-video' : 'MiniMax-H3'
    const resolution = provider === 'bailian' ? '720p' : '768p'
    const providerConfig: VideoProviderConfig = {
      ...config,
      provider,
      baseUrl: provider === 'bailian' ? 'https://dashscope.aliyuncs.com' : 'https://api.minimax.cn',
      defaultModel: model,
      defaultResolution: resolution,
    }
    const task = await service.createTask({ ...request, provider, model, resolution }, providerConfig)
    expect(task).toMatchObject({ provider, providerTaskId: 'official-task', status: 'queued' })
    await service.refreshTask(task, providerConfig)
    expect(calls).toHaveLength(2)
    expect(calls.map((call) => call.method)).toEqual(['POST', 'GET'])
    expect(JSON.parse(calls[0]!.body as string)).toMatchObject({ model })
    expect(calls[0]!.url.hostname).toBe(provider === 'bailian' ? 'dashscope.aliyuncs.com' : 'api.minimax.cn')
  })
  it.each([
    'https://ark.cn-beijing.volces.com',
    'https://ark.cn-beijing.volces.com/api/v3/',
    'https://ark.cn-beijing.volces.com:443/api/v3',
  ])('creates, refreshes and cancels through the official Volcengine root: %s', async (baseUrl) => {
    const calls: ProviderHttpRequest[] = []
    const providerHttpClient: ProviderHttpClient = {
      request: vi.fn(async (request: ProviderHttpRequest) => {
        calls.push(request)
        return request.method === 'DELETE'
          ? { status: 204, headers: {}, body: new Uint8Array(), elapsedMs: 1 }
          : jsonResponse({ id: 'volcengine-task-1', status: request.method === 'POST' ? 'queued' : 'running' })
      }),
    }
    const createProviderService = createProviderFactory(surface, providerHttpClient)
    const providerConfig = { ...config, baseUrl }
    const service = createProviderService('volcengine')

    await expect(service.createTask(request, providerConfig)).resolves.toMatchObject({
      provider: 'volcengine',
      providerTaskId: 'volcengine-task-1',
    })
    await expect(service.refreshTask(queuedTask, providerConfig)).resolves.toMatchObject({ status: 'running' })
    await expect(service.cancelTask(queuedTask, providerConfig)).resolves.toMatchObject({ status: 'cancelled' })
    expect(calls).toHaveLength(3)
    expect(calls.map(({ method, url }) => [method, url.toString()])).toEqual([
      ['POST', 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks'],
      ['GET', 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/volcengine-task-1'],
      ['DELETE', 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/volcengine-task-1'],
    ])
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: new URL('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks'),
      headers: {
        Authorization: 'Bearer test-video-key',
        'Content-Type': 'application/json; charset=utf-8',
      },
    })
    expect(JSON.parse(calls[0]?.body as string)).toEqual({
      model: request.model,
      content: [{ type: 'text', text: 'A paper kite over the sea' }],
      resolution: '720p',
      duration: 5,
      ratio: '16:9',
      generate_audio: false,
    })
  })

  it.each([
    'https://relay.example.test',
    'https://relay.example.test/ark/api/v3',
    'https://ark.cn-beijing.volces.com.relay.example.test/api/v3',
    'http://ark.cn-beijing.volces.com/api/v3',
    'https://ark.cn-beijing.volces.com:8443/api/v3',
    'https://ark.cn-beijing.volces.com/custom-prefix',
  ])('rejects create, refresh and cancel without sending requests to %s', async (baseUrl) => {
    const providerHttpClient = { request: vi.fn() }
    const service = createProviderFactory(surface, providerHttpClient)('volcengine')
    const providerConfig = { ...config, baseUrl }
    const expectedError = { code: 'volcengine_official_endpoint_required', retryable: false }

    await expect(service.createTask(request, providerConfig)).rejects.toMatchObject(expectedError)
    await expect(service.refreshTask(queuedTask, providerConfig)).rejects.toMatchObject(expectedError)
    await expect(service.cancelTask(queuedTask, providerConfig)).rejects.toMatchObject(expectedError)
    expect(providerHttpClient.request).not.toHaveBeenCalled()
  })

  it('rejects encoded path traversal in task ids before querying or canceling', async () => {
    const providerHttpClient = { request: vi.fn() }
    const service = createProviderFactory(surface, providerHttpClient)('volcengine')
    const task = { ...queuedTask, providerTaskId: '../other-operation' }

    await expect(service.refreshTask(task, config)).rejects.toMatchObject({
      code: 'volcengine_official_endpoint_required',
    })
    await expect(service.cancelTask(task, config)).rejects.toMatchObject({
      code: 'volcengine_official_endpoint_required',
    })
    expect(providerHttpClient.request).not.toHaveBeenCalled()
  })

  it.each(['hoodmagic'] as const)('rejects removed %s video routes before any network call', (provider) => {
    const providerHttpClient = { request: vi.fn() }
    const createProviderService = createProviderFactory(surface, providerHttpClient)
    expect(() => createProviderService(provider)).toThrow('This video protocol is retired.')
    expect(providerHttpClient.request).not.toHaveBeenCalled()
  })
})

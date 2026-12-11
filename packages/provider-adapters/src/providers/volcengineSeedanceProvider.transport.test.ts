import type {
  ProviderHttpClient,
  ProviderHttpRequest,
  ProviderHttpResponse,
  ProviderRetryPolicy,
  VideoGenerationRequest,
  VideoProviderConfig,
  VideoTask,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import {
  createVolcengineSeedanceProvider,
  getVolcengineTasksUrl,
  mapVolcengineTaskResponse,
} from './volcengineSeedanceProvider'

const request: VideoGenerationRequest = {
  provider: 'volcengine',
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
  baseUrl: 'https://ark.cn-beijing.volces.com/v1',
  apiKey: 'secret-key',
  defaultModel: request.model,
  defaultResolution: '720p',
  defaultRatio: '16:9',
  defaultDuration: 5,
  generateAudio: false,
  enableWebSearch: false,
  models: [],
}

const queuedTask: VideoTask = {
  id: 'local-task-1',
  providerTaskId: 'task-1',
  provider: 'volcengine',
  status: 'queued',
  model: request.model,
  createdAt: '2026-07-19T00:00:00.000Z',
  updatedAt: '2026-07-19T00:00:00.000Z',
}

const encodeJson = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))

const jsonResponse = (
  value: unknown,
  status = 200,
  providerRequestId?: string,
  headers: Record<string, string> = {},
): ProviderHttpResponse => ({
  status,
  headers: {
    'content-type': 'application/json',
    ...(providerRequestId ? { 'x-request-id': providerRequestId } : {}),
    ...headers,
  },
  body: encodeJson(value),
  elapsedMs: 1,
  ...(providerRequestId ? { providerRequestId } : {}),
})

const emptyResponse = (status = 204): ProviderHttpResponse => ({
  status,
  headers: {},
  body: new Uint8Array(),
  elapsedMs: 1,
})

const retryPolicy: ProviderRetryPolicy = {
  maxAttempts: 2,
  baseDelayMs: 1,
  maxDelayMs: 1,
  maxRetryAfterMs: 10,
  jitterRatio: 0,
}

const stalledFetch = (): ReturnType<typeof vi.fn> =>
  vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      if (!signal) {
        return
      }
      if (signal.aborted) {
        reject(signal.reason ?? new Error('request canceled'))
        return
      }
      signal.addEventListener('abort', () => reject(signal.reason ?? new Error('request canceled')), { once: true })
    })
  })

describe('Seedance 2.5 edit wire contract', () => {
  const edit: VideoGenerationRequest = { ...request, model: 'doubao-seedance-2-5-260628', mode: 'edit',
    ratio: 'adaptive', duration: -1, primarySource: { kind: 'asset', assetId: 'fixed-original' },
    content: [{ type: 'text', text: '编辑主源@视频1：删除背景中的对象。' },
      { type: 'video_url', role: 'reference_video', video_url: { url: 'https://media.example.test/original.mp4' } },
      { type: 'image_url', role: 'reference_image', image_url: { url: 'https://media.example.test/annotation.png' } }],
  }
  it.each(['mp4', 'mov'] as const)('serializes %s using the Ark endpoint and reference roles without internal source/annotation/mask fields', async outputFormat => {
    const httpClient = { request: vi.fn<ProviderHttpClient['request']>(async () => jsonResponse({ id: 'edit-task' })) }
    await createVolcengineSeedanceProvider(undefined, { httpClient }).createTask({ ...edit, outputFormat,
      annotationDocument: { id: 'a'.repeat(64), version: 1, sourceRevision: 'b'.repeat(64) },
    }, { ...config, defaultModel: edit.model })
    const wire = httpClient.request.mock.calls[0]?.[0] as ProviderHttpRequest | undefined
    expect(wire?.url.toString()).toBe('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks')
    const body = JSON.parse(wire!.body as string)
    expect(body).toMatchObject({ omni_reference_task_type: 'edit', ratio: 'adaptive', duration: -1, output_format: outputFormat })
    expect(body.content.map((item: { type: string; role?: string }) => item.role ?? item.type)).toEqual(['text', 'reference_video', 'reference_image'])
    for (const field of ['primarySource', 'annotationDocument', 'editRange', 'mask']) expect(body).not.toHaveProperty(field)
  })
  it.each([{ ratio: '16:9' as const }, { duration: 5 }, { content: edit.content.filter(item => item.type !== 'video_url') }])('rejects invalid edit constraints before transport (%j)', async invalid => {
    const httpClient = { request: vi.fn<ProviderHttpClient['request']>(async () => jsonResponse({ id: 'must-not-submit' })) }
    await expect(createVolcengineSeedanceProvider(undefined, { httpClient }).createTask({ ...edit, ...invalid }, config)).rejects.toMatchObject({ code: 'volcengine_model_parameters_invalid' })
    expect(httpClient.request).not.toHaveBeenCalled()
  })
})

const requireListTasks = (provider: ReturnType<typeof createVolcengineSeedanceProvider>) => {
  if (!provider.listTasks) {
    throw new Error('Volcengine provider must expose task listing.')
  }
  return provider.listTasks
}

describe('Volcengine Seedance provider transport contract', () => {
  it.each([
    'https://ark.cn-beijing.volces.com',
    'https://ark.cn-beijing.volces.com/api/v3',
    'https://ark.cn-beijing.volces.com/api/v3/',
    'https://ark.cn-beijing.volces.com/v1',
  ])('uses the same task endpoints and call controls from %s', async (baseUrl) => {
    const calls: ProviderHttpRequest[] = []
    const httpClient: ProviderHttpClient = {
      request: vi.fn(async (incoming: ProviderHttpRequest) => {
        calls.push(incoming)
        if (incoming.method === 'POST') {
          return jsonResponse({ id: 'task-1', status: 'queued' }, 200, 'request-create')
        }
        if (incoming.method === 'DELETE') {
          return emptyResponse()
        }
        if (incoming.url.pathname.endsWith('/tasks')) {
          return jsonResponse({ items: [{ id: 'task-list-1', status: 'running' }] }, 200, 'request-list')
        }
        return jsonResponse({ id: 'task-1', status: 'running' }, 200, 'request-get')
      }),
    }
    const provider = createVolcengineSeedanceProvider(undefined, {
      httpClient,
      correlationIdPrefix: 'contract',
      timeoutMs: 1_234,
      maxResponseBytes: 2_048,
    })
    const listTasks = requireListTasks(provider)
    const controller = new AbortController()
    const options = {
      signal: controller.signal,
      timeoutMs: 5_000,
      maxResponseBytes: 4_096,
      correlationId: 'caller-correlation',
    }
    const providerConfig = { ...config, baseUrl }

    const created = await provider.createTask(request, providerConfig, options)
    const refreshed = await provider.getTask('task-1', providerConfig, created, options)
    const cancelled = await provider.cancelTask('task-1', providerConfig, created, options)
    const listed = await listTasks(
      providerConfig,
      { pageNumber: 2, pageSize: 5, status: 'running', model: request.model, taskIds: ['task-1', 'task-2'] },
      options,
    )
    const defaultListed = await listTasks(providerConfig)

    expect(refreshed).toMatchObject({ id: 'task-1', providerTaskId: 'task-1', status: 'running' })
    expect(cancelled).toMatchObject({ id: 'task-1', providerTaskId: 'task-1', status: 'cancelled' })
    expect(listed).toMatchObject([{ id: 'task-list-1', providerTaskId: 'task-list-1', status: 'running' }])
    expect(defaultListed).toMatchObject([{ id: 'task-list-1', providerTaskId: 'task-list-1', status: 'running' }])
    expect(calls.map(({ method, url }) => [method, url.toString().split('?')[0]])).toEqual([
      ['POST', 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks'],
      ['GET', 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/task-1'],
      ['DELETE', 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/task-1'],
      ['GET', 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks'],
      ['GET', 'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks'],
    ])
    for (const call of calls.slice(0, 4)) {
      expect(call).toMatchObject({
        timeoutMs: 5_000,
        maxResponseBytes: 4_096,
        correlationId: 'caller-correlation',
        headers: {
          Authorization: 'Bearer secret-key',
          'Content-Type': 'application/json; charset=utf-8',
        },
      })
      expect(call.signal).toBe(controller.signal)
    }
    expect(calls[0]?.expectedContent).toBe('json')
    expect(calls[2]?.expectedContent).toBe('empty')
    expect(calls[0]?.body).toEqual(expect.any(String))
    expect(calls[3]?.url.searchParams.getAll('filter.task_ids')).toEqual(['task-1', 'task-2'])
    expect(calls[3]?.url.searchParams.get('page_num')).toBe('2')
    expect(calls[4]).toMatchObject({
      timeoutMs: 1_234,
      maxResponseBytes: 2_048,
      correlationId: 'contract-list-1',
      expectedContent: 'json',
    })
    expect(calls[4]?.signal).toBeUndefined()
    expect(httpClient.request).toHaveBeenCalledTimes(5)
  })

  it.each([
    'https://relay.example.test/ark',
    'https://relay.example.test/ark/api/v3',
    'https://relay.example.test/ark/api/v3/',
  ])('preserves a configured relay prefix without repeating the API root for %s', (baseUrl) => {
    expect(getVolcengineTasksUrl(baseUrl)).toBe('https://relay.example.test/ark/api/v3/contents/generations/tasks')
  })

  it.each([
    'https://ark.cn-beijing.volces.com/api/v3/contents/generations',
    'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks',
    'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/task-1',
    'https://ark.cn-beijing.volces.com/api/v3/images/generations',
    'https://ark.cn-beijing.volces.com/api/v3/models',
    'https://relay.example.test/ark/api/v3/chat/completions',
    'https://operator:password@ark.cn-beijing.volces.com/api/v3',
    'https://ark.cn-beijing.volces.com/api/v3?token=not-a-key',
    'https://ark.cn-beijing.volces.com/api/v3#fragment',
  ])('rejects an operation or unsafe base URL before transport: %s', async (baseUrl) => {
    const httpClient = { request: vi.fn() }
    const provider = createVolcengineSeedanceProvider(undefined, { httpClient })

    await expect(provider.createTask(request, { ...config, baseUrl })).rejects.toMatchObject({
      code: 'volcengine_provider_url_invalid',
    })
    expect(httpClient.request).not.toHaveBeenCalled()
  })

  it.each([
    [
      'create',
      'volcengine_create_task_failed',
      (provider: ReturnType<typeof createVolcengineSeedanceProvider>, options: AbortSignal) =>
        provider.createTask(request, config, { signal: options, timeoutMs: 5_000, correlationId: 'caller-cancel' }),
    ],
    [
      'list',
      'volcengine_list_tasks_failed',
      (provider: ReturnType<typeof createVolcengineSeedanceProvider>, options: AbortSignal) =>
        requireListTasks(provider)(config, undefined, {
          signal: options,
          timeoutMs: 5_000,
          correlationId: 'caller-cancel',
        }),
    ],
  ])('maps caller cancellation for %s to a safe adapter error', async (_operation, errorCode, invoke) => {
    const provider = createVolcengineSeedanceProvider(stalledFetch())
    const controller = new AbortController()
    const pending = invoke(provider, controller.signal)

    controller.abort()

    await expect(pending).rejects.toMatchObject({
      code: errorCode,
      transportCode: 'CANCELED',
      retryable: false,
      correlationId: 'caller-cancel',
    })
  })

  it('maps a transport timeout to a safe adapter error', async () => {
    const provider = createVolcengineSeedanceProvider(stalledFetch())

    await expect(
      provider.createTask(request, config, {
        timeoutMs: 20,
        correlationId: 'request-timeout',
      }),
    ).rejects.toMatchObject({
      code: 'volcengine_create_task_failed',
      transportCode: 'PROVIDER_TIMEOUT',
      retryable: true,
      correlationId: 'request-timeout',
    })
  })

  it('retries readonly task reads but never replays create or cancel', async () => {
    let getAttempts = 0
    let listAttempts = 0
    let createAttempts = 0
    let cancelAttempts = 0
    const httpClient: ProviderHttpClient = {
      request: async (incoming) => {
        if (incoming.method === 'POST') {
          createAttempts += 1
          return jsonResponse({ message: 'unavailable' }, 503)
        }
        if (incoming.method === 'DELETE') {
          cancelAttempts += 1
          return emptyResponse(503)
        }
        if (incoming.url.pathname.endsWith('/task-1')) {
          getAttempts += 1
          return getAttempts === 1
            ? jsonResponse({ message: 'rate limited' }, 429, undefined, {
                'content-type': 'application/json',
                'retry-after': '0',
              })
            : jsonResponse({ id: 'task-1', status: 'running' })
        }
        listAttempts += 1
        return listAttempts === 1
          ? jsonResponse({ message: 'unavailable' }, 503)
          : jsonResponse({ items: [{ id: 'task-list-1', status: 'running' }] })
      },
    }
    const provider = createVolcengineSeedanceProvider(undefined, { httpClient, retryPolicy })
    const listTasks = requireListTasks(provider)

    await expect(provider.getTask('task-1', config, queuedTask)).resolves.toMatchObject({ providerTaskId: 'task-1' })
    await expect(listTasks(config)).resolves.toMatchObject([{ providerTaskId: 'task-list-1' }])
    await expect(provider.createTask(request, config)).rejects.toMatchObject({
      code: 'volcengine_create_task_failed',
      status: 503,
    })
    await expect(provider.cancelTask('task-1', config, queuedTask)).rejects.toMatchObject({
      code: 'volcengine_cancel_task_failed',
      status: 503,
    })

    expect(getAttempts).toBe(2)
    expect(listAttempts).toBe(2)
    expect(createAttempts).toBe(1)
    expect(cancelAttempts).toBe(1)
  })

  it('cancels a readonly retry backoff without starting a second request', async () => {
    let attempts = 0
    const httpClient: ProviderHttpClient = {
      request: async () => {
        attempts += 1
        return jsonResponse({ message: 'unavailable' }, 503)
      },
    }
    const provider = createVolcengineSeedanceProvider(undefined, {
      httpClient,
      retryPolicy: { ...retryPolicy, baseDelayMs: 1_000, maxDelayMs: 1_000 },
    })
    const controller = new AbortController()
    const pending = provider.getTask('task-1', config, queuedTask, {
      signal: controller.signal,
      correlationId: 'retry-backoff-cancel',
    })

    await Promise.resolve()
    controller.abort()

    await expect(pending).rejects.toMatchObject({
      code: 'volcengine_get_task_failed',
      transportCode: 'CANCELED',
      retryable: false,
      correlationId: 'retry-backoff-cancel',
    })
    expect(attempts).toBe(1)
  })

  it.each(['text/html', 'text/plain'])('rejects a 200 response with %s content type', async (contentType) => {
    const fetchMock = vi.fn(
      async () =>
        new Response('<html>provider error</html>', {
          status: 200,
          headers: { 'Content-Type': contentType },
        }),
    )
    const provider = createVolcengineSeedanceProvider(fetchMock)

    await expect(
      provider.createTask(request, config, { correlationId: `content-type-${contentType}` }),
    ).rejects.toMatchObject({
      code: 'volcengine_create_task_failed',
      transportCode: 'PROVIDER_PROTOCOL_ERROR',
      retryable: false,
    })
  })

  it('rejects a response larger than the per-call maximum without retaining its body', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response('x'.repeat(64), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': '64',
          },
        }),
    )
    const provider = createVolcengineSeedanceProvider(fetchMock)

    const error = await provider
      .createTask(request, config, {
        maxResponseBytes: 8,
        correlationId: 'response-limit',
      })
      .catch((caught: unknown) => caught)

    expect(error).toMatchObject({
      code: 'volcengine_create_task_failed',
      transportCode: 'PROVIDER_PROTOCOL_ERROR',
      retryable: false,
    })
    expect((error as { responseBody?: unknown }).responseBody).toBeUndefined()
    expect(JSON.stringify(error)).not.toContain('xxxxxxxx')
  })

  it('fails closed when a create response has no provider-issued task id', async () => {
    const httpClient: ProviderHttpClient = {
      request: vi.fn(async () => jsonResponse({ status: 'queued', authorization: 'Bearer raw-provider-secret' })),
    }
    const provider = createVolcengineSeedanceProvider(undefined, { httpClient })

    const error = await provider.createTask(request, config).catch((caught: unknown) => caught)

    expect(error).toMatchObject({ code: 'volcengine_task_id_missing' })
    expect(JSON.stringify(error)).not.toContain('raw-provider-secret')
  })

  it('fails closed when a get response has no provider-issued task id', async () => {
    const httpClient: ProviderHttpClient = {
      request: vi.fn(async () => jsonResponse({ status: 'running' })),
    }
    const provider = createVolcengineSeedanceProvider(undefined, { httpClient })

    await expect(provider.getTask('task-1', config, queuedTask)).rejects.toMatchObject({
      code: 'volcengine_task_id_missing',
    })
  })

  it('fails closed for a malformed list envelope or list item without a real id', async () => {
    const httpClient: ProviderHttpClient = {
      request: vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ data: [] }))
        .mockResolvedValueOnce(jsonResponse({ items: [{ status: 'queued' }] })),
    }
    const provider = createVolcengineSeedanceProvider(undefined, { httpClient })

    const listTasks = requireListTasks(provider)

    await expect(listTasks(config)).rejects.toMatchObject({ code: 'volcengine_list_tasks_invalid' })
    await expect(listTasks(config)).rejects.toMatchObject({ code: 'volcengine_task_id_missing' })
  })

  it('does not persist raw responses or recursively treat input metadata as output', async () => {
    const task = mapVolcengineTaskResponse(
      {
        id: 'task-safe',
        status: 'RUNNING',
        authorization: 'Bearer raw-provider-secret',
        metadata: { video_url: 'https://example.com/input.mp4' },
        data: { content: { video_url: 'https://example.com/echoed-input.mp4' } },
      },
      {
        ...queuedTask,
        id: 'local-safe',
        providerTaskId: 'task-safe',
        raw: { authorization: 'Bearer persisted-provider-secret' },
      },
    )

    expect(task).toMatchObject({ id: 'local-safe', providerTaskId: 'task-safe', status: 'running' })
    expect(task.videoUrl).toBeUndefined()
    expect(task).not.toHaveProperty('raw')
    expect(JSON.stringify(task)).not.toContain('provider-secret')
  })

  it('fails closed when success lacks the contract output, even if a previous task has a URL', () => {
    expect(() =>
      mapVolcengineTaskResponse(
        { id: 'task-missing-output', status: 'SUCCESS' },
        {
          ...queuedTask,
          id: 'local-missing-output',
          providerTaskId: 'task-missing-output',
          videoUrl: 'https://example.com/previous-output.mp4',
        },
      ),
    ).toThrow(/output/i)
  })

  it('does not carry a legacy raw task snapshot through cancellation', async () => {
    const httpClient: ProviderHttpClient = {
      request: vi.fn(async () => emptyResponse()),
    }
    const provider = createVolcengineSeedanceProvider(undefined, { httpClient })

    const cancelled = await provider.cancelTask('task-1', config, {
      ...queuedTask,
      raw: { authorization: 'Bearer persisted-provider-secret' },
    })

    expect(cancelled).toMatchObject({ providerTaskId: 'task-1', status: 'cancelled' })
    expect(cancelled).not.toHaveProperty('raw')
    expect(JSON.stringify(cancelled)).not.toContain('provider-secret')
  })
})

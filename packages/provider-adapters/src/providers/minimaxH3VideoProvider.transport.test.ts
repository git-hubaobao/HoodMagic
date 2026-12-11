import type {
  ProviderHttpClient,
  ProviderHttpRequest,
  ProviderHttpResponse,
  VideoGenerationRequest,
  VideoProviderConfig,
  VideoTask,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import {
  buildMiniMaxH3RequestBody,
  createMiniMaxH3VideoProvider,
  getMiniMaxH3CreateUrl,
  getMiniMaxH3DeleteUrl,
  getMiniMaxH3QueryUrl,
  mapMiniMaxH3TaskResponse,
} from './minimaxH3VideoProvider'

const request: VideoGenerationRequest = {
  provider: 'minimax',
  model: 'MiniMax-H3',
  prompt: 'A paper kite over the sea',
  mode: 'text_only',
  content: [{ type: 'text', text: 'A paper kite over the sea' }],
  resolution: '768p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,
}

const config: VideoProviderConfig = {
  provider: 'minimax',
  baseUrl: 'https://api.minimax.cn',
  apiKey: 'secret-key',
  defaultModel: request.model,
  defaultResolution: '768p',
  defaultRatio: '16:9',
  defaultDuration: 5,
  generateAudio: false,
  enableWebSearch: false,
  models: [],
}

const queuedTask: VideoTask = {
  id: 'local-task-1',
  providerTaskId: 'task-1',
  provider: 'minimax',
  status: 'queued',
  model: request.model,
  createdAt: '2026-09-08T00:00:00.000Z',
  updatedAt: '2026-09-08T00:00:00.000Z',
}

const encodeJson = (value: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(value))

const jsonResponse = (value: unknown, status = 200, providerRequestId?: string): ProviderHttpResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: encodeJson(value),
  elapsedMs: 1,
  ...(providerRequestId ? { providerRequestId } : {}),
})

describe('MiniMax H3 V2 provider transport contract', () => {
  it('preserves the explicitly documented Chinese API watermark option', () => {
    expect(buildMiniMaxH3RequestBody({...request,watermark:true})).toHaveProperty('aigc_watermark',true)
    expect(buildMiniMaxH3RequestBody({...request,watermark:false})).toHaveProperty('aigc_watermark',false)
  })
  it('uses the documented routes, bearer auth, and bounded injected transport controls', async () => {
    const calls: ProviderHttpRequest[] = []
    const httpClient: ProviderHttpClient = {
      request: vi.fn(async (incoming: ProviderHttpRequest) => {
        calls.push(incoming)
        if (incoming.method === 'POST') return jsonResponse({ task_id: 'task-1' }, 200, 'request-create')
        if (incoming.method === 'GET') {
          return jsonResponse({
            task: {
              id: 'task-1',
              model: request.model,
              status: 'succeeded',
              created_at: 1_788_825_600,
              updated_at: 1_788_825_660,
              content: { url: 'https://cdn.example.test/output.mp4' },
              usage: { total_tokens: 99, completion_tokens: 88 },
            },
          })
        }
        return jsonResponse({ task_id: 'task-1', action: 'cancelled', status: 'cancelled' })
      }),
    }
    const provider = createMiniMaxH3VideoProvider(undefined, {
      httpClient,
      timeoutMs: 1_234,
      maxResponseBytes: 2_048,
      correlationIdPrefix: 'contract',
    })
    const controller = new AbortController()
    const options = {
      signal: controller.signal,
      timeoutMs: 5_000,
      maxResponseBytes: 4_096,
      correlationId: 'caller-correlation',
    }

    const created = await provider.createTask(request, config, options)
    const queried = await provider.getTask('task-1', config, created, options)
    const cancelled = await provider.cancelTask('task-1', config, created, options)

    expect(created).toMatchObject({ providerTaskId: 'task-1', status: 'queued' })
    expect(queried).toMatchObject({
      id: 'task-1',
      providerTaskId: 'task-1',
      status: 'succeeded',
      videoUrl: 'https://cdn.example.test/output.mp4',
      usage: { totalTokens: 99, completionTokens: 88 },
    })
    expect(cancelled).toMatchObject({ providerTaskId: 'task-1', status: 'cancelled' })
    expect(calls.map(({ method, url }) => [method, url.toString()])).toEqual([
      ['POST', 'https://api.minimax.cn/v2/video_generation'],
      ['GET', 'https://api.minimax.cn/v2/query/video_generation/task-1'],
      ['DELETE', 'https://api.minimax.cn/v2/video_generation/task-1'],
    ])
    expect(calls[0]).toMatchObject({
      headers: {
        Authorization: 'Bearer secret-key',
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({
        model: 'MiniMax-H3',
        content: [{ type: 'text', text: request.prompt }],
        resolution: '768P',
        duration: 5,
        ratio: '16:9',
      }),
      expectedContent: 'json',
      ...options,
    })
    for (const call of calls) {
      expect(call).toMatchObject({
        timeoutMs: 5_000,
        maxResponseBytes: 4_096,
        correlationId: 'caller-correlation',
      })
      expect(call.signal).toBe(controller.signal)
    }
  })

  it('normalizes a terminal V1 root before appending documented MiniMax V2 paths', () => {
    expect(getMiniMaxH3CreateUrl('https://api.minimax.cn')).toBe('https://api.minimax.cn/v2/video_generation')
    expect(getMiniMaxH3CreateUrl('https://api.minimax.cn/')).toBe('https://api.minimax.cn/v2/video_generation')
    expect(getMiniMaxH3CreateUrl('https://api.minimax.cn/v1')).toBe('https://api.minimax.cn/v2/video_generation')
    expect(getMiniMaxH3QueryUrl('https://api.minimax.cn/v1/', 'task-1')).toBe(
      'https://api.minimax.cn/v2/query/video_generation/task-1',
    )
  })

  it('retains a relay path prefix while replacing only a terminal V1 API root', () => {
    expect(getMiniMaxH3CreateUrl('https://relay.example.test/minimax/v1')).toBe(
      'https://relay.example.test/minimax/v2/video_generation',
    )
    expect(getMiniMaxH3QueryUrl('https://relay.example.test/minimax/v1/', 'task / 1')).toBe(
      'https://relay.example.test/minimax/v2/query/video_generation/task%20%2F%201',
    )
    expect(getMiniMaxH3DeleteUrl('https://relay.example.test/minimax/v1/', 'task-1')).toBe(
      'https://relay.example.test/minimax/v2/video_generation/task-1',
    )
  })

  it('retains a relay path prefix without a terminal V1 root and appends only documented MiniMax V2 paths', () => {
    expect(getMiniMaxH3CreateUrl('https://relay.example.test/gateway')).toBe(
      'https://relay.example.test/gateway/v2/video_generation',
    )
    expect(getMiniMaxH3QueryUrl('https://relay.example.test/gateway/', 'task / 1')).toBe(
      'https://relay.example.test/gateway/v2/query/video_generation/task%20%2F%201',
    )
    expect(getMiniMaxH3DeleteUrl('https://relay.example.test/gateway/', 'task-1')).toBe(
      'https://relay.example.test/gateway/v2/video_generation/task-1',
    )
  })

  it('uses the normalized relay V2 route in the injected transport', async () => {
    const httpClient: ProviderHttpClient = {
      request: vi.fn(async () => jsonResponse({ task_id: 'task-1' })),
    }
    const provider = createMiniMaxH3VideoProvider(undefined, { httpClient })

    await provider.createTask(request, { ...config, baseUrl: 'https://relay.example.test/minimax/v1/' })

    expect(httpClient.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        url: new URL('https://relay.example.test/minimax/v2/video_generation'),
      }),
    )
  })

  it.each(['https://api.minimax.cn?x=1', 'ftp://api.minimax.cn', 'https://user:pass@api.minimax.cn'])(
    'rejects an invalid base URL before a request is sent: %s',
    async (baseUrl) => {
      const httpClient: ProviderHttpClient = { request: vi.fn() }
      const provider = createMiniMaxH3VideoProvider(undefined, { httpClient })

      await expect(provider.createTask(request, { ...config, baseUrl })).rejects.toMatchObject({
        code: 'minimax_provider_url_invalid',
      })
      expect(httpClient.request).not.toHaveBeenCalled()
    },
  )

  it('serializes documented H3 V2 fields without silently rewriting frame ratio', () => {
    expect(
      buildMiniMaxH3RequestBody({
        ...request,
        mode: 'first_frame',
        resolution: '2k',
        ratio: 'adaptive',
        generateAudio: false,
        content: [
          { type: 'text', text: request.prompt },
          { type: 'image_url', image_url: { url: 'https://cdn.example.test/frame.png' }, role: 'first_frame' },
        ],
      }),
    ).toEqual({
      model: 'MiniMax-H3',
      content: [
        { type: 'text', text: request.prompt },
        { type: 'image_url', image_url: { url: 'https://cdn.example.test/frame.png' }, role: 'first_frame' },
      ],
      resolution: '2K',
      duration: 5,
      ratio: 'adaptive',
    })
  })

  it.each([
    ['unsupported audio toggle', { generateAudio: true }],
    ['unsupported tail output', { returnLastFrame: true }],
    ['unsupported provider model', { model: 'MiniMax-H4' }],
    ['unsupported core resolution', { resolution: '720p' }],
    ['unsupported H3 resolution', { resolution: '480p' }],
    ['H3 Max 2K resolution', { model: 'MiniMax-H3-Max', resolution: '2k' }],
    ['adaptive text ratio', { ratio: 'adaptive' }],
    ['non-integer duration', { duration: 5.5 }],
    [
      'missing content text',
      { content: [{ type: 'image_url', image_url: { url: 'https://cdn.example.test/frame.png' } }] },
    ],
    [
      'mixed frame and references',
      {
        content: [
          { type: 'text', text: request.prompt },
          { type: 'image_url', image_url: { url: 'https://cdn.example.test/frame.png' }, role: 'first_frame' },
          { type: 'audio_url', audio_url: { url: 'https://cdn.example.test/reference.mp3' }, role: 'reference_audio' },
        ],
      },
    ],
  ])('rejects %s rather than guessing a MiniMax request', (_case, overrides) => {
    expect(() => buildMiniMaxH3RequestBody({ ...request, ...overrides } as VideoGenerationRequest)).toThrow()
  })

  it('maps a queried video task without retaining raw provider data', () => {
    const task = mapMiniMaxH3TaskResponse(
      {
        task: {
          id: 'task-1',
          model: request.model,
          status: 'failed',
          error: { code: '1026', message: 'sensitive content', authorization: 'Bearer secret-key' },
          created_at: 1_788_825_600,
          updated_at: 1_788_825_660,
          authorization: 'Bearer secret-key',
        },
      },
      { ...queuedTask, raw: { authorization: 'Bearer persisted-secret' } },
    )

    expect(task).toMatchObject({
      id: 'local-task-1',
      providerTaskId: 'task-1',
      status: 'failed',
      error: { code: '1026', message: 'sensitive content' },
    })
    expect(task).not.toHaveProperty('raw')
    expect(JSON.stringify(task)).not.toContain('secret')
  })

  it.each([
    [
      'missing create task id',
      async (provider: ReturnType<typeof createMiniMaxH3VideoProvider>) => provider.createTask(request, config),
    ],
    [
      'missing query task object',
      async (provider: ReturnType<typeof createMiniMaxH3VideoProvider>) =>
        provider.getTask('task-1', config, queuedTask),
    ],
    [
      'success without output URL',
      async (provider: ReturnType<typeof createMiniMaxH3VideoProvider>) =>
        provider.getTask('task-1', config, queuedTask),
    ],
  ])('fails closed for %s', async (_case, invoke) => {
    const response =
      _case === 'missing create task id'
        ? { status: 'queued', authorization: 'Bearer secret-key' }
        : _case === 'missing query task object'
          ? { authorization: 'Bearer secret-key' }
          : { task: { id: 'task-1', status: 'succeeded', authorization: 'Bearer secret-key' } }
    const provider = createMiniMaxH3VideoProvider(undefined, {
      httpClient: { request: vi.fn(async () => jsonResponse(response)) },
    })

    const error = await invoke(provider).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(Error)
    expect(JSON.stringify(error)).not.toContain('secret-key')
  })

  it('represents queued cancellation and succeeded or failed record deletion exactly as documented', async () => {
    const httpClient: ProviderHttpClient = {
      request: vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ task_id: 'task-1', action: 'cancelled', status: 'cancelled' }))
        .mockResolvedValueOnce(jsonResponse({ task_id: 'task-1', action: 'deleted', status: 'deleted' }))
        .mockResolvedValueOnce(jsonResponse({ task_id: 'task-1', action: 'deleted', status: 'deleted' })),
    }
    const provider = createMiniMaxH3VideoProvider(undefined, { httpClient })

    await expect(provider.cancelTask('task-1', config, queuedTask)).resolves.toMatchObject({ status: 'cancelled' })
    await expect(provider.cancelTask('task-1', config, { ...queuedTask, status: 'succeeded' })).resolves.toBeUndefined()
    await expect(provider.cancelTask('task-1', config, { ...queuedTask, status: 'failed' })).resolves.toBeUndefined()
  })

  it.each(['running', 'cancelled'] as const)('does not request an unsupported %s cancellation', async (status) => {
    const httpClient: ProviderHttpClient = { request: vi.fn() }
    const provider = createMiniMaxH3VideoProvider(undefined, { httpClient })

    await expect(provider.cancelTask('task-1', config, { ...queuedTask, status })).rejects.toMatchObject({
      code: 'minimax_cancel_task_unsupported_status',
    })
    expect(httpClient.request).not.toHaveBeenCalled()
  })

  it('fails closed for malformed cancel responses and never treats deletion as cancellation', async () => {
    const httpClient: ProviderHttpClient = {
      request: vi.fn(async () => jsonResponse({ task_id: 'task-1', action: 'cancelled', status: 'deleted' })),
    }
    const provider = createMiniMaxH3VideoProvider(undefined, { httpClient })

    await expect(provider.cancelTask('task-1', config, queuedTask)).rejects.toMatchObject({
      code: 'minimax_cancel_response_invalid',
    })
  })
})

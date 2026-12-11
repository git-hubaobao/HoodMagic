import { normalizeVideoTaskStatus, type VideoGenerationRequest } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { VideoTaskService } from '../services/videoTaskService'
import { createMockVideoProvider } from './mockVideoProvider'
import {
  buildVolcengineSeedanceRequestBody,
  createVolcengineSeedanceProvider,
  getVolcengineTasksUrl,
  mapVolcengineTaskResponse,
} from './volcengineSeedanceProvider'

const request: VideoGenerationRequest = {
  provider: 'hoodmagic',
  model: 'doubao-seedance-2-0-fast-260128',
  prompt: 'Make the sunflower sway in the wind.',
  mode: 'reference',
  content: [
    { type: 'text', text: 'Make the sunflower sway in the wind.' },
    {
      type: 'image_url',
      image_url: { url: 'asset://asset-20260403150605-bfjwz' },
      role: 'reference_image',
    },
  ],
  resolution: '720p',
  ratio: 'adaptive',
  duration: 5,
  generateAudio: true,
  seed: 11,
  watermark: false,
}

const { seed: legacySeed, ...officialRequest } = request

const seedanceRolePayloads: Array<{
  mode: VideoGenerationRequest['mode']
  content: VideoGenerationRequest['content']
}> = [
  {
    mode: 'first_frame',
    content: [
      { type: 'text', text: 'Animate from the opening frame.' },
      {
        type: 'image_url',
        image_url: { url: 'https://cdn.example/first-frame.png' },
        role: 'first_frame',
      },
    ],
  },
  {
    mode: 'first_last_frame',
    content: [
      { type: 'text', text: 'Interpolate between the opening and closing frames.' },
      {
        type: 'image_url',
        image_url: { url: 'https://cdn.example/first-frame.png' },
        role: 'first_frame',
      },
      {
        type: 'image_url',
        image_url: { url: 'https://cdn.example/last-frame.png' },
        role: 'last_frame',
      },
    ],
  },
  {
    mode: 'reference',
    content: [
      { type: 'text', text: 'Use every reference.' },
      {
        type: 'image_url',
        image_url: { url: 'https://cdn.example/reference.png' },
        role: 'reference_image',
      },
      {
        type: 'video_url',
        video_url: { url: 'https://cdn.example/reference.mp4' },
        role: 'reference_video',
      },
      {
        type: 'audio_url',
        audio_url: { url: 'https://cdn.example/reference.mp3' },
        role: 'reference_audio',
      },
    ],
  },
]

describe('provider payload builders', () => {

  it('builds Volcengine top-level request bodies', () => {
    const body = buildVolcengineSeedanceRequestBody({ ...officialRequest, provider: 'volcengine' })
    expect(body).toMatchObject({
      model: 'doubao-seedance-2-0-fast-260128',
      duration: 5,
      resolution: '720p',
      ratio: 'adaptive',
      generate_audio: true,
      watermark: false,
      content: [
        { type: 'text', text: 'Make the sunflower sway in the wind.' },
        {
          type: 'image_url',
          image_url: { url: 'asset://asset-20260403150605-bfjwz' },
          role: 'reference_image',
        },
      ],
    })
    expect(body).not.toHaveProperty('prompt_preview')
    expect(body).not.toHaveProperty('seed')
    expect(() => buildVolcengineSeedanceRequestBody({ ...officialRequest, provider: 'volcengine', seed: legacySeed ?? 11 })).toThrow()
  })

  it('passes mixed reference content through the official provider without internal metadata', () => {
    const mixedContent: VideoGenerationRequest['content'] = [
      { type: 'text', text: 'Use every reference.' },
      {
        type: 'image_url',
        image_url: { url: 'https://cdn.example/image.png' },
        role: 'reference_image',
        assetType: 'Image',
        name: 'Internal image name',
      },
      {
        type: 'video_url',
        video_url: { url: 'https://cdn.example/video.mp4' },
        role: 'reference_video',
        assetType: 'Video',
        name: 'Internal video name',
      },
      {
        type: 'audio_url',
        audio_url: { url: 'https://cdn.example/audio.mp3' },
        role: 'reference_audio',
        assetType: 'Audio',
        name: 'Internal audio name',
      },
    ]
    const expected = mixedContent.map((item) => {
      if (item.type === 'text') return item
      if (item.type === 'image_url') {
        return { type: item.type, image_url: item.image_url, role: item.role }
      }
      if (item.type === 'video_url') {
        return { type: item.type, video_url: item.video_url, role: item.role }
      }
      return { type: item.type, audio_url: item.audio_url, role: item.role }
    })

    expect(buildVolcengineSeedanceRequestBody({ ...officialRequest, content: mixedContent, provider: 'volcengine' }).content).toEqual(expected)
  })

  it.each(seedanceRolePayloads)('preserves all $mode content roles in the Volcengine payload', ({ mode, content }) => {
    expect(
      buildVolcengineSeedanceRequestBody({
        ...officialRequest,
        provider: 'volcengine',
        mode,
        prompt: content[0]?.type === 'text' ? content[0].text : request.prompt,
        content,
      }).content,
    ).toEqual(content)
  })

  it('rejects mixed frame and omni-reference roles before transport', () => {
    const content: VideoGenerationRequest['content'] = [
      { type: 'text', text: 'This invalid combination is rejected by core validation.' },
      {
        type: 'image_url',
        image_url: { url: 'https://cdn.example/first-frame.png' },
        role: 'first_frame',
      },
      {
        type: 'image_url',
        image_url: { url: 'https://cdn.example/reference.png' },
        role: 'reference_image',
      },
    ]

    expect(() =>
      buildVolcengineSeedanceRequestBody({
        ...officialRequest,
        provider: 'volcengine',
        mode: 'first_frame',
        content,
      }),
    ).toThrow()
  })
})

describe('status mapping', () => {
  it('maps provider statuses into internal statuses', () => {
    expect(normalizeVideoTaskStatus('IN_PROGRESS')).toBe('running')
    expect(normalizeVideoTaskStatus('SUCCESS')).toBe('succeeded')
    expect(normalizeVideoTaskStatus('queued')).toBe('queued')
    expect(normalizeVideoTaskStatus('expired')).toBe('expired')
  })
})

describe('task identity mapping', () => {
  it('preserves a local id while refreshing Volcengine provider data', () => {
    const now = new Date().toISOString()
    const task = mapVolcengineTaskResponse(
      { id: 'provider-9', status: 'running' },
      {
        id: 'local-1',
        providerTaskId: 'provider-9',
        provider: 'volcengine',
        model: 'model',
        createdAt: now,
        updatedAt: now,
      },
    )

    expect(task.id).toBe('local-1')
    expect(task.providerTaskId).toBe('provider-9')
  })
})

describe('terminal error mapping', () => {

  it('does not carry a provider fail reason into a successful Volcengine task', () => {
    const now = new Date().toISOString()
    const task = mapVolcengineTaskResponse(
      {
        id: 'provider-success-volc',
        status: 'SUCCESS',
        error: { message: 'https://cdn.example/success-volc.mp4' },
        content: { video_url: 'https://cdn.example/success-volc.mp4' },
      },
      {
        id: 'local-success-volc',
        providerTaskId: 'provider-success-volc',
        provider: 'volcengine',
        model: 'model',
        createdAt: now,
        updatedAt: now,
        error: { message: 'old submission error' },
      },
    )

    expect(task.status).toBe('succeeded')
    expect(task.videoUrl).toBe('https://cdn.example/success-volc.mp4')
    expect(task).not.toHaveProperty('error')
  })
})

describe('mock provider', () => {
  it('creates and completes a task without an API key', async () => {
    const provider = createMockVideoProvider()
    const config = {
      provider: 'hoodmagic' as const,
      baseUrl: 'https://example.com',
      apiKey: '',
      defaultModel: request.model,
      defaultResolution: '720p' as const,
      defaultRatio: 'adaptive' as const,
      defaultDuration: 5,
      generateAudio: false,
      enableWebSearch: false,
      models: [],
    }

    const created = await provider.createTask(request, config)
    const running = await provider.getTask(created.id, config, created)
    const done = await provider.getTask(created.id, config, running)

    expect(created.status).toBe('queued')
    expect(running.status).toBe('running')
    expect(done.status).toBe('succeeded')
    expect(done.videoUrl).toContain('.mp4')
  })
})

describe('Volcengine task endpoint normalization', () => {
  it.each([
    ['https://relay.example/v1', 'https://relay.example/api/v3/contents/generations/tasks'],
    ['https://relay.example/v1/', 'https://relay.example/api/v3/contents/generations/tasks'],
    ['https://relay.example/gateway/v1', 'https://relay.example/gateway/api/v3/contents/generations/tasks'],
    ['https://relay.example/gateway/v1/', 'https://relay.example/gateway/api/v3/contents/generations/tasks'],
  ])('removes a terminal /v1 from %s', (baseUrl, expected) => {
    expect(getVolcengineTasksUrl(baseUrl)).toBe(expected)
  })

  it.each([
    ['https://relay.example', 'https://relay.example/api/v3/contents/generations/tasks'],
    ['https://relay.example/gateway', 'https://relay.example/gateway/api/v3/contents/generations/tasks'],
  ])('preserves non-/v1 prefixes from %s', (baseUrl, expected) => {
    expect(getVolcengineTasksUrl(baseUrl)).toBe(expected)
  })
})

describe('Volcengine provider', () => {
  it('posts to the official tasks endpoint', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: 'cgt-official-1', status: 'queued' }), {
          headers: { 'Content-Type': 'application/json' },
        }),
    )
    const provider = createVolcengineSeedanceProvider(fetchMock)
    const config = {
      provider: 'volcengine' as const,
      baseUrl: 'https://ark.cn-beijing.volces.com',
      apiKey: 'test-key',
      defaultModel: request.model,
      defaultResolution: '720p' as const,
      defaultRatio: 'adaptive' as const,
      defaultDuration: 5,
      generateAudio: false,
      enableWebSearch: false,
      models: [],
    }

    const task = await provider.createTask({ ...officialRequest, provider: 'volcengine' }, config)

    expect(task.id).toBe('cgt-official-1')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks',
      expect.objectContaining({ method: 'POST' }),
    )
  })

  it.each(seedanceRolePayloads)('serializes all $mode roles in the HTTP request body', async ({ mode, content }) => {
    const fetchMock = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ id: `cgt-${mode}`, status: 'queued' }), {
          headers: { 'Content-Type': 'application/json' },
        }),
    )
    const provider = createVolcengineSeedanceProvider(fetchMock)
    const config = {
      provider: 'volcengine' as const,
      baseUrl: 'https://ark.cn-beijing.volces.com',
      apiKey: 'test-key',
      defaultModel: request.model,
      defaultResolution: '720p' as const,
      defaultRatio: 'adaptive' as const,
      defaultDuration: 5,
      generateAudio: false,
      enableWebSearch: false,
      models: [],
    }

    await provider.createTask(
      {
        ...officialRequest,
        provider: 'volcengine',
        mode,
        prompt: content[0]?.type === 'text' ? content[0].text : request.prompt,
        content,
      },
      config,
    )

    const requestInit = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined
    const postedBody = JSON.parse(String(requestInit?.body)) as { content?: unknown }
    expect(postedBody.content).toEqual(content)
  })

  it('refreshes by provider id without replacing the local id', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ id: 'provider-9', status: 'running' }), {
          headers: { 'Content-Type': 'application/json' },
        }),
    )
    const service = new VideoTaskService(createVolcengineSeedanceProvider(fetchMock))
    const now = new Date().toISOString()
    const config = {
      provider: 'volcengine' as const,
      baseUrl: 'https://ark.cn-beijing.volces.com',
      apiKey: 'test-key',
      defaultModel: request.model,
      defaultResolution: '720p' as const,
      defaultRatio: 'adaptive' as const,
      defaultDuration: 5,
      generateAudio: false,
      enableWebSearch: false,
      models: [],
    }

    const refreshed = await service.refreshTask(
      {
        id: 'local-1',
        providerTaskId: 'provider-9',
        provider: 'volcengine',
        status: 'queued',
        model: request.model,
        createdAt: now,
        updatedAt: now,
      },
      config,
    )

    expect(refreshed.id).toBe('local-1')
    expect(refreshed.providerTaskId).toBe('provider-9')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/provider-9',
      expect.objectContaining({ method: 'GET' }),
    )
  })
})

describe('video URL mapping', () => {

  it('rejects a successful Volcengine response with only an output/result wrapper', () => {
    expect(() =>
      mapVolcengineTaskResponse(
        {
          id: 've-alt',
          status: 'SUCCESS',
          result: {
            videoUrl: 'https://example.com/volcengine-alt.mp4',
          },
        },
        {
          id: 've-alt',
          provider: 'volcengine',
          status: 'running',
          model: request.model,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ),
    ).toThrow(/output/i)
  })
})

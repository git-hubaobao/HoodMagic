import { describe, expect, it, vi } from 'vitest'
import type { ProviderHttpClient, VideoGenerationRequest, VideoProviderConfig } from '@hoodmagic/video-core'
import {
  buildThirdPartyVideoRequestBody,
  createThirdPartyVideoProvider,
  thirdPartyVideoEndpoint,
} from './thirdPartyVideoProvider'
const request: VideoGenerationRequest = {
  provider: 'volcengine',
  model: 'doubao-seedance-2-0-fast-260128',
  prompt: 'A quiet sea',
  content: [{ type: 'text', text: 'A quiet sea' }],
  mode: 'text_only',
  resolution: '480p',
  ratio: '16:9',
  duration: 4,
  generateAudio: false,
}
const config = {
  baseUrl: 'https://relay.test/proxy/v1',
  apiKey: 'fixture-only',
  defaultModel: request.model,
} as VideoProviderConfig
const response = (body: unknown) => ({ status: 200, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) })
describe('declared third-party asynchronous video contract', () => {
  it.each(['https://relay.test/proxy', 'https://relay.test/proxy/v1/'])('preserves the proxy prefix for %s', (base) =>
    expect(thirdPartyVideoEndpoint(base).pathname).toBe('/proxy/v1/video/generations'),
  )
  it('compiles Seedance native content under metadata with a nonempty envelope prompt', () =>
    expect(buildThirdPartyVideoRequestBody(request)).toMatchObject({
      model: request.model,
      prompt: request.prompt,
      metadata: { content: request.content, duration: 4, generate_audio: false },
    }))
  it('maps H3 independently from Seedance', () =>
    expect(
      buildThirdPartyVideoRequestBody({ ...request, provider: 'minimax', model: 'MiniMax-H3', resolution: '768p' }),
    ).toMatchObject({ model: 'MiniMax-H3', prompt: request.prompt, duration: 4, resolution: '768P', ratio: '16:9' }))
  it('maps Wan media and parameters at the envelope level', () =>
    expect(
      buildThirdPartyVideoRequestBody({ ...request, provider: 'bailian', model: 'wan3.0-video', resolution: '720p' }),
    ).toMatchObject({ model: 'wan3.0-video', prompt: request.prompt, duration: 4, resolution: '720P', ratio: '16:9' }))
  it('submits once, polls wrapped statuses, and reads actual result_url', async () => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(response({ id: 'task-1', status: '' }))
      .mockResolvedValueOnce(
        response({ code: 'success', data: { task_id: 'task-1', status: 'IN_PROGRESS', progress: '50%' } }),
      )
      .mockResolvedValueOnce(
        response({
          code: 'success',
          data: { task_id: 'task-1', status: 'SUCCESS', result_url: 'https://cdn.test/result.mp4' },
        }),
      )
    const adapter = createThirdPartyVideoProvider('volcengine', { request: send } as ProviderHttpClient)
    const task = await adapter.createTask(request, config)
    expect(task.status).toBe('queued')
    expect((await adapter.getTask('task-1', config, task)).status).toBe('running')
    expect(await adapter.getTask('task-1', config, task)).toMatchObject({
      status: 'succeeded',
      videoUrl: 'https://cdn.test/result.mp4',
    })
    expect(send.mock.calls.filter(([r]) => r.method === 'POST')).toHaveLength(1)
  })
  it('rejects HTTP 200 business failure without resubmitting', async () => {
    const send = vi.fn().mockResolvedValue(response({ code: 'model_not_found', message: 'private upstream text' }))
    await expect(
      createThirdPartyVideoProvider('volcengine', { request: send } as ProviderHttpClient).createTask(request, config),
    ).rejects.toMatchObject({ code: 'third_party_video_business_error' })
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('cannot cancel an undocumented upstream endpoint', async () => {
    const send = vi.fn()
    await expect(
      createThirdPartyVideoProvider('volcengine', { request: send } as ProviderHttpClient).cancelTask('task-1', config),
    ).rejects.toMatchObject({ code: 'third_party_video_cancel_unsupported' })
    expect(send).not.toHaveBeenCalled()
  })
})
it.each(['MiniMax-H3', 'MiniMax-H3-Max'])('keeps %s first-frame controls in its documented metadata', (model) => {
  const body = buildThirdPartyVideoRequestBody({
    ...request,
    provider: 'minimax',
    model,
    duration: 5,
    resolution: '768p',
    ratio: 'adaptive',
    mode: 'first_frame',
    content: [
      ...request.content,
      { type: 'image_url', image_url: { url: 'https://cdn.test/frame.png' }, role: 'first_frame' },
    ],
  })
  expect(body).toMatchObject({
    prompt: request.prompt,
    metadata: { first_frame_image: 'https://cdn.test/frame.png' },
    ratio: 'adaptive',
  })
  expect(body).not.toHaveProperty('content')
})
it('retains Wan reference roles at the top level without introducing Ark metadata', () => {
  const body = buildThirdPartyVideoRequestBody({
    ...request,
    provider: 'bailian',
    model: 'wan3.0-video',
    resolution: '720p',
    mode: 'reference',
    content: [
      ...request.content,
      { type: 'image_url', image_url: { url: 'https://cdn.test/frame.png' }, role: 'reference_image' },
    ],
  })
  expect(body).toMatchObject({ media: [{ type: 'reference_image', url: 'https://cdn.test/frame.png' }] })
  expect(body).not.toHaveProperty('metadata')
})
it.each(['NOT_START', 'SUBMITTED', 'QUEUED', 'IN_PROGRESS', 'SUCCESS', 'FAILURE', 'NEW_UPSTREAM_STATE'])(
  'maps %s without guessing success',
  async (status) => {
    const send = vi.fn().mockResolvedValue(
      response({
        code: 'success',
        data: {
          task_id: 'task-1',
          status,
          ...(status === 'SUCCESS' ? { result_url: 'https://cdn.test/result.mp4' } : {}),
        },
      }),
    )
    const task = await createThirdPartyVideoProvider('volcengine', { request: send } as ProviderHttpClient).getTask(
      'task-1',
      config,
    )
    expect(task.status).toBe(
      (
        {
          NOT_START: 'queued',
          SUBMITTED: 'queued',
          QUEUED: 'queued',
          IN_PROGRESS: 'running',
          SUCCESS: 'succeeded',
          FAILURE: 'failed',
        } as Record<string, string>
      )[status] ?? 'unknown',
    )
  },
)
it('does not retry a paid POST after HTTP 503', async () => {
  const send = vi.fn().mockResolvedValue({ ...response({}), status: 503 })
  await expect(
    createThirdPartyVideoProvider('volcengine', { request: send } as ProviderHttpClient).createTask(request, config),
  ).rejects.toMatchObject({ status: 503 })
  expect(send).toHaveBeenCalledTimes(1)
})
it('uses omitted Wan seed for the existing random -1 control', () => {
  const body = buildThirdPartyVideoRequestBody({
    ...request,
    provider: 'bailian',
    model: 'wan3.0-video',
    resolution: '720p',
    seed: -1,
  })
  expect(body).not.toHaveProperty('seed')
})

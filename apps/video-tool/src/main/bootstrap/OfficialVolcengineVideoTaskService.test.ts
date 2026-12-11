import type { ProviderHttpRequest } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { createOfficialVolcengineVideoHttpClient } from './OfficialVolcengineVideoTaskService'

const request: ProviderHttpRequest = {
  method: 'GET',
  url: new URL('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/task-1'),
  headers: { Authorization: 'Bearer test-video-key' },
  timeoutMs: 1_000,
  correlationId: 'official-video-test',
  expectedContent: 'json',
  maxResponseBytes: 1_024,
}

describe('official Volcengine video HTTP client', () => {
  it('preserves supported watermark and last-frame options and rejects SD2 seed before creating a task', async () => {
    const fetch = vi.fn(
      async () => new Response('{"id":"task-1"}', { headers: { 'Content-Type': 'application/json' } }),
    )
    const client = createOfficialVolcengineVideoHttpClient(fetch)
    const base = {
      ...request,
      method: 'POST' as const,
      url: new URL('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks'),
    }
    const body = {
      model: 'doubao-seedance-2-0-260128',
      content: [{ type: 'text', text: 'scene' }],
      resolution: '720p',
      ratio: 'adaptive',
      duration: 5,
      generate_audio: false,
      watermark: true,
      return_last_frame: true,
    }
    await client.request({ ...base, body: JSON.stringify(body) })
    const transmitted = JSON.parse((fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body)
    expect(transmitted).toHaveProperty('watermark', true)
    expect(transmitted).toHaveProperty('return_last_frame', true)
    await expect(client.request({ ...base, body: JSON.stringify({ ...body, seed: 42 }) })).rejects.toMatchObject({
      code: 'video_parameter_unsupported',
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    'https://relay.example.test/tasks/task-1',
    'https://ark.cn-beijing.volces.com/api/v3/images/generations',
    'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/task-2',
  ])('does not follow a provider redirect to %s', async (location) => {
    const fetch = vi.fn(async () => new Response(null, { status: 302, headers: { Location: location } }))
    const client = createOfficialVolcengineVideoHttpClient(fetch)

    await expect(client.request(request)).rejects.toMatchObject({
      code: 'PROVIDER_PROTOCOL_ERROR',
      messageKey: 'provider.redirect_invalid',
      retryable: false,
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(request.url.toString(), expect.objectContaining({ redirect: 'manual' }))
  })

  it('allows official task listing query parameters through the injected Main transport', async () => {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify({ items: [] }), { headers: { 'Content-Type': 'application/json' } }),
    )
    const client = createOfficialVolcengineVideoHttpClient(fetch)
    const url = new URL('https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks?page_num=1&page_size=10')

    await expect(client.request({ ...request, url })).resolves.toMatchObject({ status: 200 })
    expect(fetch).toHaveBeenCalledWith(url.toString(), expect.objectContaining({ method: 'GET' }))
  })

  it.each([
    'https://ark.cn-beijing.volces.com/api/v3/images/generations',
    'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/task-1/extra',
    'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/%2Felsewhere',
    'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/%5Celsewhere',
    'https://user:secret@ark.cn-beijing.volces.com/api/v3/contents/generations/tasks',
    'https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks#fragment',
  ])('rejects an unapproved target without exposing its URL or headers: %s', async (target) => {
    const fetch = vi.fn()
    const client = createOfficialVolcengineVideoHttpClient(fetch)

    const error = await client.request({ ...request, url: new URL(target) }).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ code: 'volcengine_official_endpoint_required', retryable: false })
    expect(JSON.stringify(error)).not.toContain('test-video-key')
    expect(JSON.stringify(error)).not.toContain(target)
    expect(fetch).not.toHaveBeenCalled()
  })
})

import { describe, expect, it, vi } from 'vitest'
import type { VideoGenerationRequest, VideoProviderConfig } from '@hoodmagic/video-core'
import { createOfficialVideoHttpClient, createOfficialVideoTaskService } from './OfficialVideoTaskService'
import { isOfficialProviderUrl } from '../media/installations/ProviderInstallationConnectionScopes'

describe('saved official service roots through production video adapters', () => {
  it.each(['https://api.minimaxi.com/v1', 'https://api.minimax.cn', 'https://api.minimax.io/v1', 'https://workspace.cn-beijing.maas.aliyuncs.com/api/v1', 'https://workspace.ap-southeast-1.maas.aliyuncs.com/api/v1', 'https://dashscope.aliyuncs.com/api/v1'])('%s preserves host, auth and exact operation contracts', async baseUrl => {
    const provider = baseUrl.includes('minimax') ? 'minimax' : 'bailian'
    expect(isOfficialProviderUrl(provider, baseUrl)).toBe(true)
    const request: VideoGenerationRequest = { provider, model: provider === 'minimax' ? 'MiniMax-H3' : 'wan3.0-video', prompt: 'scene', mode: 'text_only',
      content: [{ type: 'text', text: 'scene' }], resolution: provider === 'minimax' ? '768p' : '720p', ratio: '16:9', duration: 5, generateAudio: false }
    const config: VideoProviderConfig = { provider, baseUrl, apiKey: 'placeholder-only', defaultModel: request.model, defaultResolution: request.resolution,
      defaultRatio: request.ratio, defaultDuration: 5, generateAudio: false, enableWebSearch: false, models: [] }
    const responses = provider === 'minimax' ? [{ task_id: 'task-1' }, { task: { id: 'task-1', status: 'running' } }, { task_id: 'task-1', action: 'cancelled', status: 'cancelled' }] :
      [{ output: { task_id: 'task-1', task_status: 'PENDING' } }, { output: { task_id: 'task-1', task_status: 'RUNNING' } }, { request_id: 'cancel-1' }]
    const fetch = vi.fn(async () => new Response(JSON.stringify(responses.shift()), { headers: { 'Content-Type': 'application/json' } }))
    const service = createOfficialVideoTaskService(provider, createOfficialVideoHttpClient(fetch))
    const task = await service.createTask(request, config)
    await service.refreshTask(task, config)
    await service.cancelTask(task, config)
    const calls = fetch.mock.calls as unknown as [string, RequestInit][]
    expect(calls.map(([url]) => new URL(url).hostname)).toEqual(Array(3).fill(new URL(baseUrl).hostname))
    expect(calls.map(([url, init]) => [new URL(url).pathname, init.method])).toEqual(provider === 'minimax' ?
      [['/v2/video_generation', 'POST'], ['/v2/query/video_generation/task-1', 'GET'], ['/v2/video_generation/task-1', 'DELETE']] :
      [['/api/v1/services/aigc/video-generation/video-synthesis', 'POST'], ['/api/v1/tasks/task-1', 'GET'], ['/api/v1/tasks/task-1/cancel', 'POST']])
    expect(JSON.parse(calls[0]![1].body as string).model).toBe(request.model)
    for (const [, init] of calls) {
      expect(init.headers).toMatchObject({ Authorization: 'Bearer placeholder-only' })
      expect(init.redirect).toBe('manual')
    }
  })
  it.each(['https://api.minimax.io:444/v2/video_generation', 'https://api.minimax.io/v1/models', 'https://api.minimax.io/v2/video_generation/task%2Fother',
    'https://workspace.cn-beijing.maas.aliyuncs.com:444/api/v1/tasks/task-1', 'https://dashscope.aliyuncs.com/api/v1/tasks/task-1?redirect=true'])('rejects unreviewed operation %s before transport', async value => {
    const fetch = vi.fn()
    const client = createOfficialVideoHttpClient(fetch)
    expect(() => client.request({ url: new URL(value), method: 'GET', headers: {}, correlationId: 'negative', timeoutMs: 1000, maxResponseBytes: 1000, expectedContent: 'json' })).toThrow()
    expect(fetch).not.toHaveBeenCalled()
  })
})



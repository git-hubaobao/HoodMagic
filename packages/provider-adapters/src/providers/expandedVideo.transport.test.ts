import { describe, expect, it } from 'vitest'
import type { ProviderHttpClient, ProviderHttpRequest, VideoGenerationRequest, VideoProviderConfig } from '@hoodmagic/video-core'
import { createBailianWanVideoProvider } from './bailianWanVideoProvider'
import { createMiniMaxH3VideoProvider } from './minimaxH3VideoProvider'
import { createVolcengineSeedanceProvider } from './volcengineSeedanceProvider'

const request = (model: string, provider: VideoGenerationRequest['provider'] = 'volcengine'): VideoGenerationRequest => ({
  provider, model, prompt: 'A sunrise', mode: 'text_only', content: [{ type: 'text', text: 'A sunrise' }],
  resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false,
})
const config = (r: VideoGenerationRequest): VideoProviderConfig => ({ provider: r.provider ?? 'volcengine', apiKey: 'test-only-key',
  baseUrl: r.provider === 'bailian' ? 'https://workspace.cn-beijing.maas.aliyuncs.com' : r.provider === 'minimax' ? 'https://api.minimax.cn/v1' : 'https://ark.cn-beijing.volces.com/api/v3',
  defaultModel: r.model, defaultResolution: r.resolution, defaultRatio: r.ratio, defaultDuration: r.duration,
  generateAudio: false, enableWebSearch: false, models: [],
})
const transport = (responses: unknown[]) => {
  const requests: ProviderHttpRequest[] = []
  const client: ProviderHttpClient = { async request(r) {
    requests.push(r)
    return { status: 200, elapsedMs: 0, headers: {}, body: new TextEncoder().encode(JSON.stringify(responses.shift())), correlationId: r.correlationId }
  } }
  return { requests, client }
}
describe('expanded official video final transport contracts', () => {
  it.each(['wan3.0-video', 'wan3.0-video-prime'])('%s creates once, resumes the same task, downloads through a URL result and cancels queued only', async model => {
    const t = transport([{ output: { task_id: 'task-1', task_status: 'PENDING' } },
      { output: { task_id: 'task-1', task_status: 'SUCCEEDED', video_url: 'https://media.example/video.mp4' } }, { request_id: 'cancel-1' }])
    const adapter = createBailianWanVideoProvider(t.client)
    const r = { ...request(model, 'bailian'), mode: 'first_last_frame' as const }; r.content.push(
      { type: 'image_url', role: 'first_frame', image_url: { url: 'https://media.example/first.png' } },
      { type: 'image_url', role: 'last_frame', image_url: { url: 'https://media.example/last.png' } })
    const task = await adapter.createTask(r, config(r))
    expect(t.requests[0]!.url.pathname).toBe('/api/v1/services/aigc/video-generation/video-synthesis')
    expect(t.requests[0]!.headers).toMatchObject({ 'X-DashScope-Async': 'enable', Authorization: 'Bearer test-only-key' })
    expect(JSON.parse(t.requests[0]!.body as string)).toEqual({ model, input: { prompt: 'A sunrise', media: [
      { type: 'first_frame', url: 'https://media.example/first.png' }, { type: 'last_frame', url: 'https://media.example/last.png' } ] },
      parameters: { resolution: '720P', ratio: '16:9', duration: 5, audio: false } })
    const restored = JSON.parse(JSON.stringify(task))
    expect(await adapter.getTask('task-1', config(r), restored)).toMatchObject({ status: 'succeeded', videoUrl: 'https://media.example/video.mp4', model })
    expect(t.requests[1]!.url.pathname).toBe('/api/v1/tasks/task-1')
    expect(await adapter.cancelTask('task-1', config(r), task)).toMatchObject({ status: 'cancelled' })
    expect(t.requests[2]).toMatchObject({ method: 'POST' })
    expect(t.requests[2]!.url.pathname).toBe('/api/v1/tasks/task-1/cancel')
    await expect(adapter.cancelTask('task-1', config(r), { ...task, status: 'running' })).rejects.toMatchObject({ code: 'bailian_cancel_only_queued' })
    expect(t.requests).toHaveLength(3)
  })
  it.each(['doubao-seedance-2-0-260128', 'doubao-seedance-2-0-fast-260128', 'doubao-seedance-2-0-mini-260615', 'doubao-seedance-2-5-260628'])('%s keeps exact model and frame roles', async model => {
    const t = transport([{ id: 'ark-1' }]); const adapter = createVolcengineSeedanceProvider(undefined, { httpClient: t.client })
    const r = { ...request(model), mode: 'first_last_frame' as const, ratio: 'adaptive' as const }; r.content.push(
      { type: 'image_url', role: 'first_frame', image_url: { url: 'https://media.example/first.png' } },
      { type: 'image_url', role: 'last_frame', image_url: { url: 'https://media.example/last.png' } })
    await adapter.createTask(r, config(r))
    expect(t.requests[0]!.url.pathname).toBe('/api/v3/contents/generations/tasks')
    expect(JSON.parse(t.requests[0]!.body as string)).toMatchObject({ model, ratio: 'adaptive', resolution: '720p', content: [
      { type: 'text' }, { role: 'first_frame' }, { role: 'last_frame' } ] })
    if (model.includes('fast') || model.includes('mini')) await expect(adapter.createTask({ ...r, resolution: '1080p' }, config(r))).rejects.toMatchObject({ code: 'volcengine_model_parameters_invalid' })
    if (model.includes('2-5')) await expect(adapter.createTask({ ...r, ratio: '3:4' }, config(r))).rejects.toMatchObject({ code: 'volcengine_model_parameters_invalid' })
    expect(t.requests).toHaveLength(1)
  })
  it.each(['MiniMax-H3', 'MiniMax-H3-Max'])('%s preserves its independent resolution and duration contract', async model => {
    const t = transport([{ task_id: 'h3-1' }]); const adapter = createMiniMaxH3VideoProvider(undefined, { httpClient: t.client })
    const r = { ...request(model, 'minimax'), resolution: model.endsWith('-Max') ? '480p' as const : '2k' as const }
    await adapter.createTask(r, config(r))
    expect(t.requests[0]!.url.pathname).toBe('/v2/video_generation')
    expect(JSON.parse(t.requests[0]!.body as string)).toMatchObject({ model, resolution: model.endsWith('-Max') ? '480P' : '2K', duration: 5 })
    if (model.endsWith('-Max')) {
      await expect(adapter.createTask({ ...r, resolution: '2k' }, config(r))).rejects.toMatchObject({ code: 'minimax_request_invalid' })
      await expect(adapter.createTask({ ...r, duration: 4 }, config(r))).rejects.toMatchObject({ code: 'minimax_request_invalid' })
    }
    expect(t.requests).toHaveLength(1)
  })
  it('does not retry an unknown creation outcome', async () => {
    let count = 0
    const adapter = createBailianWanVideoProvider({ request: async () => { count++; throw new Error('timeout') } })
    const r = request('wan3.0-video', 'bailian')
    await expect(adapter.createTask(r, config(r))).rejects.toThrow('timeout')
    expect(count).toBe(1)
  })
})

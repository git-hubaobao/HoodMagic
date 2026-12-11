import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProviderHttpClient, VideoGenerationRequest, VideoProviderConfig } from '@hoodmagic/video-core'
import { createRoutedVideoTaskService } from './RoutedVideoTaskService'
const directories: string[] = []
afterEach(async () => {
  for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true })
})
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
const config: VideoProviderConfig = {
  provider: 'volcengine',
  baseUrl: 'https://relay.test/proxy/v1',
  apiKey: 'fixture-key',
  routingScope: 'connection-1',
  transportContract: 'third-party-video-v1',
  defaultModel: request.model,
  defaultResolution: '480p',
  defaultRatio: '16:9',
  defaultDuration: 4,
  generateAudio: false,
  enableWebSearch: false,
  models: [],
}
const response = (body: unknown) => ({ status: 200, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) })
describe('Main private third-party task routing', () => {
  it('restarts with the original URL and protocol, never resubmits, and persists no credential', async () => {
    const directory = await mkdtemp(join(process.cwd(), '../../tmp/video-routes-'))
    directories.push(directory)
    const send = vi
      .fn()
      .mockResolvedValueOnce(response({ id: 'task-1', status: '' }))
      .mockResolvedValueOnce(
        response({
          code: 'success',
          data: { task_id: 'task-1', status: 'SUCCESS', result_url: 'https://cdn.test/video.mp4' },
        }),
      )
    const options = { httpClient: { request: send } as ProviderHttpClient, routingDirectory: directory }
    const task = await createRoutedVideoTaskService('volcengine', options).createTask(request, config)
    const resumed = await createRoutedVideoTaskService('volcengine', options).refreshTask(task, {
      ...config,
      baseUrl: 'https://changed.test/v1',
    })
    expect(resumed.status).toBe('succeeded')
    expect(send.mock.calls.map(([call]) => [call.method, call.url.toString()])).toEqual([
      ['POST', 'https://relay.test/proxy/v1/video/generations'],
      ['GET', 'https://relay.test/proxy/v1/video/generations/task-1'],
    ])
    const persisted = await readFile(join(directory, (await readdir(directory))[0]!), 'utf8')
    expect(persisted).not.toContain('fixture-key')
    await expect(
      createRoutedVideoTaskService('volcengine', options).refreshTask(task, { ...config, apiKey: 'other-fixture' }),
    ).rejects.toMatchObject({ code: 'video_task_route_changed' })
    expect(send).toHaveBeenCalledTimes(2)
  })
})
it('separates the production official endpoint guard from the declared third-party transport', async () => {
 const directory = await mkdtemp(join(process.cwd(), '../../tmp/video-routes-')); directories.push(directory)
 const { createOfficialVideoHttpClient } = await import('./OfficialVideoTaskService')
 const fetch = vi.fn(async () => new Response(JSON.stringify({ id: 'task-production', status: '' }), { headers: { 'Content-Type': 'application/json' } }))
 const { FetchProviderHttpClient } = await import('@hoodmagic/provider-adapters')
 const service = createRoutedVideoTaskService('volcengine', { httpClient: createOfficialVideoHttpClient(fetch), thirdPartyHttpClient: new FetchProviderHttpClient({ fetch, maxRedirects: 0 }), routingDirectory: directory })
 await expect(service.createTask(request, config)).resolves.toMatchObject({ providerTaskId: 'task-production' })
 expect(fetch).toHaveBeenCalledTimes(1)
})

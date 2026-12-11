import { createThirdPartyVideoHttpClient } from './ThirdPartyVideoHttpClient'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { createThirdPartyVideoProvider, VideoTaskService, VideoProviderError } from '@hoodmagic/provider-adapters'
import type { ProviderHttpClient, VideoProviderConfig, VideoProviderType, VideoTask } from '@hoodmagic/video-core'
import { createOfficialVideoTaskService } from './OfficialVideoTaskService'
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
/** Main-private durable routing; keys never enter this sidecar or Renderer task DTOs. */
export const createRoutedVideoTaskService = (
  provider: VideoProviderType,
  options: { httpClient?: ProviderHttpClient | undefined; thirdPartyHttpClient?: ProviderHttpClient | undefined; routingDirectory: string },
): VideoTaskService => {
  if (provider === 'moyu') throw new VideoProviderError('model_protocol_retired', '旧服务已停用，请重新选择模型。')
  const official = createOfficialVideoTaskService(provider, options.httpClient)
  const thirdParty = new VideoTaskService(
    createThirdPartyVideoProvider(provider, options.thirdPartyHttpClient ?? options.httpClient ?? createThirdPartyVideoHttpClient()),
  )
  const select = (config: VideoProviderConfig) => {
    if (config.transportContract === 'moyu-video-v1') throw new VideoProviderError('model_protocol_retired', '旧服务已停用，请重新选择模型。')
    return config.transportContract === 'third-party-video-v1' ? thirdParty : official!
  }
  const relayContract = (config: VideoProviderConfig) => config.transportContract === 'third-party-video-v1'
  const path = (id: string, config: VideoProviderConfig) =>
    join(options.routingDirectory, `${digest(`${config.routingScope ?? ''}\0${provider}\0${id}`)}.json`)
  const freeze = async (task: VideoTask, config: VideoProviderConfig) => {
    if (!config.routingScope && !relayContract(config)) return
    const destination = path(task.providerTaskId ?? task.id, config)
    const record = {
      version: 1,
      provider,
      scope: config.routingScope,
      baseUrl: config.baseUrl,
      transportContract: config.transportContract ?? 'official',
      credentialFingerprint: digest(config.apiKey),
      model: task.model,
      operation: task.mode,
    }
    const temporary = `${destination}.tmp`
    await writeFile(temporary, JSON.stringify(record), { mode: 0o600 })
    await rename(temporary, destination)
  }
  const restore = async (task: VideoTask, config: VideoProviderConfig): Promise<VideoProviderConfig> => {
    if (!config.routingScope && !relayContract(config)) return config
    let body: string
    try {
      body = await readFile(path(task.providerTaskId ?? task.id, config), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !relayContract(config))
        return config
      throw new VideoProviderError('video_task_route_unavailable', 'The original video task route is unavailable.')
    }
    let record: Record<string, unknown>
    try {
      record = JSON.parse(body)
    } catch {
      throw new VideoProviderError('video_task_route_unavailable', 'The original video task route is unavailable.')
    }
    if (
      record.version !== 1 ||
      record.provider !== provider ||
      record.scope !== config.routingScope ||
      record.model !== task.model ||
      record.credentialFingerprint !== digest(config.apiKey) ||
      typeof record.baseUrl !== 'string' ||
      !['official', 'third-party-video-v1'].includes(record.transportContract as string)
    )
      throw new VideoProviderError(
        'video_task_route_changed',
        'The original video task credential or route is unavailable.',
      )
    return {
      ...config,
      baseUrl: record.baseUrl,
      ...(record.transportContract === 'third-party-video-v1'
        ? { transportContract: record.transportContract as 'third-party-video-v1' }
        : { transportContract: undefined }),
    }
  }
  return new VideoTaskService({
    type: provider,
    async createTask(request, config, callOptions) {
      if (config.routingScope || relayContract(config))
        await mkdir(options.routingDirectory, { recursive: true })
      const task = await select(config).createTask(request, config, callOptions)
      await freeze(task, config)
      return task
    },
    async getTask(id, config, previous, callOptions) {
      const task = previous ?? {
        id,
        providerTaskId: id,
        provider,
        model: config.defaultModel,
        status: 'unknown' as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      const original = await restore(task, config)
      return select(original).refreshTask(task, original, callOptions)
    },
    async cancelTask(id, config, previous, callOptions) {
      const task = previous ?? {
        id,
        providerTaskId: id,
        provider,
        model: config.defaultModel,
        status: 'unknown' as const,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
      const original = await restore(task, config)
      return select(original).cancelTask(task, original, callOptions)
    },
  })
}

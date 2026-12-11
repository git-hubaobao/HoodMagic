import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { ProviderTransportError, type ObjectStorageConfig } from '@hoodmagic/video-core'
import type COS from 'cos-nodejs-sdk-v5'
import type { MainExternalNetworkTransport } from '../../network/MainExternalNetworkTransport'
import { buildPublicUrl, getTemporaryCredentials, normalizeObjectKey } from './objectStoragePolicies'
import type { ObjectStorageProvider } from './objectStorageTypes'
import { bindTencentCosNetworkBridge } from './tencentCosNetworkBridge'

type Client = Pick<COS, 'putObject' | 'headObject' | 'deleteObject' | 'headBucket' | 'cancelTask' | 'on' | 'off'>
type ClientFactory = (
  config: ObjectStorageConfig, signal?: AbortSignal, transport?: MainExternalNetworkTransport,
) => Promise<Client>
const createClient: ClientFactory = async (config, signal, networkTransport) => {
  signal?.throwIfAborted()
  if (!networkTransport) throw new Error('object_storage_network_transport_required')
  const { default: CosClient } = await import('cos-nodejs-sdk-v5')
  const credentials =
    config.authMode === 'sts' && config.stsEndpointUrl?.trim()
      ? await getTemporaryCredentials(config, {
        ...(signal ? { signal } : {}),
        ...(networkTransport ? { networkTransport } : {}),
      }) : config
  if (!credentials.secretId || !credentials.secretKey) throw new Error('腾讯 COS 需要 SecretId 和 SecretKey。')
  return new CosClient({
    SecretId: credentials.secretId,
    SecretKey: credentials.secretKey,
    ...((credentials.securityToken ?? credentials.stsToken)
      ? { SecurityToken: (credentials.securityToken ?? credentials.stsToken)! }
      : {}),
    ...(config.endpoint?.trim()
      ? {
          Domain: config.endpoint
            .trim()
            .replace(/^https:\/\//, '')
            .replace(/\/+$/, '')
            .replace(/^cos\./, `${config.bucket}.cos.`),
        }
      : {}),
    Protocol: 'https:',
    StrictSsl: true,
    Timeout: 120_000,
    ChunkRetryTimes: 0,
    FollowRedirect: false,
    AutoSwitchHost: false,
    CorrectClockSkew: false,
    KeepAlive: false,
  })
}

const abortable = <T>(pending: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException('object_storage_cancelled', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    pending.then(value => {
      signal.removeEventListener('abort', abort)
      if (!signal.aborted) resolve(value)
    }, error => {
      signal.removeEventListener('abort', abort)
      reject(error)
    })
  })

const execute = async <T>(
  factory: ClientFactory, transport: MainExternalNetworkTransport | undefined,
  config: ObjectStorageConfig, signal: AbortSignal | undefined,
  operation: (client: Client, signal: AbortSignal) => Promise<T>,
): Promise<T> => {
  signal?.throwIfAborted()
  if (transport && !transport.createNodeHttpsAgent) {
    throw new Error('object_storage_node_https_agent_required:tencent-cos')
  }
  const controller = new AbortController()
  const cancel = () => controller.abort(signal?.reason)
  signal?.addEventListener('abort', cancel, { once: true })
  const timer = setTimeout(() => controller.abort(new ProviderTransportError({
    code: 'PROVIDER_TIMEOUT', messageKey: 'network_timeout', correlationId: randomUUID(),
    retryable: false, diagnostic: { stage: 'request' },
  })), 120_000)
  timer.unref()
  let bridge: ReturnType<typeof bindTencentCosNetworkBridge> | undefined
  try {
    const client = await abortable(factory(config, controller.signal, transport), controller.signal)
    controller.signal.throwIfAborted()
    bridge = transport ? bindTencentCosNetworkBridge(client, transport, controller.signal, 120_000) : undefined
    const pending = operation(client, controller.signal)
    // Keep the closed guard installed until SDK settlement, including after
    // an early cancel/timeout. Otherwise a late base retry could go direct.
    // COS cancelTask may delete the callback permanently; that private client
    // and listener then have no live sockets/timers and can be collected.
    const currentBridge = bridge
    void pending.then(() => currentBridge?.detach(), () => currentBridge?.detach())
    try { return await abortable(pending, controller.signal) }
    catch (error) {
      if (controller.signal.aborted) throw controller.signal.reason
      throw bridge?.getFailure() ?? error
    }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', cancel)
    bridge?.dispose()
    controller.abort()
  }
}

export const createTencentCosProvider = (
  factory: ClientFactory = createClient,
  networkTransport?: MainExternalNetworkTransport,
): ObjectStorageProvider => ({
  async uploadFile(input, config) {
    return execute(factory, networkTransport, config, input.signal, async (client, signal) => {
      let taskId: string | undefined
      const cancel = () => {
        if (taskId) client.cancelTask(taskId)
      }
      signal.addEventListener('abort', cancel, { once: true })
      const key = input.objectKey ?? normalizeObjectKey(config.keyPrefix, input.fileName)
      const body = createReadStream(input.filePath)
      const closeBody = () => body.destroy()
      signal.addEventListener('abort', closeBody, { once: true })
      try {
        const result = await client.putObject({
          Bucket: config.bucket,
          Region: config.region,
          Key: key,
          Body: body,
          onTaskReady: (id) => {
            taskId = id
            if (signal.aborted) cancel()
          },
          ContentType: input.mimeType,
          ContentLength: input.size,
          ...(input.contentHash ? { 'x-cos-meta-hoodmagic-content-sha256': input.contentHash } : {}),
        })
        const publicUrl = buildPublicUrl(config, key)
        signal.throwIfAborted()
        return {
          vendor: 'tencent-cos',
          bucket: config.bucket,
          key,
          url: publicUrl,
          publicUrl,
          size: input.size,
          mimeType: input.mimeType,
          ...(config.connectionId ? { connectionId: config.connectionId } : {}),
          ...(result.ETag ? { etag: result.ETag } : {}),
        }
      } finally {
        body.destroy()
        signal.removeEventListener('abort', cancel)
        signal.removeEventListener('abort', closeBody)
      }
    })
  },
  async headObject(key, config) {
    try {
      const result = await execute(factory, networkTransport, config, undefined, client => client.headObject({
        Bucket: config.bucket,
        Region: config.region,
        Key: key,
      }))
      const headers = result.headers ?? {}
      const size = Number(headers['content-length'])
      const hash = headers['x-cos-meta-hoodmagic-content-sha256']
      return {
        exists: true,
        ...(Number.isSafeInteger(size) ? { size } : {}),
        ...(typeof hash === 'string' ? { contentHash: hash } : {}),
        ...(typeof headers.etag === 'string' ? { etag: headers.etag } : {}),
      }
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode === 404) return { exists: false }
      throw error
    }
  },
  async deleteObject(key, config) {
    await execute(factory, networkTransport, config, undefined,
      client => client.deleteObject({ Bucket: config.bucket, Region: config.region, Key: key }))
  },
  async testConnection(config) {
    await execute(factory, networkTransport, config, undefined,
      client => client.headBucket({ Bucket: config.bucket, Region: config.region }))
    return { ok: true, message: '腾讯 COS 只读连接检查成功；尚未验证对象写入权限或公开访问。' }
  },
})

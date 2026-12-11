import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import type { TosClient } from '@volcengine/tos-sdk'
import type { MainExternalNetworkTransport } from '../../network/MainExternalNetworkTransport'
import { bindTosNetworkTransport } from './objectStorageNetworkBridge'
import { buildPublicUrl, getTemporaryCredentials, normalizeObjectKey } from './objectStoragePolicies'
import type { ObjectStorageProvider } from './objectStorageTypes'

type Client = {
  [K in 'putObjectFromFile' | 'headObject' | 'deleteObject' | 'headBucket']: OmitThisParameter<TosClient[K]>
} & { releaseSignal?: () => void; axiosInst?: TosClient['axiosInst'] }
type VolcengineTosClientFactory = (
  config: ObjectStorageConfig,
  signal?: AbortSignal,
  networkTransport?: MainExternalNetworkTransport,
) => Promise<Client>

const createClient: VolcengineTosClientFactory = async (config, signal, networkTransport) => {
  signal?.throwIfAborted()
  if (!networkTransport) throw new Error('object_storage_network_transport_required')
  const { TosClient } = await import('@volcengine/tos-sdk')
  const credentials =
    config.authMode === 'sts' && config.stsEndpointUrl?.trim()
      ? await getTemporaryCredentials(config, {
          ...(signal ? { signal } : {}), ...(networkTransport ? { networkTransport } : {}),
        }) : config
  if (!credentials.accessKeyId || !credentials.accessKeySecret)
    throw new Error('火山 TOS 需要 AccessKeyId 和 AccessKeySecret。')
  const client = new TosClient({
    accessKeyId: credentials.accessKeyId,
    accessKeySecret: credentials.accessKeySecret,
    ...((credentials.securityToken ?? credentials.stsToken)
      ? { stsToken: (credentials.securityToken ?? credentials.stsToken)! }
      : {}),
    region: config.region,
    bucket: config.bucket,
    ...(config.endpoint ? { endpoint: config.endpoint.replace(/^https:\/\//, '') } : {}),
    secure: true,
    enableVerifySSL: true,
    requestTimeout: 120_000,
    connectionTimeout: 10_000,
    maxRetryCount: 0,
    enableCRC: false,
  })
  if (signal) {
    const cancellation = TosClient.CancelToken.source()
    const abort = () => cancellation.cancel('object_storage_upload_cancelled')
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    client.axiosInst.interceptors.request.use((request) => ({ ...request, cancelToken: cancellation.token }))
    return Object.assign(client, { releaseSignal: () => signal.removeEventListener('abort', abort) })
  }
  return client
}
const routedClient = async (
  factory: VolcengineTosClientFactory,
  config: ObjectStorageConfig,
  transport?: MainExternalNetworkTransport,
  signal?: AbortSignal,
): Promise<Client> => {
  signal?.throwIfAborted()
  const client = await factory(config, signal, transport)
  if (transport) {
    if (!client.axiosInst) throw new Error('object_storage_network_route_unsupported:volcengine-tos')
    bindTosNetworkTransport({ axiosInst: client.axiosInst }, transport)
  }
  return client
}
export const createVolcengineTosProvider = (
  factory: VolcengineTosClientFactory = createClient,
  networkTransport?: MainExternalNetworkTransport,
): ObjectStorageProvider => ({
  async uploadFile(input, config) {
    input.signal?.throwIfAborted()
    const client = await routedClient(factory, config, networkTransport, input.signal)
    const key = input.objectKey ?? normalizeObjectKey(config.keyPrefix, input.fileName)
    const result = await client
      .putObjectFromFile({
        bucket: config.bucket,
        key,
        filePath: input.filePath,
        contentType: input.mimeType,
        contentLength: input.size,
        ...(input.contentHash ? { meta: { 'hoodmagic-content-sha256': input.contentHash } } : {}),
      })
      .finally(() => client.releaseSignal?.())
    const publicUrl = buildPublicUrl(config, key)
    input.signal?.throwIfAborted()
    return {
      vendor: 'volcengine-tos',
      bucket: config.bucket,
      key,
      url: publicUrl,
      publicUrl,
      size: input.size,
      mimeType: input.mimeType,
      ...(config.connectionId ? { connectionId: config.connectionId } : {}),
      ...(result.headers.etag ? { etag: result.headers.etag } : {}),
    }
  },
  async headObject(key, config) {
    try {
      const result = await (await routedClient(factory, config, networkTransport)).headObject({ bucket: config.bucket, key })
      const headers = result.data
      const size = Number(headers['content-length'])
      const hash = headers['x-tos-meta-hoodmagic-content-sha256']
      return {
        exists: true,
        ...(Number.isSafeInteger(size) ? { size } : {}),
        ...(typeof hash === 'string' ? { contentHash: hash } : {}),
        etag: headers.etag,
      }
    } catch (error) {
      const failure = error as { statusCode?: number; response?: { status?: number } }
      if (failure.statusCode === 404 || failure.response?.status === 404) return { exists: false }
      throw error
    }
  },
  async deleteObject(key, config) {
    await (await routedClient(factory, config, networkTransport)).deleteObject({ bucket: config.bucket, key })
  },
  async testConnection(config) {
    await (await routedClient(factory, config, networkTransport)).headBucket(config.bucket)
    return { ok: true, message: '火山 TOS 只读连接检查成功；尚未验证对象写入权限或公开访问。' }
  },
})

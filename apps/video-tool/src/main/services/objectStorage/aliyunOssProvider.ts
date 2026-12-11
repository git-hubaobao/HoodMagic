import { createReadStream } from 'node:fs'
import type {
  ObjectStorageConfig,
  ObjectStorageHeadResult,
  ObjectStorageTestResult,
  ObjectStorageUploadResult,
} from '@hoodmagic/video-core'
import type OSS from 'ali-oss'

import type { MainExternalNetworkTransport } from '../../network/MainExternalNetworkTransport'
import { buildPublicUrl, getTemporaryCredentials, normalizeObjectKey } from './objectStoragePolicies'
import { createAliyunOssUrllib } from './objectStorageNetworkBridge'
import type { ObjectStorageProvider, UploadFileInput } from './objectStorageTypes'

type AliOssClient = InstanceType<typeof OSS> & { getNetworkFailure?: () => unknown }

type AliyunOssClientFactory = (
  config: ObjectStorageConfig,
  signal?: AbortSignal,
  networkTransport?: MainExternalNetworkTransport,
) => Promise<AliOssClient>

const createClient: AliyunOssClientFactory = async (config, signal, networkTransport) => {
  signal?.throwIfAborted()
  if (!networkTransport) throw new Error('object_storage_network_transport_required')
  const module = await import('ali-oss')
  const OssClient = module.default
  const temporaryCredentials =
    config.authMode === 'sts' && config.stsEndpointUrl?.trim()
      ? await getTemporaryCredentials(config, {
          ...(signal ? { signal } : {}),
          ...(networkTransport ? { networkTransport } : {}),
        })
      : {}
  const accessKeyId = temporaryCredentials.accessKeyId ?? config.accessKeyId
  const accessKeySecret = temporaryCredentials.accessKeySecret ?? config.accessKeySecret
  const stsToken =
    temporaryCredentials.stsToken ?? temporaryCredentials.securityToken ?? config.stsToken ?? config.securityToken

  if (!accessKeyId?.trim() || !accessKeySecret?.trim()) {
    throw new Error(
      config.authMode === 'sts'
        ? '未获取到 STS accessKeyId/accessKeySecret。'
        : '阿里云 OSS AccessKeyId/AccessKeySecret 不能为空。',
    )
  }

  const urllib = networkTransport ? createAliyunOssUrllib(networkTransport, signal) : undefined
  const client = new OssClient({
    region: config.region,
    endpoint: config.endpoint,
    bucket: config.bucket,
    accessKeyId,
    accessKeySecret,
    secure: true,
    retryMax: 0,
    timeout: 120_000,
    ...(stsToken ? { stsToken } : {}),
    ...(urllib ? { urllib } : {}),
  })
  // The SDK wraps urllib failures as UnknownError. Retain Main's structured,
  // redacted transport failure on our client wrapper, without patching SDK.
  return Object.assign(client, { getNetworkFailure: () => urllib?.getTransportFailure() })
}

const execute = async <T>(client: AliOssClient, operation: () => Promise<T>): Promise<T> => {
  try { return await operation() }
  catch (error) { throw client.getNetworkFailure?.() ?? error }
}
export const createAliyunOssProvider = (
  factory: AliyunOssClientFactory = createClient,
  networkTransport?: MainExternalNetworkTransport,
): ObjectStorageProvider => ({
  async uploadFile(input: UploadFileInput, config: ObjectStorageConfig): Promise<ObjectStorageUploadResult> {
    const client = await factory(config, input.signal, networkTransport)
    input.signal?.throwIfAborted()
    const body = createReadStream(input.filePath)
    const cancel = () => body.destroy(new Error('object_storage_upload_cancelled'))
    input.signal?.addEventListener('abort', cancel, { once: true })
    const key = input.objectKey ?? normalizeObjectKey(config.keyPrefix, input.fileName)
    const putOptions = {
      contentLength: input.size,
      headers: {
        'Content-Type': input.mimeType,
        ...(input.contentHash ? { 'x-oss-meta-hoodmagic-content-sha256': input.contentHash } : {}),
      },
    }
    const result = await execute(client, () => client.put(key, body, putOptions))
      .finally(() => {
        body.destroy()
        input.signal?.removeEventListener('abort', cancel)
      })
    input.signal?.throwIfAborted()
    const publicUrl = buildPublicUrl(config, key)

    return {
      vendor: 'aliyun-oss',
      bucket: config.bucket,
      key,
      url: typeof result.url === 'string' ? result.url : publicUrl,
      publicUrl,
      ...(typeof result.res?.headers?.etag === 'string' ? { etag: result.res.headers.etag } : {}),
      size: input.size,
      mimeType: input.mimeType,
    }
  },

  async headObject(key: string, config: ObjectStorageConfig): Promise<ObjectStorageHeadResult> {
    const client = await factory(config, undefined, networkTransport)
    try {
      const result = await execute(client, () => client.head(key))
      const headers = result.res?.headers ?? {}
      const size = Number(headers['content-length'])
      return {
        exists: true,
        ...(Number.isFinite(size) ? { size } : {}),
        ...(typeof headers['x-oss-meta-hoodmagic-content-sha256'] === 'string'
          ? { contentHash: headers['x-oss-meta-hoodmagic-content-sha256'] }
          : {}),
        ...(typeof headers.etag === 'string' ? { etag: headers.etag } : {}),
      }
    } catch (error) {
      const record = error as { status?: number; statusCode?: number; code?: string }
      if (record.status === 404 || record.statusCode === 404 || record.code === 'NoSuchKey') return { exists: false }
      throw error
    }
  },

  async deleteObject(key: string, config: ObjectStorageConfig): Promise<void> {
    const client = await factory(config, undefined, networkTransport)
    await execute(client, () => client.delete(key))
  },

  async testConnection(config: ObjectStorageConfig): Promise<ObjectStorageTestResult> {
    const client = await factory(config, undefined, networkTransport)
    await execute(client, () => client.list({
      'max-keys': 1,
    }))

    return {
      ok: true,
      message: '阿里云 OSS 只读列表检查成功；尚未验证对象写入权限或公开访问。',
    }
  },
})

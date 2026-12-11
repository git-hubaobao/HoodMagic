import type {
  ObjectStorageConfig,
  ObjectStorageHeadResult,
  ObjectStorageTestResult,
  ObjectStorageUploadResult,
} from '@hoodmagic/video-core'

import type { MainExternalNetworkTransport } from '../../network/MainExternalNetworkTransport'
import { createAliyunOssProvider } from './aliyunOssProvider'
import { normalizeObjectKey, resolvePublicDomain } from './objectStoragePolicies'
import type { ObjectStorageProvider, UploadFileInput } from './objectStorageTypes'
import { createTencentCosProvider } from './tencentCosProvider'
import { createVolcengineTosProvider } from './volcengineTosProvider'

export {
  buildPublicUrl,
  getTemporaryCredentials,
  normalizeObjectKey,
  resolvePublicDomain,
} from './objectStoragePolicies'

export class ObjectStorageConfigurationError extends Error {
  readonly code = 'object_storage_configuration_invalid'
}
const assertConfigured = (config: ObjectStorageConfig): void => {
  if (!config.enabled) {
    throw new ObjectStorageConfigurationError('未启用对象存储上传。请先在设置页开启对象存储。')
  }

  if (!config.vendor) {
    throw new ObjectStorageConfigurationError('未选择对象存储云厂商。')
  }

  if (!config.bucket.trim()) {
    throw new ObjectStorageConfigurationError('对象存储 bucket 不能为空。')
  }

  if (!config.region.trim()) {
    throw new ObjectStorageConfigurationError('对象存储 region 不能为空。')
  }

  if (config.vendor !== 'tencent-cos' && !config.endpoint?.trim()) {
    throw new ObjectStorageConfigurationError('对象存储 endpoint 不能为空。')
  }
  let publicUrl: URL
  try { publicUrl = new URL(resolvePublicDomain(config)) }
  catch { throw new ObjectStorageConfigurationError('对象存储公开访问域名无效。') }
  if (publicUrl.protocol !== 'https:' || publicUrl.username || publicUrl.password || publicUrl.search || publicUrl.hash)
    throw new ObjectStorageConfigurationError('对象存储仅支持公开 HTTPS 访问域名。')
  if (config.endpoint?.trim()) {
    let endpoint: URL
    try { endpoint = new URL(config.endpoint.includes('://') ? config.endpoint : `https://${config.endpoint}`) }
    catch { throw new ObjectStorageConfigurationError('对象存储 Endpoint 无效。') }
    const suffix =
      config.vendor === 'aliyun-oss'
        ? '.aliyuncs.com'
        : config.vendor === 'volcengine-tos'
          ? '.volces.com'
          : '.myqcloud.com'
    if (
      endpoint.protocol !== 'https:' ||
      !endpoint.hostname.endsWith(suffix) ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      endpoint.port ||
      endpoint.pathname !== '/'
    )
      throw new ObjectStorageConfigurationError('请填写该厂商官方 HTTPS 对象存储 Endpoint。')
  }

  if (config.authMode === 'sts') {
    if (!config.stsEndpointUrl?.trim() && !config.securityToken && !config.stsToken) {
      throw new ObjectStorageConfigurationError('STS 模式需要配置获取临时凭证接口 URL，或填写已有 securityToken/stsToken。')
    }
  }
}

const assertExactObjectKey = (key: string): void => {
  if (!key || key.startsWith('/') || key.includes('\\') || key.includes('?') || key.includes('#'))
    throw new Error('Invalid exact object key.')
  const segments = key.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('*')))
    throw new Error('Invalid exact object key.')
}

export class ObjectStorageService {
  private readonly providers: Record<ObjectStorageConfig['vendor'], ObjectStorageProvider>

  constructor(options: Readonly<{ networkTransport?: MainExternalNetworkTransport }> = {}) {
    if (!options.networkTransport) {
      throw new Error('object_storage_network_transport_required')
    }
    this.providers = {
      'aliyun-oss': createAliyunOssProvider(undefined, options.networkTransport),
      'volcengine-tos': createVolcengineTosProvider(undefined, options.networkTransport),
      'tencent-cos': createTencentCosProvider(undefined, options.networkTransport),
    }
  }

  async uploadFile(input: UploadFileInput, config: ObjectStorageConfig): Promise<ObjectStorageUploadResult> {
    assertConfigured(config)
    input.signal?.throwIfAborted()
    const objectKey = input.objectKey ?? normalizeObjectKey(config.keyPrefix, input.fileName)
    assertExactObjectKey(objectKey)
    if (config.archived) throw new Error('object_storage_connection_archived')
    const result = await this.providers[config.vendor].uploadFile({ ...input, objectKey }, { ...config })
    return { ...result, ...(config.connectionId ? { connectionId: config.connectionId } : {}) }
  }

  async headObject(key: string, config: ObjectStorageConfig): Promise<ObjectStorageHeadResult> {
    assertConfigured(config)
    assertExactObjectKey(key)
    return this.providers[config.vendor].headObject(key, config)
  }

  async deleteObject(key: string, config: ObjectStorageConfig): Promise<void> {
    assertConfigured(config)
    assertExactObjectKey(key)
    await this.providers[config.vendor].deleteObject(key, config)
  }

  async testConnection(config: ObjectStorageConfig): Promise<ObjectStorageTestResult> {
    assertConfigured(config)
    return this.providers[config.vendor].testConnection(config)
  }
}

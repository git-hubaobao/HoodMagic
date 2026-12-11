import { randomUUID } from 'node:crypto'
import { extname, parse } from 'node:path'

import type { ObjectStorageConfig } from '@hoodmagic/video-core'

export { getTemporaryCredentials, type StsRequestOptions } from './objectStorageStsTransport'

const trimSlashes = (value: string): string => value.replace(/^\/+|\/+$/g, '')

const safeFilename = (fileName: string): string => {
  const parsed = parse(fileName)
  const extension = parsed.ext || extname(fileName)
  const baseName = (parsed.name || 'asset')
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 80)

  return `${baseName || 'asset'}${extension.toLowerCase()}`
}

const getDateParts = (): { yyyy: string; MM: string; dd: string } => {
  const now = new Date()
  return {
    yyyy: String(now.getFullYear()),
    MM: String(now.getMonth() + 1).padStart(2, '0'),
    dd: String(now.getDate()).padStart(2, '0'),
  }
}

export const normalizeObjectKey = (prefix: string | undefined, fileName: string): string => {
  const { yyyy, MM, dd } = getDateParts()
  const normalizedPrefix = prefix?.trim() ? `${trimSlashes(prefix.trim())}/` : ''
  return `${normalizedPrefix}${yyyy}/${MM}/${dd}/${randomUUID()}-${safeFilename(fileName)}`
}

export const resolvePublicDomain = (config: ObjectStorageConfig): string => {
  if (config.publicDomain?.trim()) {
    return config.publicDomain.trim().replace(/\/+$/, '')
  }

  if (!config.generatePublicUrl) {
    throw new Error('对象存储已上传，但未启用公开访问 URL。请配置 publicDomain 或开启公开 URL。')
  }

  if (config.vendor === 'aliyun-oss') {
    const endpoint = config.endpoint?.trim()
    if (!endpoint) throw new Error('阿里云 OSS 需要填写 endpoint 才能构造公网 URL。')
    const normalizedEndpoint = endpoint.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
    return `https://${config.bucket}.${normalizedEndpoint}`
  }

  if (config.vendor === 'volcengine-tos') {
    const endpoint = config.endpoint?.trim()
    if (!endpoint) throw new Error('火山 TOS 需要填写 endpoint 才能构造公网 URL。')
    const normalizedEndpoint = endpoint.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
    return `https://${config.bucket}.${normalizedEndpoint}`
  }

  return `https://${config.bucket}.cos.${config.region}.myqcloud.com`
}

export const buildPublicUrl = (config: ObjectStorageConfig, key: string): string => {
  const encodedKey = key
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/')

  return `${resolvePublicDomain(config)}/${encodedKey}`
}

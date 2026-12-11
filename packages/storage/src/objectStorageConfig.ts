import type { ObjectStorageConfig } from '@hoodmagic/video-core'

export const parseStsRequestHeaders = (value: unknown): Record<string, string> | undefined => {
  if (typeof value !== 'string' || !value.trim()) return {}
  try {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined
    const entries = Object.entries(parsed as Record<string, unknown>)
    if (entries.length > 32) return undefined
    const headers: Record<string, string> = {}
    for (const [name, headerValue] of entries) {
      if (
        typeof headerValue !== 'string' ||
        !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u.test(name) ||
        /[\r\n]/u.test(headerValue) ||
        headerValue.length > 8_192 ||
        ['connection', 'content-length', 'host', 'transfer-encoding'].includes(name.toLowerCase())
      ) {
        return undefined
      }
      headers[name] = headerValue
    }
    return headers
  } catch {
    return undefined
  }
}

export const sanitizeStsRequestHeaders = (value: unknown): string => {
  const headers = parseStsRequestHeaders(value)
  return headers === undefined || Object.keys(headers).length === 0 ? '' : JSON.stringify(headers)
}

const sensitiveStsHeaderName = (value: string): boolean =>
  /authorization|proxy-authorization|cookie|api[-_]?key|token|secret|credential/u.test(value.toLowerCase())

export const redactStsRequestHeaders = (value: string | undefined): string => {
  const headers = parseStsRequestHeaders(value)
  if (headers === undefined || Object.keys(headers).length === 0) return ''
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(headers).map(([name, headerValue]) => [
        name,
        sensitiveStsHeaderName(name) ? '********' : headerValue,
      ]),
    ),
  )
}

const isMaskedSecret = (value: string | undefined): boolean =>
  typeof value === 'string' && /^[^*]{0,3}\*{8}[^*]{0,4}$/u.test(value)

export const mergeSanitizedObjectStorageConfig = (
  existing: ObjectStorageConfig,
  sanitized: ObjectStorageConfig,
): ObjectStorageConfig => {
  const identityChanged = (incoming: string | undefined, previous: string | undefined): boolean =>
    Boolean(incoming && !isMaskedSecret(incoming) && previous && incoming !== previous)
  if (
    (identityChanged(sanitized.accessKeyId, existing.accessKeyId) &&
      (!sanitized.accessKeySecret || isMaskedSecret(sanitized.accessKeySecret))) ||
    (identityChanged(sanitized.secretId, existing.secretId) &&
      (!sanitized.secretKey || isMaskedSecret(sanitized.secretKey)))
  ) {
    throw new Error('更换对象存储账号标识时必须同时填写对应的完整密钥。')
  }
  if (
    existing.vendor !== sanitized.vendor ||
    (sanitized.connectionId && existing.connectionId && sanitized.connectionId !== existing.connectionId)
  ) {
    existing = {
      ...sanitized,
      accessKeyId: undefined,
      accessKeySecret: undefined,
      secretId: undefined,
      secretKey: undefined,
      securityToken: undefined,
      stsToken: undefined,
      stsRequestHeaders: '',
    }
  }
  const existingHeaders = parseStsRequestHeaders(existing.stsRequestHeaders) ?? {}
  const incomingHeaders = parseStsRequestHeaders(sanitized.stsRequestHeaders) ?? {}
  const mergedHeaders: Record<string, string> = {}

  for (const [name, value] of Object.entries(incomingHeaders)) {
    if (value === '********' && sensitiveStsHeaderName(name)) {
      const preserved = existingHeaders[name]
      if (!preserved) throw new Error('object_storage_masked_header_without_existing_value')
      mergedHeaders[name] = preserved
      continue
    }
    mergedHeaders[name] = value
  }

  return {
    ...sanitized,
    accessKeyId:
      isMaskedSecret(sanitized.accessKeyId) || !sanitized.accessKeyId ? existing.accessKeyId : sanitized.accessKeyId,
    accessKeySecret:
      isMaskedSecret(sanitized.accessKeySecret) || !sanitized.accessKeySecret
        ? existing.accessKeySecret
        : sanitized.accessKeySecret,
    secretId: isMaskedSecret(sanitized.secretId) || !sanitized.secretId ? existing.secretId : sanitized.secretId,
    secretKey: isMaskedSecret(sanitized.secretKey) || !sanitized.secretKey ? existing.secretKey : sanitized.secretKey,
    securityToken:
      isMaskedSecret(sanitized.securityToken) || !sanitized.securityToken
        ? existing.securityToken
        : sanitized.securityToken,
    stsToken: isMaskedSecret(sanitized.stsToken) || !sanitized.stsToken ? existing.stsToken : sanitized.stsToken,
    stsRequestHeaders: Object.keys(mergedHeaders).length === 0 ? '' : JSON.stringify(mergedHeaders),
  }
}

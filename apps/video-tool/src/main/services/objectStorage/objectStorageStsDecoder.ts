import type { ObjectStorageConfig, TemporaryCredentials } from '@hoodmagic/video-core'

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined

const credentialEnvelope = (body: unknown): Record<string, unknown> => {
  const root = asRecord(body)
  if (!root) throw new Error('object_storage_sts_response_invalid')
  const data = asRecord(root.data)
  const result = asRecord(root.Result)
  const response = asRecord(root.Response)
  const candidates = [
    result ? asRecord(result.Credentials) : undefined,
    response ? asRecord(response.Credentials) : undefined,
    asRecord(root.Credentials),
    asRecord(root.credentials),
    data ? asRecord(data.Credentials) : undefined,
    data ? asRecord(data.credentials) : undefined,
    data,
    root,
  ].filter((candidate): candidate is Record<string, unknown> => candidate !== undefined)
  const selected = candidates[0]
  if (!selected) throw new Error('object_storage_sts_response_invalid')
  return selected
}

const optionalCredentialString = (record: Record<string, unknown>, aliases: readonly string[]): string | undefined => {
  const matches = aliases
    .map((alias) => record[alias])
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => value.trim())
  if (matches.some((value) => value.length > 16_384) || new Set(matches).size > 1) {
    throw new Error('object_storage_sts_response_invalid')
  }
  return matches[0]
}

export const decodeTemporaryCredentials = (
  body: unknown,
  vendor: ObjectStorageConfig['vendor'],
): TemporaryCredentials => {
  const record = credentialEnvelope(body)
  const accessKeyId = optionalCredentialString(record, ['accessKeyId', 'AccessKeyId', 'AccessKeyID', 'access_key_id'])
  const accessKeySecret = optionalCredentialString(
    record,
    vendor === 'volcengine-tos'
      ? ['accessKeySecret', 'AccessKeySecret', 'SecretAccessKey', 'access_key_secret']
      : ['accessKeySecret', 'AccessKeySecret', 'access_key_secret'],
  )
  const secretId = optionalCredentialString(record, ['secretId', 'SecretId', 'TmpSecretId', 'tmpSecretId', 'secret_id'])
  const secretKey = optionalCredentialString(record, [
    'secretKey',
    'SecretKey',
    'TmpSecretKey',
    'tmpSecretKey',
    'secret_key',
  ])
  const securityToken = optionalCredentialString(record, [
    'securityToken',
    'SecurityToken',
    'security_token',
    'token',
    'Token',
    ...(vendor === 'volcengine-tos' ? ['SessionToken'] : []),
  ])
  const stsToken = optionalCredentialString(record, ['stsToken', 'StsToken'])
  const root = asRecord(body) ?? {}
  const envelope = asRecord(root.Response) ?? asRecord(root.Result) ?? root
  const numericExpiration = envelope.ExpiredTime ?? envelope.expiredTime
  const expiration =
    optionalCredentialString(record, [
      'expiration',
      'Expiration',
      'ExpiredTime',
      'expireTime',
      'expiredTime',
      'ExpirationTime',
    ]) ?? (typeof numericExpiration === 'number' ? String(numericExpiration) : undefined)

  if (
    (vendor === 'tencent-cos' && (!secretId || !secretKey)) ||
    (vendor !== 'tencent-cos' && (!accessKeyId || !accessKeySecret)) ||
    !(securityToken || stsToken)
  ) {
    throw new Error('object_storage_sts_response_invalid')
  }
  return {
    accessKeyId,
    accessKeySecret,
    secretId,
    secretKey,
    securityToken,
    stsToken: stsToken ?? securityToken,
    expiration,
  }
}

export const expirationTime = (value: string): number => {
  if (/^\d+(?:\.\d+)?$/.test(value)) {
    const numeric = Number(value)
    return numeric < 10_000_000_000 ? numeric * 1_000 : numeric
  }
  return Date.parse(value)
}

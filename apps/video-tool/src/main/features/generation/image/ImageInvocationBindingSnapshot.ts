import type { JsonObject } from '@hoodmagic/generation-core'
import type { GenerationInvocationInputSnapshot } from '@hoodmagic/video-core'

export type CanonicalImageInvocationBinding =
  | Readonly<{
      kind: 'asset'
      origin: 'uploaded_asset' | 'legacy_static_asset'
      assetId: string
      contentIdentity: string
      contentHash: string
      role?: 'image' | 'mask'
      order?: number
    }>
  | Readonly<{
      kind: 'generation_artifact'
      origin: 'provider_generation' | 'transferred_generation'
      artifactId: string
      runId: string
      contentIdentity: string
      contentHash: string
      role?: 'image' | 'mask'
      order?: number
    }>
  | Readonly<{
      kind: 'legacy_artifact'
      legacyArtifactId: string
      contentIdentity: string
      contentHash: string
      role?: 'image' | 'mask'
      order?: number
    }>
  | Readonly<{
      kind: 'managed_input'
      inputId: string
      contentIdentity: string
      contentHash: string
      mimeType: 'image/png' | 'image/jpeg' | 'image/webp'
      width: number
      height: number
      sizeBytes: number
      role?: 'image' | 'mask'
      order?: number
    }>

const SHA256 = /^[a-f0-9]{64}$/u

const recordValue = (value: unknown, path: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${path} must be an object.`)
  return value as Record<string, unknown>
}

const exactRecord = (
  value: unknown,
  required: readonly string[],
  optional: readonly string[],
  path: string,
): Record<string, unknown> => {
  const record = recordValue(value, path)
  const allowed = new Set([...required, ...optional])
  for (const key of required) {
    if (!Object.hasOwn(record, key)) throw new TypeError(`${path}.${key} is required.`)
  }
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw new TypeError(`${path}.${key} is not supported.`)
  }
  return record
}

const nonBlankString = (value: unknown, path: string, maximum = 512): string => {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${path} is required.`)
  if (value.length > maximum) throw new TypeError(`${path} exceeds ${maximum} characters.`)
  return value
}

const sha256Identity = (
  record: Record<string, unknown>,
  path: string,
): Readonly<{
  contentHash: string
  contentIdentity: string
}> => {
  const contentHash = nonBlankString(record.contentHash, `${path}.contentHash`, 64)
  if (!SHA256.test(contentHash) || record.contentIdentity !== `sha256:${contentHash}`) {
    throw new TypeError(`${path} material identity is invalid.`)
  }
  return { contentHash, contentIdentity: `sha256:${contentHash}` }
}

const roleOrder = (
  record: Record<string, unknown>,
  path: string,
): Readonly<{ role?: 'image' | 'mask'; order?: number }> => {
  const hasRole = Object.hasOwn(record, 'role')
  const hasOrder = Object.hasOwn(record, 'order')
  if (hasRole !== hasOrder) throw new TypeError(`${path} role and order must be provided together.`)
  if (!hasRole) return {}
  if (
    (record.role !== 'image' && record.role !== 'mask') ||
    !Number.isSafeInteger(record.order) ||
    (record.order as number) < 0
  ) {
    throw new TypeError(`${path} role or order is invalid.`)
  }
  return { role: record.role, order: record.order as number }
}

export const decodeCanonicalImageInvocationBinding = (
  value: unknown,
  path: string,
): CanonicalImageInvocationBinding => {
  const candidate = recordValue(value, path)
  if (candidate.kind === 'asset') {
    const record = exactRecord(
      value,
      ['kind', 'origin', 'assetId', 'contentIdentity', 'contentHash'],
      ['role', 'order'],
      path,
    )
    if (record.origin !== 'uploaded_asset' && record.origin !== 'legacy_static_asset') {
      throw new TypeError(`${path}.origin is invalid.`)
    }
    return Object.freeze({
      kind: 'asset',
      origin: record.origin,
      assetId: nonBlankString(record.assetId, `${path}.assetId`, 256),
      ...sha256Identity(record, path),
      ...roleOrder(record, path),
    })
  }
  if (candidate.kind === 'generation_artifact') {
    const record = exactRecord(
      value,
      ['kind', 'origin', 'artifactId', 'runId', 'contentIdentity', 'contentHash'],
      ['role', 'order'],
      path,
    )
    if (record.origin !== 'provider_generation' && record.origin !== 'transferred_generation') throw new TypeError(`${path}.origin is invalid.`)
    return Object.freeze({
      kind: 'generation_artifact',
      origin: record.origin,
      artifactId: nonBlankString(record.artifactId, `${path}.artifactId`, 256),
      runId: nonBlankString(record.runId, `${path}.runId`, 256),
      ...sha256Identity(record, path),
      ...roleOrder(record, path),
    })
  }
  if (candidate.kind === 'legacy_artifact') {
    const record = exactRecord(
      value,
      ['kind', 'legacyArtifactId', 'contentIdentity', 'contentHash'],
      ['role', 'order'],
      path,
    )
    return Object.freeze({
      kind: 'legacy_artifact',
      legacyArtifactId: nonBlankString(record.legacyArtifactId, `${path}.legacyArtifactId`, 256),
      ...sha256Identity(record, path),
      ...roleOrder(record, path),
    })
  }
  if (candidate.kind === 'managed_input') {
    const record = exactRecord(
      value,
      ['kind', 'inputId', 'contentHash', 'contentIdentity', 'mimeType', 'width', 'height', 'sizeBytes'],
      ['role', 'order'],
      path,
    )
    const identity = sha256Identity(record, path)
    const inputId = nonBlankString(record.inputId, `${path}.inputId`, 64)
    if (
      !SHA256.test(inputId) ||
      inputId !== identity.contentHash ||
      (record.mimeType !== 'image/png' && record.mimeType !== 'image/jpeg' && record.mimeType !== 'image/webp') ||
      !Number.isSafeInteger(record.width) ||
      (record.width as number) <= 0 ||
      !Number.isSafeInteger(record.height) ||
      (record.height as number) <= 0 ||
      !Number.isSafeInteger(record.sizeBytes) ||
      (record.sizeBytes as number) <= 0
    ) {
      throw new TypeError(`${path} managed image input is invalid.`)
    }
    return Object.freeze({
      kind: 'managed_input',
      inputId,
      ...identity,
      mimeType: record.mimeType,
      width: record.width as number,
      height: record.height as number,
      sizeBytes: record.sizeBytes as number,
      ...roleOrder(record, path),
    })
  }
  throw new TypeError(`${path}.kind is invalid.`)
}

export const encodeCanonicalImageInvocationBinding = (input: GenerationInvocationInputSnapshot): JsonObject =>
  Object.freeze({ ...input }) as unknown as JsonObject

export const decodeGenerationInvocationInputBinding = (
  value: unknown,
  role: GenerationInvocationInputSnapshot['role'],
  order: number,
): GenerationInvocationInputSnapshot | undefined => {
  try {
    const binding = decodeCanonicalImageInvocationBinding(value, 'imageInvocationBinding')
    if (
      (binding.role !== undefined && binding.role !== role) ||
      (binding.order !== undefined && binding.order !== order)
    ) {
      return undefined
    }
    const { role: _role, order: _order, ...identity } = binding
    return Object.freeze({ role, order, ...identity }) as GenerationInvocationInputSnapshot
  } catch {
    return undefined
  }
}

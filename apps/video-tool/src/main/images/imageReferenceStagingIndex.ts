import type { ValidatedImageMimeType } from './validateImageBinary'

export type StagedReferenceEntry = {
  referenceId: string
  fileName: string
  name: string
  mimeType: ValidatedImageMimeType
  size: number
  width: number
  height: number
  contentHash: string
  createdAt: number
  expiresAt: number
  leaseTaskId?: string
}

export type StagedReferenceIndex = {
  version: 1
  entries: Record<string, StagedReferenceEntry>
}

export const IMAGE_REFERENCE_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export const OWNED_IMAGE_REFERENCE_FILE_PATTERN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(png|jpg|webp)$/i
const HASH_PATTERN = /^[0-9a-f]{64}$/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const mimeForExtension = (extension: string): ValidatedImageMimeType | undefined =>
  extension.toLowerCase() === 'png'
    ? 'image/png'
    : extension.toLowerCase() === 'jpg'
      ? 'image/jpeg'
      : extension.toLowerCase() === 'webp'
        ? 'image/webp'
        : undefined

const sanitizeEntry = (referenceId: string, value: unknown): StagedReferenceEntry | undefined => {
  if (!IMAGE_REFERENCE_UUID_PATTERN.test(referenceId) || !isRecord(value)) return undefined
  const canonicalId = referenceId.toLowerCase()
  const fileMatch = typeof value.fileName === 'string' ? OWNED_IMAGE_REFERENCE_FILE_PATTERN.exec(value.fileName) : null
  const fileMime = fileMatch?.[2] ? mimeForExtension(fileMatch[2]) : undefined
  if (
    value.referenceId !== canonicalId ||
    fileMatch?.[1]?.toLowerCase() !== canonicalId ||
    fileMime === undefined ||
    value.mimeType !== fileMime ||
    typeof value.name !== 'string' ||
    !Number.isSafeInteger(value.size) ||
    (value.size as number) <= 0 ||
    !Number.isSafeInteger(value.width) ||
    (value.width as number) <= 0 ||
    !Number.isSafeInteger(value.height) ||
    (value.height as number) <= 0 ||
    typeof value.contentHash !== 'string' ||
    !HASH_PATTERN.test(value.contentHash) ||
    !Number.isSafeInteger(value.createdAt) ||
    !Number.isSafeInteger(value.expiresAt) ||
    (value.leaseTaskId !== undefined &&
      (typeof value.leaseTaskId !== 'string' || value.leaseTaskId.trim().length === 0))
  ) {
    return undefined
  }
  return {
    referenceId: canonicalId,
    fileName: value.fileName as string,
    name: value.name,
    mimeType: fileMime,
    size: value.size as number,
    width: value.width as number,
    height: value.height as number,
    contentHash: value.contentHash.toLowerCase(),
    createdAt: value.createdAt as number,
    expiresAt: value.expiresAt as number,
    ...(typeof value.leaseTaskId === 'string' ? { leaseTaskId: value.leaseTaskId } : {}),
  }
}

export const emptyStagedReferenceIndex = (): StagedReferenceIndex => ({ version: 1, entries: {} })

export const sanitizeStagedReferenceIndex = (value: unknown): { index: StagedReferenceIndex; invalid: boolean } => {
  if (!isRecord(value) || value.version !== 1 || !isRecord(value.entries)) {
    return { index: emptyStagedReferenceIndex(), invalid: true }
  }
  let invalid = false
  const entries: Record<string, StagedReferenceEntry> = {}
  for (const [referenceId, candidate] of Object.entries(value.entries)) {
    const entry = sanitizeEntry(referenceId, candidate)
    if (!entry || entries[entry.referenceId]) {
      invalid = true
      continue
    }
    entries[entry.referenceId] = entry
  }
  return { index: { version: 1, entries }, invalid }
}

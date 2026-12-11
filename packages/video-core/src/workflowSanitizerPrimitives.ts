import type {
  WorkflowEmbeddedAsset,
  WorkflowImageArtifactPublicSnapshot,
  WorkflowImageArtifactRendererSnapshot,
  WorkflowImageArtifactSource,
  WorkflowPersistedOutputSelection,
  WorkflowRunOutput,
} from './shared/types/workflow'
import { workflowLimits } from './workflowPolicy'

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const hasOwn = (value: Record<string, unknown>, key: string): boolean => Object.hasOwn(value, key)

export const hasExactKeys = (
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean => {
  const allowed = new Set([...required, ...optional])
  return required.every((key) => hasOwn(value, key)) && Object.keys(value).every((key) => allowed.has(key))
}

export const isBoundedString = (value: unknown, maximum = 8_192): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maximum

export const isNonBlankString = (value: unknown, maximum = 8_192): value is string =>
  isBoundedString(value, maximum) && value.trim().length > 0

export const sanitizePersistedSelection = (value: unknown): WorkflowPersistedOutputSelection | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      ['policy', 'availability', 'hasNewerVersion'],
      ['runId', 'artifactId', 'acceptedAt', 'submissionSequence'],
    ) ||
    !['auto_latest_success', 'pinned'].includes(value.policy as string) ||
    !['none', 'available', 'missing'].includes(value.availability as string) ||
    typeof value.hasNewerVersion !== 'boolean' ||
    (hasOwn(value, 'runId') && !isNonBlankString(value.runId, 256)) ||
    (hasOwn(value, 'artifactId') && !isNonBlankString(value.artifactId, 256)) ||
    (hasOwn(value, 'acceptedAt') && !isNonBlankString(value.acceptedAt, 128)) ||
    (hasOwn(value, 'submissionSequence') && !isSafeIntegerAtLeast(value.submissionSequence, 0))
  ) {
    return undefined
  }
  const hasIdentity = hasOwn(value, 'runId') && hasOwn(value, 'artifactId') && hasOwn(value, 'acceptedAt')
  if ((value.availability === 'none' && hasIdentity) || (value.availability !== 'none' && !hasIdentity)) {
    return undefined
  }
  return {
    policy: value.policy as WorkflowPersistedOutputSelection['policy'],
    ...(hasOwn(value, 'runId') ? { runId: value.runId as string } : {}),
    ...(hasOwn(value, 'artifactId') ? { artifactId: value.artifactId as string } : {}),
    ...(hasOwn(value, 'acceptedAt') ? { acceptedAt: value.acceptedAt as string } : {}),
    ...(hasOwn(value, 'submissionSequence') ? { submissionSequence: value.submissionSequence as number } : {}),
    availability: value.availability as WorkflowPersistedOutputSelection['availability'],
    hasNewerVersion: value.hasNewerVersion,
  }
}

const containsImageTransportOrPath = (value: string): boolean => {
  const normalized = value.trim()
  const candidates = [normalized]
  try {
    const decoded = decodeURIComponent(normalized)
    if (decoded !== normalized) {
      candidates.push(decoded)
    }
  } catch {
    return true
  }

  return candidates.some((candidate) => {
    const lower = candidate.toLowerCase()
    const rawBase64 =
      candidate.length >= 64 &&
      candidate.length % 4 === 0 &&
      /^[a-z0-9+/]+={0,2}$/i.test(candidate) &&
      !/^[a-f0-9]+$/i.test(candidate)
    return (
      /^(?:https?|file|asset|data):/i.test(candidate) ||
      /^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) ||
      lower.startsWith('data:') ||
      lower.startsWith('base64:') ||
      lower.includes(';base64,') ||
      /^[a-z]:[\\/]/i.test(candidate) ||
      /^(?:\\\\|\/\/|\.\.?[\\/]|\/)/.test(candidate) ||
      candidate.includes('/') ||
      candidate.includes('\\') ||
      /[?&](?:x-amz-|signature|token|expires|credential|authorization|api[_-]?key)=/i.test(candidate) ||
      /^(?:bearer|basic)\s+/i.test(candidate) ||
      rawBase64
    )
  })
}

export const isSafeImageStableValue = (value: unknown, maximum = 8_192): value is string =>
  isNonBlankString(value, maximum) && !containsImageTransportOrPath(value)

export const isSafeIntegerAtLeast = (value: unknown, minimum: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum

export const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

export const isCoordinate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= workflowLimits.maxCoordinate

export const sanitizePosition = (value: unknown): { x: number; y: number } | undefined => {
  if (!isRecord(value) || !hasExactKeys(value, ['x', 'y']) || !isCoordinate(value.x) || !isCoordinate(value.y)) {
    return undefined
  }
  return { x: value.x, y: value.y }
}

const sanitizeVideoUsage = (value: unknown): WorkflowRunOutput['usage'] | undefined => {
  if (!isRecord(value) || !hasExactKeys(value, [], ['totalTokens', 'completionTokens', 'toolUsage'])) {
    return undefined
  }
  if (
    (hasOwn(value, 'totalTokens') && !isFiniteNumber(value.totalTokens)) ||
    (hasOwn(value, 'completionTokens') && !isFiniteNumber(value.completionTokens))
  ) {
    return undefined
  }
  let toolUsage: { webSearch?: number } | undefined
  if (hasOwn(value, 'toolUsage')) {
    if (
      !isRecord(value.toolUsage) ||
      !hasExactKeys(value.toolUsage, [], ['webSearch']) ||
      (hasOwn(value.toolUsage, 'webSearch') && !isFiniteNumber(value.toolUsage.webSearch))
    ) {
      return undefined
    }
    toolUsage = {
      ...(hasOwn(value.toolUsage, 'webSearch') ? { webSearch: value.toolUsage.webSearch as number } : {}),
    }
  }
  return {
    ...(hasOwn(value, 'totalTokens') ? { totalTokens: value.totalTokens as number } : {}),
    ...(hasOwn(value, 'completionTokens') ? { completionTokens: value.completionTokens as number } : {}),
    ...(toolUsage !== undefined ? { toolUsage } : {}),
  }
}

export const sanitizeVideoRunOutput = (value: unknown): WorkflowRunOutput | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      ['availability', 'createdAt'],
      ['videoUrl', 'localFilePath', 'localFileUrl', 'lastFrameUrl', 'usage'],
    ) ||
    (value.availability !== 'available' &&
      value.availability !== 'remote_expired' &&
      value.availability !== 'missing') ||
    !isNonBlankString(value.createdAt, 128)
  ) {
    return undefined
  }
  for (const key of ['videoUrl', 'localFilePath', 'localFileUrl', 'lastFrameUrl'] as const) {
    if (hasOwn(value, key) && !isBoundedString(value[key])) {
      return undefined
    }
  }
  const usage = hasOwn(value, 'usage') ? sanitizeVideoUsage(value.usage) : undefined
  if (hasOwn(value, 'usage') && usage === undefined) {
    return undefined
  }
  return {
    availability: value.availability,
    ...(hasOwn(value, 'videoUrl') ? { videoUrl: value.videoUrl as string } : {}),
    ...(hasOwn(value, 'localFilePath') ? { localFilePath: value.localFilePath as string } : {}),
    ...(hasOwn(value, 'localFileUrl') ? { localFileUrl: value.localFileUrl as string } : {}),
    ...(hasOwn(value, 'lastFrameUrl') ? { lastFrameUrl: value.lastFrameUrl as string } : {}),
    ...(usage !== undefined ? { usage } : {}),
    createdAt: value.createdAt,
  }
}

const safeControlledArtifactUrl = (artifactId: string, value: unknown): boolean => {
  if (typeof value !== 'string') {
    return false
  }
  try {
    return value === `hoodmagic-image://artifact/${encodeURIComponent(artifactId)}`
  } catch {
    return false
  }
}

export const sanitizeImageArtifactSource = (value: unknown): WorkflowImageArtifactSource | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  if (
    value.kind === 'image_node_run' &&
    hasExactKeys(value, ['kind', 'workflowId', 'runId', 'outputId', 'artifactId']) &&
    isSafeImageStableValue(value.workflowId, 256) &&
    isSafeImageStableValue(value.runId, 256) &&
    isSafeImageStableValue(value.outputId, 256) &&
    isSafeImageStableValue(value.artifactId, 256)
  ) {
    return {
      kind: 'image_node_run',
      workflowId: value.workflowId,
      runId: value.runId,
      outputId: value.outputId,
      artifactId: value.artifactId,
    }
  }
  if (
    value.kind === 'image_artifact' &&
    hasExactKeys(value, ['kind', 'artifactId']) &&
    isSafeImageStableValue(value.artifactId, 256)
  ) {
    return { kind: 'image_artifact', artifactId: value.artifactId }
  }
  return undefined
}

const sanitizeImageArtifactSnapshotValue = (
  value: unknown,
  allowLegacyIdentity: boolean,
): WorkflowImageArtifactPublicSnapshot | undefined => {
  const requiredKeys = [
    'id',
    'taskId',
    'outputId',
    'outputIndex',
    'fileUrl',
    'mimeType',
    'sizeBytes',
    'source',
    ...(allowLegacyIdentity ? ['contentHash', 'contentIdentity'] : []),
    'promotions',
    'createdAt',
  ]
  if (
    !isRecord(value) ||
    !hasExactKeys(value, requiredKeys, ['width', 'height', 'revisedPrompt']) ||
    (!allowLegacyIdentity && (hasOwn(value, 'contentHash') || hasOwn(value, 'contentIdentity'))) ||
    !isSafeImageStableValue(value.id, 256) ||
    !isSafeImageStableValue(value.taskId, 256) ||
    !isSafeImageStableValue(value.outputId, 256) ||
    !isSafeIntegerAtLeast(value.outputIndex, 0) ||
    !safeControlledArtifactUrl(value.id, value.fileUrl) ||
    (value.mimeType !== 'image/png' && value.mimeType !== 'image/jpeg' && value.mimeType !== 'image/webp') ||
    !isSafeIntegerAtLeast(value.sizeBytes, 0) ||
    (value.source !== 'provider_url' && value.source !== 'provider_base64') ||
    (allowLegacyIdentity &&
      (!isSafeImageStableValue(value.contentHash) || !isSafeImageStableValue(value.contentIdentity))) ||
    !Array.isArray(value.promotions) ||
    !isNonBlankString(value.createdAt, 128)
  ) {
    return undefined
  }
  if (
    (hasOwn(value, 'width') && !isSafeIntegerAtLeast(value.width, 1)) ||
    (hasOwn(value, 'height') && !isSafeIntegerAtLeast(value.height, 1)) ||
    (hasOwn(value, 'revisedPrompt') && typeof value.revisedPrompt !== 'string')
  ) {
    return undefined
  }
  const promotions: Array<WorkflowImageArtifactPublicSnapshot['promotions'][number]> = []
  for (const promotion of value.promotions) {
    if (
      !isRecord(promotion) ||
      !hasExactKeys(promotion, ['targetKind', 'status', 'updatedAt'], ['userMessage']) ||
      (promotion.targetKind !== 'public_url' && promotion.targetKind !== 'seedance_asset') ||
      !['pending', 'uploading', 'processing', 'ready', 'failed'].includes(promotion.status as string) ||
      !isNonBlankString(promotion.updatedAt, 128) ||
      (hasOwn(promotion, 'userMessage') && typeof promotion.userMessage !== 'string')
    ) {
      return undefined
    }
    promotions.push({
      targetKind: promotion.targetKind,
      status: promotion.status as 'pending' | 'uploading' | 'processing' | 'ready' | 'failed',
      updatedAt: promotion.updatedAt,
      ...(hasOwn(promotion, 'userMessage') ? { userMessage: promotion.userMessage as string } : {}),
    })
  }
  return {
    id: value.id,
    taskId: value.taskId,
    outputId: value.outputId,
    outputIndex: value.outputIndex,
    fileUrl: value.fileUrl as `hoodmagic-image://artifact/${string}`,
    mimeType: value.mimeType,
    ...(hasOwn(value, 'width') ? { width: value.width as number } : {}),
    ...(hasOwn(value, 'height') ? { height: value.height as number } : {}),
    sizeBytes: value.sizeBytes,
    source: value.source,
    ...(allowLegacyIdentity
      ? {
          contentHash: value.contentHash as string,
          contentIdentity: value.contentIdentity as string,
        }
      : {}),
    ...(hasOwn(value, 'revisedPrompt') ? { revisedPrompt: value.revisedPrompt as string } : {}),
    promotions,
    createdAt: value.createdAt,
  }
}

export const sanitizeImageArtifactSnapshot = (value: unknown): WorkflowImageArtifactRendererSnapshot | undefined =>
  sanitizeImageArtifactSnapshotValue(value, false) as WorkflowImageArtifactRendererSnapshot | undefined

/** Compatibility parser for legacy persisted Canvas snapshots. */
export const sanitizeLegacyImageArtifactSnapshot = (value: unknown): WorkflowImageArtifactPublicSnapshot | undefined =>
  sanitizeImageArtifactSnapshotValue(value, true)

export const imageSourceMatchesSnapshot = (
  source: WorkflowImageArtifactSource,
  snapshot: WorkflowImageArtifactPublicSnapshot,
): boolean =>
  source.artifactId === snapshot.id && (source.kind !== 'image_node_run' || source.outputId === snapshot.outputId)

export const sanitizeEmbeddedAsset = (value: unknown): WorkflowEmbeddedAsset | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  if (
    !hasExactKeys(value, ['assetId', 'assetUrl', 'name', 'status', 'namespace'], ['publicUrl', 'previewUrl', 'width', 'height']) ||
    !isNonBlankString(value.assetId, 256) ||
    !isBoundedString(value.assetUrl) ||
    !isBoundedString(value.name, 500) ||
    !['Processing', 'Active', 'Failed', 'Unknown'].includes(value.status as string) ||
    (value.namespace !== 'hoodmagic' && value.namespace !== 'public') ||
    (hasOwn(value, 'publicUrl') && !isBoundedString(value.publicUrl)) ||
    (hasOwn(value, 'previewUrl') && !isBoundedString(value.previewUrl)) ||
    (hasOwn(value, 'width') && !(typeof value.width === 'number' && Number.isFinite(value.width) && value.width > 0 && value.width <= 65536)) ||
    (hasOwn(value, 'height') && !(typeof value.height === 'number' && Number.isFinite(value.height) && value.height > 0 && value.height <= 65536))
  ) {
    return undefined
  }
  return {
    assetId: value.assetId,
    assetUrl: value.assetUrl,
    ...(hasOwn(value, 'publicUrl') ? { publicUrl: value.publicUrl as string } : {}),
    ...(hasOwn(value, 'previewUrl') ? { previewUrl: value.previewUrl as string } : {}),
    ...(hasOwn(value, 'width') ? { width: value.width as number } : {}),
    ...(hasOwn(value, 'height') ? { height: value.height as number } : {}),
    name: value.name,
    status: value.status as WorkflowEmbeddedAsset['status'],
    namespace: value.namespace,
  }
}

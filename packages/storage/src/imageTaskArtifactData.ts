import {
  copyImageTaskRuntimeBinding,
  sanitizeImageAdvancedOptions,
  sanitizeImageRemoteTask,
  sanitizeImageLayerMetadata,
  type ImageArtifact,
  type ImageArtifactPromotion,
  type ImageReferenceDescriptor,
  type ImageTask,
  type ImageTaskOrigin,
  type ImageTaskSafeRequest,
  sanitizeImageParameterEvidence,
  sanitizeImageParameterSelection,
  sanitizeImageTaskError,
} from '@hoodmagic/image-core'

import { deduplicateById, finiteNumber, isRecord, nonEmptyString, stringValue } from './imageVideoToolDataValidation'

const sanitizeImageTaskOrigin = (value: unknown): ImageTaskOrigin | undefined => {
  const record = isRecord(value) ? value : undefined
  if (!record) {
    return undefined
  }
  if (record.kind === 'chat') {
    const workspaceItemId = nonEmptyString(record.workspaceItemId)
    return workspaceItemId ? { kind: 'chat', workspaceItemId } : undefined
  }
  if (record.kind === 'workflow') {
    const workflowId = nonEmptyString(record.workflowId)
    const nodeId = nonEmptyString(record.nodeId)
    const runId = nonEmptyString(record.runId)
    return workflowId && nodeId && runId ? { kind: 'workflow', workflowId, nodeId, runId } : undefined
  }
  return undefined
}

const sanitizeReferenceDescriptor = (value: unknown): ImageReferenceDescriptor | undefined => {
  const record = isRecord(value) ? value : undefined
  const referenceId = record && nonEmptyString(record.referenceId)
  const name = record && stringValue(record.name)
  const mimeType = record && nonEmptyString(record.mimeType)
  const size = record && finiteNumber(record.size)

  if (
    !record ||
    (record.source !== 'staged_file' && record.source !== 'artifact' && record.source !== 'asset') ||
    !referenceId ||
    name === undefined ||
    !mimeType ||
    size === undefined
  ) {
    return undefined
  }

  const width = finiteNumber(record.width)
  const height = finiteNumber(record.height)
  return {
    source: record.source,
    referenceId,
    name,
    mimeType,
    size,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
  }
}

const sanitizeImageTaskRequest = (value: unknown): ImageTaskSafeRequest | undefined => {
  const record = isRecord(value) ? value : undefined
  const providerProfileId = record && nonEmptyString(record.providerProfileId)
  const modelConfigId = record && nonEmptyString(record.modelConfigId)
  const upstreamModelSnapshot = record && nonEmptyString(record.upstreamModelSnapshot)
  const configurationFingerprint = record && nonEmptyString(record.configurationFingerprint)
  const prompt = record && stringValue(record.prompt)
  const size = record && nonEmptyString(record.size)
  const count = record && finiteNumber(record.count)
  const origin = record && sanitizeImageTaskOrigin(record.origin)

  if (
    !record ||
    !providerProfileId ||
    !modelConfigId ||
    !upstreamModelSnapshot ||
    !configurationFingerprint ||
    prompt === undefined ||
    !size ||
    (record.quality !== 'auto' &&
      record.quality !== 'low' &&
      record.quality !== 'medium' &&
      record.quality !== 'high' && record.quality !== 'xhigh' && record.quality !== 'max') ||
    (record.outputFormat !== 'png' && record.outputFormat !== 'jpeg' && record.outputFormat !== 'webp') ||
    count === undefined ||
    !origin
  ) {
    return undefined
  }

  const references = Array.isArray(record.referenceImages)
    ? record.referenceImages
        .map(sanitizeReferenceDescriptor)
        .filter((reference): reference is ImageReferenceDescriptor => Boolean(reference))
    : undefined
  const mask = sanitizeReferenceDescriptor(record.mask)
  const referenceImageCount = finiteNumber(record.referenceImageCount)
  const referenceImageTotalBytes = finiteNumber(record.referenceImageTotalBytes)
  let advancedOptions: ImageTaskSafeRequest['advancedOptions']
  let runtimeBinding: ImageTaskSafeRequest['runtimeBinding']
  try {
    runtimeBinding = copyImageTaskRuntimeBinding(record.runtimeBinding)
    advancedOptions = record.advancedOptions === undefined ? undefined : sanitizeImageAdvancedOptions(record.advancedOptions)
  } catch {
    return undefined
  }
  if (
    runtimeBinding &&
    (runtimeBinding.providerProfileId !== providerProfileId ||
      runtimeBinding.modelConfigId !== modelConfigId ||
      runtimeBinding.upstreamModel !== upstreamModelSnapshot)
  )
    return undefined

  return {
    providerProfileId,
    modelConfigId,
    upstreamModelSnapshot,
    ...(advancedOptions?.videoInputReceipt ? {generationMode:'video_to_image' as const} : {}),
    ...(advancedOptions ? { advancedOptions } : {}),
    ...(runtimeBinding ? { runtimeBinding } : {}),
    ...(sanitizeImageParameterSelection(record.parameterSelection)
      ? { parameterSelection: sanitizeImageParameterSelection(record.parameterSelection)! }
      : {}),
    configurationFingerprint,
    prompt,
    size,
    quality: record.quality,
    outputFormat: record.outputFormat,
    count,
    origin,
    ...(typeof record.editSizeOverride === 'string' && /^[1-9]\d{0,8}x[1-9]\d{0,8}$/.test(record.editSizeOverride)
      ? { editSizeOverride: record.editSizeOverride }
      : {}),
    ...(record.editMode === 'reference' || record.editMode === 'masked_edit' ? { editMode: record.editMode } : {}),
    ...(referenceImageCount !== undefined ? { referenceImageCount } : {}),
    ...(Array.isArray(record.referenceImageNames)
      ? { referenceImageNames: record.referenceImageNames.filter((name): name is string => typeof name === 'string') }
      : {}),
    ...(referenceImageTotalBytes !== undefined ? { referenceImageTotalBytes } : {}),
    ...(references ? { referenceImages: references } : {}),
    ...(mask ? { mask } : {}),
  }
}

export const sanitizeImageTask = (value: unknown): ImageTask | undefined => {
  const record = isRecord(value) ? value : undefined
  const id = record && nonEmptyString(record.id)
  const request = record && sanitizeImageTaskRequest(record.request)
  const createdAt = record && nonEmptyString(record.createdAt)
  const updatedAt = record && nonEmptyString(record.updatedAt)

  if (
    !record ||
    !id ||
    (record.type !== 'image_generation' && record.type !== 'image_edit') ||
    (record.status !== 'queued' &&
      record.status !== 'running' &&
      record.status !== 'submission_unknown' &&
      record.status !== 'succeeded' &&
      record.status !== 'failed' &&
      record.status !== 'cancelled') ||
    !request ||
    !createdAt ||
    !updatedAt
  ) {
    return undefined
  }

  let remoteTask: ImageTask['remoteTask']
  try { remoteTask = sanitizeImageRemoteTask(record.remoteTask) } catch { return undefined }
  const resultRecord = isRecord(record.result) ? record.result : undefined
  const outputCount = resultRecord && finiteNumber(resultRecord.outputCount)
  const failedOutputCount = resultRecord && finiteNumber(resultRecord.failedOutputCount)
  const outputContractVersion: 1 | undefined = resultRecord?.outputContractVersion === 1 ? 1 : undefined
  const result =
    resultRecord &&
    Array.isArray(resultRecord.artifactIds) &&
    resultRecord.artifactIds.every((id) => typeof id === 'string')
      ? {
          artifactIds: [...resultRecord.artifactIds] as string[],
          ...(outputCount !== undefined ? { outputCount } : {}),
          ...(failedOutputCount !== undefined ? { failedOutputCount } : {}),
          ...(Array.isArray(resultRecord.warnings)
            ? { warnings: resultRecord.warnings.map(sanitizeImageTaskError) }
            : {}),
          ...(outputContractVersion === 1 ? { outputContractVersion } : {}),
        }
      : undefined

  return {
    id,
    type: record.type,
    status: record.status,
    ...(remoteTask ? { remoteTask } : {}),
    request,
    createdAt,
    updatedAt,
    ...(sanitizeImageParameterEvidence(record.parameterEvidence)
      ? { parameterEvidence: sanitizeImageParameterEvidence(record.parameterEvidence)! }
      : {}),
    ...(typeof record.startedAt === 'string' ? { startedAt: record.startedAt } : {}),
    ...(typeof record.finishedAt === 'string' ? { finishedAt: record.finishedAt } : {}),
    ...(result ? { result } : {}),
    ...(record.error !== undefined ? { error: sanitizeImageTaskError(record.error) } : {}),
  }
}

const sanitizeImageArtifactPromotion = (value: unknown): ImageArtifactPromotion | undefined => {
  const record = isRecord(value) ? value : undefined
  const contentHash = record && nonEmptyString(record.contentHash)
  const targetKey = record && nonEmptyString(record.targetKey)
  const updatedAt = record && nonEmptyString(record.updatedAt)
  if (
    !record ||
    !contentHash ||
    !targetKey ||
    (record.targetKind !== 'public_url' && record.targetKind !== 'seedance_asset') ||
    (record.status !== 'pending' &&
      record.status !== 'uploading' &&
      record.status !== 'processing' &&
      record.status !== 'ready' &&
      record.status !== 'failed') ||
    !updatedAt
  ) {
    return undefined
  }

  return {
    contentHash,
    targetKey,
    targetKind: record.targetKind,
    status: record.status,
    ...(typeof record.objectKey === 'string' ? { objectKey: record.objectKey } : {}),
    ...(typeof record.publicUrl === 'string' ? { publicUrl: record.publicUrl } : {}),
    ...(typeof record.seedanceAssetId === 'string' ? { seedanceAssetId: record.seedanceAssetId } : {}),
    ...(typeof record.error === 'string' ? { error: record.error } : {}),
    ...(typeof record.userMessage === 'string' ? { userMessage: record.userMessage } : {}),
    ...(typeof record.cleanupRequired === 'boolean' ? { cleanupRequired: record.cleanupRequired } : {}),
    updatedAt,
  }
}

export const sanitizeImageArtifact = (value: unknown): ImageArtifact | undefined => {
  const record = isRecord(value) ? value : undefined
  const id = record && nonEmptyString(record.id)
  const taskId = record && nonEmptyString(record.taskId)
  const outputId = record && nonEmptyString(record.outputId)
  const outputIndex = record && finiteNumber(record.outputIndex)
  const filePath = record && stringValue(record.filePath)
  const fileUrl = record && stringValue(record.fileUrl)
  const sizeBytes = record && finiteNumber(record.sizeBytes)
  const contentHash = record && nonEmptyString(record.contentHash)
  const contentIdentity = record && nonEmptyString(record.contentIdentity)
  const createdAt = record && nonEmptyString(record.createdAt)

  if (
    !record ||
    !id ||
    !taskId ||
    !outputId ||
    outputIndex === undefined ||
    filePath === undefined ||
    fileUrl === undefined ||
    (record.mimeType !== 'image/png' && record.mimeType !== 'image/jpeg' && record.mimeType !== 'image/webp') ||
    sizeBytes === undefined ||
    (record.source !== 'provider_url' && record.source !== 'provider_base64') ||
    !contentHash ||
    !contentIdentity ||
    !createdAt
  ) {
    return undefined
  }

  const promotions = Array.isArray(record.promotions)
    ? record.promotions
        .map(sanitizeImageArtifactPromotion)
        .filter((promotion): promotion is ImageArtifactPromotion => Boolean(promotion))
    : []
  const width = finiteNumber(record.width)
  const height = finiteNumber(record.height)
  let layer: ImageArtifact['layer']
  try { layer = record.layer === undefined ? undefined : sanitizeImageLayerMetadata(record.layer) } catch { return undefined }
  const revisedPrompt =
    typeof record.revisedPrompt === 'string' && record.revisedPrompt.length <= 32_768 ? record.revisedPrompt : undefined

  return {
    id,
    taskId,
    outputId,
    outputIndex,
    filePath,
    fileUrl,
    mimeType: record.mimeType,
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    sizeBytes,
    source: record.source,
    contentHash,
    contentIdentity,
    ...(revisedPrompt !== undefined ? { revisedPrompt } : {}),
    ...(layer ? { layer } : {}),
    promotions,
    createdAt,
  }
}

export const sanitizeImageTasks = (value: unknown): ImageTask[] =>
  deduplicateById(
    Array.isArray(value) ? value.map(sanitizeImageTask).filter((item): item is ImageTask => Boolean(item)) : [],
  )

export const sanitizeImageArtifacts = (value: unknown): ImageArtifact[] =>
  deduplicateById(
    Array.isArray(value) ? value.map(sanitizeImageArtifact).filter((item): item is ImageArtifact => Boolean(item)) : [],
  )

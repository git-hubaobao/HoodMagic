import { decodeImageGenerationMode } from '@hoodmagic/image-core'
import { ipcMain } from 'electron'

import {
  type CancelImageGenerationRequest,
  IMAGE_GENERATION_V2_IPC_CHANNELS,
  type ImageGenerationNodeViewRequest,
  type PinImageArtifactRequest,
  type ResumeImageAutoSelectionRequest,
  type RetryImageGenerationRequest,
} from '../../../../shared/ipc/imageGeneration'
import type { DurableImageArtifactBinding } from './ImageGenerationRequestPreparerSnapshot'
import type { ImageGenerationRuntime } from './ImageGenerationRuntime'

const record = (value: unknown, allowed: readonly string[], label: string): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object.`)
  const candidate = value as Record<string, unknown>
  if (Object.keys(candidate).some((key) => !allowed.includes(key))) throw new Error(`${label} has an unknown field.`)
  return candidate
}

const identifier = (value: unknown, label: string, maximum = 256): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new Error(`${label} is invalid.`)
  return value
}

const binding = (value: unknown, path: string): DurableImageArtifactBinding => {
  const discriminator = record(
    value,
    [
      'kind',
      'origin',
      'artifactId',
      'runId',
      'legacyArtifactId',
      'assetId',
      'inputId',
      'contentIdentity',
      'contentHash',
      'mimeType',
      'width',
      'height',
      'sizeBytes',
    ],
    path,
  )
  if (discriminator.kind === 'asset') {
    const candidate = record(value, ['kind', 'origin', 'assetId', 'contentIdentity', 'contentHash'], path)
    const contentHash = identifier(candidate.contentHash, `${path}.contentHash`, 64)
    if (
      (candidate.origin !== 'uploaded_asset' && candidate.origin !== 'legacy_static_asset') ||
      !/^[a-f0-9]{64}$/u.test(contentHash) ||
      candidate.contentIdentity !== `sha256:${contentHash}`
    ) {
      throw new Error(`${path} is invalid.`)
    }
    return Object.freeze({
      kind: 'asset',
      origin: candidate.origin,
      assetId: identifier(candidate.assetId, `${path}.assetId`),
      contentIdentity: `sha256:${contentHash}`,
      contentHash,
    })
  }
  if (discriminator.kind === 'legacy_artifact') {
    const candidate = record(value, ['kind', 'legacyArtifactId', 'contentIdentity', 'contentHash'], path)
    const contentHash = identifier(candidate.contentHash, `${path}.contentHash`, 64)
    if (!/^[a-f0-9]{64}$/.test(contentHash)) throw new Error(`${path}.contentHash is invalid.`)
    return Object.freeze({
      kind: 'legacy_artifact',
      legacyArtifactId: identifier(candidate.legacyArtifactId, `${path}.legacyArtifactId`),
      contentIdentity: identifier(candidate.contentIdentity, `${path}.contentIdentity`, 512),
      contentHash,
    })
  }
  if (discriminator.kind === 'managed_input') {
    const candidate = record(
      value,
      ['kind', 'inputId', 'contentIdentity', 'contentHash', 'mimeType', 'width', 'height', 'sizeBytes'],
      path,
    )
    const inputId = identifier(candidate.inputId, `${path}.inputId`, 64)
    const contentHash = identifier(candidate.contentHash, `${path}.contentHash`, 64)
    const mimeType = candidate.mimeType
    if (
      !/^[a-f0-9]{64}$/u.test(inputId) ||
      contentHash !== inputId ||
      candidate.contentIdentity !== `sha256:${inputId}` ||
      (mimeType !== 'image/png' && mimeType !== 'image/jpeg' && mimeType !== 'image/webp') ||
      !Number.isSafeInteger(candidate.width) ||
      (candidate.width as number) <= 0 ||
      !Number.isSafeInteger(candidate.height) ||
      (candidate.height as number) <= 0 ||
      !Number.isSafeInteger(candidate.sizeBytes) ||
      (candidate.sizeBytes as number) <= 0 ||
      (candidate.sizeBytes as number) > 50 * 1024 * 1024
    ) {
      throw new Error(`${path} is invalid.`)
    }
    return Object.freeze({
      kind: 'managed_input',
      inputId,
      contentHash,
      contentIdentity: `sha256:${inputId}`,
      mimeType,
      width: candidate.width as number,
      height: candidate.height as number,
      sizeBytes: candidate.sizeBytes as number,
    })
  }
  const candidate = record(value, ['kind', 'origin', 'artifactId', 'runId', 'contentIdentity', 'contentHash'], path)
  if (
    candidate.kind !== 'generation_artifact' ||
    (candidate.origin !== 'provider_generation' && candidate.origin !== 'transferred_generation')
  ) {
    throw new Error(`${path}.kind is invalid.`)
  }
  const contentHash = identifier(candidate.contentHash, `${path}.contentHash`, 64)
  if (!/^[a-f0-9]{64}$/.test(contentHash) || candidate.contentIdentity !== `sha256:${contentHash}`) {
    throw new Error(`${path}.contentHash is invalid.`)
  }
  return Object.freeze({
    kind: 'generation_artifact',
    origin: candidate.origin,
    artifactId: identifier(candidate.artifactId, `${path}.artifactId`),
    runId: identifier(candidate.runId, `${path}.runId`),
    contentIdentity: `sha256:${contentHash}`,
    contentHash,
  })
}

const selectionRevision = (value: unknown): number => {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new Error('Selection revision is invalid.')
  return value as number
}

const startRequest = (value: unknown): Parameters<ImageGenerationRuntime['start']>[0] => {
  const request = record(
    value,
    [
      'commandId',
      'workflowId',
      'nodeId',
      'expectedNodeRevision',
      'prompt',
      'mode',
      'providerProfileId',
      'modelConfigId',
      'size',
      'quality',
      'outputFormat',
      'count',
      'editSizeOverride',
    ],
    'Image generation command',
  )
  const quality = request.quality
  const outputFormat = request.outputFormat
  if (
    !Number.isSafeInteger(request.expectedNodeRevision) ||
    (request.expectedNodeRevision as number) < 0 ||
    typeof request.prompt !== 'string' ||
    (!request.prompt.trim() && (!request.mode || typeof request.mode !== 'object' || (request.mode as Record<string, unknown>).type !== 'image_to_image')) ||
    request.prompt.length > 100_000 ||
    (quality !== 'auto' && quality !== 'low' && quality !== 'medium' && quality !== 'high' && quality !== 'xhigh' && quality !== 'max') ||
    (outputFormat !== 'png' && outputFormat !== 'jpeg' && outputFormat !== 'webp') ||
    !Number.isSafeInteger(request.count) ||
    (request.count as number) < 1 ||
    (request.count as number) > 16
  )
    throw new Error('Image generation command is invalid.')
  return {
    commandId: identifier(request.commandId, 'commandId'),
    workflowId: identifier(request.workflowId, 'workflowId'),
    nodeId: identifier(request.nodeId, 'nodeId'),
    expectedNodeRevision: request.expectedNodeRevision as number,
    prompt: request.prompt,
    mode: decodeImageGenerationMode(request.mode, binding),
    providerProfileId: identifier(request.providerProfileId, 'providerProfileId'),
    modelConfigId: identifier(request.modelConfigId, 'modelConfigId'),
    size: identifier(request.size, 'size', 64),
    quality,
    outputFormat,
    count: request.count as number,
    ...(request.editSizeOverride === undefined
      ? {}
      : { editSizeOverride: identifier(request.editSizeOverride, 'editSizeOverride', 64) }),
  }
}

const identifiers = <T extends object>(value: unknown, keys: readonly (keyof T & string)[], label: string): T => {
  const candidate = record(value, keys, label)
  return Object.fromEntries(keys.map((key) => [key, identifier(candidate[key], key)])) as T
}

export const registerImageGenerationIpc = (runtime: ImageGenerationRuntime): void => {
  ipcMain.handle(IMAGE_GENERATION_V2_IPC_CHANNELS.start, (_event, value: unknown) => runtime.start(startRequest(value)))
  ipcMain.handle(IMAGE_GENERATION_V2_IPC_CHANNELS.retrySameSnapshot, (_event, value: unknown) => {
    const request = identifiers<RetryImageGenerationRequest>(value, ['commandId', 'sourceRunId'], 'Retry command')
    return runtime.retrySameSnapshot(request.sourceRunId, request.commandId)
  })
  ipcMain.handle(IMAGE_GENERATION_V2_IPC_CHANNELS.cancel, (_event, value: unknown) => {
    const request = identifiers<CancelImageGenerationRequest>(value, ['commandId', 'runId'], 'Cancel command')
    return runtime.cancel(request.runId, request.commandId)
  })
  ipcMain.handle(IMAGE_GENERATION_V2_IPC_CHANNELS.getNodeView, (_event, value: unknown) => {
    const request = identifiers<ImageGenerationNodeViewRequest>(value, ['workflowId', 'nodeId'], 'Image node query')
    return runtime.getNodeView(request.workflowId, request.nodeId)
  })
  ipcMain.handle(IMAGE_GENERATION_V2_IPC_CHANNELS.pinArtifact, (_event, value: unknown) => {
    const request = record(
      value,
      ['commandId', 'workflowId', 'nodeId', 'runId', 'artifactId', 'expectedSelectionRevision'],
      'Pin image artifact command',
    )
    return runtime.pinArtifact({
      commandId: identifier(request.commandId, 'commandId'),
      workflowId: identifier(request.workflowId, 'workflowId'),
      nodeId: identifier(request.nodeId, 'nodeId'),
      runId: identifier(request.runId, 'runId'),
      artifactId: identifier(request.artifactId, 'artifactId'),
      expectedSelectionRevision: selectionRevision(request.expectedSelectionRevision),
    } satisfies PinImageArtifactRequest)
  })
  ipcMain.handle(IMAGE_GENERATION_V2_IPC_CHANNELS.resumeAutoSelection, (_event, value: unknown) => {
    const request = record(
      value,
      ['commandId', 'workflowId', 'nodeId', 'expectedSelectionRevision'],
      'Resume image selection command',
    )
    return runtime.resumeAutoSelection({
      commandId: identifier(request.commandId, 'commandId'),
      workflowId: identifier(request.workflowId, 'workflowId'),
      nodeId: identifier(request.nodeId, 'nodeId'),
      expectedSelectionRevision: selectionRevision(request.expectedSelectionRevision),
    } satisfies ResumeImageAutoSelectionRequest)
  })
  ipcMain.handle(IMAGE_GENERATION_V2_IPC_CHANNELS.persistInput, (_event, value: unknown) => {
    const discriminator = record(value, ['kind', 'bytes', 'expectedMimeType', 'assetId'], 'Persist image input command')
    if (discriminator.kind === 'asset') {
      const request = record(value, ['kind', 'assetId'], 'Persist image asset input command')
      return runtime.persistInput({
        kind: 'asset',
        assetId: identifier(request.assetId, 'assetId'),
      })
    }
    const request = record(value, ['kind', 'bytes', 'expectedMimeType'], 'Persist image bytes input command')
    const expectedMimeType = request.expectedMimeType
    if (
      request.kind !== 'bytes' ||
      !(request.bytes instanceof ArrayBuffer) ||
      request.bytes.byteLength <= 0 ||
      request.bytes.byteLength > 50 * 1024 * 1024 ||
      (expectedMimeType !== 'image/png' && expectedMimeType !== 'image/jpeg' && expectedMimeType !== 'image/webp')
    ) {
      throw new Error('Persist image input command is invalid.')
    }
    return runtime.persistInput({
      kind: 'bytes',
      bytes: new Uint8Array(request.bytes),
      expectedMimeType,
    })
  })
}

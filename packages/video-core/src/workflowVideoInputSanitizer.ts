import { parseVideoOperationParameters, VIDEO_OPERATION_PARAMETER_KEYS } from './videoOperationParameters'
import type {
  VideoGenerationMode,
  VideoTaskRoutingSnapshot,
  VideoTokenEstimatePolicy,
  VideoTokenEstimateSnapshot,
} from './shared/types/videoGeneration'
import type { WorkflowInputReferenceSnapshot, WorkflowInputSnapshot } from './shared/types/workflow'
import * as workflowAudioReference from './workflowAudioReference'
import {
  hasExactKeys,
  hasOwn,
  isFiniteNumber,
  isNonBlankString,
  isRecord,
  isSafeIntegerAtLeast,
} from './workflowSanitizerPrimitives'
import { isVideoGenerationMode, isWorkflowReferenceSetCompatibleWithMode } from './workflowVideoGenerationMode'
import { isWorkflowImageReferenceRole } from './workflowVideoReference'

const sanitizeVideoInputReference = (value: unknown): WorkflowInputReferenceSnapshot | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  if (isRecord(value.source) && value.source.kind === 'image_node_run') {
    if (
      !hasExactKeys(value, ['nodeId', 'source', 'contentHash', 'order', 'mediaType', 'role']) ||
      !isNonBlankString(value.nodeId, 256) ||
      !hasExactKeys(value.source, ['kind', 'workflowId', 'runId', 'outputId', 'artifactId']) ||
      !isNonBlankString(value.source.workflowId, 256) ||
      !isNonBlankString(value.source.runId, 256) ||
      !isNonBlankString(value.source.outputId, 256) ||
      !isNonBlankString(value.source.artifactId, 256) ||
      typeof value.contentHash !== 'string' ||
      !/^[a-f0-9]{64}$/.test(value.contentHash) ||
      !isSafeIntegerAtLeast(value.order, 0) ||
      value.mediaType !== 'Image' ||
      !isWorkflowImageReferenceRole(value.role)
    )
      return undefined
    return {
      nodeId: value.nodeId,
      source: {
        kind: 'image_node_run',
        workflowId: value.source.workflowId,
        runId: value.source.runId,
        outputId: value.source.outputId,
        artifactId: value.source.artifactId,
      },
      contentHash: value.contentHash,
      order: value.order,
      mediaType: 'Image',
      role: value.role,
    }
  }
  if (hasOwn(value, 'assetId')) {
    if (
      !hasExactKeys(value, ['nodeId', 'assetId', 'contentIdentity', 'resolvedUrl', 'order'], ['mediaType', 'role']) ||
      !isNonBlankString(value.nodeId, 256) ||
      !isNonBlankString(value.assetId, 256) ||
      !isNonBlankString(value.contentIdentity) ||
      !isNonBlankString(value.resolvedUrl) ||
      !isSafeIntegerAtLeast(value.order, 0)
    ) {
      return undefined
    }
    const hasMediaType = hasOwn(value, 'mediaType')
    const hasRole = hasOwn(value, 'role')
    if (hasMediaType !== hasRole) {
      return undefined
    }
    const pair = hasMediaType
      ? { mediaType: value.mediaType, role: value.role }
      : { mediaType: 'Image', role: 'reference_image' }
    const validPair =
      (pair.mediaType === 'Image' && isWorkflowImageReferenceRole(pair.role)) ||
      (pair.mediaType === 'Video' && pair.role === 'reference_video') ||
      (pair.mediaType === 'Audio' && pair.role === 'reference_audio')
    if (!validPair) {
      return undefined
    }
    const common = {
      nodeId: value.nodeId,
      assetId: value.assetId,
      contentIdentity: value.contentIdentity,
      resolvedUrl: value.resolvedUrl,
      order: value.order,
    }
    if (pair.mediaType === 'Image' && isWorkflowImageReferenceRole(pair.role)) {
      return { ...common, mediaType: pair.mediaType, role: pair.role }
    }
    if (pair.mediaType === 'Video') {
      return { ...common, mediaType: pair.mediaType, role: 'reference_video' }
    }
    return { ...common, mediaType: 'Audio', role: 'reference_audio' }
  }
  if (isRecord(value.source) && value.source.kind === 'node_run' && value.mediaType === 'Audio')
    return workflowAudioReference.sanitizeWorkflowAudioRunInputReference(value)
  if (
    !hasExactKeys(value, ['nodeId', 'source', 'contentIdentity', 'resolvedUrl', 'order', 'mediaType', 'role']) ||
    !isNonBlankString(value.nodeId, 256) ||
    !isRecord(value.source) ||
    !hasExactKeys(value.source, ['kind', 'workflowId', 'runId']) ||
    value.source.kind !== 'node_run' ||
    !isNonBlankString(value.source.workflowId, 256) ||
    !isNonBlankString(value.source.runId, 256) ||
    !isNonBlankString(value.contentIdentity) ||
    !isNonBlankString(value.resolvedUrl) ||
    !isSafeIntegerAtLeast(value.order, 0) ||
    value.mediaType !== 'Video' ||
    value.role !== 'reference_video'
  ) {
    return undefined
  }
  return {
    nodeId: value.nodeId,
    source: { kind: 'node_run', workflowId: value.source.workflowId, runId: value.source.runId },
    contentIdentity: value.contentIdentity,
    resolvedUrl: value.resolvedUrl,
    order: value.order,
    mediaType: 'Video',
    role: 'reference_video',
  }
}

const sanitizeTokenEstimatePolicy = (value: unknown): VideoTokenEstimatePolicy | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      ['formulaVersion', 'denominator', 'supportedOutputSizes', 'minimumFloorRequiredWhenInputVideo', 'minimumFloors'],
      ['defaultFramesPerSecond', 'draft'],
    ) ||
    value.formulaVersion !== 'volcengine-video-token-v1' ||
    value.denominator !== 1024 ||
    !isRecord(value.supportedOutputSizes) ||
    Object.keys(value.supportedOutputSizes).length === 0 ||
    typeof value.minimumFloorRequiredWhenInputVideo !== 'boolean' ||
    !Array.isArray(value.minimumFloors) ||
    (hasOwn(value, 'defaultFramesPerSecond') &&
      (!isFiniteNumber(value.defaultFramesPerSecond) || value.defaultFramesPerSecond <= 0))
  )
    return undefined

  const supportedOutputSizes: VideoTokenEstimatePolicy['supportedOutputSizes'] = {}
  for (const [key, size] of Object.entries(value.supportedOutputSizes)) {
    if (
      !isNonBlankString(key, 256) ||
      !isRecord(size) ||
      !hasExactKeys(size, ['width', 'height']) ||
      !Number.isSafeInteger(size.width) ||
      !Number.isSafeInteger(size.height) ||
      (size.width as number) <= 0 ||
      (size.height as number) <= 0
    )
      return undefined
    supportedOutputSizes[key] = { width: size.width as number, height: size.height as number }
  }

  let draft: VideoTokenEstimatePolicy['draft']
  if (hasOwn(value, 'draft')) {
    if (
      !isRecord(value.draft) ||
      !hasExactKeys(value.draft, ['noAudioFactor', 'audioFactor']) ||
      value.draft.noAudioFactor !== 0.7 ||
      value.draft.audioFactor !== 0.6
    )
      return undefined
    draft = { noAudioFactor: 0.7, audioFactor: 0.6 }
  }

  const minimumFloors: VideoTokenEstimatePolicy['minimumFloors'] = []
  const floorKeys = new Set<string>()
  for (const floor of value.minimumFloors) {
    if (
      !isRecord(floor) ||
      !hasExactKeys(floor, ['sizeKey', 'outputDurationSeconds', 'tokens']) ||
      !isNonBlankString(floor.sizeKey, 256) ||
      !isFiniteNumber(floor.outputDurationSeconds) ||
      floor.outputDurationSeconds <= 0 ||
      !isFiniteNumber(floor.tokens) ||
      floor.tokens < 0
    )
      return undefined
    const floorKey = `${floor.sizeKey}\u0000${floor.outputDurationSeconds}`
    if (floorKeys.has(floorKey)) return undefined
    floorKeys.add(floorKey)
    minimumFloors.push({
      sizeKey: floor.sizeKey,
      outputDurationSeconds: floor.outputDurationSeconds,
      tokens: floor.tokens,
    })
  }

  return {
    formulaVersion: 'volcengine-video-token-v1',
    denominator: 1024,
    supportedOutputSizes,
    ...(hasOwn(value, 'defaultFramesPerSecond')
      ? { defaultFramesPerSecond: value.defaultFramesPerSecond as number }
      : {}),
    ...(draft ? { draft } : {}),
    minimumFloorRequiredWhenInputVideo: value.minimumFloorRequiredWhenInputVideo,
    minimumFloors,
  }
}

const sanitizeTokenEstimateSnapshot = (value: unknown): VideoTokenEstimateSnapshot | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      ['draftMode', 'minimumFloorRequired'],
      [
        'policy',
        'inputVideoDurationSeconds',
        'outputVideoDurationSeconds',
        'outputWidth',
        'outputHeight',
        'framesPerSecond',
        'minimumTokenFloor',
      ],
    ) ||
    !['off', 'no_audio', 'audio'].includes(value.draftMode as string) ||
    typeof value.minimumFloorRequired !== 'boolean'
  )
    return undefined

  const policy = hasOwn(value, 'policy') ? sanitizeTokenEstimatePolicy(value.policy) : undefined
  if (hasOwn(value, 'policy') && !policy) return undefined
  const nonNegativeKeys = ['inputVideoDurationSeconds', 'minimumTokenFloor'] as const
  const positiveKeys = ['outputVideoDurationSeconds', 'outputWidth', 'outputHeight', 'framesPerSecond'] as const
  if (
    nonNegativeKeys.some((key) => hasOwn(value, key) && (!isFiniteNumber(value[key]) || (value[key] as number) < 0)) ||
    positiveKeys.some((key) => hasOwn(value, key) && (!isFiniteNumber(value[key]) || (value[key] as number) <= 0)) ||
    hasOwn(value, 'outputWidth') !== hasOwn(value, 'outputHeight')
  )
    return undefined

  return {
    ...(policy ? { policy } : {}),
    draftMode: value.draftMode as VideoTokenEstimateSnapshot['draftMode'],
    ...(hasOwn(value, 'inputVideoDurationSeconds')
      ? { inputVideoDurationSeconds: value.inputVideoDurationSeconds as number }
      : {}),
    ...(hasOwn(value, 'outputVideoDurationSeconds')
      ? { outputVideoDurationSeconds: value.outputVideoDurationSeconds as number }
      : {}),
    ...(hasOwn(value, 'outputWidth') ? { outputWidth: value.outputWidth as number } : {}),
    ...(hasOwn(value, 'outputHeight') ? { outputHeight: value.outputHeight as number } : {}),
    ...(hasOwn(value, 'framesPerSecond') ? { framesPerSecond: value.framesPerSecond as number } : {}),
    minimumFloorRequired: value.minimumFloorRequired,
    ...(hasOwn(value, 'minimumTokenFloor') ? { minimumTokenFloor: value.minimumTokenFloor as number } : {}),
  }
}

export const cloneTokenEstimateSnapshot = (value: VideoTokenEstimateSnapshot): VideoTokenEstimateSnapshot => {
  const snapshot = sanitizeTokenEstimateSnapshot(value)
  if (!snapshot) throw new TypeError('Video Token estimate snapshot is invalid.')
  return snapshot
}

export const sanitizeVideoTaskRoutingSnapshot = (value: unknown): VideoTaskRoutingSnapshot | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['providerProfileId', 'providerBaseUrl', 'protocol', 'upstreamModel', 'legacyProvider']) ||
    !isNonBlankString(value.providerProfileId, 256) ||
    !isNonBlankString(value.providerBaseUrl, 2_048) ||
    value.protocol !== 'volcengine-seedance' ||
    !isNonBlankString(value.upstreamModel, 512) ||
    (value.legacyProvider !== 'hoodmagic' && value.legacyProvider !== 'volcengine')
  )
    return undefined
  return {
    providerProfileId: value.providerProfileId,
    providerBaseUrl: value.providerBaseUrl,
    protocol: value.protocol,
    upstreamModel: value.upstreamModel,
    legacyProvider: value.legacyProvider,
  }
}

export const sanitizeVideoInputSnapshot = (value: unknown): WorkflowInputSnapshot | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      [
        'promptNodeId',
        'prompt',
        'references',
        'provider',
        'providerProfileFingerprint',
        'model',
        'resolution',
        'ratio',
        'duration',
        'generateAudio',
        'enableWebSearch',
        'watermark',
        'returnLastFrame',
      ],
      ['tokenEstimateSnapshot', 'modelConfigId', 'routingSnapshot', 'generationMode', ...VIDEO_OPERATION_PARAMETER_KEYS],
    ) ||
    !isNonBlankString(value.promptNodeId, 256) ||
    typeof value.prompt !== 'string' ||
    !Array.isArray(value.references) ||
    (value.provider !== 'hoodmagic' && value.provider !== 'volcengine' && value.provider !== 'minimax' && value.provider !== 'bailian') ||
    typeof value.providerProfileFingerprint !== 'string' ||
    !isNonBlankString(value.model, 500) ||
    !parseVideoOperationParameters(value) ||
    (hasOwn(value, 'generationMode') && !isVideoGenerationMode(value.generationMode)) ||
    (hasOwn(value, 'modelConfigId') && !isNonBlankString(value.modelConfigId, 256)) ||
    !['480p', '720p', '768p', '1080p', '2k', '4k'].includes(value.resolution as string) ||
    !['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(value.ratio as string) ||
    !isSafeIntegerAtLeast(value.duration, -1) ||
    typeof value.generateAudio !== 'boolean' ||
    typeof value.enableWebSearch !== 'boolean' ||
    typeof value.watermark !== 'boolean' ||
    typeof value.returnLastFrame !== 'boolean'
  ) {
    return undefined
  }
  const references: WorkflowInputReferenceSnapshot[] = []
  for (const candidate of value.references) {
    const reference = sanitizeVideoInputReference(candidate)
    if (!reference) {
      return undefined
    }
    references.push(reference)
  }
  if (
    hasOwn(value, 'generationMode') &&
    !isWorkflowReferenceSetCompatibleWithMode(value.generationMode as VideoGenerationMode, references, value.model)
  ) {
    return undefined
  }
  const tokenEstimateSnapshot = hasOwn(value, 'tokenEstimateSnapshot')
    ? sanitizeTokenEstimateSnapshot(value.tokenEstimateSnapshot)
    : undefined
  if (hasOwn(value, 'tokenEstimateSnapshot') && !tokenEstimateSnapshot) {
    return undefined
  }
  const routingSnapshot = hasOwn(value, 'routingSnapshot')
    ? sanitizeVideoTaskRoutingSnapshot(value.routingSnapshot)
    : undefined
  if (hasOwn(value, 'routingSnapshot') && !routingSnapshot) return undefined
  return {
    promptNodeId: value.promptNodeId,
    prompt: value.prompt,
    references,
    provider: value.provider,
    providerProfileFingerprint: value.providerProfileFingerprint,
    model: value.model,
    ...parseVideoOperationParameters(value),
    ...(hasOwn(value, 'generationMode') ? { generationMode: value.generationMode as VideoGenerationMode } : {}),
    ...(hasOwn(value, 'modelConfigId') ? { modelConfigId: value.modelConfigId as string } : {}),
    ...(routingSnapshot ? { routingSnapshot } : {}),
    resolution: value.resolution as WorkflowInputSnapshot['resolution'],
    ratio: value.ratio as WorkflowInputSnapshot['ratio'],
    duration: value.duration,
    generateAudio: value.generateAudio,
    enableWebSearch: value.enableWebSearch,
    watermark: value.watermark,
    returnLastFrame: value.returnLastFrame,
    ...(tokenEstimateSnapshot ? { tokenEstimateSnapshot } : {}),
  }
}

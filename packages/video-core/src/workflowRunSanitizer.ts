import type { VideoContentItem, VideoGenerationMode, VideoGenerationRequest } from './shared/types/videoGeneration'
import type { WorkflowNodeRun, WorkflowNodeRunStatus, WorkflowVideoNodeRun } from './shared/types/workflow'
import { classifyWorkflowImageNodeRun } from './workflowImageRunSanitizer'
import { workflowNodeRunStatuses } from './workflowRunStatus'
import {
  hasExactKeys,
  hasOwn,
  isBoundedString,
  isFiniteNumber,
  isNonBlankString,
  isRecord,
  isSafeIntegerAtLeast,
  sanitizeVideoRunOutput,
} from './workflowSanitizerPrimitives'
import { isVideoContentCompatibleWithMode } from './workflowVideoGenerationMode'
import { sanitizeVideoInputSnapshot } from './workflowVideoInputSanitizer'

const sanitizeVideoContentItem = (value: unknown): VideoContentItem | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  if (value.type === 'text') {
    return hasExactKeys(value, ['type', 'text']) && typeof value.text === 'string'
      ? { type: 'text', text: value.text }
      : undefined
  }
  const optionalKeys = ['role', 'assetType', 'name'] as const
  if (value.type === 'image_url') {
    if (
      !hasExactKeys(value, ['type', 'image_url'], optionalKeys) ||
      !isRecord(value.image_url) ||
      !hasExactKeys(value.image_url, ['url']) ||
      !isNonBlankString(value.image_url.url) ||
      (hasOwn(value, 'role') && !['first_frame', 'last_frame', 'reference_image'].includes(value.role as string)) ||
      (hasOwn(value, 'assetType') && value.assetType !== 'Image') ||
      (hasOwn(value, 'name') && typeof value.name !== 'string')
    ) {
      return undefined
    }
    return {
      type: 'image_url',
      image_url: { url: value.image_url.url },
      ...(hasOwn(value, 'role') ? { role: value.role as 'first_frame' | 'last_frame' | 'reference_image' } : {}),
      ...(hasOwn(value, 'assetType') ? { assetType: 'Image' as const } : {}),
      ...(hasOwn(value, 'name') ? { name: value.name as string } : {}),
    }
  }
  if (value.type === 'video_url') {
    if (
      !hasExactKeys(value, ['type', 'video_url', 'role'], ['assetType', 'name']) ||
      !isRecord(value.video_url) ||
      !hasExactKeys(value.video_url, ['url']) ||
      !isNonBlankString(value.video_url.url) ||
      value.role !== 'reference_video' ||
      (hasOwn(value, 'assetType') && value.assetType !== 'Video') ||
      (hasOwn(value, 'name') && typeof value.name !== 'string')
    ) {
      return undefined
    }
    return {
      type: 'video_url',
      video_url: { url: value.video_url.url },
      role: 'reference_video',
      ...(hasOwn(value, 'assetType') ? { assetType: 'Video' as const } : {}),
      ...(hasOwn(value, 'name') ? { name: value.name as string } : {}),
    }
  }
  if (value.type === 'audio_url') {
    if (
      !hasExactKeys(value, ['type', 'audio_url', 'role'], ['assetType', 'name']) ||
      !isRecord(value.audio_url) ||
      !hasExactKeys(value.audio_url, ['url']) ||
      !isNonBlankString(value.audio_url.url) ||
      value.role !== 'reference_audio' ||
      (hasOwn(value, 'assetType') && value.assetType !== 'Audio') ||
      (hasOwn(value, 'name') && typeof value.name !== 'string')
    ) {
      return undefined
    }
    return {
      type: 'audio_url',
      audio_url: { url: value.audio_url.url },
      role: 'reference_audio',
      ...(hasOwn(value, 'assetType') ? { assetType: 'Audio' as const } : {}),
      ...(hasOwn(value, 'name') ? { name: value.name as string } : {}),
    }
  }
  return undefined
}

const sanitizeVideoRequest = (value: unknown): VideoGenerationRequest | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      ['provider', 'model', 'prompt', 'mode', 'content', 'resolution', 'ratio', 'duration', 'generateAudio'],
      ['conversationId', 'modelConfigId', 'seed', 'watermark', 'returnLastFrame', 'tools', 'callbackUrl'],
    ) ||
    (value.provider !== 'hoodmagic' && value.provider !== 'volcengine' && value.provider !== 'minimax' && value.provider !== 'bailian') ||
    !isNonBlankString(value.model, 500) ||
    (hasOwn(value, 'modelConfigId') && !isNonBlankString(value.modelConfigId, 256)) ||
    typeof value.prompt !== 'string' ||
    !['text_only', 'first_frame', 'first_last_frame', 'reference'].includes(value.mode as string) ||
    !Array.isArray(value.content) ||
    !['480p', '720p', '768p', '1080p', '2k', '4k'].includes(value.resolution as string) ||
    !['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'].includes(value.ratio as string) ||
    !isSafeIntegerAtLeast(value.duration, -1) ||
    typeof value.generateAudio !== 'boolean' ||
    (hasOwn(value, 'conversationId') && typeof value.conversationId !== 'string') ||
    (hasOwn(value, 'seed') && !isFiniteNumber(value.seed)) ||
    (hasOwn(value, 'watermark') && typeof value.watermark !== 'boolean') ||
    (hasOwn(value, 'returnLastFrame') && typeof value.returnLastFrame !== 'boolean') ||
    (hasOwn(value, 'callbackUrl') && !isBoundedString(value.callbackUrl))
  ) {
    return undefined
  }
  const content: VideoContentItem[] = []
  for (const candidate of value.content) {
    const item = sanitizeVideoContentItem(candidate)
    if (!item) {
      return undefined
    }
    content.push(item)
  }
  if (!isVideoContentCompatibleWithMode(value.mode as VideoGenerationMode, content, value.model as string)) {
    return undefined
  }
  let tools: Array<{ type: 'web_search' }> | undefined
  if (hasOwn(value, 'tools')) {
    if (!Array.isArray(value.tools)) {
      return undefined
    }
    tools = []
    for (const tool of value.tools) {
      if (!isRecord(tool) || !hasExactKeys(tool, ['type']) || tool.type !== 'web_search') {
        return undefined
      }
      tools.push({ type: 'web_search' })
    }
  }
  return {
    provider: value.provider,
    ...(hasOwn(value, 'conversationId') ? { conversationId: value.conversationId as string } : {}),
    model: value.model,
    ...(hasOwn(value, 'modelConfigId') ? { modelConfigId: value.modelConfigId as string } : {}),
    prompt: value.prompt,
    mode: value.mode as VideoGenerationRequest['mode'],
    content,
    resolution: value.resolution as VideoGenerationRequest['resolution'],
    ratio: value.ratio as VideoGenerationRequest['ratio'],
    duration: value.duration,
    generateAudio: value.generateAudio,
    ...(hasOwn(value, 'seed') ? { seed: value.seed as number } : {}),
    ...(hasOwn(value, 'watermark') ? { watermark: value.watermark as boolean } : {}),
    ...(hasOwn(value, 'returnLastFrame') ? { returnLastFrame: value.returnLastFrame as boolean } : {}),
    ...(tools !== undefined ? { tools } : {}),
    ...(hasOwn(value, 'callbackUrl') ? { callbackUrl: value.callbackUrl as string } : {}),
  }
}

const sanitizeVideoNodeRun = (value: Record<string, unknown>): WorkflowVideoNodeRun | undefined => {
  if (
    !hasExactKeys(
      value,
      [
        'id',
        'commandId',
        'workflowId',
        'nodeId',
        'status',
        'inputSnapshot',
        'inputFingerprint',
        'request',
        'createdAt',
        'updatedAt',
      ],
      ['mediaKind', 'taskId', 'output', 'error', 'completedAt', 'legacySourceFingerprint', 'submissionSequence'],
    ) ||
    (hasOwn(value, 'mediaKind') && value.mediaKind !== 'video') ||
    !isNonBlankString(value.id, 256) ||
    !isNonBlankString(value.commandId, 256) ||
    !isNonBlankString(value.workflowId, 256) ||
    !isNonBlankString(value.nodeId, 256) ||
    !workflowNodeRunStatuses.has(value.status as WorkflowNodeRunStatus) ||
    (hasOwn(value, 'submissionSequence') && !isSafeIntegerAtLeast(value.submissionSequence, 0)) ||
    !isNonBlankString(value.inputFingerprint) ||
    !isNonBlankString(value.createdAt, 128) ||
    !isNonBlankString(value.updatedAt, 128) ||
    (hasOwn(value, 'taskId') && !isNonBlankString(value.taskId, 256)) ||
    (hasOwn(value, 'legacySourceFingerprint') && !isNonBlankString(value.legacySourceFingerprint)) ||
    (hasOwn(value, 'completedAt') && !isNonBlankString(value.completedAt, 128))
  ) {
    return undefined
  }
  const inputSnapshot = sanitizeVideoInputSnapshot(value.inputSnapshot)
  const request = sanitizeVideoRequest(value.request)
  if (!inputSnapshot || !request) {
    return undefined
  }
  const output = hasOwn(value, 'output') ? sanitizeVideoRunOutput(value.output) : undefined
  if (hasOwn(value, 'output') && !output) {
    return undefined
  }
  let error: WorkflowVideoNodeRun['error']
  if (hasOwn(value, 'error')) {
    if (
      !isRecord(value.error) ||
      !hasExactKeys(value.error, ['message'], ['code', 'type']) ||
      !isBoundedString(value.error.message) ||
      (hasOwn(value.error, 'code') && !isBoundedString(value.error.code, 256)) ||
      (hasOwn(value.error, 'type') && !isBoundedString(value.error.type, 256))
    ) {
      return undefined
    }
    error = {
      ...(hasOwn(value.error, 'code') ? { code: value.error.code as string } : {}),
      message: value.error.message,
      ...(hasOwn(value.error, 'type') ? { type: value.error.type as string } : {}),
    }
  }
  return {
    ...(hasOwn(value, 'mediaKind') ? { mediaKind: 'video' as const } : {}),
    id: value.id,
    commandId: value.commandId,
    workflowId: value.workflowId,
    nodeId: value.nodeId,
    status: value.status as WorkflowNodeRunStatus,
    ...(hasOwn(value, 'submissionSequence') ? { submissionSequence: value.submissionSequence as number } : {}),
    inputSnapshot,
    inputFingerprint: value.inputFingerprint,
    ...(hasOwn(value, 'legacySourceFingerprint')
      ? { legacySourceFingerprint: value.legacySourceFingerprint as string }
      : {}),
    request,
    ...(hasOwn(value, 'taskId') ? { taskId: value.taskId as string } : {}),
    ...(output !== undefined ? { output } : {}),
    ...(error !== undefined ? { error } : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
    ...(hasOwn(value, 'completedAt') ? { completedAt: value.completedAt as string } : {}),
  }
}

export const sanitizeWorkflowNodeRun = (value: unknown): WorkflowNodeRun | undefined => {
  if (!isRecord(value)) {
    return undefined
  }
  if (value.mediaKind === 'image') {
    const classified = classifyWorkflowImageNodeRun(value)
    return 'run' in classified ? classified.run : undefined
  }
  return sanitizeVideoNodeRun(value)
}

export const workflowRunMediaKind = (run: WorkflowNodeRun): 'image' | 'video' =>
  run.mediaKind === 'image' ? 'image' : 'video'

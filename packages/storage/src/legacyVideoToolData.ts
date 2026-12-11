import { parseVideoOperationParameters, sanitizeVideoTaskAcceptedRecipe } from '@hoodmagic/video-core'
import type {
  LocalAssetCache,
  PendingProjectCleanup,
  VideoConversation,
  VideoProject,
  VideoToolSettings,
} from './schema/types'

export type LegacyVideoToolDataV1 = {
  version: 1
  settings: VideoToolSettings
  projects: VideoProject[]
  conversations: VideoConversation[]
  activeProjectId?: string
  activeConversationId?: string
  tasks: import('@hoodmagic/video-core').VideoTask[]
  assetCache: LocalAssetCache
  pendingProjectCleanups?: PendingProjectCleanup[]
}

type UnknownRecord = Record<string, unknown>
type ValuePredicate = (value: unknown) => boolean

const isRecord = (value: unknown): value is UnknownRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

const isString = (value: unknown): value is string => typeof value === 'string'
const isNonEmptyString = (value: unknown): value is string => isString(value) && value.trim().length > 0
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(isString)
const isOptional = (record: UnknownRecord, key: string, predicate: ValuePredicate): boolean =>
  record[key] === undefined || predicate(record[key])

const isProvider = (value: unknown): boolean => value === 'hoodmagic' || value === 'volcengine' || value === 'minimax' || value === 'bailian'
const isResolution = (value: unknown): boolean => value === '480p' || value === '720p' || value === '1080p'
const isRatio = (value: unknown): boolean =>
  value === 'adaptive' ||
  value === '16:9' ||
  value === '9:16' ||
  value === '1:1' ||
  value === '4:3' ||
  value === '3:4' ||
  value === '21:9'

const isVideoModelConfig = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  return (
    isNonEmptyString(value.id) &&
    isOptional(value, 'label', isString) &&
    (value.provider === 'hoodmagic' || value.provider === 'volcengine' || value.provider === 'both') &&
    isBoolean(value.supports1080p) &&
    isBoolean(value.supportsWebSearch) &&
    isBoolean(value.supportsReturnLastFrame) &&
    isFiniteNumber(value.durationMin) &&
    isFiniteNumber(value.durationMax) &&
    isBoolean(value.allowSmartDuration)
  )
}

const isProviderConfig = (value: unknown, provider: 'hoodmagic' | 'volcengine'): boolean => {
  if (!isRecord(value)) {
    return false
  }
  return (
    value.provider === provider &&
    isString(value.baseUrl) &&
    isString(value.apiKey) &&
    isNonEmptyString(value.defaultModel) &&
    isResolution(value.defaultResolution) &&
    isRatio(value.defaultRatio) &&
    isFiniteNumber(value.defaultDuration) &&
    isBoolean(value.generateAudio) &&
    isBoolean(value.enableWebSearch) &&
    isOptional(value, 'downloadDirectory', isString) &&
    Array.isArray(value.models) &&
    value.models.every(isVideoModelConfig)
  )
}

const objectStorageOptionalStrings = [
  'accessKeyId',
  'accessKeySecret',
  'secretId',
  'secretKey',
  'securityToken',
  'stsToken',
  'stsEndpointUrl',
  'stsRequestHeaders',
  'endpoint',
  'keyPrefix',
  'publicDomain',
] as const

const isObjectStorageConfig = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  return (
    isBoolean(value.enabled) &&
    (value.vendor === 'aliyun-oss' || value.vendor === 'volcengine-tos' || value.vendor === 'tencent-cos') &&
    (value.authMode === 'long_term_key' || value.authMode === 'sts') &&
    objectStorageOptionalStrings.every((key) => isOptional(value, key, isString)) &&
    isFiniteNumber(value.credentialRefreshBeforeExpireSeconds) &&
    isString(value.region) &&
    isString(value.bucket) &&
    isBoolean(value.generatePublicUrl) &&
    isBoolean(value.autoCreateSeedanceAsset) &&
    isBoolean(value.autoPollAssetActive)
  )
}

const isVideoToolSettings = (value: unknown): boolean => {
  if (!isRecord(value) || !isRecord(value.providers)) {
    return false
  }
  return (
    (value.appearanceTheme === 'dark' || value.appearanceTheme === 'light') &&
    (value.interfaceLanguage === 'zh' || value.interfaceLanguage === 'en') &&
    isProvider(value.activeProvider) &&
    isProviderConfig(value.providers.hoodmagic, 'hoodmagic') &&
    isProviderConfig(value.providers.volcengine, 'volcengine') &&
    isObjectStorageConfig(value.objectStorage) &&
    isOptional(value, 'downloadDirectory', isString)
  )
}

const isVideoProject = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.name) &&
    isString(value.createdAt) &&
    isString(value.updatedAt) &&
    isFiniteNumber(value.sortOrder)
  )
}

const isVideoConversation = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.title) &&
    isString(value.createdAt) &&
    isString(value.updatedAt) &&
    isFiniteNumber(value.sortOrder) &&
    isOptional(value, 'projectId', isString) &&
    isOptional(value, 'lastMessageAt', isString) &&
    isStringArray(value.taskIds)
  )
}

const isTaskOrigin = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  if (value.kind === 'quick_generate') {
    return isOptional(value, 'conversationId', isString)
  }
  return (
    value.kind === 'workflow' &&
    isNonEmptyString(value.projectId) &&
    isNonEmptyString(value.workflowId) &&
    isNonEmptyString(value.nodeId) &&
    isNonEmptyString(value.runId)
  )
}

const isVideoContentItem = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  if (value.type === 'text') {
    return isString(value.text)
  }
  if (value.type === 'image_url') {
    return (
      isRecord(value.image_url) &&
      isString(value.image_url.url) &&
      isOptional(
        value,
        'role',
        (role) => role === 'first_frame' || role === 'last_frame' || role === 'reference_image',
      ) &&
      isOptional(value, 'assetType', (assetType) => assetType === 'Image') &&
      isOptional(value, 'name', isString)
    )
  }
  if (value.type === 'video_url') {
    return (
      isRecord(value.video_url) &&
      isString(value.video_url.url) &&
      value.role === 'reference_video' &&
      isOptional(value, 'assetType', (assetType) => assetType === 'Video') &&
      isOptional(value, 'name', isString)
    )
  }
  return (
    value.type === 'audio_url' &&
    isRecord(value.audio_url) &&
    isString(value.audio_url.url) &&
    value.role === 'reference_audio' &&
    isOptional(value, 'assetType', (assetType) => assetType === 'Audio') &&
    isOptional(value, 'name', isString)
  )
}

const isVideoGenerationRequest = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  return (
    isProvider(value.provider) &&
    isOptional(value, 'conversationId', isString) &&
    isNonEmptyString(value.model) &&
    isString(value.prompt) &&
    (value.mode === 'text_only' ||
      value.mode === 'first_frame' ||
      value.mode === 'first_last_frame' ||
      value.mode === 'last_frame' || value.mode === 'edit' || value.mode === 'extend' ||
      value.mode === 'reference') &&
    Array.isArray(value.content) &&
    value.content.every(isVideoContentItem) &&
    isResolution(value.resolution) &&
    isRatio(value.ratio) &&
    isFiniteNumber(value.duration) &&
    isBoolean(value.generateAudio) &&
    isOptional(value, 'seed', isFiniteNumber) &&
    isOptional(value, 'watermark', isBoolean) &&
    isOptional(value, 'returnLastFrame', isBoolean) &&
    isOptional(value, 'outputFormat', (format) => format === 'mp4' || format === 'mov') &&
    isOptional(value, 'extendDirection', (direction) => direction === 'forward' || direction === 'backward') &&
    isOptional(value, 'primarySource', (source) => isRecord(source) && (
      (source.kind === 'asset' && isNonEmptyString(source.assetId)) ||
      (source.kind === 'video_task' && isNonEmptyString(source.taskId)) ||
      (source.kind === 'generation_artifact' && isNonEmptyString(source.artifactId) && isNonEmptyString(source.runId))
    )) &&
    Boolean(parseVideoOperationParameters(value)) &&
    isOptional(value, 'editRange', (range) => isRecord(range) && isFiniteNumber(range.startSeconds) && isFiniteNumber(range.endSeconds) && Number(range.startSeconds) >= 0 && Number(range.endSeconds) > Number(range.startSeconds)) &&
    isOptional(
      value,
      'tools',
      (tools) => Array.isArray(tools) && tools.every((tool) => isRecord(tool) && tool.type === 'web_search'),
    ) &&
    isOptional(value, 'callbackUrl', isString)
  )
}

const taskStatuses = new Set(['queued', 'running', 'succeeded', 'failed', 'cancelled', 'expired', 'unknown'])
const taskModes = new Set(['text_only', 'first_frame', 'last_frame', 'first_last_frame', 'reference', 'edit', 'extend'])

const isTaskUsage = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  return (
    isOptional(value, 'totalTokens', isFiniteNumber) &&
    isOptional(value, 'completionTokens', isFiniteNumber) &&
    isOptional(
      value,
      'toolUsage',
      (toolUsage) => isRecord(toolUsage) && isOptional(toolUsage, 'webSearch', isFiniteNumber),
    )
  )
}

const isTaskError = (value: unknown): boolean =>
  isRecord(value) &&
  isString(value.message) &&
  isOptional(value, 'code', isString) &&
  isOptional(value, 'type', isString)

const isVideoTask = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  return (
    isNonEmptyString(value.id) &&
    isOptional(value, 'hidden', isBoolean) &&
    isOptional(value, 'conversationId', isString) &&
    isOptional(value, 'origin', isTaskOrigin) &&
    isProvider(value.provider) &&
    isOptional(value, 'providerTaskId', isString) &&
    taskStatuses.has(value.status as string) &&
    isOptional(value, 'rawStatus', isString) &&
    isNonEmptyString(value.model) &&
    isOptional(value, 'prompt', isString) &&
    isOptional(value, 'mode', (mode) => taskModes.has(mode as string)) &&
    isOptional(value, 'request', isVideoGenerationRequest) &&
    isOptional(value, 'acceptedRecipe', item => Boolean(sanitizeVideoTaskAcceptedRecipe(item))) &&
    isOptional(value, 'progress', isString) &&
    isOptional(value, 'videoUrl', isString) &&
    isOptional(value, 'lastFrameUrl', isString) &&
    isOptional(value, 'usage', isTaskUsage) &&
    isOptional(value, 'error', isTaskError) &&
    isString(value.createdAt) &&
    isString(value.updatedAt) &&
    isOptional(value, 'completedAt', isString) &&
    isOptional(value, 'localFilePath', isString) &&
    isOptional(value, 'localFileUrl', isString)
  )
}

const isAssetGroup = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  return (
    isFiniteNumber(value.id) &&
    isNonEmptyString(value.name) &&
    isOptional(value, 'groupName', isString) &&
    isOptional(value, 'isDefault', isBoolean) &&
    isOptional(value, 'assetCount', isFiniteNumber)
  )
}

const assetOptionalStrings = [
  'url',
  'createdAt',
  'updatedAt',
  'error',
  'localFilePath',
  'fileName',
  'mimeType',
  'importedAt',
] as const

const isAssetItem = (value: unknown): boolean => {
  if (!isRecord(value)) {
    return false
  }
  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.name) &&
    isString(value.assetUrl) &&
    (value.assetType === 'Image' || value.assetType === 'Video' || value.assetType === 'Audio') &&
    (value.status === 'Processing' ||
      value.status === 'Active' ||
      value.status === 'Failed' ||
      value.status === 'Unknown') &&
    assetOptionalStrings.every((key) => isOptional(value, key, isString)) &&
    isOptional(value, 'groupId', isFiniteNumber) &&
    isOptional(value, 'sourceType', (sourceType) => sourceType === 'remote' || sourceType === 'local_file') &&
    isOptional(value, 'sizeBytes', isFiniteNumber)
  )
}

const isAssetCache = (value: unknown): boolean =>
  isRecord(value) &&
  Array.isArray(value.groups) &&
  value.groups.every(isAssetGroup) &&
  Array.isArray(value.items) &&
  value.items.every(isAssetItem) &&
  isOptional(value, 'updatedAt', isString)

const isPendingProjectCleanup = (value: unknown): boolean =>
  isRecord(value) &&
  isNonEmptyString(value.projectId) &&
  isString(value.requestedAt) &&
  !Number.isNaN(Date.parse(value.requestedAt))

const isLegacyVideoToolDataV1 = (value: unknown): value is LegacyVideoToolDataV1 =>
  isRecord(value) &&
  value.version === 1 &&
  isVideoToolSettings(value.settings) &&
  Array.isArray(value.projects) &&
  value.projects.every(isVideoProject) &&
  Array.isArray(value.conversations) &&
  value.conversations.every(isVideoConversation) &&
  isOptional(value, 'activeProjectId', isString) &&
  isOptional(value, 'activeConversationId', isString) &&
  Array.isArray(value.tasks) &&
  value.tasks.every(isVideoTask) &&
  isAssetCache(value.assetCache) &&
  isOptional(
    value,
    'pendingProjectCleanups',
    (cleanups) => Array.isArray(cleanups) && cleanups.every(isPendingProjectCleanup),
  )

export const parseLegacyVideoToolDataV1 = (value: unknown): LegacyVideoToolDataV1 => {
  if (!isLegacyVideoToolDataV1(value)) {
    throw new TypeError('Value is not a complete legacy VideoToolData version-1 document.')
  }
  return value
}

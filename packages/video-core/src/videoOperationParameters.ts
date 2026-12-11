import { parseKlingVideoParameters } from './klingVideoParameters'
import type { VideoGenerationRequest } from './shared/types/videoGeneration'
import type { VideoOperationParameters } from './shared/types/videoGenerationPrimitives'
import { parseVideoAnnotationPrompt } from './videoAnnotationPrompt'
import { getVideoModelInputRules } from './videoModelRules'
import { parseProviderResourceReferences, parseBailianVideoParameters } from './videoServiceOperationParameters'
export type { ProviderResourceReference, OfficialRegistrationReference, OfficialAssetReference } from './shared/types/videoGenerationPrimitives'

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const id = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 256
export const parseVideoOperationParameters = (value: Record<string, unknown>): VideoOperationParameters | undefined => {
  const result: VideoOperationParameters = {}
  if (value.officialRegistrations !== undefined) {
    if (!Array.isArray(value.officialRegistrations) || value.officialRegistrations.length > 14) return undefined
    const seen = new Set<string>()
    for (const ref of value.officialRegistrations) {
      if (!record(ref) || Object.keys(ref).some(key => !['kind','registrationId','mediaKind','role'].includes(key)) ||
        ref.kind !== 'official_registration' || !id(ref.registrationId) || seen.has(ref.registrationId) ||
        !['image','video','audio'].includes(String(ref.mediaKind)) || ref.role !== `reference_${ref.mediaKind}`) return undefined
      seen.add(ref.registrationId)
    }
    result.officialRegistrations = structuredClone(value.officialRegistrations) as NonNullable<VideoOperationParameters['officialRegistrations']>
  }
  if (value.minimax !== undefined) {
    if (!value.minimax || typeof value.minimax !== 'object' || Array.isArray(value.minimax)) return undefined
    const minimax = value.minimax as Record<string, unknown>
    if (Object.keys(minimax).some(key => key !== 'promptExpansionMode' && key !== 'videoAgent') ||
      (minimax.promptExpansionMode !== undefined && (typeof minimax.promptExpansionMode !== 'string' || !['disabled','balanced','quality'].includes(minimax.promptExpansionMode)))) return undefined
    if (minimax.videoAgent !== undefined && (!record(minimax.videoAgent) || Object.keys(minimax.videoAgent).length !== 1 || typeof minimax.videoAgent.templateId !== 'string' || !/^\d{1,32}$/u.test(minimax.videoAgent.templateId))) return undefined
    result.minimax = structuredClone(minimax) as NonNullable<VideoOperationParameters['minimax']>
  }
  if (value.kling !== undefined) {
    const kling = parseKlingVideoParameters(value.kling)
    if (!kling) return undefined
    result.kling = kling
  }
  if (value.providerResources !== undefined) {
    const resources = parseProviderResourceReferences(value.providerResources)
    if (!resources) return undefined
    result.providerResources = resources
  }
  if (value.bailian !== undefined) {
    const bailian = parseBailianVideoParameters(value.bailian)
    if (!bailian) return undefined
    result.bailian = bailian
  }
  if (value.draft !== undefined) {
    if (typeof value.draft !== 'boolean') return undefined
    result.draft = value.draft
  }
  if (value.avatar !== undefined) {
    if (!record(value.avatar) || Object.keys(value.avatar).some(key => key !== 'quality') ||
      value.avatar.quality !== undefined && !['std', 'pro'].includes(String(value.avatar.quality))) return undefined
    result.avatar = { ...(value.avatar.quality === undefined ? {} : { quality: value.avatar.quality as 'std' | 'pro' }) }
  }
  if (value.lipSync !== undefined) {
    const fields = ['detectionId', 'faceId', 'audioStartMs', 'audioEndMs', 'insertAtMs', 'soundVolume', 'originalAudioVolume']
    if (!record(value.lipSync) || Object.keys(value.lipSync).some(key => !fields.includes(key))) return undefined
    const lip = value.lipSync
    for (const key of ['detectionId', 'faceId']) if (lip[key] !== undefined && !id(lip[key])) return undefined
    for (const key of ['audioStartMs', 'audioEndMs', 'insertAtMs']) if (lip[key] !== undefined && (!Number.isSafeInteger(lip[key]) || (lip[key] as number) < 0)) return undefined
    for (const key of ['soundVolume', 'originalAudioVolume']) if (lip[key] !== undefined && (typeof lip[key] !== 'number' || !Number.isFinite(lip[key]) || (lip[key] as number) < 0 || (lip[key] as number) > 2)) return undefined
    if (lip.audioEndMs !== undefined && (lip.audioEndMs as number) <= ((lip.audioStartMs as number | undefined) ?? 0)) return undefined
    result.lipSync = { ...lip } as NonNullable<VideoOperationParameters['lipSync']>
  }
  if (value.motionControl !== undefined) {
    const motion = value.motionControl
    if (!record(motion) || Object.keys(motion).some(key => !['orientation', 'keepOriginalSound', 'quality'].includes(key)) ||
      motion.orientation !== undefined && !['image', 'video'].includes(String(motion.orientation)) || motion.quality !== undefined && !['std', 'pro'].includes(String(motion.quality)) || motion.keepOriginalSound !== undefined && typeof motion.keepOriginalSound !== 'boolean') return undefined
    result.motionControl = { ...(motion.orientation === undefined ? {} : { orientation: motion.orientation as 'image' | 'video' }), ...(motion.quality === undefined ? {} : { quality: motion.quality as 'std' | 'pro' }), ...(motion.keepOriginalSound === undefined ? {} : { keepOriginalSound: motion.keepOriginalSound as boolean }) }
  }
  if (value.annotationPrompt !== undefined) {
    const prompt = parseVideoAnnotationPrompt(value.annotationPrompt)
    if (!prompt) return undefined
    result.annotationPrompt = prompt
  }
  if (value.annotationDocument !== undefined) {
    const ref = value.annotationDocument
    if (
      !record(ref) ||
      Object.keys(ref).length !== 3 ||
      !id(ref.id) ||
      !id(ref.sourceRevision) ||
      !Number.isSafeInteger(ref.version) ||
      (ref.version as number) < 1
    )
      return undefined
    result.annotationDocument = { id: ref.id, version: ref.version as number, sourceRevision: ref.sourceRevision }
  }
  if (value.attachments !== undefined) {
    if (!Array.isArray(value.attachments) || value.attachments.length > 1) return undefined
    const attachments: NonNullable<VideoOperationParameters['attachments']>[number][] = []
    for (const item of value.attachments) {
      if (!record(item) || Object.keys(item).length !== 2) return undefined
      if (item.kind === 'document_asset' && id(item.assetId))
        attachments.push({ kind: 'document_asset', assetId: item.assetId })
      else if (item.kind === 'web_link' && typeof item.url === 'string' && item.url.length <= 8192) {
        try {
          const url = new URL(item.url)
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) return undefined
        } catch {
          return undefined
        }
        attachments.push({ kind: 'web_link', url: item.url })
      } else return undefined
    }
    result.attachments = attachments
  }
  if (value.outputFormat !== undefined) {
    if (value.outputFormat !== 'mp4' && value.outputFormat !== 'mov') return undefined
    result.outputFormat = value.outputFormat
  }
  if (value.extendDirection !== undefined) {
    if (value.extendDirection !== 'forward' && value.extendDirection !== 'backward') return undefined
    result.extendDirection = value.extendDirection
  }
  if (value.primarySource !== undefined) {
    const source = value.primarySource
    if (!record(source)) return undefined
    if (source.kind === 'asset' && id(source.assetId) && Object.keys(source).length === 2)
      result.primarySource = { kind: 'asset', assetId: source.assetId }
    else if (
      source.kind === 'generation_artifact' &&
      id(source.artifactId) &&
      id(source.runId) &&
      Object.keys(source).length === 3
    )
      result.primarySource = { kind: 'generation_artifact', artifactId: source.artifactId, runId: source.runId }
    else if (source.kind === 'video_task' && id(source.taskId) && Object.keys(source).length === 2)
      result.primarySource = { kind: 'video_task', taskId: source.taskId }
    else return undefined
  }
  if (value.editRange !== undefined) {
    const range = value.editRange
    if (
      !record(range) ||
      Object.keys(range).length !== 2 ||
      typeof range.startSeconds !== 'number' ||
      typeof range.endSeconds !== 'number' ||
      !Number.isFinite(range.startSeconds) ||
      !Number.isFinite(range.endSeconds) ||
      range.startSeconds < 0 ||
      range.endSeconds <= range.startSeconds
    )
      return undefined
    result.editRange = { startSeconds: range.startSeconds, endSeconds: range.endSeconds }
  }
  return result
}
export const VIDEO_OPERATION_PARAMETER_KEYS = [
  'minimax',
  'kling',
  'providerResources',
  'officialRegistrations',
  'bailian',
  'draft',
  'avatar',
  'lipSync',
  'motionControl',
  'annotationPrompt',
  'annotationDocument',
  'attachments',
  'outputFormat',
  'primarySource',
  'extendDirection',
  'editRange',
] as const

/** Parameter-only contract shared by Canvas readiness and the final provider request. */
export const validateVideoOperationReadiness = (
  request: Pick<VideoGenerationRequest, 'model' | 'ratio' | 'duration' | 'extendDirection'> & {
    mode: VideoGenerationRequest['mode'] | undefined
  },
): readonly { code: string; message: string; field: 'ratio' | 'duration' | 'extendDirection' }[] => {
  const issues: { code: string; message: string; field: 'ratio' | 'duration' | 'extendDirection' }[] = []
  if (
    (request.mode === 'edit' || request.mode === 'extend') &&
    getVideoModelInputRules(request.model).operationRatioFollowsSource[request.mode] &&
    request.ratio !== 'adaptive'
  )
    issues.push({
      code: 'operation_ratio_must_be_adaptive',
      message: 'This operation follows the source aspect ratio.',
      field: 'ratio',
    })
  if (request.mode === 'edit' && request.model === 'doubao-seedance-2-5-260628' && request.duration !== -1)
    issues.push({
      code: 'edit_duration_must_follow_source',
      message: 'Editing must follow the source duration.',
      field: 'duration',
    })
  if (request.mode === 'extend' && !request.extendDirection)
    issues.push({
      code: 'extend_direction_required',
      message: 'Select an extension direction.',
      field: 'extendDirection',
    })
  return issues
}

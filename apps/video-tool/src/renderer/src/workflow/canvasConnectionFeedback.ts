import { audioReferenceDraftPolicy } from '../../../shared/audioReferenceDraftPolicy'
import { connectStoryboardCanvasRow } from './storyboardCanvasConnections'
import { storyboardRowIdFromHandle, createStoryboardRowEdge, validateWorkflowConnection } from '@hoodmagic/video-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import {
  getVideoModelInputRules,
  resolveWorkflowVideoGenerationMode,
  type VideoModelInputRules,
  type WorkflowDocument,
  type WorkflowVideoGenerationNode,
  type WorkflowTextInputPolicy,
  resolveWorkflowTextInputPolicy,
  textGenerationInputLimits,
} from '@hoodmagic/video-core'

import { rendererError, rendererErrorMessage } from '../i18n'
import { canConnectWorkflowNodes, connectWorkflowNodes, type WorkflowConnectionInput } from './canvasModel'
import { avSourceForTrack, isCanvasAvTrack } from './canvasAvRoutes'
import { isCanvasPrimaryVideoEdge } from './canvasPrimaryVideoSource'
import { matchesWorkflowVideoModelIdentity } from './mediaModelCapabilities'

export type CanvasConnectionCandidate = Readonly<{
  source: string
  sourceHandle: string | null
  target: string
  targetHandle: string | null
}>

export type CanvasConnectionCapabilities = Readonly<{
  textModels?:
    | readonly Readonly<{ id: string; model: string; providerId: string; supportsImageInput?: boolean; inputPolicy?: WorkflowTextInputPolicy }>[]
    | undefined
  audioModels?:
    | readonly Readonly<{
        id: string
        referencePolicy?: {
          acceptedMedia: readonly string[]
          maxTotal?: number
          maxByMedia: Partial<Record<'image' | 'video' | 'audio', number>>
        }
      }>[]
    | undefined
  imageModels: readonly Readonly<{
    id: string
    providerProfileId: string
    supportsReferenceImages?: boolean
    maxReferenceImages?: number
  }>[]
  videoModels: readonly Readonly<{
    id: string
    model: string
    provider?: WorkflowVideoGenerationNode['data']['provider']
    operations?: { edit?: string; extend?: string } | undefined
    inputRules?: VideoModelInputRules
    supportsFirstFrame: boolean
    supportsLastFrame?: boolean
    supportsFirstLastFrame: boolean
    supportsOmniReference: boolean
  }>[]
}>

export type CanvasConnectionAttemptOptions = Readonly<{
  workflow: WorkflowDocument
  connection: CanvasConnectionCandidate
  capabilities?: CanvasConnectionCapabilities
  language: InterfaceLanguage
  commit: (workflow: WorkflowDocument) => void
  onError: (message: string) => void
}>

const TARGET_HANDLE_BY_SOURCE_HANDLE = {
  text: 'prompt',
  image: 'referenceImages',
  video: 'referenceVideos',
  audio: 'referenceAudios',
} as const

type CanvasSourceHandle = keyof typeof TARGET_HANDLE_BY_SOURCE_HANDLE

const isCanvasSourceHandle = (value: string | null | undefined): value is CanvasSourceHandle =>
  value === 'text' || value === 'image' || value === 'video' || value === 'audio'

const sourceHandleForNode = (workflow: WorkflowDocument, nodeId: string): CanvasSourceHandle | undefined => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  if (!node) return undefined
  if (node.type === 'imported_result') return node.data.mediaKind
  if (node.type === 'audio_result') return 'audio'
  if (node.type === 'prompt' || node.type === 'text_generation') return 'text'
  if (node.type === 'image_asset' || node.type === 'image_generation' || node.type === 'image_result') return 'image'
  if (node.type === 'video_asset' || node.type === 'video_generation' || node.type === 'video_result') return 'video'
  if (node.type === 'audio_asset' || node.type === 'audio_generation') return 'audio'
  return undefined
}

const toStructurallyValidWorkflowConnection = (
  workflow: WorkflowDocument,
  connection: CanvasConnectionCandidate,
): WorkflowConnectionInput | undefined => {
  const sourceHandle =
    connection.sourceHandle === 'reference-out'
      ? sourceHandleForNode(workflow, connection.source)
      : connection.sourceHandle
  if (isCanvasAvTrack(connection.targetHandle)) {
    const targetHandle = connection.targetHandle
    if (sourceHandle !== avSourceForTrack[targetHandle]) return undefined
    return { sourceNodeId: connection.source, sourceHandle, targetNodeId: connection.target, targetHandle }
  }
  if (connection.targetHandle === 'localMedia' &&
      (sourceHandle === 'sequence' || sourceHandle === 'video' || sourceHandle === 'image')) {
    return { sourceNodeId: connection.source, sourceHandle, targetNodeId: connection.target, targetHandle: 'localMedia' }
  }
  const targetHandle =
    connection.targetHandle === 'context-in' && isCanvasSourceHandle(sourceHandle)
      ? TARGET_HANDLE_BY_SOURCE_HANDLE[sourceHandle]
      : connection.targetHandle
  if (
    !connection.source ||
    !connection.target ||
    !isCanvasSourceHandle(sourceHandle) ||
    (targetHandle !== TARGET_HANDLE_BY_SOURCE_HANDLE[sourceHandle] && (targetHandle !== 'sequenceMedia' || sourceHandle === 'text'))
  ) {
    return undefined
  }
  return {
    sourceNodeId: connection.source,
    sourceHandle,
    targetNodeId: connection.target,
    targetHandle,
  }
}

const assetIdForNode = (workflow: WorkflowDocument, nodeId: string): string | undefined => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  return node?.type === 'image_asset' || node?.type === 'video_asset' || node?.type === 'audio_asset'
    ? node.data.assetId
    : undefined
}

const duplicateStableAssetIdFor = (
  workflow: WorkflowDocument,
  connection: WorkflowConnectionInput,
): string | undefined => {
  if (connection.targetHandle === 'prompt') {
    return undefined
  }
  const assetId = assetIdForNode(workflow, connection.sourceNodeId)
  return assetId &&
    workflow.edges.some(
      (edge) =>
        edge.targetNodeId === connection.targetNodeId &&
        edge.targetHandle !== 'prompt' &&
        assetIdForNode(workflow, edge.sourceNodeId) === assetId,
    )
    ? assetId
    : undefined
}

type CanvasConnectionCapabilityIssue =
  | Readonly<{ code: 'audio_reference_unsupported' }>
  | Readonly<{ code: 'text_reference_unsupported'; kind: 'image' | 'video' | 'audio' }>
  | Readonly<{ code: 'text_reference_limit'; limit: number }>
  | Readonly<{ code: 'image_reference_unsupported' }>
  | Readonly<{ code: 'image_reference_limit'; limit: number }>
  | Readonly<{ code: 'video_reference_mode_unsupported' }>
  | Readonly<{ code: 'video_reference_limit'; limit: number }>

const connectionCapabilityIssue = (
  workflow: WorkflowDocument,
  connection: WorkflowConnectionInput,
  capabilities: CanvasConnectionCapabilities | undefined,
): CanvasConnectionCapabilityIssue | undefined => {
  if (connection.targetHandle === 'prompt') return undefined
  const target = workflow.nodes.find((node) => node.id === connection.targetNodeId)
  if (target?.type === 'audio_generation' && (capabilities?.audioModels || target.data.audioIntent === 'video_to_sound')) {
    const policy = audioReferenceDraftPolicy(
      target.data.audioIntent ?? 'speech',
      capabilities?.audioModels?.find(model => model.id === target.data.modelConfigId)?.referencePolicy,
    )
    const kind = connection.sourceHandle as 'image' | 'video' | 'audio'
    const limit = policy.maxByMedia[kind] ?? 0
    if (!policy.acceptedMedia.includes(kind) || limit < 1) return {code:'audio_reference_unsupported'}
    const references = workflow.edges.filter(edge => edge.targetNodeId === target.id && edge.sourceHandle !== 'text')
    if (references.length >= policy.maxTotal) return {code:'video_reference_limit',limit:policy.maxTotal}
    if (references.filter(edge => edge.sourceHandle === kind).length >= limit)
      return {code:'video_reference_limit',limit}
  }
  if (!capabilities) return undefined
  if (target?.type === 'text_generation' && capabilities.textModels) {
    const model = capabilities.textModels.find((m) =>
      target.data.modelConfigId
        ? m.id === target.data.modelConfigId
        : m.providerId === target.data.providerId && m.model === target.data.model,
    )
    const kind = connection.sourceHandle as 'image' | 'video' | 'audio'
    const policy = resolveWorkflowTextInputPolicy(model)
    if (policy[kind].mode === 'blocked') return { code: 'text_reference_unsupported', kind }
    const mediaCount = workflow.edges.filter(edge => edge.targetNodeId === target.id && edge.sourceHandle === kind).length +
      (target.data.attachments ?? []).filter(attachment => attachment.kind === kind).length
    const totalCount = workflow.edges.filter(edge => edge.targetNodeId === target.id && edge.sourceHandle !== 'text').length +
      (target.data.attachments?.length ?? 0)
    const rule = policy[kind]
    const limit = Math.min('maxReferences' in rule ? rule.maxReferences : textGenerationInputLimits.maxAttachments, textGenerationInputLimits.maxAttachments)
    if (mediaCount >= limit || totalCount >= textGenerationInputLimits.maxAttachments)
      return { code: 'text_reference_limit', limit: totalCount >= textGenerationInputLimits.maxAttachments ? textGenerationInputLimits.maxAttachments : limit }
  }
  if (target?.type === 'image_generation' && connection.targetHandle === 'referenceImages') {
    const model = capabilities.imageModels.find(
      (candidate) =>
        candidate.id === target.data.modelConfigId && candidate.providerProfileId === target.data.providerProfileId,
    )
    if (!model) return undefined
    if (model.supportsReferenceImages === undefined && model.maxReferenceImages === undefined) return undefined
    if (model.supportsReferenceImages !== true || (model.maxReferenceImages ?? 0) <= 0) {
      return { code: 'image_reference_unsupported' }
    }
    const nextCount =
      workflow.edges.filter((edge) => edge.targetNodeId === target.id && edge.targetHandle === 'referenceImages')
        .length + 1
    if (nextCount > (model.maxReferenceImages ?? 0)) {
      return { code: 'image_reference_limit', limit: model.maxReferenceImages ?? 0 }
    }
  }
  if (target?.type !== 'video_generation') return undefined
  const model = capabilities.videoModels.find((candidate) => matchesWorkflowVideoModelIdentity(target.data, candidate))
  if (!model) return undefined
  const nextReferenceCount =
    workflow.edges.filter((edge) => edge.targetNodeId === target.id && edge.targetHandle !== 'prompt').length +
    1 +
    (target.data.sourceAsset ? 1 : 0)
  const mode = resolveWorkflowVideoGenerationMode(target, nextReferenceCount)
  const rules = model.inputRules ?? getVideoModelInputRules(model.model)
  const supported =
    (mode === 'first_frame' && connection.targetHandle === 'referenceImages' && model.supportsFirstFrame) ||
    (mode === 'first_last_frame' && connection.targetHandle === 'referenceImages' && model.supportsFirstLastFrame) ||
    (mode === 'last_frame' && connection.targetHandle === 'referenceImages' && model.supportsLastFrame) ||
    (mode === 'reference' && model.supportsOmniReference) ||
    (mode === 'edit' &&
      model.operations?.edit === 'ready' &&
      (connection.targetHandle === 'referenceImages'
        ? (rules.imageMax ?? 0) > 0
        : connection.targetHandle === 'referenceAudios'
          ? (rules.audioMax ?? 0) > 0
          : connection.targetHandle === 'referenceVideos' && (rules.videoMax ?? 1) > 0)) ||
    (mode === 'extend' && connection.targetHandle === 'referenceVideos' && model.operations?.[mode] === 'ready')
  if (!supported) return { code: 'video_reference_mode_unsupported' }
  // Connected images are candidates; model limits apply to the selected slots.
  if (['first_frame', 'last_frame', 'first_last_frame'].includes(mode) && connection.targetHandle === 'referenceImages')
    return undefined
  const limit =
    mode === 'extend'
      ? 1
      : connection.targetHandle === 'referenceImages'
        ? rules.imageMax
        : connection.targetHandle === 'referenceVideos'
          ? rules.videoMax
          : rules.audioMax
  if (limit !== undefined) {
    const nextCount =
      workflow.edges.filter((edge) => edge.targetNodeId === target.id && edge.targetHandle === connection.targetHandle)
        .length +
      1 +
      (target.data.sourceAsset &&
      connection.sourceHandle === 'video' &&
      !workflow.edges.some((edge) => isCanvasPrimaryVideoEdge(workflow, target, edge))
        ? 1
        : 0)
    if (nextCount > limit) return { code: 'video_reference_limit', limit }
  }
  return undefined
}

const capabilityIssueError = (issue: CanvasConnectionCapabilityIssue) => {
  if (issue.code === 'image_reference_unsupported') return rendererError('imageReferenceUnsupported')
  if (issue.code === 'image_reference_limit') {
    return rendererError('imageReferenceLimit', { count: issue.limit })
  }
  if (issue.code === 'video_reference_limit') {
    return rendererError('videoReferenceModeLimit', { count: issue.limit })
  }
  return rendererError('videoReferenceModeUnsupported')
}

/** Projects the sole visual input to a typed shot input only for a real storyboard source. */
export const normalizeCanvasConnectionCandidate = (
  workflow: WorkflowDocument,
  connection: CanvasConnectionCandidate,
): CanvasConnectionCandidate => {
  const source = workflow.nodes.find(node => node.id === connection.source)
  const target = workflow.nodes.find(node => node.id === connection.target)
  return source?.type === 'storyboard_source' && target?.type === 'video_generation' &&
    storyboardRowIdFromHandle(connection.sourceHandle) &&
    (connection.targetHandle === 'context-in' || connection.targetHandle === 'shotInput')
    ? { ...connection, targetHandle: 'shotInput' } : connection
}

export const isCanvasConnectionValid = (
  workflow: WorkflowDocument,
  connection: CanvasConnectionCandidate,
  capabilities?: CanvasConnectionCapabilities,
): boolean => {
  connection = normalizeCanvasConnectionCandidate(workflow, connection)
  const rowId = storyboardRowIdFromHandle(connection.sourceHandle)
  if (rowId) {
    const source = workflow.nodes.find(node=>node.id===connection.source)
    return source?.type === 'storyboard_source' && connection.targetHandle === 'shotInput' && validateWorkflowConnection(workflow,createStoryboardRowEdge(source,rowId,connection.target,'storyboard-candidate')).ok
  }
  const domain = toStructurallyValidWorkflowConnection(workflow, connection)
  return Boolean(
    domain && !connectionCapabilityIssue(workflow, domain, capabilities) && canConnectWorkflowNodes(workflow, domain),
  )
}

export const coordinateCanvasConnectionAttempt = (
  options: CanvasConnectionAttemptOptions,
): 'connected' | 'rejected' | 'structurally-invalid' => {
  options = { ...options, connection: normalizeCanvasConnectionCandidate(options.workflow, options.connection) }
  const rowId = storyboardRowIdFromHandle(options.connection.sourceHandle)
  if (rowId && options.connection.targetHandle === 'shotInput') {
    try { options.commit(connectStoryboardCanvasRow(options.workflow,options.connection.source,rowId,options.connection.target)); return 'connected' }
    catch(error) { options.onError(error instanceof Error ? error.message : 'Storyboard connection rejected.'); return 'rejected' }
  }
  const domain = toStructurallyValidWorkflowConnection(options.workflow, options.connection)
  if (!domain) {
    const code =
      !options.connection.source || !options.connection.target ? 'missing_edge_endpoint' : 'incompatible_handles'
    options.onError(rendererErrorMessage(rendererError(code), options.language, 'canvas.operation'))
    return 'structurally-invalid'
  }
  const capabilityIssue = connectionCapabilityIssue(options.workflow, domain, options.capabilities)
  if (capabilityIssue) {
    if (capabilityIssue.code === 'audio_reference_unsupported') {
      options.onError(options.language === 'zh' ? '当前音频模式不支持此类素材。视频生音效只接受一份视频素材。' : 'This audio mode does not accept this material. Video to sound accepts one video.')
      return 'rejected'
    }
    if (capabilityIssue.code === 'text_reference_unsupported' || capabilityIssue.code === 'text_reference_limit') {
      options.onError(capabilityIssue.code === 'text_reference_limit'
        ? options.language === 'zh' ? `当前文本输入最多接收 ${capabilityIssue.limit} 份素材，请解除多余引用。` : `Text input accepts at most ${capabilityIssue.limit} materials. Remove extra references.`
        : options.language === 'zh' ? `当前文本模型尚未配置${capabilityIssue.kind === 'image' ? '图片理解' : capabilityIssue.kind === 'video' ? '视频抽帧分析' : '音频转写'}能力。` : `The text model has no configured ${capabilityIssue.kind} input capability.`)
      return 'rejected'
    }
    options.onError(rendererErrorMessage(capabilityIssueError(capabilityIssue), options.language, 'canvas.operation'))
    return 'rejected'
  }
  try {
    options.commit(connectWorkflowNodes(options.workflow, domain))
    return 'connected'
  } catch (error) {
    const duplicateAssetId = duplicateStableAssetIdFor(options.workflow, domain)
    options.onError(
      rendererErrorMessage(
        duplicateAssetId
          ? rendererError('duplicateAssetReference', {
              assetId: duplicateAssetId,
            })
          : error,
        options.language,
        'canvas.operation',
      ),
    )
    return 'rejected'
  }
}

export type CanvasConnectionRelease = Readonly<{
  isValid: boolean | null
  fromHandle: Readonly<{
    nodeId: string
    id?: string | null
    type?: 'source' | 'target'
  }> | null
  toHandle: Readonly<{
    nodeId: string
    id?: string | null
    type?: 'source' | 'target'
  }> | null
}>

export const rejectedCanvasConnectionFromRelease = (
  release: CanvasConnectionRelease,
): CanvasConnectionCandidate | undefined => {
  if (release.isValid !== false || !release.fromHandle || !release.toHandle) return undefined
  const reverse = release.fromHandle.type === 'target' && release.toHandle.type === 'source'
  const source = reverse ? release.toHandle : release.fromHandle
  const target = reverse ? release.fromHandle : release.toHandle
  if (source.type === 'target' || target.type === 'source') return undefined
  return { source: source.nodeId, sourceHandle: source.id ?? null, target: target.nodeId, targetHandle: target.id ?? null }
}

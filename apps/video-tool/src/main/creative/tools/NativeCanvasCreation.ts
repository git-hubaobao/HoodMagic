import type { CanvasCommandResult, WorkflowNode } from '@hoodmagic/video-core'
import type { ImageCreationPreferences } from '../../../shared/imageCreationPreferences'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/providerConfigurationV5Contracts'
import type { NativeCanvasCreateNode } from '../../../shared/nativeTools/canvasContract'
import {
  canvasAudioData, canvasAudioDefaults, canvasImageData, canvasImageDefaults,
  canvasTextData, canvasTextDefaults, canvasVideoData, canvasVideoDefaults,
  readyCanvasModel,
} from '../../../shared/nativeTools/canvasDefaults'
import { KnownToolRejectionError } from '../CreativeToolRejection'

/** Pure preparation only. The existing Main history/repository remains the sole writer. */
export function createNativeCanvasNodes(catalog: ProviderRuntimeCatalogPublicDto, requests: readonly NativeCanvasCreateNode[], imagePreferences?: ImageCreationPreferences): readonly WorkflowNode[] {
  if (requests.length === 0 || requests.length > 100) throw new KnownToolRejectionError('canvas_creation_count_invalid', '请提供 1–100 个节点。 Provide between 1 and 100 native objects.')
  const keys = new Set<string>()
  return requests.map((request, index): WorkflowNode => {
    if (!request || typeof request.key !== 'string' || !request.key.trim() || request.key.length > 128 || keys.has(request.key)) throw new KnownToolRejectionError('canvas_creation_key_invalid', `nodes.${index}.key 必须是唯一的非空临时标识。 Provide a unique nonempty request-local key.`)
    keys.add(request.key)
    if (!request.position || !Number.isFinite(request.position.x) || !Number.isFinite(request.position.y) || Math.abs(request.position.x) > 1_000_000 || Math.abs(request.position.y) > 1_000_000) throw new KnownToolRejectionError('canvas_creation_position_invalid', `nodes.${index}.position 无效。 Provide finite native coordinates.`)
    const base = { id: request.key, position: { ...request.position } }
    if (request.kind === 'prompt') return { ...base, type: 'prompt', data: { label: 'Prompt', text: request.text } }
    if (request.kind === 'image_slot' || request.kind === 'video_slot' || request.kind === 'audio_slot') {
      const media = request.kind === 'image_slot' ? 'Image' : request.kind === 'video_slot' ? 'Video' : 'Audio'
      return { ...base, type: request.kind === 'image_slot' ? 'image_asset' : request.kind === 'video_slot' ? 'video_asset' : 'audio_asset', data: { placeholder: true, assetId: `placeholder:${request.key}`, assetUrl: '', name: request.name ?? media, status: 'Unknown', namespace: 'hoodmagic' } }
    }
    if (request.kind !== 'image' && request.kind !== 'text' && request.kind !== 'video' && request.kind !== 'audio') throw new KnownToolRejectionError('canvas_creation_kind_invalid', `nodes.${index}.kind 不受支持。 Unsupported native object kind.`)
    if (request.modelConfigId !== undefined && !readyCanvasModel(catalog, request.kind, request.modelConfigId)) throw new KnownToolRejectionError('canvas_creation_model_unavailable', `nodes.${index}.modelConfigId 不是当前可用的该类型画板模型。 Select an available Canvas model of this media type from models_available.`)
    if (request.kind === 'image') {
      const selected = readyCanvasModel(catalog, 'image', request.modelConfigId)
      if (selected?.mediaKind === 'image') {
        const capability = request.imageIntent === 'reference_image' ? selected.capabilities.referenceImage : selected.capabilities.textToImage
        if (!capability) throw new KnownToolRejectionError('canvas_creation_image_capability_unavailable', `nodes.${index}.imageIntent 当前模型不支持该普通图片生成模式。 The selected model does not support this ordinary generation intent; mask editing requires its separate native source/mask operation.`)
      }
      const defaults = canvasImageDefaults(catalog, request.modelConfigId, 'canvas', imagePreferences)
      const data = canvasImageData(defaults, request.prompt)
      if (request.aspectRatio !== undefined || request.resolutionTier !== undefined) {
        if (selected?.mediaKind !== 'image' || !defaults.modelConfigId)
          throw new KnownToolRejectionError('canvas_creation_model_unavailable', '请先配置可用的图片模型。 Select an available image model.')
        const { supportedSizes, sizeSelections } = selected.capabilities
        const aspect = request.aspectRatio ?? defaults.aspectRatio
        const available = sizeSelections?.filter(option => option.available && option.aspectRatio === aspect &&
          option.size && supportedSizes.includes(option.size)) ?? []
        const tier = request.resolutionTier ?? imagePreferences?.imageResolution ?? defaults.resolutionTier
        const choice = available.find(option => option.resolutionTier === tier) ??
          (request.resolutionTier === undefined ? available.find(option => !option.experimental) : undefined)
        if (!choice?.size) {
          const ratios = [...new Set(sizeSelections?.filter(option => option.available && option.size && supportedSizes.includes(option.size) &&
            (!request.resolutionTier || option.resolutionTier === request.resolutionTier)).map(option => option.aspectRatio))]
          throw new KnownToolRejectionError('canvas_creation_size_unavailable',
            `nodes.${index} 当前模型不支持所选画幅或分辨率。 Unsupported image size for ${aspect} at ${tier}. Available ratios: ${ratios.join(', ')}`)
        }
        data.aspectRatio = choice.aspectRatio
        data.resolutionTier = choice.resolutionTier
        data.size = choice.size
      }
      return { ...base, type: 'image_generation', data }
    }
    if (request.kind === 'text') return { ...base, type: 'text_generation', data: { ...canvasTextData(canvasTextDefaults(catalog, request.modelConfigId), request.prompt), documentText: request.documentText ?? '' } }
    if (request.kind === 'video') {
      const defaults = canvasVideoDefaults(catalog, undefined, request.modelConfigId)
      const generationMode = request.generationMode ?? 'reference'
      if (generationMode !== 'reference' && generationMode !== 'edit') throw new KnownToolRejectionError('canvas_creation_mode_invalid', '请选择全能参考或视频编辑。 Choose reference or edit.')
      return { ...base, type: 'video_generation', data: canvasVideoData({ ...defaults, generationMode,
        ...(generationMode === 'edit' ? { functionMode: 'video_editor' as const } : {}), duration: request.duration ?? defaults.duration }, request.prompt) }
    }
    const defaults = canvasAudioDefaults(catalog, request.modelConfigId)
    if (request.modelConfigId && !defaults) throw new KnownToolRejectionError('canvas_creation_audio_intent_unavailable', `nodes.${index}.modelConfigId 必须是语音模型；音乐和音效需要各自完整草稿。 This action creates speech drafts; music and sound need their dedicated native configuration.`)
    return { ...base, type: 'audio_generation', data: canvasAudioData(defaults ?? { modelConfigId: '', providerId: '', model: '' }, request.prompt) }
  })
}

/** Verify the recorded CREATE identities, never a search for visually similar nodes. */
export function verifyNativeCanvasCreationReceipt(
  result: CanvasCommandResult,
  request: { workflowId: string; commandId: string; expectedGraphRevision: number },
  nodes: readonly WorkflowNode[],
): CanvasCommandResult {
  const unknown = (): never => { throw new Error('Could not verify the native Canvas CREATE receipt. Reconcile the same operation; do not create replacement nodes.') }
  const assigned = new Map(result.nodeIdentityAssignments.map(item => [item.draftNodeId, item.permanentNodeId]))
  const permanentIds = new Set(assigned.values())
  const revision = request.expectedGraphRevision + 1
  if (result.commandId !== request.commandId || result.workflow.id !== request.workflowId || result.graphRevision !== revision ||
      result.workflow.revision < revision || (!result.duplicate && result.workflow.revision !== revision) ||
      result.nodeIdentityAssignments.length !== nodes.length || assigned.size !== nodes.length || permanentIds.size !== nodes.length ||
      result.changedNodeIds.length !== nodes.length || new Set(result.changedNodeIds).size !== nodes.length ||
      result.changedNodeIds.some(id => !permanentIds.has(id)) || result.changedEdgeIds.length !== 0 || nodes.some(node => !assigned.get(node.id))) return unknown()
  // Some legacy journals can replay the original assignment with today's graph.
  // The later graph is neither evidence of the saved fields nor permission to overwrite them.
  if (result.workflow.revision !== revision) return result
  const committed = new Map(result.workflow.nodes.map(node => [node.id, node]))
  for (const node of nodes) {
    const saved = committed.get(assigned.get(node.id)!)
    if (!saved || saved.type !== node.type) return unknown()
    if (node.type === 'text_generation' && (saved.type !== 'text_generation' || saved.data.documentText !== node.data.documentText)) return unknown()
    if (node.type === 'video_generation' && (saved.type !== 'video_generation' || saved.data.duration !== node.data.duration || saved.data.generationMode !== node.data.generationMode)) return unknown()
  }
  return result
}

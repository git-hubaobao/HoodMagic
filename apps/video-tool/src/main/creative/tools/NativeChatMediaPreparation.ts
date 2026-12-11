import type { CreateImageTaskRequest } from '@hoodmagic/image-core'
import { parseVideoOperationParameters, type VideoContentRole, type VideoGenerationMode, type VideoGenerationRequest } from '@hoodmagic/video-core'
import { canvasVideoDefaults, nativeCanvasVideoPreferences, readyCanvasModel } from '../../../shared/nativeTools/canvasDefaults'
import { chatImageParameterDefaults, invalidChatImageField } from '../../../shared/nativeTools/chatImageParameters'
import { buildVideoGenerationRequest, type SelectedMedia } from '../../../shared/nativeTools/chatVideoRequest'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { parseCreateTask } from '../../images/registerImageIpcValidation'
import { ImageReferenceStagingServiceError } from '../../images/imageReferenceStagingErrors'
import { ImageTaskCoordinatorError } from '../../images/imageTaskCoordinatorContracts'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { validateNativeChatToolInput } from './NativeChatToolContract'

const reject = (path: string, messageZh: string, messageEn: string): never => {
  throw new KnownToolRejectionError('chat_media_preflight_rejected', `${messageZh} ${messageEn}`, 'not_executed', [{ code: 'chat_media_preflight_rejected', category: 'parameter', path, messageZh, messageEn, effect: 'none', recovery: 'after_correction' }])
}

/** Only the coordinator's typed failures before persistence are translated.
 * Storage/send/ack uncertainty must retain its original effect boundary. */
export function rejectKnownChatImagePreparation(error: unknown): never {
  if (error instanceof ImageReferenceStagingServiceError && ['image_reference_unknown', 'image_reference_expired', 'image_reference_tampered', 'image_reference_path_invalid', 'image_artifact_invalid', 'invalid_image_binary'].includes(error.code)) {
    return reject('$.request.referenceImages', '必需的参考原图或蒙版已失效或不可读；请重新附上这个原件。', 'A required reference original or mask is missing, expired or unreadable; attach that exact original again.')
  }
  if (error instanceof ImageReferenceStagingServiceError && ['image_reference_duplicate', 'image_reference_leased'].includes(error.code)) {
    return reject('$.request.referenceImages', '参考原图重复或正被其他任务使用；请核对参考列表。', 'The reference is duplicated or in use by another task; check the reference list.')
  }
  if (error instanceof ImageTaskCoordinatorError && error.code === 'image_task_prepare_failed') {
    return reject('$.request', '原生图片服务未能准备请求；请核对当前模型连接和高级参数。', 'The native image service could not prepare the request; check the model connection and advanced parameters.')
  }
  throw error
}

/** Pure Main preparation: caller intent never supplies provider/model names, URLs, credentials or Chat ownership. */
export class NativeChatMediaPreparation {
  constructor(private readonly core: MainCoreRuntime) {}
  async image(workspaceItemId: string, value: unknown): Promise<CreateImageTaskRequest> {
    validateNativeChatToolInput('chat_image_generate', { request: value })
    const input = value as Pick<CreateImageTaskRequest, 'prompt'> & Partial<CreateImageTaskRequest>
    const catalog = await this.core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog()
    const modelConfigId = input.modelConfigId ?? catalog.defaults.image
    const selected = readyCanvasModel(catalog, 'image', modelConfigId, 'chat')
    if (selected?.mediaKind !== 'image') return reject('$.request.modelConfigId', '未找到可执行的 Chat 图片模型。请在设置中选择可用的绑定。', 'No executable Chat image model is available. Select an available binding in Settings.')
    const capabilities = selected.capabilities
    const defaults = chatImageParameterDefaults(capabilities)
    const options = capabilities.sizeSelections
    const choice = input.parameterSelection ?? (input.size === undefined ? options?.find(option => option.available && option.aspectRatio === 'smart' && option.size === defaults.size) : undefined)
    const choiceSize = choice && options?.find(option => option.available && option.aspectRatio === choice.aspectRatio && option.resolutionTier === choice.resolutionTier)?.size
    if (choice && (!choiceSize || (input.size !== undefined && input.size !== choiceSize))) return reject('$.request.parameterSelection', '所选比例和分辨率不可用或与尺寸冲突；请按当前模型的选项修正。', 'The selected ratio and resolution are unavailable or conflict with the size; use a reviewed selection for this model.')
    const parameters = { size: input.size ?? choiceSize ?? defaults.size ?? '', quality: input.quality ?? defaults.quality, outputFormat: input.outputFormat ?? defaults.outputFormat, count: input.count ?? defaults.count }
    const referenceCount = input.referenceImages?.length ?? 0
    const invalid = invalidChatImageField(capabilities, capabilities, parameters, referenceCount, input.mask !== undefined)
    if (invalid) {
      const [zh, en] = {
        size: ['此模型不支持请求的图片尺寸；请选择此模型支持的尺寸。', 'This model does not support the requested image size; choose a supported size.'],
        count: ['此模型无法在一次请求中生成指定数量；请选择支持该数量的模型或确认调整数量。', 'This model cannot produce the requested count in one submission; choose a capable model or confirm a different count.'],
        quality: ['此模型不支持请求的质量选项；请省略或选择受支持的值。', 'This model does not support the requested quality; omit it or use a supported value.'],
        outputFormat: ['此模型不支持请求的输出格式；请省略或选择受支持的值。', 'This model does not support the requested output format; omit it or use a supported value.'],
        referenceImages: referenceCount ? ['此模型不支持这些参考图；请核对参考图数量和模型能力。', 'This model cannot use those reference images; check the reference count and model capabilities.'] : ['此模型不能只凭文字生图；请选择支持文生图的配置。', 'This model cannot generate from text alone; choose a text-to-image binding.'],
        mask: ['此模型不支持蒙版编辑；请选择有此能力的模型。', 'This model does not support masked edits; choose a capable model.'],
      }[invalid]
      return reject(`$.request.${invalid}`, zh!, en!)
    }
    const binding = await this.core.getMediaConfigurationV5Service().resolveRuntimeBinding(selected.modelConfigId, 'image').catch(() => reject('$.request.modelConfigId', '图片模型连接已变化或不可用，请回读配置。', 'The image model binding changed or is unavailable; reread its configuration before submitting.'))
    try {
      return parseCreateTask([{ ...input, modelConfigId: selected.modelConfigId, providerProfileId: binding.providerProfileId, ...parameters, ...(choice ? { parameterSelection: { aspectRatio: choice.aspectRatio, resolutionTier: choice.resolutionTier } } : {}), origin: { kind: 'chat', workspaceItemId } }])
    } catch {
      return reject('$.request', '图片输入参数不符合原生提交要求。', 'The image intent does not satisfy the native submission contract.')
    }
  }
  async video(workspaceItemId: string, value: unknown): Promise<VideoGenerationRequest> {
    validateNativeChatToolInput('chat_video_generate', { request: value })
    const input = value as Record<string, unknown>
    const catalog = await this.core.getMediaConfigurationV5Service().listRendererGenerationRuntimeCatalog()
    const modelConfigId = typeof input.modelConfigId === 'string' ? input.modelConfigId : catalog.defaults.video
    const selected = readyCanvasModel(catalog, 'video', modelConfigId, 'chat')
    if (selected?.mediaKind !== 'video') return reject('$.request.modelConfigId', '请选择可用于 Chat 的真实视频模型。', 'Select an available native Chat video model.')
    const binding = await this.core.getMediaConfigurationV5Service().resolveRuntimeBinding(selected.modelConfigId, 'video').catch(() => reject('$.request.modelConfigId', '视频模型连接已变化或不可用，请回读配置。', 'The video model binding changed or is unavailable; reread its configuration before submitting.'))
    const defaults = canvasVideoDefaults(catalog, nativeCanvasVideoPreferences, selected.modelConfigId, 'chat')
    const references = (input.references ?? []) as readonly { assetId: string; role: VideoContentRole; expectedContentHash: string }[]
    const data = await this.core.readVideoToolData(), selectedMedia: SelectedMedia[] = []
    for (const [index, ref] of references.entries()) {
      const matches = data.assetCache.items.filter(asset => asset.id === ref.assetId), asset = matches[0]
      if (matches.length !== 1 || !asset || asset.status !== 'Active' || asset.contentHash !== ref.expectedContentHash) return reject(`$.request.references[${index}].expectedContentHash`, '参考素材已变化或不可用，请回读原件。', 'The exact reference original changed or is unavailable; reread it before generating.')
      const expected = ref.role === 'reference_audio' ? 'Audio' : ref.role === 'reference_video' ? 'Video' : 'Image'
      if (asset.assetType !== expected) return reject(`$.request.references[${index}].role`, '参考角色与原生素材类型不匹配。', 'The reference role does not match the native asset media type.')
      selectedMedia.push({ id: `reference-${index}`, assetId: asset.id, name: asset.name, url: asset.assetUrl, type: asset.assetType, role: ref.role })
    }
    if (new Set(references.map(ref => `${ref.assetId}:${ref.role}`)).size !== references.length) return reject('$.request.references', '参考素材与角色不能重复。', 'Do not repeat the same reference asset and role.')
    const mode = (input.mode ?? 'text_only') as VideoGenerationMode
    if (mode === 'text_only' && references.length) return reject('$.request.references', '纯文字视频模式不能静默忽略参考素材。', 'Text-only mode cannot silently discard supplied media references.')
    const operation = parseVideoOperationParameters(input)
    if (!operation) return reject('$.request', '视频操作参数不符合原生要求。', 'Invalid native video operation parameters.')
    return {
      ...operation,
      ...buildVideoGenerationRequest({
        workspaceItemId, modelConfigId: selected.modelConfigId, model: binding.upstreamModel,
        prompt: String(input.prompt), videoGenerationMode: mode, selectedMedia,
        resolution: (input.resolution ?? defaults.resolution) as VideoGenerationRequest['resolution'], ratio: (input.ratio ?? defaults.ratio) as VideoGenerationRequest['ratio'], duration: String(input.duration ?? defaults.duration),
        generateAudio: (input.generateAudio ?? defaults.generateAudio) as boolean, seed: input.seed === undefined ? '' : String(input.seed), watermark: (input.watermark ?? false) as boolean, returnLastFrame: (input.returnLastFrame ?? false) as boolean, useWebSearch: (input.useWebSearch ?? defaults.enableWebSearch) as boolean,
      }),
    }
  }
}

import type { VideoToolData } from '@hoodmagic/storage'
import type {
  VideoGenerationRequest,
  VideoProviderConfig,
  VideoTask,
  VideoTaskAcceptedRecipe,
  VideoTaskAcceptedReference,
} from '@hoodmagic/video-core'
import { getVideoModelInputRules } from '@hoodmagic/video-core'
import type { VideoInputMediaFacts } from './assets/VideoInputMediaFacts'
import {
  assertVideoAnnotationUserRequirement,
  prepareVideoAnnotation,
} from './features/generation/video/VideoAnnotationPreparation'
import {
  assertVideoModelMediaFacts,
  assertVideoReferenceDurations,
} from './features/generation/video/VideoModelMediaFacts'
import {
  compileVideoOperation,
  compileVideoOperationPrompt,
  type VideoOperationSource,
} from './features/generation/video/VideoOperationCompiler'

import { VideoGenerationConfigError } from './videoGenerationConfig'
import { captureAcceptedVideoReference, createAcceptedVideoTaskRecipe } from './videoTaskAcceptedRecipe'
import type { ActiveResolvedVideoGenerationConfig, VideoTaskCoordinatorOptions } from './videoTaskCoordinatorContracts'

type VideoTaskRoutingOptions = Pick<
  VideoTaskCoordinatorOptions,
  | 'resolveVideoGenerationConfig'
  | 'resolveOperationSource'
  | 'resolveLocalReference'
  | 'resolveAnnotation'
  | 'resolveAnnotationAsset'
>

const retired = (): never => {
  throw new VideoGenerationConfigError('model_protocol_retired')
}

export class VideoTaskCoordinatorRouting {
  private readonly resolveVideoGenerationConfig: VideoTaskCoordinatorOptions['resolveVideoGenerationConfig']
  private readonly resolveOperationSource: VideoTaskCoordinatorOptions['resolveOperationSource']
  private readonly resolveLocalReference: VideoTaskCoordinatorOptions['resolveLocalReference']

  constructor(private readonly options: VideoTaskRoutingOptions) {
    this.resolveVideoGenerationConfig = options.resolveVideoGenerationConfig
    this.resolveOperationSource = options.resolveOperationSource
    this.resolveLocalReference = options.resolveLocalReference
  }

  async resolveAdmissionProviderId(request: VideoGenerationRequest): Promise<string> {
    return (await this.resolveRequestConfig(request)).providerConnectionId
  }

  async resolveRequestRouting(
    _data: VideoToolData,
    request: VideoGenerationRequest,
  ): Promise<{
    request: VideoGenerationRequest
    config: VideoProviderConfig
    resolved: ActiveResolvedVideoGenerationConfig
  }> {
    const modelConfigId = request.modelConfigId?.trim()
    if (!modelConfigId) return retired()
    const resolved = await this.resolveRequestConfig(request)
    return {
      request: {
        ...request,
        provider: resolved.legacyProvider,
        model: resolved.upstreamModel,
        modelConfigId,
        ...(resolved.adapterId === 'bailian.wan' && resolved.legacyProvider === 'bailian' && resolved.config.transportContract !== 'third-party-video-v1' && ['video-style-transform','emoji-v1','emo-v1','liveportrait','animate-anyone-gen2'].includes(resolved.upstreamModel) ? { prompt: '', content: request.content.filter(item => item.type !== 'text') } : {}),
        ...(resolved.adapterId === 'bailian.wan' && resolved.legacyProvider === 'bailian' && resolved.config.transportContract !== 'third-party-video-v1' && ['wan2.7-r2v','wan2.7-r2v-2026-06-12'].includes(resolved.upstreamModel) && request.mode === 'reference' && request.bailian?.reference?.firstFrameImageIndex !== undefined ? { ratio: 'adaptive' as const } : {}),
      },
      config: resolved.config,
      resolved,
    }
  }

  async resolveTaskConfig(task: VideoTask): Promise<VideoProviderConfig> {
    return (await this.resolveTaskConfigWithIdentity(task)).config
  }

  async resolveTaskConfigWithIdentity(task: VideoTask): Promise<ActiveResolvedVideoGenerationConfig> {
    if (
      !task.modelConfigId ||
      !task.providerProfileId ||
      !task.providerConnectionId ||
      (task.adapterId !== 'volcengine.seedance' &&
        task.adapterId !== 'minimax.h3' &&
        task.adapterId !== 'bailian.wan' && task.adapterId !== 'kling.video' && task.adapterId !== 'google.video') ||
      task.contractVersion !== 1 ||
      !task.upstreamModel ||
      task.providerBaseUrl !== undefined ||
      task.protocol !== undefined
    ) {
      return retired()
    }
    const resolved = await this.resolveRequestConfig({
      provider: task.provider,
      model: task.model,
      modelConfigId: task.modelConfigId,
      prompt: task.prompt ?? '',
      mode: task.mode ?? 'text_only',
      content: task.request?.content ?? [],
      resolution: task.request?.resolution ?? '720p',
      ratio: task.request?.ratio ?? 'adaptive',
      duration: task.request?.duration ?? 0,
      generateAudio: task.request?.generateAudio ?? false,
    })
    if (
      resolved.providerProfileId !== task.providerProfileId ||
      resolved.providerConnectionId !== task.providerConnectionId ||
      resolved.adapterId !== task.adapterId ||
      resolved.contractVersion !== task.contractVersion ||
      resolved.upstreamModel !== task.upstreamModel ||
      resolved.legacyProvider !== task.provider ||
      task.model !== task.upstreamModel
    ) {
      throw new VideoGenerationConfigError('model_runtime_binding_changed')
    }
    return resolved
  }

  async compileOperation(
    request: VideoGenerationRequest,
    data: VideoToolData,
  ): Promise<{
    request: VideoGenerationRequest
    sources: VideoOperationSource[]
    acceptedRecipe: VideoTaskAcceptedRecipe
  }> {
    const sources: VideoOperationSource[] = data.assetCache.items.flatMap((asset) => {
      const url = asset.assetUrl ?? asset.url
      return url && asset.videoInputMediaFacts
        ? [
            {
              identity: { kind: 'asset' as const, assetId: asset.id },
              url,
              facts: asset.videoInputMediaFacts,
              contentHash: asset.contentHash,
            },
          ]
        : []
    })
    const annotation =
      request.annotationDocument || request.annotationPrompt
        ? await prepareVideoAnnotation(
            request,
            request.mode,
            await this.resolveRequestConfig(request),
            this.options.resolveAnnotation,
            request.prompt,
          )
        : { frames: [] }
    if (request.mode === 'edit' && getVideoModelInputRules(request.model).promptRequired)
      assertVideoAnnotationUserRequirement(request.prompt, annotation, request.annotationPrompt)
    const limits = getVideoModelInputRules(request.model)
    const ordinaryImageHashes = new Set(
      request.content.flatMap((item) =>
        item.type === 'image_url'
          ? [
              data.assetCache.items.find(
                (asset) => asset.assetUrl === item.image_url.url || asset.url === item.image_url.url,
              )?.contentHash,
            ].filter((hash): hash is string => Boolean(hash))
          : [],
      ),
    )
    const newImages = new Set(
      annotation.frames
        .filter((frame) => !ordinaryImageHashes.has(frame.contentHash))
        .map((frame) => frame.contentHash),
    )
    if (request.content.filter((item) => item.type === 'image_url').length + newImages.size > limits.imageMax)
      throw new Error('标注帧与辅助图片超过当前模型的参考图片上限。')
    if (request.annotationDocument) {
      const images = request.content.filter((item) => item.type === 'image_url')
      const imageOrdinals = new Map<string, number>()
      images.forEach((item, index) => {
        const hash = data.assetCache.items.find(
          (asset) => asset.assetUrl === item.image_url.url || asset.url === item.image_url.url,
        )?.contentHash
        if (hash && !imageOrdinals.has(hash)) imageOrdinals.set(hash, index + 1)
      })
      let count = images.length
      for (const frame of annotation.frames)
        if (!imageOrdinals.has(frame.contentHash)) imageOrdinals.set(frame.contentHash, ++count)
      // Reviewed annotation editing permits at most three videos, so all possible
      // source ordinals have identical text length even before transport resolution.
      compileVideoOperationPrompt(
        { ...request, ...(annotation.editRange ? { editRange: annotation.editRange } : {}) },
        1,
        annotation.frames.map((frame) => ({ ...frame, imageOrdinal: imageOrdinals.get(frame.contentHash)! })),
      )
    }
    const resolved = await this.resolveOperationSource?.(request, data)
    let effective = request
    if (resolved) {
      const source = request.primarySource!
      const controlledUrls =
        source.kind === 'video_task'
          ? [`hoodmagic-media://artifact/${source.taskId}`]
          : source.kind === 'asset'
            ? (() => {
                const asset = data.assetCache.items.find((asset) => asset.id === source.assetId)
                return [asset?.assetUrl, asset?.url]
              })()
            : []
      sources.splice(
        0,
        sources.length,
        ...sources.filter(
          (item) =>
            !(item.identity.kind === 'asset' && source.kind === 'asset' && item.identity.assetId === source.assetId),
        ),
        resolved,
      )
      effective = {
        ...request,
        content: request.content.map((item) =>
          item.type === 'video_url' && controlledUrls.includes(item.video_url.url)
            ? { ...item, video_url: { url: resolved.url } }
            : item,
        ),
      }
    }
    // Operation dialogs submit a stable identity, never a provider or local-file URL.
    // Main adds its verified source; existing ordinary references retain their order.
    if (request.primarySource) {
      const identity = request.primarySource
      const primary =
        resolved ??
        sources.find(
          (item) =>
            item.identity.kind === 'asset' && identity.kind === 'asset' && item.identity.assetId === identity.assetId,
        )
      if (
        primary &&
        !effective.content.some((item) => item.type === 'video_url' && item.video_url.url === primary.url)
      ) {
        effective = {
          ...effective,
          content: [
            ...effective.content,
            { type: 'video_url', video_url: { url: primary.url }, role: 'reference_video' },
          ],
        }
      }
    }
    const content: VideoGenerationRequest['content'] = []
    const references: VideoTaskAcceptedReference[] = []
    for (const item of effective.content) {
      const url = this.getMediaUrl(item)
      if (!url?.startsWith('hoodmagic-')) {
        // Account resources retain their receipt in operation parameters, not a fabricated local content hash.
        if (item.type !== 'text')
          references.push(captureAcceptedVideoReference(item, references.length, data.assetCache.items, sources))
        content.push(item)
        continue
      }
      const asset = data.assetCache.items.find((asset) => asset.assetUrl === url || asset.url === url)
      const kind = item.type === 'image_url' ? 'Image' : item.type === 'video_url' ? 'Video' : 'Audio'
      if (!asset || asset.assetType !== kind) throw new Error('参考素材身份不匹配。')
      const resolved = await this.resolveLocalReference?.(asset, data, request)
      if (!resolved || resolved.identity.kind !== 'asset' || resolved.identity.assetId !== asset.id)
        throw new Error('参考素材未能准备完成。')
      sources.push(resolved)
      if (item.type !== 'text')
        references.push(
          captureAcceptedVideoReference(item, references.length, data.assetCache.items, sources, resolved),
        )
      content.push(
        item.type === 'image_url'
          ? { ...item, image_url: { url: resolved.url } }
          : item.type === 'video_url'
            ? { ...item, video_url: { url: resolved.url } }
            : item.type === 'audio_url'
              ? { ...item, audio_url: { url: resolved.url } }
              : item,
      )
    }
    const annotations = []
    const annotationUrls = new Map<string, string>()
    for (const item of content) {
      if (item.type !== 'image_url') continue
      const source = sources.find((source) => source.url === item.image_url.url)
      const asset = data.assetCache.items.find(
        (asset) => asset.assetUrl === item.image_url.url || asset.url === item.image_url.url,
      )
      const hash = source?.contentHash ?? asset?.contentHash
      if (hash) annotationUrls.set(hash, item.image_url.url)
    }
    for (const frame of annotation.frames) {
      const existingUrl = annotationUrls.get(frame.contentHash)
      if (existingUrl) {
        annotations.push({ ...frame, url: existingUrl })
        continue
      }
      const asset = await this.options.resolveAnnotationAsset?.(frame.assetId)
      if (!asset || asset.assetType !== 'Image' || asset.contentHash !== frame.contentHash)
        throw new Error('视频标注参考图不可用。')
      const resolved = await this.resolveLocalReference?.(asset, data)
      if (
        !resolved ||
        resolved.identity.kind !== 'asset' ||
        resolved.identity.assetId !== frame.assetId ||
        (resolved.contentHash && resolved.contentHash !== frame.contentHash)
      )
        throw new Error('视频标注参考图未能准备完成。')
      sources.push(resolved)
      content.push({ type: 'image_url', image_url: { url: resolved.url }, role: 'reference_image' })
      annotationUrls.set(frame.contentHash, resolved.url)
      annotations.push({ ...frame, url: resolved.url })
    }
    const compiled = compileVideoOperation(
      { ...effective, ...(annotation.editRange ? { editRange: annotation.editRange } : {}), content },
      sources,
      annotations,
    )
    // Ordinary bindings were captured before Main-derived annotation burn frames.
    // The native document/version, not those temporary upload URLs, is the recipe.
    const providerMedia=compiled.content.flatMap(item=>{
      if(item.type==='text')return []
      const url=this.getMediaUrl(item)!,source=sources.find(source=>source.url===url),asset=data.assetCache.items.find(asset=>asset.assetUrl===url||asset.url===url)
      const facts=source?.facts ?? asset?.videoInputMediaFacts ?? (asset?.mimeType&&asset.sizeBytes&&asset.width&&asset.height?{mimeType:asset.mimeType,sizeBytes:asset.sizeBytes,width:asset.width,height:asset.height}:undefined)
      const hash=source?.contentHash ?? asset?.contentHash
      return facts&&hash ? [{kind:item.type==='image_url'?'image' as const:item.type==='video_url'?'video' as const:'audio' as const,url,contentIdentity:'sha256:'+hash,...facts,...(source?.generatedBy?{generatedBy:source.generatedBy}:{})}] : []
    })
    return { request: Object.freeze({...compiled,providerMedia}), sources, acceptedRecipe: createAcceptedVideoTaskRecipe(compiled, references) }
  }

  validateAssetReferencesForGeneration(
    request: VideoGenerationRequest,
    data: VideoToolData,
    sources: readonly VideoOperationSource[] = [],
  ): void {
    const assetsByUrl = new Map(
      data.assetCache.items.flatMap((asset) =>
        [asset.assetUrl, asset.url].filter((url): url is string => Boolean(url)).map((url) => [url, asset] as const),
      ),
    )
    const referenceFacts: { kind: 'image' | 'video' | 'audio'; facts: VideoInputMediaFacts }[] = []

    for (const item of request.content) {
      const url = this.getMediaUrl(item)?.trim()

      if (!url) {
        continue
      }

      if (url.startsWith('file://') || /^asset:\/\/local-/i.test(url) || /^[a-z]:\\/i.test(url)) {
        throw new Error(
          '请重新选择可用的本地素材，由应用准备生成引用。',
        )
      }

      {
        const asset = assetsByUrl.get(url)
        const kind = item.type === 'image_url' ? 'image' : item.type === 'video_url' ? 'video' : 'audio'
        const facts =
          sources.find((source) => source.url === url)?.facts ??
          asset?.videoInputMediaFacts ??
          (asset?.width && asset.height && asset.mimeType && asset.sizeBytes
            ? { width: asset.width, height: asset.height, mimeType: asset.mimeType, sizeBytes: asset.sizeBytes }
            : undefined)
        assertVideoModelMediaFacts(facts, kind, request.model)
        if (facts) referenceFacts.push({ kind, facts })
      }

      if (/^asset:\/\//i.test(url)) {
        throw new Error('请通过官方人像入口选择已核验的素材。')
      }
    }
    assertVideoReferenceDurations([...referenceFacts, ...(request.officialAssetReferences ?? []).map(ref => ({kind:ref.mediaKind,facts:ref.mediaFacts}))], request.model, request.duration)
  }

  private async resolveRequestConfig(request: VideoGenerationRequest): Promise<ActiveResolvedVideoGenerationConfig> {
    const modelConfigId = request.modelConfigId?.trim()
    if (!modelConfigId || !this.resolveVideoGenerationConfig) return retired()
    return this.resolveVideoGenerationConfig(modelConfigId)
  }

  private getMediaUrl(item: VideoGenerationRequest['content'][number]): string | undefined {
    if (item.type === 'image_url') {
      return item.image_url.url
    }

    if (item.type === 'video_url') {
      return item.video_url.url
    }

    if (item.type === 'audio_url') {
      return item.audio_url.url
    }

    return undefined
  }
}

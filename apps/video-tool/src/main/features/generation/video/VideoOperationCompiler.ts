import {
  getVideoModelInputRules,
  activeVideoAnnotationPromptBindings,
  isVideoAnnotationDescription,
  parseVideoOperationParameters,
  parseWorkflowMaterialMentions,
  VIDEO_ANNOTATION_COMPILED_PROMPT_MAX_LENGTH,
  type VideoGenerationRequest,
  type VideoPrimarySourceIdentity,
} from '@hoodmagic/video-core'
import type { VideoInputMediaFacts } from '../../../assets/VideoInputMediaFacts'
import { assertVideoAnnotationUserRequirement } from './VideoAnnotationPreparation'

export type VideoOperationSource = Readonly<{
  identity: VideoPrimarySourceIdentity
  url: string
  /** Main-measured hash of the actual uploaded bytes; never parsed from a URL. */
  contentHash?: string | undefined
  generatedBy?: Readonly<{provider:string;model:string;accountScope:string;generatedAt:string}>
  facts?: VideoInputMediaFacts | undefined
}>
const same = (a: VideoPrimarySourceIdentity, b: VideoPrimarySourceIdentity): boolean =>
  a.kind === 'asset' && b.kind === 'asset'
    ? a.assetId === b.assetId
    : a.kind === 'video_task' && b.kind === 'video_task'
      ? a.taskId === b.taskId
      : a.kind === 'generation_artifact' &&
        b.kind === 'generation_artifact' &&
        a.artifactId === b.artifactId &&
        a.runId === b.runId
const fail = (): never => {
  throw Object.assign(new Error('视频操作的主源、范围或参数无效。'), { code: 'video_operation_input_invalid' })
}
const annotationFrameReference = (sourceToken: string, timestamp: number, imageOrdinal: number): string => {
  const seconds = Number(timestamp.toFixed(3)) === timestamp ? timestamp.toFixed(3) : String(timestamp)
  return `@图片${imageOrdinal} 对应主源${sourceToken}第 ${seconds} 秒`
}
/** Pure prompt compilation is also used for pre-upload length admission. */
export const compileVideoOperationPrompt = (
  request: Pick<
    VideoGenerationRequest,
    'mode' | 'model' | 'prompt' | 'extendDirection' | 'editRange' | 'annotationPrompt'
  >,
  ordinal: number,
  annotations: readonly {
    timestamp: number
    imageOrdinal: number
    description?: string
    entryId?: string
    frameId?: string
  }[],
): string => {
  const action = request.mode === 'edit' ? '编辑' : request.extendDirection === 'backward' ? '向前延长' : '向后延长'
  const range = request.editRange
    ? `，编辑时间范围 ${request.editRange.startSeconds}–${request.editRange.endSeconds} 秒`
    : ''
  const sourceToken = request.model.startsWith('wan3.0-video') ? `视频${ordinal}` : `@视频${ordinal}`
  if (request.annotationPrompt) {
    const bindings = new Map(
      activeVideoAnnotationPromptBindings(request.prompt, request.annotationPrompt).map((binding) => [
        binding.bindingId,
        binding,
      ]),
    )
    const body = parseWorkflowMaterialMentions(request.prompt)
      .map((segment) => {
        if (segment.type === 'text') return segment.text
        const binding = bindings.get(segment.bindingId)
        const matched = binding
          ? annotations.filter(
              (frame) =>
                frame.entryId === binding.entryId &&
                frame.frameId === binding.frameId &&
                frame.timestamp === binding.timestamp,
            )
          : []
        if (
          !binding ||
          matched.length !== 1 ||
          !Number.isSafeInteger(matched[0]!.imageOrdinal) ||
          matched[0]!.imageOrdinal < 1
        )
          return fail()
        return annotationFrameReference(sourceToken, binding.timestamp, matched[0]!.imageOrdinal)
      })
      .join('')
    const compiled = `${action}主源${sourceToken}${range}。\n${bindings.size ? '框线、笔迹、箭头及标注文字仅用于定位修改目标，不应出现在成片中。\n' : ''}${body}`
    if (compiled.length > VIDEO_ANNOTATION_COMPILED_PROMPT_MAX_LENGTH)
      throw Object.assign(new Error('编辑要求合计超过 20,000 字符，请缩短提示词。'), {
        code: 'video_annotation_prompt_too_long',
      })
    return compiled
  }
  // Legacy snapshots follow the same read migration order: frame reference and
  // untouched description, then the original body. Explicit prompt schemas
  // above never regain this legacy description authority.
  const parts = annotations.map((frame) => {
    const description = frame.description ?? ''
    if (
      !isVideoAnnotationDescription(description) ||
      !Number.isSafeInteger(frame.imageOrdinal) ||
      frame.imageOrdinal < 1 ||
      !Number.isFinite(frame.timestamp) ||
      frame.timestamp < 0
    )
      return fail()
    return `${annotationFrameReference(sourceToken, frame.timestamp, frame.imageOrdinal)}${description}`
  })
  if (request.prompt.length) parts.push(request.prompt)
  const compiled = `${action}主源${sourceToken}${range}。\n${annotations.length ? '框线、笔迹、箭头及标注文字仅用于定位修改目标，不应出现在成片中。\n' : ''}${parts.join('\n')}`
  if (compiled.length > VIDEO_ANNOTATION_COMPILED_PROMPT_MAX_LENGTH)
    throw Object.assign(new Error('编辑要求合计超过 20,000 字符，请缩短提示词。'), {
      code: 'video_annotation_prompt_too_long',
    })
  return compiled
}

/** Main only: primary identity is verified independently of reference ordering and prompt prose. */
export const compileVideoOperation = (
  request: VideoGenerationRequest,
  sources: readonly VideoOperationSource[],
  annotations: readonly Readonly<{
    url: string
    timestamp: number
    frameId: string
    entryId?: string
    description?: string
  }>[] = [],
): VideoGenerationRequest => {
  if (!parseVideoOperationParameters(request as unknown as Record<string, unknown>)) return fail()
  if (!request.annotationPrompt && request.prompt.includes('{{hoodmagic:')) return fail()
  if (request.mode !== 'edit' && request.mode !== 'extend') return request
  if (!request.primarySource) return fail()
  if (request.mode === 'edit' && getVideoModelInputRules(request.model).promptRequired) {
    assertVideoAnnotationUserRequirement(request.prompt, { frames: annotations }, request.annotationPrompt)
  }
  const matched = sources.filter((source) => same(source.identity, request.primarySource!))
  if (matched.length !== 1) return fail()
  const source = matched[0]!,
    duration = source.facts?.durationSeconds
  if (!Number.isFinite(duration) || duration! <= 0) return fail()
  if (
    request.annotationDocument &&
    source.contentHash &&
    request.annotationDocument.sourceRevision !== source.contentHash
  )
    return fail()
  const videoItems = request.content.filter((item) => item.type === 'video_url')
  const ordinal = videoItems.findIndex((item) => item.type === 'video_url' && item.video_url.url === source.url) + 1
  if (
    !ordinal ||
    videoItems.filter((item) => item.type === 'video_url' && item.video_url.url === source.url).length !== 1
  )
    return fail()
  if (request.model === 'doubao-seedance-2-5-260628' && request.mode === 'edit' && (duration! < 4 || duration! > 30))
    return fail()
  if (request.editRange && (request.editRange.endSeconds > duration! || request.editRange.startSeconds < 0))
    return fail()
  const images = request.content.filter((item) => item.type === 'image_url')
  const mapping = annotations.map((frame) => {
    const matching = images.filter((item) => item.image_url.url === frame.url)
    if (
      matching.length !== 1 ||
      !Number.isFinite(frame.timestamp) ||
      frame.timestamp < 0 ||
      frame.timestamp > duration!
    )
      return fail()
    return { ...frame, imageOrdinal: images.findIndex((item) => item.image_url.url === frame.url) + 1 }
  })
  const compiled = getVideoModelInputRules(request.model).promptRequired ? compileVideoOperationPrompt(request, ordinal, mapping) : ''
  return Object.freeze({
    ...request,
    ...(request.model === 'doubao-seedance-2-5-260628' && request.mode === 'edit'
      ? { ratio: 'adaptive' as const, duration: -1 }
      : {}),
    content: Object.freeze([
      { type: 'text' as const, text: compiled },
      ...request.content.filter((item) => item.type !== 'text'),
    ]) as unknown as VideoGenerationRequest['content'],
  })
}

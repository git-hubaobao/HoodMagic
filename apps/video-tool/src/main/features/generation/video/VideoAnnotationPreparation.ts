import type {
  VideoAnnotationDocumentRef,
  VideoAnnotationPrompt,
  VideoOperationParameters,
  VideoPrimarySourceIdentity,
} from '@hoodmagic/video-core'
import {
  activeVideoAnnotationPromptBindings,
  hasVideoAnnotationUserRequirement,
  isVideoAnnotationDescription,
  isVideoAnnotationEntryId,
  parseWorkflowMaterialMentions,
} from '@hoodmagic/video-core'

export type PreparedVideoAnnotation = Readonly<{
  frames: readonly Readonly<{
    assetId: string
    contentHash: string
    timestamp: number
    frameId: string
    entryId?: string
    description?: string
  }>[]
  editRange?: Readonly<{ startSeconds: number; endSeconds: number }>
}>
export type VideoAnnotationResolver = (
  reference: VideoAnnotationDocumentRef,
  source: VideoPrimarySourceIdentity,
) => Promise<PreparedVideoAnnotation>
export const supportsVideoAnnotationEditing = (binding: {
  adapterId: string
  contractVersion: number
  upstreamModel: string
}): boolean =>
  binding.adapterId === 'volcengine.seedance' &&
  binding.contractVersion === 1 &&
  binding.upstreamModel === 'doubao-seedance-2-5-260628'

/** Main-only document expansion, before quota admission or any reference upload. */
export async function prepareVideoAnnotation(
  parameters: VideoOperationParameters,
  mode: string,
  binding: { adapterId: string; contractVersion: number; upstreamModel: string },
  resolve?: VideoAnnotationResolver,
  prompt = '',
): Promise<PreparedVideoAnnotation> {
  if (!parameters.annotationPrompt && prompt.includes('{{hoodmagic:'))
    throw Object.assign(new Error('视频标注引用缺少提示词绑定。'), { code: 'video_annotation_invalid' })
  const active = parameters.annotationPrompt
    ? activeVideoAnnotationPromptBindings(prompt, parameters.annotationPrompt)
    : undefined
  if (active?.length === 0) return { frames: [], ...(parameters.editRange ? { editRange: parameters.editRange } : {}) }
  if (!parameters.annotationDocument) {
    if (active?.length)
      throw Object.assign(new Error('视频标注引用缺少标注文档。'), { code: 'video_annotation_invalid' })
    return { frames: [] }
  }
  if (mode !== 'edit' || !supportsVideoAnnotationEditing(binding) || !parameters.primarySource || !resolve) {
    throw Object.assign(new Error('当前模型或操作不支持视频标注编辑。'), { code: 'video_annotation_unsupported' })
  }
  const prepared = await resolve(parameters.annotationDocument, parameters.primarySource)
  const ids = new Set<string>()
  const entries = new Set<string>()
  if (!Array.isArray(prepared.frames) || prepared.frames.length > 30)
    throw Object.assign(new Error('视频标注文档无效。'), { code: 'video_annotation_invalid' })
  for (const frame of prepared.frames) {
    if (
      !/^video-annotation-[a-f0-9]{64}$/u.test(frame.assetId) ||
      !/^[a-f0-9]{64}$/u.test(frame.contentHash) ||
      frame.assetId !== `video-annotation-${frame.contentHash}` ||
      !Number.isFinite(frame.timestamp) ||
      frame.timestamp < 0 ||
      !frame.frameId ||
      (frame.entryId !== undefined && (!isVideoAnnotationEntryId(frame.entryId) || entries.has(frame.entryId))) ||
      (frame.description !== undefined && !isVideoAnnotationDescription(frame.description)) ||
      ids.has(frame.frameId)
    ) {
      throw Object.assign(new Error('视频标注文档无效。'), { code: 'video_annotation_invalid' })
    }
    ids.add(frame.frameId)
    if (frame.entryId) entries.add(frame.entryId)
  }
  // The host owns generation configuration. A retained document range is legacy
  // metadata, not authority to restore a range the user changed or cleared.
  const { editRange: _savedRange, ...annotation } = prepared
  if (active) {
    const frames = active.map((binding) => {
      const matches = annotation.frames.filter(
        (frame) => (frame.entryId ?? `frame-${frame.frameId}`) === binding.entryId,
      )
      if (
        binding.sourceRevision !== parameters.annotationDocument!.sourceRevision ||
        matches.length !== 1 ||
        matches[0]!.frameId !== binding.frameId ||
        matches[0]!.timestamp !== binding.timestamp
      )
        throw Object.assign(new Error('视频标注引用与原视频帧不一致。'), { code: 'video_annotation_invalid' })
      return { ...matches[0]!, entryId: binding.entryId, description: '' }
    })
    return { frames, ...(parameters.editRange ? { editRange: parameters.editRange } : {}) }
  }
  return { ...annotation, ...(parameters.editRange ? { editRange: parameters.editRange } : {}) }
}

/** Check only authored text, before any cloud media promotion or request submission. */
export function assertVideoAnnotationUserRequirement(
  prompt: string,
  annotation: { frames: readonly { description?: string }[] },
  annotationPrompt?: VideoAnnotationPrompt,
): void {
  const authored = annotationPrompt
    ? parseWorkflowMaterialMentions(prompt)
        .filter((segment) => segment.type === 'text')
        .map((segment) => segment.text)
        .join('')
    : prompt
  if (!hasVideoAnnotationUserRequirement(authored, annotationPrompt ? [] : annotation.frames)) {
    throw Object.assign(new Error('请填写修改描述。'), {
      code: 'video_annotation_requirement_missing',
    })
  }
}

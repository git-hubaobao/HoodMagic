import type { VideoGenerationMode, VideoOperationParameters } from '@hoodmagic/video-core'
import type { VideoProductPolicy } from '../../../media/registry/VideoProductPolicy'

type Media = Readonly<{ mediaKind: 'image' | 'video' | 'audio'; role?: string }>

/** Validate before resolving external media. Never reinterpret frame roles as references. */
export function videoProductInputIssue(
  policy: VideoProductPolicy,
  controls: VideoOperationParameters & { generationMode: VideoGenerationMode; duration: number; ratio: string },
  references: readonly Media[],
): string | undefined {
  const mode = controls.generationMode
  const registrations = controls.officialRegistrations ?? []
  if (controls.bailian && policy.providerDefinitionId !== 'bailian') return '当前模型不支持百炼参数。'
  if (controls.providerResources?.length || controls.attachments?.length || controls.kling || controls.minimax ||
      controls.extendDirection || controls.motionControl || controls.avatar || controls.lipSync || controls.draft)
    return '当前绑定不支持这些旧视频参数。'
  if (mode !== 'edit' && (controls.primarySource || controls.annotationDocument || controls.annotationPrompt || controls.editRange))
    return '参考模式不能提交编辑源或标注。'
  if (mode === 'text_only') return policy.promptOnly && !references.length && !registrations.length ? undefined : '请接入图片或视频。'
  if (mode !== 'reference' && mode !== 'edit') return '旧视频模式仅保留历史参数。'
  if (mode === 'edit') {
    if (!policy.sourceEdit || !controls.primarySource || !references.some(r => r.mediaKind === 'video')) return '请指定支持编辑的模型和源视频。'
    if ((controls.annotationDocument || controls.annotationPrompt) && !policy.annotationEdit) return '该模型不支持标注编辑。'
    if (controls.ratio !== 'adaptive' || controls.duration !== -1) return '视频编辑必须沿用源视频的比例和时长。'
  }
  if (registrations.length && (mode !== 'reference' || !['doubao-seedance-2-0-260128','doubao-seedance-2-5-260628'].includes(policy.upstreamModel)))
    return '该模型或操作不支持登记素材。'
  // The legacy recipe has no common position for a registration and a local reference.
  if (registrations.length && references.length) return '登记素材和普通素材缺少统一顺序，不能混合提交。'
  const all = [...references, ...registrations]
  if (all.some(r => r.role && r.role !== `reference_${r.mediaKind}`)) return '首尾帧不能自动转换为一般参考。'
  const count = (kind: Media['mediaKind']) => all.filter(r => r.mediaKind === kind).length
  const images = count('image'), videos = count('video'), audio = count('audio')
  if (!images && !videos) return '请接入图片或视频，不能仅使用音频。'
  if (images > policy.imageMax || videos > policy.videoMax || audio > policy.audioMax) return '参考素材数量超过模型限制。'
  if (policy.providerDefinitionId === 'bailian') {
    const allowed = policy.mention === 'character' ? ['negativePrompt','shotType'] : ['negativePrompt','promptExtend','reference']
    if (Object.keys(controls.bailian ?? {}).some(key => !allowed.includes(key))) return '不支持这些百炼参考参数。'
    const first = controls.bailian?.reference?.firstFrameImageIndex
    if (first !== undefined && (policy.mention !== 'typed' || !Number.isInteger(first) || first >= images || first < 0)) return '首帧选择不正确。'
    if (first !== undefined && controls.ratio !== 'adaptive') return '指定首帧后必须沿用首帧比例。'
    const visual = images + videos - Number(first !== undefined)
    if (visual < 1 || visual > policy.visualMax) return '图片和视频参考合计须为 1–5 个（首帧另计）。'
    if (controls.duration < 2 || controls.duration > (videos || policy.mention === 'character' ? 10 : 15)) return '参考视频生成时长不符合当前模型限制。'
    const voices = controls.bailian?.reference?.voices ?? []
    if (voices.some(v => v.audioIndex >= audio || (v.mediaKind === 'image' ? v.referenceIndex >= images || v.referenceIndex === first : v.referenceIndex >= videos)) ||
      new Set(voices.map(v => v.audioIndex)).size !== audio || new Set(voices.map(v => `${v.mediaKind}:${v.referenceIndex}`)).size !== voices.length)
      return '请将每条参考音频绑定到有效的视觉参考。'
  }
  return undefined
}

/** Snapshot ordinals are per-kind; Wan 2.6 counts all visual URLs in one sequence. */
export function wanReferencePrompt(prompt: string, references: readonly Media[],
  mentions: readonly { mediaKind: string; ordinal: number }[], firstFrame?: number): string {
  const tokens = new Map<string, string>()
  const counts = { image: 0, video: 0, audio: 0 }
  for (const [index, ref] of references.entries()) {
    const kind = ref.mediaKind
    const ordinal = ++counts[kind]
    if (!mentions.some(m => m.mediaKind === kind && m.ordinal === ordinal)) continue
    const token = `${kind === 'image' ? '图' : kind === 'video' ? '视频' : '音频'}${ordinal}`
    tokens.set(token, firstFrame === undefined ? `character${index + 1}` : kind !== 'image' || ordinal <= firstFrame ? token :
      ordinal === firstFrame + 1 ? '首帧' : `图${ordinal - 1}`)
  }
  return prompt.replace(/(?:视频|图|音频)\d+/gu, token => tokens.get(token) ?? token)
}

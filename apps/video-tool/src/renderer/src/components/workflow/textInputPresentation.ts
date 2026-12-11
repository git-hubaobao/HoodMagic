import type { InterfaceLanguage } from '@hoodmagic/storage'
import {
  resolveTextExecutionParameters,
  resolveWorkflowTextInputPolicy,
  textGenerationInputLimits,
  type WorkflowDocument,
  type WorkflowTextGenerationAttachment,
  type WorkflowTextGenerationNode,
} from '@hoodmagic/video-core'
import { matchesWorkflowProviderModelIdentity } from '../../workflow/mediaModelCapabilities'
import type { WorkflowTextModelOption } from './workflowNodeModels'

export const textInputPolicyForNode = (
  node: WorkflowTextGenerationNode,
  models: readonly WorkflowTextModelOption[] = [],
) => resolveWorkflowTextInputPolicy(models.find((model) => matchesWorkflowProviderModelIdentity(node.data, model)))

export const textInputProcessingLabel = (
  kind: WorkflowTextGenerationAttachment['kind'] | 'text',
  language: InterfaceLanguage,
  mode?: string,
): string =>
  mode === 'native' && (kind === 'video' || kind === 'audio')
    ? language === 'zh' ? (kind === 'video' ? '原生视频理解 · 上传完整原件' : '原生音频理解 · 上传完整原件') : (kind === 'video' ? 'Native video understanding · full original' : 'Native audio understanding · full original') :
  (language === 'zh'
    ? {
        image: '图片理解',
        video: '抽帧分析 · 仅画面，不分析声音',
        audio: '转写后生成 · 仅讲话内容',
        markdown: 'Markdown 上下文',
        document: '文档上下文',
        text: '文字上下文',
      }
    : {
        image: 'Image understanding',
        video: 'Frame analysis · visuals only, audio excluded',
        audio: 'Transcribe then generate · speech only',
        markdown: 'Markdown context',
        document: 'Document context',
        text: 'Text context',
      })[kind]

export const textInputUnsupportedMessage = (kind: 'image' | 'video' | 'audio', language: InterfaceLanguage): string =>
  language === 'zh'
    ? kind === 'audio'
      ? '请选择音频理解或转写模型；素材已保留，可查看供应商设置。'
      : kind === 'video'
        ? '当前文本模型尚未配置图片理解能力，无法抽帧分析视频；素材已保留。'
        : '当前文本模型尚未配置图片理解能力；素材已保留。'
    : kind === 'audio'
      ? 'Select an audio understanding or transcription model. The material is retained; provider settings are available.'
      : kind === 'video'
        ? 'This text model has no configured image understanding for video frame analysis; the material is retained.'
        : 'This text model has no configured image understanding; the material is retained.'

export function textInputRunDisabledReason(
  workflow: WorkflowDocument,
  node: WorkflowTextGenerationNode,
  models: readonly WorkflowTextModelOption[] | undefined,
  language: InterfaceLanguage,
): string | undefined {
  const policy = textInputPolicyForNode(node, models)
  try {
    resolveTextExecutionParameters(node.data, policy.parameters)
  } catch {
    return language === 'zh'
      ? '输出预算须为 1–32768 tokens 的整数，随机度须为 0–2；原参数已保留，请明确调整。'
      : 'Output budget must be an integer from 1–32768 tokens and sampling must be within 0–2. Saved values are retained; adjust them explicitly.'
  }
  const attachments = node.data.attachments ?? []
  const edges = workflow.edges.filter((edge) => edge.targetNodeId === node.id && edge.sourceHandle !== 'text')
  if (!attachments.length && !edges.length) return undefined
  const counts = { image: 0, video: 0, audio: 0 }
  for (const attachment of attachments) if (attachment.kind !== 'markdown' && attachment.kind !== 'document') counts[attachment.kind]++
  for (const edge of edges) if (edge.sourceHandle === 'image' || edge.sourceHandle === 'video' || edge.sourceHandle === 'audio') counts[edge.sourceHandle]++
  if (attachments.length + edges.length > textGenerationInputLimits.maxAttachments)
    return language === 'zh'
      ? '文本上下文最多 16 份素材，请解除多余引用。'
      : 'Text context accepts at most 16 materials. Remove extra references.'
  for (const kind of ['image', 'video', 'audio'] as const) {
    if (!counts[kind]) continue
    const rule = policy[kind]
    if (kind === 'audio') {
      const processings = [...attachments.flatMap(item => item.kind === 'audio' ? [item.processing] : []), ...(edges.some(edge => edge.sourceHandle === 'audio') ? [node.data.audioContextProcessing] : [])]
      const transcriber = (id?: string) => models?.some(model => model.id === id && model.inputPolicy?.audio.mode === 'native') === true
      if (processings.some(p => p?.mode === 'native' ? policy.audio.mode !== 'native' : !transcriber(p?.transcriptionModelConfigId))) return textInputUnsupportedMessage('audio', language)
      if (processings.some(p => p?.mode === 'transcription-required') && /音乐|配乐|音色|环境声|声音情绪|\b(?:music|timbre|soundscape|environmental sound|tone of voice)\b/iu.test(node.data.generationPrompt ?? node.data.prompt)) return language === 'zh' ? '转写只处理讲话内容；声音分析请选择原生音频理解。' : 'Transcription handles speech only. Select native audio understanding for sound analysis.'
      continue
    }
    const nativeVideo = kind === 'video' && (attachments.some(item => item.kind === 'video' && item.processing.mode === 'native') || (edges.some(edge => edge.sourceHandle === 'video') && node.data.videoContextProcessing?.mode === 'native'))
    const frameVideo = kind === 'video' && (attachments.some(item => item.kind === 'video' && item.processing.mode !== 'native') || (edges.some(edge => edge.sourceHandle === 'video') && node.data.videoContextProcessing?.mode !== 'native'))
    if (kind === 'video' && nativeVideo && policy.video.nativeSupported !== true)
      return language === 'zh' ? '当前型号不支持已选的原生视频理解；原件和选择均已保留。' : 'This model does not support the selected native video input. Originals and choices are retained.'
    if ((kind === 'video' ? frameVideo && policy.video.mode === 'blocked' : rule.mode === 'blocked' || rule.mode === 'transcription-required'))
      return textInputUnsupportedMessage(kind, language)
    if ('maxReferences' in rule && counts[kind] > rule.maxReferences)
      return language === 'zh'
        ? `当前文本模型最多接收 ${rule.maxReferences} 份${kind === 'image' ? '图片' : kind === 'video' ? '视频' : '音频'}。`
        : `This text model accepts at most ${rule.maxReferences} ${kind} inputs.`
  }
  const attachmentFrames = attachments.reduce(
    (count, item) => count + (item.kind === 'video' && item.processing.mode !== 'native' ? item.processing.maxFrames : 0),
    0,
  )
  const graphFrames =
    (node.data.videoContextProcessing?.mode === 'native' ? 0 : edges.filter((edge) => edge.sourceHandle === 'video').length) *
    (node.data.videoContextProcessing?.maxFrames ??
      Math.min(policy.video.maxSampledFrames, textGenerationInputLimits.maxVideoFrames))
  if (counts.image + attachmentFrames + graphFrames > policy.image.maxReferences)
    return language === 'zh'
      ? `图片与视频采样帧合计最多 ${policy.image.maxReferences} 张，请减少图片或采样帧数。`
      : `Images and sampled video frames accept at most ${policy.image.maxReferences} images in total. Reduce images or frame count.`
  for (const attachment of attachments) {
    if (attachment.kind === 'markdown' || attachment.kind === 'document') continue
    const limit =
      attachment.kind === 'audio' ? (attachment.processing.mode === 'native' ? policy.audio.maxBytes : models?.find(model => model.id === attachment.processing.transcriptionModelConfigId)?.inputPolicy?.audio.maxBytes) ?? textGenerationInputLimits.maxAudioBytes : attachment.kind === 'video' && attachment.processing.mode === 'native' ? policy.video.nativeMaxBytes ?? policy.video.maxBytes : policy[attachment.kind].maxBytes
    if (limit !== undefined && attachment.sizeBytes > limit)
      return language === 'zh'
        ? `${attachment.name} 超过当前文本输入大小限制。`
        : `${attachment.name} exceeds this text input size limit.`
    if (attachment.kind === 'video') {
      const processing = attachment.processing
      if (processing.mode === 'native') {
        if (processing.startSeconds !== 0 || processing.endSeconds !== attachment.durationSeconds)
          return language === 'zh' ? '原生视频理解仅支持完整原件；请重新选择原生模式。' : 'Native video understanding requires the full original. Select native mode again.'
        continue
      }
      const maxSeconds = Math.min(
        policy.video.maxSampledDurationSeconds,
        textGenerationInputLimits.maxVideoSampleSeconds,
      )
      if (
        processing.endSeconds - processing.startSeconds > maxSeconds ||
        processing.maxFrames > Math.min(policy.video.maxSampledFrames, 8)
      )
        return language === 'zh'
          ? `请为 ${attachment.name} 选择不超过 ${maxSeconds} 秒、最多 ${Math.min(policy.video.maxSampledFrames, 8)} 帧的抽帧范围（仅画面）。`
          : `Choose a visual-only range up to ${maxSeconds}s and ${Math.min(policy.video.maxSampledFrames, 8)} frames for ${attachment.name}.`
    }
  }
  const range = node.data.videoContextProcessing
  if (
    counts.video &&
    range && range.mode !== 'native' &&
    (range.endSeconds - range.startSeconds >
      Math.min(policy.video.maxSampledDurationSeconds, textGenerationInputLimits.maxVideoSampleSeconds) ||
      range.maxFrames > Math.min(policy.video.maxSampledFrames, textGenerationInputLimits.maxVideoFrames))
  )
    return language === 'zh'
      ? `视频抽帧区间最多 ${Math.min(policy.video.maxSampledDurationSeconds, textGenerationInputLimits.maxVideoSampleSeconds)} 秒 / ${Math.min(policy.video.maxSampledFrames, textGenerationInputLimits.maxVideoFrames)} 帧；仅分析画面，不分析声音。`
      : `Video frame analysis is limited to a ${Math.min(policy.video.maxSampledDurationSeconds, textGenerationInputLimits.maxVideoSampleSeconds)}s range / ${Math.min(policy.video.maxSampledFrames, textGenerationInputLimits.maxVideoFrames)} frames; audio is excluded.`
  return undefined
}

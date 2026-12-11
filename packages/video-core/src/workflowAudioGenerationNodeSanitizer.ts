import type { WorkflowAudioGenerationNode, WorkflowPosition } from './shared/types/workflow'
import { sanitizeWorkflowAudioParameterState } from './workflowAudioParameterSanitizer'
import { sanitizeWorkflowTransferRecipe } from './workflowTransferRecipe'
import { sanitizeWorkflowRecipeReferenceAssets } from './workflowRecipeReferenceAsset'
import { isWorkflowGenerationNodeLabelMode, normalizeWorkflowGenerationNodeLabel } from './workflowGenerationNodeLabel'
import {
  hasExactKeys,
  hasOwn,
  isBoundedString,
  isNonBlankString,
  sanitizeEmbeddedAsset,
} from './workflowSanitizerPrimitives'

const audioIntents = ['speech', 'sound', 'music', 'video_to_sound', 'text_to_sound'] as const
const musicInputModes = ['description', 'lyrics', 'auto_lyrics'] as const
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
const audioContentFrom = (value: unknown): WorkflowAudioGenerationNode['data']['audioContent'] | undefined => {
  if (!record(value) ||
      !hasExactKeys(value, ['lyrics', 'instrumental', 'musicInputMode'], ['modePrompts', 'speechInstruction']) ||
      typeof value.lyrics !== 'string' || value.lyrics.length > 12_000 ||
      typeof value.instrumental !== 'boolean' ||
      !musicInputModes.includes(value.musicInputMode as (typeof musicInputModes)[number]) ||
      (hasOwn(value, 'speechInstruction') &&
        (typeof value.speechInstruction !== 'string' || value.speechInstruction.length > 2_000))) return undefined
  const drafts = value.modePrompts
  if (drafts !== undefined &&
      (!record(drafts) || Object.keys(drafts).some((key) => !['speech', 'sound', 'music', 'video_to_sound', 'text_to_sound', 'legacySpeech'].includes(key)) ||
        Object.values(drafts).some((draft) => typeof draft !== 'string' || draft.length > 9_999))) return undefined
  return {
    lyrics: value.lyrics,
    instrumental: value.instrumental,
    musicInputMode: value.musicInputMode as 'description' | 'lyrics' | 'auto_lyrics',
    ...(drafts === undefined ? {} : { modePrompts: { ...drafts } }),
    ...(value.speechInstruction === undefined ? {} : { speechInstruction: value.speechInstruction as string }),
  }
}

export const sanitizeWorkflowAudioGenerationNode = (
  input: Readonly<{
    id: string
    position: WorkflowPosition
    groupId?: string
    data: Record<string, unknown>
  }>,
): WorkflowAudioGenerationNode | undefined => {
  if (hasOwn(input.data, 'audioModeDrafts')) {
    const { audioModeDrafts, ...active } = input.data
    if (!record(audioModeDrafts) || Object.keys(audioModeDrafts).some(key => !['speech', 'music', 'video_to_sound', 'text_to_sound'].includes(key))) return undefined
    const drafts: NonNullable<WorkflowAudioGenerationNode['data']['audioModeDrafts']> = {}
    for (const [key, value] of Object.entries(audioModeDrafts)) {
      if (!record(value) || !hasExactKeys(value, ['prompt', 'providerId', 'model'], ['modelConfigId', 'parameterState', 'voice', 'responseFormat', 'speed', 'audioReferenceAssets'])) return undefined
      const parsed = sanitizeWorkflowAudioGenerationNode({ ...input, data: { ...value, label: input.data.label } })
      if (!parsed) return undefined
      const { label: _label, labelMode: _labelMode, ...draft } = parsed.data
      drafts[key as keyof typeof drafts] = { ...draft, prompt: parsed.data.prompt, providerId: parsed.data.providerId, model: parsed.data.model }
    }
    const node = sanitizeWorkflowAudioGenerationNode({ ...input, data: active })
    return node ? { ...node, data: { ...node.data, audioModeDrafts: drafts } } : undefined
  }
  if (hasOwn(input.data, 'transferRecipe')) {
    const transferRecipe = sanitizeWorkflowTransferRecipe(input.data.transferRecipe)
    if (!transferRecipe) return undefined
    const { transferRecipe: _recipe, ...data } = input.data
    const node = sanitizeWorkflowAudioGenerationNode({ ...input, data })
    return node ? { ...node, data: { ...node.data, transferRecipe } } : undefined
  }
  const { data } = input
  const audioReferenceAssets = hasOwn(data, 'audioReferenceAssets') ? sanitizeWorkflowRecipeReferenceAssets(data.audioReferenceAssets, true) : undefined
  const parameterState = hasOwn(data, 'parameterState')
    ? sanitizeWorkflowAudioParameterState(data.parameterState)
    : undefined
  const sourceAsset = hasOwn(data, 'sourceAsset') ? sanitizeEmbeddedAsset(data.sourceAsset) : undefined
  const audioContent = hasOwn(data, 'audioContent') ? audioContentFrom(data.audioContent) : undefined
  const hasVoice = hasOwn(data, 'voice')
  const hasResponseFormat = hasOwn(data, 'responseFormat')
  if (
    !hasExactKeys(
      data,
      ['label', 'prompt'],
      [
        'providerId',
        'model',
        'parameterState',
        'voice',
        'responseFormat',
        'outputAssetId',
        'outputUrl',
        'sourceAsset',
        'speed',
        'labelMode',
        'modelConfigId',
        'audioIntent',
        'audioContent',
        'audioReferenceAssets',
      ],
    ) ||
    !isNonBlankString(data.label, 500) ||
    (hasOwn(data, 'labelMode') && !isWorkflowGenerationNodeLabelMode(data.labelMode)) ||
    typeof data.prompt !== 'string' ||
    data.prompt.length > 9_999 ||
    (hasOwn(data, 'audioIntent') &&
      !audioIntents.includes(data.audioIntent as (typeof audioIntents)[number])) ||
    (hasOwn(data, 'audioContent') && !audioContent) ||
    (hasOwn(data, 'providerId') && (typeof data.providerId !== 'string' || data.providerId.length > 256)) ||
    (hasOwn(data, 'model') && (typeof data.model !== 'string' || data.model.length > 500)) ||
    (hasOwn(data, 'modelConfigId') &&
      (typeof data.modelConfigId !== 'string' ||
        data.modelConfigId.length > 256 ||
        data.modelConfigId !== data.modelConfigId.trim() ||
        (data.modelConfigId !== '' && !isNonBlankString(data.modelConfigId, 256)) ||
        (data.modelConfigId === '' &&
          ((hasOwn(data, 'providerId') && data.providerId !== '') || (hasOwn(data, 'model') && data.model !== ''))))) ||
    (hasOwn(data, 'parameterState') && !parameterState) ||
    (hasOwn(data, 'audioReferenceAssets') && !audioReferenceAssets) ||
    hasVoice !== hasResponseFormat ||
    (hasVoice && (typeof data.voice !== 'string' || data.voice.length > 256)) ||
    (hasResponseFormat && !['mp3', 'wav', 'aac', 'flac', 'opus', 'pcm'].includes(data.responseFormat as string)) ||
    (hasOwn(data, 'speed') &&
      (!hasVoice ||
        typeof data.speed !== 'number' ||
        !Number.isFinite(data.speed) ||
        data.speed <= 0 ||
        data.speed > 10)) ||
    (hasOwn(data, 'outputAssetId') && !isNonBlankString(data.outputAssetId, 256)) ||
    (hasOwn(data, 'outputUrl') && !isBoundedString(data.outputUrl)) ||
    hasOwn(data, 'outputAssetId') !== hasOwn(data, 'outputUrl') ||
    (hasOwn(data, 'sourceAsset') && !sourceAsset)
  ) {
    return undefined
  }
  const normalizedLabel = normalizeWorkflowGenerationNodeLabel({
    nodeType: 'audio_generation',
    nodeId: input.id,
    label: data.label,
    ...(hasOwn(data, 'labelMode') ? { labelMode: data.labelMode } : {}),
  })
  if (!normalizedLabel) return undefined
  // Keep the displaced speech draft in a finite compatibility archive. The
  // active sound prompt becomes speech without overwriting either old draft.
  const migratedContent = data.audioIntent === 'sound' && audioContent
    ? { ...audioContent, modePrompts: { ...audioContent.modePrompts,
        ...(audioContent.modePrompts?.speech !== undefined && audioContent.modePrompts.legacySpeech === undefined
          ? { legacySpeech: audioContent.modePrompts.speech } : {}), speech: data.prompt } }
    : audioContent
  return {
    id: input.id,
    type: 'audio_generation',
    position: input.position,
    ...(input.groupId === undefined ? {} : { groupId: input.groupId }),
    data: {
      ...normalizedLabel,
      prompt: data.prompt,
      ...(hasOwn(data, 'audioIntent') ? { audioIntent: (data.audioIntent === 'sound' ? 'speech' : data.audioIntent) as 'speech' | 'music' | 'video_to_sound' | 'text_to_sound' } : {}),
      ...(migratedContent ? { audioContent: migratedContent } : {}),
      providerId: hasOwn(data, 'providerId') ? (data.providerId as string) : '',
      model: hasOwn(data, 'model') ? (data.model as string) : '',
      ...(hasOwn(data, 'modelConfigId') ? { modelConfigId: data.modelConfigId as string } : {}),
      ...(parameterState ? { parameterState } : {}),
      ...(audioReferenceAssets ? { audioReferenceAssets } : {}),
      ...(hasVoice ? { voice: data.voice as string } : {}),
      ...(hasResponseFormat
        ? {
            responseFormat: data.responseFormat as NonNullable<WorkflowAudioGenerationNode['data']['responseFormat']>,
          }
        : {}),
      ...(hasOwn(data, 'speed') ? { speed: data.speed as number } : {}),
      ...(sourceAsset ? { sourceAsset } : {}),
      ...(hasOwn(data, 'outputAssetId')
        ? { outputAssetId: data.outputAssetId as string, outputUrl: data.outputUrl as string }
        : {}),
    },
  }
}

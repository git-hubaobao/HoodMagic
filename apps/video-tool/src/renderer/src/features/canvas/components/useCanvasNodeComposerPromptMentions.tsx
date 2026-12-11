import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import type { VideoToolApi } from '../../../../../shared/video'
import type { WorkflowAudioModelOption } from '../../../components/workflow/audioGenerationController'
import type {
  useAudioWorkflowNodeActions,
  useWorkflowNodeActions,
} from '../../../components/workflow/WorkflowNodeComponents'
import { matchesWorkflowVideoModelIdentity } from '../../../workflow/mediaModelCapabilities'
import { useCanvasAudioPromptMentionComposer } from './useCanvasAudioPromptMentionComposer'
import { useCanvasVideoPromptMentionComposer } from './useCanvasVideoPromptMentionComposer'

type GeneratorNode = Extract<WorkflowDocument['nodes'][number], { type: `${string}_generation` }>
type AudioNode = Extract<GeneratorNode, { type: 'audio_generation' }>

/** Prefer the exact configured identity; retain the original legacy pair only for unbound documents. */
export const supportsCanvasAudioPromptMentions = (
  node: AudioNode,
  options: readonly WorkflowAudioModelOption[],
): boolean => {
  const model = node.data.modelConfigId
    ? options.find((option) => option.id === node.data.modelConfigId)
    : options.find((option) => option.providerId === node.data.providerId && option.model === node.data.model)
  return (
    model?.promptReferenceMode === 'ordered_audio_mentions' &&
    model.audioIntent !== 'music' &&
    (model.referencePolicy === undefined ||
      (model.referencePolicy.acceptedMedia.includes('audio') && (model.referencePolicy.maxByMedia.audio ?? 0) > 0))
  )
}
type ComposerMentionApi = Pick<VideoToolApi, 'createTextLibraryItem' | 'exportTextDocument'> &
  Partial<
    Pick<
      VideoToolApi,
      | 'chooseCanvasVideoPromptMaterialMention'
      | 'getVideoPromptMaterialMentionCandidates'
      | 'chooseCanvasAudioPromptMaterialMention'
      | 'getAudioPromptMaterialMentionCandidates'
    >
  >

export const useCanvasNodeComposerPromptMentions = ({
  actions,
  api,
  audioActions,
  audioEditorRef,
  flushWorkflow,
  node,
  onAuthoritativeWorkflow,
  onError,
  onOpenMaterialLibrary,
  onOpenAudioMaterialLibrary,
  onUpdatePrompt,
  promptLabel,
  promptValue,
  videoEditorRef,
}: Readonly<{
  actions: ReturnType<typeof useWorkflowNodeActions>
  api: ComposerMentionApi
  audioActions: ReturnType<typeof useAudioWorkflowNodeActions>
  audioEditorRef: RefObject<HTMLDivElement | null>
  flushWorkflow?: () => Promise<WorkflowDocument>
  node: GeneratorNode
  onAuthoritativeWorkflow?: (workflow: WorkflowDocument) => void
  onError: (message: string) => void
  onOpenMaterialLibrary?: (nodeId: string, serializedPromptWithPlaceholder: string) => void
  /** Audio picker needs its own Main IPC transaction and audio-only drawer target. */
  onOpenAudioMaterialLibrary?: (nodeId: string, serializedPromptWithPlaceholder: string) => void
  onUpdatePrompt: (prompt: string) => void
  promptLabel: string
  promptValue: string
  videoEditorRef: RefObject<HTMLDivElement | null>
}>) => {
  const orderedAudioMentions =
    node.type === 'audio_generation' && supportsCanvasAudioPromptMentions(node, audioActions.modelOptions)
  const videoPromptMention = useCanvasVideoPromptMentionComposer({
    api,
    ariaLabel: promptLabel,
    disabled: actions.mutationsDisabled,
    editorRef: videoEditorRef,
    enabled:
      node.type === 'video_generation' &&
      (node.data.generationMode === undefined || node.data.generationMode === 'reference') &&
      actions.videoModelOptions?.some(
        (option) => matchesWorkflowVideoModelIdentity(node.data, option) && option.supportsOmniReference,
      ) === true,
    ...(flushWorkflow ? { flushWorkflow } : {}),
    language: actions.language,
    ...(onAuthoritativeWorkflow ? { onAuthoritativeWorkflow } : {}),
    onChange: onUpdatePrompt,
    onError,
    ...(onOpenMaterialLibrary && node.type === 'video_generation'
      ? { onOpenLibrary: (prompt: string) => onOpenMaterialLibrary(node.id, prompt) }
      : {}),
    placeholder: promptLabel,
    targetVideoNodeId: node.id,
    value: node.type === 'video_generation' ? promptValue : '',
    workflow: actions.workflow,
  })
  const audioPromptMention = useCanvasAudioPromptMentionComposer({
    api,
    ariaLabel: promptLabel,
    disabled: actions.mutationsDisabled,
    editorRef: audioEditorRef,
    enabled: orderedAudioMentions,
    ...(flushWorkflow ? { flushWorkflow } : {}),
    language: actions.language,
    ...(onAuthoritativeWorkflow ? { onAuthoritativeWorkflow } : {}),
    onChange: onUpdatePrompt,
    onError,
    ...(onOpenAudioMaterialLibrary && node.type === 'audio_generation'
      ? { onOpenLibrary: (prompt: string) => onOpenAudioMaterialLibrary(node.id, prompt) }
      : {}),
    placeholder: promptLabel,
    targetAudioNodeId: node.id,
    value: node.type === 'audio_generation' ? promptValue : '',
    workflow: actions.workflow,
  })
  return { audioPromptMention, orderedAudioMentions, videoPromptMention }
}

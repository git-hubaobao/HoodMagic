import type { WorkflowAudioGenerationNode, WorkflowDocument } from '@hoodmagic/video-core'
import '../../../components/generation/audio-generation-content.css'
import { type JSX, useEffect, useRef, useState } from 'react'
import { LoaderCircle, WandSparkles } from 'lucide-react'
import type { VideoToolApi } from '../../../../../shared/video'
import type {
  AudioGenerationNodePatch,
  WorkflowAudioModelOption,
} from '../../../components/workflow/audioGenerationController'

type Context = Readonly<{
  workflowId: string
  node: WorkflowAudioGenerationNode
  model: WorkflowAudioModelOption | undefined
  disabled: boolean
}>

type Props = Readonly<{
  api: Pick<VideoToolApi, 'writeMiniMaxLyrics'>
  workflow: WorkflowDocument
  node: WorkflowAudioGenerationNode
  modelOptions: readonly WorkflowAudioModelOption[]
  disabled: boolean
  language: 'zh' | 'en'
  flushWorkflow(): Promise<WorkflowDocument>
  onUpdate(nodeId: string, patch: AudioGenerationNodePatch): void
  onError(message: string): void
}>

const supported = (context: Context): boolean =>
  !context.disabled &&
  context.node.data.audioIntent === 'music' &&
  context.node.data.audioContent?.instrumental !== true &&
  Boolean(context.node.data.modelConfigId) &&
  context.model?.id === context.node.data.modelConfigId &&
  context.model?.parameterSchemaId === 'minimax_music_v1' &&
  context.model?.musicInputModes?.includes('auto_lyrics') === true

const draft = (node: WorkflowAudioGenerationNode): string =>
  JSON.stringify({
    id: node.id,
    modelConfigId: node.data.modelConfigId,
    prompt: node.data.prompt,
    audioIntent: node.data.audioIntent,
    content: node.data.audioContent,
  })

const findAudio = (workflow: WorkflowDocument, nodeId: string): WorkflowAudioGenerationNode | undefined =>
  workflow.nodes.find(
    (candidate): candidate is WorkflowAudioGenerationNode =>
      candidate.id === nodeId && candidate.type === 'audio_generation',
  )

/**
 * Called only from the explicit button. Flush first; both Main's revision
 * check and this local context check protect edits made while the provider is
 * running. No generated text is applied to a different model or node.
 */
export const writeCanvasMiniMaxLyrics = async (
  initial: Context,
  options: Pick<Props, 'api' | 'flushWorkflow' | 'onUpdate'> &
    Readonly<{
      latest(): Context | undefined
    }>,
): Promise<'applied' | 'stale' | 'unavailable' | 'busy' | 'provider_failure' | 'permission_denied'> => {
  if (!supported(initial)) return 'unavailable'
  const initialDraft = draft(initial.node)
  const saved = await options.flushWorkflow()
  const persisted = findAudio(saved, initial.node.id)
  const currentAfterFlush = options.latest()
  if (
    saved.id !== initial.workflowId ||
    !persisted ||
    draft(persisted) !== initialDraft ||
    !currentAfterFlush ||
    draft(currentAfterFlush.node) !== initialDraft
  )
    return 'stale'
  const result = await options.api.writeMiniMaxLyrics({
    workflowId: saved.id,
    nodeId: persisted.id,
    expectedWorkflowRevision: saved.revision,
    mode: persisted.data.audioContent?.lyrics?.trim() ? 'edit' : 'write_full_song',
  })
  if (!result.ok) return result.code
  const latest = options.latest()
  if (
    !latest ||
    !supported(latest) ||
    latest.workflowId !== result.workflowId ||
    latest.node.id !== result.nodeId ||
    latest.node.data.modelConfigId !== result.modelConfigId ||
    result.workflowRevision !== saved.revision ||
    draft(latest.node) !== initialDraft
  )
    return 'stale'
  options.onUpdate(latest.node.id, {
    audioContent: {
      ...latest.node.data.audioContent,
      lyrics: result.lyrics,
      instrumental: false,
      musicInputMode: 'lyrics',
    },
  })
  return 'applied'
}

export const CanvasMiniMaxLyricsButton = ({
  api,
  workflow,
  node,
  modelOptions,
  disabled,
  language,
  flushWorkflow,
  onUpdate,
  onError,
}: Props): JSX.Element | null => {
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const context = {
    workflowId: workflow.id,
    node,
    model: modelOptions.find((option) => option.id === node.data.modelConfigId),
    disabled,
  }
  const latest = useRef<Context | undefined>(context)
  latest.current = context
  if (
    context.model?.parameterSchemaId !== 'minimax_music_v1' ||
    !context.model.musicInputModes?.includes('auto_lyrics') ||
    node.data.audioIntent !== 'music'
  )
    return null
  const hasLyrics = Boolean(node.data.audioContent?.lyrics?.trim())
  const label =
    language === 'zh' ? (hasLyrics ? '修改/续写歌词' : '写歌词') : hasLyrics ? 'Edit/continue lyrics' : 'Write lyrics'
  return (
    <div className="audio-music-actions">
      <div className="audio-music-actions__buttons">
        <button
          className="audio-music-action"
          aria-label={label}
          
          aria-busy={pending}
          disabled={disabled || pending || node.data.audioContent?.instrumental === true}
          onClick={() => {
            if (inFlight.current || !supported(context)) return
            inFlight.current = true
            setPending(true)
            void writeCanvasMiniMaxLyrics(context, {
              api,
              flushWorkflow,
              latest: () => (mounted.current ? latest.current : undefined),
              onUpdate,
            })
              .then((status) => {
                if (!mounted.current || status === 'applied') return
                const messages =
                  language === 'zh'
                    ? {
                        stale: '歌词草稿已变化，请重试',
                        unavailable: '当前模型无法写歌词',
                        busy: '正在写歌词',
                        permission_denied: '当前账号未开通歌词服务',
                        provider_failure: '歌词服务暂时不可用',
                      }
                    : {
                        stale: 'Lyrics draft changed. Try again.',
                        unavailable: 'Lyrics are unavailable for this model.',
                        busy: 'Lyrics are already being written.',
                        permission_denied: 'Lyrics service is not enabled for this account.',
                        provider_failure: 'Lyrics service is unavailable.',
                      }
                onError(messages[status])
              })
              .catch(() => {
                if (mounted.current)
                  onError(language === 'zh' ? '歌词服务暂时不可用' : 'Lyrics service is unavailable.')
              })
              .finally(() => {
                inFlight.current = false
                if (mounted.current) setPending(false)
              })
          }}
          type="button"
        >
          {pending ? <LoaderCircle size={14} aria-hidden="true" /> : <WandSparkles size={14} aria-hidden="true" />}
          {pending ? (language === 'zh' ? '写作中…' : 'Writing…') : label}
        </button>
      </div>
    </div>
  )
}

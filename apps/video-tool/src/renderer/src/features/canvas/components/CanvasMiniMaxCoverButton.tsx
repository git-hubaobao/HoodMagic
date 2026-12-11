import type { WorkflowAudioGenerationNode, WorkflowDocument } from '@hoodmagic/video-core'
import { type JSX, useEffect, useRef, useState } from 'react'
import { AudioLines, Check, LoaderCircle } from 'lucide-react'
import type { AudioGenerationNodeViewDto, VideoToolApi } from '../../../../../shared/video'
import type {
  AudioGenerationNodePatch,
  WorkflowAudioModelOption,
} from '../../../components/workflow/audioGenerationController'
import { miniMaxCoverReference } from './miniMaxCoverReference'
import '../../../components/generation/audio-generation-content.css'

type Context = Readonly<{
  workflowId: string
  node: WorkflowAudioGenerationNode
  model: WorkflowAudioModelOption | undefined
  disabled: boolean
  referenceKey?: string | undefined
}>
type Props = Readonly<{
  api: Pick<VideoToolApi, 'miniMaxCover'>
  workflow: WorkflowDocument
  views?: ReadonlyMap<string, AudioGenerationNodeViewDto>
  node: WorkflowAudioGenerationNode
  modelOptions: readonly WorkflowAudioModelOption[]
  disabled: boolean
  language: 'zh' | 'en'
  flushWorkflow(): Promise<WorkflowDocument>
  onUpdate(nodeId: string, patch: AudioGenerationNodePatch): void
  onRun(nodeId: string): void
  onError(message: string): void
  onPreparedChange(prepared: boolean): void
}>
const supported = ({ node, model, disabled }: Context): boolean =>
  !disabled &&
  node.data.audioIntent === 'music' &&
  node.data.audioContent?.instrumental !== true &&
  model?.id === node.data.modelConfigId &&
  model?.supportsCoverPreprocess === true &&
  model?.parameterSchemaId === 'minimax_music_v1'

const draft = (node: WorkflowAudioGenerationNode): string =>
  JSON.stringify({
    id: node.id,
    modelConfigId: node.data.modelConfigId,
    prompt: node.data.prompt,
    audioContent: node.data.audioContent,
    audioIntent: node.data.audioIntent,
    sourceAsset: node.data.sourceAsset,
  })

const unchanged = (initial: Context, latest: Context | undefined): boolean =>
  Boolean(
    latest &&
      supported(latest) &&
      latest.workflowId === initial.workflowId &&
      latest.referenceKey === initial.referenceKey &&
      draft(latest.node) === draft(initial.node),
  )

const findNode = (workflow: WorkflowDocument, id: string): WorkflowAudioGenerationNode | undefined =>
  workflow.nodes.find((node): node is WorkflowAudioGenerationNode => node.id === id && node.type === 'audio_generation')

export const preprocessCanvasMiniMaxCover = async (
  initial: Context,
  options: Pick<Props, 'api' | 'flushWorkflow' | 'onUpdate'> & { latest(): Context | undefined },
): Promise<'prepared' | 'stale' | 'unavailable' | 'busy' | 'expired' | 'permission_denied' | 'provider_failure'> => {
  if (!supported(initial) || !initial.referenceKey) return 'unavailable'
  const original = draft(initial.node)
  const saved = await options.flushWorkflow()
  if (
    saved.id !== initial.workflowId ||
    draft(findNode(saved, initial.node.id) ?? initial.node) !== original ||
    !findNode(saved, initial.node.id) ||
    !unchanged(initial, options.latest())
  )
    return 'stale'
  const result = await options.api.miniMaxCover({
    action: 'preprocess',
    workflowId: saved.id,
    nodeId: initial.node.id,
    expectedWorkflowRevision: saved.revision,
  })
  if (!result.ok) return result.code
  if (result.action !== 'preprocess') return 'unavailable'
  const latest = options.latest()
  if (!latest || !unchanged(initial, latest) || result.workflowRevision !== saved.revision) return 'stale'
  options.onUpdate(initial.node.id, {
    audioContent: {
      ...latest.node.data.audioContent,
      lyrics: result.lyrics,
      instrumental: false,
      musicInputMode: 'lyrics',
    },
  })
  return 'prepared'
}

export const confirmCanvasMiniMaxCover = async (
  initial: Context,
  options: Pick<Props, 'api' | 'flushWorkflow' | 'onRun'> & { latest(): Context | undefined },
): Promise<'started' | 'stale' | 'unavailable' | 'busy' | 'expired' | 'permission_denied' | 'provider_failure'> => {
  if (!supported(initial) || !initial.referenceKey) return 'unavailable'
  const lyrics = initial.node.data.audioContent?.lyrics ?? ''
  if (initial.node.data.audioContent?.musicInputMode !== 'lyrics' || lyrics.length < 10 || lyrics.length > 1000)
    return 'unavailable'
  const original = draft(initial.node)
  const saved = await options.flushWorkflow()
  if (
    saved.id !== initial.workflowId ||
    !findNode(saved, initial.node.id) ||
    draft(findNode(saved, initial.node.id)!) !== original ||
    !unchanged(initial, options.latest())
  )
    return 'stale'
  const result = await options.api.miniMaxCover({
    action: 'confirm',
    workflowId: saved.id,
    nodeId: initial.node.id,
    expectedWorkflowRevision: saved.revision,
  })
  if (!result.ok) return result.code
  const latest = options.latest()
  if (!latest || !unchanged(initial, latest) || result.workflowRevision !== saved.revision) return 'stale'
  options.onRun(initial.node.id)
  return 'started'
}

export const CanvasMiniMaxCoverButton = (props: Props): JSX.Element | null => {
  const [pending, setPending] = useState(false)
  const [preparedFor, setPreparedFor] = useState<string>()
  const inFlight = useRef(false)
  const mounted = useRef(true)
  const notifyPrepared = useRef(props.onPreparedChange)
  notifyPrepared.current = props.onPreparedChange
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      notifyPrepared.current(false)
    }
  }, [])
  const reference = miniMaxCoverReference(props.workflow, props.node, props.views)
  const context: Context = {
    workflowId: props.workflow.id,
    node: props.node,
    model: props.modelOptions.find((option) => option.id === props.node.data.modelConfigId),
    disabled: props.disabled,
    referenceKey: reference.key,
  }
  const preparationKey = JSON.stringify([
    context.workflowId,
    context.node.id,
    context.node.data.modelConfigId,
    context.referenceKey,
    context.node.data.audioIntent,
    context.node.data.audioContent?.instrumental === true,
  ])
  const prepared = preparedFor === preparationKey
  useEffect(() => {
    setPreparedFor(undefined)
    notifyPrepared.current(false)
  }, [preparationKey])
  const latest = useRef<Context>(context)
  latest.current = context
  if (
    context.model?.supportsCoverPreprocess !== true ||
    context.model.parameterSchemaId !== 'minimax_music_v1' ||
    props.node.data.audioIntent !== 'music'
  )
    return null
  const zh = props.language === 'zh'
  const instrumental = props.node.data.audioContent?.instrumental === true
  const canPreprocess = supported(context) && Boolean(reference.key)
  const lyricsLength = props.node.data.audioContent?.lyrics?.length ?? 0
  const canConfirm =
    canPreprocess &&
    props.node.data.audioContent?.musicInputMode === 'lyrics' &&
    lyricsLength >= 10 &&
    lyricsLength <= 1000
  const hint = instrumental
    ? zh
      ? '翻唱需要人声，请先关闭纯音乐。'
      : 'Turn off instrumental mode to create a cover.'
    : reference.issue === 'missing'
      ? zh
        ? '先上传或连接一段参考音频，再预处理提取歌词。'
        : 'Upload or connect one reference audio before extracting lyrics.'
      : reference.issue === 'multiple'
        ? zh
          ? '翻唱仅支持一段参考音频，请移除多余素材。'
          : 'Keep only one reference audio for a cover.'
        : reference.issue === 'invalid'
          ? zh
            ? '参考音频不可用，请重新上传或选择已生成的音频。'
            : 'Reference unavailable. Upload audio or select a completed audio output.'
          : prepared
            ? zh
              ? '已提取歌词，确认前请填写 10–300 字翻唱描述，并检查 10–1000 字歌词。'
              : 'Before confirming, enter a 10–300 character cover description and review the lyrics (10–1000 characters).'
            : zh
              ? '将提取参考音频的特征和歌词，检查后再确认生成。支持 6 秒–6 分钟、50 MB 以内的 MP3 / WAV / FLAC。'
              : 'Extract reference features and lyrics, then review before generation. MP3 / WAV / FLAC, 6 seconds–6 minutes, up to 50 MB.'
  const error = (code: string): void =>
    props.onError(
      (zh
        ? {
            stale: '翻唱草稿或参考已变化，请重新预处理',
            unavailable: '请检查参考音频及翻唱设置；确认生成时需填写 10–1000 字歌词',
            busy: '翻唱前处理正在进行',
            expired: '翻唱特征已过期，请重新前处理',
            permission_denied: '当前账号未开通 MiniMax 音乐服务',
            provider_failure: '翻唱前处理暂时不可用',
          }
        : {
            stale: 'Cover draft or reference changed. Preprocess again.',
            unavailable: 'Check the reference and cover settings. Confirmation requires 10–1000 characters of lyrics.',
            busy: 'Cover preprocessing is already running.',
            expired: 'Cover feature expired. Preprocess again.',
            permission_denied: 'MiniMax Music is unavailable for this account.',
            provider_failure: 'Cover preprocessing is unavailable.',
          })[code as 'stale'] ?? code,
    )
  return (
    <div className="audio-music-actions audio-cover-actions">
      <div className="audio-music-actions__buttons">
        <button
          className="audio-music-action"
          type="button"
          disabled={pending || !canPreprocess}
          title={hint}
          aria-busy={pending}
          onClick={() => {
            if (inFlight.current || !canPreprocess) return
            inFlight.current = true
            setPending(true)
            setPreparedFor(undefined)
            props.onPreparedChange(false)
            void preprocessCanvasMiniMaxCover(context, {
              api: props.api,
              flushWorkflow: props.flushWorkflow,
              latest: () => (mounted.current ? latest.current : undefined),
              onUpdate: props.onUpdate,
            })
              .then((status) => {
                if (!mounted.current) return
                if (status === 'prepared') {
                  setPreparedFor(preparationKey)
                  props.onPreparedChange(true)
                } else error(status)
              })
              .catch(() => {
                if (mounted.current) error('provider_failure')
              })
              .finally(() => {
                inFlight.current = false
                if (mounted.current) setPending(false)
              })
          }}
        >
          {pending ? <LoaderCircle size={14} aria-hidden="true" /> : <AudioLines size={14} aria-hidden="true" />}
          {pending ? (zh ? '处理中…' : 'Processing…') : zh ? '预处理歌曲' : 'Preprocess song'}
        </button>
        {prepared ? (
          <button
            className="audio-music-action"
            type="button"
            disabled={pending || !canConfirm}
            onClick={() => {
              if (inFlight.current || !canConfirm) return
              if (
                !window.confirm(
                  zh
                    ? '确认提交 MiniMax 翻唱生成？此操作可能计费。'
                    : 'Submit MiniMax cover generation? This may incur charges.',
                )
              )
                return
              inFlight.current = true
              setPending(true)
              void confirmCanvasMiniMaxCover(context, {
                api: props.api,
                flushWorkflow: props.flushWorkflow,
                latest: () => (mounted.current ? latest.current : undefined),
                onRun: props.onRun,
              })
                .then((status) => {
                  if (!mounted.current) return
                  if (status === 'started') {
                    setPreparedFor(undefined)
                    props.onPreparedChange(false)
                  } else error(status)
                })
                .catch(() => {
                  if (mounted.current) error('provider_failure')
                })
                .finally(() => {
                  inFlight.current = false
                  if (mounted.current) setPending(false)
                })
            }}
          >
            <Check size={14} aria-hidden="true" />
            {zh ? '确认翻唱生成' : 'Confirm cover generation'}
          </button>
        ) : null}
      </div>
    </div>
  )
}

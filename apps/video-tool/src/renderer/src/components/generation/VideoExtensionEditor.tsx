import type { AssetItem, VideoAnnotationObject } from '@hoodmagic/video-core'
import { ArrowUpRight, Brush, Eraser, MousePointer2, Redo2, Square, Type, Undo2 } from 'lucide-react'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { VideoToolApi } from '../../../../shared/video'
import { getVideoToolApi } from '../../api'
import { useModalFocus } from '../../hooks/useModalFocus'
import { videoEditorCopy } from '../../i18n/features/videoEditor'
import { FormSelect } from '../FormSelect'
import { ComposerPrompt } from './MediaComposer'
import { cloneOperationDraft, type SharedOperationDraft } from './SharedOperationDraft'
import { useVideoAnnotations, type VideoAnnotationApi } from './useVideoAnnotations'
import { VideoAnnotationCanvas } from './VideoAnnotationCanvas'
import type { VideoAnnotationTool } from './videoAnnotationModel'
import { videoPrimarySourceIdentityKey } from './videoPrimarySourceIdentity'
import './video-composer.css'
import './video-annotation-editor.css'

export type VideoAdvancedEditorApi = VideoAnnotationApi &
  Partial<Pick<VideoToolApi, 'importLocalAssets' | 'importVideoDocument'>>

export type VideoAdvancedEditorField = 'annotations' | 'editRange' | 'outputFormat' | 'references' | 'prompt'
export type VideoAdvancedEditorFieldIssue = { message: string; severity: 'info' | 'error' }

export type VideoAdvancedEditorProps = {
  draft: SharedOperationDraft
  allowMaterialChanges?: boolean
  annotationEnabled?: boolean
  onSave(draft: SharedOperationDraft): void | Promise<void>
  onClose(): void
  contextKey: string
  previewUrl?: string | undefined
  chinese?: boolean
  outputFormats?: readonly ('mp4' | 'mov')[] | undefined
  referenceContent?: ReactNode
  assets?: readonly AssetItem[] | undefined
  inputRules?:
    | {
        imageMax?: number
        videoMax?: number
        audioMax?: number
        supportsDocumentAttachments?: boolean
        supportsWebAttachments?: boolean
      }
    | undefined
  /** Modal remains the default for Canvas and the existing Chat composer. */
  presentation?: 'modal' | 'embedded'
  api?: VideoAdvancedEditorApi | undefined
  closeOnSave?: boolean
  onGenerate?(draft: SharedOperationDraft): void | Promise<void>
  prepareDraft?(draft: SharedOperationDraft): SharedOperationDraft
  generateDisabled?: boolean
  generateDisabledReason?: string | undefined
  fieldIssues?: Partial<Record<VideoAdvancedEditorField, VideoAdvancedEditorFieldIssue>> | undefined
  /** The embedded host reports failures from its own save/submit callbacks once. */
  actionErrorOwner?: 'editor' | 'host'
  saveDisabled?: boolean
  onDraftChanged?(draft: SharedOperationDraft): void
  onDirtyChanged?(dirty: boolean): void
  parameterControls?(draft: SharedOperationDraft, update: (patch: Partial<SharedOperationDraft>) => void): ReactNode
  onPlaybackChange?(playing: boolean): void
  pausePlaybackSignal?: number
  reloadSignal?: number
  onMediaError?(): void
  onMediaLoaded?(): void
  onAddReference?(
    draft: SharedOperationDraft,
  ): Promise<Partial<SharedOperationDraft> | undefined> | Partial<SharedOperationDraft> | undefined
}

export function VideoExtensionEditor({
  draft,
  allowMaterialChanges = true,
  annotationEnabled = false,
  onSave,
  onClose,
  contextKey,
  previewUrl,
  chinese = true,
  outputFormats = ['mp4'],
  referenceContent,
  onAddReference,
  assets: hostAssets = [],
  inputRules,
  presentation = 'modal',
  api: injectedApi,
  closeOnSave = presentation === 'modal',
  onGenerate,
  prepareDraft,
  generateDisabled = false,
  generateDisabledReason,
  fieldIssues,
  actionErrorOwner = 'editor',
  saveDisabled = false,
  onDraftChanged,
  onDirtyChanged,
  parameterControls,
  onPlaybackChange,
  pausePlaybackSignal,
  reloadSignal,
  onMediaError,
  onMediaLoaded,
}: VideoAdvancedEditorProps) {
  const [working, setWorkingState] = useState(() => cloneOperationDraft(draft))
  const workingRevision = useRef(0)
  const setWorking = (next: SharedOperationDraft | ((current: SharedOperationDraft) => SharedOperationDraft)) => {
    // Retire an import immediately on authored intent, not only after React
    // commits a render. A change followed by Undo is still a newer revision.
    workingRevision.current++
    setWorkingState(next)
  }
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [documentImportPending, setDocumentImportPending] = useState(false)
  const documentImportPendingRef = useRef(false)
  const documentImportToken = useRef(0)
  const [documentImportNotice, setDocumentImportNotice] = useState('')
  const [action, setAction] = useState<'save' | 'generate'>('save')
  const savedDraft = useRef(JSON.stringify(draft))
  const hostSavePending = useRef(false)
  const [error, setError] = useState('')
  const [promptTouched, setPromptTouched] = useState(false)
  const [referenceOpen, setReferenceOpen] = useState(false)
  const [importedAssets, setImportedAssets] = useState<readonly AssetItem[]>([])
  const assets = [...hostAssets, ...importedAssets.filter((item) => !hostAssets.some((asset) => asset.id === item.id))]
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string>()
  const [tool, setTool] = useState<VideoAnnotationTool>('select')
  const [color, setColor] = useState('#ff4d5e')
  const [lineWidth, setLineWidth] = useState(0.006)
  const [fontSize, setFontSize] = useState(0.045)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [showFrame, setShowFrame] = useState(false)
  const [editingAnnotation, setEditingAnnotation] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const outputFormatId = `video-editor-format-${useId()}`
  const copy = videoEditorCopy(chinese ? 'zh' : 'en')
  const initialContext = useRef(contextKey)
  const initialSource = useRef(videoPrimarySourceIdentityKey(draft.source))
  const alive = useRef(true)
  const validContext =
    initialContext.current === contextKey && initialSource.current === videoPrimarySourceIdentityKey(draft.source)
  const currentValidity = useRef(validContext)
  currentValidity.current = validContext
  const annotations = useVideoAnnotations({
    source: working.source,
    reference: draft.annotationDocument,
    contextKey,
    onError: setError,
    api: injectedApi,
    chinese,
  })
  const selectedAnnotation = showFrame
    ? annotations.frame?.objects.find((item) => item.id === selectedAnnotationId)
    : undefined
  const updateAnnotationStyle = (patch: Partial<Pick<VideoAnnotationObject, 'color' | 'width' | 'fontSize'>>) => {
    if (editingAnnotation || busy || annotations.busy || !selectedAnnotation || !annotations.frame) return
    annotations.change(
      annotations.frame.objects.map((item) => (item.id === selectedAnnotation.id ? { ...item, ...patch } : item)),
    )
  }
  const fieldIssue = (field: VideoAdvancedEditorField): VideoAdvancedEditorFieldIssue | undefined => {
    if (fieldIssues?.[field]) return fieldIssues[field]
    if (
      field === 'annotations' &&
      !annotationEnabled &&
      (annotations.history.present.some((item) => item.objects.length) ||
        (fieldIssues === undefined && working.annotationDocument))
    )
      return { message: copy.annotationsUnsupported, severity: 'error' }
    // Embedded hosts validate against their admitted model. An unchosen model
    // must not be mistaken for an MP4-only model merely due to the UI fallback.
    if (field === 'outputFormat' && fieldIssues === undefined && !outputFormats.includes(working.outputFormat))
      return { message: copy.formatUnsupported, severity: 'error' }
    return undefined
  }
  const hidePristinePrompt = !promptTouched && !working.prompt.trim()
  const feedbackIssue = (field: VideoAdvancedEditorField) =>
    field === 'prompt' && hidePristinePrompt ? undefined : fieldIssue(field)
  const fieldIssueId = (field: VideoAdvancedEditorField) =>
    feedbackIssue(field) ? `${outputFormatId}-${field}-issue` : undefined
  const fieldFeedback = (field: VideoAdvancedEditorField) => {
    const issue = feedbackIssue(field)
    return issue ? (
      <p
        id={fieldIssueId(field)}
        className="video-advanced-editor__field-issue"
        data-field={field}
        data-severity={issue.severity}
        role={issue.severity === 'error' ? 'alert' : undefined}
        // Reuse this field explanation as the keyboard-reachable Generate reason.
        tabIndex={field === generateReasonField ? 0 : undefined}
        data-focus-surface={field === generateReasonField ? 'content' : undefined}
      >
        {issue.message}
      </p>
    ) : null
  }
  const localGenerationIssue = (['annotations', 'editRange', 'outputFormat', 'references', 'prompt'] as const)
    .map(fieldIssue)
    .find((issue) => issue?.severity === 'error')
  const generationBlocked = generateDisabled || !!localGenerationIssue
  const rawGenerateReason =
    onGenerate && generationBlocked ? (generateDisabledReason ?? localGenerationIssue?.message) : undefined
  const pristinePromptBlocked =
    hidePristinePrompt && rawGenerateReason !== undefined && rawGenerateReason === fieldIssue('prompt')?.message
  const generateReason =
    hidePristinePrompt && rawGenerateReason === fieldIssue('prompt')?.message ? undefined : rawGenerateReason
  // Hosts and this editor can describe the same validation issue. Keep its
  // field-local message once, and let Generate refer to that existing feedback.
  // Acceptance/busy reasons still have a separate explanation and lifecycle.
  const generateReasonField = (['annotations', 'editRange', 'outputFormat', 'references', 'prompt'] as const).find(
    (field) => generateReason !== undefined && fieldIssue(field)?.message === generateReason,
  )
  const generateReasonId = generateReasonField ? fieldIssueId(generateReasonField) : `${outputFormatId}-generate-reason`
  const outputFormatIssueId = fieldIssueId('outputFormat')
  const hostDraftKey = JSON.stringify([
    contextKey,
    draft,
    annotations.history.present.map((item) => [item.frame.id, item.objects]),
  ])
  const hostDraftRevision = useRef({ key: hostDraftKey, revision: 0 })
  if (hostDraftRevision.current.key !== hostDraftKey) {
    hostDraftRevision.current = { key: hostDraftKey, revision: hostDraftRevision.current.revision + 1 }
  }
  const callbacks = useRef({ onDraftChanged, onDirtyChanged, onPlaybackChange })
  callbacks.current = { onDraftChanged, onDirtyChanged, onPlaybackChange }
  useEffect(() => {
    callbacks.current.onDraftChanged?.(cloneOperationDraft(working))
  }, [working])
  useEffect(() => {
    if (busy) return
    callbacks.current.onDirtyChanged?.(
      hostSavePending.current || annotations.dirty || JSON.stringify(working) !== savedDraft.current,
    )
  }, [working, annotations.dirty, busy])
  useEffect(() => {
    if (pausePlaybackSignal !== undefined) video.current?.pause()
  }, [pausePlaybackSignal])
  // biome-ignore lint/correctness/useExhaustiveDependencies: A recovery key replaces only the video node, never the editor or annotation history.
  useEffect(() => {
    const player = video.current
    return () => {
      player?.pause()
      callbacks.current.onPlaybackChange?.(false)
    }
  }, [reloadSignal])
  const services = () => injectedApi ?? getVideoToolApi()
  const update = (patch: Partial<SharedOperationDraft>) => setWorking((current) => ({ ...current, ...patch }))
  const importDocument = async () => {
    if (
      documentImportPendingRef.current ||
      busyRef.current ||
      busy ||
      annotations.busy ||
      editingAnnotation ||
      !currentValidity.current ||
      !inputRules?.supportsDocumentAttachments
    )
      return
    documentImportPendingRef.current = true
    setDocumentImportPending(true)
    setDocumentImportNotice('')
    const token = ++documentImportToken.current
    const authoredRevision = workingRevision.current
    const hostRevision = hostDraftRevision.current.revision
    const ownsResult = () =>
      alive.current &&
      currentValidity.current &&
      token === documentImportToken.current &&
      authoredRevision === workingRevision.current &&
      hostRevision === hostDraftRevision.current.revision
    try {
      const service = services()
      if (!service?.importVideoDocument) throw Error('Document import is unavailable')
      const result = await service.importVideoDocument()
      if (!ownsResult()) {
        if (alive.current && currentValidity.current && token === documentImportToken.current)
          setDocumentImportNotice(
            chinese
              ? '草稿已改变，未绑定本次导入的文档。请确认当前内容后重新导入。'
              : 'The draft changed. This imported document was not attached. Review your current edits before importing again.',
          )
        return
      }
      const document = result.document
      if (!result.cancelled && document)
        setWorking((current) => ({
          ...current,
          attachments: [{ kind: 'document_asset', assetId: document.assetId }],
        }))
    } catch {
      if (ownsResult()) setError(chinese ? '文件导入失败' : 'Document import failed')
    } finally {
      if (token === documentImportToken.current) {
        documentImportPendingRef.current = false
        if (alive.current) setDocumentImportPending(false)
      }
    }
  }
  const chooseTool = async (next: VideoAnnotationTool) => {
    if (!annotationEnabled || !working.source || busy || annotations.busy) return
    video.current?.pause()
    setTool(next)
    if (!showFrame || !annotations.frame) {
      const frame = await annotations.capture(video.current?.currentTime ?? time)
      if (frame && currentValidity.current) {
        setTime(frame.timestamp)
        setShowFrame(true)
      }
    }
  }
  const save = async (nextAction: 'save' | 'generate' = 'save') => {
    if (
      busyRef.current ||
      documentImportPendingRef.current ||
      annotations.busy ||
      editingAnnotation ||
      !currentValidity.current ||
      (nextAction === 'generate' && generationBlocked) ||
      (nextAction === 'save' && saveDisabled)
    )
      return
    busyRef.current = true
    setBusy(true)
    setAction(nextAction)
    setError('')
    const annotationCount = annotations.history.present.filter((item) => item.objects.length).length
    const imageCount = assets.filter(
      (asset) => asset.assetType === 'Image' && working.referenceAssetIds?.includes(asset.id),
    ).length
    // Local drafts retain authored annotations even without an admitted model.
    // Provider capacity is generation admission, not local save validity.
    if (nextAction === 'generate' && annotationCount && annotationCount + imageCount > (inputRules?.imageMax ?? 0)) {
      busyRef.current = false
      setBusy(false)
      setError(
        chinese ? '标注帧与参考图片数量超出模型额度' : 'Annotation frames and reference images exceed the model limit',
      )
      return
    }
    if ((annotationCount || working.annotationDocument) && !annotationEnabled && nextAction === 'generate') {
      busyRef.current = false
      setBusy(false)
      setError(
        chinese
          ? '当前模型不支持已有标注，请明确选择支持标注编辑的模型。'
          : 'Choose a model that supports these annotations.',
      )
      return
    }
    if (
      working.editRange &&
      (!Number.isFinite(working.editRange.startSeconds) ||
        !Number.isFinite(working.editRange.endSeconds) ||
        working.editRange.startSeconds < 0 ||
        working.editRange.endSeconds <= working.editRange.startSeconds ||
        working.editRange.endSeconds > (duration || annotations.frame?.frame.durationSeconds || Infinity))
    ) {
      busyRef.current = false
      setBusy(false)
      setError(chinese ? '修改时间范围无效' : 'Invalid edit range')
      return
    }
    let hostActionStarted = false
    try {
      const annotationDocument = await annotations.save(working.editRange)
      if (!alive.current || !currentValidity.current) return
      const collected = cloneOperationDraft({ ...working, ...(annotationDocument ? { annotationDocument } : {}) })
      const produced = prepareDraft ? prepareDraft(collected) : collected
      // Annotation persistence can succeed while the host rejects submission.
      // Keep that exact revision in the local authored draft for Save/retry.
      setWorking(produced)
      hostSavePending.current = true
      hostActionStarted = true
      if (nextAction === 'generate' && onGenerate) await onGenerate(produced)
      else await onSave(produced)
      if (alive.current && currentValidity.current) {
        hostSavePending.current = false
        savedDraft.current = JSON.stringify(produced)
        setWorking(produced)
        if (closeOnSave && nextAction === 'save') onClose()
      }
    } catch {
      if (alive.current && (!hostActionStarted || actionErrorOwner === 'editor'))
        setError(
          chinese ? '保存失败，编辑内容已保留，请重试。' : 'Save failed. Your edits are preserved; please retry.',
        )
    } finally {
      busyRef.current = false
      if (alive.current) setBusy(false)
    }
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      documentImportToken.current++
      documentImportPendingRef.current = false
    }
  }, [])
  useEffect(() => {
    if (!validContext) onClose()
  }, [validContext, onClose])
  const dismiss = () => {
    if (busyRef.current || documentImportPendingRef.current || annotations.busy || editingAnnotation) return
    if (referenceOpen) setReferenceOpen(false)
    else {
      const details = dialog.current?.querySelectorAll<HTMLDetailsElement>('details[open]')
      const top = details?.[details.length - 1]
      if (top) top.open = false
      else onClose()
    }
  }
  useModalFocus({ active: presentation === 'modal', dialogRef: dialog, onClose: dismiss })
  const addReference = async () => {
    if (busyRef.current || documentImportPendingRef.current || busy) return
    if (!onAddReference) {
      setReferenceOpen(!referenceOpen)
      return
    }
    busyRef.current = true
    setBusy(true)
    try {
      const patch = await onAddReference(cloneOperationDraft(working))
      if (alive.current && currentValidity.current && patch) setWorking((current) => ({ ...current, ...patch }))
    } catch {
      if (alive.current) setError(chinese ? '参考素材添加失败' : 'Could not add reference')
    } finally {
      busyRef.current = false
      if (alive.current) setBusy(false)
    }
  }
  const content = (
    <div
      className={`video-advanced-editor${presentation === 'embedded' ? ' video-advanced-editor--embedded' : ''}`}
      data-canvas-composer-portal={presentation === 'modal' ? 'true' : undefined}
      role="dialog"
      aria-modal={presentation === 'modal' ? 'true' : undefined}
      aria-label={chinese ? '高级视频编辑' : 'Advanced video editor'}
      ref={dialog}
      tabIndex={-1}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          event.stopPropagation()
          dismiss()
          return
        }
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
          event.preventDefault()
          event.stopPropagation()
          if (busy || annotations.busy || editingAnnotation) return
          if (event.shiftKey) annotations.redo()
          else annotations.undo()
        }
      }}
    >
      <div className="video-advanced-editor__window">
        {presentation === 'modal' ? (
          <header>
            <h2>{chinese ? '高级编辑' : 'Advanced edit'}</h2>
            <button type="button" aria-label={chinese ? '关闭' : 'Close'} onClick={dismiss}>
              ×
            </button>
          </header>
        ) : null}
        {parameterControls ? (
          <div className="video-advanced-editor__parameters">{parameterControls(working, update)}</div>
        ) : null}
        <div className="video-advanced-editor__preview video-annotation-stage">
          {previewUrl ? (
            // biome-ignore lint/a11y/useMediaCaption: User-provided source has no caption track; preserve its existing audio preview.
            <video
              key={reloadSignal}
              ref={video}
              controls
              playsInline
              src={previewUrl}
              style={{ visibility: showFrame && annotations.frame ? 'hidden' : 'visible' }}
              onLoadedMetadata={(event) =>
                setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)
              }
              onLoadedData={onMediaLoaded}
              onError={onMediaError}
              onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
              onPlay={() => {
                setShowFrame(false)
                callbacks.current.onPlaybackChange?.(true)
              }}
              onPause={() => callbacks.current.onPlaybackChange?.(false)}
              onEnded={() => callbacks.current.onPlaybackChange?.(false)}
            />
          ) : !showFrame || !annotations.frame ? (
            <p>{chinese ? '添加主视频后可预览' : 'Add a primary video to preview'}</p>
          ) : null}
          {showFrame && annotations.frame ? (
            <VideoAnnotationCanvas
              key={annotations.frame.frame.id}
              frame={annotations.frame.frame}
              objects={annotations.frame.objects}
              tool={tool}
              color={color}
              width={lineWidth}
              fontSize={fontSize}
              disabled={busy || annotations.busy}
              chinese={chinese}
              onChange={annotations.change}
              onEditingChange={setEditingAnnotation}
              onToolChange={setTool}
              onSelectionChange={setSelectedAnnotationId}
            />
          ) : null}
        </div>
        <div className="video-annotation-timebar">
          <button
            type="button"
            disabled={editingAnnotation || busy || annotations.busy}
            onClick={() => {
              setShowFrame(false)
              if (video.current) {
                if (video.current.paused) void video.current.play()
                else video.current.pause()
              }
            }}
          >
            {chinese ? '播放 / 暂停' : 'Play / pause'}
          </button>
          <input
            type="range"
            min={0}
            max={duration || annotations.frame?.frame.durationSeconds || 1}
            step={0.01}
            value={time}
            aria-label={chinese ? '视频时间定位' : 'Video time'}
            disabled={editingAnnotation || busy || annotations.busy}
            onChange={(event) => {
              const value = Number(event.target.value)
              video.current?.pause()
              if (video.current) video.current.currentTime = value
              setTime(value)
              setShowFrame(false)
            }}
          />
          <output>
            {duration || annotations.frame ? `${time.toFixed(2)}s` : chinese ? '时长待读取' : 'Duration unavailable'}
          </output>
          <div
            className="video-annotation-keyframes"
            role="toolbar"
            aria-label={chinese ? '已标注时间点' : 'Annotated frames'}
          >
            {annotations.history.present
              .filter((item) => item.objects.length)
              .map((item) => (
                <button
                  key={item.frame.id}
                  type="button"
                  disabled={editingAnnotation || busy || annotations.busy}
                  aria-pressed={showFrame && annotations.frame?.frame.id === item.frame.id}
                  onClick={() => {
                    video.current?.pause()
                    annotations.select(item.frame.id)
                    setTime(item.frame.timestamp)
                    if (video.current) video.current.currentTime = item.frame.timestamp
                    setShowFrame(true)
                  }}
                >
                  <span className="selection-label">{item.frame.timestamp.toFixed(2)}</span>s
                </button>
              ))}
          </div>
        </div>
        <div
          role="toolbar"
          className="video-advanced-editor__tools"
          aria-label={chinese ? '视频编辑工具' : 'Video editing tools'}
          aria-describedby={fieldIssueId('annotations')}
        >
          {[
            { Icon: MousePointer2, key: 'select', zh: '选择', en: 'Select' },
            { Icon: Square, key: 'rectangle', zh: '矩形', en: 'Rectangle' },
            { Icon: Brush, key: 'brush', zh: '画笔', en: 'Brush' },
            { Icon: ArrowUpRight, key: 'arrow', zh: '箭头', en: 'Arrow' },
            { Icon: Type, key: 'text', zh: '文字', en: 'Text' },
            { Icon: Eraser, key: 'erase', zh: '擦除整笔 / 对象', en: 'Erase whole stroke / object' },
          ].map(({ Icon, key, zh, en }) => (
            <button
              type="button"
              key={key}
              className="video-advanced-editor__tool"
              aria-label={chinese ? zh : en}
              aria-pressed={tool === key && showFrame}
              disabled={!annotationEnabled || !working.source || busy || annotations.busy || editingAnnotation}
              title={
                !annotationEnabled
                  ? chinese
                    ? '当前模型暂不支持标注编辑'
                    : 'Annotation editing is not supported by this model'
                  : chinese
                    ? zh
                    : en
              }
              onClick={() => void chooseTool(key as VideoAnnotationTool)}
            >
              <Icon size={16} aria-hidden="true" />
            </button>
          ))}
          <button
            type="button"
            aria-label={chinese ? '撤销标注' : 'Undo annotation'}
            disabled={!annotations.history.past.length || busy || editingAnnotation}
            onClick={annotations.undo}
          >
            <Undo2 size={16} />
          </button>
          <button
            type="button"
            aria-label={chinese ? '重做标注' : 'Redo annotation'}
            disabled={!annotations.history.future.length || busy || editingAnnotation}
            onClick={annotations.redo}
          >
            <Redo2 size={16} />
          </button>
          <details className="video-annotation-options">
            <summary aria-describedby={fieldIssueId('editRange')}>
              {showFrame && (selectedAnnotation || !['select', 'erase'].includes(tool))
                ? chinese
                  ? '样式 / 时间范围'
                  : 'Style / time range'
                : chinese
                  ? '时间范围'
                  : 'Time range'}
            </summary>
            <div>
              {showFrame && (selectedAnnotation || !['select', 'erase'].includes(tool)) ? (
                <>
                  <label>
                    {chinese ? '颜色' : 'Color'}
                    <input
                      type="color"
                      aria-label={chinese ? '标注颜色' : 'Annotation color'}
                      value={selectedAnnotation?.color ?? color}
                      disabled={editingAnnotation || busy || annotations.busy}
                      onChange={(event) => {
                        setColor(event.target.value)
                        updateAnnotationStyle({ color: event.target.value })
                      }}
                    />
                  </label>
                  <label>
                    {chinese ? '线宽' : 'Line width'}
                    <input
                      type="range"
                      min={0.001}
                      max={0.05}
                      step={0.001}
                      value={selectedAnnotation?.width ?? lineWidth}
                      disabled={editingAnnotation || busy || annotations.busy}
                      onChange={(event) => {
                        setLineWidth(Number(event.target.value))
                        updateAnnotationStyle({ width: Number(event.target.value) })
                      }}
                    />
                  </label>
                  <label>
                    {chinese ? '文字大小' : 'Text size'}
                    <input
                      type="range"
                      min={0.01}
                      max={0.2}
                      step={0.005}
                      value={selectedAnnotation?.fontSize ?? fontSize}
                      disabled={editingAnnotation || busy || annotations.busy}
                      onChange={(event) => {
                        setFontSize(Number(event.target.value))
                        updateAnnotationStyle({ fontSize: Number(event.target.value) })
                      }}
                    />
                  </label>
                </>
              ) : null}
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(working.editRange)}
                  disabled={!annotationEnabled}
                  onChange={(event) =>
                    setWorking((current) => {
                      const { editRange: _range, ...rest } = current
                      return event.target.checked
                        ? {
                            ...rest,
                            editRange: {
                              startSeconds: 0,
                              endSeconds: duration || annotations.frame?.frame.durationSeconds || 1,
                            },
                          }
                        : rest
                    })
                  }
                />
                {chinese ? '限定修改时间范围' : 'Limit edit range'}
              </label>
              {working.editRange
                ? (['startSeconds', 'endSeconds'] as const).map((key) => (
                    <label key={key}>
                      {key === 'startSeconds'
                        ? chinese
                          ? '开始秒数'
                          : 'Start seconds'
                        : chinese
                          ? '结束秒数'
                          : 'End seconds'}
                      <input
                        type="number"
                        min={0}
                        max={duration || undefined}
                        step={0.01}
                        value={working.editRange?.[key]}
                        onChange={(event) =>
                          setWorking((current) => ({
                            ...current,
                            editRange: {
                              startSeconds: current.editRange?.startSeconds ?? 0,
                              endSeconds: current.editRange?.endSeconds ?? duration,
                              [key]: Number(event.target.value),
                            },
                          }))
                        }
                      />
                    </label>
                  ))
                : null}
            </div>
          </details>
          <div className="video-advanced-editor__format-field">
            <label className="video-advanced-editor__format" htmlFor={outputFormatId}>
              {chinese ? '输出格式' : 'Output format'}
              <FormSelect
                id={outputFormatId}
                aria-label={chinese ? '输出格式' : 'Output format'}
                {...(outputFormatIssueId ? { 'aria-describedby': outputFormatIssueId } : {})}
                value={working.outputFormat}
                onChange={(event) =>
                  setWorking((current) => ({ ...current, outputFormat: event.target.value as 'mp4' | 'mov' }))
                }
              >
                {(['mp4', 'mov'] as const).map((format) => (
                  <option key={format} value={format} disabled={!outputFormats.includes(format)}>
                    {format.toUpperCase()}
                    {!outputFormats.includes(format) ? (chinese ? '（模型不支持）' : ' (unsupported)') : ''}
                  </option>
                ))}
              </FormSelect>
            </label>
            {fieldFeedback('outputFormat')}
          </div>
          {fieldFeedback('annotations')}
          {fieldFeedback('editRange')}
        </div>
        <div className="video-advanced-editor__dock">
          <div className="video-advanced-editor__references">
            {referenceContent}
            {working.referenceAssetIds?.map((id) => (
              <button
                key={id}
                disabled={!allowMaterialChanges}
                type="button"
                onClick={() =>
                  setWorking((current) => ({
                    ...current,
                    referenceAssetIds: current.referenceAssetIds?.filter((value) => value !== id) ?? [],
                  }))
                }
              >
                {assets.find((item) => item.id === id)?.name ?? (chinese ? '参考素材' : 'Reference')} ×
              </button>
            ))}
          </div>
          {fieldFeedback('references')}
          {referenceOpen && allowMaterialChanges ? (
            <section
              className="video-advanced-editor__reference-picker"
              aria-label={chinese ? '额外素材' : 'Extra material'}
            >
              <div className="video-advanced-editor__reference-heading">
                <strong>{chinese ? '添加额外素材' : 'Add extra material'}</strong>
                <button
                  type="button"
                  aria-label={chinese ? '关闭素材选择' : 'Close material picker'}
                  onClick={() => setReferenceOpen(false)}
                >
                  ×
                </button>
              </div>
              <div className="video-advanced-editor__reference-imports">
                {(['Image', 'Video', 'Audio'] as const).map((assetType, index) => (
                  <button
                    key={assetType}
                    type="button"
                    disabled={
                      busy ||
                      documentImportPending ||
                      (injectedApi !== undefined && !injectedApi.importLocalAssets) ||
                      !(assetType === 'Image'
                        ? inputRules?.imageMax
                        : assetType === 'Video'
                          ? inputRules?.videoMax
                          : inputRules?.audioMax)
                    }
                    title={
                      injectedApi !== undefined && !injectedApi.importLocalAssets
                        ? chinese
                          ? '请从下面的素材库选择已有参考素材'
                          : 'Choose an existing reference from the asset library below'
                        : undefined
                    }
                    onClick={async () => {
                      if (busyRef.current || documentImportPendingRef.current || busy) return
                      busyRef.current = true
                      setBusy(true)
                      try {
                        const result = await services()?.importLocalAssets?.({ assetType, allowMultiple: false })
                        if (alive.current && currentValidity.current && result?.items.length) {
                          setImportedAssets((current) => [...current, ...result.items])
                          setWorking((current) => ({
                            ...current,
                            referenceAssetIds: [
                              ...new Set([
                                ...(current.referenceAssetIds ?? []),
                                ...result.items.map((item) => item.id),
                              ]),
                            ],
                          }))
                        }
                      } catch {
                        if (alive.current) setError(chinese ? '素材导入失败' : 'Material import failed')
                      } finally {
                        busyRef.current = false
                        if (alive.current) setBusy(false)
                      }
                    }}
                  >
                    {chinese ? ['导入图片', '导入视频', '导入音频'][index] : `Import ${assetType.toLowerCase()}`}
                  </button>
                ))}
              </div>
              <FormSelect
                aria-label={chinese ? '选择辅助参考' : 'Choose reference'}
                value=""
                onChange={(event) => {
                  const id = event.target.value
                  if (id)
                    setWorking((current) => ({
                      ...current,
                      referenceAssetIds: [...(current.referenceAssetIds ?? []), id],
                    }))
                }}
              >
                <option value="">{chinese ? '选择辅助参考' : 'Choose reference'}</option>
                {assets
                  .filter(
                    (asset) =>
                      (working.source?.kind !== 'asset' || working.source.assetId !== asset.id) &&
                      !working.referenceAssetIds?.includes(asset.id),
                  )
                  .map((asset) => {
                    const limit =
                      asset.assetType === 'Image'
                        ? inputRules?.imageMax
                        : asset.assetType === 'Video'
                          ? inputRules?.videoMax
                          : asset.assetType === 'Audio'
                            ? inputRules?.audioMax
                            : 0
                    const count =
                      assets.filter(
                        (item) => item.assetType === asset.assetType && working.referenceAssetIds?.includes(item.id),
                      ).length +
                      (asset.assetType === 'Image'
                        ? annotations.history.present.filter((item) => item.objects.length).length
                        : asset.assetType === 'Video'
                          ? 1
                          : 0)
                    return (
                      <option key={asset.id} value={asset.id} disabled={!limit || count >= limit}>
                        {asset.name}
                      </option>
                    )
                  })}
              </FormSelect>
              <details className="video-advanced-editor__attachments">
                <summary>{chinese ? '更多附件' : 'More attachments'}</summary>
                <div>
                  <button
                    type="button"
                    aria-label={chinese ? '文件附件' : 'Document attachment'}
                    disabled={
                      documentImportPending ||
                      busy ||
                      annotations.busy ||
                      editingAnnotation ||
                      !validContext ||
                      !inputRules?.supportsDocumentAttachments ||
                      (injectedApi !== undefined && !injectedApi.importVideoDocument)
                    }
                    onClick={() => void importDocument()}
                  >
                    {documentImportPending
                      ? chinese
                        ? '正在导入文档…'
                        : 'Importing document…'
                      : chinese
                        ? '文件附件'
                        : 'Document attachment'}
                  </button>
                  <input
                    aria-label={chinese ? '网页附件' : 'Web attachment'}
                    type="url"
                    placeholder={chinese ? '网页附件地址' : 'Web attachment URL'}
                    disabled={documentImportPending || busy || !inputRules?.supportsWebAttachments}
                    value={working.attachments?.[0]?.kind === 'web_link' ? working.attachments[0].url : ''}
                    onChange={(event) => {
                      if (documentImportPendingRef.current || busyRef.current) return
                      setWorking((current) => ({
                        ...current,
                        attachments: event.target.value ? [{ kind: 'web_link', url: event.target.value }] : [],
                      }))
                    }}
                  />
                  {working.attachments?.length ? (
                    <button
                      type="button"
                      disabled={documentImportPending || busy}
                      onClick={() => {
                        if (documentImportPendingRef.current || busyRef.current) return
                        setWorking((current) => ({ ...current, attachments: [] }))
                      }}
                    >
                      {chinese ? '移除附件' : 'Remove attachment'}
                    </button>
                  ) : null}
                </div>
              </details>
            </section>
          ) : null}
          <div className="video-advanced-editor__prompt-field" data-focus-surface="content">
            <ComposerPrompt
              data-focus-surface="content"
              aria-label={copy.promptLabel}
              aria-describedby={fieldIssueId('prompt')}
              value={working.prompt}
              onChange={(event) => setWorking((current) => ({ ...current, prompt: event.target.value }))}
              onBlur={() => setPromptTouched(true)}
              placeholder={copy.promptPlaceholder}
            />
            {fieldFeedback('prompt')}
          </div>
          <div className="video-advanced-editor__actions">
            {allowMaterialChanges ? (
              <button
                className="video-reference-add"
                type="button"
                aria-label={chinese ? '添加额外素材' : 'Add extra material'}
                title={chinese ? '添加额外素材' : 'Add extra material'}
                aria-expanded={referenceOpen}
                aria-describedby={fieldIssueId('references')}
                disabled={busy || documentImportPending}
                onClick={() => void addReference()}
              >
                ＋
              </button>
            ) : null}
            <button
              type="button"
              disabled={busy || documentImportPending || annotations.busy || editingAnnotation}
              onClick={dismiss}
            >
              {presentation === 'embedded' ? (chinese ? '返回预览' : 'Back to preview') : chinese ? '取消' : 'Cancel'}
            </button>
            <button
              className={onGenerate ? undefined : 'video-composer-control--primary'}
              data-video-editor-save
              type="button"
              disabled={
                !validContext ||
                busy ||
                documentImportPending ||
                annotations.busy ||
                annotations.loadFailed ||
                editingAnnotation ||
                saveDisabled
              }
              onClick={() => void save()}
            >
              {busy && action === 'save'
                ? chinese
                  ? '保存中…'
                  : 'Saving…'
                : presentation === 'embedded'
                  ? chinese
                    ? '保存草稿'
                    : 'Save draft'
                  : chinese
                    ? '保存'
                    : 'Save'}
            </button>
            {onGenerate ? (
              <button
                className="video-composer-control--primary"
                type="button"
                disabled={
                  !validContext ||
                  busy ||
                  documentImportPending ||
                  annotations.busy ||
                  annotations.loadFailed ||
                  editingAnnotation ||
                  (generationBlocked && !pristinePromptBlocked)
                }
                aria-disabled={pristinePromptBlocked || undefined}
                aria-describedby={
                  pristinePromptBlocked
                    ? `${outputFormatId}-pristine-prompt`
                    : generateReason
                      ? generateReasonId
                      : undefined
                }
                onClick={() => {
                  if (pristinePromptBlocked) {
                    setPromptTouched(true)
                    return
                  }
                  void save('generate')
                }}
              >
                {busy && action === 'generate' ? (chinese ? '提交中…' : 'Submitting…') : chinese ? '生成' : 'Generate'}
              </button>
            ) : null}
          </div>
          {pristinePromptBlocked ? (
            <span id={`${outputFormatId}-pristine-prompt`} className="sr-only">
              {rawGenerateReason}
            </span>
          ) : null}
          {generateReason && !generateReasonField ? (
            <p
              id={generateReasonId}
              className="video-advanced-editor__generate-reason"
              // biome-ignore lint/a11y/noNoninteractiveTabindex: A disabled Generate button cannot receive Tab focus; its short explanation must be keyboard-reachable.
              tabIndex={0}
              data-focus-surface="content"
            >
              {generateReason}
            </p>
          ) : null}
        </div>
        {error ? <p role="alert">{error}</p> : null}
        {documentImportPending ? (
          <output aria-live="polite">
            {chinese
              ? '正在导入文档，完成后可保存草稿或生成。'
              : 'Importing a document. Wait for completion before saving or generating.'}
          </output>
        ) : documentImportNotice ? (
          <output aria-live="polite">{documentImportNotice}</output>
        ) : null}
        {annotations.loadFailed && working.annotationDocument ? (
          <div className="video-advanced-editor__annotation-recovery">
            <p>
              {chinese
                ? '旧标注文档不会自动替换或删除。弃用它只修改当前草稿；保存前仍可放弃更改恢复旧草稿。'
                : 'Saved annotations are never replaced or deleted automatically. Removing the reference only changes this draft; you can discard unsaved changes to restore it.'}
            </p>
            <button
              type="button"
              disabled={busy || annotations.busy}
              onClick={() => {
                setWorking((current) => {
                  const { annotationDocument: _previous, ...next } = current
                  return next
                })
                setShowFrame(false)
                setError('')
              }}
            >
              {chinese ? '从草稿移除旧标注' : 'Remove saved annotations from draft'}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
  return presentation === 'embedded' ? content : createPortal(content, document.body)
}

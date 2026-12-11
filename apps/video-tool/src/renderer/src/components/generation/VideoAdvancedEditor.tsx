import {
  type AssetItem,
  createVideoAnnotationPromptBinding,
  encodeWorkflowMaterialMention,
  migrateVideoAnnotationPrompt,
  type VideoAnnotationFrame,
  type VideoAnnotationKeyframe,
  type VideoAnnotationObject,
  type VideoAnnotationPrompt,
} from '@hoodmagic/video-core'
import {
  ArrowUpRight,
  Brush,
  Check,
  Eraser,
  MousePointer2,
  Pause,
  Play,
  Redo2,
  Square,
  Type,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { VideoToolApi } from '../../../../shared/video'
import { useModalFocus } from '../../hooks/useModalFocus'
import { cloneOperationDraft, type SharedOperationDraft } from './SharedOperationDraft'
import { useVideoAnnotations, type VideoAnnotationApi } from './useVideoAnnotations'
import {
  VideoAnnotationCanvas,
  type VideoAnnotationController,
  type VideoAnnotationInteraction,
} from './VideoAnnotationCanvas'
import { VideoAnnotationSessionInput, type VideoAnnotationSessionInputController } from './VideoAnnotationSessionInput'
import { VideoExtensionEditor } from './VideoExtensionEditor'
import { formatAnnotationTime, type VideoAnnotationTool } from './videoAnnotationModel'
import { formatVideoAnnotationLabelTime } from './videoAnnotationTimeLabel'
import { videoPrimarySourceIdentityKey } from './videoPrimarySourceIdentity'
import './video-composer.css'
import './video-annotation-editor.css'

export type VideoAdvancedEditorApi = VideoAnnotationApi &
  Partial<Pick<VideoToolApi, 'importLocalAssets' | 'importVideoDocument'>>

export type VideoAdvancedEditorField = 'annotations' | 'editRange' | 'outputFormat' | 'references' | 'prompt'
export type VideoAdvancedEditorFieldIssue = { message: string; severity: 'info' | 'error' }

export type VideoAdvancedEditorProps = {
  draft: SharedOperationDraft
  /** Extension retains its independent generation UI. Editing is always local. */
  mode?: 'edit' | 'extend'
  initialFrameId?: string | undefined
  frameSelectionRevision?: number | undefined
  allowMaterialChanges?: boolean
  annotationEnabled?: boolean
  onSave(draft: SharedOperationDraft): void | Promise<void>
  onClose(): void
  /** Reject a host's pending leave intent when the local unadded-content decision is dismissed. */
  onKeepEditing?(): void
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

export function VideoAdvancedEditor(props: VideoAdvancedEditorProps) {
  return props.mode === 'extend' ? <VideoExtensionEditor {...props} /> : <VideoFrameAnnotationEditor {...props} />
}

/** Work on one prompt snapshot; the owner commits its text and image bindings atomically. */
function VideoFrameAnnotationEditor({
  draft,
  onSave,
  onClose,
  onKeepEditing,
  contextKey,
  previewUrl,
  chinese = true,
  presentation = 'modal',
  api,
  closeOnSave = presentation === 'modal',
  actionErrorOwner = 'editor',
  saveDisabled = false,
  onDraftChanged,
  onDirtyChanged,
  onPlaybackChange,
  pausePlaybackSignal,
  reloadSignal,
  onMediaError,
  onMediaLoaded,
  initialFrameId,
  frameSelectionRevision,
}: VideoAdvancedEditorProps) {
  const initial = useRef({
    contextKey,
    sourceKey: videoPrimarySourceIdentityKey(draft.source),
    draft: cloneOperationDraft(draft),
  })
  const validContext =
    contextKey === initial.current.contextKey &&
    videoPrimarySourceIdentityKey(draft.source) === initial.current.sourceKey
  const valid = useRef(validContext)
  valid.current = validContext
  const alive = useRef(true)
  const callbacks = useRef({ onSave, onClose, onKeepEditing, onDraftChanged, onDirtyChanged, onPlaybackChange })
  callbacks.current = { onSave, onClose, onKeepEditing, onDraftChanged, onDirtyChanged, onPlaybackChange }
  const video = useRef<HTMLVideoElement>(null)
  const dialog = useRef<HTMLDivElement>(null)
  const workingConfirmation = useRef<HTMLElement>(null)
  const discardConfirmation = useRef<HTMLDivElement>(null)
  const controller = useRef<VideoAnnotationController>(null)
  const sessionInput = useRef<VideoAnnotationSessionInputController>(null)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(false)
  const [showFrame, setShowFrame] = useState(false)
  const [tool, setTool] = useState<VideoAnnotationTool>('select')
  const [color, setColor] = useState('#ff4d5e')
  const [lineWidth, setLineWidth] = useState(0.006)
  const [fontSize, setFontSize] = useState(0.045)
  const [selectedId, setSelectedId] = useState<string>()
  const [interaction, setInteraction] = useState<VideoAnnotationInteraction>('idle')
  const [operation, setOperation] = useState<'idle' | 'waiting' | 'adding' | 'saving'>('idle')
  const saving = useRef(false)
  const hostPending = useRef(false)
  const [error, setError] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [promptComposing, setPromptComposing] = useState(false)
  const [promptSnapshot, setPromptSnapshot] = useState({
    prompt: initial.current.draft.prompt,
    annotationPrompt: initial.current.draft.annotationPrompt ?? { schemaVersion: 1 as const, bindings: [] },
  })
  const promptSnapshotRef = useRef(promptSnapshot)
  const baselinePrompt = useRef(JSON.stringify(promptSnapshot))
  const promptChanged = useRef(false)
  const updatePrompt = (prompt: string) => {
    const next = { ...promptSnapshotRef.current, prompt }
    promptSnapshotRef.current = next
    setPromptSnapshot(next)
    promptChanged.current = JSON.stringify(next) !== baselinePrompt.current
    callbacks.current.onDirtyChanged?.(promptChanged.current || annotations.hasChanges())
  }
  type Navigation = { kind: 'seek'; time: number } | { kind: 'play' } | { kind: 'frame'; id: string }
  const deferredNavigation = useRef<Navigation | undefined>(undefined)
  const [needsConfirmation, setNeedsConfirmationState] = useState(false)
  const confirmationActive = useRef(false)
  const setNeedsConfirmation = (active: boolean) => {
    confirmationActive.current = active
    setNeedsConfirmationState(active)
  }
  const capturePromise = useRef<Promise<VideoAnnotationFrame | undefined> | undefined>(undefined)
  const intent = useRef(0)
  const annotations = useVideoAnnotations({
    source: initial.current.draft.source,
    reference: initial.current.draft.annotationDocument,
    contextKey: initial.current.contextKey,
    onError: setError,
    api,
    chinese,
    twoLevelConfirmation: true,
    unifiedPrompt: true,
  })
  const migrationCompleted = useRef(Boolean(initial.current.draft.annotationPrompt))
  useEffect(() => {
    if (migrationCompleted.current || !annotations.loaded || annotations.busy || annotations.loadFailed) return
    migrationCompleted.current = true
    const migrated = migrateVideoAnnotationPrompt(initial.current.draft.prompt, annotations.loadedDocument)
    promptSnapshotRef.current = migrated
    baselinePrompt.current = JSON.stringify(migrated)
    setPromptSnapshot(migrated)
  }, [annotations.loaded, annotations.loadedDocument, annotations.busy, annotations.loadFailed])
  const promptMetadata = useRef<{
    annotationPrompt: VideoAnnotationPrompt
    frames: readonly VideoAnnotationKeyframe[]
  }>({
    annotationPrompt: promptSnapshot.annotationPrompt,
    frames: annotations.stagedEntries,
  })
  if (
    promptMetadata.current.annotationPrompt !== promptSnapshot.annotationPrompt ||
    promptMetadata.current.frames !== annotations.stagedEntries
  )
    promptMetadata.current = { annotationPrompt: promptSnapshot.annotationPrompt, frames: annotations.stagedEntries }
  const restorePromptMetadata = (value: unknown) => {
    const restored = value as
      | { annotationPrompt: VideoAnnotationPrompt; frames: readonly VideoAnnotationKeyframe[] }
      | undefined
    if (!restored) return
    annotations.replaceStagedEntries(restored.frames)
    const next = { ...promptSnapshotRef.current, annotationPrompt: restored.annotationPrompt }
    promptSnapshotRef.current = next
    setPromptSnapshot(next)
  }
  const frame = annotations.frame
  const selected = frame?.objects.find((object) => object.id === selectedId)
  const gesturing = interaction === 'drawing' || interaction === 'moving' || interaction === 'resizing'
  const blocked = operation !== 'idle' || annotations.busy || !validContext
  const dirty =
    annotations.dirty ||
    JSON.stringify(promptSnapshot) !== baselinePrompt.current ||
    promptComposing ||
    hostPending.current ||
    interaction === 'text' ||
    operation !== 'idle'
  useEffect(() => {
    callbacks.current.onDirtyChanged?.(dirty)
  }, [dirty])
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      intent.current++
      callbacks.current.onDirtyChanged?.(false)
    }
  }, [])
  useEffect(() => {
    if (!validContext) {
      controller.current?.cancelPendingCommit()
      sessionInput.current?.cancelFlush()
    }
  }, [validContext])
  useEffect(() => {
    if (pausePlaybackSignal !== undefined) video.current?.pause()
  }, [pausePlaybackSignal])
  // biome-ignore lint/correctness/useExhaustiveDependencies: Replacing the media element must release its playback ownership.
  useEffect(() => {
    const player = video.current
    return () => {
      player?.pause()
      callbacks.current.onPlaybackChange?.(false)
    }
  }, [reloadSignal])
  const initiallySelected = useRef(false)
  const frameHintKey = JSON.stringify([initialFrameId, frameSelectionRevision])
  const positionedFrameHint = useRef(frameHintKey)
  useEffect(() => {
    if (initiallySelected.current || !initialFrameId || annotations.busy || !annotations.history.present.length) return
    const requested = annotations.history.present.find(
      (item) => item.frame.id === initialFrameId || item.entryId === initialFrameId,
    )
    if (!requested) return
    initiallySelected.current = true
    setTime(requested.frame.timestamp)
    annotations.select(requested.frame.id)
    setShowFrame(true)
  }, [annotations.busy, annotations.history.present, annotations.select, initialFrameId])
  const commit = async () => {
    try {
      const textCommitted = await (controller.current?.commit() ?? Promise.resolve(true))
      if (!textCommitted) return false
      if (sessionInput.current) updatePrompt(await sessionInput.current.flush())
      if (!alive.current || !valid.current) return false
      if (capturePromise.current) await capturePromise.current
      return true
    } catch {
      if (alive.current)
        setError(
          chinese
            ? '提示词写入失败，文字已保留，请重试；尚未保存或提交。'
            : 'Prompt update failed. Your text is preserved; retry before saving or submitting.',
        )
      return false
    }
  }
  const hasPendingContent = () => annotations.hasWorkingChanges()
  const ensureFrame = (): Promise<VideoAnnotationFrame | undefined> => {
    if (showFrame && frame) return Promise.resolve(frame.frame)
    if (capturePromise.current) return capturePromise.current
    video.current?.pause()
    const requested = video.current?.currentTime ?? time
    const promise = annotations
      .capture(requested, { fresh: true })
      .then((captured) => {
        if (captured && alive.current && valid.current) {
          setTime(captured.timestamp)
          if (!duration) setDuration(captured.durationSeconds)
          setShowFrame(true)
        }
        return captured
      })
      .finally(() => {
        if (capturePromise.current === promise) capturePromise.current = undefined
      })
    capturePromise.current = promise
    return promise
  }
  const chooseTool = async (next: VideoAnnotationTool) => {
    if (saving.current || blocked || gesturing || !initial.current.draft.source) return
    const token = ++intent.current
    if (!(await commit()) || token !== intent.current) return
    const captured = await ensureFrame()
    if (!captured || !alive.current || !valid.current || token !== intent.current) return
    setTool(next)
    if (next === 'text') controller.current?.editSelected()
  }
  const selectFrame = async (id: string) => {
    if (saving.current || blocked || gesturing) return
    const token = ++intent.current
    if (!(await commit()) || token !== intent.current) return
    if (hasPendingContent()) {
      deferredNavigation.current = { kind: 'frame', id }
      setNeedsConfirmation(true)
      return
    }
    const selectedFrame = annotations.history.present.find((item) => item.frame.id === id || item.entryId === id)
    if (!selectedFrame) return
    video.current?.pause()
    annotations.select(selectedFrame.frame.id)
    setSelectedId(undefined)
    setTime(selectedFrame.frame.timestamp)
    if (video.current) video.current.currentTime = selectedFrame.frame.timestamp
    setShowFrame(true)
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: The hint is navigation intent; keep the current commit path without treating its closure as new navigation.
  useEffect(() => {
    if (
      !initialFrameId ||
      positionedFrameHint.current === frameHintKey ||
      !initiallySelected.current ||
      blocked ||
      gesturing
    )
      return
    const requested = annotations.history.present.find(
      (item) => item.frame.id === initialFrameId || item.entryId === initialFrameId,
    )
    if (!requested) return
    positionedFrameHint.current = frameHintKey
    void selectFrame(requested.frame.id)
  }, [initialFrameId, frameHintKey, blocked, gesturing, annotations.history.present])
  const seek = async (value: number) => {
    if (saving.current || operation === 'saving' || gesturing) return
    const token = ++intent.current
    if (!(await commit()) || token !== intent.current) return
    if (hasPendingContent()) {
      deferredNavigation.current = { kind: 'seek', time: value }
      setNeedsConfirmation(true)
      return
    }
    annotations.cancelWorking()
    video.current?.pause()
    if (video.current) video.current.currentTime = value
    setTime(value)
    setShowFrame(false)
    setSelectedId(undefined)
  }
  const play = async () => {
    if (saving.current || blocked || gesturing || !(await commit())) return
    if (hasPendingContent()) {
      deferredNavigation.current = { kind: 'play' }
      setNeedsConfirmation(true)
      return
    }
    annotations.cancelWorking()
    setShowFrame(false)
    if (video.current) {
      if (video.current.paused)
        void video.current.play().catch(() => setError(chinese ? '视频无法播放' : 'Video playback failed'))
      else video.current.pause()
    }
  }
  const resumeNavigation = () => {
    if (hasPendingContent()) {
      setNeedsConfirmation(true)
      return
    }
    const pending = deferredNavigation.current
    deferredNavigation.current = undefined
    setNeedsConfirmation(false)
    // The intent is retained until the frame has been explicitly added or cancelled.
    if (pending?.kind === 'seek') {
      if (video.current) video.current.currentTime = pending.time
      setTime(pending.time)
    } else if (pending?.kind === 'play') {
      void video.current?.play().catch(() => setError(chinese ? '视频无法播放' : 'Video playback failed'))
    } else if (pending?.kind === 'frame') {
      const entry = annotations.history.present.find(
        (item) => item.frame.id === pending.id || item.entryId === pending.id,
      )
      if (entry) {
        annotations.select(entry.frame.id)
        setTime(entry.frame.timestamp)
        setShowFrame(true)
      }
    }
  }
  const adding = useRef(false)
  const add = async () => {
    if (adding.current || saving.current || blocked || gesturing) return
    adding.current = true
    setOperation('waiting')
    try {
      if (!(await commit())) return
      if (!(await ensureFrame()) || !alive.current || !valid.current) return
      setOperation('adding')
      const entry = annotations.addWorking()
      if (!entry) return
      const binding = createVideoAnnotationPromptBinding(entry)
      const old = promptSnapshotRef.current
      const annotationPrompt: VideoAnnotationPrompt = {
        schemaVersion: 1,
        bindings: [...old.annotationPrompt.bindings.filter((item) => item.bindingId !== binding.bindingId), binding],
      }
      const frames = [
        ...annotations.stagedEntries.filter((item) => (item.entryId ?? `frame-${item.frame.id}`) !== binding.entryId),
        entry,
      ]
      const metadata = { annotationPrompt, frames }
      const exists = old.prompt.includes(encodeWorkflowMaterialMention(binding.bindingId))
      if (exists) sessionInput.current?.commitSnapshot(old.prompt, metadata)
      else sessionInput.current?.insertReference(binding.bindingId, { bindings: annotationPrompt.bindings, metadata })
      setShowFrame(false)
      setSelectedId(undefined)
      setTool('select')
      resumeNavigation()
    } catch {
      if (alive.current)
        setError(
          chinese ? '添加失败，当前帧和提示词仍保留，请重试。' : 'Add failed. Your frame and prompt are preserved.',
        )
    } finally {
      adding.current = false
      if (alive.current) setOperation('idle')
    }
  }
  const cancelFrame = () => {
    if (blocked || adding.current || saving.current || sessionInput.current?.isComposing) return
    const textCancelled = controller.current?.cancel()
    // The controller preserves a live composition session and returns false.
    // Keep its DOM mounted until composition ends; idle false is safe to cancel.
    if (interaction === 'text' && !textCancelled) return
    annotations.cancelWorking()
    setShowFrame(false)
    setSelectedId(undefined)
    setTool('select')
    resumeNavigation()
  }
  const discardPending = () => {
    if (blocked || sessionInput.current?.isComposing) return
    const textCancelled = controller.current?.cancel()
    if (interaction === 'text' && !textCancelled) return
    annotations.cancelWorking()
    setShowFrame(false)
    setSelectedId(undefined)
    setTool('select')
    resumeNavigation()
  }
  const keepEditing = () => {
    if (!confirmationActive.current) return
    deferredNavigation.current = undefined
    setNeedsConfirmation(false)
    callbacks.current.onKeepEditing?.()
    // Wait until the decision root releases inert/focus ownership before restoring the text caret.
    requestAnimationFrame(() => {
      if (alive.current && valid.current) sessionInput.current?.focus()
    })
  }
  const style = async (patch: Partial<Pick<VideoAnnotationObject, 'color' | 'width' | 'fontSize'>>) => {
    if (blocked || gesturing || !(await commit()) || !frame || !selected) return
    annotations.updateStyle(selected.id, patch)
  }
  const save = async () => {
    if (saving.current || annotations.busy || !valid.current || annotations.loadFailed || gesturing || saveDisabled)
      return
    saving.current = true
    intent.current++
    setOperation('waiting')
    setError('')
    let hostStarted = false
    try {
      if (!(await commit())) return
      if (hasPendingContent()) {
        setNeedsConfirmation(true)
        return
      }
      const snapshot = structuredClone(promptSnapshotRef.current)
      if (
        !snapshot.prompt &&
        !annotations.hasChanges() &&
        JSON.stringify(snapshot) === baselinePrompt.current &&
        !hostPending.current
      )
        return
      setOperation('saving')
      const annotationDocument = await annotations.save(initial.current.draft.editRange, snapshot)
      if (!alive.current || !valid.current) return
      const { annotationDocument: _previous, ...rest } = draft
      const saved = cloneOperationDraft({
        ...rest,
        ...snapshot,
        ...(annotationDocument ? { annotationDocument } : {}),
      })
      hostPending.current = true
      hostStarted = true
      await callbacks.current.onSave(saved)
      if (!alive.current || !valid.current) return
      hostPending.current = false
      baselinePrompt.current = JSON.stringify(snapshot)
      promptChanged.current = false
      callbacks.current.onDirtyChanged?.(false)
      if (closeOnSave) callbacks.current.onClose()
    } catch (failure) {
      if (alive.current && (!hostStarted || actionErrorOwner === 'editor')) {
        const code = String(failure)
        setError(
          code.includes('annotation_target_conflict') || code.includes('annotation_operation_conflict')
            ? chinese
              ? '保存目标已被其他编辑修改。当前内容仍保留，请重新打开原目标以核对最新版本。'
              : 'Another edit changed the saved target. Your edits are preserved; reopen the original target to review its latest version.'
            : code.includes('annotation_source_changed')
              ? chinese
                ? '原视频版本已变化，当前标注仍保留；请重新打开原视频。'
                : 'The original video version changed. Your annotations are preserved; reopen the original video.'
              : code.includes('annotation_target_missing')
                ? chinese
                  ? '原编辑目标已删除，当前内容仍保留；不会自动重建。'
                  : 'The edit target was deleted. Your edits are preserved; it will not be recreated automatically.'
                : chinese
                  ? '保存失败，编辑内容已保留，请重试。'
                  : 'Save failed. Your edits are preserved; please retry.',
        )
      }
    } finally {
      saving.current = false
      if (alive.current) setOperation('idle')
    }
  }
  const dismiss = () => {
    if (saving.current || annotations.busy || sessionInput.current?.isComposing) return
    if (controller.current?.cancel()) return
    if (dirty) setConfirmDiscard(true)
    else callbacks.current.onClose()
  }
  useModalFocus({ active: presentation === 'modal', dialogRef: dialog, onClose: dismiss })
  useModalFocus({ active: needsConfirmation, dialogRef: workingConfirmation, onClose: keepEditing })
  useModalFocus({
    active: confirmDiscard,
    dialogRef: discardConfirmation,
    onClose: () => setConfirmDiscard(false),
  })
  const canSave =
    Boolean(promptSnapshot.prompt) ||
    JSON.stringify(annotations.stagedEntries) !== JSON.stringify(annotations.savedBaseline) ||
    hostPending.current ||
    JSON.stringify(promptSnapshot) !== baselinePrompt.current ||
    annotations.hasWorkingChanges() ||
    interaction === 'text' ||
    promptComposing
  const content = (
    // biome-ignore lint/a11y/noStaticElementInteractions: Embedded content is a labelled group inside the parent's dialog; only the standalone presentation is a dialog. Keyboard isolation is local.
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: Both explicit runtime roles (group and dialog) support the label; aria-modal is only spread onto the standalone dialog.
    <div
      className={`video-advanced-editor video-advanced-editor--annotations${presentation === 'embedded' ? ' video-advanced-editor--embedded' : ''}`}
      data-canvas-composer-portal={presentation === 'modal' ? 'true' : undefined}
      role={presentation === 'embedded' ? 'group' : 'dialog'}
      {...(presentation === 'modal' ? { 'aria-modal': true } : {})}
      aria-label={chinese ? '高级视频编辑' : 'Advanced video editor'}
      ref={dialog}
      tabIndex={-1}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return
        if (event.key === 'Escape') {
          if (presentation === 'embedded') return
          event.preventDefault()
          event.stopPropagation()
          dismiss()
          return
        }
        if (
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement ||
          (event.target instanceof HTMLElement && event.target.isContentEditable)
        ) {
          event.stopPropagation()
          return
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
          event.preventDefault()
          event.stopPropagation()
          if (blocked || interaction !== 'idle') return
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
        <div className="video-advanced-editor__preview video-annotation-stage">
          {previewUrl ? (
            <video
              key={reloadSignal}
              ref={video}
              playsInline
              muted={muted}
              src={previewUrl}
              style={{ visibility: showFrame && frame ? 'hidden' : 'visible' }}
              onLoadedMetadata={(event) =>
                setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)
              }
              onLoadedData={onMediaLoaded}
              onError={onMediaError}
              onTimeUpdate={(event) => {
                if (!showFrame) setTime(event.currentTarget.currentTime)
              }}
              onPlay={() => {
                setPlaying(true)
                setShowFrame(false)
                callbacks.current.onPlaybackChange?.(true)
              }}
              onPause={() => {
                setPlaying(false)
                callbacks.current.onPlaybackChange?.(false)
              }}
              onEnded={() => {
                setPlaying(false)
                callbacks.current.onPlaybackChange?.(false)
              }}
            />
          ) : !showFrame || !frame ? (
            <p>{chinese ? '添加主视频后可预览' : 'Add a primary video to preview'}</p>
          ) : null}
          {showFrame && frame ? (
            <VideoAnnotationCanvas
              key={frame.frame.id}
              controllerRef={controller}
              frame={frame.frame}
              objects={frame.objects}
              tool={tool}
              color={color}
              width={lineWidth}
              fontSize={fontSize}
              disabled={blocked}
              chinese={chinese}
              onChange={annotations.change}
              onEditingChange={() => {}}
              onInteractionChange={setInteraction}
              onToolChange={setTool}
              onSelectionChange={setSelectedId}
            />
          ) : null}
        </div>
        <div className="video-annotation-timebar">
          <button
            type="button"
            aria-label={playing ? (chinese ? '暂停' : 'Pause') : chinese ? '播放' : 'Play'}
            title={playing ? (chinese ? '暂停' : 'Pause') : chinese ? '播放' : 'Play'}
            disabled={blocked || gesturing || !previewUrl}
            onClick={() => void play()}
          >
            {playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
          </button>
          <input
            type="range"
            min={0}
            max={duration || frame?.frame.durationSeconds || 1}
            step={0.001}
            value={time}
            aria-label={chinese ? '视频时间定位' : 'Video time'}
            disabled={blocked || gesturing}
            onChange={(event) => void seek(Number(event.target.value))}
          />
          <output title={formatAnnotationTime(time)}>
            {duration || frame
              ? `${formatVideoAnnotationLabelTime(time)} / ${formatVideoAnnotationLabelTime(duration || frame?.frame.durationSeconds || 0)}`
              : chinese
                ? '时长待读取'
                : 'Duration unavailable'}
          </output>
          <button
            type="button"
            aria-label={muted ? (chinese ? '取消静音' : 'Unmute') : chinese ? '静音' : 'Mute'}
            title={muted ? (chinese ? '取消静音' : 'Unmute') : chinese ? '静音' : 'Mute'}
            aria-pressed={muted}
            disabled={!previewUrl}
            onClick={() => setMuted(!muted)}
          >
            {muted ? <VolumeX size={16} aria-hidden="true" /> : <Volume2 size={16} aria-hidden="true" />}
          </button>
        </div>
        <div
          role="toolbar"
          className="video-advanced-editor__tools"
          aria-label={chinese ? '视频编辑工具' : 'Video editing tools'}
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
              title={chinese ? zh : en}
              aria-pressed={tool === key && showFrame}
              disabled={!initial.current.draft.source || blocked || gesturing}
              onClick={() => void chooseTool(key as VideoAnnotationTool)}
            >
              <Icon size={16} aria-hidden="true" />
            </button>
          ))}
          <button
            type="button"
            aria-label={chinese ? '撤销标注' : 'Undo annotation'}
            title={chinese ? '撤销标注' : 'Undo annotation'}
            disabled={!annotations.canUndo || blocked || interaction !== 'idle' || promptComposing}
            onClick={annotations.undo}
          >
            <Undo2 size={16} />
          </button>
          <button
            type="button"
            aria-label={chinese ? '重做标注' : 'Redo annotation'}
            title={chinese ? '重做标注' : 'Redo annotation'}
            disabled={!annotations.canRedo || blocked || interaction !== 'idle' || promptComposing}
            onClick={annotations.redo}
          >
            <Redo2 size={16} />
          </button>
          {showFrame && (selected || !['select', 'erase'].includes(tool)) ? (
            <div className="video-annotation-style-tools">
              <fieldset className="video-annotation-palette" aria-label={chinese ? '标注颜色' : 'Annotation color'}>
                {['#ff4d5e', '#ffd34e', '#69db7c', '#38a9ff', '#181818', '#ffffff'].map((swatch) => (
                  <button
                    type="button"
                    key={swatch}
                    title={swatch}
                    aria-label={`${chinese ? '标注颜色' : 'Annotation color'} ${swatch}`}
                    aria-pressed={(selected?.color ?? color).toLowerCase() === swatch}
                    style={{ '--swatch': swatch } as React.CSSProperties}
                    disabled={blocked || gesturing}
                    onClick={() => {
                      setColor(swatch)
                      void style({ color: swatch })
                    }}
                  >
                    <span aria-hidden="true" />
                  </button>
                ))}
              </fieldset>
              <details className="video-annotation-options">
                <summary>
                  {(selected?.type ?? tool) === 'text'
                    ? chinese
                      ? '字号'
                      : 'Text size'
                    : chinese
                      ? '线宽'
                      : 'Line width'}
                </summary>
                <div>
                  {(selected?.type ?? tool) !== 'text' ? (
                    <label>
                      {chinese ? '线宽' : 'Line width'}
                      <input
                        type="range"
                        aria-label={chinese ? '线宽' : 'Line width'}
                        min={0.001}
                        max={0.05}
                        step={0.001}
                        value={selected?.width ?? lineWidth}
                        disabled={blocked || gesturing}
                        onChange={(event) => {
                          const value = Number(event.target.value)
                          setLineWidth(value)
                          void style({ width: value })
                        }}
                      />
                    </label>
                  ) : (
                    <label>
                      {chinese ? '文字大小' : 'Text size'}
                      <input
                        type="range"
                        aria-label={chinese ? '文字大小' : 'Text size'}
                        min={0.01}
                        max={0.2}
                        step={0.005}
                        value={selected?.fontSize ?? fontSize}
                        disabled={blocked || gesturing}
                        onChange={(event) => {
                          const value = Number(event.target.value)
                          setFontSize(value)
                          void style({ fontSize: value })
                        }}
                      />
                    </label>
                  )}
                </div>
              </details>
            </div>
          ) : null}
          {showFrame && frame ? (
            <div className="video-annotation-working-actions">
              <button type="button" disabled={blocked} onClick={cancelFrame}>
                <X size={16} aria-hidden="true" />
                {chinese ? '取消' : 'Cancel'}
              </button>
              <button type="button" data-video-editor-add disabled={blocked || gesturing} onClick={() => void add()}>
                <Check size={16} aria-hidden="true" />
                {chinese ? '添加至输入框' : 'Add to input'}
              </button>
            </div>
          ) : null}
        </div>
        <div className="video-advanced-editor__session">
          <VideoAnnotationSessionInput
            controllerRef={sessionInput}
            entries={annotations.stagedEntries}
            value={promptSnapshot.prompt}
            annotationPrompt={promptSnapshot.annotationPrompt}
            onChange={updatePrompt}
            scopeKey={`${initial.current.contextKey}:${initial.current.sourceKey}`}
            historyMetadata={promptMetadata.current}
            onRestoreMetadata={restorePromptMetadata}
            onCompositionChanged={(active) => {
              setPromptComposing(active)
              if (active) callbacks.current.onDirtyChanged?.(true)
            }}
            chinese={chinese}
            disabled={
              operation === 'saving' || annotations.busy || !validContext || annotations.loadFailed || gesturing
            }
            onEdit={(id) => void selectFrame(id)}
            onAddFrame={() => void chooseTool('select')}
            action={
              <button
                className="video-composer-control--primary"
                data-video-editor-save
                type="button"
                disabled={blocked || annotations.loadFailed || gesturing || saveDisabled || !canSave}
                onClick={() => void save()}
              >
                <span className="selection-label">
                  {operation === 'saving'
                    ? chinese
                      ? '保存中…'
                      : 'Saving…'
                    : operation === 'waiting'
                      ? chinese
                        ? '等待输入完成…'
                        : 'Finishing input…'
                      : chinese
                        ? '保存'
                        : 'Save'}
                </span>
              </button>
            }
          />
        </div>
        {needsConfirmation ? (
          <section
            ref={workingConfirmation}
            className="video-annotation-working-notice"
            role="alertdialog"
            aria-modal="true"
            tabIndex={-1}
            data-window-close-decision
            aria-label={chinese ? '处理未添加内容' : 'Resolve unadded content'}
          >
            <p aria-live="polite">
              {chinese
                ? '当前帧标记尚未添加。请选择添加当前帧、继续编辑或放弃未添加标记。'
                : 'The current frame markings have not been added. Add the frame, keep editing, or discard the unadded markings.'}
            </p>
            <div>
              <button type="button" disabled={blocked || gesturing} onClick={() => void add()}>
                {chinese ? '添加当前帧' : 'Add current frame'}
              </button>
              <button type="button" disabled={blocked} onClick={keepEditing}>
                {chinese ? '继续编辑' : 'Keep editing'}
              </button>
              <button type="button" disabled={blocked} onClick={discardPending}>
                {chinese ? '放弃未添加内容' : 'Discard unadded content'}
              </button>
            </div>
          </section>
        ) : null}
        {annotations.busy ? (
          <output aria-live="polite">{chinese ? '正在读取视频帧…' : 'Reading video frame…'}</output>
        ) : null}
        {!validContext ? (
          <p role="alert">
            {chinese
              ? '原来源或编辑目标已改变，当前修改仍保留。请恢复原目标后保存，或明确放弃本次修改。'
              : 'The source or editing target changed. Your edits are preserved. Restore the original target before saving, or explicitly discard these changes.'}
          </p>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
        {confirmDiscard ? (
          <div
            ref={discardConfirmation}
            className="video-annotation-discard"
            role="alertdialog"
            aria-modal="true"
            tabIndex={-1}
            data-window-close-decision
            aria-label={chinese ? '放弃未保存的修改？' : 'Discard unsaved changes?'}
          >
            <p>{chinese ? '放弃未保存的修改？' : 'Discard unsaved changes?'}</p>
            <button type="button" onClick={() => setConfirmDiscard(false)}>
              {chinese ? '继续编辑' : 'Keep editing'}
            </button>
            <button
              type="button"
              onClick={() => {
                callbacks.current.onDirtyChanged?.(false)
                callbacks.current.onClose()
              }}
            >
              {chinese ? '放弃修改' : 'Discard changes'}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
  return presentation === 'embedded' ? content : createPortal(content, document.body)
}

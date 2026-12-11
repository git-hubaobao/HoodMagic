import {
  activeVideoAnnotationPromptBindings,
  type VideoAnnotationKeyframe,
  type VideoAnnotationPrompt,
  videoAnnotationEntryId,
} from '@hoodmagic/video-core'
import { ChevronDown, Plus, Trash2 } from 'lucide-react'
import { type ReactNode, type Ref, useImperativeHandle, useRef, useState } from 'react'
import { UnifiedVideoPromptEditor, type UnifiedVideoPromptEditorHandle } from './UnifiedVideoPromptEditor'
import { VideoAnnotationThumbnail } from './VideoAnnotationObjects'
import { formatAnnotationTime } from './videoAnnotationModel'
import { formatVideoAnnotationLabelTime } from './videoAnnotationTimeLabel'
import './video-annotation-session-input.css'

export type VideoAnnotationSessionInputController = UnifiedVideoPromptEditorHandle & {
  readonly isComposing: boolean
}

/** Image/object snapshots remain session-owned; every editable character belongs to value. */
export function VideoAnnotationSessionInput({
  entries,
  value,
  annotationPrompt,
  onChange,
  onCompositionChanged,
  chinese,
  disabled,
  onEdit,
  onAddFrame,
  controllerRef,
  action,
  scopeKey,
  historyMetadata,
  onRestoreMetadata,
}: {
  entries: readonly VideoAnnotationKeyframe[]
  value: string
  annotationPrompt: VideoAnnotationPrompt
  onChange(value: string): void
  onCompositionChanged?(active: boolean): void
  chinese: boolean
  disabled: boolean
  onEdit(entryId: string): void
  onAddFrame(): void
  controllerRef?: Ref<VideoAnnotationSessionInputController>
  action: ReactNode
  scopeKey: string
  historyMetadata?: unknown
  onRestoreMetadata?(metadata: unknown): void
}) {
  const editor = useRef<UnifiedVideoPromptEditorHandle>(null)
  const composing = useRef(false)
  const [open, setOpen] = useState(false)
  useImperativeHandle(
    controllerRef,
    () => ({
      flush: () => editor.current?.flush() ?? Promise.reject(Error('Video prompt editor unavailable')),
      insertReference: (id, context) => editor.current?.insertReference(id, context),
      removeReference: (id) => editor.current?.removeReference(id),
      commitSnapshot: (text, metadata) => editor.current?.commitSnapshot(text, metadata),
      applySnapshot: (snapshot) => editor.current?.applySnapshot(snapshot),
      focus: () => editor.current?.focus(),
      restoreSelection: (selection) => editor.current?.restoreSelection(selection),
      cancelFlush: () => editor.current?.cancelFlush(),
      getSelection: () => editor.current?.getSelection(),
      getElement: () => editor.current?.getElement() ?? null,
      get isComposing() {
        return composing.current
      },
    }),
    [],
  )
  const activeIds = new Set(activeVideoAnnotationPromptBindings(value, annotationPrompt).map((item) => item.entryId))
  const activeEntries = entries.filter((entry) => activeIds.has(videoAnnotationEntryId(entry)))
  return (
    <div
      className="video-annotation-session-input"
      onPointerDown={(event) => {
        const target = event.target
        if (
          disabled ||
          !(target instanceof HTMLElement) ||
          target.closest('button, input, textarea, select, a, [contenteditable], [role="button"], [role="option"]')
        )
          return
        event.preventDefault()
        editor.current?.focus()
      }}
      onCompositionStartCapture={() => {
        composing.current = true
        onCompositionChanged?.(true)
      }}
      onCompositionEndCapture={() => {
        queueMicrotask(() => {
          composing.current = false
          onCompositionChanged?.(false)
        })
      }}
    >
      <div className="video-annotation-session-input__assets">
        {activeEntries.length ? (
          <button
            type="button"
            className="video-annotation-session-input__stack"
            aria-label={chinese ? '标注图片' : 'Annotation images'}
            aria-expanded={open}
            disabled={disabled}
            onClick={() => setOpen((current) => !current)}
          >
            {activeEntries.slice(-3).map((entry, index) => (
              <span key={videoAnnotationEntryId(entry)} style={{ '--stack-index': index } as React.CSSProperties}>
                <VideoAnnotationThumbnail frame={entry.frame} objects={entry.objects} chinese={chinese} />
              </span>
            ))}
            <small>{activeEntries.length}</small>
            <ChevronDown size={12} />
          </button>
        ) : null}
        <button
          type="button"
          className="video-annotation-session-input__add"
          aria-label={chinese ? '添加视频帧标注' : 'Add a video frame annotation'}
          disabled={disabled}
          onClick={onAddFrame}
        >
          <Plus size={16} />
        </button>
      </div>
      <UnifiedVideoPromptEditor
        ref={editor}
        value={value}
        bindings={annotationPrompt.bindings}
        onChange={onChange}
        chinese={chinese}
        disabled={disabled}
        scopeKey={scopeKey}
        historyMetadata={historyMetadata}
        {...(onRestoreMetadata ? { onRestoreMetadata } : {})}
        onSelectEntry={onEdit}
      />
      <div className="video-annotation-session-input__action">{action}</div>
      {open && activeEntries.length ? (
        <div className="video-annotation-session-input__list">
          {activeEntries.map((entry) => {
            const id = videoAnnotationEntryId(entry)
            const binding = annotationPrompt.bindings.find((item) => item.entryId === id)
            return (
              <div key={id}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setOpen(false)
                    onEdit(id)
                  }}
                >
                  <VideoAnnotationThumbnail frame={entry.frame} objects={entry.objects} chinese={chinese} />
                  <time title={formatAnnotationTime(entry.frame.timestamp)}>
                    {formatVideoAnnotationLabelTime(entry.frame.timestamp)}
                  </time>
                </button>
                <button
                  type="button"
                  disabled={disabled || !binding}
                  aria-label={chinese ? '移除帧引用' : 'Remove frame reference'}
                  onClick={() => {
                    if (binding) editor.current?.removeReference(binding.bindingId)
                    setOpen(false)
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

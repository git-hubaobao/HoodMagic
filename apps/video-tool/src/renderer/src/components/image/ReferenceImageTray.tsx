import {
  type ClipboardEvent,
  type DragEvent,
  forwardRef,
  type JSX,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { formatFileSize, formatMessage, formatNumber, getCopy } from '../../i18n'
import { imageReferenceClipboardFiles, isStagedImageReferenceExpired } from '../../image/imageReferenceModel'
import { ChatMaterialTray } from '../generation/ChatMaterialTray'
import type { ReferenceImageTrayProps } from './ReferenceImageTrayContracts'
import {
  createReferenceImageTrayController,
  type ReferenceImageTrayController,
  type ReferenceTrayFeedback,
} from './referenceImageTrayActions'

export type { ReferenceImageTrayProps } from './ReferenceImageTrayContracts'
export {
  type AcceptStagedReferenceBatchResult,
  acceptStagedReferenceBatch,
  createReferenceImageTrayController,
  type ReferenceImageTrayController,
  type ReferenceImageTrayControllerOptions,
  type ReferenceTrayFeedback,
} from './referenceImageTrayActions'

export const ReferenceImageTray = forwardRef<ReferenceImageTrayController, ReferenceImageTrayProps>(
  function ReferenceImageTray(props, ref): JSX.Element {
    const { items, language, disabled = false } = props
    const copy = getCopy(language).generate.image
    const propsRef = useRef(props)
    propsRef.current = props
    const pickerButtonRef = useRef<HTMLButtonElement | null>(null)
    const removeButtonRefs = useRef(new Map<string, HTMLButtonElement>())
    const pendingFocus = useRef<{ id: string | undefined } | null>(null)
    const [busy, setBusy] = useState(false)
    const [dragActive, setDragActive] = useState(false)
    const [feedback, setFeedback] = useState<ReferenceTrayFeedback>()
    const controllerRef = useRef<ReferenceImageTrayController | null>(null)

    if (controllerRef.current === null) {
      controllerRef.current = createReferenceImageTrayController({
        get language() {
          return propsRef.current.language
        },
        get maxReferenceImages() {
          return propsRef.current.maxReferenceImages
        },
        getItems: () => propsRef.current.items,
        getContext: () => propsRef.current.contextKey,
        isDisabled: () => propsRef.current.disabled === true,
        onPickReferences: () => propsRef.current.onPickReferences(),
        onStageFiles: (files) => propsRef.current.onStageFiles(files),
        onReleaseReferences: (referenceIds) => propsRef.current.onReleaseReferences(referenceIds),
        onChange: (nextItems) => propsRef.current.onChange(nextItems),
        onFeedback: setFeedback,
        onBusyChange: setBusy,
        onFocusTarget: (referenceId) => {
          pendingFocus.current = { id: referenceId }
        },
      })
    }
    const controller = controllerRef.current
    useImperativeHandle(ref, () => controller, [controller])
    // biome-ignore lint/correctness/useExhaustiveDependencies: controlled item changes can remount the target while busy stays false.
    useLayoutEffect(() => {
      const pending = pendingFocus.current
      if (!pending || busy || disabled) return
      // Wait for the release controller's ready commit. Focusing a still-disabled
      // button in an earlier animation frame can silently send focus to the body.
      const next = pending.id === undefined ? pickerButtonRef.current : removeButtonRefs.current.get(pending.id)
      const target = next?.isConnected ? next : pickerButtonRef.current
      if (!target || target.disabled) return
      target.focus({ preventScroll: true })
      pendingFocus.current = null
    }, [busy, disabled, items])

    const stageEventFiles = (files: readonly File[]): void => {
      setDragActive(false)
      void controller.stageFiles(files).finally(() => setDragActive(false))
    }

    const handlePaste = (event: ClipboardEvent<HTMLElement>): void => {
      const files = imageReferenceClipboardFiles(event.clipboardData)
      if (files.length === 0) return
      event.preventDefault()
      stageEventFiles(files)
    }

    const handleDrop = (event: DragEvent<HTMLElement>): void => {
      event.preventDefault()
      event.stopPropagation()
      stageEventFiles(Array.from(event.dataTransfer.files))
    }

    return (
      <section
        aria-busy={busy}
        aria-label={copy.referencesLabel}
        className={`image-reference-tray${dragActive ? ' is-drop-active' : ''}${busy ? ' is-busy' : ''}${feedback?.kind === 'error' ? ' has-error' : ''}`}
        onDragEnter={(event) => {
          event.preventDefault()
          if (!disabled && !busy) setDragActive(true)
        }}
        onDragLeave={() => setDragActive(false)}
        onDragOver={(event) => event.preventDefault()}
        onDrop={handleDrop}
        onPaste={handlePaste}
      >
        <ChatMaterialTray
          key={props.contextKey}
          chinese={language === 'zh'}
          showAdd={props.maxReferenceImages > 0}
          addLabel={copy.addReferences}
          disabled={disabled || busy}
          onAdd={() => void controller.pick()}
          addRef={pickerButtonRef}
          onRemove={(id) => void controller.remove(id)}
          removeRef={(id, element) => {
            if (element === null) removeButtonRefs.current.delete(id)
            else removeButtonRefs.current.set(id, element)
          }}
          items={items.map((item) => {
            const expired = isStagedImageReferenceExpired(item)
            const metadata = formatMessage(copy.referenceMetadata, {
              mimeType: item.mimeType,
              width: formatNumber(item.width, language),
              height: formatNumber(item.height, language),
              size: formatFileSize(item.size, language),
            })
            return {
              id: item.referenceId,
              label: item.name,
              kind: 'Image' as const,
              title: `${item.name} · ${metadata}${expired ? ` · ${copy.referenceExpired}` : ''}`,
              previewUrl: expired ? undefined : item.previewUrl,
              unavailable: expired
                ? copy.referenceExpired
                : !item.previewUrl
                  ? language === 'zh'
                    ? '预览不可用，请重新添加'
                    : 'Preview unavailable; add again'
                  : undefined,
              expiresAt: item.expiresAt,
              ...(item.retention ? { retention: item.retention } : {}),
            }
          })}
        />

        {feedback?.kind === 'progress' ? (
          <output aria-live="polite" className="image-reference-tray__status">
            {feedback.message}
          </output>
        ) : null}
        {feedback?.kind === 'error' ? (
          <p className="error-line image-reference-tray__error" role="alert">
            {feedback.message}
          </p>
        ) : null}
      </section>
    )
  },
)

import {
  type JSX,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { activeModalRoot } from '../../hooks/modalBackground'
import { exportRestoredImageMask, paintRestoredImageMask, selectionFromTransparentMask } from './ImageMaskEditorRaster'
import { ImageMaskEditorSurface } from './ImageMaskEditorSurface'
import type { ImageEditParameterDraft, ImageMaskEditorDraft, ImageMaskEditorProps } from './imageMaskEditorContracts'
import {
  canvasHasImageMaskSelection,
  commitImageMaskStroke,
  emptyImageMaskHistory,
  exportTransparentEditMask,
  type ImageMaskHistory,
  type ImageMaskStroke,
  normalizeImageMaskPoint,
  redoImageMaskStroke,
  undoImageMaskStroke,
} from './imageMaskModel'
import type { ComposerChoice } from './MediaComposer'

const maximumMaskBytes = 4 * 1024 * 1024

export type {
  ImageEditParameterDraft,
  ImageMaskEditorCopy,
  ImageMaskEditorSubmission,
} from './imageMaskEditorContracts'

type ImageDimensions = Readonly<{
  width: number
  height: number
}>

type ImageEditorTool = 'select' | 'brush' | 'eraser'

type ImageEditorFailureFocus = {
  input: HTMLTextAreaElement
  origin: Element | null
  src: string
  failed: boolean
}

const appendStrokePoint = (stroke: ImageMaskStroke, point: ImageMaskStroke['points'][number]): ImageMaskStroke => {
  const previous = stroke.points.at(-1)
  if (previous !== undefined && Math.abs(previous.x - point.x) < 0.0005 && Math.abs(previous.y - point.y) < 0.0005) {
    return stroke
  }
  return { ...stroke, points: [...stroke.points, point] }
}

const clampEditorScale = (value: number): number => Math.min(2, Math.max(0.5, value))

/** Optional presentation inputs; no Chat/Canvas controller or state is shared. */
export type ImageMaskEditorLayoutProps = Omit<ImageMaskEditorProps, 'onSaveDraft'> &
  Readonly<{
    modelChoice?: ComposerChoice | undefined
    onSaveDraft?:
      | ((draft: ImageMaskEditorDraft & { parameters?: ImageEditParameterDraft }) => Promise<void>)
      | undefined
  }>

export function ImageMaskEditor({
  src,
  alt,
  copy,
  initialPrompt,
  initialParameters,
  parameterControls,
  modelChoice,
  onCancel,
  onSubmit,
  presentation = 'modal',
  initialMask,
  onSaveDraft,
  onDraftChanged,
  onDirtyChanged,
  submitDisabled = false,
  submitDisabledReason,
  saveDisabled = false,
}: ImageMaskEditorLayoutProps): JSX.Element {
  const promptId = `image-mask-prompt-${useId().replaceAll(':', '')}`
  const promptRef = useRef<HTMLTextAreaElement | null>(null)
  const maskCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const draftStrokeRef = useRef<ImageMaskStroke | undefined>(undefined)
  const visibleStrokesRef = useRef<readonly ImageMaskStroke[]>([])
  const mountedRef = useRef(true)
  const submittingRef = useRef(false)
  const failureFocusRef = useRef<ImageEditorFailureFocus | undefined>(undefined)
  const composingRef = useRef(false)
  const parametersRef = useRef(initialParameters)
  parametersRef.current = initialParameters
  const [dimensions, setDimensions] = useState<ImageDimensions>()
  const [history, setHistory] = useState<ImageMaskHistory>(emptyImageMaskHistory)
  const [draftStroke, setDraftStroke] = useState<ImageMaskStroke>()
  const [tool, setTool] = useState<ImageEditorTool>('select')
  const [brushSize, setBrushSize] = useState(6)
  const [internalPrompt, setInternalPrompt] = useState(initialPrompt)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string>()
  const [viewScale, setViewScale] = useState(1)
  const [restoredSelection, setRestoredSelection] = useState<HTMLCanvasElement>()
  const restoredSelectionRef = useRef<HTMLCanvasElement | undefined>(undefined)
  restoredSelectionRef.current = restoredSelection
  const initialMaskRef = useRef(initialMask)
  const savedStateRef = useRef({
    prompt: initialPrompt,
    strokes: JSON.stringify(emptyImageMaskHistory.strokes),
    seed: false,
  })
  const [savingDraft, setSavingDraft] = useState(false)
  const callbacks = useRef({ onDraftChanged, onDirtyChanged })
  callbacks.current = { onDraftChanged, onDirtyChanged }
  const imageLoadFailedRef = useRef(copy.imageLoadFailed)
  imageLoadFailedRef.current = copy.imageLoadFailed
  useEffect(() => {
    const ownerDocument = promptRef.current?.ownerDocument
    if (!ownerDocument) return
    const focusMoved = (event: FocusEvent): void => {
      const recovery = failureFocusRef.current
      if (recovery && event.target !== recovery.input && event.target !== recovery.origin)
        failureFocusRef.current = undefined
    }
    const compositionStarted = (): void => {
      composingRef.current = true
      failureFocusRef.current = undefined
    }
    const compositionEnded = (): void => {
      composingRef.current = false
    }
    // Include owned Host/portal controls: a deliberate focus transfer or IME
    // session elsewhere must not be undone by a delayed operation rejection.
    ownerDocument.addEventListener('focusin', focusMoved, true)
    ownerDocument.addEventListener('compositionstart', compositionStarted, true)
    ownerDocument.addEventListener('compositionend', compositionEnded, true)
    return () => {
      failureFocusRef.current = undefined
      ownerDocument.removeEventListener('focusin', focusMoved, true)
      ownerDocument.removeEventListener('compositionstart', compositionStarted, true)
      ownerDocument.removeEventListener('compositionend', compositionEnded, true)
    }
  }, [])
  useLayoutEffect(() => {
    if (submitting) return
    const recovery = failureFocusRef.current
    failureFocusRef.current = undefined
    if (!recovery?.failed || !mountedRef.current || composingRef.current) return
    const input = recovery.input
    if (
      input !== promptRef.current ||
      recovery.src !== src ||
      !input.isConnected ||
      input.matches(':disabled') ||
      !input.getClientRects().length ||
      input.closest('[hidden], [inert], [aria-hidden="true"]')
    )
      return
    const ownerDocument = input.ownerDocument
    const topModal = activeModalRoot(ownerDocument)
    if (topModal && !topModal.contains(input)) return
    const active = ownerDocument.activeElement
    if (
      active &&
      active !== ownerDocument.body &&
      active !== ownerDocument.documentElement &&
      active !== input &&
      active !== recovery.origin
    )
      return
    // Disabled actions can leave focus at body. Recover only after React has
    // re-enabled this exact textarea; keep its native selection and DOM intact.
    input.focus({ preventScroll: true })
  }, [submitting, src])
  useEffect(() => {
    callbacks.current.onDraftChanged?.({ prompt: internalPrompt })
  }, [internalPrompt])
  useEffect(() => {
    if (submitting) return
    callbacks.current.onDirtyChanged?.(
      internalPrompt !== savedStateRef.current.prompt ||
        JSON.stringify(history.strokes) !== savedStateRef.current.strokes ||
        Boolean(restoredSelection) !== savedStateRef.current.seed ||
        Boolean(draftStroke),
    )
  }, [internalPrompt, history.strokes, restoredSelection, draftStroke, submitting])
  useEffect(() => {
    const mask = initialMaskRef.current
    if (!mask) return
    let valid = true
    const image = new Image()
    image.onload = () => {
      if (!valid) return
      try {
        const seed = selectionFromTransparentMask(image)
        savedStateRef.current.seed = true
        setRestoredSelection(seed)
      } catch {
        setError(imageLoadFailedRef.current)
      }
    }
    image.onerror = () => {
      if (valid) setError(imageLoadFailedRef.current)
    }
    image.src = `data:image/png;base64,${mask.base64}`
    return () => {
      valid = false
      image.onload = null
      image.onerror = null
    }
  }, [])
  const prompt = internalPrompt
  const updatePrompt = (value: string): void => {
    setInternalPrompt(value)
  }
  const visibleStrokes = draftStroke ? [...history.strokes, draftStroke] : history.strokes
  visibleStrokesRef.current = visibleStrokes

  const labels = {
    select: copy.select ?? '选择',
    fit: copy.fitCanvas ?? '适应画布',
  }

  const repaintPreview = useCallback((): void => {
    const maskCanvas = maskCanvasRef.current
    if (maskCanvas === null) return
    const bounds = maskCanvas.getBoundingClientRect()
    if (bounds.width <= 0 || bounds.height <= 0) return
    const pixelRatio = Math.min(globalThis.devicePixelRatio || 1, 2)
    const width = Math.max(1, Math.round(bounds.width * pixelRatio))
    const height = Math.max(1, Math.round(bounds.height * pixelRatio))
    if (maskCanvas.width !== width) maskCanvas.width = width
    if (maskCanvas.height !== height) maskCanvas.height = height
    const maskContext = maskCanvas.getContext('2d')
    if (maskContext === null) return
    paintRestoredImageMask(maskContext, width, height, visibleStrokesRef.current, restoredSelectionRef.current)
  }, [])

  useLayoutEffect(repaintPreview)

  useEffect(() => {
    mountedRef.current = true
    const canvas = maskCanvasRef.current
    if (canvas === null)
      return () => {
        mountedRef.current = false
      }
    const observer = new ResizeObserver(repaintPreview)
    observer.observe(canvas)
    return () => {
      mountedRef.current = false
      observer.disconnect()
    }
  }, [repaintPreview])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (submittingRef.current || event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'z') return
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input, textarea, [contenteditable=true]') !== null
      )
        return
      event.preventDefault()
      event.stopPropagation()
      setError(undefined)
      setHistory((current) => (event.shiftKey ? redoImageMaskStroke(current) : undoImageMaskStroke(current)))
    }
    // The media Host isolates keys before they reach window/Canvas listeners.
    // Own mask history inside the editor, while text fields retain native undo.
    const editorRoot = maskCanvasRef.current?.closest('.image-mask-editor__window')
    editorRoot?.addEventListener('keydown', handleKeyDown as EventListener)
    return () => editorRoot?.removeEventListener('keydown', handleKeyDown as EventListener)
  }, [])

  const startStroke = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (submitting || dimensions === undefined || event.button !== 0) return
    if (tool === 'select') return
    event.preventDefault()
    const point = normalizeImageMaskPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
    event.currentTarget.setPointerCapture(event.pointerId)
    const stroke: ImageMaskStroke = {
      tool,
      size: brushSize / 100,
      points: [point],
    }
    draftStrokeRef.current = stroke
    setDraftStroke(stroke)
    setError(undefined)
  }

  const continueStroke = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const current = draftStrokeRef.current
    if (current === undefined || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    event.preventDefault()
    const point = normalizeImageMaskPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
    const next = appendStrokePoint(current, point)
    if (next === current) return
    draftStrokeRef.current = next
    setDraftStroke(next)
  }

  const finishStroke = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const current = draftStrokeRef.current
    if (current === undefined) return
    draftStrokeRef.current = undefined
    setDraftStroke(undefined)
    setHistory((existing) => commitImageMaskStroke(existing, current))
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const zoomStage = (event: ReactWheelEvent<HTMLDivElement>): void => {
    if (!event.altKey) return
    event.preventDefault()
    setViewScale((current) => clampEditorScale(current + (event.deltaY < 0 ? 0.1 : -0.1)))
  }

  const submit = async (saveOnly = false): Promise<void> => {
    if (submittingRef.current || (saveOnly ? saveDisabled : submitDisabled)) return
    // Read the active input before async mask encoding, including its final input
    // event when a save click shares the same browser turn with that event.
    const currentPrompt = promptRef.current?.value ?? prompt
    const parameters = parametersRef.current
    const strokes = visibleStrokesRef.current
    const selection = restoredSelectionRef.current
    const nextPrompt = currentPrompt.trim()
    if (!saveOnly && nextPrompt.length === 0) {
      setError(copy.promptRequired)
      return
    }
    if (!saveOnly && dimensions === undefined) {
      setError(copy.imageLoadFailed)
      return
    }
    repaintPreview()
    const previewContext = maskCanvasRef.current?.getContext('2d')
    const hasMask =
      previewContext !== null &&
      previewContext !== undefined &&
      canvasHasImageMaskSelection(previewContext, previewContext.canvas.width, previewContext.canvas.height)
    if (!saveOnly && !hasMask) {
      setError(copy.maskRequired)
      return
    }

    const input = promptRef.current
    const failureFocus: ImageEditorFailureFocus | undefined =
      input && !composingRef.current
        ? { input, origin: input.ownerDocument.activeElement, src, failed: false }
        : undefined
    failureFocusRef.current = failureFocus
    submittingRef.current = true
    setSubmitting(true)
    setSavingDraft(saveOnly)
    setError(undefined)
    try {
      const maskBytes =
        hasMask && dimensions
          ? selection
            ? await exportRestoredImageMask(dimensions.width, dimensions.height, strokes, selection)
            : await exportTransparentEditMask(dimensions.width, dimensions.height, strokes)
          : undefined
      if (maskBytes && maskBytes.byteLength >= maximumMaskBytes) {
        if (failureFocus) failureFocus.failed = true
        setError(copy.maskTooLarge)
        return
      }
      if (saveOnly && onSaveDraft) {
        await onSaveDraft({
          prompt: currentPrompt,
          ...(parameters ? { parameters } : {}),
          ...(maskBytes ? { maskBytes } : {}),
          ...(dimensions ?? {}),
        })
      } else if (dimensions && maskBytes)
        await onSubmit({
          prompt: nextPrompt,
          maskBytes,
          width: dimensions.width,
          height: dimensions.height,
          ...(parameters ? { parameters } : {}),
        })
      if (mountedRef.current)
        savedStateRef.current = { prompt: currentPrompt, strokes: JSON.stringify(strokes), seed: Boolean(selection) }
    } catch (error) {
      if (mountedRef.current) {
        if (failureFocus) failureFocus.failed = true
        const message = error instanceof Error ? error.message.trim() : ''
        setError(message || copy.submitFailed)
      }
    } finally {
      submittingRef.current = false
      if (mountedRef.current) setSubmitting(false)
    }
  }

  return (
    <ImageMaskEditorSurface
      alt={alt}
      brushSize={brushSize}
      copy={copy}
      dimensions={dimensions}
      error={error}
      finishStroke={finishStroke}
      history={history}
      labels={labels}
      maskCanvasRef={maskCanvasRef}
      onCancel={() => {
        if (!submittingRef.current) onCancel()
      }}
      onSubmit={() => void submit()}
      onSaveDraft={onSaveDraft ? () => void submit(true) : undefined}
      presentation={presentation}
      savingDraft={savingDraft}
      submitDisabled={submitDisabled}
      submitDisabledReason={submitDisabledReason}
      saveDisabled={saveDisabled}
      clearSelection={() => {
        setHistory(emptyImageMaskHistory)
        setRestoredSelection(undefined)
      }}
      parameterControls={parameterControls}
      modelChoice={modelChoice}
      prompt={prompt}
      promptId={promptId}
      promptRef={promptRef}
      setBrushSize={setBrushSize}
      setDimensions={setDimensions}
      setError={setError}
      setHistory={setHistory}
      setTool={setTool}
      setViewScale={setViewScale}
      src={src}
      startStroke={startStroke}
      continueStroke={continueStroke}
      submitting={submitting}
      tool={tool}
      updatePrompt={updatePrompt}
      viewScale={viewScale}
      zoomStage={zoomStage}
    />
  )
}

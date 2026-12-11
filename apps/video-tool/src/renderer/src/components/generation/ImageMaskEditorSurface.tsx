import { Brush, Eraser, MousePointer2, Redo2, RotateCcw, Scan, Undo2, X } from 'lucide-react'
import type { Dispatch, JSX, PointerEventHandler, ReactNode, RefObject, SetStateAction, WheelEventHandler } from 'react'
import { ModalSurface } from '../ModalSurface'
import { ImageMaskEditorComposer } from './ImageMaskEditorComposer'
import type { ImageMaskEditorCopy } from './imageMaskEditorContracts'
import { type ImageMaskHistory, redoImageMaskStroke, undoImageMaskStroke } from './imageMaskModel'
import type { ComposerChoice } from './MediaComposer'
import './ImageMaskEditor.css'

type ImageDimensions = Readonly<{ width: number; height: number }>
type ImageEditorTool = 'select' | 'brush' | 'eraser'

type ImageMaskEditorSurfaceProps = Readonly<{
  alt: string
  brushSize: number
  copy: ImageMaskEditorCopy
  dimensions: ImageDimensions | undefined
  error: string | undefined
  finishStroke: PointerEventHandler<HTMLCanvasElement>
  history: ImageMaskHistory
  labels: Readonly<{ select: string; fit: string }>
  maskCanvasRef: RefObject<HTMLCanvasElement | null>
  onCancel: () => void
  onSubmit: () => void
  parameterControls: ReactNode
  modelChoice?: ComposerChoice | undefined
  prompt: string
  promptId: string
  promptRef: RefObject<HTMLTextAreaElement | null>
  setBrushSize: Dispatch<SetStateAction<number>>
  setDimensions: Dispatch<SetStateAction<ImageDimensions | undefined>>
  setError: Dispatch<SetStateAction<string | undefined>>
  setHistory: Dispatch<SetStateAction<ImageMaskHistory>>
  setTool: Dispatch<SetStateAction<ImageEditorTool>>
  setViewScale: Dispatch<SetStateAction<number>>
  src: string
  startStroke: PointerEventHandler<HTMLCanvasElement>
  continueStroke: PointerEventHandler<HTMLCanvasElement>
  submitting: boolean
  tool: ImageEditorTool
  updatePrompt: (value: string) => void
  viewScale: number
  zoomStage: WheelEventHandler<HTMLDivElement>
  presentation: 'modal' | 'embedded'
  onSaveDraft?: (() => void) | undefined
  savingDraft: boolean
  submitDisabled: boolean
  submitDisabledReason?: string | undefined
  saveDisabled: boolean
  clearSelection(): void
}>

export function ImageMaskEditorSurface({
  alt,
  brushSize,
  copy,
  dimensions,
  error,
  finishStroke,
  history,
  labels,
  maskCanvasRef,
  onCancel,
  onSubmit,
  parameterControls,
  modelChoice,
  prompt,
  promptId,
  promptRef,
  setBrushSize,
  setDimensions,
  setError,
  setHistory,
  setTool,
  setViewScale,
  src,
  startStroke,
  continueStroke,
  submitting,
  tool,
  updatePrompt,
  viewScale,
  zoomStage,
  presentation,
  onSaveDraft,
  savingDraft,
  submitDisabled,
  submitDisabledReason,
  saveDisabled,
  clearSelection,
}: ImageMaskEditorSurfaceProps): JSX.Element {
  const titleId = `${promptId}-title`
  const content = (
    <>
      {presentation === 'modal' ? (
        <header className="image-mask-editor__header">
          <h2 id={titleId}>{copy.canvasLabel}</h2>
          <button
            aria-label={copy.cancel}
            className="image-mask-editor__close"
            disabled={submitting}
            onClick={onCancel}
            title={copy.cancel}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </header>
      ) : null}
      <div className="image-mask-editor__stage" onWheel={zoomStage}>
        <div
          className="image-mask-editor__frame"
          style={
            dimensions
              ? ({
                  aspectRatio: `${dimensions.width} / ${dimensions.height}`,
                  transform: `scale(${viewScale})`,
                  width: `min(100cqw, calc(100cqh * ${dimensions.width / dimensions.height}))`,
                  '--image-editor-ratio': dimensions.width / dimensions.height,
                } as import('react').CSSProperties)
              : { transform: `scale(${viewScale})` }
          }
        >
          <img
            alt={alt}
            className="image-mask-editor__source"
            draggable={false}
            onError={() => setError(copy.imageLoadFailed)}
            onLoad={(event) =>
              setDimensions({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }
            src={src}
          />
          <canvas
            aria-label={copy.canvasLabel}
            className={`image-mask-editor__canvas image-mask-editor__mask-canvas is-${tool}`}
            onPointerCancel={finishStroke}
            onPointerDown={startStroke}
            onPointerMove={continueStroke}
            onPointerUp={finishStroke}
            ref={maskCanvasRef}
            role="img"
          />
          <span aria-hidden="true" className="image-mask-editor__resize-handle is-top" />
          <span aria-hidden="true" className="image-mask-editor__resize-handle is-right" />
          <span aria-hidden="true" className="image-mask-editor__resize-handle is-bottom" />
          <span aria-hidden="true" className="image-mask-editor__resize-handle is-left" />
        </div>
      </div>
      <div className="image-mask-editor__control-row">
        <div aria-label={copy.toolbarLabel} className="image-mask-editor__tools" role="toolbar">
          <div className="image-mask-editor__tool-group">
            <button
              aria-label={labels.select}
              aria-pressed={tool === 'select'}
              className={tool === 'select' ? 'is-active' : undefined}
              disabled={submitting}
              onClick={() => setTool('select')}
              title={labels.select}
              type="button"
            >
              <MousePointer2 aria-hidden="true" size={17} />
            </button>
            <button
              aria-label={copy.brush}
              aria-pressed={tool === 'brush'}
              className={tool === 'brush' ? 'is-active' : undefined}
              disabled={submitting}
              onClick={() => setTool('brush')}
              title={copy.brush}
              type="button"
            >
              <Brush aria-hidden="true" size={17} />
            </button>
            <button
              aria-label={copy.eraser}
              aria-pressed={tool === 'eraser'}
              className={tool === 'eraser' ? 'is-active' : undefined}
              disabled={submitting}
              onClick={() => setTool('eraser')}
              title={copy.eraser}
              type="button"
            >
              <Eraser aria-hidden="true" size={17} />
            </button>
          </div>

          <span aria-hidden="true" className="image-mask-editor__divider" />
          <label className="image-mask-editor__size" title={copy.brushSize}>
            <input
              aria-label={copy.brushSize}
              disabled={submitting}
              max="18"
              min="2"
              onChange={(event) => setBrushSize(Number(event.target.value))}
              type="range"
              value={brushSize}
            />
            <output>{brushSize}%</output>
          </label>
          <span aria-hidden="true" className="image-mask-editor__divider" />
          <div className="image-mask-editor__history-actions">
            <button
              aria-label={copy.undo}
              disabled={submitting || history.strokes.length === 0}
              onClick={() => setHistory((current) => undoImageMaskStroke(current))}
              title={copy.undo}
              type="button"
            >
              <Undo2 aria-hidden="true" size={17} />
            </button>
            <button
              aria-label={copy.redo}
              disabled={submitting || history.redoStack.length === 0}
              onClick={() => setHistory((current) => redoImageMaskStroke(current))}
              title={copy.redo}
              type="button"
            >
              <Redo2 aria-hidden="true" size={17} />
            </button>
            <button
              aria-label={copy.clear}
              disabled={submitting}
              onClick={clearSelection}
              title={copy.clear}
              type="button"
            >
              <RotateCcw aria-hidden="true" size={17} />
            </button>
          </div>
          <span aria-hidden="true" className="image-mask-editor__divider" />
          <button
            aria-label={labels.fit}
            disabled={submitting}
            onClick={() => setViewScale(1)}
            title={labels.fit}
            type="button"
          >
            <Scan aria-hidden="true" size={18} />
          </button>
        </div>
      </div>
      <ImageMaskEditorComposer
        copy={copy}
        error={error}
        modelChoice={modelChoice}
        onSaveDraft={onSaveDraft}
        onSubmit={onSubmit}
        parameterControls={parameterControls}
        prompt={prompt}
        promptId={promptId}
        promptRef={promptRef}
        savingDraft={savingDraft}
        saveDisabled={saveDisabled}
        submitDisabled={submitDisabled}
        submitDisabledReason={submitDisabledReason}
        submitting={submitting}
        updatePrompt={updatePrompt}
        clearError={() => setError(undefined)}
      />
    </>
  )

  if (presentation === 'embedded')
    return (
      <section aria-label={copy.canvasLabel} className="image-mask-editor image-mask-editor--embedded">
        <div className="image-mask-editor__window">{content}</div>
      </section>
    )
  return (
    <ModalSurface
      open
      portal
      labelledBy={titleId}
      backdropClassName="image-mask-editor"
      surfaceClassName="image-mask-editor__window"
      onClose={() => {
        if (!submitting) onCancel()
      }}
    >
      {content}
    </ModalSurface>
  )
}

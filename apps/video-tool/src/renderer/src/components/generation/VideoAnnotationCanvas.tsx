import type { VideoAnnotationFrame, VideoAnnotationObject, VideoAnnotationPoint } from '@hoodmagic/video-core'
import { type Ref, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { VideoAnnotationObjects } from './VideoAnnotationObjects'
import {
  annotationBounds,
  moveAnnotation,
  normalizedPoint,
  resizeAnnotation,
  type VideoAnnotationTool,
} from './videoAnnotationModel'

export type VideoAnnotationInteraction = 'idle' | 'drawing' | 'moving' | 'resizing' | 'text'
export type VideoAnnotationController = {
  commit(): Promise<boolean>
  cancelPendingCommit(): void
  cancel(): boolean
  editSelected(): void
}
type Gesture = {
  id: string
  start: VideoAnnotationPoint
  startScreen: { x: number; y: number }
  objects: readonly VideoAnnotationObject[]
  mode: 'draw' | 'move' | 'resize'
  pointerId: number
  moved: boolean
  endpoint?: number
}
type TextEdit = { id: string; value: string; before: readonly VideoAnnotationObject[] }
export function VideoAnnotationCanvas({
  frame,
  objects,
  tool,
  color,
  width,
  fontSize,
  disabled,
  onChange,
  chinese,
  onEditingChange,
  onToolChange,
  onSelectionChange,
  onInteractionChange,
  controllerRef,
}: {
  frame: VideoAnnotationFrame
  objects: readonly VideoAnnotationObject[]
  tool: VideoAnnotationTool
  color: string
  width: number
  fontSize: number
  disabled: boolean
  chinese: boolean
  onChange(objects: readonly VideoAnnotationObject[]): void
  onEditingChange(editing: boolean): void
  onToolChange?(tool: VideoAnnotationTool): void
  onSelectionChange?(id: string | undefined): void
  onInteractionChange?(interaction: VideoAnnotationInteraction): void
  controllerRef?: Ref<VideoAnnotationController>
}) {
  const [selected, setSelectedState] = useState<string>()
  const selectedRef = useRef<string | undefined>(undefined)
  const setSelected = (id: string | undefined) => {
    selectedRef.current = id
    setSelectedState(id)
    onSelectionChange?.(id)
  }
  const [draft, setDraft] = useState<readonly VideoAnnotationObject[]>()
  const [textEdit, setTextEditState] = useState<TextEdit>()
  const textEditRef = useRef<TextEdit | undefined>(undefined)
  const [textError, setTextError] = useState('')
  const composing = useRef(false)
  const waitingCommits = useRef<Array<(completed: boolean) => void>>([])
  const textRevision = useRef(0)
  const setTextEdit = (next: TextEdit | undefined) => {
    textEditRef.current = next
    setTextEditState(next)
  }
  const objectsRef = useRef(objects)
  objectsRef.current = objects
  const container = useRef<HTMLDivElement>(null)
  const textInput = useRef<HTMLTextAreaElement>(null)
  const canvas = useRef<SVGSVGElement>(null)
  const gesture = useRef<Gesture | undefined>(undefined)
  const draftRef = useRef<readonly VideoAnnotationObject[] | undefined>(undefined)
  const interactionCallbacks = useRef({ onEditingChange, onInteractionChange })
  interactionCallbacks.current = { onEditingChange, onInteractionChange }
  const interaction = (state: VideoAnnotationInteraction) => {
    interactionCallbacks.current.onEditingChange(state !== 'idle')
    interactionCallbacks.current.onInteractionChange?.(state)
  }
  const [fit, setFit] = useState({ width: frame.width, height: frame.height, stageWidth: frame.width })
  useLayoutEffect(() => {
    const stage = container.current?.parentElement
    if (!stage) return
    const measure = () => {
      const r = stage.getBoundingClientRect()
      const scale = Math.max(0.001, Math.min(r.width / frame.width, r.height / frame.height))
      setFit({ width: frame.width * scale, height: frame.height * scale, stageWidth: r.width })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(stage)
    measure()
    return () => observer.disconnect()
  }, [frame.width, frame.height])
  const editingTextId = textEdit?.id
  useLayoutEffect(() => {
    if (editingTextId) textInput.current?.focus({ preventScroll: true })
  }, [editingTextId])
  useLayoutEffect(
    () => () => {
      for (const resolve of waitingCommits.current.splice(0)) resolve(false)
      interactionCallbacks.current.onEditingChange(false)
      interactionCallbacks.current.onInteractionChange?.('idle')
    },
    [],
  )
  const shown = draft ?? objects
  const short = Math.min(frame.width, frame.height)
  const screenScale = fit.width / frame.width || 1
  const point = (event: { clientX: number; clientY: number }) => {
    const rect = canvas.current?.getBoundingClientRect()
    return rect ? normalizedPoint(event.clientX, event.clientY, rect) : { x: 0, y: 0 }
  }
  const setPreview = (next: readonly VideoAnnotationObject[]) => {
    draftRef.current = next
    setDraft(next)
  }
  const clearPreview = () => {
    draftRef.current = undefined
    setDraft(undefined)
  }
  const release = (pointerId: number) => {
    if (canvas.current?.hasPointerCapture(pointerId)) canvas.current.releasePointerCapture(pointerId)
  }
  const finish = () => {
    const completed = gesture.current
    if (!completed) return
    gesture.current = undefined
    if (completed.moved && draftRef.current && JSON.stringify(completed.objects) !== JSON.stringify(draftRef.current)) {
      objectsRef.current = draftRef.current
      onChange(draftRef.current)
    }
    clearPreview()
    release(completed.pointerId)
    interaction('idle')
    if (completed.mode === 'draw' && completed.moved && tool !== 'brush') onToolChange?.('select')
  }
  const cancelGesture = () => {
    const current = gesture.current
    if (!current) return false
    gesture.current = undefined
    clearPreview()
    release(current.pointerId)
    interaction('idle')
    return true
  }
  const cancel = () => {
    if (composing.current) return false
    const text = textEditRef.current
    if (!text && !gesture.current) return false
    cancelGesture()
    setTextEdit(undefined)
    clearPreview()
    setTextError('')
    textRevision.current++
    for (const resolve of waitingCommits.current.splice(0)) resolve(false)
    interaction('idle')
    canvas.current?.focus({ preventScroll: true })
    return true
  }
  const commitText = (): boolean => {
    const current = textEditRef.current
    if (!current) return true
    const value = textInput.current?.value ?? current.value
    if (value.length > 500 || value.split('\n').length > 10) {
      setTextError(chinese ? '标注文字最多 500 字、10 行。请缩短后完成。' : 'Use at most 500 characters and 10 lines.')
      textInput.current?.focus({ preventScroll: true })
      return false
    }
    const next = (draftRef.current ?? objectsRef.current)
      .filter((object) => object.id !== current.id || value.trim())
      .map((object) => (object.id === current.id ? { ...object, text: value } : object))
    // Clear the session before callbacks: blur and click may both request commit.
    setTextEdit(undefined)
    clearPreview()
    textRevision.current++
    setTextError('')
    if (JSON.stringify(current.before) !== JSON.stringify(next)) {
      objectsRef.current = next
      onChange(next)
    }
    interaction('idle')
    return true
  }
  const commit = (): Promise<boolean> => {
    if (gesture.current) return Promise.resolve(false)
    if (composing.current) return new Promise((resolve) => waitingCommits.current.push(resolve))
    return Promise.resolve(commitText())
  }
  const cancelPendingCommit = () => {
    for (const resolve of waitingCommits.current.splice(0)) resolve(false)
  }
  const beginText = (object: VideoAnnotationObject, before = objectsRef.current) => {
    setSelected(object.id)
    setTextError('')
    textRevision.current++
    setTextEdit({ id: object.id, value: object.text ?? '', before })
    interaction('text')
  }
  const editSelected = () => {
    const object = objectsRef.current.find((item) => item.id === selectedRef.current)
    if (object?.type === 'text') beginText(object)
  }
  useImperativeHandle(controllerRef, () => ({ commit, cancelPendingCommit, cancel, editSelected }))
  const saveText = async () => {
    if (await commit()) {
      onToolChange?.('select')
      canvas.current?.focus({ preventScroll: true })
    }
  }
  const active = shown.find((object) => object.id === selected)
  const editingObject = shown.find((object) => object.id === textEdit?.id)
  const textBoxWidth = Math.min(
    fit.stageWidth,
    Math.max(
      100,
      Math.max(
        ...(textEdit?.value ?? '')
          .split('\n')
          .map((line) => [...line].reduce((length, char) => length + (char.charCodeAt(0) > 255 ? 1 : 0.65), 0)),
      ) *
        (editingObject?.fontSize ?? 0.045) *
        short *
        screenScale +
        12,
    ),
  )
  const anchorX = (editingObject?.points[0]?.x ?? 0) * fit.width
  // Let the auxiliary input use letterboxing. At a window edge only the input
  // moves inward; the document's original text anchor never changes.
  const textBoxLeft = Math.min(anchorX, (fit.stageWidth + fit.width) / 2 - textBoxWidth)
  const hitObject = (target: EventTarget | null) =>
    (target instanceof Element
      ? target.closest('[data-annotation-id]')?.getAttribute('data-annotation-id')
      : undefined) ?? undefined
  return (
    <div ref={container} className="video-annotation-frame" style={{ width: fit.width, height: fit.height }}>
      <img src={frame.previewUrl} alt={chinese ? '当前标注帧' : 'Current annotation frame'} draggable={false} />
      <svg
        ref={canvas}
        viewBox={`0 0 ${frame.width} ${frame.height}`}
        className="video-annotation-canvas"
        role="application"
        aria-label={chinese ? '视频帧标注画布' : 'Video frame annotation canvas'}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Interactive drawing application needs keyboard deletion and gesture focus.
        tabIndex={0}
        data-tool={tool}
        onKeyDown={(event) => {
          if (disabled || textEditRef.current) return
          if (event.key === 'Escape' && cancelGesture()) {
            event.preventDefault()
            event.stopPropagation()
            return
          }
          if ((event.key === 'Delete' || event.key === 'Backspace') && selectedRef.current) {
            event.preventDefault()
            event.stopPropagation()
            onChange(objectsRef.current.filter((object) => object.id !== selectedRef.current))
            setSelected(undefined)
          }
        }}
        onPointerDown={(event) => {
          if (disabled || event.button !== 0) return
          if (textEditRef.current && (composing.current || !commitText())) return
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.focus({ preventScroll: true })
          const p = point(event)
          const target = event.target as Element
          const id = hitObject(target)
          const currentObjects = objectsRef.current
          const hit = currentObjects.find((object) => object.id === id)
          if (tool === 'erase') {
            if (id) onChange(currentObjects.filter((object) => object.id !== id))
            setSelected(undefined)
            return
          }
          if (tool === 'text' && hit?.type === 'text') {
            beginText(hit)
            return
          }
          if (tool === 'select' || (tool === 'text' && hit)) {
            setSelected(id)
            if (id) {
              const handle = target.getAttribute('data-handle')
              // A click is only a selection. Capture and history start once the
              // pointer crosses the screen-space drag threshold.
              gesture.current = {
                id,
                start: p,
                startScreen: { x: event.clientX, y: event.clientY },
                objects: currentObjects,
                mode: handle ? 'resize' : 'move',
                pointerId: event.pointerId,
                moved: false,
                ...(handle ? { endpoint: Number(handle) } : {}),
              }
            }
            return
          }
          if (currentObjects.length >= 200) return
          const idNew = crypto.randomUUID()
          const object: VideoAnnotationObject = {
            id: idNew,
            type: tool,
            points: tool === 'brush' ? [p] : [p, p],
            color,
            width,
            ...(tool === 'text'
              ? {
                  text: '',
                  fontSize,
                  points: [
                    p,
                    { x: Math.min(1, p.x + 0.25), y: Math.min(1, p.y + ((fontSize * short) / frame.height) * 1.25) },
                  ],
                }
              : {}),
          }
          setSelected(idNew)
          setPreview([...currentObjects, object])
          if (tool === 'text') {
            beginText(object, currentObjects)
            return
          }
          gesture.current = {
            id: idNew,
            start: p,
            startScreen: { x: event.clientX, y: event.clientY },
            objects: currentObjects,
            mode: 'draw',
            pointerId: event.pointerId,
            moved: false,
          }
          event.currentTarget.setPointerCapture(event.pointerId)
          interaction('drawing')
        }}
        onPointerMove={(event) => {
          const g = gesture.current
          if (!g || g.pointerId !== event.pointerId) return
          const distance = Math.hypot(event.clientX - g.startScreen.x, event.clientY - g.startScreen.y)
          if (!g.moved && distance < 3) return
          if (!g.moved) {
            g.moved = true
            event.currentTarget.setPointerCapture(event.pointerId)
            interaction(g.mode === 'draw' ? 'drawing' : g.mode === 'move' ? 'moving' : 'resizing')
          }
          const p = point(event)
          const original = g.objects.find((object) => object.id === g.id)
          const current = draftRef.current?.find((object) => object.id === g.id)
          if (g.mode === 'move' && original)
            setPreview(
              g.objects.map((object) =>
                object.id === g.id ? moveAnnotation(original, p.x - g.start.x, p.y - g.start.y) : object,
              ),
            )
          else if (g.mode === 'resize' && original)
            setPreview(
              g.objects.map((object) => (object.id === g.id ? resizeAnnotation(original, p, g.endpoint) : object)),
            )
          else if (current) {
            const points =
              current.type === 'brush'
                ? current.points.length >= 2000
                  ? current.points
                  : [...current.points, p]
                : [g.start, p]
            setPreview([...g.objects, { ...current, points }])
          }
        }}
        onPointerUp={(event) => {
          if (gesture.current?.pointerId === event.pointerId) finish()
        }}
        onPointerCancel={cancelGesture}
        onLostPointerCapture={() => {
          if (gesture.current) cancelGesture()
        }}
        onPointerLeave={() => {
          if (gesture.current && !gesture.current.moved) cancelGesture()
        }}
        onDoubleClick={(event) => {
          if (disabled || !['select', 'text'].includes(tool) || textEditRef.current) return
          cancelGesture()
          const object = objectsRef.current.find((item) => item.id === hitObject(event.target))
          if (object?.type === 'text') {
            event.preventDefault()
            event.stopPropagation()
            beginText(object)
          }
        }}
      >
        <title>{chinese ? '在暂停画面上标记修改位置' : 'Mark editing locations on the paused frame'}</title>
        <VideoAnnotationObjects
          frame={frame}
          objects={shown}
          chinese={chinese}
          screenScale={screenScale}
          editingTextId={textEdit?.id}
        />
        {tool === 'select' && active
          ? (() => {
              const b = annotationBounds(active)
              return (
                <g
                  data-annotation-id={active.id}
                  fill="var(--surface-raised)"
                  stroke="var(--handle-interactive)"
                  strokeWidth={1 / screenScale}
                >
                  <rect
                    x={b.left * frame.width - 3}
                    y={b.top * frame.height - 3}
                    width={(b.right - b.left) * frame.width + 6}
                    height={(b.bottom - b.top) * frame.height + 6}
                    fill="none"
                    pointerEvents="none"
                    strokeDasharray="5 4"
                  />
                  {active.type === 'rectangle' ||
                  active.type === 'text' ||
                  active.type === 'arrow' ||
                  active.type === 'brush'
                    ? (active.type === 'brush'
                        ? [
                            { x: b.left, y: b.top },
                            { x: b.right, y: b.bottom },
                          ]
                        : active.points
                      )
                        .slice(0, 2)
                        .map((p, index) => (
                          <circle
                            key={`${active.id}-${index}`}
                            data-handle={index}
                            cx={p.x * frame.width}
                            cy={p.y * frame.height}
                            r={6 / screenScale}
                          />
                        ))
                    : null}
                </g>
              )
            })()
          : null}
      </svg>
      {textEdit && editingObject && textBoxLeft !== anchorX ? (
        <span
          className="video-annotation-text-anchor"
          aria-hidden="true"
          style={{
            left: anchorX,
            top: `${(editingObject.points[0]?.y ?? 0) * 100}%`,
            height: (editingObject.fontSize ?? 0.045) * short * screenScale * 1.25,
          }}
        />
      ) : null}
      {textEdit && editingObject ? (
        <div
          className="video-annotation-text-edit"
          style={
            {
              left: textBoxLeft,
              top: `${(editingObject.points[0]?.y ?? 0) * 100}%`,
              width: textBoxWidth,
              '--text-actions-top': (editingObject.points[0]?.y ?? 0) * fit.height < 40 ? 'calc(100% + 4px)' : 'auto',
              '--text-actions-bottom':
                (editingObject.points[0]?.y ?? 0) * fit.height < 40 ? 'auto' : 'calc(100% + 4px)',
              '--text-available-height': `${Math.max(16, fit.height * (1 - (editingObject.points[0]?.y ?? 0)))}px`,
            } as import('react').CSSProperties
          }
        >
          <textarea
            ref={textInput}
            data-focus-surface="content"
            aria-label={chinese ? '标注文字' : 'Annotation text'}
            aria-description={
              chinese
                ? '直接输入文字；Enter换行，Ctrl+Enter完成，Escape取消'
                : 'Type in place. Enter adds a line, Ctrl+Enter commits, Escape cancels'
            }
            style={{ color: editingObject.color, fontSize: (editingObject.fontSize ?? 0.045) * short * screenScale }}
            rows={Math.min(10, Math.max(1, textEdit.value.split('\n').length))}
            wrap="off"
            placeholder={chinese ? '输入文字' : 'Enter text'}
            value={textEdit.value}
            onChange={(event) => {
              const current = textEditRef.current
              if (current) setTextEdit({ ...current, value: event.target.value })
            }}
            onCompositionStart={() => {
              composing.current = true
            }}
            onCompositionEnd={(event) => {
              composing.current = false
              const current = textEditRef.current
              if (current) setTextEdit({ ...current, value: event.currentTarget.value })
              // Chromium may deliver the final input after compositionend.
              const revision = textRevision.current
              setTimeout(() => {
                if (revision !== textRevision.current || composing.current) return
                const waiting = waitingCommits.current.splice(0)
                if (waiting.length) {
                  const completed = commitText()
                  for (const resolve of waiting) resolve(completed)
                }
              }, 0)
            }}
            onBlur={() => {
              void commit()
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDownCapture={(event) => {
              if (event.key === 'Tab') return
              event.stopPropagation()
              if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === 'Escape') {
                event.preventDefault()
                cancel()
              }
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault()
                void saveText()
              }
            }}
          />
          <button type="button" onPointerDown={(event) => event.preventDefault()} onClick={() => void saveText()}>
            {chinese ? '完成' : 'Done'}
          </button>
          {textError ? <span role="alert">{textError}</span> : null}
        </div>
      ) : null}
    </div>
  )
}

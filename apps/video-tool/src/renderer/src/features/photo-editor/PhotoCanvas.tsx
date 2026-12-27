import { useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { PhotoDocument, PhotoEdit, PhotoLayer } from '../../../../shared/photo-editor'
import { addStrokePoint, cropBounds, fitScale, imageFrame, toImage, zoomPan, type Frame, type Point, type StrokePoint } from './photoCanvasGeometry'
import './photo-canvas.css'

export type PhotoTool = 'hand' | 'move' | 'brush' | 'eraser' | 'text' | 'crop'
export type PhotoBrush = { size: number; color: string; opacity: number; hardness: number }

type Props = {
  doc: PhotoDocument
  preview: string
  layer: PhotoLayer | undefined
  tool: PhotoTool
  brush: PhotoBrush
  zoom: number
  onZoom: (value: number) => void
  zh: boolean
  disabled: boolean
  strokes?: readonly Extract<PhotoEdit,{type:'stroke'}>[]
  apply: (edit: PhotoEdit) => void
  onText: (x: number, y: number) => void
  textPosition?: Point | undefined
  onCrop: (crop: Frame) => void
  crop?: Frame | undefined
  onError: (message: string) => void
}

type Gesture = { id: number; tool: PhotoTool; start: Point; origin: Point; points: StrokePoint[] }
const zero = { x: 0, y: 0 }
const position = (r: Frame, scale: number) => ({ left: r.x * scale, top: r.y * scale, width: r.width * scale, height: r.height * scale })
const inside = (p: Point, r: Frame) => p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height
const relative = (e: { clientX: number; clientY: number }, stage: HTMLElement) => {
  const rect = stage.getBoundingClientRect()
  return { x: e.clientX - rect.left, y: e.clientY - rect.top }
}
const isPaint = (tool: PhotoTool) => tool === 'brush' || tool === 'eraser'

// An immediate footprint while Main recomposites the real layers. Concentric
// edges approximate falloff without a canvas-sized blur at high magnification.
function StrokePreview({ doc, paint, scale }: {
  doc: PhotoDocument; paint: Extract<PhotoEdit, { type: 'stroke' }>; scale: number
}) {
  const id = useId(), hardness = paint.hardness ?? 1
  const rings = hardness === 1 ? 1 : 6
  const path = (paint.points.length === 1 ? [paint.points[0], paint.points[0]] : paint.points).join(' ')
  return <svg className="photo-stroke" viewBox={'0 0 ' + doc.width + ' ' + doc.height} preserveAspectRatio="none"
    aria-hidden="true" opacity={paint.opacity}>
    {paint.erase && <defs><pattern id={id} width={16 / scale} height={16 / scale} patternUnits="userSpaceOnUse" viewBox="0 0 16 16">
      <rect width="16" height="16" fill="var(--photo-grid-light)"/>
      <path d="M0 0h8v8H0z M8 8h8v8H8z" fill="var(--photo-grid-dark)"/>
    </pattern></defs>}
    {Array.from({ length: rings }, (_, i) => <polyline key={i} points={path} fill="none"
      stroke={paint.erase ? 'url(#' + id + ')' : paint.color} strokeOpacity={1 / (rings - i)}
      strokeWidth={paint.size * (1 - (1 - hardness) * i / rings)} strokeLinecap="round" strokeLinejoin="round" />)}
  </svg>
}

// Drag a corner to resize from its opposite edge, or start a new rectangle elsewhere.
function cropAnchor(crop: Frame | undefined, start: Point, scale: number) {
  if (!crop) return start
  const right = crop.x + crop.width, bottom = crop.y + crop.height
  const x = Math.abs(start.x - crop.x) < Math.abs(start.x - right) ? crop.x : right
  const y = Math.abs(start.y - crop.y) < Math.abs(start.y - bottom) ? crop.y : bottom
  if (Math.max(Math.abs(start.x - x), Math.abs(start.y - y)) * scale > 8) return start
  return { x: x === right ? crop.x : right, y: y === bottom ? crop.y : bottom }
}

export function PhotoCanvas({ doc, preview, layer, tool, brush, zoom, onZoom, zh, disabled, strokes, apply, onText, textPosition, onCrop, crop, onError }: Props) {
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<Gesture | null>(null)
  const [view, setView] = useState({ width: 1, height: 1 })
  const [pan, setPan] = useState(zero)
  const [space, setSpace] = useState(false)
  const [pointer, setPointer] = useState<Point>()
  const [pending, setPending] = useState<Extract<PhotoEdit, { type: 'stroke' }>>()
  const fit = Math.min(16, fitScale(view, doc)), scale = zoom || fit
  const frame = imageFrame(view, doc, scale, pan)
  const offset = zoomPan(view, frame, zero, 1)
  const t = (cn: string, en: string) => zh ? cn : en
  const cursorTool = space ? 'hand' : tool

  function cancel() {
    const active = drag.current
    drag.current = null
    if (active && stage.current?.hasPointerCapture(active.id)) stage.current.releasePointerCapture(active.id)
    setPointer(undefined)
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      if (width && height) setView({ width, height })
    })
    observer.observe(stage.current!)
    const reset = () => { cancel(); setSpace(false) }
    window.addEventListener('blur', reset)
    return () => { observer.disconnect(); window.removeEventListener('blur', reset) }
  }, [])
  useLayoutEffect(() => { setPan(zero) }, [doc.id, doc.width, doc.height])
  useLayoutEffect(() => { if (!zoom) setPan(zero) }, [zoom])
  useLayoutEffect(cancel, [doc.id, doc.width, doc.height, layer?.id, disabled, tool, zoom, view])
  useLayoutEffect(() => { if (!disabled) setPending(undefined) }, [disabled, doc.id, doc.revision])

  function changeScale(value: number, anchor = { x: view.width / 2, y: view.height / 2 }) {
    if (drag.current) return
    if (!value) { setPan(zero); onZoom(0); return }
    const next = Math.min(16, Math.max(Math.min(fit, 0.02), value))
    setPan(zoomPan(view, frame, anchor, next / scale))
    onZoom(next)
  }
  function moveView(next: Point) {
    setPan(next)
    if (!zoom && (next.x || next.y)) onZoom(scale)
  }
  // React delegates wheel events as passive. Consume them here to keep the
  // workspace from scrolling or changing app zoom alongside the image.
  useLayoutEffect(() => {
    const node = stage.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (!e.deltaY) return
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1)
      changeScale(scale * Math.exp(-Math.max(-0.5, Math.min(0.5, delta / 600))), relative(e, node))
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => node.removeEventListener('wheel', wheel)
  })

  function begin(e: ReactPointerEvent<HTMLDivElement>) {
    if (drag.current || e.button !== 0 && e.button !== 1) return
    const start = relative(e, e.currentTarget)
    const action = e.button === 1 || !inside(start, frame) ? 'hand' : cursorTool
    e.currentTarget.focus({ preventScroll: true })
    e.preventDefault()
    if (action !== 'hand') {
      if (disabled) return
      if (isPaint(action) && (!layer?.visible || layer.kind.toLowerCase() !== 'pixel')) {
        onError(t('请先选择可见的像素图层，或新建一个图层。', 'Select a visible pixel layer or create a new layer.'))
        return
      }
      if (action === 'move' && !layer?.visible) {
        onError(t('请先选择可见图层。', 'Select a visible layer first.'))
        return
      }
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    const origin = action === 'crop' ? cropAnchor(crop, toImage(start, frame, doc, true), scale) : offset
    const points: StrokePoint[] = []
    if (isPaint(action)) addStrokePoint(points, toImage(start, frame, doc))
    drag.current = { id: e.pointerId, tool: action, start, origin, points }
    setPointer(start)
  }

  function movement(active: Gesture, point: Point) {
    return { dx: Math.round((point.x - active.start.x) / scale), dy: Math.round((point.y - active.start.y) / scale) }
  }
  function update(e: ReactPointerEvent<HTMLDivElement>, finish = false) {
    const active = drag.current
    const point = relative(e, e.currentTarget)
    if (!active) {
      if (!finish && isPaint(cursorTool)) setPointer(point)
      return
    }
    if (active.id !== e.pointerId) return
    if (isPaint(active.tool)) {
      for (const sample of e.nativeEvent.getCoalescedEvents?.() ?? []) {
        addStrokePoint(active.points, toImage(relative(sample, e.currentTarget), frame, doc))
      }
      addStrokePoint(active.points, toImage(point, frame, doc))
    }
    setPointer(point)
    if (!finish) return
    drag.current = null
    if (active.tool === 'hand') {
      moveView({ x: active.origin.x + point.x - active.start.x, y: active.origin.y + point.y - active.start.y })
    } else if (active.tool === 'crop') {
      const rect = cropBounds(active.origin, toImage(point, frame, doc, true))
      if (rect.width && rect.height) onCrop(rect)
    } else if (active.tool === 'text') {
      const p = toImage(point, frame, doc)
      onText(p.x, p.y)
    } else if (active.tool === 'move' && layer) {
      const { dx, dy } = movement(active, point)
      if (dx || dy) apply({ type: 'moveLayer', layer: layer.id, dx, dy })
    } else if (isPaint(active.tool) && layer) {
      const stroke = { ...brush, type: 'stroke' as const, layer: layer.id, points: active.points, erase: active.tool === 'eraser' }
      if (!strokes) setPending(stroke)
      apply(stroke)
    }
  }

  const active = drag.current
  const display = active?.tool === 'hand' && pointer ? imageFrame(view, doc, scale, {
    x: active.origin.x + pointer.x - active.start.x, y: active.origin.y + pointer.y - active.start.y,
  }) : frame
  const selection = active?.tool === 'crop' && pointer ? cropBounds(active.origin, toImage(pointer, frame, doc, true)) : crop
  const caret = active?.tool === 'text' && pointer ? toImage(pointer, frame, doc) : textPosition
  const delta = active?.tool === 'move' && pointer ? movement(active, pointer) : undefined
  const [left, top, width, height] = layer?.bounds ?? [0, 0, doc.width, doc.height]
  const paint = active && isPaint(active.tool) && layer
    ? { ...brush, type: 'stroke' as const, layer: layer.id, points: active.points, erase: active.tool === 'eraser' }
    : disabled ? pending : undefined
  const cursor = active?.tool === 'hand' ? 'grabbing' : cursorTool === 'hand' ? 'grab' : disabled ? 'default' :
    cursorTool === 'move' ? 'move' : cursorTool === 'text' ? 'text' : 'crosshair'

  return <div ref={stage} className="photo-stage" role="region" tabIndex={0} style={{ cursor }}
    aria-label={t('图像画布，滚轮缩放，按住空格拖动平移，Esc 取消拖动', 'Image canvas. Wheel to zoom, Space and drag to pan, Escape to cancel.')}
    onPointerDown={begin} onPointerMove={e => update(e)} onPointerUp={e => update(e, true)}
    onPointerLeave={() => { if (!drag.current) setPointer(undefined) }}
    onLostPointerCapture={e => { if (drag.current?.id === e.pointerId) cancel() }}
    onPointerCancel={e => { if (drag.current?.id === e.pointerId) cancel() }}
    onBlur={() => { cancel(); setSpace(false) }}
    onKeyUp={e => { if (e.code === 'Space') setSpace(false) }}
    onKeyDown={e => {
      if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Escape' && drag.current) cancel()
      else if (drag.current) return
      else if (e.code === 'Space') setSpace(true)
      else if (e.key === '+' || e.key === '=') changeScale(scale * 1.25)
      else if (e.key === '-') changeScale(scale / 1.25)
      else if (e.key === '0') changeScale(0)
      else if (e.key === '1') changeScale(1)
      else if (e.key.startsWith('Arrow')) {
        const step = e.shiftKey ? 80 : 16
        moveView({ x: offset.x + (e.key === 'ArrowLeft' ? step : e.key === 'ArrowRight' ? -step : 0),
          y: offset.y + (e.key === 'ArrowUp' ? step : e.key === 'ArrowDown' ? -step : 0) })
      } else return
      e.preventDefault(); e.stopPropagation()
    }}>
    <div className="photo-sheet" style={position(display, 1)}>
      <img draggable={false} src={preview} alt={doc.title} style={{ imageRendering: scale >= 4 ? 'pixelated' : 'auto' }}
        onError={() => onError(t('图像预览加载失败，请重新读取。', 'Image preview failed to load. Reload the document.'))}/>
      {strokes?.map((entry,i)=><StrokePreview key={i} doc={doc} paint={entry} scale={scale}/>)}
      {paint && <StrokePreview doc={doc} paint={paint} scale={scale}/>}
      {tool === 'crop' && selection && selection.width > 0 && selection.height > 0 &&
        <div className="photo-crop" style={position(selection, scale)}><i/><i/><i/><i/></div>}
      {tool === 'text' && caret && <div className="photo-caret" style={{ left: caret.x * scale, top: caret.y * scale }}/>}
      {tool === 'move' && layer?.visible && width > 0 && height > 0 && <div className="photo-move-outline"
        style={position({ x: left + (delta?.dx ?? 0), y: top + (delta?.dy ?? 0), width, height }, scale)}/>}
    </div>
    {!disabled && isPaint(cursorTool) && pointer && inside(pointer, display) && active?.tool !== 'hand' &&
      <div className="photo-brush-ring" style={{ left: pointer.x, top: pointer.y, width: brush.size * scale, height: brush.size * scale }}/>}
    {delta && <span className="photo-drag-info">Δx {delta.dx} · Δy {delta.dy} px</span>}
    {active?.tool === 'crop' && selection && <span className="photo-drag-info">{selection.width} × {selection.height} px</span>}
  </div>
}

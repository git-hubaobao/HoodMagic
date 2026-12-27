import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Focus, Magnet, Minus, Plus, RotateCw, Scan, Shrink } from 'lucide-react'
import type { AnimationContent, AnimationLayer, AnimationPreview, AnimationTransform } from '../../../../shared/animation/contracts'
import { interpolateAnimation, isRemotionSource } from '../../../../shared/animation/model'
import { setAnimatedValue } from './AnimationInspector'

type Props = {
  content: AnimationContent
  selected: string | undefined
  preview: AnimationPreview | undefined
  frame: number
  language: 'zh' | 'en'
  playback: boolean
  refresh: boolean
  focus: boolean
  onFocus: () => void
  onSelect: (id: string | undefined) => void
  onChange: (layer: AnimationLayer) => void
}
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
const active = (layer: AnimationLayer, frame: number) => layer.visible && frame >= layer.startFrame && frame < layer.endFrame
export const canDrawLocally = (content: AnimationContent) => !content.source.trim() &&
  content.layers.every(layer => layer.kind === 'text' || layer.kind === 'shape')

function at(layer: AnimationLayer, frame: number): AnimationTransform {
  const read = (key: keyof AnimationTransform) => interpolateAnimation(layer.keyframes[key], frame, layer.transform[key])
  return { x: read('x'), y: read('y'), scale: read('scale'), rotation: read('rotation'), opacity: read('opacity') }
}

// Match animationPage's native primitives while a draft is unsaved or playing.
// Code and imported originals are always rendered by Main.
function paint(canvas: HTMLCanvasElement, content: AnimationContent, frame: number, draft?: AnimationLayer) {
  const ctx = canvas.getContext('2d', {alpha:false})
  if (!ctx) return
  ctx.fillStyle = content.background
  ctx.fillRect(0, 0, content.width, content.height)
  for (const original of content.layers) {
    const layer = original.id === draft?.id ? draft : original
    if (!active(layer, frame)) continue
    const t = at(layer, frame)
    ctx.save()
    ctx.translate(t.x, t.y)
    ctx.rotate(t.rotation * Math.PI / 180)
    ctx.scale(t.scale, t.scale)
    ctx.globalAlpha = t.opacity
    ctx.fillStyle = layer.color
    if (layer.kind === 'shape') ctx.fillRect(-layer.width / 2, -layer.height / 2, layer.width, layer.height)
    if (layer.kind === 'text') {
      ctx.font = layer.fontSize + 'px Arial, Microsoft YaHei, sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(layer.text, 0, 0, layer.width)
    }
    ctx.restore()
  }
}

type Gesture = {
  layer: AnimationLayer
  origin: AnimationTransform
  startX: number
  startY: number
  mode: 'move' | 'scale' | 'rotate'
  id: number
}

export function AnimationStage({content, selected, frame, preview, language, playback, refresh, focus, onFocus, onSelect, onChange}: Props) {
  const t = (zh: string,en: string) => language === 'zh' ? zh : en
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const [guides, setGuides] = useState(false)
  const [snap, setSnap] = useState(true)
  const gesture = useRef<Gesture | undefined>(undefined)
  const [draft, setDraft] = useState<AnimationLayer>()
  const live = canDrawLocally(content) && (playback || refresh || !!draft)
  useLayoutEffect(() => {
    if (live && canvas.current) paint(canvas.current,content,frame,draft)
  }, [content, frame, live, draft])
  function cancel() { gesture.current = undefined; setDraft(undefined) }
  useEffect(() => {
    if (!draft) return
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') {e.preventDefault(); cancel()} }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [!!draft])
  useEffect(cancel, [frame, playback, content])
  const point = (e: React.PointerEvent) => {
    const rect = stage.current!.getBoundingClientRect()
    return {x: (e.clientX - rect.left) * content.width / rect.width, y: (e.clientY - rect.top) * content.height / rect.height}
  }
  const begin = (e: React.PointerEvent, layer: AnimationLayer, mode: Gesture['mode']) => {
    if (e.button !== 0 || gesture.current) return
    e.stopPropagation()
    const {x,y} = point(e)
    const element = stage.current!
    element.focus({preventScroll:true})
    element.setPointerCapture(e.pointerId)
    gesture.current = {layer, origin:at(layer,frame), startX:x, startY:y, mode, id:e.pointerId}
    onSelect(layer.id)
  }
  const move = (e: React.PointerEvent) => {
    const g = gesture.current
    if (!g || g.id !== e.pointerId) return
    const {x,y} = point(e)
    const a = g.origin
    let next = g.layer
    if (g.mode === 'move') {
      const threshold = snap && !e.altKey ? 5 * content.width / stage.current!.getBoundingClientRect().width : 0
      const align = (pos:number, size:number) => clamp(Math.abs(pos - size/2) < threshold ? size/2 : Math.round(pos), -10000, 10000)
      next = setAnimatedValue(next,'x',frame,align(a.x + x - g.startX,content.width))
      next = setAnimatedValue(next,'y',frame,align(a.y + y - g.startY,content.height))
    } else if (g.mode === 'scale') {
      const ratio = Math.hypot(x-a.x,y-a.y) / Math.max(1, Math.hypot(g.startX-a.x,g.startY-a.y))
      next = setAnimatedValue(next,'scale',frame,clamp(Math.round(a.scale * ratio * 1000)/1000,0.01,100))
    } else {
      const angle = Math.atan2(y-a.y,x-a.x)-Math.atan2(g.startY-a.y,g.startX-a.x)
      const step = e.shiftKey ? 15 : 1
      next = setAnimatedValue(next,'rotation',frame,clamp(Math.round((a.rotation+Math.atan2(Math.sin(angle),Math.cos(angle))*180/Math.PI)/step)*step,-36000,36000))
    }
    setDraft(next)
  }
  const fit = t('适应画布','Fit canvas')
  const zoomOut = t('缩小','Zoom out'), zoomIn = t('放大','Zoom in')
  const safety = t('安全框','Safe area'), magnet = t('吸附画布中心（按 Alt 暂停）','Snap to center (hold Alt to bypass)')
  const expand = focus ? t('恢复面板','Restore panels') : t('收起两侧面板','Hide both panels')
  return <>
    <div className="animation-viewport">
      <div ref={stage} className="animation-stage" tabIndex={0} aria-label={t('动画画布','Animation canvas')}
        style={{width:'min(' + (100*zoom) + 'cqw,' + (100*zoom*content.width/content.height) + 'cqh)', aspectRatio:content.width+'/'+content.height,backgroundColor:content.background}}
        onPointerDown={e=>{if (!playback && e.button === 0) {onSelect(undefined); stage.current?.focus()}}}
        onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={cancel}
        onPointerUp={e=>{if (e.pointerId === gesture.current?.id && draft) onChange(draft); cancel()}}>
        {preview && <img src={preview.dataUrl} alt={t('隔离环境渲染的动画帧','Animation frame rendered in isolation')} draggable={false}/>}
        {live && <canvas ref={canvas} width={content.width} height={content.height}/>}
        {guides && <div className="animation-safe"/>}
        {!playback && content.layers.map(item=>{
          const layer = draft?.id === item.id ? draft : item
          if (!active(layer,frame) || (layer.kind==='code' && !isRemotionSource(content.source))) return null
          const a = at(layer,frame)
          const chosen = item.id === selected
          const height = item.kind === 'text' ? item.fontSize*1.25 : item.height
          return <div key={item.id} className="animation-bounds" data-layer={item.id} data-active={chosen}
            onPointerDown={e=>begin(e,layer,'move')}
            style={{left:a.x/content.width*100+'%', top:a.y/content.height*100+'%', width:layer.width*a.scale/content.width*100+'%',
              height:height*a.scale/content.height*100+'%', transform:'translate(-50%,-50%) rotate('+a.rotation+'deg)'}}>
            {chosen && <>
              {['nw','ne','sw','se'].map(corner=><span key={corner} className={'animation-grip '+corner} title={t('等比缩放','Uniform scale')} onPointerDown={e=>begin(e,layer,'scale')}/>)}
              <span className="animation-grip rotate" title={t('旋转（Shift 每次 15°）','Rotate (Shift for 15°)')} onPointerDown={e=>begin(e,layer,'rotate')}><RotateCw size={13}/></span>
            </>}
          </div>
        })}
        {snap && draft && <div className="animation-center-lines" data-x={at(draft,frame).x===content.width/2} data-y={at(draft,frame).y===content.height/2}/>}
      </div>
    </div>
    <div className="animation-stage-tools">
      <button type="button" aria-label={zoomOut} title={zoomOut} disabled={zoom<=0.5} onClick={()=>setZoom(zoom-0.25)}><Minus size={14}/></button>
      <button type="button" aria-label={fit} title={fit} onClick={()=>setZoom(1)}>{zoom===1?t('适应','Fit'):Math.round(zoom*100)+'%'}</button>
      <button type="button" aria-label={zoomIn} title={zoomIn} disabled={zoom>=3} onClick={()=>setZoom(zoom+0.25)}><Plus size={14}/></button>
      <button type="button" aria-pressed={snap} aria-label={magnet} title={magnet} onClick={()=>setSnap(!snap)}><Magnet size={15}/></button>
      <button type="button" aria-pressed={guides} aria-label={safety} title={safety} onClick={()=>setGuides(!guides)}><Scan size={15}/></button>
      <button type="button" aria-label={expand} title={expand} onClick={onFocus}>{focus?<Shrink size={15}/>:<Focus size={15}/>}</button>
    </div>
  </>
}

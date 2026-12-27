import { Fragment, memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { AudioLines, ChevronDown, ChevronFirst, ChevronLast, ChevronRight, Code2, Diamond, Eye, EyeOff, Film, Image, ListVideo, Maximize2, Minus, Plus, Shapes, Type, Volume2, VolumeX } from 'lucide-react'
import type { AnimationAudioTrack, AnimationContent, AnimationLayer, AnimationTransform } from '../../../../shared/animation/contracts'
import { editTimeline, type TimelineTarget } from './animationTimelineEdit'
import './animation-timeline.css'

type Props = {
  content: AnimationContent
  frame: number
  selected?: string | undefined
  language: 'zh' | 'en'
  onSeek: (frame: number) => void
  onSelect: (id: string) => void
  onEdit: (change: (value: AnimationContent) => AnimationContent) => void
  getAudioBuffer?: ((assetId: string) => AudioBuffer | undefined) | undefined
}

const zoomSteps = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64]
const icons = { text: Type, shape: Shapes, image: Image, video: Film, code: Code2, audio: AudioLines }
const properties = ['x', 'y', 'scale', 'rotation', 'opacity'] as const
const peaks = new WeakMap<AudioBuffer, string>()
const resolution = 2048

// A bounded sample of the same decoded audio used by preview. Trimming only changes the viewport.
function waveform(buffer: AudioBuffer) {
  const cached = peaks.get(buffer)
  if (cached) return cached
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, index) => buffer.getChannelData(index))
  const upper: string[] = [], lower: string[] = []
  for (let x = 0; x < resolution; x++) {
    const start = Math.floor(x * buffer.length / resolution)
    const end = Math.ceil((x + 1) * buffer.length / resolution)
    let level = 0
    for (const samples of channels) {
      const step = Math.max(1, Math.ceil((end - start) / 128))
      for (let i = start; i < end; i += step) level = Math.max(level, Math.abs(samples[i]!))
    }
    const radius = Math.round(Math.min(1, level) * 11)
    upper.push(x + ',' + (12 - radius))
    lower.push(x + ',' + (12 + radius))
  }
  const points = [...upper, ...lower.reverse()].join(' ')
  peaks.set(buffer, points)
  return points
}

const Waveform = memo(({ buffer, trim, seconds }: { buffer: AudioBuffer; trim: number; seconds: number }) => {
  const units = resolution / buffer.duration
  return <svg aria-hidden="true" className="atl-wave" preserveAspectRatio="none" viewBox={`${trim * units} 0 ${seconds * units} 24`}>
    <polygon points={waveform(buffer)} fill="currentColor" />
  </svg>
})

function rulerTicks(frameCount: number, fps: number, width: number) {
  const least = Math.max(1, 72 * frameCount / Math.max(1, width))
  const step = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600].map(s => s * fps)
    .find(n => n >= least) ?? frameCount
  const spacing = least < fps / 2 ? [1, 2, 5, 10, 15, 20, 30].find(n => n >= least && fps % n === 0) ?? step : step
  const marks = []
  for (let f = 0; f < frameCount; f += spacing) {
    const text = f % fps ? Math.floor(f / fps) + 's ' + (f % fps) + 'f' : f / fps + 's'
    marks.push(<span key={f} style={{ left: f / frameCount * 100 + '%' }}>{text}</span>)
  }
  return { marks, interval: spacing / frameCount * 100 + '%' }
}

type Gesture = { id: number; x: number; pixels: number; target: TimelineTarget }

export function AnimationTimeline({ content, frame, language, selected, onSeek, onEdit, onSelect, getAudioBuffer }: Props) {
  const t = (zh: string, en: string) => language === 'zh' ? zh : en
  const [expanded, setExpanded] = useState(new Set<string>())
  const [zoomIndex, setZoomIndex] = useState(0)
  const [width, setWidth] = useState(0)
  const [draft, setDraft] = useState<AnimationContent>()
  const scroll = useRef<HTMLDivElement>(null), ruler = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const volumes = useRef(new Map<string, number>())
  const { layers, audio } = draft ?? content
  const count = Math.max(1, content.frameCount), fps = Math.max(1, content.fps)
  const percent = (f: number) => f * 100 / count + '%'
  const zoom = zoomSteps[zoomIndex]!
  const ticks = useMemo(() => rulerTicks(count, fps, width), [count, fps, width])
  const labels = { x: t('位置 X', 'Position X'), y: t('位置 Y', 'Position Y'), scale: t('缩放', 'Scale'),
    rotation: t('旋转', 'Rotation'), opacity: t('透明度', 'Opacity') }
  const stops = useMemo(() => {
    const current = content.layers.find(layer => layer.id === selected)
    return [...new Set((current ? [current] : content.layers).flatMap(layer =>
      Object.values(layer.keyframes).flatMap(list => list.map(k => k.frame))))].sort((a, b) => a - b)
  }, [content.layers, selected])
  const next = stops.findIndex(f => f > frame)
  const atOrAfter = stops.findIndex(f => f >= frame)
  const previous = (atOrAfter < 0 ? stops.length : atOrAfter) - 1
  useLayoutEffect(() => {
    const node = ruler.current!
    const observer = new ResizeObserver(() => setWidth(node.getBoundingClientRect().width))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (zoom === 1 || gesture.current) return
    const node = scroll.current!, edge = ruler.current!.getBoundingClientRect()
    const viewport = node.getBoundingClientRect()
    const position = edge.left + edge.width * frame / count
    const left = edge.left + node.scrollLeft, right = viewport.left + node.clientWidth - 12
    if (position < left || position > right) node.scrollLeft += position - (left + right) / 2
  }, [frame, count, width, zoom])

  const cancel = () => { gesture.current = null; setDraft(undefined) }
  function apply(target: TimelineTarget, delta: number) {
    const updated = editTimeline(content, target, delta)
    if (updated !== content) onEdit(value => editTimeline(value, target, delta))
    onSelect(target.id)
    if (target.kind === 'key') {
      const key = updated.layers.find(l => l.id === target.id)?.keyframes[target.property]?.[target.index]
      if (key) onSeek(key.frame)
    }
  }
  function controls(target: TimelineTarget, label: string) {
    return {
      'aria-label': label,
      title: label,
      onPointerDown(event: PointerEvent<HTMLButtonElement>) {
        if (event.button !== 0 || gesture.current) return
        event.currentTarget.setPointerCapture(event.pointerId)
        gesture.current = { id: event.pointerId, x: event.clientX, pixels: ruler.current!.getBoundingClientRect().width / count, target }
      },
      onLostPointerCapture: cancel,
      onClick(event: React.MouseEvent) { if (event.detail === 0) apply(target, 0) },
      onKeyDown(event: KeyboardEvent) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
        const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
        if (!direction) return
        event.preventDefault()
        event.stopPropagation()
        apply(target, direction * (event.shiftKey ? fps : 1))
      },
    }
  }
  function drag(event: PointerEvent, finish: boolean) {
    const active = gesture.current
    if (!active || event.pointerId !== active.id) return
    const delta = Math.round((event.clientX - active.x) / active.pixels)
    if (finish) {
      cancel()
      apply(active.target, delta)
    } else setDraft(editTimeline(content, active.target, delta))
  }
  function track(item: AnimationLayer | AnimationAudioTrack) {
    const layer = 'kind' in item ? item : undefined
    const sound = 'durationFrames' in item ? item : undefined
    const { id, startFrame } = item
    const end = 'endFrame' in item ? item.endFrame : Math.min(count, startFrame + item.durationFrames)
    const kind = layer?.kind ?? 'audio', Icon = icons[kind]
    const name = layer?.name || content.assets.find(a => a.id === item.assetId)?.name || t('未命名', 'Untitled')
    const label = language === 'zh' && layer ? new Map([['Title', '标题'], ['Accent', '装饰'], ['Code', '代码']]).get(name) ?? name : name
    const buffer = sound && getAudioBuffer?.(sound.assetId)
    const animated = properties.filter(p => layer?.keyframes[p]?.length)
    const open = animated.length > 0 && expanded.has(id)
    const span = `${startFrame}–${end - 1} ${t('帧', 'frames')}`
    const target = { id, kind: layer ? 'layer' as const : 'audio' as const }
    const toggle = layer ? (layer.visible ? t('隐藏', 'Hide') : t('显示', 'Show')) : (sound?.volume ? t('静音', 'Mute') : t('取消静音', 'Unmute'))
    return <Fragment key={target.kind + id}>
      <div className="atl-row" data-selected={id === selected} data-kind={kind} data-muted={layer ? !layer.visible : !sound?.volume}>
        <div className="atl-label">
          <button type="button" aria-label={toggle + ' ' + label} title={toggle} onClick={() => {
            if (layer) onEdit(value => ({ ...value, layers: value.layers.map(l => l.id === id ? { ...l, visible: !l.visible } : l) }))
            if (sound) {
              if (sound.volume) volumes.current.set(id, sound.volume)
              const volume = sound.volume ? 0 : volumes.current.get(id) ?? 1
              onEdit(value => ({ ...value, audio: value.audio.map(a => a.id === id ? { ...a, volume } : a) }))
            }
          }}>
            {layer ? layer.visible ? <Eye size={15} /> : <EyeOff size={15} /> : sound?.volume ? <Volume2 size={15} /> : <VolumeX size={15} />}
          </button>
          {animated.length > 0 ? <button type="button" aria-expanded={open} aria-label={t('关键帧', 'Keyframes') + ' ' + label}
            title={t('展开或收起关键帧', 'Toggle keyframes')} onClick={() => {
              const result = new Set(expanded)
              if (open) result.delete(id)
              else result.add(id)
              setExpanded(result)
            }}>{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button> : <span className="atl-indent" />}
          <button type="button" className="atl-name" title={name} aria-pressed={id === selected} onClick={() => onSelect(id)}>
            <Icon size={14} /><span>{label}</span>
          </button>
        </div>
        <div className="atl-lane">
          <div className="atl-clip" style={{ left: percent(startFrame), width: percent(end - startFrame) }}>
            <button type="button" className="atl-move" {...controls({ ...target, action: 'move' }, t('移动', 'Move') + ' ' + label + ' · ' + span)}>
              {buffer && sound ? <Waveform buffer={buffer} trim={sound.trimStartSeconds} seconds={(end - startFrame) / fps} /> :
                <span>{label} · {span}</span>}
            </button>
            <button type="button" className="atl-trim start" {...controls({ ...target, action: 'start' }, t('调整起点', 'Adjust start') + ' ' + label)} />
            <button type="button" className="atl-trim end" {...controls({ ...target, action: 'end' }, t('调整终点', 'Adjust end') + ' ' + label)} />
          </div>
        </div>
      </div>
      {open && layer && animated.map((property: keyof AnimationTransform) =>
        <div key={property} className="atl-row atl-property">
          <div className="atl-label">{labels[property]}</div>
          <div className="atl-lane">
            {layer.keyframes[property]!.map((key, index) =>
              <button key={index} type="button" className="atl-key" data-current={key.frame === frame} style={{ left: percent(key.frame) }}
                {...controls({ kind: 'key', id, property, index }, `${labels[property]} · ${key.frame}f · ${key.value}`)}>
                <Diamond size={13} fill="currentColor" />
              </button>)}
          </div>
        </div>)}
    </Fragment>
  }
  const title = t('动画时间轴', 'Animation timeline')
  const back = t('上一个关键帧', 'Previous keyframe'), forward = t('下一个关键帧', 'Next keyframe')
  const plus = t('放大时间轴', 'Zoom in timeline'), minus = t('缩小时间轴', 'Zoom out timeline'), fit = t('适应时长', 'Fit duration')
  const populated = Boolean(layers.length || audio.length)
  return <section aria-label={title} className="animation-timeline" onPointerMove={event => drag(event, false)}
    onPointerUp={event => drag(event, true)} onPointerCancel={cancel}
    onKeyDown={event => { if (event.key === 'Escape' && gesture.current) { event.stopPropagation(); cancel() } }}>
    <div className="atl-toolbar">
      <ListVideo size={16} /><strong>{t('时间轴', 'Timeline')}</strong>
      <button type="button" title={back} aria-label={back} disabled={previous < 0} onClick={() => onSeek(stops[previous]!)}><ChevronFirst size={16} /></button>
      <Diamond size={12} />
      <button type="button" title={forward} aria-label={forward} disabled={next < 0} onClick={() => onSeek(stops[next]!)}><ChevronLast size={16} /></button>
      <span className="atl-hint">{layers.length} {t('个图层', layers.length === 1 ? 'layer' : 'layers')} · {audio.length} {t('条音轨', audio.length === 1 ? 'audio track' : 'audio tracks')}</span>
      <button type="button" title={minus} aria-label={minus} disabled={!zoomIndex} onClick={() => setZoomIndex(zoomIndex - 1)}><Minus size={15} /></button>
      <span className="atl-zoom">{zoom * 100}%</span>
      <button type="button" title={plus} aria-label={plus} disabled={zoomIndex === zoomSteps.length - 1 || count === 1} onClick={() => setZoomIndex(zoomIndex + 1)}><Plus size={15} /></button>
      <button type="button" title={fit} aria-label={fit} onClick={() => setZoomIndex(0)}><Maximize2 size={14} /></button>
    </div>
    <div ref={scroll} className="atl-scroll">
      <div className="atl-sheet" style={{ '--zoom': zoom, '--interval': ticks.interval } as CSSProperties}>
        <div className="atl-row atl-head">
          <div className="atl-label">{t('图层与音轨', 'Layers & audio')}</div>
          <div className="atl-ruler" ref={ruler}>
            <div className="atl-ticks" aria-hidden="true">{ticks.marks}</div>
            <input type="range" aria-label={title} min={0} max={count - 1} step={1} value={frame}
              style={{ width: `calc(${percent(count - 1)} + 14px)` }} onChange={event => onSeek(Number(event.target.value))} />
          </div>
        </div>
        <div className="atl-body" onPointerDown={event => {
          if (event.button !== 0 || (event.target as HTMLElement).closest('button,.atl-label')) return
          const rect = ruler.current!.getBoundingClientRect()
          if (event.clientX >= rect.left) onSeek(Math.min(count - 1, Math.round((event.clientX - rect.left) / rect.width * count)))
        }}>
          {[...layers].reverse().map(track)}
          {audio.map(track)}
          {!populated && <div className="atl-empty">{t('暂无图层或音轨', 'No layers or audio tracks')}</div>}
        </div>
        <div className="atl-grid" aria-hidden="true"><div className="atl-playhead" style={{ left: percent(frame) }} /></div>
      </div>
    </div>
  </section>
}

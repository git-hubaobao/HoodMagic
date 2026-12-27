import { useRef, useState } from 'react'
import { ArrowLeftRight, ChevronLeft, ChevronRight, Diamond, Eye, EyeOff, PanelRightClose, Trash2 } from 'lucide-react'
import type { AnimationAudioTrack, AnimationContent, AnimationKeyframe, AnimationLayer, AnimationTransform } from '../../../../shared/animation/contracts'
import { ANIMATION_MAX_DIMENSION, ANIMATION_MAX_FPS, ANIMATION_MAX_PIXELS, ANIMATION_MAX_SECONDS } from '../../../../shared/animation/limits'
import { interpolateAnimation, isRemotionSource } from '../../../../shared/animation/model'
import { FormSelect } from '../../components/FormSelect'
import { AnimationKeyframeFrameInput } from './AnimationKeyframeFrameInput'
import './animation-inspector.css'

type Props = Readonly<{
  content: AnimationContent
  frame: number
  selected?: string | undefined
  language: 'zh' | 'en'
  onSeek: (frame: number) => void
  onSelect: (id: string | undefined) => void
  onEdit: (change: (content: AnimationContent) => AnimationContent) => void
  onResize: (count: number) => void
  onClose: () => void
}>
type Translate = (zh: string, en: string) => string
type Property = keyof AnimationTransform
const properties = ['x', 'y', 'scale', 'rotation', 'opacity'] as const
const maxKeys = 500

function withKeys(layer: AnimationLayer, property: Property, keys: readonly AnimationKeyframe[]): AnimationLayer {
  return { ...layer, keyframes: { ...layer.keyframes, [property]: keys } }
}

// Once animated, the renderer ignores the base value, even before the first key.
export function setAnimatedValue(layer: AnimationLayer, property: Property, frame: number, value: number): AnimationLayer {
  const keys = layer.keyframes[property]
  if (!keys?.length) {
    const limit = property === 'x' || property === 'y' ? 10000 : 36000
    return { ...layer, transform: { ...layer.transform, [property]: Math.max(-limit, Math.min(limit, value)) } }
  }
  const bounded = Math.max(-36000, Math.min(36000, value))
  if (keys.some(key => key.frame === frame)) {
    return withKeys(layer, property, keys.map(key => key.frame === frame ? { ...key, value: bounded } : key))
  }
  if (keys.length >= maxKeys) return layer
  const easing = keys.filter(key => key.frame < frame).at(-1)?.easing ?? 'linear'
  return withKeys(layer, property, [...keys, { frame, value: bounded, easing }].sort((a, b) => a.frame - b.frame))
}

type NumberProps = Readonly<{
  label: string; value: number; min: number; max: number; step?: number
  onCommit: (value: number) => void; disabled?: boolean; hint?: string
}>

function Numeric({ label, value, min, max, step, onCommit, disabled, hint }: NumberProps) {
  const [draft, setDraft] = useState<string>()
  const cancel = useRef(false)
  const next = draft === '' ? NaN : Number(draft)
  const invalid = draft !== undefined && (!Number.isFinite(next) || next < min || next > max || !!step && (next - min) % step !== 0)
  const help = hint ?? [min, max].join(' – ')
  return <label className="ani-field">
    <span>{label}</span>
    <input type="number" min={min} max={max} step={step ?? 'any'} value={draft ?? Number(value.toFixed(4))}
      aria-invalid={invalid} title={help} disabled={disabled}
      onChange={event => setDraft(event.currentTarget.value)}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.currentTarget.blur()
        if (event.key !== 'Escape' && event.key !== 'Enter') return
        event.preventDefault()
        event.stopPropagation()
        cancel.current = event.key === 'Escape'
        if (cancel.current || !invalid) event.currentTarget.blur()
      }}
      onBlur={() => {
        if (!cancel.current && draft !== undefined && !invalid && next !== value) onCommit(next)
        cancel.current = false
        setDraft(undefined)
      }}/>
    {invalid && <small role="alert">{help}</small>}
  </label>
}

function Color({ label, value, onCommit }: { label: string; value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState<string>()
  const valid = draft !== undefined && /^#[\da-f]{6}(?:[\da-f]{2})?$/iu.test(draft)
  return <div className="ani-color">
    <span>{label}</span>
    <input aria-label={label} type="color" value={value.slice(0, 7)} onChange={event => onCommit(event.target.value + value.slice(7))}/>
    <input aria-label={label + ' HEX'} type="text" maxLength={9} value={draft ?? value} aria-invalid={draft !== undefined && !valid}
      onChange={event => setDraft(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); setDraft(undefined) }
        if (event.key === 'Enter' && valid) event.currentTarget.blur()
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') event.currentTarget.blur()
      }}
      onBlur={() => { if (valid && draft !== value) onCommit(draft); setDraft(undefined) }}/>
  </div>
}

function Parameters({ content, onEdit, t }: Pick<Props, 'content' | 'onEdit'> & { t: Translate }) {
  return content.parameters.length ? <section>
    <h3>{t('自定义参数', 'Parameters')}</h3>
    {content.parameters.map(parameter => {
      const value = content.values[parameter.key] ?? parameter.default
      const update = (next: string | number) => onEdit(c => ({ ...c, values: { ...c.values, [parameter.key]: next } }))
      const label = parameter.label || parameter.key
      if (parameter.type === 'color') return <Color key={parameter.key} label={label} value={String(value)} onCommit={update}/>
      if (parameter.type === 'number') return <Numeric key={parameter.key} label={label} value={Number(value)}
        min={parameter.min ?? -100000} max={parameter.max ?? 100000} onCommit={update}/>
      return <label key={parameter.key}>{label}<input maxLength={2000} value={value} onChange={event => update(event.target.value)}/></label>
    })}
  </section> : null
}

function ProjectFields({ content, onEdit, onResize, t }: Props & { t: Translate }) {
  const { width, height, fps, frameCount } = content
  const maxSize = (other: number) => Math.min(ANIMATION_MAX_DIMENSION, Math.floor(ANIMATION_MAX_PIXELS / other / 2) * 2)
  const minimumFrames = content.layers.reduce((count, layer) =>
    Math.max(count, ...properties.map(key => (layer.keyframes[key]?.at(-1)?.frame ?? 0) + 1)), 1)
  const formats = [[1920, 1080], [1080, 1920], [1080, 1080], [1280, 720], [3840, 2160]] as const
  const preset = formats.findIndex(([w, h]) => w === width && h === height)
  const size = (w: number, h: number) => onEdit(c => ({ ...c, width: w, height: h }))
  const even = t('请输入偶数', 'Even numbers only')
  const swap = t('交换宽高', 'Swap dimensions')
  return <>
    <section>
      <h3>{t('画幅', 'Canvas')}</h3>
      <div className="ani-preset">
        <FormSelect value={preset} aria-label={t('画幅预设', 'Canvas preset')} onChange={event => {
          const format = formats[Number(event.target.value)]
          if (format) size(format[0], format[1])
        }}>
          {preset < 0 && <option value="-1">{t('自定义', 'Custom')}</option>}
          {formats.map(([w, h], i) => <option key={i} value={i}>{w} × {h} · {w === h ? '1:1' : w > h ? '16:9' : '9:16'}</option>)}
        </FormSelect>
        <button type="button" title={swap} aria-label={swap} onClick={() => size(height, width)}><ArrowLeftRight size={16}/></button>
      </div>
      <div className="ani-columns">
        <Numeric label={t('宽', 'Width')} value={width} min={2} max={maxSize(height)} step={2}
          hint={even + ' · 2 – ' + maxSize(height)} onCommit={next => size(next, height)}/>
        <Numeric label={t('高', 'Height')} value={height} min={2} max={maxSize(width)} step={2}
          hint={even + ' · 2 – ' + maxSize(width)} onCommit={next => size(width, next)}/>
      </div>
      <Color label={t('背景', 'Background')} value={content.background} onCommit={background => onEdit(c => ({ ...c, background }))}/>
    </section>
    <section>
      <h3>{t('时间设置', 'Timing')}</h3>
      <div className="ani-columns">
        <Numeric label={t('帧率', 'FPS')} value={fps} min={Math.ceil(frameCount / ANIMATION_MAX_SECONDS)} max={ANIMATION_MAX_FPS} step={1}
          onCommit={next => onEdit(c => ({ ...c, fps: next }))}/>
        <Numeric label={t('总帧数', 'Frames')} value={frameCount} min={minimumFrames} max={fps * ANIMATION_MAX_SECONDS} step={1}
          hint={minimumFrames + ' – ' + fps * ANIMATION_MAX_SECONDS + (minimumFrames > 1 ? t('，缩短前请移动末尾关键帧', '. Move the last keyframe to shorten further.') : '')}
          onCommit={onResize}/>
      </div>
      <Numeric label={t('时长（秒）', 'Duration (s)')} value={frameCount / fps}
        min={Number((minimumFrames / fps).toFixed(4))} max={ANIMATION_MAX_SECONDS}
        onCommit={seconds => { const count = Math.round(seconds * fps); if (count !== frameCount) onResize(count) }}/>
    </section>
    <Parameters t={t} content={content} onEdit={onEdit}/>
  </>
}

type EditLayer = (change: (layer: AnimationLayer) => AnimationLayer) => void
function Transforms({ layer, frame, content, onSeek, edit, t }: Props & { layer: AnimationLayer; edit: EditLayer; t: Translate }) {
  const labels = { x: t('位置 X', 'X'), y: t('位置 Y', 'Y'), scale: t('缩放 %', 'Scale %'), rotation: t('旋转 °', 'Angle °'), opacity: t('不透明度 %', 'Opacity %') }
  const frames = Array.from(new Set(properties.flatMap(p => (layer.keyframes[p] ?? []).map(k => k.frame)))).sort((a, b) => a - b)
  const previous = frames.filter(f => f < frame).at(-1)
  const next = frames.find(f => f > frame)
  const prevLabel = t('上一关键帧', 'Previous keyframe')
  const nextLabel = t('下一关键帧', 'Next keyframe')
  return <section>
    <div className="ani-key-nav">
      <h3>{t('变换', 'Transform')}</h3>
      <button type="button" aria-label={prevLabel} title={prevLabel} disabled={previous === undefined} onClick={() => onSeek(previous!)}><ChevronLeft size={16}/></button>
      <span>{t('帧 ', 'Frame ')}{frame}</span>
      <button type="button" aria-label={nextLabel} title={nextLabel} disabled={next === undefined} onClick={() => onSeek(next!)}><ChevronRight size={16}/></button>
    </div>
    {properties.map(property => {
      const keys = layer.keyframes[property] ?? []
      const index = keys.findIndex(key => key.frame === frame)
      const current = keys[index]
      const locked = !current && keys.length >= maxKeys
      const value = interpolateAnimation(keys, frame, layer.transform[property])
      const percentage = property === 'scale' || property === 'opacity'
      const factor = percentage ? 100 : 1
      const max = property === 'opacity' ? 100 : property === 'rotation' || (!percentage && keys.length) ? 36000 : 10000
      const label = labels[property]
      const title = locked ? t('已达 500 个关键帧上限', 'Limit of 500 keyframes reached')
        : (current ? t('删除关键帧', 'Delete keyframe') : t('添加关键帧', 'Add keyframe')) + ' · ' + label
      const patch = (delta: Partial<AnimationKeyframe>) => edit(l => withKeys(l, property,
        (l.keyframes[property] ?? []).map(key => key.frame === frame ? { ...key, ...delta } : key)))
      const toggle = () => edit(l => {
        const source = l.keyframes[property] ?? []
        if (current) return withKeys(l, property, source.filter(key => key.frame !== frame))
        if (!source.length) return withKeys(l, property, [{ frame, value: l.transform[property], easing: 'linear' }])
        return setAnimatedValue(l, property, frame, interpolateAnimation(source, frame, l.transform[property]))
      })
      return <div key={property} className="ani-transform">
        <Numeric label={label} value={value * factor} min={percentage ? 0 : -max} max={max} disabled={locked}
          onCommit={next => edit(l => setAnimatedValue(l, property, frame, next / factor))}/>
        <button type="button" aria-label={title} title={title} aria-pressed={!!current} disabled={locked} onClick={toggle}>
          <Diamond size={15} fill={current ? 'currentColor' : 'none'}/>
        </button>
        {current && <div className="ani-key-edit">
          <AnimationKeyframeFrameInput key={frame} frame={frame} min={(keys[index - 1]?.frame ?? -1) + 1}
            max={(keys[index + 1]?.frame ?? content.frameCount) - 1} label={t('关键帧帧号', 'Keyframe frame') + ' · ' + label}
            onMove={next => { patch({ frame: next }); onSeek(next) }}/>
          <FormSelect aria-label={t('缓动', 'Easing') + ' · ' + label} value={current.easing}
            onChange={event => patch({ easing: event.target.value as AnimationKeyframe['easing'] })}>
            <option value="linear">{t('线性', 'Linear')}</option>
            <option value="ease-in">{t('缓入', 'Ease in')}</option>
            <option value="ease-out">{t('缓出', 'Ease out')}</option>
            <option value="step">{t('保持', 'Hold')}</option>
          </FormSelect>
        </div>}
      </div>
    })}
  </section>
}

function LayerFields(props: Props & { layer: AnimationLayer; t: Translate }) {
  const { layer, content, onEdit, t } = props
  const edit: EditLayer = change => onEdit(c => ({ ...c, layers: c.layers.map(l => l.id === layer.id ? change(l) : l) }))
  const set = (patch: Partial<AnimationLayer>) => edit(l => ({ ...l, ...patch }))
  const visibility = layer.visible ? t('隐藏图层', 'Hide layer') : t('显示图层', 'Show layer')
  return <>
    <section>
      <div className="ani-preset">
        <input aria-label={t('名称', 'Name')} value={layer.name} maxLength={180} onChange={event => set({ name: event.target.value })}/>
        <button type="button" aria-label={visibility} title={visibility} onClick={() => set({ visible: !layer.visible })}>
          {layer.visible ? <Eye size={16}/> : <EyeOff size={16}/>}
        </button>
      </div>
      {layer.kind === 'text' && <>
        <textarea aria-label={t('文字', 'Text')} rows={2} value={layer.text} maxLength={8000} onChange={event => set({ text: event.target.value })}/>
        <Numeric label={t('字号', 'Font size')} min={8} max={500} value={layer.fontSize} onCommit={fontSize => set({ fontSize })}/>
      </>}
      {(layer.kind === 'text' || layer.kind === 'shape') &&
        <Color label={t('颜色', 'Color')} value={layer.color} onCommit={color => set({ color })}/>}
    </section>
    {layer.kind !== 'code' || isRemotionSource(content.source) ? <Transforms {...props} edit={edit}/> : null}
    {layer.kind === 'code' && <Parameters {...props}/>}
    <section>
      {layer.kind !== 'code' && <div className="ani-columns">
        <Numeric label={t('宽', 'Width')} value={layer.width} min={1} max={10000} onCommit={width => set({ width })}/>
        <Numeric label={t('高', 'Height')} value={layer.height} min={1} max={10000} onCommit={height => set({ height })}/>
      </div>}
      <div className="ani-columns">
        <Numeric label={t('起始帧', 'Start')} value={layer.startFrame} min={0} max={layer.endFrame - 1} step={1} onCommit={startFrame => set({ startFrame })}/>
        <Numeric label={t('末帧', 'Last')} value={layer.endFrame - 1} min={layer.startFrame} max={content.frameCount - 1} step={1} onCommit={last => set({ endFrame: last + 1 })}/>
      </div>
    </section>
  </>
}

function AudioFields({ content, track, onEdit, onSelect, t }: Props & { track: AnimationAudioTrack; t: Translate }) {
  const set = (patch: Partial<AnimationAudioTrack>) => onEdit(c => ({ ...c, audio: c.audio.map(a => a.id === track.id ? { ...a, ...patch } : a) }))
  return <section>
    <h3>{content.assets.find(asset => asset.id === track.assetId)?.name}</h3>
    <Numeric label={t('音量 %', 'Volume %')} value={track.volume * 100} min={0} max={400} onCommit={value => set({ volume: value / 100 })}/>
    <Numeric label={t('起始帧', 'Start frame')} value={track.startFrame} min={0} max={content.frameCount - 1} step={1} onCommit={startFrame => set({ startFrame })}/>
    <Numeric label={t('裁切起点（秒）', 'Trim start (s)')} value={track.trimStartSeconds} min={0} max={86400} onCommit={trimStartSeconds => set({ trimStartSeconds })}/>
    <Numeric label={t('时长（帧）', 'Duration (f)')} value={track.durationFrames} min={1} max={content.frameCount} step={1} onCommit={durationFrames => set({ durationFrames })}/>
    <button type="button" onClick={() => {
      onEdit(c => ({ ...c, audio: c.audio.filter(a => a.id !== track.id) }))
      onSelect(undefined)
    }}><Trash2 size={14}/>{t('移除音轨', 'Remove track')}</button>
  </section>
}

export function AnimationInspector(props: Props) {
  const { content, selected, language, onSelect, onClose } = props
  const t: Translate = (zh, en) => language === 'zh' ? zh : en
  const layer = content.layers.find(l => l.id === selected)
  const track = content.audio.find(a => a.id === selected)
  const close = t('收起属性面板', 'Close properties')
  return <>
    <div className="animation-section-heading ani-heading">
      <h2>{layer ? t('图层属性', 'Layer') : track ? t('音轨属性', 'Audio') : t('工程属性', 'Project properties')}</h2>
      {(layer || track) && <button type="button" onClick={() => onSelect(undefined)}>{t('工程', 'Project')}</button>}
      <button type="button" title={close} aria-label={close} onClick={onClose}><PanelRightClose size={16}/></button>
    </div>
    <div className="ani-fields" key={selected}>
      {layer ? <LayerFields {...props} layer={layer} t={t}/> :
        track ? <AudioFields {...props} track={track} t={t}/> : <ProjectFields {...props} t={t}/>}
    </div>
  </>
}

import { useLayoutEffect, useState, type FormEvent } from 'react'
import { ArrowDown, ArrowUp, Circle, Copy, Eye, EyeOff, FlipHorizontal2, FlipVertical2, History, Layers, Plus, RotateCw, SlidersHorizontal, Square, Star, Trash2, Triangle } from 'lucide-react'
import type { PhotoDocument, PhotoEdit, PhotoLayer, PhotoVersion } from '../../../../shared/photo-editor'
import type { PhotoBrush, PhotoTool } from './PhotoCanvas'
import type { Frame, Point } from './photoCanvasGeometry'
import { PhotoFontPicker } from './PhotoFontPicker'
import { FormSelect } from '../../components/FormSelect'
import './photo-inspector.css'

type Props = {
  fonts: (input:Record<string,never>)=>Promise<string[]>
  zh: boolean; doc: PhotoDocument; versions: PhotoVersion[]; disabled: boolean
  apply: (edit: PhotoEdit) => void; restore: (revision: number) => void
  tool: PhotoTool | 'adjust' | 'shape'; layer: PhotoLayer | undefined; select: (id: number) => void
  brush: PhotoBrush; setBrush: (value: PhotoBrush) => void
  crop: Frame | undefined; setCrop: (value: Frame) => void
  textPosition: Point | undefined; setTextPosition: (value: Point) => void
}
const translate = (zh: boolean) => (cn: string, en: string) => zh ? cn : en
const isPixel = (layer?: PhotoLayer) => layer?.visible && layer.kind.toLowerCase() === 'pixel'
const submit = (run: (data: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  run(new FormData(e.currentTarget))
}
const number = (data: FormData, name: string) => Number(data.get(name))

// Keep incomplete numeric input editable. A valid value updates the overlay;
// coordinates supplied by the canvas take precedence over an old field draft.
function Numeric({ label, name, value, min, max, step = 1, change }: {
  label: string; name: string; value: number; min: number; max: number; step?: number; change?: (n: number) => void
}) {
  const [draft, setDraft] = useState(String(value))
  useLayoutEffect(() => { setDraft(String(value)) }, [value])
  return <label>{label}<input type="number" name={name} value={draft} min={min} max={max} step={step} required
    onChange={e => {
      setDraft(e.target.value)
      if (e.target.validity.valid) change?.(e.target.valueAsNumber)
    }}/></label>
}

function ColorField({ zh, value, change }: { zh: boolean; value: string; change: (value: string) => void }) {
  const [code, setCode] = useState(value)
  useLayoutEffect(() => { setCode(value) }, [value])
  return <div className="photo-color">
    <input aria-label={zh ? '颜色' : 'Color'} type="color" value={value} onChange={e => change(e.target.value)}/>
    <input aria-label={zh ? '十六进制颜色' : 'Hex color'} type="text" value={code} required pattern="#[0-9a-fA-F]{6}" maxLength={7}
      onChange={e => { setCode(e.target.value); if (e.target.validity.valid) change(e.target.value) }}/>
  </div>
}

function LayerProperties({ layer, zh, apply, fonts }: Pick<Props, 'zh' | 'apply' | 'fonts'> & { layer: PhotoLayer }) {
  const t = translate(zh), id = layer.id
  const [style, setStyle] = useState<Omit<Extract<PhotoEdit, { type: 'textStyle' }>, 'type' | 'layer'>>({})
  const [offset, setOffset] = useState({ dx: 0, dy: 0 })
  const opacity = Math.round(layer.opacity * 100)
  return <>
    <form onSubmit={submit(data => {
      const value = number(data, 'opacity')
      apply({ type: 'layer', layer: id, name: String(data.get('name')), ...(value === opacity ? {} : { opacity: value / 100 }) })
    })}>
      <label>{t('图层名', 'Layer name')}<input name="name" required defaultValue={layer.name} maxLength={200}/></label>
      <Numeric label={t('不透明度 %', 'Opacity %')} name="opacity" min={0} max={100} value={opacity}/>
      <button>{t('应用图层属性', 'Apply properties')}</button>
    </form>
    {layer.kind.toLowerCase() === 'type' && <>
      <form onSubmit={submit(data => apply({ type: 'editText', layer: id, text: String(data.get('text')) }))}>
        <label>{t('文字内容', 'Text')}<textarea name="text" defaultValue={layer.text} required maxLength={2000}/></label>
        <button>{t('修改文字', 'Edit text')}</button>
      </form>
      <form onSubmit={submit(() => apply({ type: 'textStyle', layer: id, ...style }))}>
        <strong>{t('文字样式', 'Text style')}</strong>
        <small>{t('只应用改动过的样式。', 'Only changed styles will be applied.')}</small>
        <PhotoFontPicker zh={zh} fonts={fonts} value={style.fontFamily ?? layer.fontFamily ?? ''} onChange={fontFamily=>{
          const next={...style}
          if(fontFamily===layer.fontFamily)delete next.fontFamily
          else next.fontFamily=fontFamily
          setStyle(next)
        }}/>
        <Numeric label={t('字号 pt', 'Size pt')} name="size" value={layer.size ?? 24} min={1} max={1296} step={0.1}
          change={size => setStyle({ ...style, size })}/>
        <ColorField zh={zh} value={style.color ?? '#202020'} change={color => setStyle({ ...style, color })}/>
        <div className="photo-pair">{(['bold', 'italic'] as const).map(key => {
          const name = key === 'bold' ? t('粗体', 'Bold') : t('斜体', 'Italic')
          return <div key={key}>{name}<FormSelect value={String(style[key] ?? '')} aria-label={name} onChange={e => {
            const next = { ...style }
            if (!e.target.value) delete next[key]
            else next[key] = e.target.value === 'true'
            setStyle(next)
          }}><option value="">{t('保持', 'Keep')}</option><option value="true">{t('开启', 'On')}</option><option value="false">{t('关闭', 'Off')}</option></FormSelect></div>
        })}</div>
        <button disabled={!Object.keys(style).length}>{t('应用文字样式', 'Apply text style')}</button>
      </form>
    </>}
    <form onSubmit={submit(() => apply({ type: 'moveLayer', layer: id, ...offset }))}>
      <div className="photo-pair">{(['dx','dy'] as const).map((name, i) => <Numeric key={name} label={i ? 'ΔY · px' : 'ΔX · px'} name={name}
        value={0} min={-16384} max={16384} change={n => setOffset({ ...offset, [name]: n })}/>)}</div>
      <button disabled={!offset.dx && !offset.dy}>{t('移动图层', 'Move layer')}</button>
    </form>
  </>
}

function LayerPanel({ fonts, doc, zh, layer, apply, select }: Props) {
  const t = translate(zh), [deleting, setDeleting] = useState<number>()
  const index = doc.layers.findIndex(l => l.id === layer?.id)
  const above = doc.layers[index - 1], below = doc.layers[index + 1]
  const kinds: Record<string, string> = { Pixel: '像素', Type: '文字', Shape: '形状', Group: '组', Adjustment: '调整' }
  const actions = [
    [Plus, t('新建图层', 'New layer'), true, () => apply(layer ? { type: 'newLayer', layer: layer.id } : { type: 'newLayer' })],
    [Copy, t('复制图层', 'Duplicate layer'), layer, () => layer && apply({ type: 'duplicateLayer', layer: layer.id })],
    [ArrowUp, t('图层上移', 'Raise layer'), layer && above, () => layer && above && apply({ type: 'reorderLayer', layer: layer.id, target: above.id, position: 'above' })],
    [ArrowDown, t('图层下移', 'Lower layer'), layer && below, () => layer && below && apply({ type: 'reorderLayer', layer: layer.id, target: below.id, position: 'below' })],
    [Trash2, t('删除图层', 'Delete layer'), layer && doc.layers.length > 1, () => setDeleting(layer?.id)],
  ] as const
  useLayoutEffect(() => { setDeleting(undefined) }, [layer?.id, doc.revision])
  return <>
    <div className="photo-layer-actions">{actions.map(([Icon, label, enabled, run]) =>
      <button key={label} aria-label={label} title={label} disabled={!enabled} onClick={run}><Icon size={16}/></button>)}</div>
    {layer && deleting === layer.id && <div className="photo-delete">
      <span>{t('删除图层', 'Delete layer')} “{layer.name}”?</span>
      <button onClick={() => setDeleting(undefined)}>{t('取消', 'Cancel')}</button>
      <button onClick={() => apply({ type: 'deleteLayer', layer: layer.id })}>{t('确认删除', 'Confirm delete')}</button>
    </div>}
    <div className="photo-layers">{doc.layers.map(l => <div key={l.id} data-selected={l.id === layer?.id}>
      <button aria-label={(l.visible ? t('隐藏', 'Hide') : t('显示', 'Show')) + ' ' + l.name}
        onClick={() => apply({ type: 'layer', layer: l.id, visible: !l.visible })}>{l.visible ? <Eye size={16}/> : <EyeOff size={16}/>}</button>
      <button aria-pressed={l.id === layer?.id} onClick={() => select(l.id)}><span title={l.name}>{l.name}</span><small>{zh ? kinds[l.kind] ?? l.kind : l.kind}</small></button>
    </div>)}</div>
    {layer && <LayerProperties fonts={fonts} key={layer.id + '-' + doc.revision} layer={layer} zh={zh} apply={apply}/>}
  </>
}

function ToolPanel({ fonts, doc, zh, tool, apply, select, brush, setBrush, layer, crop, setCrop, textPosition, setTextPosition }: Props) {
  const t = translate(zh)
  const [fontFamily,setFontFamily]=useState('')
  const [color, setColor] = useState('#202020')
  const [kind, setKind] = useState<Extract<PhotoEdit, { type: 'shape' }>['kind']>('rect')
  const textPoint = textPosition ?? { x: Math.floor(doc.width * 0.08), y: Math.floor(doc.height * 0.5) }
  const bounds = crop ?? { x: 0, y: 0, width: doc.width, height: doc.height }
  const cropChange = (partial: Partial<Frame>) => {
    const next = { ...bounds, ...partial }
    setCrop({ ...next, width: Math.min(next.width, doc.width - next.x), height: Math.min(next.height, doc.height - next.y) })
  }
  const xy = (position: Point, change?: (p: Point) => void) => <div className="photo-pair">
    <Numeric label="X · px" name="x" value={position.x} min={0} max={doc.width - 1} change={x => change?.({ ...position, x })}/>
    <Numeric label={tool === 'text' ? t('基线 Y · px', 'Baseline Y · px') : 'Y · px'} name="y" value={position.y} min={0} max={doc.height - 1} change={y => change?.({ ...position, y })}/>
  </div>
  const size = (width: number, height: number, cropping = false) => <div className="photo-pair">
    <Numeric label={t('宽度 px', 'Width px')} name="width" min={1} max={cropping ? doc.width - bounds.x : 8192} value={width} change={width => cropping && cropChange({ width })}/>
    <Numeric label={t('高度 px', 'Height px')} name="height" min={1} max={cropping ? doc.height - bounds.y : 8192} value={height} change={height => cropping && cropChange({ height })}/>
  </div>
  const rectangle = (data: FormData) => ({ x: number(data, 'x'), y: number(data, 'y'), width: number(data, 'width'), height: number(data, 'height') })
  const pixels = doc.layers.filter(isPixel)
  const pixelChoice = <>{pixels.length ? <FormSelect aria-label={t('像素图层', 'Pixel layer')} value={isPixel(layer) ? layer?.id : ''} onChange={e => select(Number(e.target.value))}>
    {!isPixel(layer) && <option value="" disabled>{t('选择像素图层', 'Select pixel layer')}</option>}
    {pixels.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
  </FormSelect> : <small>{t('请先新建或显示像素图层。', 'Create or show a pixel layer first.')}</small>}</>
  if (tool === 'text') return <form onSubmit={submit(data => apply({ type: 'text', ...(fontFamily?{fontFamily}:{}), text: String(data.get('text')), x: number(data, 'x'), y: number(data, 'y'), size: number(data, 'size'), color }))}>
    <label>{t('文字内容', 'Text')}<textarea name="text" required maxLength={2000} placeholder={t('输入标题或说明', 'Enter a title or caption')}/></label>
    <small>{t('在图像上单击，设置文字起点。', 'Click the image to place the text.')}</small>
    <PhotoFontPicker fonts={fonts} zh={zh} value={fontFamily} onChange={setFontFamily}/>
    {xy(textPoint, setTextPosition)}
    <Numeric label={t('字号 pt', 'Size pt')} name="size" value={Math.max(1, Math.round(doc.height / 15))} min={1} max={1296} step={0.1}/>
    <ColorField zh={zh} value={color} change={setColor}/>
    <button className="primary-button">{t('创建文字图层', 'Create text layer')}</button>
  </form>
  if (tool === 'shape') return <form onSubmit={submit(data => apply({ type: 'shape', kind, color, ...rectangle(data) }))}>
    <div className="photo-shapes">{([['rect', Square, t('矩形', 'Rectangle')], ['ellipse', Circle, t('椭圆', 'Ellipse')],
      ['triangle', Triangle, t('三角形', 'Triangle')], ['star', Star, t('星形', 'Star')]] as const).map(([value, Icon, label]) =>
      <button key={value} type="button" title={label} aria-label={label} aria-pressed={kind === value} onClick={() => setKind(value)}><Icon size={17}/></button>)}</div>
    {xy({ x: Math.floor(doc.width / 4), y: Math.floor(doc.height / 4) })}
    {size(Math.ceil(doc.width / 2), Math.ceil(doc.height / 2))}
    <ColorField zh={zh} value={color} change={setColor}/>
    <button className="primary-button">{t('创建形状图层', 'Create shape layer')}</button>
  </form>
  if (tool === 'crop') return <form onSubmit={submit(data => apply({ type: 'crop', ...rectangle(data) }))}>
    <small>{t('在图像上拖出范围，拖动四角微调。', 'Drag a rectangle, then resize from a corner.')}</small>
    {xy(bounds, cropChange)}{size(bounds.width, bounds.height, true)}
    <button type="button" onClick={() => setCrop({ x: 0, y: 0, width: doc.width, height: doc.height })}>{t('重置范围', 'Reset bounds')}</button>
    <button className="primary-button">{t('应用裁切', 'Apply crop')}</button>
  </form>
  if (tool === 'brush' || tool === 'eraser') return <section>
    <strong>{tool === 'brush' ? t('画笔', 'Brush') : t('橡皮擦', 'Eraser')}</strong>
    {pixelChoice}
    <button onClick={() => apply(layer ? { type: 'newLayer', layer: layer.id } : { type: 'newLayer' })}><Plus size={16}/>{t('新建图层', 'New layer')}</button>
    {tool === 'brush' && <ColorField zh={zh} value={brush.color} change={color => setBrush({ ...brush, color })}/>}
    {(['size', 'opacity', 'hardness'] as const).map(name => {
      const label = name === 'size' ? t('大小 px', 'Size px') : name === 'opacity' ? t('不透明度 %', 'Opacity %') : t('硬度 %', 'Hardness %')
      const min = name === 'size' ? 1 : 0, max = name === 'size' ? 512 : 100, unit = name === 'size' ? 1 : 100
      const value = Math.round(brush[name] * unit)
      const change = (n: number) => setBrush({ ...brush, [name]: n / unit })
      return <div className="photo-brush-control" key={name}>
        <Numeric label={label} name={name} value={value} min={min} max={max} change={change}/>
        <input type="range" aria-label={label} value={value} min={min} max={max} onChange={e => change(e.target.valueAsNumber)}/>
      </div>
    })}
  </section>
  return <>
    <section>
      <strong>{t('画布变换', 'Transform canvas')}</strong>
      <button onClick={() => apply({ type: 'rotate' })}><RotateCw size={16}/>{t('顺时针旋转 90°', 'Rotate 90° clockwise')}</button>
      <div className="photo-pair">
        <button onClick={() => apply({ type: 'flip', axis: 'horizontal' })}><FlipHorizontal2 size={16}/>{t('水平翻转', 'Flip X')}</button>
        <button onClick={() => apply({ type: 'flip', axis: 'vertical' })}><FlipVertical2 size={16}/>{t('垂直翻转', 'Flip Y')}</button>
      </div>
    </section>
    <form onSubmit={submit(data => apply({ type: 'resize', width: number(data, 'width'), height: number(data, 'height') }))}>
      {size(doc.width, doc.height)}<button>{t('调整图像大小', 'Resize image')}</button>
    </form>
    <form onSubmit={submit(data => apply({ type: 'brightnessContrast', brightness: number(data, 'brightness'), contrast: number(data, 'contrast') }))}>
      <div className="photo-pair">
        <Numeric label={t('亮度', 'Brightness')} name="brightness" value={0} min={-150} max={150}/>
        <Numeric label={t('对比度', 'Contrast')} name="contrast" value={0} min={-50} max={100}/>
      </div>
      <button>{t('应用亮度与对比度', 'Apply brightness & contrast')}</button>
    </form>
    <form onSubmit={submit(data => apply({ type: 'hue', hue: number(data, 'hue'), saturation: number(data, 'saturation') }))}>
      <div className="photo-pair">
        <Numeric label={t('色相 °', 'Hue °')} name="hue" value={0} min={-180} max={180}/>
        <Numeric label={t('饱和度', 'Saturation')} name="saturation" value={0} min={-100} max={100}/>
      </div>
      <button>{t('应用色相与饱和度', 'Apply hue & saturation')}</button>
    </form>
    <form onSubmit={submit(data => layer && apply({ type: 'blur', layer: layer.id, radius: number(data, 'radius') }))}>
      <strong>{t('像素图层滤镜', 'Pixel layer filters')}</strong>
      {pixelChoice}
      <Numeric label={t('半径 px', 'Radius px')} name="radius" value={4} min={0.1} max={250} step={0.1}/>
      <button disabled={!isPixel(layer)}>{t('高斯模糊', 'Gaussian blur')}</button>
      <button type="button" disabled={!isPixel(layer)} onClick={() => layer && apply({ type: 'invert', layer: layer.id })}>{t('反相', 'Invert')}</button>
    </form>
  </>
}

function HistoryPanel({ doc, versions, zh, restore }: Props) {
  const t = translate(zh)
  const labels: Record<string, string> = {
    trash: t('移入回收站','Moved to trash'), untrash: t('从回收站恢复','Restored from trash'),
    resize: t('图像大小','Resize'), crop: t('裁切','Crop'), rotate: t('旋转','Rotate'), flip: t('翻转','Flip'),
    hue: t('色相与饱和度','Hue & saturation'), blur: t('高斯模糊','Gaussian blur'), invert: t('反相','Invert'),
    text: t('创建文字','Add text'), editText: t('修改文字','Edit text'), textStyle: t('文字样式','Text style'),
    layer: t('图层属性','Layer properties'), create: t('新建','Created'), rename: t('重命名','Rename'),
    library: t('素材库选图','From library'), restore: t('恢复版本','Restored'), import: t('导入','Imported'), collect: t('收回旧副本','Collected copy'),
    editor: t('编辑','Edit'), editorCopy: t('另存为新作品','Saved as a new work'), place: t('置入图片','Place image'),
    brightnessContrast: t('亮度与对比度','Brightness & contrast'), stroke: t('笔划','Stroke'), shape: t('形状','Shape'),
    newLayer: t('新建图层','New layer'), duplicateLayer: t('复制图层','Duplicate layer'), deleteLayer: t('删除图层','Delete layer'),
    moveLayer: t('移动图层','Move layer'), reorderLayer: t('调整图层顺序','Reorder layer'),
  }
  return <div className="photo-history">
    <small>{t('恢复时会创建新版本，已有版本都会保留。','Restore creates a new revision and keeps your history.')}</small>
    {versions.map(v => <div key={v.revision}>
      <span>r{v.revision} · {labels[v.action] ?? v.action}<small>{new Date(v.updatedAt).toLocaleString(zh ? 'zh-CN' : 'en-US')}</small></span>
      {v.revision === doc.revision ? <small>{t('当前','Current')}</small> : <button onClick={() => restore(v.revision)}>{t('恢复','Restore')}</button>}
    </div>)}
  </div>
}

export function PhotoInspector(props: Props) {
  const { zh, doc, disabled, tool, crop, textPosition } = props
  const t = translate(zh)
  const initial = tool === 'hand' || tool === 'move' ? 'layers' : 'properties'
  const [tab, setTab] = useState(initial)
  useLayoutEffect(() => { setTab(initial) }, [tool, doc.id])
  useLayoutEffect(() => {
    if ((tool === 'text' && textPosition) || (tool === 'crop' && crop)) setTab('properties')
  }, [crop, textPosition])
  return <aside className="photo-inspector" aria-label={t('图片编辑面板', 'Image inspector')}>
    <nav>{([['layers', Layers, t('图层', 'Layers')], ['properties', SlidersHorizontal, t('属性', 'Properties')], ['history', History, t('版本', 'History')]] as const).map(([key, Icon, label]) =>
      <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}><Icon size={16}/>{label}</button>)}</nav>
    <fieldset disabled={disabled}>
      {tab === 'layers' && <LayerPanel {...props}/>}
      {tab === 'properties' && <ToolPanel key={doc.id + '-' + tool + '-' + doc.revision} {...props}/>}
      {tab === 'history' && <HistoryPanel {...props}/>}
    </fieldset>
  </aside>
}

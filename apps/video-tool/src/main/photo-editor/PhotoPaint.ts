import { createCanvas, type Canvas } from '@napi-rs/canvas'
import type { PhotoEdit } from '../../shared/photo-editor'
import { PhotoBundle, blend, surface, type Layer, type Ink, type ShapeContent } from './PhotoBundle'
import { baseText, hueRanges } from './pcraftDefaults'
import { invalidPhoto } from './PhotoFiles'

type Edit<T> = Extract<PhotoEdit, { type: T }>
const ink = (color: string): Ink => ({
  mode: 'Rgb',
  alpha: 1,
  c: [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255).concat(0),
})
const rgb = (color: Ink) => color.c.slice(0, 3).map((v) => Math.round(v * 255))

export function addText(doc: PhotoBundle, p: Edit<'text'>) {
  const defaults = structuredClone(baseText)
  if (p.fontFamily) defaults.font_family = defaults.runs[0]!.style.font_family = p.fontFamily
  return doc.add(p.text.slice(0, 200), {
    ...defaults,
    kind: 'text',
    cache: surface(),
    text: p.text,
    size_pt: p.size,
    color: ink(p.color),
    transform: { m: [1, 0, 0, 1, p.x, p.y] },
    runs: [{ len: 0, style: { ...defaults.runs[0]!.style, color: ink(p.color) } }],
  })
}

function paintText(doc: PhotoBundle, l: Layer, p: Edit<'text' | 'editText' | 'textStyle'>) {
  const c = l.content
  if (c.kind !== 'text') throw new Error('请选择文字图层。 / Select a text layer.')
  const canvas = doc.canvas(),
    ctx = canvas.getContext('2d')
  const style = c.runs[0]!.style
  if (p.type === 'textStyle') {
    if (p.fontFamily) {
      c.font_family = style.font_family = p.fontFamily
      Object.assign(style, { postscript_name: null, font_style: '' })
    }
    if (p.color) c.color = ink(p.color)
    if (p.size) c.size_pt = p.size
    if (p.bold !== undefined) style.faux_bold = p.bold
    if (p.italic !== undefined) style.faux_italic = p.italic
  } else c.text = p.text
  const len = Buffer.byteLength(c.text)
  style.color = c.color
  style.size_pt = c.size_pt
  c.runs = [{ len, style }]
  c.paragraphs = [{ len, style: c.paragraphs[0]?.style ?? baseText.paragraphs[0]!.style }]
  c.psd_raw = null
  ctx.setTransform(...(c.transform.m as [number, number, number, number, number, number]))
  ctx.font = [
    style.faux_italic ? 'italic' : '',
    style.faux_bold ? 'bold' : '',
    c.size_pt + 'px',
    '"' + style.font_family.replace(/["\\]/gu, '') + '", "Microsoft YaHei", sans-serif',
  ]
    .filter(Boolean)
    .join(' ')
  ctx.fillStyle = 'rgb(' + rgb(c.color).join(',') + ')'
  c.text.split(/\r?\n/u).forEach((line, i) => ctx.fillText(line, 0, i * c.size_pt * 1.2))
  doc.store(l, canvas)
}

function shape(doc: PhotoBundle, p: Edit<'shape'>) {
  const canvas = doc.canvas(),
    ctx = canvas.getContext('2d')
  const { x, y, width: w, height: h } = p
  const points: number[][] = []
  if (p.kind === 'rect') points.push([x, y], [x + w, y], [x + w, y + h], [x, y + h])
  else if (p.kind === 'triangle') points.push([x + w / 2, y], [x + w, y + h], [x, y + h])
  else {
    const n = p.kind === 'star' ? 10 : 128
    for (let i = 0; i < n; i++) {
      const a = (i * Math.PI * 2) / n,
        r = p.kind === 'star' && i % 2 ? 0.45 : 1
      points.push([x + (w * (1 + r * Math.sin(a))) / 2, y + (h * (1 - r * Math.cos(a))) / 2])
    }
  }
  const knots = points.map(([px, py], i) => {
    const pt = { x: px!, y: py! }
    if (!i) ctx.moveTo(pt.x, pt.y)
    else ctx.lineTo(pt.x, pt.y)
    return { anchor: pt, in_ctrl: { ...pt }, out_ctrl: { ...pt }, smooth: false }
  })
  ctx.closePath()
  ctx.fillStyle = p.color
  ctx.fill()
  const content: ShapeContent = {
    kind: 'shape',
    cache: surface(),
    fill: { Solid: ink(p.color) },
    density: 1,
    feather: 0,
    stroke: null,
    live: null,
    triangle_live: null,
    psd_raw: null,
    path: { subpaths: [{ knots, closed: true, op: 'Combine' }], fill_rule: 'NonZero', inverted: false },
  }
  doc.store(doc.add(p.kind, content), canvas)
}

function paintStroke(canvas: Canvas, p: Edit<'stroke'>) {
  const brush = createCanvas(canvas.width, canvas.height)
  const ctx = brush.getContext('2d')
  const softness = 1 - (p.hardness ?? 1)
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.lineWidth = p.size * (1 - softness / 2)
  ctx.fillStyle = ctx.strokeStyle = p.color
  const [x, y] = p.points[0]!
  ctx.moveTo(x, y)
  for (const pt of p.points.slice(1)) ctx.lineTo(...pt)
  if (p.points.every(([px, py]) => px === x && py === y)) {
    ctx.arc(x, y, ctx.lineWidth / 2, 0, 2 * Math.PI)
    ctx.fill()
  } else ctx.stroke()
  const out = canvas.getContext('2d')
  out.globalAlpha = p.opacity ?? 1
  if (softness) out.filter = 'blur(' + p.size * softness * 0.12 + 'px)'
  if (p.erase) out.globalCompositeOperation = 'destination-out'
  out.drawImage(brush, 0, 0)
}

type Matrix = [number, number, number, number, number, number]
function transform(doc: PhotoBundle, p: Edit<'moveLayer' | 'flip' | 'rotate' | 'crop' | 'resize'>) {
  const { width: w, height: h } = doc.size
  const width = p.type === 'rotate' ? h : 'width' in p ? p.width : w
  const height = p.type === 'rotate' ? w : 'height' in p ? p.height : h
  const m: Matrix =
    p.type === 'moveLayer'
      ? [1, 0, 0, 1, p.dx, p.dy]
      : p.type === 'flip'
        ? p.axis === 'horizontal'
          ? [-1, 0, 0, 1, w, 0]
          : [1, 0, 0, -1, 0, h]
        : p.type === 'rotate'
          ? [0, 1, -1, 0, h, 0]
          : p.type === 'crop'
            ? [1, 0, 0, 1, -p.x, -p.y]
            : [width / w, 0, 0, height / h, 0, 0]
  for (const l of doc.layers) {
    if (p.type === 'moveLayer' && l.id !== p.layer) continue
    const c = l.content
    if (c.kind === 'adjustment') continue
    const canvas = createCanvas(width, height),
      ctx = canvas.getContext('2d')
    ctx.setTransform(...m)
    ctx.drawImage(doc.draw(l), 0, 0)
    if (c.kind === 'text') {
      ctx.transform(...(c.transform.m as Matrix))
      const { a, b, c: mc, d, e, f } = ctx.getTransform()
      c.transform.m = [a, b, mc, d, e, f]
      c.psd_raw = null
    } else if (c.kind === 'shape') {
      for (const sub of c.path.subpaths)
        for (const knot of sub.knots)
          for (const point of [knot.anchor, knot.in_ctrl, knot.out_ctrl]) {
            const { x, y } = point
            point.x = m[0] * x + m[2] * y + m[4]
            point.y = m[1] * x + m[3] * y + m[5]
          }
      c.live = c.triangle_live = null
    }
    doc.store(l, canvas)
  }
  Object.assign(doc.size, { width, height })
}

export function editPhoto(doc: PhotoBundle, p: PhotoEdit) {
  const layers = doc.layers
  const find = (id?: number) => {
    const i = id === undefined ? layers.length - 1 : layers.findIndex((l) => l.id === id)
    if (i < 0) throw new Error('图层不存在，请重新选择。 / Layer not found.')
    return i
  }
  const i = find('layer' in p ? p.layer : undefined),
    l = layers[i]!
  switch (p.type) {
    case 'text':
      return paintText(doc, addText(doc, p), p)
    case 'editText':
    case 'textStyle':
      return paintText(doc, l, p)
    case 'layer':
      if (p.name !== undefined) l.name = p.name
      if (p.visible !== undefined) l.visible = p.visible
      if (p.opacity !== undefined) l.opacity = p.opacity
      return
    case 'newLayer':
      doc.add(p.name ?? 'Layer ' + doc.next, undefined, i + 1)
      return
    case 'duplicateLayer': {
      const copy = structuredClone(l)
      copy.id = doc.next
      copy.name = l.name.slice(0, 1000) + ' copy'
      copy.locks.position = copy.locks.all = false
      layers.splice(i + 1, 0, copy)
      return
    }
    case 'deleteLayer':
      if (layers.length === 1) throw new Error('文档需至少保留一个图层。 / Keep at least one layer.')
      layers.splice(i, 1)
      return
    case 'reorderLayer':
      layers.splice(i, 1)
      layers.splice(find(p.target) + (p.position === 'above' ? 1 : 0), 0, l)
      return
    case 'moveLayer':
      if (l.locks.position || l.locks.all)
        throw new Error('图层位置已锁定，可复制后移动副本。 / Position locked. Duplicate the layer to move a copy.')
      return transform(doc, p)
    case 'resize':
    case 'crop':
    case 'rotate':
    case 'flip':
      return transform(doc, p)
    case 'shape':
      return shape(doc, p)
    case 'hue':
    case 'brightnessContrast':
      doc.add(p.type, {
        kind: 'adjustment',
        adjustment:
          p.type === 'hue'
            ? { HueSaturation: { hue: p.hue, saturation: p.saturation, lightness: 0, colorize: false, ranges: hueRanges } }
            : { BrightnessContrast: { brightness: p.brightness, contrast: p.contrast, legacy: false } },
      })
      return
    case 'invert':
    case 'blur':
    case 'stroke': {
      if (!l.visible || l.content.kind !== 'raster' || l.locks.pixels || l.locks.all)
        throw new Error('请选择可见的像素图层。 / Select a visible pixel layer.')
      const canvas = doc.draw(l)
      if (p.type === 'stroke') {
        paintStroke(canvas, p)
        doc.store(l, canvas)
      } else {
        const result = doc.canvas(),
          ctx = result.getContext('2d')
        ctx.filter = p.type === 'invert' ? 'invert(100%)' : 'blur(' + p.radius + 'px)'
        ctx.drawImage(canvas, 0, 0)
        doc.store(l, result)
      }
      return
    }
    default:
      throw invalidPhoto()
  }
}

export function composite(doc: PhotoBundle) {
  const canvas = doc.canvas(),
    ctx = canvas.getContext('2d')
  for (const layer of doc.layers) {
    if (!layer.visible || !layer.opacity) continue
    ctx.save()
    ctx.globalAlpha = layer.opacity * layer.fill_opacity
    if (layer.content.kind === 'adjustment') {
      const a = layer.content.adjustment
      if ('BrightnessContrast' in a)
        ctx.filter =
          'brightness(' +
          Math.max(0, 1 + a.BrightnessContrast.brightness / 150) +
          ') contrast(' +
          (1 + a.BrightnessContrast.contrast / 100) +
          ')'
      else ctx.filter = 'hue-rotate(' + a.HueSaturation.hue + 'deg) saturate(' + (1 + a.HueSaturation.saturation / 100) + ')'
      const copy = doc.canvas()
      copy.getContext('2d').drawImage(canvas, 0, 0)
      // The adjustment changes colour, not the coverage of translucent pixels.
      ctx.globalCompositeOperation = 'source-atop'
      ctx.drawImage(copy, 0, 0)
    } else {
      ctx.globalCompositeOperation = blend(layer)
      ctx.drawImage(doc.draw(layer), 0, 0)
    }
    ctx.restore()
  }
  return canvas
}

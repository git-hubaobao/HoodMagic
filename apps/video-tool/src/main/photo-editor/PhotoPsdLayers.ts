import type { Layer as PsdLayer, BlendMode } from 'ag-psd'
import { blend, blends, surface, type Layer, type ShapeContent, type Ink } from './PhotoBundle'
import { PhotoEditorRejection } from './PhotoFiles'

export function unsupported(): never {
  throw new PhotoEditorRejection(
    'photocraft_invalid',
    '该 PSD 包含暂不支持的图层、色彩或效果。请保留原稿，用简化副本重试。 / Unsupported PSD layer, colour or effect. Keep the original and try a simplified copy.',
  )
}
export function checkLayer(layer: PsdLayer) {
  if (
    layer.children ||
    layer.mask ||
    layer.realMask ||
    layer.filterMask ||
    layer.effects ||
    layer.placedLayer ||
    layer.artboard ||
    layer.clipping ||
    layer.knockout ||
    layer.filterEffectsMasks?.length ||
    layer.animationFrames?.length ||
    layer.vectorStroke?.strokeEnabled ||
    layer.vectorStroke?.fillEnabled === false ||
    (layer.vectorMask && !layer.vectorFill) ||
    layer.text?.textOnPath ||
    (layer.text?.styleRuns && layer.text.styleRuns.length > 1) ||
    (layer.text?.warp?.style && layer.text.warp.style !== 'none') ||
    layer.text?.orientation === 'vertical' ||
    layer.text?.shapeType === 'box' ||
    (layer.text?.paragraphStyleRuns && layer.text.paragraphStyleRuns.length > 1)
  )
    unsupported()
  if (layer.adjustment && ((layer.blendMode && layer.blendMode !== 'normal') || layer.vectorFill || layer.text)) unsupported()
  if (layer.adjustment?.type === 'hue/saturation') {
    const a = layer.adjustment
    if (
      a.colorize ||
      a.master?.lightness ||
      [a.reds, a.yellows, a.greens, a.cyans, a.blues, a.magentas].some((c) => c && (c.hue || c.saturation || c.lightness))
    )
      unsupported()
  }
}
export function importLayerProps(l: Layer, p: PsdLayer) {
  const mode = (p.blendMode ?? 'normal').replaceAll(' ', '-')
  const key = Object.entries(blends).find(([name, v]) => mode === (name === 'Normal' ? 'normal' : v))?.[0]
  if (!key) unsupported()
  l.blend = key
  l.name = p.name ?? l.name
  l.opacity = p.opacity ?? 1
  l.visible = !p.hidden
  l.fill_opacity = p.fillOpacity ?? 1
  l.locks = {
    position: !!p.protected?.position,
    pixels: !!p.protected?.composite,
    transparency: !!(p.protected?.transparency || p.transparencyProtected),
    artboard: !!p.protected?.artboards,
    all: !!p.protected?.all,
  }
}

export function importShape(p: PsdLayer): ShapeContent {
  const f = p.vectorFill,
    m = p.vectorMask
  if (
    !f ||
    f.type !== 'color' ||
    !('r' in f.color) ||
    !m?.paths.length ||
    m.invert ||
    m.disable ||
    m.fillStartsWithAllPixels ||
    p.text ||
    !p.imageData
  )
    unsupported()
  const color = f.color
  const subpaths = m.paths.map((path) => {
    if (
      (path.operation && path.operation !== 'combine') ||
      path.open ||
      path.knots.length < 2 ||
      path.fillRule !== m.paths[0]!.fillRule
    )
      unsupported()
    const knots = path.knots.map(({ points, linked }) => {
      const [x1, y1, x2, y2, x3, y3] = points as [number, number, number, number, number, number]
      return { in_ctrl: { x: x1, y: y1 }, anchor: { x: x2, y: y2 }, out_ctrl: { x: x3, y: y3 }, smooth: linked }
    })
    return { closed: true, knots, op: 'Combine' }
  })
  return {
    kind: 'shape',
    cache: surface(),
    fill: { Solid: { mode: 'Rgb', alpha: 1, c: [color.r / 255, color.g / 255, color.b / 255, 0] } },
    path: { subpaths, fill_rule: m.paths[0]!.fillRule === 'even-odd' ? 'EvenOdd' : 'NonZero', inverted: false },
    live: null,
    triangle_live: null,
    density: 1,
    feather: 0,
    stroke: null,
    psd_raw: null,
  }
}

export function exportLayerProps(l: Layer): PsdLayer {
  const op = blend(l)
  const p: PsdLayer = {
    name: l.name,
    opacity: l.opacity,
    hidden: !l.visible,
    fillOpacity: l.fill_opacity,
    blendMode: op === 'source-over' ? 'normal' : (op.replaceAll('-', ' ') as BlendMode),
    protected: {
      position: l.locks.position,
      composite: l.locks.pixels,
      all: l.locks.all,
      transparency: l.locks.transparency,
      artboards: l.locks.artboard,
    },
  }
  const c = l.content
  if (l.mask && (l.mask.surface.tiles.length || l.mask.surface.default !== 'ff')) unsupported()
  if (c.kind === 'text' && (c.runs.length !== 1 || c.paragraphs.length > 1)) unsupported()
  if (c.kind === 'shape') {
    const fill = (c.fill as { Solid?: Ink })?.Solid
    if (
      !fill ||
      fill.mode !== 'Rgb' ||
      fill.alpha !== 1 ||
      c.stroke ||
      !c.path.subpaths.length ||
      c.path.inverted ||
      c.feather ||
      c.density !== 1
    )
      unsupported()
    const [r, g, b] = fill.c.map((v) => Math.round(v * 255)) as [number, number, number]
    p.vectorFill = { type: 'color', color: { r, g, b } }
    p.vectorMask = {
      paths: c.path.subpaths.map((path) => {
        if (path.op !== 'Combine' || !path.closed) unsupported()
        return {
          open: false,
          operation: 'combine',
          fillRule: c.path.fill_rule === 'EvenOdd' ? 'even-odd' : 'non-zero',
          knots: path.knots.map(({ in_ctrl, anchor, out_ctrl, smooth }) => ({
            linked: smooth,
            points: [in_ctrl.x, in_ctrl.y, anchor.x, anchor.y, out_ctrl.x, out_ctrl.y],
          })),
        }
      }),
    }
  }
  return p
}

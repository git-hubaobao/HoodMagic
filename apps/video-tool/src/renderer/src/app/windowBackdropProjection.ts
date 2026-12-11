import type { WindowBackdropLayer } from '../../../shared/windowAppearance'

// Explicit scrim families, not arbitrary menus, popovers, notifications or
// aria-modal content surfaces. Geometry below excludes Canvas-local overlays.
export const WINDOW_SCRIM_SELECTOR = [
  '.modal-surface-backdrop',
  '.settings-modal-backdrop',
  '.settings-dialog-backdrop',
  '.dialog-backdrop',
  '.asset-upload-modal-backdrop',
  '.asset-reference-backdrop',
  '.text-input-dialog-backdrop',
  '.prompt-template-library-backdrop',
  '.prompt-template-editor-backdrop',
  '.prompt-template-apply-backdrop',
  '.template-modal-backdrop',
  '.library-modal-backdrop',
  '.director-modal-backdrop',
  '.media-viewer-backdrop',
  '.media-workspace-backdrop',
  '.canvas-node-details-backdrop',
  '.canvas-generation-versions-backdrop',
  '.canvas-frame-picker-backdrop',
  'dialog',
].join(',')

type Point = Readonly<{ x: number; y: number }>
type PaintNode = {
  element: HTMLElement
  zIndex: number
  opacity: number
  background?: WindowBackdropLayer
  children: Map<HTMLElement, PaintNode>
}

function rgbColor(value: string): WindowBackdropLayer | undefined {
  const hex = /^#([\da-f]{6})$/iu.exec(value)
  if (hex?.[1]) {
    const number = Number.parseInt(hex[1], 16)
    return { red: number >> 16, green: (number >> 8) & 255, blue: number & 255, alpha: 1 }
  }
  const srgb = /^color\(srgb\s+([^)]+)\)$/iu.exec(value)
  const match = srgb ?? /^rgba?\(([^)]+)\)$/iu.exec(value)
  if (!match?.[1]) return undefined
  const parts = match[1].split(/[\s,/]+/u).filter(Boolean)
  if (parts.length !== 3 && parts.length !== 4) return undefined
  const channel = (part: string) =>
    Math.round(Math.max(0, Math.min(255, Number.parseFloat(part) * (part.endsWith('%') ? 2.55 : srgb ? 255 : 1))))
  const [red, green, blue] = parts.slice(0, 3).map(channel) as [number, number, number]
  const alpha = parts[3] ? Number.parseFloat(parts[3]) / (parts[3].endsWith('%') ? 100 : 1) : 1
  return [red, green, blue, alpha].every(Number.isFinite) ? { red, green, blue, alpha } : undefined
}

const contexts = new WeakMap<Document, CanvasRenderingContext2D | null>()

/** Computed CSS colors only. This canvas converts a color, never samples the screen. */
export function windowCssColor(document: Document, value: string): WindowBackdropLayer | undefined {
  if (!value.trim()) return undefined
  const rgb = rgbColor(value)
  if (rgb) return rgb
  if (!contexts.has(document)) {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    contexts.set(document, canvas.getContext('2d', { willReadFrequently: true }))
  }
  const context = contexts.get(document)
  if (!context) return undefined
  context.clearRect(0, 0, 1, 1)
  context.fillStyle = 'transparent'
  context.fillStyle = value
  const normalized = rgbColor(context.fillStyle)
  if (normalized) return normalized
  context.fillRect(0, 0, 1, 1)
  const [red = 0, green = 0, blue = 0, alpha = 0] = context.getImageData(0, 0, 1, 1).data
  return { red, green, blue, alpha: alpha / 255 }
}

function contains(rect: DOMRect, point: Point): boolean {
  return point.x >= rect.left && point.x < rect.right && point.y >= rect.top && point.y < rect.bottom
}

function fixedContainer(style: CSSStyleDeclaration): boolean {
  return (
    style.transform !== 'none' ||
    style.perspective !== 'none' ||
    style.filter !== 'none' ||
    style.backdropFilter !== 'none' ||
    /paint|layout|strict|content/u.test(style.contain) ||
    /transform|perspective|filter/u.test(style.willChange)
  )
}

function stackingContext(style: CSSStyleDeclaration, parent?: CSSStyleDeclaration): boolean {
  return (
    style.position === 'fixed' ||
    style.position === 'sticky' ||
    (style.zIndex !== 'auto' && (style.position !== 'static' || /flex|grid/u.test(parent?.display ?? ''))) ||
    Number(style.opacity) < 1 ||
    fixedContainer(style) ||
    style.isolation === 'isolate' ||
    style.mixBlendMode !== 'normal' ||
    style.clipPath !== 'none' ||
    /opacity/u.test(style.willChange)
  )
}

function domOrder(left: HTMLElement, right: HTMLElement): number {
  return left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
}

/** Collapse an opacity group once, rather than applying its opacity to every nested scrim. */
function opacityGroup(layers: readonly WindowBackdropLayer[], opacity: number): WindowBackdropLayer[] {
  let red = 0,
    green = 0,
    blue = 0,
    alpha = 0
  for (const layer of layers) {
    const nextAlpha = layer.alpha + alpha * (1 - layer.alpha)
    if (!nextAlpha) continue
    red = (layer.red * layer.alpha + red * alpha * (1 - layer.alpha)) / nextAlpha
    green = (layer.green * layer.alpha + green * alpha * (1 - layer.alpha)) / nextAlpha
    blue = (layer.blue * layer.alpha + blue * alpha * (1 - layer.alpha)) / nextAlpha
    alpha = nextAlpha
  }
  return alpha * opacity > 0
    ? [{ red: Math.round(red), green: Math.round(green), blue: Math.round(blue), alpha: alpha * opacity }]
    : []
}

function boundedLayers(layers: WindowBackdropLayer[]): WindowBackdropLayer[] {
  // Preserve every painted contribution even beyond the bridge's sixteen-layer limit.
  return layers.length > 16 ? opacityGroup(layers, 1) : layers
}

export type WindowBackdropProjection = Readonly<{
  baseHex: string
  headerLayers: readonly WindowBackdropLayer[]
  layers: readonly WindowBackdropLayer[]
  watched: ReadonlySet<HTMLElement>
}>

export function projectWindowBackdrop(
  host: HTMLElement,
  nativeOrder: ReadonlyMap<HTMLElement, number>,
): WindowBackdropProjection {
  const document = host.ownerDocument
  const view = document.defaultView
  if (!view) return { baseHex: '#0d0d0d', headerLayers: [], layers: [], watched: new Set() }
  const rail = document.querySelector<HTMLElement>('.app-navigation-rail')
  const railRect = rail?.getBoundingClientRect()
  // A blank pixel just inside the navigation surface, not a button or dialog.
  const point = { x: Math.max(0, railRect?.left ?? 0) + 1, y: Math.max(0, railRect?.top ?? 28) + 1 }
  const styles = new Map<HTMLElement, CSSStyleDeclaration>()
  const watched = new Set<HTMLElement>()
  const css = (element: HTMLElement) => {
    let style = styles.get(element)
    if (!style) {
      style = view.getComputedStyle(element)
      styles.set(element, style)
    }
    return style
  }
  const railColor = windowCssColor(document, rail ? css(rail).backgroundColor : '')
  const base =
    railColor && railColor.alpha > 0
      ? railColor
      : windowCssColor(document, css(host).getPropertyValue('--surface-sidebar').trim())
  const baseHex =
    base && base.alpha > 0
      ? `#${[base.red, base.green, base.blue].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
      : '#0d0d0d'
  const nativeDialogs = [...document.querySelectorAll<HTMLDialogElement>('dialog:modal')]
    .filter(
      (dialog) => dialog.isConnected && dialog.getClientRects().length > 0 && css(dialog).visibility === 'visible',
    )
    .sort((a, b) => (nativeOrder.get(a) ?? 0) - (nativeOrder.get(b) ?? 0) || domOrder(a, b))
  const nativeSet = new Set<HTMLElement>(nativeDialogs)
  const nativeOwner = (element: HTMLElement): HTMLElement | undefined => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      if (nativeSet.has(parent)) return parent
    }
    return undefined
  }
  const visibleAtPoint = (element: HTMLElement): boolean => {
    if (
      !element.isConnected ||
      !element.getClientRects().length ||
      !contains(element.getBoundingClientRect(), point) ||
      css(element).visibility !== 'visible'
    )
      return false
    let escapesClip = css(element).position === 'fixed'
    for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
      const style = css(ancestor)
      if (ancestor.hidden || style.display === 'none' || style.contentVisibility === 'hidden') return false
      if (ancestor !== element) {
        if (fixedContainer(style)) escapesClip = false
        if (!escapesClip) {
          const rect = ancestor.getBoundingClientRect()
          if (/(hidden|clip|scroll|auto)/u.test(style.overflowX) && (point.x < rect.left || point.x >= rect.right))
            return false
          if (/(hidden|clip|scroll|auto)/u.test(style.overflowY) && (point.y < rect.top || point.y >= rect.bottom))
            return false
        }
      }
      if (nativeSet.has(ancestor)) break
    }
    return true
  }
  const candidates = [...document.querySelectorAll<HTMLElement>(WINDOW_SCRIM_SELECTOR)]
  // A parent dialog's entrance transform can temporarily confine an inline
  // fixed scrim. Follow that animation even before the scrim reaches the rail.
  for (const candidate of candidates) {
    if (!candidate.getClientRects().length) continue
    for (let ancestor: HTMLElement | null = candidate; ancestor; ancestor = ancestor.parentElement)
      watched.add(ancestor)
  }
  const scrims = candidates.filter((element) => element.tagName !== 'DIALOG' && visibleAtPoint(element))
  const scene = (elements: HTMLElement[], boundary: HTMLElement): WindowBackdropLayer[] => {
    const makeNode = (element: HTMLElement): PaintNode => ({
      element,
      zIndex: Number.parseInt(css(element).zIndex, 10) || 0,
      opacity: Number(css(element).opacity),
      children: new Map(),
    })
    const root = makeNode(boundary)
    for (const element of elements) {
      const path: HTMLElement[] = []
      for (
        let ancestor: HTMLElement | null = element;
        ancestor && ancestor !== boundary;
        ancestor = ancestor.parentElement
      ) {
        watched.add(ancestor)
        if (
          ancestor === element ||
          stackingContext(css(ancestor), ancestor.parentElement ? css(ancestor.parentElement) : undefined)
        )
          path.unshift(ancestor)
      }
      let node = root
      for (const member of path) {
        let child = node.children.get(member)
        if (!child) {
          child = makeNode(member)
          node.children.set(member, child)
        }
        node = child
      }
      const color = windowCssColor(document, css(element).backgroundColor)
      if (color && color.alpha > 0) node.background = color
    }
    const flatten = (node: PaintNode): WindowBackdropLayer[] => {
      const layers = node.background ? [node.background] : []
      for (const child of [...node.children.values()].sort(
        (a, b) => a.zIndex - b.zIndex || domOrder(a.element, b.element),
      )) {
        layers.push(...flatten(child))
      }
      return node.opacity < 1 ? opacityGroup(layers, node.opacity) : layers
    }
    return flatten(root)
  }
  const headerLayers = scene(
    scrims.filter((element) => !nativeOwner(element)),
    document.documentElement,
  )
  const layers = [...headerLayers]
  for (const dialog of nativeDialogs) {
    watched.add(dialog)
    const backdrop = view.getComputedStyle(dialog, '::backdrop')
    // ::backdrop is a separate top-layer box, not a child inheriting dialog opacity.
    const offset = (value: string, size: number) =>
      value.endsWith('%') ? (Number.parseFloat(value) * size) / 100 : Number.parseFloat(value) || 0
    const left = offset(backdrop.left, view.innerWidth),
      top = offset(backdrop.top, view.innerHeight)
    const right =
      backdrop.width === 'auto'
        ? view.innerWidth - offset(backdrop.right, view.innerWidth)
        : left + offset(backdrop.width, view.innerWidth)
    const bottom =
      backdrop.height === 'auto'
        ? view.innerHeight - offset(backdrop.bottom, view.innerHeight)
        : top + offset(backdrop.height, view.innerHeight)
    if (
      backdrop.display !== 'none' &&
      backdrop.visibility === 'visible' &&
      point.x >= left &&
      point.x < right &&
      point.y >= top &&
      point.y < bottom
    ) {
      const color = windowCssColor(document, backdrop.backgroundColor)
      if (color && color.alpha * Number(backdrop.opacity) > 0)
        layers.push({ ...color, alpha: color.alpha * Number(backdrop.opacity) })
    }
    layers.push(
      ...scene(
        scrims.filter((element) => nativeOwner(element) === dialog),
        dialog,
      ),
    )
  }
  if (rail) watched.add(rail)
  return { baseHex, headerLayers: boundedLayers(headerLayers), layers: boundedLayers(layers), watched }
}

// PhotoCraft v1 wire format (see licenses/PhotoCraft.txt). Keep the layer stack
// in file order, bottom to top. Decode only the surface currently being edited.
import { createCanvas, ImageData, type Canvas } from '@napi-rs/canvas'
import { blake3 } from '@noble/hashes/blake3'
import { readPhotoArchive } from './PhotoArchive'
import { zipSync } from 'fflate'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { readFile } from 'node:fs/promises'
import type { PhotoInfo, PhotoLayer } from '../../shared/photo-editor'
import { invalidPhoto, validateInfo } from './PhotoFiles'
import { baseDocument, baseLayer, baseText } from './pcraftDefaults'

type Tile = { tx: number; ty: number; hash: string }
export type Surface = { format: { mode: string; sample: string; alpha: boolean }; default: string; tiles: Tile[] }
export type Ink = { mode: string; c: number[]; alpha: number }
function uniformTextColor(content: TextContent): string | undefined {
  const hex = (ink: Ink) => {
    if (ink?.mode !== 'Rgb' || ink.alpha !== 1 || !Array.isArray(ink.c) || ink.c.length < 3) return
    const rgb = ink.c.slice(0, 3)
    if (rgb.some(value => !Number.isFinite(value) || value < 0 || value > 1)) return
    return '#' + rgb.map(value => Math.round(value * 255).toString(16).padStart(2, '0')).join('')
  }
  const color = hex(content.runs?.[0]?.style?.color ?? content.color)
  return content.runs?.every(run => hex(run.style?.color) === color) ? color : undefined
}
type TextStyle = { size_pt: number; color: Ink; faux_bold: boolean; faux_italic: boolean; font_family: string }
type TextContent = {
  kind: 'text'
  cache: Surface
  transform: { m: number[] }
  font_family: string
  size_pt: number
  text: string
  color: Ink
  runs: { len: number; style: TextStyle }[]
  paragraphs: { len: number; style: object }[]
  psd_raw: string | null
}
type Point = { x: number; y: number }
export type ShapeContent = {
  kind: 'shape'
  cache: Surface
  fill: object
  path: {
    subpaths: { knots: { anchor: Point; in_ctrl: Point; out_ctrl: Point; smooth: boolean }[]; closed: boolean; op: string }[]
    fill_rule: string
    inverted: boolean
  }
  stroke: null
  density: number
  feather: number
  psd_raw: null
  live: null
  triangle_live: null
}
type Adjustment =
  | { BrightnessContrast: { brightness: number; contrast: number; legacy: boolean } }
  | { HueSaturation: { hue: number; saturation: number; lightness: number; colorize: boolean; ranges: object[] } }
type Content = TextContent | ShapeContent | { kind: 'raster'; surface: Surface } | { kind: 'adjustment'; adjustment: Adjustment }
export type Layer = Omit<typeof baseLayer, 'mask'> & { content: Content; mask: null | { surface: Surface; enabled: boolean } }
export const blends = {
  Normal: 'source-over',
  Darken: 'darken',
  Multiply: 'multiply',
  ColorBurn: 'color-burn',
  Lighten: 'lighten',
  Screen: 'screen',
  ColorDodge: 'color-dodge',
  Overlay: 'overlay',
  SoftLight: 'soft-light',
  HardLight: 'hard-light',
  Difference: 'difference',
  Exclusion: 'exclusion',
  Hue: 'hue',
  Saturation: 'saturation',
  Color: 'color',
  Luminosity: 'luminosity',
} as const
export function blend(layer: Layer) {
  if (!Object.hasOwn(blends, layer.blend)) throw invalidPhoto()
  return blends[layer.blend as keyof typeof blends]
}
const tileSize = 256
const bytes = tileSize ** 2 * 4
const emptyTile = Buffer.alloc(bytes)
const digest = (data: Uint8Array) => Buffer.from(blake3(data)).toString('hex')
export const surface = (): Surface => ({ format: { mode: 'Rgb', sample: 'U8', alpha: true }, default: '00000000', tiles: [] })
function pixels(l: Layer) {
  const c = l.content
  if (c.kind === 'adjustment') return
  return c.kind === 'raster' ? c.surface : c.cache
}
const kinds = { raster: 'Pixel', text: 'Type', shape: 'Shape', adjustment: 'Adjustment' }
export function dimensions(width: number, height: number) {
  validateInfo({ width, height, layers: [] })
  return { width, height }
}
export class PhotoBundle {
  private constructor(
    private doc: Omit<typeof baseDocument, 'layers'> & { layers: Layer[] },
    private files: Record<string, Uint8Array>,
  ) {}
  get size() {
    return this.doc.size
  }
  get layers() {
    return this.doc.layers
  }
  get next() {
    return Math.max(1, ...this.layers.map((l) => l.id)) + 1
  }
  canvas() {
    return createCanvas(this.size.width, this.size.height)
  }
  add(name: string, content: Content = { kind: 'raster', surface: surface() }, index = this.layers.length) {
    const l: Layer = {
      ...structuredClone(baseLayer),
      name,
      id: this.next,
      content,
      locks: { ...baseLayer.locks, position: false, transparency: false },
    }
    this.layers.splice(index, 0, l)
    return l
  }
  static empty(width: number, height: number) {
    return new PhotoBundle({ ...structuredClone(baseDocument), size: dimensions(width, height) }, Object.create(null))
  }
  static async read(path: string) {
    const buffer = await readFile(path)
    try {
      const files = readPhotoArchive(buffer)
      const manifest = JSON.parse(Buffer.from(files['manifest.json']!).toString())
      const d = manifest.document
      if (manifest.format_version !== 1 || d.mode !== 'Rgb' || d.depth !== 'U8' || !Array.isArray(d.layers) || !d.layers.length)
        throw invalidPhoto()
      const b = new PhotoBundle(d, files)
      b.info(false)
      let count = 0
      for (const l of b.layers) {
        const c = l.content
        if (
          !Object.hasOwn(kinds, c.kind) ||
          (l.mask?.enabled && (l.mask.surface.tiles.length || l.mask.surface.default !== 'ff')) ||
          l.vector_mask ||
          l.effects?.items?.length ||
          !Object.hasOwn(blends, l.blend) ||
          !Number.isFinite(l.fill_opacity) ||
          l.fill_opacity < 0 ||
          l.fill_opacity > 1 ||
          (l.blend !== 'Normal' && c.kind === 'adjustment') ||
          l.clipped
        )
          throw invalidPhoto()
        if (c.kind === 'adjustment') {
          if (
            'HueSaturation' in c.adjustment &&
            (c.adjustment.HueSaturation.lightness ||
              c.adjustment.HueSaturation.colorize ||
              !Number.isFinite(c.adjustment.HueSaturation.hue) ||
              !Number.isFinite(c.adjustment.HueSaturation.saturation))
          )
            throw invalidPhoto()
          if (
            'BrightnessContrast' in c.adjustment &&
            (!Number.isFinite(c.adjustment.BrightnessContrast.brightness) ||
              !Number.isFinite(c.adjustment.BrightnessContrast.contrast))
          )
            throw invalidPhoto()
          if (!('BrightnessContrast' in c.adjustment || 'HueSaturation' in c.adjustment)) throw invalidPhoto()
          continue
        }
        // Older v1 manifests may predate character and paragraph runs.
        if (c.kind === 'text') {
          const len = Buffer.byteLength(c.text)
          if (c.runs === undefined || (Array.isArray(c.runs) && !c.runs.length))
            c.runs = [
              {
                len,
                style: {
                  ...baseText.runs[0]!.style,
                  font_family: 'font_family' in c && typeof c.font_family === 'string' ? c.font_family : baseText.font_family,
                  size_pt: c.size_pt,
                  color: c.color,
                },
              },
            ]
          if (c.paragraphs === undefined || (Array.isArray(c.paragraphs) && !c.paragraphs.length))
            c.paragraphs = [{ len, style: baseText.paragraphs[0]!.style }]
        }
        if (
          c.kind === 'text' &&
          (!c.transform.m.every(Number.isFinite) ||
            c.transform.m.length !== 6 ||
            !c.runs.length ||
            c.size_pt > 1296 ||
            typeof c.text !== 'string' ||
            !Number.isFinite(c.size_pt) ||
            typeof c.runs[0]?.style?.font_family !== 'string')
        )
          throw invalidPhoto()
        const p = pixels(l)!
        if (
          p.format.mode !== 'Rgb' ||
          p.format.sample !== 'U8' ||
          !p.format.alpha ||
          p.default !== '00000000' ||
          !Array.isArray(p.tiles)
        )
          throw invalidPhoto()
        const seen = new Set<string>()
        for (const t of p.tiles) {
          const address = t.tx + ',' + t.ty
          if (seen.has(address)) throw invalidPhoto()
          seen.add(address)
          if (
            ++count > 8192 ||
            ![t.tx, t.ty].every((v) => Number.isSafeInteger(v) && Math.abs(v) < 1024) ||
            !/^[a-f0-9]{64}$/u.test(t.hash) ||
            !files['tiles/' + t.hash + '.zst']
          )
            throw invalidPhoto()
        }
      }
      return b
    } catch {
      throw invalidPhoto()
    }
  }
  private tile(hash: string) {
    let data: Buffer
    try {
      data = zstdDecompressSync(this.files['tiles/' + hash + '.zst']!, {
        maxOutputLength: bytes,
        params: { [constants.ZSTD_d_windowLogMax]: 21 },
      })
    } catch {
      throw invalidPhoto()
    }
    if (data.length !== bytes || digest(data) !== hash) throw invalidPhoto()
    return data
  }
  draw(layer: Layer) {
    const canvas = this.canvas()
    const ctx = canvas.getContext('2d')
    for (const t of pixels(layer)?.tiles ?? []) {
      const data = this.tile(t.hash)
      ctx.putImageData(
        new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, bytes), tileSize, tileSize),
        t.tx * tileSize,
        t.ty * tileSize,
      )
    }
    return canvas
  }
  store(layer: Layer, canvas: Canvas) {
    const p = pixels(layer)!
    p.tiles = []
    const ctx = canvas.getContext('2d')
    for (let y = 0; y < canvas.height; y += tileSize)
      for (let x = 0; x < canvas.width; x += tileSize) {
        const image = ctx.getImageData(x, y, Math.min(tileSize, canvas.width - x), Math.min(tileSize, canvas.height - y))
        const raw = Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength)
        const data = Buffer.alloc(bytes)
        for (let row = 0; row < image.height; row++) {
          const start = row * image.width * 4
          raw.copy(data, row * tileSize * 4, start, start + image.width * 4)
        }
        if (data.equals(emptyTile)) continue
        const hash = digest(data)
        this.files['tiles/' + hash + '.zst'] ??= zstdCompressSync(data)
        p.tiles.push({ tx: x / tileSize, ty: y / tileSize, hash })
      }
  }
  private bounds(layer: Layer): NonNullable<PhotoLayer['bounds']> {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity
    for (const { tx, ty, hash } of pixels(layer)?.tiles ?? []) {
      const data = this.tile(hash)
      for (let i = 3; i < bytes; i += 4)
        if (data[i]) {
          const x = tx * tileSize + ((i >> 2) & 255),
            y = ty * tileSize + (i >> 10)
          minX = Math.min(x, minX)
          minY = Math.min(y, minY)
          maxX = Math.max(x, maxX)
          maxY = Math.max(y, maxY)
        }
    }
    return maxX < minX ? [0, 0, 0, 0] : [minX, minY, maxX - minX + 1, maxY - minY + 1]
  }
  info(bounds = true): PhotoInfo {
    if (!Array.isArray(this.layers) || this.layers.length > 2048) throw invalidPhoto()
    const layers = this.layers
      .map((l): PhotoLayer => {
        const { id, name, visible, opacity, content: c } = l
        const color = c.kind === 'text' ? uniformTextColor(c) : undefined
        return {
          id,
          name,
          visible,
          opacity,
          kind: kinds[c.kind],
          ...(bounds && c.kind !== 'adjustment' ? { bounds: this.bounds(l) } : {}),
          ...(c.kind === 'text'
            ? { text: c.text, size: c.size_pt, ...(color ? { color } : {}), fontFamily: c.runs?.[0]?.style?.font_family ?? c.font_family ?? baseText.font_family }
            : {}),
        }
      })
      .reverse()
    const info = { width: this.size.width, height: this.size.height, layers }
    validateInfo(info)
    return info
  }
  bytes() {
    this.info(false)
    const files: Record<string, Uint8Array> = {
      'manifest.json': Buffer.from(
        JSON.stringify({ format_version: 1, generator: 'HoodMagic', document: this.doc, thumbnail: null, composite: null }),
      ),
    }
    for (const l of this.layers)
      for (const { hash } of pixels(l)?.tiles ?? []) {
        const key = 'tiles/' + hash + '.zst'
        files[key] = this.files[key]!
      }
    // Preserve secondary surfaces such as channels, selections and disabled masks.
    const references = new Set(
      Buffer.from(files['manifest.json']!)
        .toString()
        .match(/[a-f0-9]{64}/gu) ?? [],
    )
    for (const [key, value] of Object.entries(this.files))
      if (key.startsWith('blobs/') || (key.startsWith('tiles/') && !files[key] && references.has(key.slice(6, -4)))) files[key] = value
    if (
      files['manifest.json']!.byteLength > 16 * 1024 ** 2 ||
      Object.keys(files).length > 16384 ||
      Object.values(files).reduce((sum, f) => sum + f.byteLength, 0) > 512 * 1024 ** 2
    )
      throw invalidPhoto()
    return zipSync(files, { level: 0 })
  }
}

import { createCanvas, ImageData } from '@napi-rs/canvas'
import { initializeCanvas, readPsd, writePsdBuffer, type Layer as PsdLayer } from 'ag-psd'
import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { PhotoBundle } from './PhotoBundle'
import { addText, composite } from './PhotoPaint'
import { hueRanges } from './pcraftDefaults'
import { checkLayer, importLayerProps, importShape, exportLayerProps, unsupported } from './PhotoPsdLayers'
import { invalidPhoto } from './PhotoFiles'

initializeCanvas(
  (w, h) => createCanvas(w, h) as unknown as HTMLCanvasElement,
  (w, h) => new ImageData(w, h) as unknown as globalThis.ImageData,
)

export async function raster(path: string, into?: PhotoBundle, name = 'Background') {
  const image = sharp(await readFile(path), { limitInputPixels: 40_000_000 })
  const meta = await image.metadata()
  if (!['png', 'jpeg', 'webp'].includes(meta.format)) throw invalidPhoto()
  if (into) image.resize({ ...into.size, fit: 'inside', withoutEnlargement: true })
  const {
    data,
    info: { width, height },
  } = await image.autoOrient().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const doc = into ?? PhotoBundle.empty(width, height)
  const canvas = doc.canvas()
  canvas
    .getContext('2d')
    .putImageData(
      new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height),
      Math.floor((doc.size.width - width) / 2),
      Math.floor((doc.size.height - height) / 2),
    )
  doc.store(doc.add(name), canvas)
  return doc
}

export async function fromPsd(path: string) {
  const bytes = await readFile(path)
  if (bytes.length < 26 || bytes.toString('ascii', 0, 4) !== '8BPS' || bytes.readUInt16BE(22) !== 8) throw invalidPhoto()
  if (bytes.readUInt16BE(4) !== 1 || bytes.readUInt16BE(24) !== 3 || bytes.readUInt16BE(12) > 4) unsupported()
  const doc = PhotoBundle.empty(bytes.readUInt32BE(18), bytes.readUInt32BE(14))
  const psd = readPsd(bytes, { useImageData: true, skipThumbnail: true, skipLinkedFilesData: true, totalMemoryLimit: 512 * 1024 ** 2 })
  const layers = psd.children?.length ? psd.children : [psd]
  if (layers.length > 2048) throw invalidPhoto()
  for (const layer of layers as PsdLayer[]) {
    checkLayer(layer)
    if (layer.adjustment) {
      const a = layer.adjustment
      if (a.type !== 'brightness/contrast' && a.type !== 'hue/saturation') unsupported()
      const l = doc.add(layer.name ?? a.type, {
        kind: 'adjustment',
        adjustment:
          a.type === 'brightness/contrast'
            ? { BrightnessContrast: { brightness: a.brightness ?? 0, contrast: a.contrast ?? 0, legacy: !!a.useLegacy } }
            : {
                HueSaturation: {
                  hue: a.master?.hue ?? 0,
                  saturation: a.master?.saturation ?? 0,
                  lightness: a.master?.lightness ?? 0,
                  colorize: !!a.colorize,
                  ranges: hueRanges,
                },
              },
      })
      importLayerProps(l, layer)
      continue
    }
    const { imageData: img, text } = layer
    if (text && !img) unsupported()
    const fill = text?.style?.fillColor
    const color = fill && 'r' in fill ? '#' + Buffer.from([fill.r, fill.g, fill.b]).toString('hex') : '#000000'
    const l = layer.vectorFill
      ? doc.add(layer.name ?? 'Shape', importShape(layer))
      : text
        ? addText(doc, {
            type: 'text',
            text: text.text,
            x: layer.left ?? 0,
            y: layer.top ?? 0,
            size: text.style?.fontSize ?? 12,
            color,
          })
        : doc.add('Layer')
    if (l.content.kind === 'text') {
      const c = l.content
      if (text?.transform) c.transform.m = text.transform
      const style = c.runs[0]!.style
      style.faux_bold = !!text?.style?.fauxBold
      style.faux_italic = !!text?.style?.fauxItalic
      c.font_family = style.font_family = text?.style?.font?.name ?? style.font_family
      style.size_pt = c.size_pt
      c.runs[0]!.len = c.paragraphs[0]!.len = Buffer.byteLength(c.text)
    }
    importLayerProps(l, layer)
    if (img?.width && img.height) {
      if (
        (layer.left ?? 0) < 0 ||
        (layer.top ?? 0) < 0 ||
        (layer.left ?? 0) + img.width > doc.size.width ||
        (layer.top ?? 0) + img.height > doc.size.height
      )
        unsupported()
      const canvas = doc.canvas()
      canvas
        .getContext('2d')
        .putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), layer.left ?? 0, layer.top ?? 0)
      doc.store(l, canvas)
    }
  }
  return doc
}

export function toPsd(doc: PhotoBundle) {
  const { width, height } = doc.size
  const imageData = composite(doc).getContext('2d').getImageData(0, 0, width, height)
  const children: PsdLayer[] = []
  let remaining = 512 * 1024 ** 2
  const bounds = doc.info().layers.reverse()
  for (const [i, l] of doc.layers.entries()) {
    const { content: c } = l
    const result = exportLayerProps(l)
    if (c.kind === 'adjustment') {
      const a = c.adjustment
      result.adjustment =
        'BrightnessContrast' in a
          ? { type: 'brightness/contrast', brightness: a.BrightnessContrast.brightness, contrast: a.BrightnessContrast.contrast }
          : { type: 'hue/saturation', master: { hue: a.HueSaturation.hue, saturation: a.HueSaturation.saturation, lightness: 0 } }
    } else {
      const [x, y, w, h] = bounds[i]!.bounds!
      if (w && h) {
        if (x < 0 || y < 0 || x + w > width || y + h > height) unsupported()
        if ((remaining -= w * h * 4) < 0) throw invalidPhoto()
        Object.assign(result, { left: x, top: y, imageData: doc.draw(l).getContext('2d').getImageData(x, y, w, h) })
      }
      if (c.kind === 'text') {
        const { faux_bold, faux_italic } = c.runs[0]!.style
        const [r, g, b] = c.color.c.map((v) => Math.round(v * 255)) as [number, number, number]
        result.text = {
          text: c.text,
          transform: c.transform.m,
          style: {
            font: { name: c.runs[0]!.style.font_family },
            fontSize: c.size_pt,
            fauxBold: faux_bold,
            fauxItalic: faux_italic,
            fillColor: { r, g, b },
          },
        }
      }
    }
    children.push(result)
  }
  return writePsdBuffer({ width, height, children, imageData })
}

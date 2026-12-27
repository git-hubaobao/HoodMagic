import { constants, copyFile, lstat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute } from 'node:path'
import { z } from 'zod'
import type { PhotoEdit, PhotoInfo } from '../../shared/photo-editor'
import { invalidPhoto } from './PhotoFiles'
import { requirePhotoFont } from './PhotoFonts'
import { PhotoBundle } from './PhotoBundle'
import { editPhoto, composite } from './PhotoPaint'
import { raster, fromPsd, toPsd } from './PhotoExchange'
const side = z.int().min(1).max(8192)
const size = { width: side, height: side }
const fits = (p: { width: number; height: number }) => p.width * p.height <= 33_554_432
const coordinate = z.int().min(0).max(16383)
const layer = z.int().nonnegative()
const layerName = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}]+$/u)
const offset = z.int().min(-16384).max(16384)
const fraction = z.number().min(0).max(1)
const color = z.string().regex(/^#[\da-f]{6}$/iu)
const fontFamily = z.string().min(1).max(128).optional()
const fontSize = z.number().min(1).max(1296)
const text = z
  .string()
  .max(2000)
  .refine((s) => !!s.trim() && !s.includes('\0'))
const changes = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('text'), text, fontFamily, x: coordinate, y: coordinate, size: fontSize, color }),
  z.strictObject({ type: z.literal('editText'), layer, text }),
  z
    .strictObject({
      type: z.literal('textStyle'),
      fontFamily,
      layer,
      size: fontSize.optional(),
      color: color.optional(),
      bold: z.boolean().optional(),
      italic: z.boolean().optional(),
    })
    .refine(
      (p) =>
        p.size !== undefined || p.color !== undefined || p.bold !== undefined || p.italic !== undefined || p.fontFamily !== undefined,
    ),
  z
    .strictObject({
      type: z.literal('layer'),
      layer,
      name: layerName.optional(),
      visible: z.boolean().optional(),
      opacity: fraction.optional(),
    })
    .refine((p) => p.name !== undefined || p.visible !== undefined || p.opacity !== undefined),
  z.strictObject({ type: z.literal('newLayer'), name: layerName.optional(), layer: layer.optional() }),
  z.strictObject({ type: z.literal('duplicateLayer'), layer }),
  z.strictObject({ type: z.literal('deleteLayer'), layer }),
  z.strictObject({ type: z.literal('moveLayer'), layer, dx: offset, dy: offset }).refine((p) => p.dx !== 0 || p.dy !== 0),
  z
    .strictObject({ type: z.literal('reorderLayer'), layer, target: layer, position: z.enum(['above', 'below']) })
    .refine((p) => p.layer !== p.target),
  // Bound raster work per brush operation.
  z.strictObject({
    type: z.literal('stroke'),
    layer,
    points: z
      .array(z.tuple([coordinate, coordinate]))
      .min(1)
      .max(1024),
    size: z.number().min(1).max(512),
    color,
    opacity: fraction.optional(),
    hardness: fraction.optional(),
    erase: z.boolean().optional(),
  }),
  z
    .strictObject({
      type: z.literal('shape'),
      kind: z.enum(['rect', 'ellipse', 'triangle', 'star']),
      x: coordinate,
      y: coordinate,
      ...size,
      color,
    })
    .refine(fits),
  z.strictObject({ type: z.literal('resize'), ...size }).refine(fits),
  z.strictObject({ type: z.literal('crop'), x: coordinate, y: coordinate, ...size }).refine(fits),
  z.strictObject({ type: z.literal('rotate') }),
  z.strictObject({ type: z.literal('flip'), axis: z.enum(['horizontal', 'vertical']) }),
  z.strictObject({
    type: z.literal('brightnessContrast'),
    brightness: z.number().min(-150).max(150),
    contrast: z.number().min(-50).max(100),
  }),
  z.strictObject({ type: z.literal('invert'), layer: layer.optional() }),
  z.strictObject({ type: z.literal('blur'), layer: layer.optional(), radius: z.number().min(0.1).max(250) }),
  z.strictObject({ type: z.literal('hue'), hue: z.number().min(-180).max(180), saturation: z.number().min(-100).max(100) }),
])

function checkPath(path: string, extensions: string[]) {
  if (!isAbsolute(path) || path.includes('\0') || !extensions.includes(extname(path).toLowerCase())) throw invalidPhoto()
}

async function checkInput(path: string, extensions = ['.pcraft']) {
  checkPath(path, extensions)
  const stat = await lstat(path).catch(() => null)
  if (!stat?.isFile() || !stat.size || stat.size > 512 * 1024 ** 2) throw invalidPhoto()
}

async function save(output: string, bytes: Uint8Array, extensions = ['.pcraft']) {
  checkPath(output, extensions)
  if (!bytes.length || bytes.length > 512 * 1024 ** 2) throw invalidPhoto()
  await writeFile(output, bytes, { flag: 'wx' }).catch((error) => {
    if (error.code === 'EEXIST') throw invalidPhoto()
    throw error
  })
}

export class PhotoEditorEngine {
  async create(output: string, width: number, height: number) {
    if (!z.strictObject(size).refine(fits).safeParse({ width, height }).success)
      throw new Error('画幅过大或尺寸无效。 / Invalid canvas size.')
    const doc = PhotoBundle.empty(width, height)
    const l = doc.add('Background')
    l.locks.position = l.locks.transparency = true
    const canvas = doc.canvas(),
      ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, width, height)
    doc.store(l, canvas)
    await save(output, doc.bytes())
  }

  async importFile(input: string, output: string) {
    await checkInput(input, ['.pcraft', '.psd', '.png', '.jpg', '.jpeg', '.webp'])
    const ext = extname(input).toLowerCase()
    if (ext === '.pcraft') {
      checkPath(output, ['.pcraft'])
      const doc = await PhotoBundle.read(input)
      doc.info()
      await copyFile(input, output, constants.COPYFILE_EXCL)
    } else {
      const doc = await (ext === '.psd' ? fromPsd(input) : raster(input))
      await save(output, doc.bytes())
    }
  }

  async edit(input: string, output: string, edit: PhotoEdit) {
    const result = changes.safeParse(edit)
    if (!result.success) throw new Error('图片编辑参数无效。 / Invalid image edit parameters.')
    await checkInput(input)
    const doc = await PhotoBundle.read(input)
    if ('fontFamily' in result.data && result.data.fontFamily) requirePhotoFont(result.data.fontFamily)
    editPhoto(doc, result.data as PhotoEdit)
    await save(output, doc.bytes())
  }

  async placeFile(input: string, output: string, image: string, originalName?: string) {
    await checkInput(input)
    await checkInput(image, ['.png', '.jpg', '.jpeg', '.webp'])
    const file = originalName ?? image
    const name = layerName.safeParse(basename(file, extname(file)).slice(0, 200))
    const doc = await raster(image, await PhotoBundle.read(input), name.success ? name.data : 'Image')
    await save(output, doc.bytes())
  }

  async inspect(input: string): Promise<PhotoInfo> {
    await checkInput(input)
    return (await PhotoBundle.read(input)).info()
  }

  async exportFile(input: string, output: string) {
    await checkInput(input)
    const extensions = ['.png', '.jpg', '.psd']
    checkPath(output, extensions)
    const doc = await PhotoBundle.read(input)
    const ext = extname(output).toLowerCase()
    const bytes =
      ext === '.psd' ? toPsd(doc) : ext === '.png' ? await composite(doc).encode('png') : await composite(doc).encode('jpeg', 95)
    await save(output, bytes, extensions)
  }
}

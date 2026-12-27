import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { unzipSync, zipSync } from 'fflate'
import { writePsdBuffer } from 'ag-psd'
import { systemPhotoFonts } from './PhotoFonts'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import type { PhotoEdit } from '../../shared/photo-editor'
import { PhotoEditorEngine } from './PhotoEditorEngine'

const engine = new PhotoEditorEngine()
const app = resolve(import.meta.dirname, '../../..')

async function testFiles() {
  const root = resolve(app, '../../output/photocraft-engine')
  await mkdir(root, { recursive: true })
  const dir = await mkdtemp(join(root, '图层 '))
  return (name: string) => join(dir, name)
}

async function pixels(input: string) {
  const image = input + '.png'
  await engine.exportFile(input, image)
  const { data, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return (x: number, y: number) => {
    const start = (y * info.width + x) * info.channels
    return data.subarray(start, start + 4).toString('hex')
  }
}

describe('PhotoEditor local engine', () => {
  it('rejects unexpected fields, raw commands and out-of-range values before processing the document', async () => {
    const stroke = { type: 'stroke', layer: 1, color: '#ffffff', size: 12, points: [[0, 0]] }
    for (const edit of [
      { type: 'file.open', path: 'other.pcraft' },
      { type: 'rotate', command: 'file.save' },
      { type: 'resize', width: 8192, height: 8192 },
      { type: 'crop', x: 0, y: -1, width: 32, height: 16 },
      { type: 'blur', radius: Infinity },
      { type: 'layer', layer: 2 },
      { type: 'layer', layer: 4, opacity: 1.2 },
      { type: 'editText', layer: 3, text: 'a'.repeat(2001) },
      { type: 'hue', hue: -181, saturation: 20 },
      { type: 'text', text: 'Caption', size: 32, color: '#ff45xx', x: 0, y: 0 },
      { ...stroke, points: [] },
      { ...stroke, points: [[0, -1]] },
      { ...stroke, points: [[1.5, 2]] },
      { ...stroke, points: Array(1025).fill([1, 2]) },
      { ...stroke, size: 513 },
      { ...stroke, hardness: -1 },
      { ...stroke, target: 'mask' },
      { type: 'newLayer', name: ' ' },
      { type: 'deleteLayer' },
      { type: 'duplicateLayer', layer: -1 },
      { type: 'moveLayer', layer: 1, dx: 0, dy: 0 },
      { type: 'reorderLayer', layer: 1, target: 1, position: 'above' },
      { type: 'flip', axis: 'both' },
      { type: 'brightnessContrast', brightness: 10, contrast: -51 },
      { type: 'textStyle', layer: 1 },
      { type: 'shape', kind: 'path', x: 0, y: 0, width: 20, height: 40, color: '#ffffff' },
      { type: 'placeFile', path: 'private.png' },
    ])
      await expect(engine.edit('input.pcraft', 'output.pcraft', edit as PhotoEdit)).rejects.toThrow(/Invalid image edit/u)
    await expect(engine.create('output.pcraft', 0, 100)).rejects.toThrow(/Invalid canvas/u)
    await expect(engine.create('relative.pcraft', 100, 100)).rejects.toThrow(/Invalid image document/u)
  })

  it('renders, edits and reopens real layered files with the embedded engine', async () => {
    const file = await testFiles()
    const blank = file('blank.pcraft')
    await engine.create(blank, 240, 150)
    await expect(engine.create(blank, 48, 48)).rejects.toThrow(/Invalid image document/u)
    const initial = await engine.inspect(blank)
    expect(initial).toMatchObject({ width: 240, height: 150, layers: [{ kind: 'Pixel', visible: true }] })
    const pixel = initial.layers[0]!.id
    await expect(engine.edit(blank, file('invalidText.pcraft'), { type: 'editText', layer: pixel, text: 'x' })).rejects.toThrow(
      /text layer/u,
    )
    const text = file('text.pcraft')
    await engine.edit(blank, text, { type: 'text', text: '原生文字 A', x: 20, y: 45, color: '#82aa31', size: 24 })
    const layers = (await engine.inspect(text)).layers
    expect(layers).toHaveLength(2)
    expect(layers[0]).toMatchObject({ kind: 'Type', text: '原生文字 A' })
    const layer = layers[0]!.id
    const styled = file('styled.pcraft')
    await engine.edit(text, styled, { type: 'textStyle', layer, size: 30, color: '#0000ff', bold: true, italic: true })
    expect((await engine.inspect(styled)).layers[0]).toMatchObject({ id: layer, size: 30, kind: 'Type', text: '原生文字 A' })
    const revised = file('edit.pcraft')
    await engine.edit(styled, revised, { type: 'editText', layer, text: '修改 & "B"' })
    const props = file('props.pcraft')
    await engine.edit(revised, props, { type: 'layer', layer, name: '标题', opacity: 0.5, visible: false })
    expect((await engine.inspect(props)).layers[0]).toMatchObject({ name: '标题', text: '修改 & "B"', opacity: 0.5, visible: false })
    await expect(engine.edit(text, file('invalid.pcraft'), { type: 'invert' })).rejects.toThrow(/pixel layer/u)
    const edits: PhotoEdit[] = [
      { type: 'invert', layer: pixel },
      { type: 'blur', radius: 2, layer: pixel },
      { type: 'hue', hue: 30, saturation: 25 },
      { type: 'resize', width: 202, height: 132 },
      { type: 'crop', x: 12, y: 12, width: 120, height: 100 },
      { type: 'rotate' },
    ]
    let current = props
    for (const edit of edits) {
      const next = file(edit.type + '.pcraft')
      await engine.edit(current, next, edit)
      current = next
    }
    const result = await engine.inspect(current)
    expect(result).toMatchObject({ width: 100, height: 120 })
    expect(result.layers.some((item) => item.kind === 'Adjustment')).toBe(true)
    await engine.exportFile(current, file('preview.png'))
    expect(await sharp(file('preview.png')).metadata()).toMatchObject({ format: 'png', width: 100, height: 120 })
    expect((await sharp(file('preview.png')).raw().toBuffer())[0]).toBe(0)
    for (const format of ['png', 'jpg', 'psd']) {
      const out = file('layered.' + format)
      await engine.exportFile(revised, out)
      const restored = file('restored-' + format + '.pcraft')
      await engine.importFile(out, restored)
      const inspected = await engine.inspect(restored)
      expect(inspected).toMatchObject({ width: 240, height: 150 })
      if (format === 'psd') {
        expect(inspected.layers).toHaveLength(2)
        expect(inspected.layers[0]).toMatchObject({ kind: 'Type', text: '修改 & "B"' })
      }
    }
    await engine.importFile(current, file('copy.pcraft'))
    expect((await readFile(current)).equals(await readFile(file('copy.pcraft')))).toBe(true)
    expect(await engine.inspect(blank)).toEqual(initial)
  }, 120_000)

  it('paints, erases, translates, reorders and flips native layers with decoded pixel checks', async () => {
    const file = await testFiles()
    const blank = file('blank.pcraft')
    await engine.create(blank, 120, 90)
    const background = (await engine.inspect(blank)).layers[0]!.id
    const stroke: PhotoEdit = {
      type: 'stroke',
      layer: background,
      points: [
        [10, 20],
        [30, 20],
      ],
      size: 12,
      color: '#ff0000',
    }
    const painted = file('background.pcraft')
    await engine.edit(blank, painted, stroke)
    expect((await pixels(painted))(20, 20)).toBe('ff0000ff')
    await expect(engine.edit(blank, file('locked.pcraft'), { type: 'moveLayer', layer: background, dx: 5, dy: 0 })).rejects.toThrow(
      /Position locked/u,
    )
    await expect(engine.edit(blank, file('last.pcraft'), { type: 'deleteLayer', layer: background })).rejects.toThrow(
      /at least one layer/u,
    )

    const emptyLayer = file('empty.pcraft')
    await engine.edit(blank, emptyLayer, { type: 'newLayer', layer: background, name: '笔触' })
    const layer = (await engine.inspect(emptyLayer)).layers[0]!
    expect(layer).toMatchObject({ kind: 'Pixel', name: '笔触', bounds: [0, 0, 0, 0] })
    const ink = file('ink.pcraft')
    await engine.edit(emptyLayer, ink, { ...stroke, layer: layer.id, opacity: 1, hardness: 1 })
    expect((await pixels(ink))(10, 20)).toBe('ff0000ff')
    const erased = file('erased.pcraft')
    await engine.edit(ink, erased, { ...stroke, layer: layer.id, erase: true, points: [[10, 20]] })
    const erasedPixels = await pixels(erased)
    expect(erasedPixels(10, 20)).toBe('ffffffff')
    expect(erasedPixels(20, 20)).toBe('ff0000ff')
    const copy = file('copy.pcraft')
    await engine.edit(erased, copy, { type: 'duplicateLayer', layer: layer.id })
    const duplicate = (await engine.inspect(copy)).layers[0]!
    const ordered = file('ordered.pcraft')
    await engine.edit(copy, ordered, { type: 'reorderLayer', layer: duplicate.id, target: layer.id, position: 'below' })
    expect((await engine.inspect(ordered)).layers.map((l) => l.id)).toEqual([layer.id, duplicate.id, background])
    const deleted = file('deleted.pcraft')
    await engine.edit(ordered, deleted, { type: 'deleteLayer', layer: layer.id })
    const moved = file('moved.pcraft')
    await engine.edit(deleted, moved, { type: 'moveLayer', layer: duplicate.id, dx: 10, dy: 20 })
    const movedPixels = await pixels(moved)
    expect(movedPixels(30, 40)).toBe('ff0000ff')
    expect(movedPixels(20, 20)).toBe('ffffffff')
    for (const axis of ['horizontal', 'vertical'] as const) {
      const flipped = file(axis + '.pcraft')
      await engine.edit(erased, flipped, { type: 'flip', axis })
      const pixel = await pixels(flipped)
      expect(axis === 'horizontal' ? pixel(99, 20) : pixel(20, 69)).toBe('ff0000ff')
      expect(pixel(20, 20)).toBe('ffffffff')
    }
    const points: [number, number][] = Array.from({ length: 1024 }, (_, i) => [10 + (i % 90), 32 + Math.floor(i / 90)])
    const long = file('long.pcraft')
    await engine.edit(blank, long, { ...stroke, points })
    expect((await pixels(long))(20, 32)).toBe('ff0000ff')
  }, 120_000)

  it('embeds an image as an editable layer, draws shapes and adds a brightness adjustment', async () => {
    const file = await testFiles()
    const blank = file('blank.pcraft')
    await engine.create(blank, 120, 90)
    const image = file('置入图片.png')
    await sharp({ create: { width: 40, height: 20, channels: 3, background: '#808080' } })
      .png()
      .toFile(image)
    const placed = file('placed.pcraft')
    await expect(engine.placeFile(blank, placed, blank)).rejects.toThrow(/Invalid image document/u)
    await engine.placeFile(blank, placed, image)
    const original = await engine.inspect(placed)
    expect(original.layers).toHaveLength(2)
    expect(original.layers[0]).toMatchObject({ kind: 'Pixel', bounds: [40, 35, 40, 20] })
    const composite = await pixels(placed)
    expect(composite(60, 45)).toBe('808080ff')
    expect(composite(8, 8)).toBe('ffffffff')
    for (const ext of ['jpg', 'webp']) {
      const blob = file('b'.repeat(64) + '.' + ext)
      await sharp(image).toFile(blob)
      const embedded = file(ext + '.pcraft')
      await engine.placeFile(blank, embedded, blob, '原始图片.' + ext)
      const doc = await engine.inspect(embedded)
      expect(doc.layers[0]).toMatchObject({ name: '原始图片', kind: 'Pixel', bounds: [40, 35, 40, 20] })
      expect(doc.layers[1]).toEqual(original.layers[1])
    }
    const adjusted = file('adjusted.pcraft')
    await engine.edit(placed, adjusted, { type: 'brightnessContrast', brightness: 50, contrast: 20 })
    expect((await engine.inspect(adjusted)).layers[0]).toMatchObject({ kind: 'Adjustment' })
    expect(parseInt((await pixels(adjusted))(60, 45).slice(0, 2), 16)).toBeGreaterThan(128)
    const layered = file('adjustment.psd')
    await engine.exportFile(adjusted, layered)
    const restored = file('adjustment-restored.pcraft')
    await engine.importFile(layered, restored)
    expect((await engine.inspect(restored)).layers[0]?.kind).toBe('Adjustment')
    for (const kind of ['rect', 'ellipse', 'triangle', 'star'] as const) {
      const shaped = file(kind + '.pcraft')
      await engine.edit(placed, shaped, { type: 'shape', kind, x: 20, y: 20, width: 40, height: 40, color: '#0000ff' })
      expect((await engine.inspect(shaped)).layers[0]).toMatchObject({ kind: 'Shape' })
      expect((await pixels(shaped))(40, 40)).toBe('0000ffff')
      const psd = file(kind + '.psd'),
        restoredShape = file(kind + '-shape.pcraft')
      await engine.exportFile(shaped, psd)
      await engine.importFile(psd, restoredShape)
      expect((await engine.inspect(restoredShape)).layers[0]).toMatchObject({ kind: 'Shape' })
      expect((await pixels(restoredShape))(40, 40)).toBe('0000ffff')
    }
    expect(await engine.inspect(placed)).toEqual(original)
  }, 120_000)
  it('reads a pre-migration v0.24.6 synthetic document, edits the original text layer and rejects corrupt tiles', async () => {
    const fixture = join(import.meta.dirname, 'legacy-text.pcraft')
    const file = await testFiles()
    const old = await engine.inspect(fixture)
    expect(old.layers[0]).toMatchObject({ kind: 'Type', text: '原生文字 A' })
    const next = file('revised.pcraft')
    await engine.edit(fixture, next, { type: 'editText', layer: old.layers[0]!.id, text: '原生文字 B' })
    expect((await engine.inspect(next)).layers[0]).toMatchObject({ id: old.layers[0]!.id, text: '原生文字 B' })
    expect((await pixels(next))(0, 0)).toEqual('ffffffff')
    const archive = unzipSync(await readFile(next))
    const key = Object.keys(archive).find((k) => k.startsWith('tiles/'))!
    archive[key] = new Uint8Array([1, 2])
    const broken = file('broken.pcraft')
    await writeFile(broken, zipSync(archive))
    await expect(engine.inspect(broken)).rejects.toThrow()
  })
  it('accepts a bounded deflated legacy archive and rejects mismatched sizes, CRC and repeated tile coordinates', async () => {
    const file = await testFiles()
    const fixture = await readFile(join(import.meta.dirname, 'legacy-text.pcraft'))
    const original = unzipSync(fixture)
    const zipped = Buffer.from(zipSync(original, { level: 6 }))
    await writeFile(file('deflate.pcraft'), zipped)
    expect((await engine.inspect(file('deflate.pcraft'))).layers[0]?.kind).toBe('Type')
    const offset = zipped.readUInt32LE(zipped.length - 6)
    for (const size of [50, 17 * 1024 ** 2]) {
      const bad = Buffer.from(zipped)
      bad.writeUInt32LE(size, 22)
      bad.writeUInt32LE(size, offset + 24)
      const path = file(size + '.pcraft')
      await writeFile(path, bad)
      await expect(engine.inspect(path)).rejects.toThrow(/Invalid image document/u)
    }
    const checksum = Buffer.from(zipped)
    checksum.writeUInt32LE(0, 14)
    checksum.writeUInt32LE(0, offset + 16)
    await writeFile(file('crc.pcraft'), checksum)
    await expect(engine.inspect(file('crc.pcraft'))).rejects.toThrow(/Invalid image document/u)
    const doc = JSON.parse(Buffer.from(original['manifest.json']!).toString())
    delete doc.document.layers[1].content.runs
    delete doc.document.layers[1].content.paragraphs
    original['manifest.json'] = Buffer.from(JSON.stringify(doc))
    await writeFile(file('old-text.pcraft'), zipSync(original))
    await engine.edit(file('old-text.pcraft'), file('old-text-edited.pcraft'), {
      type: 'editText',
      layer: doc.document.layers[1].id,
      text: 'Still editable',
    })
    expect((await engine.inspect(file('old-text-edited.pcraft'))).layers[0]?.text).toBe('Still editable')
    const tiles = doc.document.layers[0].content.surface.tiles
    tiles.push(tiles[0])
    original['manifest.json'] = Buffer.from(JSON.stringify(doc))
    await writeFile(file('dup.pcraft'), zipSync(original))
    await expect(engine.inspect(file('dup.pcraft'))).rejects.toThrow(/Invalid image document/u)
  })
  it('keeps mixed blend modes on PSD round-trip and refuses groups without changing the source or writing a flattened copy', async () => {
    const file = await testFiles()
    const blank = file('blank.pcraft'),
      painted = file('painted.pcraft')
    await engine.create(blank, 12, 12)
    await engine.edit(blank, painted, { type: 'shape', kind: 'rect', x: 0, y: 0, width: 10, height: 10, color: '#ff0000' })
    const archive = unzipSync(await readFile(painted))
    const manifest = JSON.parse(Buffer.from(archive['manifest.json']!).toString())
    manifest.document.layers[1].blend = 'Multiply'
    archive['manifest.json'] = Buffer.from(JSON.stringify(manifest))
    const mixed = file('mixed.pcraft'),
      psd = file('mixed.psd'),
      restored = file('mix-back.pcraft')
    await writeFile(mixed, zipSync(archive))
    await engine.exportFile(mixed, psd)
    await engine.importFile(psd, restored)
    const roundTrip = JSON.parse(Buffer.from(unzipSync(await readFile(restored))['manifest.json']!).toString())
    expect(roundTrip.document.layers[1].blend).toBe('Multiply')
    expect((await pixels(restored))(5, 5)).toBe('ff0000ff')
    const grouped = writePsdBuffer({ width: 12, height: 12, children: [{ name: 'group', children: [{ name: 'layer' }] }] })
    const source = file('group.psd'),
      output = file('group.pcraft')
    await writeFile(source, grouped)
    await expect(engine.importFile(source, output)).rejects.toThrow(/Unsupported PSD/u)
    expect((await readFile(source)).equals(grouped)).toBe(true)
    await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('enumerates installed font families, changes rendered pixels and preserves the selection in layered exports', async () => {
    const fonts = systemPhotoFonts()
    expect(fonts.length).toBeGreaterThan(1)
    expect(fonts.every((name) => name.length > 0 && !/[\\/]/u.test(name))).toBe(true)
    const first = fonts.includes('Arial') ? 'Arial' : fonts[0]!
    const second = fonts.includes('Courier New') ? 'Courier New' : fonts.find((f) => f !== first)!
    const file = await testFiles()
    const blank = file('fonts.pcraft'),
      before = file('before.pcraft'),
      after = file('after.pcraft')
    await engine.create(blank, 450, 160)
    const edit = { type: 'text' as const, text: 'WOW 123 iii', x: 16, y: 100, color: '#303030', size: 38, fontFamily: first }
    await engine.edit(blank, before, edit)
    const l = (await engine.inspect(before)).layers[0]!
    expect(l.fontFamily).toBe(first)
    await expect(engine.edit(blank, file('fake.pcraft'), { ...edit, fontFamily: 'C:/private/forged.ttf' })).rejects.toThrow(
      /installed/u,
    )
    await engine.edit(before, after, { type: 'textStyle', layer: l.id, fontFamily: second })
    expect((await new PhotoEditorEngine().inspect(after)).layers[0]).toMatchObject({ fontFamily: second, text: edit.text, id: l.id })
    const render = async (path: string) => {
      await engine.exportFile(path, path + '.png')
      return sharp(path + '.png')
        .raw()
        .toBuffer()
    }
    expect((await render(before)).equals(await render(after))).toBe(false)
    const psd = file('fonts.psd'),
      restored = file('restored.pcraft')
    await engine.exportFile(after, psd)
    await engine.importFile(psd, restored)
    expect((await engine.inspect(restored)).layers[0]?.fontFamily).toBe(second)
    expect(
      (await render(restored)).equals(
        await sharp(after + '.png')
          .raw()
          .toBuffer(),
      ),
    ).toBe(true)
  })
})

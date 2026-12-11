import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { VideoAnnotationObject } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { VideoAnnotationService } from './VideoAnnotationService'
import { renderVideoAnnotations, validateVideoAnnotationObjects } from './videoAnnotationRendering'
import { bundledVideoTranscoder } from './videoPreviewProxy'

const source = { kind: 'asset' as const, assetId: 'source' }
const objects: VideoAnnotationObject[] = [
  {
    id: 'rect',
    type: 'rectangle',
    points: [
      { x: 0.1, y: 0.1 },
      { x: 0.4, y: 0.4 },
    ],
    color: '#ff0000',
    width: 0.01,
  },
  {
    id: 'brush',
    type: 'brush',
    points: [
      { x: 0.1, y: 0.7 },
      { x: 0.25, y: 0.6 },
      { x: 0.4, y: 0.7 },
    ],
    color: '#00ff00',
    width: 0.015,
  },
  {
    id: 'arrow',
    type: 'arrow',
    points: [
      { x: 0.55, y: 0.15 },
      { x: 0.8, y: 0.4 },
    ],
    color: '#0000ff',
    width: 0.012,
  },
  {
    id: 'text',
    type: 'text',
    points: [
      { x: 0.55, y: 0.65 },
      { x: 0.95, y: 0.85 },
    ],
    color: '#ffff00',
    width: 0.01,
    fontSize: 0.07,
    text: '修改这里 中文',
  },
]
const makeFixture = async (duration = '4.2') => {
  const parent = resolve('../../tmp/video-annotation-editor/service-tests')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'case-')),
    file = join(root, 'source.mp4')
  execFileSync(
    bundledVideoTranscoder(),
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=640x360:r=30000/1001',
      '-t',
      duration,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      file,
    ],
    { windowsHide: true },
  )
  const deps = {
    directory: join(root, 'annotations'),
    allowedRoots: [root],
    resolveSource: async (s: typeof source) => (s.assetId === 'source' ? { filePath: file } : undefined),
  }
  return { root, file, deps, service: new VideoAnnotationService(deps) }
}
describe('Main video annotation resources', () => {
  it('saves confirmed unmarked frames in schema3 without independent prose and keeps empty text-save documents readable', async () => {
    const { service } = await makeFixture()
    const frame = await service.capture({ source, timestamp: 1.2 })
    const reference = await service.save({
      schemaVersion: 3,
      source,
      keyframes: [{ frameId: frame.id, entryId: 'confirmed', description: 'legacy ignored', objects: [] }],
    })
    const loaded = await service.load(reference)
    expect(loaded).toMatchObject({
      schemaVersion: 3,
      keyframes: [{ entryId: 'confirmed', description: '', frame: { id: frame.id } }],
    })
    expect(await service.project(reference)).toHaveLength(1)
    const empty = await service.save({ schemaVersion: 3, source, previous: reference, keyframes: [] })
    expect(await service.load(empty)).toMatchObject({ schemaVersion: 3, keyframes: [] })
    expect(await service.project(empty)).toEqual([])
  })
  it('captures real pts, renders every tool into actual pixels, persists/cache/restarts and clears without empty uploads', async () => {
    const { root, deps, service } = await makeFixture()
    const frame = await service.capture({ source, timestamp: 1.2 })
    expect(frame.width).toBe(640)
    expect(frame.height).toBe(360)
    expect(frame.timestamp).toBeGreaterThanOrEqual(1.2)
    expect(frame.timestamp).toBeLessThan(1.24)
    expect(await service.capture({ source, timestamp: 1.2 })).toEqual(frame)
    const second = await service.capture({ source, timestamp: 2.2 })
    const ref = await service.save({
      source,
      keyframes: [
        { frameId: frame.id, objects },
        { frameId: second.id, objects },
      ],
      editRange: { startSeconds: 1, endSeconds: 3 },
    })
    const restored = new VideoAnnotationService(deps),
      doc = await restored.load(ref)
    expect(doc.keyframes[0]?.objects).toEqual(objects)
    expect(doc.keyframes.map((k) => k.frame.timestamp)).toEqual([frame.timestamp, second.timestamp])
    expect(
      await restored.save({
        source,
        previous: ref,
        keyframes: [
          { frameId: frame.id, objects },
          { frameId: second.id, objects },
        ],
        editRange: { startSeconds: 1, endSeconds: 3 },
      }),
    ).toEqual(ref)
    const prepared = await restored.prepare(ref, source)
    expect(prepared.frames).toHaveLength(2)
    // Identical pixels at distinct times reuse bytes, but both time mappings survive.
    expect(prepared.frames[0]?.assetId).toBe(prepared.frames[1]?.assetId)
    const asset = await restored.getAsset(prepared.frames[0]!.assetId)
    expect(asset?.width).toBe(640)
    expect(asset?.height).toBe(360)
    const { data, info } = await sharp(asset!.localFilePath!).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const colored = [0, 0, 0, 0]
    for (let i = 0; i < data.length; i += info.channels) {
      const r = data[i]!,
        g = data[i + 1]!,
        b = data[i + 2]!
      if (r > 180 && g < 80 && b < 80) colored[0]!++
      if (g > 180 && r < 80 && b < 80) colored[1]!++
      if (b > 180 && r < 80 && g < 80) colored[2]!++
      if (r > 180 && g > 180 && b < 80) colored[3]!++
    }
    expect(colored.every((count) => count > 60)).toBe(true)
    const pixel = (x: number, y: number) =>
      Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3))
    expect(pixel(64, 60)[0]).toBeGreaterThan(180)
    const evidence = resolve('../../output/video-annotation-editor/main-export')
    await mkdir(evidence, { recursive: true })
    await writeFile(join(evidence, 'all-tools.png'), await readFile(asset!.localFilePath!))
    await writeFile(
      join(evidence, 'frame.png'),
      (await restored.nativeContent(frame.previewUrl.split('/').at(-1)!))!.bytes,
    )
    expect(await restored.prepare(ref, source)).toEqual(prepared)
    const empty = await restored.save({ source, previous: ref, keyframes: [] })
    expect(empty.version).toBe(ref.version + 1)
    expect((await restored.prepare(empty, source)).frames).toEqual([])
    await expect(
      restored.save({
        source,
        keyframes: [{ frameId: frame.id, objects }],
        editRange: { startSeconds: 0, endSeconds: 20 },
      }),
    ).rejects.toThrow()
    await expect(restored.capture({ source: { ...source, assetId: 'other' }, timestamp: 0 })).rejects.toThrow()
    await expect(restored.load({ ...ref, version: ref.version + 1 })).rejects.toThrow()
    await writeFile(join(root, 'source.mp4'), 'changed')
    await expect(restored.load(ref)).rejects.toThrow()
  }, 30000)
  it('uses autorotated portrait pixels without changing vectors', async () => {
    const { root, file, deps } = await makeFixture(),
      portrait = join(root, 'rotated.mp4')
    execFileSync(
      bundledVideoTranscoder(),
      ['-hide_banner', '-loglevel', 'error', '-i', file, '-c', 'copy', '-metadata:s:v:0', 'rotate=90', portrait],
      { windowsHide: true },
    )
    const service = new VideoAnnotationService({ ...deps, resolveSource: async () => ({ filePath: portrait }) })
    const frame = await service.capture({ source, timestamp: 0.5 })
    expect([frame.width, frame.height]).toEqual([360, 640])
    const ref = await service.save({ source, keyframes: [{ frameId: frame.id, objects }] })
    const asset = await service.getAsset((await service.prepare(ref, source)).frames[0]!.assetId)
    expect([asset?.width, asset?.height]).toEqual([360, 640])
    const { data, info } = await sharp(asset!.localFilePath!).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    expect(data[(100 * info.width + 36) * info.channels]).toBeGreaterThan(180)
  }, 30000)
  it('pads a wide source with black bars and keeps exported rectangle aligned with the source frame', async () => {
    const { root, deps } = await makeFixture(),
      wide = join(root, 'wide.mp4')
    execFileSync(
      bundledVideoTranscoder(),
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=white:s=1200x300:r=25',
        '-t',
        '4.2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        wide,
      ],
      { windowsHide: true },
    )
    const service = new VideoAnnotationService({ ...deps, resolveSource: async () => ({ filePath: wide }) })
    const frame = await service.capture({ source, timestamp: 1 })
    const ref = await service.save({ source, keyframes: [{ frameId: frame.id, objects: [objects[0]!] }] })
    const local = await service.getAsset((await service.project(ref))[0]!.imageAssetId)
    expect([local?.width, local?.height]).toEqual([1200, 300])
    const asset = await service.getAsset((await service.prepare(ref, source)).frames[0]!.assetId)
    const { data, info } = await sharp(asset!.localFilePath!).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    expect([info.width, info.height]).toEqual([1200, 480])
    const pixel = (x: number, y: number) =>
      Array.from(data.subarray((y * info.width + x) * info.channels, (y * info.width + x) * info.channels + 3))
    expect(pixel(600, 20)).toEqual([0, 0, 0])
    expect(pixel(600, 240)).toEqual([255, 255, 255])
    expect(pixel(120, 150)).toEqual([255, 0, 0])
    await writeFile(
      resolve('../../output/video-annotation-editor/main-export/wide-padded.png'),
      await readFile(asset!.localFilePath!),
    )
  }, 30000)
  it('rejects unbounded coordinates, injected SVG, unknown tools and path identifiers', () => {
    expect(() =>
      validateVideoAnnotationObjects([
        {
          ...objects[0],
          points: [
            { x: -1, y: 0 },
            { x: 1, y: 1 },
          ],
        },
      ]),
    ).toThrow()
    expect(() => validateVideoAnnotationObjects([{ ...objects[0], color: 'url(https://outside)' }])).toThrow()
    expect(() => validateVideoAnnotationObjects([{ ...objects[0], type: 'mask' }])).toThrow()
    expect(() => validateVideoAnnotationObjects([{ ...objects[0], id: '../../source' }])).toThrow()
    const svg = renderVideoAnnotations([{ ...objects[3]!, text: '<script>& 中文' }], 640, 360).toString()
    expect(svg).toContain('&lt;script&gt;&amp; 中文')
    expect(svg).not.toContain('<script>')
  })
})

it('saves description-only frames locally, preserves entry IDs, reuses pixels and keeps old versions immutable', async () => {
  const { service, deps } = await makeFixture()
  const frame = await service.capture({ source, timestamp: 1.2 })
  const first = await service.saveWithMaterials({
    source,
    keyframes: [{ frameId: frame.id, entryId: 'dog-edit', description: '把黑狗改成赤色', objects: [] }],
  })
  expect(first.materials).toMatchObject([
    { entryId: 'dog-edit', frameId: frame.id, timestamp: frame.timestamp, description: '把黑狗改成赤色' },
  ])
  expect(first.materials[0]!.previewUrl).toMatch(/^hoodmagic-image:\/\/generation-content\/[a-f0-9]{64}$/u)
  expect((await service.load(first.document)).schemaVersion).toBe(2)
  const imageFiles = await readdir(join(deps.directory, 'images'))
  const second = await service.saveWithMaterials({
    source,
    previous: first.document,
    keyframes: [{ frameId: frame.id, entryId: 'dog-edit', description: '把黑狗改成白色', objects: [] }],
  })
  expect(second.document.version).toBe(first.document.version + 1)
  expect(second.materials[0]!.imageAssetId).toBe(first.materials[0]!.imageAssetId)
  expect(await readdir(join(deps.directory, 'images'))).toEqual(imageFiles)
  expect((await service.load(first.document)).keyframes[0]!.description).toBe('把黑狗改成赤色')
  expect(await new VideoAnnotationService(deps).project(second.document)).toEqual(second.materials)
  const cleared = await service.saveWithMaterials({ source, previous: second.document, keyframes: [] })
  expect(cleared.materials).toEqual([])
  for (const description of ['x'.repeat(4001), 'bad\u0000text']) {
    await expect(
      service.save({ source, keyframes: [{ frameId: frame.id, objects: [], description }] }),
    ).rejects.toThrow()
  }
}, 30000)

it('round trips empty descriptions without importing prose from another frame or user draft', async () => {
  const { service } = await makeFixture()
  const first = await service.capture({ source, timestamp: 0 })
  const second = await service.capture({ source, timestamp: 2 })
  const authored = '将红框内的黑色柴犬换成赤色柴犬，保留另一只狗'
  const saved = await service.saveWithMaterials({
    source,
    keyframes: [
      { frameId: first.id, entryId: 'authored-first', objects, description: authored },
      { frameId: second.id, entryId: 'empty-second', objects, description: '' },
    ],
  })
  expect(saved.materials.map((item) => item.description)).toEqual([authored, ''])
  expect((await service.load(saved.document)).keyframes.map((item) => item.description)).toEqual([authored, ''])
  const prepared = await service.prepare(saved.document, source)
  expect(prepared.frames.map((item) => item.description)).toEqual([authored, ''])
  expect(JSON.stringify(prepared)).not.toContain('描述你希望如何修改标记区域')
  const other = await makeFixture()
  const otherFrame = await other.service.capture({ source, timestamp: 0 })
  const otherSaved = await other.service.saveWithMaterials({
    source,
    keyframes: [{ frameId: otherFrame.id, entryId: 'other-empty', objects, description: '' }],
  })
  expect(otherSaved.materials[0]?.description).toBe('')
  expect((await service.load(saved.document)).keyframes[0]?.description).toBe(authored)
}, 30000)

it('clears a saved description-only entry without deleting its frame or image, and removes it only explicitly', async () => {
  const { service } = await makeFixture()
  const frame = await service.capture({ source, timestamp: 1 })
  const first = await service.saveWithMaterials({
    source,
    keyframes: [{ frameId: frame.id, entryId: 'description-only', objects: [], description: '自己的帧说明' }],
  })
  const cleared = await service.saveWithMaterials({
    source,
    previous: first.document,
    keyframes: [{ frameId: frame.id, entryId: 'description-only', objects: [], description: '' }],
  })
  expect(cleared.materials).toHaveLength(1)
  expect(cleared.materials[0]).toMatchObject({
    entryId: 'description-only',
    description: '',
    imageAssetId: first.materials[0]!.imageAssetId,
  })
  expect((await service.load(cleared.document)).keyframes[0]).toMatchObject({
    entryId: 'description-only',
    description: '',
    objects: [],
    frame,
  })
  expect((await service.prepare(cleared.document, source)).frames).toHaveLength(1)
  expect((await service.load(first.document)).keyframes[0]!.description).toBe('自己的帧说明')
  const removed = await service.saveWithMaterials({ source, previous: cleared.document, keyframes: [] })
  expect(removed.materials).toEqual([])
  const brandNewEmpty = await service.saveWithMaterials({
    source,
    keyframes: [{ frameId: frame.id, entryId: 'new-empty', objects: [], description: '' }],
  })
  expect(brandNewEmpty.materials).toEqual([])
}, 30000)

it('reads legacy v1 without rewriting or copying the overall prompt and migrates only on save', async () => {
  const { service, deps } = await makeFixture()
  const frame = await service.capture({ source, timestamp: 1.2 })
  const base = { schemaVersion: 1, source, keyframes: [{ frame, objects }] }
  const reference = {
    id: createHash('sha256')
      .update(JSON.stringify({ ...base, version: 1 }))
      .digest('hex'),
    version: 1,
    sourceRevision: frame.sourceRevision,
  }
  await mkdir(join(deps.directory, 'documents'), { recursive: true })
  const path = join(deps.directory, 'documents', `${reference.id}.json`)
  const bytes = JSON.stringify({ ...base, reference })
  await writeFile(path, bytes)
  const loaded = await service.load(reference)
  expect(loaded.keyframes[0]).toMatchObject({ entryId: `frame-${frame.id}`, description: '', frame, objects })
  expect(await readFile(path, 'utf8')).toBe(bytes)
  const saved = await service.save({
    source,
    previous: reference,
    keyframes: [{ frameId: frame.id, objects, description: '新描述' }],
  })
  expect((await service.load(saved)).schemaVersion).toBe(2)
  expect(await readFile(path, 'utf8')).toBe(bytes)
}, 30000)

it('exports and imports v2 instructions and original frames with remapped source identity, without a model', async () => {
  const { service, deps, file, root } = await makeFixture()
  const frame = await service.capture({ source, timestamp: 1.2 })
  const reference = await service.save({
    source,
    keyframes: [{ frameId: frame.id, objects, entryId: 'portable-dog', description: '替换红框里的狗' }],
  })
  const portable = await service.portable(reference)
  expect(portable.payload.schemaVersion).toBe(2)
  expect(portable.payload.frames[0]).toMatchObject({ entryId: 'portable-dog', description: '替换红框里的狗' })
  const importedSource = { kind: 'asset' as const, assetId: 'imported-source' }
  const imported = new VideoAnnotationService({
    ...deps,
    directory: join(root, 'imported'),
    resolveSource: async () => ({ filePath: file }),
  })
  const importedRef = await imported.installPortable({
    payload: portable.payload,
    sourceAssetId: importedSource.assetId,
    sourceFilePath: file,
    readOriginalFrame: async (hash) =>
      readFile(portable.originals.find((frame) => frame.contentHash === hash)!.filePath),
  })
  const restored = await imported.load(importedRef)
  expect(restored.source).toEqual(importedSource)
  expect(restored.keyframes[0]).toMatchObject({ entryId: 'portable-dog', description: '替换红框里的狗', objects })
  expect(restored.keyframes[0]!.frame.id).not.toBe(frame.id)
  expect((await imported.project(importedRef))[0]!.description).toBe('替换红框里的狗')
  await rename(file, `${file}.offline`)
  expect((await service.load(reference)).keyframes[0]!.description).toBe('替换红框里的狗')
  expect((await service.project(reference))[0]!.description).toBe('替换红框里的狗')
  await expect(service.prepare(reference, source)).rejects.toThrow()
}, 30000)

it.each(['1.2', '31.0'])(
  'saves a %s-second local video independently from provider edit duration constraints',
  async (duration) => {
    const { service } = await makeFixture(duration)
    const frame = await service.capture({ source, timestamp: 0.5 })
    const result = await service.saveWithMaterials({
      source,
      keyframes: [{ frameId: frame.id, objects: [], description: '替换主体' }],
    })
    expect(result.materials).toHaveLength(1)
    expect((await service.load(result.document)).keyframes[0]!.frame.durationSeconds).toBeGreaterThan(0)
  },
  30000,
)

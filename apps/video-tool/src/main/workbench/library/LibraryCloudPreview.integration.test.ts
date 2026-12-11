import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import type { AssetItem } from '@hoodmagic/video-core'
import { parseBuffer } from 'music-metadata'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseLibraryThumbnailLocator } from '../../../shared/workbench/libraryThumbnailLocator'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { downloadSafeRemoteImage } from '../../images/safeRemoteImageDownload'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { createLibraryThumbnailHandler, createWorkbenchContentHandler } from './WorkbenchContentProtocol'
import { WorkbenchLibraryService } from './WorkbenchLibraryService'

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const scope = { kind: 'cloud' as const, connectionId: 'cloud-fixture' }
async function fixture() {
  const parent = resolve(process.cwd(), '../../tmp/library-cloud-preview')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'test-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  cleanups.push(() => db.close())
  const data = createDefaultVideoToolData(),
    cloudWrites = vi.fn(async () => {
      throw Error('No cloud writes or credentials may be used by previews')
    })
  const bodies = new Map<string, { bytes: Buffer; mimeType: string }>()
  bodies.set('/original.png', {
    bytes: await sharp({ create: { width: 960, height: 540, channels: 3, background: '#4a9b61' } })
      .png()
      .toBuffer(),
    mimeType: 'image/png',
  })
  const video = join(root, 'fixture.mp4')
  await new Promise<void>((yes, no) => {
    const child = spawn(
      bundledVideoTranscoder(),
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=red:s=160x90:r=12',
        '-t',
        '0.5',
        '-an',
        '-c:v',
        'libx264',
        '-y',
        video,
      ],
      { windowsHide: true, stdio: 'ignore' },
    )
    child.once('error', no)
    child.once('exit', (code) => (code === 0 ? yes() : no(Error(`Fixture encoder ${code}`))))
  })
  bodies.set('/original.mp4', { bytes: await readFile(video), mimeType: 'video/mp4' })
  const wav = Buffer.alloc(44 + 4800 * 2)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(48_000, 24)
  wav.writeUInt32LE(96_000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  bodies.set('/original.wav', { bytes: wav, mimeType: 'audio/wav' })
  const server = createServer((request, response) => {
    const body = bodies.get(request.url ?? '')
    response.writeHead(body ? 200 : 404, {
      'content-type': body?.mimeType ?? 'text/plain',
      'content-length': body?.bytes.length ?? 0,
    })
    response.end(body?.bytes)
  })
  await new Promise<void>((yes) => server.listen(0, '127.0.0.1', yes))
  cleanups.push(() => new Promise<void>((yes, no) => server.close((error) => (error ? no(error) : yes()))))
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing local fixture port')
  let gate: Promise<void> | undefined
  const download = vi.fn<typeof downloadSafeRemoteImage>(async (url, options) => {
    await gate
    return downloadSafeRemoteImage(url, {
      ...options,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
      transport: async (target) => {
        // Only this fixture transport maps the synthetic HTTPS identity to a local HTTP server.
        const response = await fetch(`http://127.0.0.1:${address.port}${target.pathname}`)
        return {
          status: response.status,
          headers: Object.fromEntries(response.headers.entries()),
          body: (async function* () {
            yield new Uint8Array(await response.arrayBuffer())
          })(),
          cancel() {},
        }
      },
    })
  })
  const make = () => {
    const service = new WorkbenchLibraryService({
      dataDirectory: root,
      store: db,
      readData: async () => data,
      listCloudConnections: async () => [
        { ...data.settings.objectStorage, connectionId: scope.connectionId, bucket: 'fixture', enabled: true },
      ],
      listControlledArtifacts: async () => [],
      getTextItem: async () => undefined,
      cloud: { headObject: cloudWrites, uploadFile: cloudWrites },
      dialog: { showOpenDialog: cloudWrites, showSaveDialog: cloudWrites, showMessageBox: cloudWrites },
      fetchImpl: cloudWrites,
      downloadOriginal: download,
    })
    cleanups.push(() => service.dispose())
    return service
  }
  const service = make()
  const preparationErrors: string[] = []
  const handler = (current = service) =>
    createLibraryThumbnailHandler(
      (capture) => current.thumbnail(capture).catch(error => { preparationErrors.push(error instanceof Error ? `${error.name}: ${error.message}` : String(error)); throw error }),
      createWorkbenchContentHandler({ resolve: id => current.managed.resolve(id).catch(error => { preparationErrors.push(error instanceof Error ? `${error.name}: ${error.message}` : String(error)); throw error }) }),
    )
  const add = async (
    kind: 'image' | 'video' | 'audio',
    options: { legacy?: boolean; retained?: boolean; hash?: string; url?: string; size?: number } = {},
  ) => {
    const extension = kind === 'image' ? 'png' : kind === 'video' ? 'mp4' : 'wav',
      path = `/original.${extension}`,
      body = bodies.get(path)!,
      digest = hash(body.bytes),
      url = options.url ?? `https://cloud.fixture.invalid${path}`
    if (options.legacy) {
      const asset: AssetItem = {
        id: `legacy-${kind}`,
        name: `Legacy ${kind}`,
        assetType: kind === 'image' ? 'Image' : kind === 'video' ? 'Video' : 'Audio',
        status: 'Active',
        libraryKind: 'public_url',
        assetUrl: url,
        url,
        objectStorageConnectionId: scope.connectionId,
        mimeType: body.mimeType,
        contentHash: options.hash ?? digest,
        sizeBytes: options.size ?? body.bytes.length,
      }
      data.assetCache.items.push(asset)
      await service.sources.sync(true)
    } else {
      const original = kind === 'video' ? video : join(root, `retained.${extension}`)
      if (kind !== 'video') await writeFile(original, body.bytes)
      const imported = await service.managed.importFile(original),
        fileId = imported.content.id
      if (!options.retained) await unlink((await service.managed.resolve(fileId)).filePath)
      await db.workbench({
        type: 'syncSources',
        input: {
          sources: [
            {
              source: { kind: 'managed_file', fileId },
              title: `Registered ${kind}`,
              contentKind: kind,
              createdAt: '2026-10-19T00:00:00.000Z',
              metadata: {
                availability: 'remote',
                sizeBytes: options.size ?? body.bytes.length,
                mimeType: body.mimeType,
                previewUrl: url,
              },
              placements: [
                {
                  scope,
                  cloudObject: {
                    connectionId: scope.connectionId,
                    vendor: 'aliyun-oss',
                    bucket: 'fixture',
                    key: path.slice(1),
                    publicUrl: url,
                    contentHash: options.hash ?? digest,
                  },
                },
              ],
            },
          ],
        },
      })
    }
    return (await service.list({ scope, category: kind === 'audio' ? 'all' : kind })).items.find(
      (row) => row.entry.contentKind === kind,
    )!
  }
  return {
    root,
    db,
    data,
    service,
    make,
    handler,
    add,
    download,
    cloudWrites,
    bodies,
    preparationErrors,
    gate(value: Promise<void> | undefined) {
      gate = value
    },
  }
}

describe('registered cloud originals, lazy Main thumbnails and controlled media previews', () => {
  it.each(['image', 'video'] as const)(
    'lazily decodes real %s through the controlled protocol, coalesces and reuses after reopening',
    async (kind) => {
      const f = await fixture(),
        row = await f.add(kind)
      expect(f.download).not.toHaveBeenCalled()
      expect(row.entry.thumbnailUrl).toMatch(/^hoodmagic-image:\/\/library-thumbnail\//u)
      const request = () => f.handler()(new Request(row.entry.thumbnailUrl!))
      const responses = await Promise.all([request(), request()])
      expect(responses.map((response) => response.status), f.preparationErrors.join('\n')).toEqual([200, 200])
      expect(f.download).toHaveBeenCalledTimes(1)
      const facts = await sharp(Buffer.from(await responses[0]!.arrayBuffer())).metadata()
      expect(facts.format).toBe('png')
      expect(facts.width).toBeLessThanOrEqual(320)
      expect(facts.height).toBeLessThanOrEqual(240)
      expect(facts.width).toBeGreaterThan(0)
      expect(facts.height).toBeGreaterThan(0)
      const preview = await f.service.preview(row.entry.id, row.placement.id)
      expect(preview.mediaUrl).toMatch(
        kind === 'image' ? /^hoodmagic-image:\/\/workbench\//u : /^hoodmagic-media:\/\/workbench\//u,
      )
      const originalResponse = await createWorkbenchContentHandler(f.service.managed)(new Request(preview.mediaUrl!))
      expect(Buffer.from(await originalResponse.arrayBuffer())).toEqual(
        f.bodies.get(kind === 'image' ? '/original.png' : '/original.mp4')!.bytes,
      )
      if (kind === 'image')
        expect(await sharp(f.bodies.get('/original.png')!.bytes).metadata()).toMatchObject({ width: 960, height: 540 })
      await f.service.dispose()
      const reopened = f.make(),
        refreshed = (await reopened.list({ scope })).items[0]!
      expect((await f.handler(reopened)(new Request(refreshed.entry.thumbnailUrl!, { method: 'HEAD' }))).status).toBe(
        200,
      )
      expect(f.download).toHaveBeenCalledTimes(1)
      expect(f.cloudWrites).not.toHaveBeenCalled()
      expect(JSON.stringify(row)).not.toContain(f.root)
    },
  )
  it('uses an already retained upload original without any remote read and repairs only a removed derived cover', async () => {
    const f = await fixture(),
      row = await f.add('video', { retained: true })
    const cover = await f.service.thumbnail(parseLibraryThumbnailLocator(row.entry.thumbnailUrl!)!)
    expect(f.download).not.toHaveBeenCalled()
    const id = new URL(cover).pathname.slice(1),
      derived = await f.service.managed.resolve(id)
    await unlink(derived.filePath)
    expect((await f.handler()(new Request(row.entry.thumbnailUrl!))).status).toBe(200)
    expect(f.download).not.toHaveBeenCalled()
  })
  it('supports old cloud-only records without migrations and retains audio as an icon with explicit controlled playback', async () => {
    const f = await fixture(),
      image = await f.add('image', { legacy: true }),
      audio = await f.add('audio', { legacy: true })
    expect((await f.handler()(new Request(image.entry.thumbnailUrl!))).status).toBe(200)
    expect(audio.entry.thumbnailUrl).toBeUndefined()
    const preview = await f.service.preview(audio.entry.id, audio.placement.id)
    expect(preview.mediaUrl).toMatch(/^hoodmagic-media:\/\/workbench\//u)
    const response = await createWorkbenchContentHandler(f.service.managed)(
      new Request(preview.mediaUrl!, { headers: { range: 'bytes=0-43' } }),
    )
    expect(response.status).toBe(206)
    expect(Buffer.from(await response.arrayBuffer()).toString('ascii', 0, 4)).toBe('RIFF')
    expect((await parseBuffer(f.bodies.get('/original.wav')!.bytes)).format).toMatchObject({
      sampleRate: 48_000,
      numberOfChannels: 1,
      duration: 0.1,
    })
    expect(f.cloudWrites).not.toHaveBeenCalled()
  })
  it.each([{ legacy: false }, { legacy: true }])(
    'rejects mismatched bytes against recorded cloud/legacy hashes without calling them missing (%j)',
    async (options) => {
      const f = await fixture(),
        row = await f.add('image', { ...options, hash: 'f'.repeat(64) })
      expect((await f.handler()(new Request(row.entry.thumbnailUrl!))).status).toBe(404)
      expect(await f.service.preview(row.entry.id, row.placement.id)).toMatchObject({
        entry: { availability: 'remote', previewState: 'remote-unavailable' },
        warning: 'remote-unavailable',
        previewError: 'content-mismatch',
      })
      expect(f.cloudWrites).not.toHaveBeenCalled()
    },
  )
  it('rejects changed or removed placements and forged locators before remote I/O', async () => {
    const f = await fixture(),
      row = await f.add('image')
    const locator = parseLibraryThumbnailLocator(row.entry.thumbnailUrl!)!
    await expect(f.service.thumbnail({ ...locator, connectionId: 'other-connection' })).rejects.toMatchObject({
      code: 'preview_identity_changed',
    })
    await f.service.mutate({
      type: 'trash_placements',
      operationId: 'trash-cloud',
      placementIds: [row.placement.id],
      expectedRevisions: [row.placement.revision],
    })
    expect((await f.handler()(new Request(row.entry.thumbnailUrl!))).status).toBe(404)
    expect((await f.handler()(new Request(`${row.entry.thumbnailUrl}?url=https://arbitrary.invalid`))).status).toBe(400)
    expect((await f.handler()(new Request(row.entry.thumbnailUrl!, { method: 'POST' }))).status).toBe(405)
    expect(f.download).not.toHaveBeenCalled()
  })
  it('does not publish a late download into a renamed entry capture', async () => {
    const f = await fixture(),
      row = await f.add('image')
    let release!: () => void
    f.gate(
      new Promise<void>((yes) => {
        release = yes
      }),
    )
    const pending = f.handler()(new Request(row.entry.thumbnailUrl!))
    await vi.waitFor(() => expect(f.download).toHaveBeenCalledTimes(1))
    await f.service.mutate({
      type: 'rename_entry',
      operationId: 'rename-during-preview',
      entryId: row.entry.id,
      expectedRevision: row.entry.revision,
      title: 'New title',
    })
    release()
    expect((await pending).status).toBe(404)
    expect((await f.service.list({ scope })).items[0]!.entry.title).toBe('New title')
  })
  it('rejects oversized recorded originals without downloading them', async () => {
    const f = await fixture(),
      row = await f.add('image', { size: 65 * 1024 ** 2 })
    expect((await f.handler()(new Request(row.entry.thumbnailUrl!))).status).toBe(404)
    expect(f.download).not.toHaveBeenCalled()
    expect(await f.service.preview(row.entry.id, row.placement.id)).toMatchObject({ previewError: 'size-limit' })
  })
  it('keeps failed remote reads and active document bytes out of the media protocol', async () => {
    const f = await fixture(),
      row = await f.add('image')
    f.bodies.delete('/original.png')
    expect((await f.handler()(new Request(row.entry.thumbnailUrl!))).status).toBe(404)
    expect(await f.service.preview(row.entry.id, row.placement.id)).toMatchObject({
      warning: 'remote-unavailable',
      entry: { availability: 'remote' },
    })
    f.bodies.set('/original.png', {
      bytes: Buffer.from('<html><script>throw 1</script></html>'),
      mimeType: 'text/html',
    })
    expect((await f.handler()(new Request(row.entry.thumbnailUrl!))).status).toBe(404)
    expect(await f.service.preview(row.entry.id, row.placement.id)).toMatchObject({ previewError: 'content-mismatch' })
    expect(f.cloudWrites).not.toHaveBeenCalled()
  })
  it.each(['m4a', 'aac'] as const)(
    'serves recognized %s audio from the existing controlled media handler',
    async (extension) => {
      const f = await fixture(),
        path = join(f.root, `audio.${extension}`)
      await new Promise<void>((yes, no) => {
        const child = spawn(
          bundledVideoTranscoder(),
          [
            '-nostdin',
            '-hide_banner',
            '-loglevel',
            'error',
            '-f',
            'lavfi',
            '-i',
            'sine=frequency=440:sample_rate=48000',
            '-t',
            '0.2',
            '-c:a',
            'aac',
            '-y',
            path,
          ],
          { windowsHide: true, stdio: 'ignore' },
        )
        child.once('error', no)
        child.once('exit', (code) => (code === 0 ? yes() : no(Error(`Fixture encoder ${code}`))))
      })
      const original = await f.service.managed.importFile(path)
      expect(original.content).toMatchObject({
        contentKind: 'audio',
        mimeType: extension === 'm4a' ? 'audio/mp4' : 'audio/aac',
      })
      const response = await createWorkbenchContentHandler(f.service.managed)(
        new Request(`hoodmagic-media://workbench/${original.content.id}`),
      )
      expect(response.status).toBe(200)
      const bytes = Buffer.from(await response.arrayBuffer())
      expect(bytes).toEqual(await readFile(path))
      expect((await parseBuffer(bytes, { mimeType: original.content.mimeType })).format.sampleRate).toBe(48_000)
      await new Promise<void>((yes, no) => {
        const child = spawn(
          bundledVideoTranscoder(),
          ['-nostdin', '-hide_banner', '-loglevel', 'error', '-i', path, '-map', '0:a:0', '-f', 'null', '-'],
          { windowsHide: true, stdio: 'ignore' },
        )
        child.once('error', no)
        child.once('exit', (code) => (code === 0 ? yes() : no(Error(`Fixture decoder ${code}`))))
      })
    },
  )
})

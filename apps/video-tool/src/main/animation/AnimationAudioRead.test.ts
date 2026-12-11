import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { createAnimationManagedAssets } from './AnimationManagedAssets'
import { AnimationService } from './AnimationService'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
async function fixture() {
  const parent = resolve('../../tmp/creative-harness/animation-audio-read'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'run-')), profile = join(root, 'profile'); await mkdir(profile)
  const store = new SqliteGenerationRepository(join(profile, 'generation.sqlite')); cleanup.push(() => store.close())
  let data = createDefaultVideoToolData()
  const forbidden = vi.fn(async () => { throw new Error('No dialog, network, provider or render is permitted.') })
  const dialog = { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden }
  const library = new WorkbenchLibraryService({ dataDirectory: profile, store, readData: async () => data, transactData: async update => { data = update(data) }, listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined, cloud: { uploadFile: forbidden, headObject: forbidden }, dialog, fetchImpl: forbidden }); cleanup.push(() => library.dispose()); await library.initialize()
  const assets = createAnimationManagedAssets({ library, store, dialog, dataDirectory: profile })
  const animation = new AnimationService({ persistence: { execute: input => store.workbench({ type: 'animationCall', input }) }, directory: join(profile, 'animation'), assets, createFrames: forbidden }); cleanup.push(() => animation.dispose())
  const bytes = Buffer.alloc(44 + 160); bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(8000, 24); bytes.writeUInt32LE(16000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(160, 40)
  const file = join(root, 'sound.wav'); await writeFile(file, bytes)
  const original = (await library.managed.importFile(file)).content
  const first = await animation.create({ operationId: 'create-audio', title: 'Audio preview', template: 'title' })
  const asset = { id: 'audio-original', contentId: original.id, sha256: original.sha256, mimeType: original.mimeType, name: original.originalName }
  const doc = await animation.save({ operationId: 'attach-audio', animationId: first.id, expectedRevision: first.revision, content: { ...first.content, assets: [asset], audio: [{ id: 'track', assetId: asset.id, startFrame: 0, trimStartSeconds: 0, durationFrames: first.content.frameCount, volume: 1 }] } })
  return { library, animation, assets, asset, doc, bytes, forbidden }
}
describe('Main-owned animation preview audio originals', () => {
  it('returns exact bytes and safe identities from the current persisted track without a file path or network', async () => {
    const f = await fixture(), result = await f.animation.readAudio({ animationId: f.doc.id, expectedRevision: f.doc.revision, assetId: f.asset.id })
    expect(result).toEqual({ animationId: f.doc.id, revision: f.doc.revision, assetId: f.asset.id, contentId: f.asset.contentId, mimeType: 'audio/wav', bytes: new Uint8Array(f.bytes) })
    expect(Object.keys(result)).not.toContain('path'); expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('rejects paths, stale versions, unknown assets and assets outside the requested document', async () => {
    const f = await fixture(), input = { animationId: f.doc.id, expectedRevision: f.doc.revision, assetId: f.asset.id }
    await expect(f.animation.readAudio({ ...input, path: 'C:/ungranted.wav' } as never)).rejects.toThrow('current animation')
    await expect(f.animation.readAudio({ ...input, expectedRevision: input.expectedRevision - 1 })).rejects.toThrow('changed')
    await expect(f.animation.readAudio({ ...input, assetId: 'unknown' })).rejects.toThrow('does not contain')
    const other = await f.animation.create({ operationId: 'other-audio', title: 'Other', template: 'title' })
    await expect(f.animation.readAudio({ ...input, animationId: other.id, expectedRevision: other.revision })).rejects.toThrow('does not contain')
    const removed = await f.animation.save({ operationId: 'remove-track', animationId: f.doc.id, expectedRevision: f.doc.revision, content: { ...f.doc.content, audio: [] } })
    await expect(f.animation.readAudio({ ...input, expectedRevision: removed.revision })).rejects.toThrow('does not contain')
    expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('checks the read limit before loading bytes and rejects tampered managed originals', async () => {
    const f = await fixture()
    await expect(f.assets.read(f.asset, { maxBytes: 32 })).rejects.toThrow('size limit')
    const original = await f.library.managed.resolve(f.asset.contentId); await writeFile(original.filePath, Buffer.alloc(f.bytes.length, 1))
    await expect(f.animation.readAudio({ animationId: f.doc.id, expectedRevision: f.doc.revision, assetId: f.asset.id })).rejects.toThrow('integrity')
    expect(f.forbidden).not.toHaveBeenCalled()
  })
})

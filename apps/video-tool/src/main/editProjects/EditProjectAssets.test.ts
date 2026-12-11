import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditSequence } from '@hoodmagic/video-core'
import type { LibraryEntry, LibraryOriginalSelection, LibraryPlacement } from '../../shared/workbench/libraryContracts'
import { WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import { inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { ManagedContentStore } from '../workbench/library/ManagedContentStore'
import { createWorkbenchContentHandler } from '../workbench/library/WorkbenchContentProtocol'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { EditProjectAssets, sanitizeEditProjectAssetReference, type EditProjectAssetLibrary } from './EditProjectAssets'
import { EditProjectMedia } from './EditProjectMedia'
import { EditProjectService } from './EditProjectService'

const windows = process.platform === 'win32'
const TMP = resolve('../../tmp')
const databases: SqliteGenerationRepository[] = []
afterEach(async () => { await Promise.all(databases.splice(0).map(db => db.close())) })
const ffmpeg = (args: string[]) => promisify(execFile)(bundledVideoTranscoder(), ['-nostdin', '-hide_banner', '-v', 'error', ...args], { windowsHide: true, encoding: 'buffer', maxBuffer: 2_000_000 })

async function fixture() {
  await mkdir(TMP, { recursive: true })
  const root = await mkdtemp(join(TMP, 'edit-project-assets-'))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); databases.push(db)
  const managed = new ManagedContentStore(root, db)
  const chooseFiles = vi.fn<ConstructorParameters<typeof EditProjectAssets>[0]['chooseFiles']>()
  const requireSelection = vi.fn<EditProjectAssetLibrary['sources']['requireSelection']>()
  const resolveLocal = vi.fn<EditProjectAssetLibrary['sources']['resolveLocal']>()
  const findLibraryAsset = vi.fn<NonNullable<ConstructorParameters<typeof EditProjectAssets>[0]['findLibraryAsset']>>()
  const library = vi.fn(async () => ({ managed, sources: { requireSelection, resolveLocal } }))
  const dependencies = { directory: root, chooseFiles, library, findLibraryAsset }
  const images = join(root, '素材')
  await mkdir(images)
  const makeImage = async (name: string, color: string) => {
    const path = join(images, name)
    await sharp({ create: { width: 32, height: 24, channels: 3, background: color } }).png().toFile(path)
    return path
  }
  return { assets: new EditProjectAssets(dependencies), dependencies, managed, db, root, chooseFiles, requireSelection, resolveLocal, findLibraryAsset, makeImage }
}

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const selection: LibraryOriginalSelection = { entryId: 'entry-a', placementId: 'placement-a', expectedEntryRevision: 2, expectedPlacementRevision: 1 }
const placement: LibraryPlacement = { id: selection.placementId, entryId: selection.entryId, revision: 1, scope: { kind: 'local' }, folderId: null }
const pickerEntry = (fileId: string): LibraryEntry => ({ id: selection.entryId, title: '库中图像', source: { kind: 'managed_file', fileId }, contentKind: 'image', revision: 2, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', availability: 'available' })

describe('project asset grants', () => {
  it('cancels without publication, rejects invalid paths, and rechecks the sender after the dialog', async () => {
    const f = await fixture()
    f.chooseFiles.mockResolvedValue(undefined)
    expect(await f.assets.importFiles({})).toBeUndefined()
    expect(f.chooseFiles).toHaveBeenCalledWith(expect.objectContaining({ properties: ['openFile', 'multiSelections', 'dontAddToRecent'] }), undefined)
    expect(f.dependencies.library).not.toHaveBeenCalled()
    await expect(f.assets.importFiles({ files: ['relative.mp4'] })).rejects.toThrow('batch_invalid')
    await expect(f.assets.importFiles({ files: ['file:///C:/secret.png'] })).rejects.toThrow('batch_invalid')
    await expect(f.assets.importFiles({ files: [] })).rejects.toThrow('batch_invalid')
    if (windows) await expect(f.assets.importFiles({ files: ['\\\\server\\share\\media.png', 'C:\\media.png:alternate'] })).rejects.toThrow('batch_invalid')
    const name = await f.makeImage('本地.png', 'red')
    f.chooseFiles.mockResolvedValue([name])
    let authorized = false
    await expect(f.assets.importFiles({}, () => { if (authorized) throw new Error('edit_project_sender_denied'); authorized = true })).rejects.toThrow('sender_denied')
    expect(f.dependencies.library).not.toHaveBeenCalled()
    await expect(f.assets.importFiles({ files: [join(f.root, 'private-missing-file.png')] })).rejects.toThrow(/^edit_project_asset_unavailable$/u)
  })
})

describe.skipIf(!windows)('project assets with the Windows managed store and codec runtime', () => {
  it('imports a mixed selection, deduplicates bytes, probes real media, and serves a range from the same retained original', async () => {
    const f = await fixture()
    const picture = await f.makeImage('片尾.png', 'green'), duplicate = join(f.root, 'copy.png')
    await copyFile(picture, duplicate)
    const video = join(f.root, '讲话.mp4'), music = join(f.root, '配乐.wav')
    await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=64x36:r=30000/1001', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.001',
      '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p', '-frames:v', '30', video])
    await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=880:duration=1.25', '-c:a', 'pcm_s16le', music])
    const refs = await f.assets.importFiles({ files: [video, picture, music, duplicate] }); expect(refs).toHaveLength(3)
    const [talk, still, song] = refs!
    expect(talk).toMatchObject({ kind: 'video', name: '讲话.mp4', hasAudio: true, source: { durationMs: 1001 } })
    expect(still).toMatchObject({ kind: 'image', name: '片尾.png' })
    expect(song).toMatchObject({ kind: 'audio', name: '配乐.wav', source: { durationMs: 1250 } })
    expect(refs!.every(ref => sanitizeEditProjectAssetReference(ref) === ref)).toBe(true)
    expect(JSON.stringify(refs)).not.toContain(f.root)
    const originalBytes = await readFile(video)
    expect(talk!.source.contentHash).toBe(sha(originalBytes))
    expect((await f.db.workbench({ type: 'listManagedRoots', input: {} })).map(row => row.id).sort()).toEqual(refs!.map(ref => ref.id).sort())
    expect(await readdir(join(f.root, 'workbench', 'blobs'))).toHaveLength(3)
    await unlink(video)
    const reopened = new EditProjectAssets(f.dependencies)
    const preview = await reopened.preview(talk!)
    expect(preview).toEqual({ assetId: talk!.id, missing: false, url: `hoodmagic-media://workbench/${talk!.id}` })
    expect(await reopened.resolveForClip(talk!)).toEqual({ kind: 'video', source: talk!.source, hasAudio: true })
    expect(await reopened.resolveOriginal({ ...talk!.source, contentHash: '0'.repeat(64) })).toBeUndefined()
    const resolved = await reopened.resolveOriginal(talk!.source)
    expect(sha(await readFile(resolved!.filePath))).toBe(talk!.source.contentHash)
    const response = await createWorkbenchContentHandler(f.managed)(new Request(preview.url!, { headers: { range: 'bytes=0-31' } }))
    expect(response.status).toBe(206)
    expect(Buffer.from(await response.arrayBuffer())).toEqual(originalBytes.subarray(0, 32))
  }, 40_000)

  it('references a current local library placement without copying or registering another blob, and rejects stale/cloud placements', async () => {
    const f = await fixture()
    const input = await f.makeImage('原件.png', 'blue')
    const { content } = await f.managed.importFile(input)
    const entry = pickerEntry(content.id)
    f.requireSelection.mockResolvedValue({ stored: { entry, placements: [placement] }, placement })
    const ref = await f.assets.referenceLibrary({ selection })
    expect(f.requireSelection).toHaveBeenCalledTimes(2)
    expect(f.requireSelection).toHaveBeenLastCalledWith(selection.entryId, selection.placementId, 2, 1)
    expect(f.resolveLocal).not.toHaveBeenCalled()
    expect(ref).toMatchObject({ id: content.id, kind: 'image', name: '库中图像' })
    expect(await readdir(join(f.root, 'workbench', 'blobs'))).toEqual([content.id])
    const cloud = { ...placement, scope: { kind: 'cloud' as const, connectionId: 'cloud' } }
    f.requireSelection.mockResolvedValueOnce({ stored: { entry, placements: [cloud] }, placement: cloud })
    await expect(f.assets.referenceLibrary({ selection })).rejects.toThrow('library_requires_local')
    f.requireSelection.mockResolvedValueOnce({ stored: { entry, placements: [placement] }, placement })
      .mockRejectedValueOnce(new WorkbenchInputError('library_selection_changed', 'stale'))
    await expect(f.assets.referenceLibrary({ selection })).rejects.toThrow('library_selection_changed')
  }, 20_000)

  it('references a legacy local library item through managed bytes and rejects remote items', async () => {
    const f = await fixture()
    const file = await f.makeImage('图像.png', 'purple')
    const bytes = await readFile(file)
    const item = { id: 'asset-library', name: '旧库图像', assetType: 'Image' as const, status: 'Active' as const,
      libraryKind: 'local' as const, localFilePath: file, fileName: '图像.png', assetUrl: 'hoodmagic-image://artifact/asset-library',
      contentHash: sha(bytes), sizeBytes: bytes.length, mimeType: 'image/png', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }
    f.findLibraryAsset.mockResolvedValue(item)
    const ref = await f.assets.referenceLibrary({ assetId: item.id })
    expect(ref).toMatchObject({ id: `${item.contentHash}.png`, kind: 'image', name: item.name })
    expect(await readFile((await f.assets.resolveOriginal(ref.source))!.filePath)).toEqual(bytes)
    f.findLibraryAsset.mockResolvedValueOnce({ ...item, sourceType: 'remote' })
    await expect(f.assets.referenceLibrary({ assetId: item.id })).rejects.toThrow('library_requires_local')
  }, 20_000)

  it('round-trips the same project and receipt from managed import through a decoded Windows export', async () => {
    const f = await fixture()
    const makeService = () => new EditProjectService(f.root, new WorkflowRepository({ dataDirectory: f.root }), undefined, undefined, new EditProjectAssets(f.dependencies))
    const source = join(f.root, '旁白.mp4'), silent = join(f.root, '静音.mp4')
    await ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=64x36:r=30:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p', source])
    await ffmpeg(['-f', 'lavfi', '-i', 'color=blue:s=64x36:r=30:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', silent])
    const service = makeService()
    const empty = await service.create({ operationId: 'create-fixture', name: '受管剪辑' })
    const base = { editProjectId: empty.id }
    const allow = () => undefined
    const request = { ...base, operationId: 'import-narration', expectedRevision: empty.revision }
    const fingerprint = ['import', sha(await readFile(source)), sha(await readFile(silent))]
    const prepare = vi.fn(async () => ({ add: (await f.assets.importFiles({ files: [source, silent] }))! }))
    const imported = (await service.mutateAssets(request, fingerprint, allow, prepare))!
    expect(imported.project.assets).toHaveLength(2)
    expect(imported.project.sequence.tracks[0]!.clips).toHaveLength(0)
    expect((await service.mutateAssets(request, fingerprint, allow, prepare))?.receipt).toEqual(imported.receipt)
    expect(prepare).toHaveBeenCalledTimes(1)
    const [narration, silentRef] = imported.project.assets!
    expect((await f.assets.resolveForClip(silentRef!)).hasAudio).toBe(false)
    const placed = (await service.apply({ ...base, operationId: 'place-narration', expectedRevision: imported.project.revision, type: 'timeline', edit: {
      kind: 'place', assetId: narration!.id, trackId: empty.sequence.tracks[0]!.id, startMs: 0, mode: 'overwrite',
    } })).project
    await expect(service.mutateAssets({ ...base, operationId: 'refused-remove', expectedRevision: placed.revision }, ['remove', narration!.id], allow,
      async () => ({ remove: narration!.id }))).rejects.toThrow('asset_in_use')
    const removed = (await service.mutateAssets({ ...base, operationId: 'remove-unused', expectedRevision: placed.revision }, ['remove', silentRef!.id], allow,
      async () => ({ remove: silentRef!.id })))!
    expect(removed.project.assets).toEqual([narration])
    const revision = (await service.apply({ ...base, operationId: 'undo-remove', expectedRevision: removed.project.revision, type: 'undo' })).project.revision
    await unlink(source)
    const restarted = makeService()
    expect((await restarted.get(empty.id)).assets).toEqual([narration, silentRef])
    expect(await restarted.getOperation({ ...base, operationId: request.operationId })).toEqual(imported.receipt)
    const outputRoot = resolve('../../output')
    await mkdir(outputRoot, { recursive: true })
    const results = await mkdtemp(join(outputRoot, 's1-edit-project-assets-'))
    const destination = join(results, 'managed-narration.mp4')
    const media = new EditProjectMedia(restarted, join(f.root, 'render'), (_project, identity) => f.assets.resolveOriginal(identity), async () => destination)
    const pin = { ...base, expectedRevision: revision }
    expect(await media.playback(pin)).toEqual({ sources: [{ clipId: placed.sequence.tracks[0]!.clips[0]!.id, url: `hoodmagic-media://workbench/${narration!.id}` }] })
    expect(await media.export({ ...pin, width: 64, height: 36, frameRate: { numerator: 30, denominator: 1 } })).toMatchObject({ cancelled: false, revision })
    const facts = inspectMp4Video(await readFile(destination))
    expect(facts).toMatchObject({ frameCount: 30, durationSeconds: 1, hasAudio: true })
    const { stdout: picture } = await ffmpeg(['-i', destination, '-map', '0:v:0', '-vf', 'select=eq(n\\,15)', '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'])
    const pixel = [...picture.subarray((18 * 64 + 32) * 3, (18 * 64 + 32) * 3 + 3)]
    expect(pixel[0]).toBeGreaterThan(200); expect(pixel[1]).toBeLessThan(30); expect(pixel[2]).toBeLessThan(30)
    const { stdout: pcm } = await ffmpeg(['-i', destination, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'])
    const amplitude = (hz: number) => {
      let real = 0, imaginary = 0
      for (let i = 0; i < 2400; i += 1) {
        const sample = pcm.readInt16LE((12_000 + i) * 2), phase = i * 2 * Math.PI * hz / 48_000
        real += sample * Math.cos(phase); imaginary += sample * Math.sin(phase)
      }
      return Math.hypot(real, imaginary) / 1200
    }
    const tone440 = amplitude(440), tone880 = amplitude(880)
    expect(tone440).toBeGreaterThan(1000)
    expect(tone440).toBeGreaterThan(20 * tone880)
    await writeFile(join(results, 'proof.json'), JSON.stringify({ revision, project: empty.id, source: narration!.id,
      importReceipt: imported.receipt, frameCount: facts.frameCount, durationSeconds: facts.durationSeconds, frame15Center: pixel, tone440, tone880 }, null, 2))
  }, 40_000)

  it('guards removal of a used reference and relinks a missing original only from identical bytes', async () => {
    const f = await fixture()
    const path = await f.makeImage('同名.png', 'red'), original = await readFile(path)
    const [asset] = (await f.assets.importFiles({ files: [path] }))!
    const sequence: EditSequence = { id: 'sequence', revision: 0, tracks: [{ id: 'video-1', kind: 'video', clips: [
      { id: 'clip-a', source: asset!.source, startMs: 0, inMs: 0, outMs: 3000, muted: false },
    ] }] }
    expect(() => f.assets.assertUnused(asset!, sequence)).toThrow('in_use')
    expect(() => f.assets.assertUnused(asset!, { ...sequence, tracks: [] })).not.toThrow()
    const managedPath = (await f.managed.resolve(asset!.id)).filePath
    expect(await readFile(managedPath)).toEqual(original)
    await unlink(managedPath)
    expect(await f.assets.preview(asset!)).toEqual({ assetId: asset!.id, missing: true })
    const wrongBytes = Buffer.from(original); wrongBytes[wrongBytes.length - 1] = wrongBytes[wrongBytes.length - 1]! ^ 1
    await writeFile(path, wrongBytes)
    await expect(f.assets.relink(asset!, { file: path })).rejects.toThrow('identity_mismatch')
    expect(await readdir(join(f.root, 'workbench', 'blobs'))).toEqual([])
    const renamed = join(f.root, 'restored-different-name.bin')
    await writeFile(renamed, original)
    expect(await f.assets.relink(asset!, { file: renamed })).toEqual({ assetId: asset!.id, missing: false, url: `hoodmagic-image://workbench/${asset!.id}` })
    expect(await readFile(managedPath)).toEqual(original)
    expect(await readFile(path)).toEqual(wrongBytes)
    expect(await readdir(join(f.root, 'edit-projects'))).toEqual([])
    // A corrupt existing object is not silently treated as absent or overwritten by the repair route.
    await writeFile(managedPath, wrongBytes)
    await expect(f.assets.preview(asset!)).rejects.toThrow('integrity_failed')
    await expect(f.assets.relink(asset!, { file: renamed })).rejects.toThrow('integrity_failed')
    expect(await readFile(managedPath)).toEqual(wrongBytes)
  }, 20_000)
})

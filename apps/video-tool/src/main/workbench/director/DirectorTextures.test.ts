import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import type { DirectorAssetReference } from '../../../shared/workbench/director'
import { templateServiceTestFixture } from '../templates/templateServiceTestFixture'
import { DirectorTextureService } from './DirectorTextures'
import { freezeDirectorRender } from './DirectorSnapshots'
import { DirectorSceneService } from './DirectorSceneService'
import { DirectorSceneEditingService } from '../../creative/tools/DirectorSceneEditingService'
import { authoritativePreflightProof } from '../../persistence/AuthoritativePreflightRefusal'
import { markAuthoritativePreflightRefusal } from '../../persistence/AuthoritativePreflightRefusal'
import { DirectorInputError } from '../../../shared/workbench/directorValidation'
import { schemaForNativeResult } from '../../creative/tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from '../../creative/tools/CreativeDomainToolContract'

const close: (() => Promise<void>)[] = []
afterEach(async () => { for (const action of close.splice(0).reverse()) await action() })
const damaged = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1FoAAAAASUVORK5CYII=', 'base64')
async function fixture(bytes: Buffer) {
  const f = await templateServiceTestFixture(); close.push(f.close)
  const scene = await f.store.workbench({ type: 'createDirectorScene', input: { operationId: 'create-scene', sceneId: 'scene-texture', content: createDirectorSceneContent('Decode original', randomUUID) } })
  const file = join(f.root, 'texture.png'); await writeFile(file, bytes)
  const { content } = await f.library.managed.importFile(file)
  const [source] = await f.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: content.id }, contentKind: 'image', title: 'Texture', createdAt: content.createdAt, metadata: { availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes }, placements: [{ scope: { kind: 'local' }, folderId: null }] }] } })
  if (!source) throw new Error('The fixture original was not registered')
  const textures = new DirectorTextureService(f.store, f.library.managed, f.library.sources)
  const request = { sceneId: scene.id, entryId: source.entry.id, placementId: source.placements[0]!.id, expectedEntryRevision: source.entry.revision, expectedPlacementRevision: source.placements[0]!.revision }
  return { ...f, scene, file, content, textures, request }
}
describe('director texture full-raster integrity', () => {
  it('freezes entry and placement revisions before any managed import, then produces a native editable image plane and permits human continuation', async () => {
    const bytes = await sharp({ create: { width: 64, height: 32, channels: 4, background: '#2490dc' } }).png().toBuffer(), f = await fixture(bytes)
    const importFile = vi.spyOn(f.library.managed, 'importFile'), scenes = new DirectorSceneService(f.store, () => {}), edits = new DirectorSceneEditingService(scenes, f.textures)
    const request = { ...f.request, operationId: 'add-native-plane', expectedRevision: f.scene.revision }
    await expect(edits.addImagePlane({ ...request, expectedPlacementRevision: request.expectedPlacementRevision + 1 })).rejects.toMatchObject({ code: 'director_texture_selection_changed' })
    await expect(edits.addImagePlane({ ...request, expectedEntryRevision: request.expectedEntryRevision + 1 })).rejects.toMatchObject({ code: 'director_texture_selection_changed' })
    expect(importFile).not.toHaveBeenCalled(); expect(await scenes.get(f.scene.id)).toEqual(f.scene)
    const saved = await edits.addImagePlane(request), plane = saved.content.objects.find(object => object.kind === 'image_plane')!
    expect(saved.revision).toBe(f.scene.revision + 1); expect(plane.textureAssetId).toBe(saved.content.assetReferences[0]!.id)
    expect(plane.scale[0] / plane.scale[1]).toBe(2); expect(Buffer.from((await f.textures.read(saved.content.assetReferences[0]!)).bytes)).toEqual(bytes)
    const human = await scenes.save({ operationId: 'human-continue-plane', sceneId: saved.id, expectedRevision: saved.revision, content: { ...saved.content, title: 'Human continued original', objects: saved.content.objects.map(object => object.id === plane.id ? { ...object, position: [2, 3, 4] } : object) } })
    expect(await scenes.get(saved.id)).toEqual(human)
    expect((await scenes.versions(saved.id)).map(version => version.revision)).toEqual([3, 2, 1])
    validateNativeDomainSchema(schemaForNativeResult('director_list')!,await scenes.list({}))
    validateNativeDomainSchema(schemaForNativeResult('director_versions')!,await scenes.versions(saved.id))
    validateNativeDomainSchema(schemaForNativeResult('director_save')!,human)
  })

  it('keeps failures after retaining an imported original ambiguous even if save throws a trusted preflight error', async () => {
    const bytes = await sharp({ create: { width: 32, height: 16, channels: 4, background: '#2490dc' } }).png().toBuffer(), f = await fixture(bytes)
    const refusal = markAuthoritativePreflightRefusal(new DirectorInputError('director_scene_conflict', 'Changed after importing'), 'director')
    const save = vi.fn(async () => { throw refusal }), edits = new DirectorSceneEditingService({ get: async () => f.scene, save }, f.textures)
    const error = await edits.addImagePlane({ ...f.request, operationId: 'import-before-lost-save', expectedRevision: f.scene.revision }).catch(error => error)
    expect(save).toHaveBeenCalledTimes(1); expect(error).not.toBe(refusal); expect(authoritativePreflightProof(error)).toBeUndefined()
    expect(error.cause).toBe(refusal)
  })
  it('rejects a broken PNG whose dimensions are readable without mutating its original or scene', async () => {
    expect(await sharp(damaged).metadata()).toMatchObject({ width: 1, height: 1 })
    const f = await fixture(damaged)
    await expect(f.textures.import(f.request)).rejects.toMatchObject({ code: 'director_asset_invalid' })
    expect(await readFile(f.file)).toEqual(damaged)
    expect((await f.store.workbench({ type: 'getDirectorScene', input: { sceneId: f.scene.id } }))!.content).toEqual(f.scene.content)
    expect((await f.library.managed.resolve(f.content.id)).content.sha256).toBe(f.content.sha256)
  })
  it('refuses an old frozen snapshot with undecodable texture bytes before rendering', async () => {
    const f = await fixture(damaged)
    const asset: DirectorAssetReference = { id: 'old-texture', name: 'Broken original', contentId: f.content.id, sha256: f.content.sha256, sizeBytes: f.content.sizeBytes, mimeType: 'image/png' }
    const scene = { ...f.scene, content: { ...f.scene.content, assetReferences: [asset] } }
    const snapshot = freezeDirectorRender(scene, { operationId: 'verify-old', sceneId: scene.id, expectedRevision: scene.revision, shotId: scene.content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 })
    await expect(f.textures.verify(snapshot)).rejects.toMatchObject({ code: 'director_asset_invalid' })
    expect(await readFile(f.file)).toEqual(damaged)
  })
  it('retains exact decodable original bytes through selection, frozen verification and render reading', async () => {
    const bytes = await sharp({ create: { width: 32, height: 16, channels: 4, background: { r: 36, g: 142, b: 219, alpha: 1 } } }).png().toBuffer()
    const f = await fixture(bytes), asset = await f.textures.import(f.request)
    const scene = { ...f.scene, content: { ...f.scene.content, assetReferences: [asset] } }
    await f.textures.verify(freezeDirectorRender(scene, { operationId: 'verify-valid', sceneId: scene.id, expectedRevision: scene.revision, shotId: scene.content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 }))
    expect(Buffer.from((await f.textures.read(asset)).bytes)).toEqual(bytes)
    expect(asset.sha256).toBe(f.content.sha256)
  })
})

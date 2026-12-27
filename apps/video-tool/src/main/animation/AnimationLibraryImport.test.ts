import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { AnimationService } from './AnimationService'
import { importAnimationLibraryAsset } from './AnimationLibraryImport'

const cleanup: Array<() => Promise<void>> = []
afterEach(async () => { for (const action of cleanup.splice(0).reverse()) await action() })
async function setup() {
  const parent = resolve('../../tmp/creative-harness/animation-library'); await mkdir(parent, { recursive: true }); const root = await mkdtemp(join(parent, 'run-')), profile = join(root, 'profile'); await mkdir(profile)
  const store = new SqliteGenerationRepository(join(profile, 'generation.sqlite')); cleanup.push(() => store.close())
  let data = createDefaultVideoToolData()
  const forbidden = vi.fn(async () => { throw new Error('No dialog, network, model, renderer or supplier is allowed.') })
  const library = new WorkbenchLibraryService({ dataDirectory: profile, store, readData: async () => data, transactData: async update => { data = update(data) }, listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined, cloud: { uploadFile: forbidden, headObject: forbidden }, dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden }, fetchImpl: forbidden }); cleanup.push(() => library.dispose()); await library.initialize()
  const animation = new AnimationService({ library, persistence: { execute: input => store.workbench({ type: 'animationCall', input }) }, directory: join(profile, 'animation'), assets: { read: forbidden, import: forbidden, publish: forbidden, exportFile: forbidden }, createFrames: forbidden }); cleanup.push(() => animation.dispose())
  const file = join(root, 'registered.png'); await writeFile(file, await sharp({ create: { width: 16, height: 16, channels: 3, background: 'green' } }).png().toBuffer())
  const original = (await library.managed.importFile(file)).content
  const entries = await store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: original.id }, contentKind: original.contentKind, title: original.originalName, createdAt: original.createdAt, metadata: { availability: 'available', mimeType: original.mimeType, sizeBytes: original.sizeBytes }, placements: [{ scope: { kind: 'local' }, folderId: null }] }] } })
  const document = await animation.create({ operationId: 'library-animation', title: 'Editable animation', template: 'product' }), entry = entries[0]!, placement = entry.placements[0]!
  const input = { operationId: 'library-attach', animationId: document.id, expectedRevision: document.revision, entryId: entry.entry.id, placementId: placement.id, expectedEntryRevision: entry.entry.revision, expectedPlacementRevision: placement.revision }
  return { root, profile, store, library, animation, document, original, entry, placement, input, forbidden }
}
describe('animation import of a granted registered original', () => {
  it('imports via the active editor lease without a native picker and rejects a forged selection or unsupported title media', async () => {
    const f=await setup()
    const {operationId,animationId,expectedRevision,...selection}=f.input
    const editorId='animation-library-editor'
    await f.animation.editorLease({animationId,editorId,action:'acquire'})
    const request={operationId,animationId,expectedRevision,selection,editorId}
    await expect(f.animation.importAsset({...request,selection:{...selection,filePath:'wrong.png'} as never})).rejects.toThrow()
    await expect(f.animation.importAsset({...request,selection:{...selection,expectedPlacementRevision:selection.expectedPlacementRevision+1}})).rejects.toThrow()
    await expect(f.animation.importAsset({...request,editorId:'wrong-editor'})).rejects.toThrow()
    expect((await f.animation.importAsset(request)).content.assets[0]?.contentId).toBe(f.original.id)
    await f.animation.editorLease({animationId,editorId,action:'release'})
    const title=await f.animation.create({template:'remotion-title',operationId:'trusted-audio',title:'Audio only'})
    await expect(f.animation.importAsset({operationId:'bad-template',animationId:title.id,expectedRevision:title.revision,selection})).rejects.toThrow()
    expect((await f.animation.get(title.id)).revision).toBe(title.revision)
    expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('saves the real managed identity/version and retains it through the native SQLite source version without dialog or network', async () => {
    const f = await setup(), result = await importAnimationLibraryAsset(f, f.input)
    expect(result.revision).toBe(2); expect(result.content.assets).toHaveLength(1)
    expect(result.content.assets[0]).toMatchObject({ contentId: f.original.id, sha256: f.original.sha256, mimeType: f.original.mimeType })
    const root = await f.store.workbench({ type: 'getManagedRoot', input: { ownerKind: 'project', ownerId: `animation:${f.document.id}:2`, referenceId: result.content.assets[0]!.id } })
    expect(root?.id).toBe(f.original.id)
    const edited = await f.animation.save({ operationId: 'human-after-import', animationId: result.id, expectedRevision: result.revision, content: { ...result.content, title: 'Human edit' } })
    expect(await importAnimationLibraryAsset(f, f.input)).toEqual(result)
    expect((await f.animation.get(result.id)).revision).toBe(edited.revision); expect((await f.animation.get(result.id)).content.title).toBe('Human edit')
    expect(f.forbidden).not.toHaveBeenCalled()
  })
  it('rejects stale entry revisions, unknown paths and modified original bytes before a new animation revision', async () => {
    const f = await setup()
    await expect(importAnimationLibraryAsset(f, { ...f.input, expectedEntryRevision: f.input.expectedEntryRevision + 1 })).rejects.toThrow()
    await expect(importAnimationLibraryAsset(f, { ...f.input, filePath: 'C:/ungranted.png' } as never)).rejects.toThrow('exact current registered')
    const original = await f.library.managed.resolve(f.original.id); await writeFile(original.filePath, Buffer.alloc(f.original.sizeBytes, 1))
    await expect(importAnimationLibraryAsset(f, f.input)).rejects.toThrow('integrity')
    expect((await f.animation.get(f.document.id)).revision).toBe(1); expect(f.forbidden).not.toHaveBeenCalled()
  })
})

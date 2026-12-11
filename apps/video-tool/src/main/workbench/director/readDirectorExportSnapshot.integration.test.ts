import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DirectorExport, DirectorExportRequest } from '../../../shared/workbench/director'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { DirectorExportCoordinator, directorExportOperationId } from './DirectorExportCoordinator'
import { freezeDirectorRender } from './DirectorSnapshots'
import { readDirectorExportSnapshot } from './readDirectorExportSnapshot'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/director-export-readonly')
const boundary = { deterministicNativeMain: 'Passed', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
  details: 'Actual DirectorExportCoordinator admission/render/publication, native SQLite operations and source entries, managed encoded PNG originals, and an independently reopened native store behind a read-only port. Deterministic local Sharp rendering replaces the Chromium/GPU renderer. No runtime initialize, recovery, network, model or supplier is invoked by the snapshot reader.' } as const
async function evidence(name: string, value: unknown) { await mkdir(output, { recursive: true }); await writeFile(join(output, name), JSON.stringify(value, null, 2)) }

async function fixture() {
  const parent = resolve('../../tmp/creative-harness/director-export-readonly'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'native-')), databasePath = join(root, 'generation.sqlite'), store = new SqliteGenerationRepository(databasePath)
  cleanup.push(() => store.close())
  const managed = new ManagedContentStore(root, store)
  let part = 0
  const scene = await store.workbench({ type: 'createDirectorScene', input: { sceneId: 'readonly-director-source', operationId: 'readonly-director-source-create', content: createDirectorSceneContent('Frozen original source', () => `scene-part-${++part}`) } })
  const render = vi.fn(async (snapshot: { width: number; height: number }, directory: string) => {
    const originalPath = join(directory, 'original.png'), thumbnailPath = join(directory, 'thumbnail.png')
    await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 4, background: '#247860' } }).png().toFile(originalPath)
    await sharp(originalPath).resize({ width: 80, height: 80, fit: 'inside' }).png().toFile(thumbnailPath)
    return { originalPath, thumbnailPath }
  })
  const service = new DirectorExportCoordinator({ dataDirectory: root, store, managed, render, verifyTextures: async () => {}, changed: () => {}, libraryChanged: () => {} })
  cleanup.push(() => service.dispose())
  const request: DirectorExportRequest = { operationId: 'readonly-completed-export', sceneId: scene.id, expectedRevision: scene.revision, shotId: scene.content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 }
  const produce = async (operationId: string) => {
    const accepted = await service.start({ ...request, operationId })
    let result!: DirectorExport
    await vi.waitFor(async () => { result = await service.get(accepted.id); expect(result.state).toBe('completed') }, { timeout: 10000, interval: 20 })
    return result
  }
  const completed = await produce(request.operationId)
  return { root, databasePath, store, service, scene, request, render, completed, produce }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function run(name: string, action: (f: Fixture) => Promise<void>) {
  const f = await fixture()
  try { await action(f) } catch (error) { await evidence(`${name}-failure-${Date.now()}.json`, { status: 'Failed', boundary, error: String(error), stack: error instanceof Error ? error.stack : undefined, profileDirectory: f.root, nativeOperations: await f.store.workbench({ type: 'listOperations', input: { kinds: ['director_render'], limit: 500 } }) }); throw error }
}

describe('Main native persisted Director export snapshots without runtime recovery', () => {
  it('cold-reads a real completed publication without changing an unrelated admitted pending export or calling any mutation', async () => run('cold-read', async f => {
    await f.service.dispose()
    const request = { ...f.request, operationId: 'unrelated-admitted-pending-export' }, snapshot = freezeDirectorRender(f.scene, request), id = directorExportOperationId(request.operationId)
    const { entryId: _entryId, contentId: _contentId, previewUrl: _previewUrl, thumbnailUrl: _thumbnailUrl, videoSha256: _videoSha256, ...nativeBase } = f.completed
    const now = new Date().toISOString(), pending = await f.store.workbench({ type: 'beginOperation', input: { id, kind: 'director_render', fingerprint: workbenchFingerprint({ request, snapshot, retryOf: null }), state: 'rendering', privateData: { version: 1, request, snapshot }, publicResult: { ...nativeBase, id, state: 'rendering', revision: 1, createdAt: now, updatedAt: now, completedFrames: 0 } } })
    const before = await f.store.workbench({ type: 'listOperations', input: { kinds: ['director_render'], limit: 500 } }), cold = new SqliteGenerationRepository(f.databasePath), calls: string[] = []
    try {
      const readOnly: WorkbenchStorePort = { async workbench(request) { expect(['getOperation', 'getDirectorOutput', 'getEntry']).toContain(request.type); calls.push(request.type); return cold.workbench(request) } }
      const read = await readDirectorExportSnapshot(readOnly, f.completed.id), pendingRead = await readDirectorExportSnapshot(readOnly, id)
      expect(read.export).toEqual(f.completed); expect(read.snapshot).toEqual(snapshot); expect(read.output?.exportId).toBe(f.completed.id)
      expect(pendingRead.export).toMatchObject({ id, state: 'rendering', revision: 1, completedFrames: 0 }); expect(pendingRead.output).toBeUndefined()
      expect(await cold.workbench({ type: 'getOperation', input: { id } })).toEqual(pending)
      expect(await cold.workbench({ type: 'listOperations', input: { kinds: ['director_render'], limit: 500 } })).toEqual(before)
      expect(f.render).toHaveBeenCalledOnce()
      await evidence('cold-read.json', { status: 'Passed', boundary, profileDirectory: f.root, read, pendingRead, pendingUnchanged: pending, nativeCalls: calls, noReadMutation: true })
    } finally { await cold.close() }
  }), 30000)

  it('keeps a publication with a lost acknowledgement pending under its exact native identity without recovering or promoting it', async () => run('pending-publication', async f => {
    await f.service.dispose()
    const original = (await f.store.workbench({ type: 'getOperation', input: { id: f.completed.id } }))!
    const pending = await f.store.workbench({ type: 'updateOperation', input: { id: original.id, expectedRevision: original.revision, state: 'publishing', privateData: original.privateData, publicResult: { ...(original.publicResult as DirectorExport), state: 'publishing' } } })
    const read = await readDirectorExportSnapshot(f.store, pending.id)
    expect(read.export).toMatchObject({ id: pending.id, state: 'publishing', revision: pending.revision, contentId: f.completed.contentId }); expect(read.output?.exportId).toBe(pending.id)
    expect(await f.store.workbench({ type: 'getOperation', input: { id: pending.id } })).toEqual(pending); expect(f.render).toHaveBeenCalledOnce()
    await evidence('pending-publication.json', { status: 'Passed', boundary, profileDirectory: f.root, read, pendingUnchanged: pending, noStatePromotionOrRecovery: true })
  }), 30000)

  it('preserves separate native export identities for equal pixels and refuses another source entry or changed frozen version', async () => run('same-bytes-and-version', async f => {
    const second = await f.produce('same-pixels-distinct-native-export')
    await f.service.dispose()
    const firstRead = await readDirectorExportSnapshot(f.store, f.completed.id), secondRead = await readDirectorExportSnapshot(f.store, second.id)
    expect(firstRead.export.contentId).toBe(secondRead.export.contentId); expect(firstRead.export.entryId).not.toBe(secondRead.export.entryId); expect(firstRead.export.id).not.toBe(secondRead.export.id)
    const original = (await f.store.workbench({ type: 'getOperation', input: { id: f.completed.id } }))!
    const wrongEntry = await f.store.workbench({ type: 'updateOperation', input: { id: original.id, expectedRevision: original.revision, state: original.state, privateData: original.privateData, publicResult: { ...(original.publicResult as DirectorExport), entryId: second.entryId } } })
    await expect(readDirectorExportSnapshot(f.store, original.id)).rejects.toMatchObject({ code: 'director_export_record_invalid' })
    expect(await f.store.workbench({ type: 'getOperation', input: { id: original.id } })).toEqual(wrongEntry)
    const badVersion = await f.store.workbench({ type: 'updateOperation', input: { id: original.id, expectedRevision: wrongEntry.revision, state: original.state, privateData: { ...(original.privateData as Record<string, unknown>), version: 2 }, publicResult: original.publicResult } })
    await expect(readDirectorExportSnapshot(f.store, original.id)).rejects.toMatchObject({ code: 'director_export_record_invalid' })
    expect(await f.store.workbench({ type: 'getOperation', input: { id: original.id } })).toEqual(badVersion); expect(f.render).toHaveBeenCalledTimes(2)
    await evidence('same-bytes-and-version.json', { status: 'Passed', boundary, profileDirectory: f.root, firstRead, secondRead, foreignEntryRefused: true, changedVersionRefused: true, rejectedReadsUnchanged: true })
  }), 30000)
})

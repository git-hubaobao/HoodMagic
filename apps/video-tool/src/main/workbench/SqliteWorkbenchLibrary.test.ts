import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LibraryScope } from '../../shared/workbench/libraryContracts'
import { parseLibraryListQuery } from '../../shared/workbench/libraryValidation'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import type { WorkbenchSourceProjection, WorkbenchStorePort } from './WorkbenchStoreContracts'

const roots: string[] = []
const stores: SqliteGenerationRepository[] = []
afterEach(async () => { await Promise.all(stores.splice(0).map((store) => store.close())); await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))) })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-workbench-sqlite-')); roots.push(root)
  const path = join(root, 'generation.sqlite')
  const store = new SqliteGenerationRepository(path); stores.push(store)
  return { root, path, store }
}
const local: LibraryScope = { kind: 'local' }
const cloud: LibraryScope = { kind: 'cloud', connectionId: 'cloud-A' }
const source = (id: string, overrides: Partial<WorkbenchSourceProjection> = {}): WorkbenchSourceProjection => ({
  source: { kind: 'legacy_asset', assetId: id }, contentKind: 'image', title: `Image ${id}`, createdAt: '2026-09-30T00:00:00.000Z', metadata: { availability: 'available', previewUrl: `hoodmagic-image://artifact/${id}`, mimeType: 'image/png' }, placements: [{ scope: local }], ...overrides,
})
const createFolder = async (store: WorkbenchStorePort, name: string, parentId: string | null = null, scope: LibraryScope = local) => {
  const result = await store.workbench({ type: 'mutate', input: { type: 'create_folder', operationId: crypto.randomUUID(), scope, parentId, name } })
  return result.folderId!
}

describe('workbench library in the existing generation database', () => {
  it('persists portrait classification independently of content kind, paginates and preserves a user removal across migration replay', async () => {
    const { store, path } = await fixture()
    const sources = [source('portrait-a', { legacyPortrait: true }), source('portrait-b', { legacyPortrait: true, contentKind: 'video' }), source('ordinary')]
    const first = await store.workbench({ type: 'syncSources', input: { sources } })
    const portrait = await store.workbench({ type: 'list', input: { scope: local, collection: 'portrait', limit: 1 } })
    expect(portrait.total).toBe(2); expect(portrait.items).toHaveLength(1); expect(portrait.nextCursor).toBeTruthy()
    const second = await store.workbench({ type: 'list', input: { scope: local, collection: 'portrait', limit: 1, cursor: portrait.nextCursor! } })
    expect(second.items[0]!.entry.id).not.toBe(portrait.items[0]!.entry.id)
    expect((await store.workbench({ type: 'list', input: { scope: local, collection: 'portrait', category: 'video', search: 'portrait-b' } })).total).toBe(1)
    const entry = first[0]!.entry
    const remove = { type: 'set_entry_category' as const, operationId: 'remove-portrait', entryId: entry.id, expectedRevision: entry.revision, category: 'portrait' as const, included: false }
    await store.workbench({ type: 'mutate', input: remove }); await store.workbench({ type: 'mutate', input: remove })
    await store.workbench({ type: 'syncSources', input: { sources } })
    expect((await store.workbench({ type: 'list', input: { scope: local, collection: 'portrait' } })).total).toBe(1)
    expect((await store.workbench({ type: 'list', input: { scope: local } })).total).toBe(3)
    await store.close(); stores.splice(stores.indexOf(store), 1)
    const reopened = new SqliteGenerationRepository(path); stores.push(reopened)
    expect((await reopened.workbench({ type: 'list', input: { scope: local, collection: 'portrait' } })).total).toBe(1)
    const ordinary = (await reopened.workbench({ type: 'getEntry', input: { entryId: first[2]!.entry.id } }))!
    await reopened.workbench({ type: 'mutate', input: { type: 'set_entry_category', operationId: 'classify-existing', entryId: ordinary.entry.id, expectedRevision: ordinary.entry.revision, category: 'portrait', included: true } })
    expect((await reopened.workbench({ type: 'list', input: { scope: local, collection: 'portrait' } })).total).toBe(2)
    await expect(reopened.workbench({ type: 'mutate', input: { ...remove, operationId: 'stale-revision' } })).rejects.toMatchObject({ code: 'library_revision_conflict' })
  })
  it('treats folder position as an insertion rank and persists a contiguous sibling order', async () => {
    const { store } = await fixture()
    const a = await createFolder(store, 'A'), b = await createFolder(store, 'B'), c = await createFolder(store, 'C')
    const initial = (await store.workbench({ type: 'list', input: { scope: local } })).folders
    expect(initial.map((folder) => folder.position)).toEqual([0, 1, 2])
    const move = { type: 'move_folder' as const, operationId: 'move-C-first', folderId: c, expectedRevision: 1, parentId: null, position: 0 }
    await store.workbench({ type: 'mutate', input: move })
    const reordered = (await store.workbench({ type: 'list', input: { scope: local } })).folders
    expect(reordered.map((folder) => folder.id)).toEqual([c, a, b])
    expect(reordered.map((folder) => folder.position)).toEqual([0, 1, 2])
    await store.workbench({ type: 'mutate', input: move })
    expect((await store.workbench({ type: 'list', input: { scope: local } })).folders).toEqual(reordered)
    const currentA = reordered.find((folder) => folder.id === a)!
    await store.workbench({ type: 'mutate', input: { type: 'move_folder', operationId: 'move-A-child', folderId: a, expectedRevision: currentA.revision, parentId: b, position: 0 } })
    const final = (await store.workbench({ type: 'list', input: { scope: local } })).folders
    expect(final.filter((folder) => folder.parentId === null).map((folder) => [folder.id, folder.position])).toEqual([[c, 0], [b, 1]])
    expect(final.find((folder) => folder.id === a)).toMatchObject({ parentId: b, position: 0 })
  })

  it('backfills idempotently and retains edited names, folder placements and recycle-bin state', async () => {
    const { store } = await fixture()
    const projection = source('existing-image')
    const [first] = await store.workbench({ type: 'syncSources', input: { sources: [projection] } })
    expect(first).toBeDefined()
    const folderId = await createFolder(store, 'My folder')
    const placement = first!.placements[0]!
    await store.workbench({ type: 'mutate', input: { type: 'rename_entry', operationId: 'rename', entryId: first!.entry.id, expectedRevision: first!.entry.revision, title: 'My custom name' } })
    await store.workbench({ type: 'mutate', input: { type: 'move_placements', operationId: 'move', placementIds: [placement.id], expectedRevisions: [placement.revision], folderId } })
    const moved = await store.workbench({ type: 'getEntry', input: { entryId: first!.entry.id } })
    await store.workbench({ type: 'mutate', input: { type: 'trash_placements', operationId: 'trash', placementIds: [placement.id], expectedRevisions: [moved!.placements[0]!.revision] } })
    const [synced] = await store.workbench({ type: 'syncSources', input: { sources: [projection] } })
    expect(synced!.entry.id).toBe(first!.entry.id)
    expect(synced!.entry.title).toBe('My custom name')
    expect(synced!.placements[0]).toMatchObject({ folderId, deletedAt: expect.any(String) })
    expect((await store.workbench({ type: 'list', input: { scope: local } })).total).toBe(0)
    expect((await store.workbench({ type: 'list', input: { scope: local, trash: true } })).total).toBe(1)
  })

  it('creates independent local/cloud placements without changing the cloud object on rename/move', async () => {
    const { store } = await fixture()
    const cloudObject = { connectionId: 'cloud-A', vendor: 'aliyun-oss', bucket: 'bucket', key: 'immutable/key.png', publicUrl: 'https://public.example/key.png', contentHash: 'a'.repeat(64) }
    const [item] = await store.workbench({ type: 'syncSources', input: { sources: [source('shared', { placements: [{ scope: local }, { scope: cloud, cloudObject }] })] } })
    const folderId = await createFolder(store, 'Cloud folder', null, cloud)
    const placement = item!.placements.find((value) => value.scope.kind === 'cloud')!
    await store.workbench({ type: 'mutate', input: { type: 'move_placements', operationId: 'cloud-move', placementIds: [placement.id], expectedRevisions: [placement.revision], folderId } })
    const saved = await store.workbench({ type: 'getEntry', input: { entryId: item!.entry.id } })
    expect(saved!.placements.find((value) => value.scope.kind === 'cloud')!.cloudObject).toEqual(cloudObject)
    expect(saved!.placements.find((value) => value.scope.kind === 'local')!.folderId).toBeNull()
    await expect(store.workbench({ type: 'mutate', input: { type: 'move_placements', operationId: 'cross-connection', placementIds: [item!.placements.find((value) => value.scope.kind === 'local')!.id], expectedRevisions: [1], folderId } })).rejects.toThrow('same library connection')
  })

  it('prevents folder cycles and previews descendant impact before an atomic delete', async () => {
    const { store } = await fixture()
    const parent = await createFolder(store, 'Parent')
    const child = await createFolder(store, 'Child', parent)
    await expect(store.workbench({ type: 'mutate', input: { type: 'move_folder', operationId: 'cycle', folderId: parent, expectedRevision: 1, parentId: child, position: 0 } })).rejects.toThrow('descendant')
    await store.workbench({ type: 'syncSources', input: { sources: [source('nested', { placements: [{ scope: local, folderId: child }] })] } })
    const impact = await store.workbench({ type: 'folderImpact', input: { folderId: parent } })
    expect(impact).toMatchObject({ childFolderCount: 1, placementCount: 1, activePlacementCount: 1 })
    await expect(store.workbench({ type: 'mutate', input: { type: 'delete_folder', operationId: 'wrong-impact', folderId: parent, expectedRevision: 1, mode: 'trash_contents', confirmedPlacementCount: 0, expectedImpactFingerprint: impact.fingerprint } })).rejects.toThrow('updated deletion summary')
    await store.workbench({ type: 'mutate', input: { type: 'delete_folder', operationId: 'confirmed-delete', folderId: parent, expectedRevision: 1, mode: 'trash_contents', confirmedPlacementCount: 1, expectedImpactFingerprint: impact.fingerprint } })
    const page = await store.workbench({ type: 'list', input: { scope: local, trash: true } })
    expect(page.folders).toEqual([])
    expect(page.items[0]!.placement.folderId).toBeNull()
  })

  it('rejects a deletion preview when one item was replaced by another while the count stayed unchanged', async () => {
    const { store } = await fixture()
    const folderId = await createFolder(store, 'Selection under review')
    const [first] = await store.workbench({ type: 'syncSources', input: { sources: [source('old', { placements: [{ scope: local, folderId }] })] } })
    const reviewed = await store.workbench({ type: 'folderImpact', input: { folderId } })
    await store.workbench({ type: 'mutate', input: { type: 'move_placements', operationId: 'remove-old-from-folder', placementIds: [first!.placements[0]!.id], expectedRevisions: [1], folderId: null } })
    await store.workbench({ type: 'syncSources', input: { sources: [source('new', { placements: [{ scope: local, folderId }] })] } })
    const updated = await store.workbench({ type: 'folderImpact', input: { folderId } })
    expect(updated.placementCount).toBe(reviewed.placementCount)
    expect(updated.revision).toBe(reviewed.revision)
    expect(updated.fingerprint).not.toBe(reviewed.fingerprint)
    await expect(store.workbench({ type: 'mutate', input: { type: 'delete_folder', operationId: 'delete-reviewed-folder', folderId, expectedRevision: reviewed.revision, mode: 'trash_contents', confirmedPlacementCount: reviewed.placementCount, expectedImpactFingerprint: reviewed.fingerprint } })).rejects.toMatchObject({ code: 'folder_impact_changed' })
    expect((await store.workbench({ type: 'list', input: { scope: local } })).total).toBe(2)
    expect((await store.workbench({ type: 'list', input: { scope: local, trash: true } })).total).toBe(0)
  })

  it('rejects a stale deletion preview after adding an empty nested folder', async () => {
    const { store } = await fixture()
    const folderId = await createFolder(store, 'Parent')
    const impact = await store.workbench({ type: 'folderImpact', input: { folderId } })
    await createFolder(store, 'New child', folderId)
    await expect(store.workbench({ type: 'mutate', input: { type: 'delete_folder', operationId: 'delete-with-new-child', folderId, expectedRevision: impact.revision, mode: 'move_to_root', confirmedPlacementCount: 0, expectedImpactFingerprint: impact.fingerprint } })).rejects.toMatchObject({ code: 'folder_impact_changed' })
    expect((await store.workbench({ type: 'list', input: { scope: local } })).folders).toHaveLength(2)
  })

  it('persists idempotent operation receipts across a new repository and rejects changed input', async () => {
    const f = await fixture()
    const input = { type: 'create_folder' as const, operationId: 'same-action', scope: local, parentId: null, name: 'Original' }
    const result = await f.store.workbench({ type: 'mutate', input })
    await f.store.close(); stores.splice(stores.indexOf(f.store), 1)
    const reopened = new SqliteGenerationRepository(f.path); stores.push(reopened)
    expect(await reopened.workbench({ type: 'mutate', input })).toEqual(result)
    await expect(reopened.workbench({ type: 'mutate', input: { ...input, name: 'Different' } })).rejects.toThrow('different input')
    expect((await reopened.workbench({ type: 'list', input: { scope: local } })).folders).toHaveLength(1)
  })

  it('retains legacy Other queries and pages without double-counting or query cursor reuse', async () => {
    const { store } = await fixture()
    await store.workbench({ type: 'syncSources', input: { sources: Array.from({ length: 9 }, (_, i) => source(`item-${i}`, { contentKind: i % 2 === 0 ? 'audio' : 'file', title: `Sample ${i}`, metadata: { availability: 'available' } })) } })
    const first = await store.workbench({ type: 'list', input: { scope: local, category: 'other', limit: 3 } })
    const second = await store.workbench({ type: 'list', input: { scope: local, category: 'other', limit: 3, cursor: first.nextCursor! } })
    expect(first.total).toBe(9)
    expect(new Set([...first.items, ...second.items].map((item) => item.entry.id)).size).toBe(6)
    await expect(store.workbench({ type: 'list', input: { scope: cloud, category: 'other', limit: 3, cursor: first.nextCursor! } })).rejects.toThrow('Refresh')
    expect((await store.workbench({ type: 'list', input: { scope: local, search: "%' OR 1=1 --" } })).total).toBe(0)
  })

  it.each([local, cloud])('queries audio alone without losing files, folders or cursor ownership in $kind', async (scope) => {
    const { store } = await fixture()
    const folderId = await createFolder(store, 'Sound collection', null, scope)
    await store.workbench({ type: 'syncSources', input: { sources: ['audio', 'file', 'audio', 'image', 'audio', 'file'].map((contentKind, index) => source(`${scope.kind}-audio-query-${index}`, {
      contentKind: contentKind as WorkbenchSourceProjection['contentKind'], title: `Clip ${index}`, placements: [{ scope, folderId }],
    })) } })
    const query = parseLibraryListQuery({ scope, category: 'audio', folderId, search: 'Clip', limit: 2 })
    const first = await store.workbench({ type: 'list', input: query })
    const second = await store.workbench({ type: 'list', input: { ...query, cursor: first.nextCursor! } })
    expect(first.total).toBe(3)
    expect([...first.items, ...second.items].map((row) => row.entry.contentKind)).toEqual(['audio', 'audio', 'audio'])
    expect(new Set([...first.items, ...second.items].map((row) => row.entry.id)).size).toBe(3)
    expect(first.items.every((row) => row.placement.folderId === folderId)).toBe(true)
    expect((await store.workbench({ type: 'list', input: { ...query, category: 'all' } })).total).toBe(6)
    expect((await store.workbench({ type: 'list', input: { ...query, category: 'other' } })).total).toBe(5)
    await expect(store.workbench({ type: 'list', input: { ...query, category: 'other', cursor: first.nextCursor! } })).rejects.toThrow('Refresh')
    expect((await store.workbench({ type: 'list', input: { ...query, search: 'unmatched audio' } })).total).toBe(0)
  })

  it('rolls back an entire batch when one placement revision is stale', async () => {
    const { store } = await fixture()
    const sources = await store.workbench({ type: 'syncSources', input: { sources: [source('A'), source('B')] } })
    await expect(store.workbench({ type: 'mutate', input: { type: 'trash_placements', operationId: 'mixed-stale', placementIds: sources.map((entry) => entry.placements[0]!.id), expectedRevisions: [1, 999] } })).rejects.toThrow('changed')
    expect((await store.workbench({ type: 'list', input: { scope: local } })).total).toBe(2)
  })

  it('retains managed content for trashed placements and scopes public-upload consent to the endpoint', async () => {
    const { store } = await fixture()
    const hash = 'b'.repeat(64)
    await store.workbench({ type: 'putManagedContent', input: { content: { id: 'file', sha256: hash, relativePath: `blobs/${hash}.bin`, mimeType: 'application/octet-stream', sizeBytes: 3, contentKind: 'file', originalName: 'file.bin', createdAt: '2026-09-30T00:00:00.000Z' } } })
    const [entry] = await store.workbench({ type: 'syncSources', input: { sources: [source('managed', { source: { kind: 'managed_file', fileId: 'file' }, contentKind: 'file', metadata: { availability: 'available' } })] } })
    await store.workbench({ type: 'mutate', input: { type: 'trash_placements', operationId: 'trash-file', placementIds: [entry!.placements[0]!.id], expectedRevisions: [1] } })
    expect(await store.workbench({ type: 'listManagedRoots', input: {} })).toHaveLength(1)
    expect(await store.workbench({ type: 'publicUploadConsent', input: { connectionId: 'cloud', endpointFingerprint: 'a'.repeat(64), accept: true } })).toBe(true)
    expect(await store.workbench({ type: 'publicUploadConsent', input: { connectionId: 'cloud', endpointFingerprint: 'b'.repeat(64) } })).toBe(false)
  })

  it('durably advances operation journals with CAS and rejects conflicting duplicate submissions', async () => {
    const { store } = await fixture()
    const input = { id: 'import-operation', kind: 'library_import' as const, fingerprint: 'a'.repeat(64), state: 'prepared', privateData: { authorizedSource: 'fixture-only' }, publicResult: { count: 0 } }
    const operation = await store.workbench({ type: 'beginOperation', input })
    expect(await store.workbench({ type: 'beginOperation', input })).toEqual(operation)
    const next = await store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state: 'publishing', privateData: {}, publicResult: { count: 1 } } })
    expect(next.revision).toBe(2)
    await expect(store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: 1, state: 'completed', privateData: {}, publicResult: {} } })).rejects.toThrow('changed')
    await expect(store.workbench({ type: 'beginOperation', input: { ...input, fingerprint: 'b'.repeat(64) } })).rejects.toThrow('different input')
  })
})

it('preserves entry identity, checks the captured revision, and rejects unrelated relinks',async()=>{
  const {root,store}=await fixture()
  const {ManagedContentStore}=await import('./library/ManagedContentStore')
  const managed=new ManagedContentStore(root,store)
  const original=await managed.importText('one','original','plain')
  const next=await managed.importText('two','replacement','plain')
  const [saved]=await store.workbench({type:'syncSources',input:{sources:[{
    source:{kind:'managed_file',fileId:original.id},title:'example',createdAt:original.createdAt,contentKind:'text',
    placements:[{scope:local}],metadata:{availability:'available'}
  }]}})
  const input={entryId:saved!.entry.id,placementId:saved!.placements[0]!.id}
  const usage=await store.workbench({type:'libraryUsage',input})
  expect(usage.writable).toBe(true)
  const change=(action:'replace'|'relink')=>store.workbench({type:'changeLibraryOriginal',input:{
    contentId:next.id,request:{...usage.selection,action,fingerprint:usage.fingerprint}
  }})
  await expect(change('relink')).rejects.toThrow()
  await change('replace')
  await expect(change('replace')).rejects.toThrow()
  const current=await store.workbench({type:'getEntry',input:{entryId:input.entryId}})
  expect(current?.entry.source).toEqual({kind:'managed_file',fileId:next.id})
  expect(current?.placements[0]?.id).toBe(input.placementId)
  expect(current?.entry.revision).toBe(saved!.entry.revision+1)
  expect((await managed.resolve(original.id)).content.sha256).toBe(original.sha256)
})

it('relinks a missing managed file only with matching bytes', async()=>{
  const {root,store}=await fixture()
  const {ManagedContentStore}=await import('./library/ManagedContentStore')
  const {writeFile,rename}=await import('node:fs/promises')
  const managed=new ManagedContentStore(root,store)
  const content=await managed.importText('Recover','same content','plain')
  const {filePath}=await managed.resolve(content.id)
  const moved=join(root,'moved.txt'),wrong=join(root,'wrong.txt')
  await rename(filePath,moved)
  await writeFile(wrong,'different')
  await expect(managed.resolve(content.id)).rejects.toThrow()
  await expect(managed.importFile(wrong,{expectedId:content.id})).rejects.toThrow()
  await managed.importFile(moved,{expectedId:content.id})
  expect((await managed.resolve(content.id)).content.sha256).toEqual(content.sha256)
})

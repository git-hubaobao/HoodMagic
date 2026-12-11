import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import type { LibraryEntry, LibraryFolderImpact, LibraryMutationReceipt, LibraryPage } from '../../../shared/workbench/libraryContracts'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { nativeAssetToolInputSchemas, validateNativeAssetToolInput } from './NativeAssetToolContract'
import { validateNativeDomainSchema } from './CreativeDomainToolContract'
import { schemaForNativeResult } from './NativeToolResultSchemas'

// Real production Main ports/authority/journals, native SQLite catalog and disk
// originals. No fabricated list responses, model calls, paid providers or App UI.
const cleanup: (() => Promise<unknown>)[] = []
const proofs: Record<string, unknown>[] = []
const output = resolve(process.env.HOODMAGIC_LIBRARY_LIFECYCLE_EVIDENCE_DIR ?? '../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/library-lifecycle-read')
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  await mkdir(output, { recursive: true })
  await writeFile(join(output, 'report.json'), JSON.stringify({ status: proofs.length === 3 ? 'Passed' : 'Failed',
    evidenceClass: 'Actual production Main business ports, Main object authorization/journals, existing native SQLite Library query/impact/mutation services and real managed text bytes. No model/provider/packaged UI execution.',
    deterministicNativeMain: proofs.length === 3 ? 'Passed' : 'Failed', realModelAutonomousPlanning: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun', proofs,
  }, null, 2))
})
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const local = { kind: 'local' } as const

async function fixture() {
  const f = await templateServiceTestFixture(); cleanup.push(() => f.close({ preserveFiles: true }))
  const projects = new CreativeProjectService(f.store, f.data)
  const core = { readVideoToolData: () => f.data.read(), getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText: new ChatTextService({ store: f.store, chatExists: async () => false }) })
  const harness = new CreativeHarnessService({ projects, ports, directory: join(f.root, 'creative-lifecycle'), animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions-lifecycle'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  cleanup.push(() => harness.close())
  const created = await projects.createProject({ operationId: 'library-lifecycle-project', title: 'Library lifecycle query', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const scope = (operationId: string): CreativeToolScope => ({ ...created, operationId })
  const execute = (tool: string, args: unknown, operationId: string) => harness.business.execute(tool, args, scope(operationId))
  const folder = async (name: string, parentId: string | null = null) => (await execute('library_mutate', { type: 'create_folder', scope: local, parentId, name }, 'folder-' + name)).result as LibraryMutationReceipt
  const text = async (name: string, folderId: string | null) => (await execute('library_text', { title: name, content: 'Actual managed original ' + name + ' 原文。', format: 'plain', folderId }, 'text-' + name)).result as LibraryEntry
  const search = async (query: Record<string, unknown>, operationId: string) => (await execute('library_search', { scope: local, ...query }, operationId)).result as LibraryPage
  return { f, projects, ports, harness, created, scope, execute, folder, text, search }
}

describe('native Library recycle query and folder deletion-impact discovery', () => {
  it('queries and paginates actual recycled placements, then restores the exact current placement without destroying the managed original', async () => {
    const a = await fixture(), folder = await a.folder('Recycle'), folderId = folder.folderId!
    const entries = await Promise.all(['A', 'B', 'C'].map(name => a.text('Recycle-' + name, folderId)))
    const initial = await a.search({ folderId, limit: 100 }, 'initial-active')
    expect(initial.items).toHaveLength(3)
    const selected = initial.items.filter(row => row.entry.id !== entries[1]!.id)
    const original = await a.f.library.sources.resolveLocal(selected[0]!.entry)
    if (!('filePath' in original)) throw new Error('The actual managed text source must resolve to disk bytes.')
    const originalBefore = sha(await readFile(original.filePath))
    await a.execute('library_mutate', { type: 'trash_placements', placementIds: selected.map(row => row.placement.id), expectedRevisions: selected.map(row => row.placement.revision) }, 'trash-exact-placements')
    const normal = await a.search({ folderId, limit: 1 }, 'remaining-active')
    expect(normal.total).toBe(1); expect(normal.items[0]!.entry.id).toBe(entries[1]!.id)
    const first = await a.search({ folderId, trash: true, limit: 1 }, 'recycle-page-1')
    expect(first.total).toBe(2); expect(first.items).toHaveLength(1); expect(first.nextCursor).toBeTruthy()
    const second = await a.search({ folderId, trash: true, limit: 1, cursor: first.nextCursor }, 'recycle-page-2')
    expect(second.items).toHaveLength(1); expect(second.nextCursor).toBeUndefined()
    const recycled = [...first.items, ...second.items]
    expect(new Set(recycled.map(row => row.placement.id))).toEqual(new Set(selected.map(row => row.placement.id)))
    for (const row of recycled) {
      expect(row.placement.deletedAt).toBeTruthy(); expect(row.placement.revision).toBeGreaterThan(selected.find(item => item.placement.id === row.placement.id)!.placement.revision)
      expect(row.entry.id).toBe(row.placement.entryId)
      expect(row.entry.revision).toBe(selected.find(item => item.entry.id === row.entry.id)!.entry.revision)
    }
    await expect(a.search({ folderId, trash: false, limit: 1, cursor: first.nextCursor }, 'wrong-recycle-filter-cursor')).rejects.toMatchObject({ code: 'library_page_changed' })
    const restore = recycled[0]!
    await a.execute('library_mutate', { type: 'restore_placements', placementIds: [restore.placement.id], expectedRevisions: [restore.placement.revision] }, 'restore-discovered-placement')
    expect((await a.search({ folderId, trash: true, limit: 100 }, 'recycle-after-restore')).items.map(row => row.placement.id)).toEqual([recycled[1]!.placement.id])
    expect((await a.search({ folderId, limit: 100 }, 'active-after-restore')).items.map(row => row.entry.id)).toContain(restore.entry.id)
    expect(sha(await readFile(original.filePath))).toBe(originalBefore)
    expect((await a.f.library.sources.requireEntry(selected[0]!.entry.id)).entry.id).toBe(selected[0]!.entry.id)
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'real-recycle-query-pagination-and-restore', first, second, restoredPlacementId: restore.placement.id, originalSha256Before: originalBefore, originalSha256After: sha(await readFile(original.filePath)), providerRequests: 0 })
  })

  it('discovers current native impact, rejects an outdated fingerprint, then deletes the exact subtree into recycle while preserving original bytes', async () => {
    const a = await fixture(), parent = await a.folder('Impact'), child = await a.folder('Impact-child', parent.folderId!), entry = await a.text('Impact-text', child.folderId!)
    const current = (await a.search({ folderId: child.folderId!, limit: 100 }, 'impact-source')).items.find(row => row.entry.id === entry.id)!
    const original = await a.f.library.sources.resolveLocal(current.entry)
    if (!('filePath' in original)) throw new Error('The actual managed text source must resolve to disk bytes.')
    const originalBytes = await readFile(original.filePath), originalBefore = sha(originalBytes)
    await a.execute('library_mutate', { type: 'trash_placements', placementIds: [current.placement.id], expectedRevisions: [current.placement.revision] }, 'impact-trash')
    const linksBefore = await a.projects.list('link', a.created.projectId)
    const native = await a.f.library.folderImpact(parent.folderId!)
    const read = await a.execute('library_folder_impact', { folderId: parent.folderId! }, 'read-current-impact')
    const impact = read.result as LibraryFolderImpact
    expect(impact).toEqual(native)
    expect(impact).toMatchObject({ folderId: parent.folderId, childFolderCount: 1, placementCount: 1, activePlacementCount: 0, revision: expect.any(Number), fingerprint: expect.stringMatching(/^[a-f0-9]{64}$/u) })
    expect(read).toMatchObject({ phase: 'completed', effect: 'none', execution: 'succeeded', artifacts: [] })
    expect(read.targets).toEqual(expect.arrayContaining([{ kind: 'library_folder', id: parent.folderId, revision: impact.revision }, { kind: 'library_folder', id: child.folderId, revision: expect.any(Number) }]))
    validateNativeDomainSchema(schemaForNativeResult('library_folder_impact')!, impact)
    expect(await a.projects.list('link', a.created.projectId)).toEqual(linksBefore)
    const recycled = (await a.search({ folderId: child.folderId!, trash: true, limit: 100 }, 'impact-recycled-selection')).items[0]!
    await a.execute('library_mutate', { type: 'restore_placements', placementIds: [recycled.placement.id], expectedRevisions: [recycled.placement.revision] }, 'impact-restore')
    const changed = (await a.execute('library_folder_impact', { folderId: parent.folderId! }, 'read-changed-impact')).result as LibraryFolderImpact
    expect(changed.activePlacementCount).toBe(1); expect(changed.fingerprint).not.toBe(impact.fingerprint)
    await expect(a.execute('library_mutate', { type: 'delete_folder', folderId: parent.folderId!, expectedRevision: impact.revision, mode: 'trash_contents', confirmedPlacementCount: impact.placementCount, expectedImpactFingerprint: impact.fingerprint }, 'reject-stale-impact-delete')).rejects.toMatchObject({ code: 'folder_impact_changed' })
    expect(await a.f.library.folderImpact(parent.folderId!)).toEqual(changed)
    const retained = (await a.search({ folderId: child.folderId!, limit: 100 }, 'retained-after-stale-delete')).items[0]!
    expect(retained.entry.id).toBe(entry.id)
    const deletion = await a.execute('library_mutate', { type: 'delete_folder', folderId: parent.folderId!, expectedRevision: changed.revision, mode: 'trash_contents', confirmedPlacementCount: changed.placementCount, expectedImpactFingerprint: changed.fingerprint }, 'delete-current-discovered-impact')
    expect(deletion).toMatchObject({ phase: 'completed', result: { operationId: 'delete-current-discovered-impact', changedPlacementIds: [retained.placement.id] } })
    const active = await a.search({ limit: 100 }, 'active-after-current-impact-delete')
    expect(active.folders.map(folder => folder.id)).not.toContain(parent.folderId)
    expect(active.folders.map(folder => folder.id)).not.toContain(child.folderId)
    expect(active.items).toEqual([])
    const deletedPage = await a.search({ trash: true, limit: 100 }, 'recycle-after-current-impact-delete')
    expect(deletedPage.folders).toEqual([])
    expect(deletedPage.items).toHaveLength(1)
    const deleted = deletedPage.items[0]!
    expect(deleted.entry.id).toBe(entry.id)
    expect(deleted.entry.revision).toBe(retained.entry.revision)
    expect(deleted.placement).toMatchObject({ id: retained.placement.id, entryId: entry.id, folderId: null, deletedAt: expect.any(String) })
    expect(deleted.placement.revision).toBeGreaterThan(retained.placement.revision)
    const bytesAfter = await readFile(original.filePath)
    expect(bytesAfter.equals(originalBytes)).toBe(true)
    expect(sha(bytesAfter)).toBe(originalBefore)
    expect((await a.f.library.sources.requireEntry(entry.id)).entry.id).toBe(entry.id)
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'real-native-impact-discovery-stale-rejection-and-current-delete', native, receipt: read, changed, deletion, removedFolderIds: [parent.folderId, child.folderId], activeTotal: active.total, deletedPage, preservedEntryId: entry.id, originalBytesEqual: bytesAfter.equals(originalBytes), originalSha256Before: originalBefore, originalSha256After: sha(bytesAfter), providerRequests: 0 })
  })

  it('denies another project folder and a separately ungranted child before reading native impact; closed inputs reject fake authority and nonboolean trash', async () => {
    const a = await fixture(), owned = await a.folder('Owned')
    const foreignProject = await a.projects.createProject({ operationId: 'foreign-library-project', title: 'Foreign', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const foreignFolder = (await a.harness.business.execute('library_mutate', { type: 'create_folder', scope: local, parentId: null, name: 'Foreign folder' }, { ...foreignProject, operationId: 'foreign-library-folder' })).result as LibraryMutationReceipt
    const nativeImpact = vi.spyOn(a.f.library, 'folderImpact')
    await expect(a.execute('library_folder_impact', { folderId: foreignFolder.folderId! }, 'cross-project-impact')).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    expect(nativeImpact).not.toHaveBeenCalled()
    expect(await a.projects.get('operation', 'cross-project-impact')).toBeUndefined()
    await a.execute('library_folder_impact', { folderId: owned.folderId! }, 'own-folder-impact')
    expect(nativeImpact).toHaveBeenCalledOnce(); nativeImpact.mockClear()
    const manualChild = await a.f.library.mutate({ operationId: 'native-ungranted-child', type: 'create_folder', scope: local, parentId: owned.folderId!, name: 'Manually created separate child' })
    await expect(a.execute('library_folder_impact', { folderId: owned.folderId! }, 'parent-does-not-grant-child')).rejects.toMatchObject({ code: 'creative_object_not_granted' })
    expect(nativeImpact).not.toHaveBeenCalled()
    await expect(a.execute('library_folder_impact', { folderId: owned.folderId!, projectId: foreignProject.projectId }, 'forged-impact-authority')).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
    expect(() => validateNativeAssetToolInput('library_search', { scope: local, trash: 'true' })).toThrow(expect.objectContaining({ path: '$.trash', effect: 'none' }))
    expect(() => validateNativeAssetToolInput('library_folder_impact', {})).toThrow(expect.objectContaining({ path: '$.folderId', effect: 'none' }))
    expect(nativeAssetToolInputSchemas.library_folder_impact).toMatchObject({ required: ['folderId'], additionalProperties: false })
    expect(nativeImpact).not.toHaveBeenCalled(); expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'real-Main-folder-authority-and-closed-inputs', ownedFolderId: owned.folderId, foreignFolderId: foreignFolder.folderId, ungrantedChildId: manualChild.folderId, nativeImpactInvocationsAfterDenials: 0, providerRequests: 0 })
  })
})

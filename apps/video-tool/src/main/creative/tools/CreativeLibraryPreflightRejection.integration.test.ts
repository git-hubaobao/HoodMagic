import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import type { LibraryEntry, LibraryFolder, LibraryFolderImpact, LibraryMutation, LibraryMutationReceipt } from '../../../shared/workbench/libraryContracts'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { deserializeGenerationStorageError, serializeGenerationStorageError } from '../../features/generation/sqlite/SqliteGenerationWorkerProtocol'
import { authoritativePreflightProof } from '../../persistence/AuthoritativePreflightRefusal'
import type { AnyWorkbenchStoreRequest, WorkbenchStorePort } from '../../workbench/WorkbenchStoreContracts'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { localCasRejection } from '../CreativeLocalCasRejection'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'

const cleanup: (() => Promise<unknown>)[] = [], proofs: Record<string, unknown>[] = []
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/library-preflight-refusal')
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  await mkdir(output, { recursive: true })
  await writeFile(join(output, 'report.json'), JSON.stringify({ status: proofs.length === 5 ? 'Passed' : 'Failed',
    evidenceClass: 'Actual production business ports and Harness journal, real SQLite Library services and managed files, using the production private worker error codec. Post-commit faults inject acknowledgement loss only after actual SQLite mutation.',
    deterministicNativeMain: proofs.length === 5 ? 'Passed' : 'Failed', productionElectronMain: 'Unrun', packagedUi: 'Unrun', realModelAutonomousPlanning: 'Unrun', realMediaSupplier: 'Unrun', proofs,
  }, null, 2))
})

async function fixture() {
  const f = await templateServiceTestFixture(); cleanup.push(() => f.close({ preserveFiles: true }))
  const raw = f.store.workbench.bind(f.store)
  let acknowledgementFault: { operationId: string; forgedProof: boolean } | undefined
  vi.spyOn(f.store, 'workbench').mockImplementation((async (request: AnyWorkbenchStoreRequest) => {
    try {
      const value = await raw(request)
      if (request.type === 'mutate' && acknowledgementFault?.operationId === request.input.operationId) {
        const fault = acknowledgementFault; acknowledgementFault = undefined
        const error = new WorkbenchInputError('library_revision_conflict', 'The real SQLite write completed before this acknowledgement was discarded.')
        if (fault.forgedProof) Object.assign(error, { localPreflightRefusal: { source: 'library', code: error.code, path: '$.expectedRevision' } })
        throw error
      }
      return value
    } catch (error) { throw deserializeGenerationStorageError(serializeGenerationStorageError(error)) }
  }) as WorkbenchStorePort['workbench'])
  const projects = new CreativeProjectService(f.store, f.data)
  const core = { readVideoToolData: () => f.data.read(), getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText: new ChatTextService({ store: f.store, chatExists: async () => false }) })
  const harness = new CreativeHarnessService({ projects, ports, directory: join(f.root, 'creative-library-refusals'), animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions-refusals'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  cleanup.push(() => harness.close())
  const created = await projects.createProject({ operationId: 'refusal-project', title: 'Library authoritative refusals', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const scope = (operationId: string): CreativeToolScope => ({ ...created, operationId })
  const execute = (tool: string, args: unknown, operationId: string) => harness.business.execute(tool, args, scope(operationId))
  const folder = async (name: string) => {
    const receipt = (await execute('library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: null, name }, 'folder-' + name)).result as LibraryMutationReceipt
    return (await f.library.list({ scope: { kind: 'local' }, limit: 100 })).folders.find(item => item.id === receipt.folderId)!
  }
  const text = async (name: string, folderId: string) => (await execute('library_text', { title: name, content: 'Real local managed original ' + name, format: 'plain', folderId }, 'text-' + name)).result as LibraryEntry
  const readFolder = async (id: string): Promise<LibraryFolder> => (await f.library.list({ scope: { kind: 'local' }, limit: 100 })).folders.find(item => item.id === id)!
  return { f, projects, harness, created, scope, execute, folder, text, readFolder, loseAcknowledgement(operationId: string, forgedProof: boolean) { acknowledgementFault = { operationId, forgedProof } } }
}

describe('authoritative native Library refusal classification', () => {
  it('persists a genuine stale native revision as rejected, replays it without another write and permits a new manual read/merge', async () => {
    const a = await fixture(), original = await a.folder('CAS')
    await a.f.library.mutate({ operationId: 'manual-native-rename', type: 'rename_folder', folderId: original.id, expectedRevision: original.revision, name: 'Human revision' })
    const human = await a.readFolder(original.id), mutate = vi.spyOn(a.f.library, 'mutate')
    const args = { type: 'rename_folder', folderId: original.id, expectedRevision: original.revision, name: 'Stale Agent revision' }
    await expect(a.execute('library_mutate', args, 'stale-native-cas')).rejects.toMatchObject({ code: 'library_revision_conflict', outcome: 'not_executed', diagnostics: [{ path: '$.expectedRevision', category: 'conflict', effect: 'none', recovery: 'after_reread' }] })
    expect(await a.readFolder(original.id)).toEqual(human)
    expect(await a.projects.get('operation', 'stale-native-cas')).toMatchObject({ value: { phase: 'rejected', rejectionCode: 'library_revision_conflict', outcome: 'not_executed' } })
    expect(await a.harness.gates.list(a.created.projectId)).toEqual([])
    await expect(a.execute('library_mutate', args, 'stale-native-cas')).rejects.toMatchObject({ code: 'library_revision_conflict', outcome: 'not_executed' })
    expect(mutate).toHaveBeenCalledOnce()
    await a.execute('library_mutate', { ...args, expectedRevision: human.revision, name: 'Human revision + Agent merge' }, 'explicit-new-merged-rename')
    expect(await a.readFolder(original.id)).toMatchObject({ name: 'Human revision + Agent merge', revision: human.revision + 1 })
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'real-native-CAS-rejected-replayed-and-manual-merge', original, human, rejected: await a.projects.get('operation', 'stale-native-cas'), merged: await a.readFolder(original.id), providerRequests: 0 })
  })

  it('rejects an obsolete real deletion fingerprint before deleting any folder or placement and retains the native original', async () => {
    const a = await fixture(), folder = await a.folder('Impact'), entry = await a.text('Impact-content', folder.id)
    const active = (await a.f.library.list({ scope: { kind: 'local' }, folderId: folder.id, limit: 100 })).items[0]!
    const reviewed = (await a.execute('library_folder_impact', { folderId: folder.id }, 'review-impact')).result as LibraryFolderImpact
    await a.f.library.mutate({ operationId: 'manual-trash-for-new-impact', type: 'trash_placements', placementIds: [active.placement.id], expectedRevisions: [active.placement.revision] })
    const changed = await a.f.library.folderImpact(folder.id)
    expect(changed.revision).toBe(reviewed.revision); expect(changed.fingerprint).not.toBe(reviewed.fingerprint)
    await expect(a.execute('library_mutate', { type: 'delete_folder', folderId: folder.id, expectedRevision: reviewed.revision, mode: 'trash_contents', confirmedPlacementCount: reviewed.placementCount, expectedImpactFingerprint: reviewed.fingerprint }, 'stale-impact-delete')).rejects.toMatchObject({ code: 'folder_impact_changed', outcome: 'not_executed', diagnostics: [{ path: '$.expectedImpactFingerprint', category: 'conflict', effect: 'none', recovery: 'after_reread' }] })
    expect(await a.f.library.folderImpact(folder.id)).toEqual(changed)
    expect((await a.f.library.sources.requireEntry(entry.id)).placements).toHaveLength(1)
    expect(await a.projects.get('operation', 'stale-impact-delete')).toMatchObject({ value: { phase: 'rejected', rejectionCode: 'folder_impact_changed', outcome: 'not_executed' } })
    expect(await a.harness.gates.list(a.created.projectId)).toEqual([])
    proofs.push({ id: 'real-same-folder-revision-stale-impact-no-deletion', folderId: folder.id, entryId: entry.id, reviewed, changed, rejected: await a.projects.get('operation', 'stale-impact-delete'), providerRequests: 0 })
  })

  it('preserves actual native parser and cursor-refusal provenance through the private codec while malformed tool fields never enter the journal', async () => {
    const a = await fixture(), folder = await a.folder('Schemas')
    let nativeError: unknown
    try { await a.f.store.workbench({ type: 'mutate', input: { operationId: 'invalid-native-delete', type: 'delete_folder', folderId: folder.id, expectedRevision: folder.revision, mode: 'unsupported-mode', confirmedPlacementCount: 0, expectedImpactFingerprint: '0'.repeat(64) } as unknown as LibraryMutation }) } catch (error) { nativeError = error }
    expect(nativeError).toBeInstanceOf(WorkbenchInputError)
    expect(authoritativePreflightProof(nativeError)).toEqual({ source: 'library', code: 'invalid_delete_mode', path: '$' })
    expect(localCasRejection(nativeError, 'library')).toBeInstanceOf(KnownToolRejectionError)
    expect(localCasRejection(nativeError, 'director')).toBe(nativeError)
    await expect(a.execute('library_mutate', { type: 'rename_folder', folderId: folder.id, expectedRevision: folder.revision, name: 123 }, 'invalid-tool-name')).rejects.toMatchObject({ outcome: 'not_executed' })
    expect(await a.projects.get('operation', 'invalid-tool-name')).toBeUndefined()
    expect(await a.readFolder(folder.id)).toEqual(folder)
    await expect(a.execute('library_search', { scope: { kind: 'local' }, cursor: Buffer.from('null').toString('base64url') }, 'invalid-native-cursor-shape')).rejects.toMatchObject({ code: 'invalid_cursor', outcome: 'not_executed', diagnostics: [{ path: '$.cursor', effect: 'none' }] })
    expect(await a.projects.get('operation', 'invalid-native-cursor-shape')).toMatchObject({ value: { phase: 'rejected', rejectionCode: 'invalid_cursor' } })
    await a.text('Cursor-A', folder.id); await a.text('Cursor-B', folder.id)
    const first = await a.execute('library_search', { scope: { kind: 'local' }, folderId: folder.id, trash: false, limit: 1 }, 'cursor-page-1')
    const cursor = (first.result as { nextCursor: string }).nextCursor
    expect(cursor).toBeTruthy()
    await expect(a.execute('library_search', { scope: { kind: 'local' }, folderId: folder.id, trash: true, limit: 1, cursor }, 'wrong-native-cursor-filter')).rejects.toMatchObject({ code: 'library_page_changed', outcome: 'not_executed', diagnostics: [{ path: '$.cursor', category: 'conflict', effect: 'none', recovery: 'after_reread' }] })
    expect(await a.projects.get('operation', 'wrong-native-cursor-filter')).toMatchObject({ value: { phase: 'rejected', rejectionCode: 'library_page_changed', outcome: 'not_executed' } })
    expect(await a.harness.gates.list(a.created.projectId)).toEqual([])
    proofs.push({ id: 'actual-native-parser-and-cursor-private-codec', parserProof: authoritativePreflightProof(nativeError), rejectedCursor: await a.projects.get('operation', 'wrong-native-cursor-filter'), noMalformedToolJournal: true, providerRequests: 0 })
  })

  for (const forgedProof of [false, true]) it('keeps an actual committed rename with a lost acknowledgement unknown (' + (forgedProof ? 'copied proof payload' : 'same-code typed error') + ') and never resubmits it', async () => {
    const a = await fixture(), original = await a.folder('Ack-loss'), operationId = 'lost-actual-native-ack'
    const mutate = vi.spyOn(a.f.library, 'mutate')
    const args = { type: 'rename_folder', folderId: original.id, expectedRevision: original.revision, name: 'Actually committed before lost acknowledgement' }
    a.loseAcknowledgement(operationId, forgedProof)
    const error = await a.execute('library_mutate', args, operationId).catch(failure => failure)
    expect(error).toBeInstanceOf(WorkbenchInputError); expect(error).not.toBeInstanceOf(KnownToolRejectionError)
    expect(authoritativePreflightProof(error)).toBeUndefined()
    expect(await a.readFolder(original.id)).toMatchObject({ name: args.name, revision: original.revision + 1 })
    expect(await a.projects.get('operation', operationId)).toMatchObject({ value: { phase: 'reconciliation_required' } })
    expect(await a.harness.gates.list(a.created.projectId)).toHaveLength(1)
    await expect(a.execute('library_mutate', args, operationId)).rejects.toThrow()
    expect(mutate).toHaveBeenCalledOnce()
    expect(await a.readFolder(original.id)).toMatchObject({ name: args.name, revision: original.revision + 1 })
    proofs.push({ id: 'actual-write-ack-loss-' + (forgedProof ? 'forged-proof' : 'same-code'), operationId, forgedProof, original, actualCurrent: await a.readFolder(original.id), journal: await a.projects.get('operation', operationId), nativeMutationCalls: mutate.mock.calls.length, providerRequests: 0 })
  })
})

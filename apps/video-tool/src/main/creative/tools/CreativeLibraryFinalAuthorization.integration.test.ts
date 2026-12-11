import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationDocument } from '../../../shared/animation/contracts'
import type { CreativeRecord } from '../../../shared/creative/contracts'
import type { NativeMcpClientCreated } from '../../../shared/nativeTools/mcp'
import type { LibraryFolderImpact, LibraryMutationReceipt } from '../../../shared/workbench/libraryContracts'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { AnimationService } from '../../animation/AnimationService'
import { createAnimationManagedAssets } from '../../animation/AnimationManagedAssets'
import { LocalNativeMcpService } from '../../mcp/LocalNativeMcpService'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import type { AnyWorkbenchStoreRequest, WorkbenchStoreMethod, WorkbenchStoreRequest, WorkbenchStoreResult } from '../../workbench/WorkbenchStoreContracts'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'

// Candidate destination: src/main/creative/tools/CreativeLibraryFinalAuthorization.integration.test.ts.
// A real durable local import runs until managed file preparation. A second
// operation pauses the last real native folder read before deletion. No fake
// activeTargets, gate, authorization result or native mutation is supplied.
const cleanup: (() => Promise<unknown>)[] = [], proofs: Record<string, unknown>[] = [], attempts: Record<string, unknown>[] = []
const output = resolve(process.env.HOODMAGIC_LIBRARY_FINAL_AUTH_EVIDENCE_DIR ?? '../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/library-final-authorization')
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  await mkdir(output, { recursive: true })
  await writeFile(join(output, 'proof.json'), JSON.stringify({ status: proofs.length === 3 ? 'Passed' : 'Failed', boundary: 'Actual production Harness external entry, native Library mutation queue, durable running local import, SQLite catalog and original Animation commit with deliberately lost Harness receipt. The controlled await returns its actual native folder read result. No model, provider, SDK socket, packaged UI or OS restart.', deterministicNativeMain: proofs.length === 3 ? 'Passed' : 'Failed', realModelAutonomousPlanning: 'Unrun', realMediaSupplier: 'Unrun', officialSdkTransport: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun', attempts, proofs }, null, 2))
})
async function until(predicate: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)) }
  throw new Error('library_final_authorization_fixture_timeout')
}
function deferred() { let release!: () => void; return { promise: new Promise<void>(resolve => { release = resolve }), release: () => release() } }

async function fixture() {
  const f = await templateServiceTestFixture(); cleanup.push(() => f.close({ preserveFiles: true }))
  const projects = new CreativeProjectService(f.store, f.data)
  const animation = new AnimationService({ persistence: { execute: input => f.store.workbench({ type: 'animationCall', input }) }, assets: createAnimationManagedAssets({ library: f.library, store: f.store, dialog: f.dialog as never, dataDirectory: f.dataDirectory }), directory: join(f.root, 'animation-final-guard'), createFrames: f.notCalled })
  cleanup.push(() => animation.dispose())
  const core = { readVideoToolData: () => f.data.read(), getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects } as unknown as MainCoreRuntime
  const ports = createProductionBusinessPorts({ core, workflows: { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime, projects, chatText: new ChatTextService({ store: f.store, chatExists: async () => false }) })
  const harness = new CreativeHarnessService({ projects, ports, animation, directory: join(f.root, 'creative-library-final-guard'), extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions-final-guard'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  cleanup.push(() => harness.close())
  const settings = await harness.settings()
  await harness.request({ type: 'saveSettings', operationId: 'final-guard-automatic', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  const created = await projects.createProject({ operationId: 'final-guard-project', title: 'Final Library guard', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const credentials = new Map<string, string>()
  const mcp = new LocalNativeMcpService({ projects, credentials: { get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) } }, port: { catalog: () => harness.nativeCatalog(), execute: (binding, input) => harness.executeExternalTool(binding, input), inspect: (binding, id) => harness.inspectExternalOperation(binding, id), context: binding => harness.externalContext(binding) } })
  cleanup.push(() => mcp.close())
  const owner = (await mcp.request({ type: 'localMcpCreateClient', operationId: 'final-guard-owner', name: 'Final boundary owner', projectId: created.projectId }) as NativeMcpClientCreated).client
  expect(await mcp.status()).toMatchObject({ enabled: false, listening: false })
  const call = (operationId: string, name: string, args: unknown) => harness.executeExternalTool(owner, { operationId, name, args })
  const folder = async (name: string) => (await call('create-' + name, 'library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: null, name })).result as LibraryMutationReceipt
  return { f, projects, animation, harness, mcp, owner, created, call, folder }
}

describe('Library final authorization after actual import-destination reads', () => {
  it.each(['session_stop', 'actual_unknown_commit', 'client_revocation'] as const)('refuses %s at the final native read without mutating the Library or replacing the original operation', async race => {
    const a = await fixture(), target = await a.folder('delete-target'), importing = await a.folder('unrelated-import-target')
    const impact = (await a.call('discover-current-impact', 'library_folder_impact', { folderId: target.folderId! })).result as LibraryFolderImpact
    const args = { type: 'delete_folder', folderId: target.folderId!, expectedRevision: impact.revision, mode: 'empty_only', confirmedPlacementCount: impact.placementCount, expectedImpactFingerprint: impact.fingerprint }
    const importGate = deferred(), readGate = deferred()
    cleanup.push(async () => { readGate.release(); importGate.release(); await a.f.library.batches.cancel('actual-running-local-import').catch(() => undefined) })
    let importHeld = false, readHeld = false, nativeMutationCalls = 0
    const importFile = a.f.library.managed.importFile.bind(a.f.library.managed)
    vi.spyOn(a.f.library.managed, 'importFile').mockImplementation(async (...input) => { importHeld = true; await importGate.promise; return importFile(...input) })
    const original = a.f.original.originals.find(item => item.content.mimeType === 'image/png')!
    await a.f.library.batches.start('actual-running-local-import', { scope: { kind: 'local' }, folderId: importing.folderId! }, [{ name: 'Actual original.png', filePath: original.filePath }])
    await until(() => importHeld)
    expect(a.f.library.batches.activeTargets()).toEqual([{ scope: { kind: 'local' }, folderId: importing.folderId! }])
    expect(await a.f.library.batches.get('actual-running-local-import')).toMatchObject({ state: 'running', items: [{ state: 'preparing' }] })
    const workbench = a.f.store.workbench.bind(a.f.store)
    const observe: typeof a.f.store.workbench = async <K extends WorkbenchStoreMethod>(request: WorkbenchStoreRequest<K>): Promise<WorkbenchStoreResult<K>> => {
      const native = request as AnyWorkbenchStoreRequest
      if (native.type === 'mutate' && native.input.operationId === 'delete-after-final-import-read') nativeMutationCalls++
      const result = await workbench(request)
      if (!readHeld && native.type === 'list' && native.input.limit === 1 && native.input.scope.kind === 'local') { readHeld = true; await readGate.promise }
      return result
    }
    const storeSpy = vi.spyOn(a.f.store, 'workbench').mockImplementation(observe)
    const execution = a.call('delete-after-final-import-read', 'library_mutate', args).catch(error => error)
    let priorGates: Awaited<ReturnType<typeof a.harness.gates.list>> = [], unknown: CreativeRecord<Record<string, unknown>> | undefined, committed: AnimationDocument | undefined
    try {
      await until(() => readHeld)
      expect(nativeMutationCalls).toBe(0)
      if (race === 'session_stop') {
        await a.harness.request({ type: 'control', operationId: 'stop-after-final-import-read', projectId: a.created.projectId, sessionId: a.owner.sessionId, scope: 'session', action: 'stop' })
        expect((await a.projects.session(a.owner.sessionId)).value.paused).toBe(true)
      } else if (race === 'client_revocation') {
        await a.mcp.request({ type: 'localMcpRevokeClient', operationId: 'revoke-after-final-import-read', id: a.owner.clientId, expectedRevision: a.owner.revision })
        expect((await a.projects.get('operation', a.owner.clientId))?.value.revoked).toBe(true)
      } else {
        const create = a.animation.create.bind(a.animation), commit = a.projects.commit.bind(a.projects)
        vi.spyOn(a.animation, 'create').mockImplementation(async input => { committed = await create(input); return committed })
        const lost = vi.spyOn(a.projects, 'commit').mockImplementation(async (...input) => { if (input[0] === 'real-library-race-unknown:receipt') throw new Error('Deliberately lost Harness receipt after actual Animation commit'); return commit(...input) })
        await expect(a.call('real-library-race-unknown', 'animation_create', { title: 'Real committed source during Library wait', template: 'title' })).rejects.toThrow('lost Harness receipt')
        lost.mockRestore()
        expect(committed).toBeDefined(); expect(await a.animation.get(committed!.id)).toEqual(committed)
        unknown = await a.projects.get('operation', 'real-library-race-unknown')
        expect(unknown?.value.phase).toBe('reconciliation_required')
        priorGates = await a.harness.gates.list(a.created.projectId)
        expect(priorGates).toHaveLength(1)
        expect(priorGates[0]!.value.unknownEffects).toMatchObject([{ operationId: 'real-library-race-unknown', tool: 'animation_create', reason: 'response_lost' }])
      }
    } finally { readGate.release() }
    try {
      const refused = await execution
      const failure = refused as { name?: string; code?: string; outcome?: string }
      attempts.push({ race, actualImportHeld: importHeld, actualFinalFolderReadHeld: readHeld, nativeMutationCalls, result: refused instanceof Error ? { name: failure.name, code: failure.code, outcome: failure.outcome } : refused })
      expect(refused).toMatchObject({ outcome: 'not_executed' })
      expect(refused.code).toBe(race === 'session_stop' ? 'session_paused' : race === 'client_revocation' ? 'mcp_scope_invalid' : 'creative_effect_reconciliation_required')
      expect(nativeMutationCalls).toBe(0)
      expect(await a.f.library.folderImpact(target.folderId!)).toEqual(impact)
      expect(await a.harness.gates.list(a.created.projectId)).toEqual(priorGates)
      const rejected = await a.projects.get('operation', 'delete-after-final-import-read')
      expect(rejected?.value).toMatchObject({ phase: 'rejected', tool: 'library_mutate', outcome: 'not_executed', rejectionCode: refused.code })
      if (race === 'client_revocation') await expect(a.harness.inspectExternalOperation(a.owner, 'delete-after-final-import-read')).rejects.toMatchObject({ code: 'mcp_scope_invalid' })
      else {
        await expect(a.call('delete-after-final-import-read', 'library_mutate', args)).rejects.toMatchObject({ code: refused.code, outcome: 'not_executed' })
        expect(await a.projects.get('operation', 'delete-after-final-import-read')).toEqual(rejected)
      }
      if (unknown) {
        expect(await a.projects.get('operation', unknown.id)).toEqual(unknown)
        await expect(a.call('real-library-race-unknown', 'animation_create', { title: 'Real committed source during Library wait', template: 'title' })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
        expect(await a.animation.get(committed!.id)).toEqual(committed)
        expect(await a.harness.gates.list(a.created.projectId)).toEqual(priorGates)
      }
      expect(nativeMutationCalls).toBe(0); expect(a.f.notCalled).not.toHaveBeenCalled()
      proofs.push({ race, actualImportBatch: await a.f.library.batches.get('actual-running-local-import'), heldNativeRead: 'Library assertFolderNotImporting exact local list limit 1, actual native result retained', refusedOperation: rejected, originalUnknownOperation: unknown ?? null, originalGates: priorGates, actualCommittedAnimationId: committed?.id ?? null, nativeMutationCalls: 0, endpointEnabled: false })
    } finally {
      storeSpy.mockRestore()
      await a.f.library.batches.cancel('actual-running-local-import')
      importGate.release()
      await until(() => a.f.library.batches.activeTargets().length === 0)
    }
  }, 25000)
})

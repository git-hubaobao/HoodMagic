import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { NativeMcpClientCreated } from '../../../shared/nativeTools/mcp'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { LocalNativeMcpService } from '../../mcp/LocalNativeMcpService'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'

const cleanup: (() => Promise<unknown>)[] = [], proofs: Record<string, unknown>[] = []
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/library-authority-refusal')
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => { await mkdir(output, { recursive: true }); await writeFile(join(output, 'report.json'), JSON.stringify({ status: proofs.length === 3 ? 'Passed' : 'Failed', evidenceClass: 'Actual native Library reads, production Main ports/authority and external journal. Client grants use the real default-closed LocalNativeMcpService control API; no endpoint is enabled, no SDK/socket/model/App is started.', deterministicNativeMain: proofs.length === 3 ? 'Passed' : 'Failed', officialSdkTransport: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun', realModelAutonomousPlanning: 'Unrun', realMediaSupplier: 'Unrun', proofs }, null, 2)) })

async function fixture() {
  const f = await templateServiceTestFixture(); cleanup.push(() => f.close({ preserveFiles: true }))
  const projects = new CreativeProjectService(f.store, f.data)
  const core = { readVideoToolData: () => f.data.read(), getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects } as unknown as MainCoreRuntime
  const ports = createProductionBusinessPorts({ core, workflows: { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime, projects, chatText: new ChatTextService({ store: f.store, chatExists: async () => false }) })
  const harness = new CreativeHarnessService({ projects, ports, directory: join(f.root, 'creative-library-authority'), animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions-authority'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  cleanup.push(() => harness.close())
  const settings = await harness.settings()
  await harness.request({ type: 'saveSettings', operationId: 'authority-explicit-automatic-policy', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  const created = await projects.createProject({ operationId: 'authority-project', title: 'Library target authority', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const credentials = new Map<string, string>()
  const mcp = new LocalNativeMcpService({ projects, credentials: { get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) } }, port: { catalog: () => harness.nativeCatalog(), execute: (binding, input) => harness.executeExternalTool(binding, input), inspect: (binding, id) => harness.inspectExternalOperation(binding, id), context: binding => harness.externalContext(binding) } })
  cleanup.push(() => mcp.close())
  const owner = await mcp.request({ type: 'localMcpCreateClient', operationId: 'authority-owner-client', name: 'Owning client', projectId: created.projectId }) as NativeMcpClientCreated
  const other = await mcp.request({ type: 'localMcpCreateClient', operationId: 'authority-other-client', name: 'Other client', projectId: created.projectId }) as NativeMcpClientCreated
  expect(await mcp.status()).toMatchObject({ enabled: false, listening: false })
  const call = (operationId: string, name: string, args: unknown) => harness.executeExternalTool(owner.client, { operationId, name, args })
  return { f, projects, harness, ports, created, mcp, owner: owner.client, other: other.client, call }
}

describe('Main-owned missing native Library authority targets', () => {
  it('records the original missing-folder operation rejected before native impact and replays that same identity without lookup or write', async () => {
    const a = await fixture(), nativeImpact = vi.spyOn(a.f.library, 'folderImpact'), nativeWrite = vi.spyOn(a.f.library, 'mutate')
    expect(a.ports.resolveBusinessToolTargets).toEqual(expect.any(Function))
    const resolver = vi.spyOn(a.ports as typeof a.ports & Required<Pick<typeof a.ports, 'resolveBusinessToolTargets'>>, 'resolveBusinessToolTargets')
    const operationId = 'original-missing-native-folder', args = { folderId: 'missing-native-folder' }
    await expect(a.call(operationId, 'library_folder_impact', args)).rejects.toMatchObject({ code: 'creative_library_folder_unavailable', outcome: 'not_executed', diagnostics: [{ path: '$.folderId', targetRef: { kind: 'library_folder', id: args.folderId }, effect: 'none', recovery: 'after_reread', operationId }] })
    expect(nativeImpact).not.toHaveBeenCalled(); expect(nativeWrite).not.toHaveBeenCalled(); expect(resolver).toHaveBeenCalledOnce()
    const original = await a.harness.inspectExternalOperation(a.owner, operationId)
    expect(original).toMatchObject({ operationId, state: 'rejected', rejectionCode: 'creative_library_folder_unavailable', receipt: null })
    expect(await a.harness.gates.list(a.created.projectId)).toEqual([])
    await expect(a.call(operationId, 'library_folder_impact', args)).rejects.toMatchObject({ code: 'creative_library_folder_unavailable', outcome: 'not_executed' })
    expect(resolver).toHaveBeenCalledOnce(); expect(await a.harness.inspectExternalOperation(a.owner, operationId)).toEqual(original)
    await expect(a.harness.inspectExternalOperation(a.other, operationId)).rejects.toMatchObject({ code: 'mcp_operation_scope_invalid' })
    proofs.push({ id: 'real-missing-folder-prejournal-original-rejection-and-isolated-inspection', original, resolverCalls: resolver.mock.calls.length, nativeImpactCalls: 0, nativeWriteCalls: 0, endpointEnabled: false, providerRequests: 0 })
  })

  it('records the exact missing-placement input field as a known original rejection without starting a native mutation', async () => {
    const a = await fixture(), mutate = vi.spyOn(a.f.library, 'mutate'), operationId = 'original-missing-native-placement'
    const args = { type: 'trash_placements', placementIds: ['missing-native-placement'], expectedRevisions: [1] }
    await expect(a.call(operationId, 'library_mutate', args)).rejects.toMatchObject({ code: 'creative_library_placement_unavailable', outcome: 'not_executed', diagnostics: [{ path: '$.placementIds[0]', effect: 'none', recovery: 'after_reread', operationId }] })
    expect(mutate).not.toHaveBeenCalled()
    const original = await a.harness.inspectExternalOperation(a.owner, operationId)
    expect(original).toMatchObject({ operationId, state: 'rejected', rejectionCode: 'creative_library_placement_unavailable' })
    expect(await a.harness.gates.list(a.created.projectId)).toEqual([])
    await expect(a.call(operationId, 'library_mutate', args)).rejects.toMatchObject({ code: 'creative_library_placement_unavailable', outcome: 'not_executed' })
    expect(mutate).not.toHaveBeenCalled(); expect(await a.harness.inspectExternalOperation(a.owner, operationId)).toEqual(original)
    proofs.push({ id: 'real-missing-placement-field-rejection-without-native-write', original, nativeMutationCalls: 0, endpointEnabled: false, providerRequests: 0 })
  })

  it('does not convert a typed same-code error from a failed native read into Main-owned missing-target proof', async () => {
    const a = await fixture(); await a.f.library.initialize()
    const error = Object.assign(new WorkbenchInputError('creative_library_folder_unavailable', 'Untrusted read acknowledgement failure with the same public code.'), { localPreflightRefusal: { source: 'library', code: 'creative_library_folder_unavailable' } })
    vi.spyOn(a.f.store, 'workbench').mockRejectedValueOnce(error)
    const result = await a.harness.business.execute('library_folder_impact', { folderId: 'not-yet-resolved-folder' }, { projectId: a.created.projectId, sessionId: a.owner.sessionId, operationId: 'read-fault-is-not-owned-target-refusal' }).catch(failure => failure)
    expect(result).toBe(error); expect(result).not.toBeInstanceOf(KnownToolRejectionError)
    expect(await a.projects.get('operation', 'read-fault-is-not-owned-target-refusal')).toBeUndefined()
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'same-code-read-error-and-copied-marker-not-reclassified', originalErrorType: result.name, originalCode: result.code, endpointEnabled: false, providerRequests: 0 })
  })
})

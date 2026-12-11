import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { AssetItem, CanvasCommandResult } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import type { GenerationStore } from '../features/generation/GenerationStore'
import { CanvasAssetAdoptionService } from '../features/generation/canvas/CanvasAssetAdoptionService'
import { CanvasAssetIntegrityResolver } from '../features/generation/canvas/CanvasAssetIntegrityResolver'
import { createMainCanvasAssetVerifiedFactsStore } from '../features/generation/canvas/CanvasAssetVerifiedFacts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { WorkbenchInputError } from '../../shared/workbench/libraryValidation'
import { CreativeDirectoryGrants } from './CreativeDirectoryGrants'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { GoalNativeReader, GoalProposal, GoalReadContext } from './CreativeGoalTypes'
import { readGoalLibraryCanvasBindings, readGoalLibrarySource } from './CreativeGoalLibraryCanvasAdoption'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionNativeGoalProofPorts } from './tools/createProductionNativeGoalProofPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const out = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/goal-library-canvas-adoption')
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const digest = (value: Uint8Array) => createHash('sha256').update(value).digest('hex')
const boundary = { deterministicNativeMain: 'Passed', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', realCloudUpload: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
  details: 'Actual granted local import, immutable batch/item journals, native preparation, protected Main tool journal, current production canvas_bind_asset reference binding, native graph commands, permanent IDs, source/asset bytes and production goal readers. No asset_adoption run is invented. The admitted root/tool membership uses Main commits to isolate goal integration from autonomous model planning. Partial failure is injected at the local file-read boundary only.' } as const
async function evidence(name: string, value: unknown) { await mkdir(out, { recursive: true }); await writeFile(join(out, name), JSON.stringify(value, null, 2)) }

async function fixture(options: { partial?: boolean; optionalBinding?: boolean } = {}) {
  const f = await templateServiceTestFixture(); cleanup.push(() => f.close({ preserveFiles: true }))
  const projects = new CreativeProjectService(f.store, f.data), grants = new CreativeDirectoryGrants(projects)
  const library = new WorkbenchLibraryService({ ...f.library.dependencies, transactData: update => f.data.transact(update) }); cleanup.push(() => library.dispose())
  const store = new Proxy(f.database as unknown as GenerationStore, { get(target, key) { if (key === 'close') return undefined; const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
  const host = new GenerationRuntimeHost({ dataDirectory: f.dataDirectory, store, getWorkflow: id => f.repository.getWorkflow(id) }); cleanup.push(() => host.dispose())
  const facts = createMainCanvasAssetVerifiedFactsStore(f.data)
  const assets = { ...facts, getAsset: async (id: string) => { const asset = (await f.data.readStrict()).assetCache.items.find(item => item.id === id); if (!asset) throw new Error('asset_missing'); return asset } }
  const assetAdoption = new CanvasAssetAdoptionService({ assets, generationHost: host, assetIntegrityResolver: new CanvasAssetIntegrityResolver({ assets, localAssetDirectory: join(f.dataDirectory, 'local-assets') }), workflows: f.repository })
  const core = { readVideoToolData: () => f.data.readStrict(), getVideoToolDataStore: () => f.data, getVideoToolDataDir: () => f.dataDirectory,
    getWorkbenchLibraryService: () => library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects,
    getGenerationStorageRuntime: () => ({ store, writable: true, workbenchStore: f.store }),
    getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => ({ schemaVersion: 1, models: [], defaults: {}, retiredModels: [] }) }),
  } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as MainWorkflowRuntime
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, canvas: { application: {} as never, assetAdoption },
    importGrantedFiles: async input => library.importGranted({ operationId: input.operationId, target: { scope: { kind: 'local' }, folderId: null } }, await Promise.all(input.relativePaths.map(async relativePath => ({ kind: 'path' as const, path: await grants.resolve(input.scope.projectId, input.grantId, relativePath) })))),
  })
  const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as never })
  const harness = new CreativeHarnessService({ projects, ports, grants, deliveryVerifier: verifier, directory: join(f.root, 'creative'), animation: {} as never,
    extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled,
  }); cleanup.push(() => harness.close())
  const created = await projects.createProject({ operationId: 'library-goal-project', title: 'Exact Library original to native Canvas reference', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const rootTurnId = 'library-reference-original-root', userText = '使用本地库中准确原件，绑定到原生画板参考素材节点，保持可以人工移动和重命名；不生成新媒体。'
  const session = await projects.session(created.sessionId)
  await projects.commit('library-root-admission', {}, [
    { kind: 'operation', id: rootTurnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', inputId: 'library-root-input', sessionId: created.sessionId, text: userText, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: userText, nativeGoalMessageId: 'library-root-user-message', settings: { reviewPolicy: 'automatic' } }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: 'library-root-user-message', turnId: rootTurnId, role: 'user', text: userText, createdAt: '2026-11-13T00:00:00Z' }] } },
  ], null)
  const scope = (operationId: string) => ({ ...created, operationId })
  const execute = async (tool: string, input: unknown, operationId: string) => {
    const receipt = await harness.business.execute(tool, input, scope(operationId)), root = (await projects.get('operation', rootTurnId))!
    await projects.commit(`${operationId}:root-membership`, {}, [{ kind: 'operation', id: root.id, projectId: created.projectId, expectedRevision: root.revision, value: { ...root.value, toolOperationIds: [...root.value.toolOperationIds as string[], operationId] } }], null)
    return receipt
  }
  const directory = join(f.root, 'granted-originals'); await mkdir(directory)
  const filePath = join(directory, 'original.png'), bytes = await sharp({ create: { width: 24, height: 18, channels: 3, background: '#235d71' } }).png().toBuffer()
  await writeFile(filePath, bytes)
  if (options.partial) {
    const rejected = join(directory, 'rejected.png'); await writeFile(rejected, bytes)
    const importFile = library.managed.importFile.bind(library.managed)
    vi.spyOn(library.managed, 'importFile').mockImplementation((path, input) => path === rejected ? Promise.reject(new WorkbenchInputError('fixture_local_source_unreadable', 'Injected local source-read failure.')) : importFile(path, input))
  }
  const granted = await grants.grant({ operationId: 'library-directory-grant', projectId: created.projectId, directory }) as { grantId: string }
  const acceptedImport = await execute('library_import', { grantId: granted.grantId, relativePaths: options.partial ? ['original.png', 'rejected.png'] : ['original.png'] }, 'library-real-import')
  await vi.waitFor(async () => expect((await library.batches.get(acceptedImport.operationId)).state).toBe(options.partial ? 'partial' : 'completed'), { timeout: 15000 })
  const batch = await library.batches.get(acceptedImport.operationId), imported = batch.items[0]!, row = await library.sources.requireEntry(imported.entryId!), placement = row.placements.find(item => item.id === imported.placementId)!
  const selection = { entryId: row.entry.id, placementId: placement.id, expectedEntryRevision: row.entry.revision, expectedPlacementRevision: placement.revision }
  const prepared = await execute('library_prepare_asset', selection, 'library-real-prepare'), asset = prepared.result as AssetItem
  const source = { kind: 'library_entry' as const, id: row.entry.id, parentId: placement.id, revision: row.entry.revision }
  const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'source', kind: 'library_entry', source: 'existing', ref: source }, { id: 'target', kind: 'canvas_node', source: 'created' }], requirements: [
    { id: 'available', kind: 'task_terminal', sourceSlot: 'source' }, { id: 'original', kind: 'originals', sourceSlot: 'source', count: 1 }, { id: 'selected', kind: 'adopted', sourceSlot: 'source', candidateIndex: 0, targetSlot: 'target' },
  ] }
  const decision = await harness.goals.propose(scope('library-goal-propose'), rootTurnId, proposal)
  await harness.goals.answerHuman({ operationId: 'library-human-confirms-goal', projectId: created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
  const goal = (await harness.goals.read(created.projectId, rootTurnId))!, context: GoalReadContext = { ...created, rootTurnId, hash: goal.hash }, goalRef = { rootTurnId, hash: goal.hash, generation: goal.generation }
  const canvas = (await execute('project_create_task', { kind: 'canvas', title: 'Editable exact Library reference' }, 'library-create-canvas')).result as { workflowId: string; workspaceItemId: string }
  const workflow = await f.repository.getWorkflow(canvas.workflowId)
  const add = (await execute('canvas_create_nodes', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, nodes: [{ key: 'reference-slot', kind: 'image_slot', position: { x: 120, y: 80 }, name: 'Main native reference' }] }, 'library-create-native-slot')).result as CanvasCommandResult
  const nodeId = add.nodeIdentityAssignments[0]!.permanentNodeId, target = { kind: 'canvas_node' as const, id: nodeId, parentId: workflow.id }
  await harness.goals.bindCreated(scope('library-bind-created-target'), goalRef, 'target', 'library-create-native-slot', 0)
  const input = { workflowId: workflow.id, nodeId, expectedWorkflowRevision: add.workflow.revision, assetId: asset.id, ...(options.optionalBinding ? { expectedExistingAssetId: 'placeholder:reference-slot' } : {}) }
  const bound = await execute('canvas_bind_asset', input, 'library-real-bind')
  const reader = (harness as unknown as { goalReader: GoalNativeReader }).goalReader
  const dependencies = { projects, ports }, readSource = () => readGoalLibrarySource(dependencies, context, source), adoption = () => readGoalLibraryCanvasBindings(dependencies, context, target), evaluate = () => harness.goals.evaluateRoot(created.projectId, rootTurnId, true)
  return { f, library, store, host, projects, ports, core, workflows, harness, created, scope, rootTurnId, context, source, target, asset, selection, batch, imported, bytes, prepared, bound, input, reader, execute, dependencies, readSource, adoption, evaluate, directory, granted }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function run(name: string, options: Parameters<typeof fixture>[0], check: (a: Fixture) => Promise<void>) {
  const a = await fixture(options)
  try { await check(a) } catch (error) {
    await evidence(`${name}-failure-${Date.now()}.json`, { status: 'Failed', boundary, error: String(error), stack: error instanceof Error ? error.stack : undefined, profileDirectory: a.f.root, batch: await a.library.batches.get(a.batch.id), workflow: await a.f.repository.getWorkflow(a.target.parentId), operations: await a.projects.list('operation', a.created.projectId) }); throw error
  }
}

describe('production Library source and current Canvas reference proof', () => {
  it.each(['previewUrl', 'publicUrl'] as const)('rejects a legal native reference edit whose %s redirects the selected original', async field => run(`changed-${field}`, {}, async a => {
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const graph = await a.f.repository.getWorkflow(a.target.parentId), node = graph.nodes.find(item => item.id === a.target.id)!
    if (node.type !== 'image_asset') throw new Error('The native Library binding must produce an image asset reference.')
    const changed = { ...node, data: { ...node.data, [field]: `hoodmagic-project://missing/unrelated-${field}` } }
    await a.execute('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: [changed] }] }, `human-redirects-${field}`)
    const edited = await a.f.repository.getWorkflow(graph.id)
    expect(edited.nodes.find(item => item.id === node.id)).toEqual(changed)
    await expect(a.adoption()).rejects.toThrow('native_goal_library_canvas_adoption_proof_unavailable')
    expect(await a.evaluate()).toMatchObject({ complete: false })
    expect(await a.f.repository.getWorkflow(graph.id)).toEqual(edited)
    await a.execute('canvas_apply', { workflowId: graph.id, expectedGraphRevision: edited.revision, operations: [{ type: 'replace_nodes', nodes: [node] }] }, `human-restores-${field}`)
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    await evidence(`changed-${field}.json`, { status: 'Passed', boundary, profileDirectory: a.f.root, selectedOriginalRedirectRejected: true, readDidNotChangeGraph: true, exactHumanRestorationPassed: true })
  }), 60_000)

  it('joins actual import/preparation/binding, passes the finite goal, retains manual edits and survives independent SQLite/JSON reads without inventing a generation', async () => run('exact-reference', {}, async a => {
    const source = await a.readSource(), adoption = await a.adoption(), evaluated = await a.evaluate()
    expect(source.savedPrepare.operation.id).toBe(a.prepared.operationId)
    expect(a.asset.width).toBeUndefined(); expect(a.asset.height).toBeUndefined()
    expect(source.asset).toMatchObject({ width: 24, height: 18, videoInputMediaFacts: { width: 24, height: 18 } })
    if (!source.asset.updatedAt || !a.asset.updatedAt) throw new Error('native_goal_library_asset_timestamp_missing')
    expect(Date.parse(source.asset.updatedAt)).toBeGreaterThanOrEqual(Date.parse(a.asset.updatedAt))
    expect(source.sourceOriginal).toEqual({ id: a.source.id, sha256: digest(a.bytes), sizeBytes: a.bytes.length })
    expect(source.imports[0]).toMatchObject({ operation: { id: a.batch.id, state: 'completed' }, item: { id: a.imported.id, state: 'succeeded', entryId: a.source.id, placementId: a.source.parentId }, child: { state: 'completed' } })
    expect(source.observationRefs).toEqual([a.source])
    expect(adoption.selections).toEqual([{ sourceOperationId: a.prepared.operationId, original: source.sourceOriginal, nativeAdoptionOperationId: a.bound.operationId }])
    expect(evaluated).toMatchObject({ status: 'Passed', complete: true })
    expect(await a.host.queries.getSelection(a.target.parentId, a.target.id)).toBeUndefined()
    expect((await a.host.queries.listNodeRuns(a.target.parentId, a.target.id)).items).toEqual([])
    await expect(a.reader.created(a.context, a.bound.operationId)).rejects.toThrow()
    const workflow = await a.f.repository.getWorkflow(a.target.parentId), node = workflow.nodes.find(item => item.id === a.target.id)!
    expect(node.type).toBe('image_asset'); if (node.type !== 'image_asset') throw new Error('Expected the native reference node.')
    const edited = { ...node, position: { x: node.position.x + 100, y: node.position.y + 40 }, data: { ...node.data, name: '人工续改的原生参考图' } }
    await a.execute('canvas_apply', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'replace_nodes', nodes: [edited] }] }, 'library-human-edits-reference')
    expect((await a.adoption()).selections).toEqual(adoption.selections)
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    // The same native preparation may be requested again. The original saved
    // provenance stays bound when the later operation ID sorts before it.
    const repeatedPrepare = await (async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(Date.parse(source.savedPrepare.operation.createdAt) + 1000))
      try { return await a.execute('library_prepare_asset', a.selection, '000-later-exact-library-prepare') }
      finally { vi.useRealTimers() }
    })()
    const repeatedOperation = (await a.projects.get('operation', repeatedPrepare.operationId))!
    expect(repeatedOperation.id.localeCompare(source.savedPrepare.operation.id)).toBeLessThan(0)
    expect(repeatedOperation.createdAt.localeCompare(source.savedPrepare.operation.createdAt)).toBeGreaterThan(0)
    const repeatedSource = await a.readSource()
    expect(repeatedSource.savedPrepare.operation.id).toBe(a.prepared.operationId)
    expect(repeatedSource.prepareSources.map(saved => saved.operation.id)).toEqual([a.prepared.operationId, repeatedPrepare.operationId])
    expect((await a.adoption()).selections).toEqual(adoption.selections)
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    // A separate genuine accepted batch is held at a restart checkpoint. A goal
    // proof must not initialize/recover unrelated native work as a read effect.
    const unrelated = await a.library.batches.start('unrelated-native-cold-batch', { scope: { kind: 'local' }, folderId: null }, [{ name: 'unrelated.png', filePath: source.asset.localFilePath! }], 'import', undefined, true)
    const unrelatedOperation = (await a.projects.store.workbench({ type: 'getOperation', input: { id: unrelated.id } }))!
    const heldUnrelatedOperation = await a.projects.store.workbench({ type: 'updateOperation', input: { id: unrelated.id, expectedRevision: unrelatedOperation.revision, state: 'running', privateData: unrelatedOperation.privateData, publicResult: { ...unrelated, state: 'running' } } })
    const coldDatabase = new SqliteGenerationRepository(a.f.databasePath), coldData = new VideoToolDataStore(join(a.f.dataDirectory, 'data.json'))
    const coldLibrary = new WorkbenchLibraryService({ ...a.library.dependencies, store: coldDatabase, readData: () => coldData.readStrict() })
    try {
      const coldProjects = new CreativeProjectService(coldDatabase, coldData), repository = new WorkflowRepository({ dataDirectory: a.f.dataDirectory, assertProjectExists: id => coldData.assertExistingWorkflowOwner(id) })
      const core = { ...a.core, readVideoToolData: () => coldData.readStrict(), getWorkbenchLibraryService: () => coldLibrary } as MainCoreRuntime
      const ports = createProductionNativeGoalProofPorts({ core, projects: coldProjects, workflows: { getWorkflowRepository: () => repository } as MainWorkflowRuntime })
      expect((await readGoalLibrarySource({ projects: coldProjects, ports }, a.context, a.source)).sourceOriginal).toEqual(source.sourceOriginal)
      expect((await readGoalLibraryCanvasBindings({ projects: coldProjects, ports }, a.context, a.target)).selections).toEqual(adoption.selections)
      expect(await coldProjects.store.workbench({ type: 'getOperation', input: { id: unrelated.id } })).toEqual(heldUnrelatedOperation)
    } finally { await coldLibrary.dispose(); await coldDatabase.close() }
    expect(a.f.notCalled).not.toHaveBeenCalled()
    await evidence('exact-native-reference-and-cold-read.json', { status: 'Passed', boundary, profileDirectory: a.f.root, evaluated, source, adoption, manualEdit: edited, repeatedPrepare: repeatedOperation, canonicalPrepareRemains: repeatedSource.savedPrepare.operation.id, unrelatedHeldNativeBatch: heldUnrelatedOperation, noReadRecoveryWrite: true, noGenerationRun: true, noModelOrCloudCall: true })
  }), 60000)

  it('retains only the successful member of a real partial batch and blocks unfinished child/source receipts and either missing original without recovery writes', async () => run('partial-and-missing', { partial: true }, async a => {
    const source = await a.readSource(); expect(a.batch.state).toBe('partial'); expect(a.batch.items.map(item => item.state)).toEqual(['succeeded', 'failed'])
    expect(source.imports[0]!.item.entryId).toBe(a.source.id); expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const child = source.imports[0]!.child
    const pending = await a.projects.store.workbench({ type: 'updateOperation', input: { id: child.id, expectedRevision: child.revision, state: 'submission_unknown', privateData: child.privateData, publicResult: child.publicResult } })
    const graphBefore = await a.f.repository.getWorkflow(a.target.parentId), dataBefore = await a.f.data.readStrict()
    await expect(a.readSource()).rejects.toThrow('native_goal_library_canvas_adoption_proof_unavailable')
    expect(await a.evaluate()).toMatchObject({ status: 'Blocked', complete: false })
    expect(await a.projects.store.workbench({ type: 'getOperation', input: { id: child.id } })).toEqual(pending)
    expect(await a.f.repository.getWorkflow(a.target.parentId)).toEqual(graphBefore); expect(await a.f.data.readStrict()).toEqual(dataBefore)
    await a.projects.store.workbench({ type: 'updateOperation', input: { id: child.id, expectedRevision: pending.revision, state: child.state, privateData: child.privateData, publicResult: child.publicResult } })
    const managed = await a.library.managed.resolve(source.contentId), cached = source.asset.localFilePath!
    for (const [label, path] of [['library-original', managed.filePath], ['asset-original', cached]] as const) {
      const held = `${path}.goal-proof-held`; await rename(path, held)
      try { await expect(a.readSource()).rejects.toThrow(); expect(await a.evaluate()).toMatchObject({ status: 'Blocked', complete: false }) }
      finally { await rename(held, path) }
      expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
      expect(await readFile(path)).toEqual(a.bytes); expect(label).toBeTruthy()
    }
    expect(a.f.notCalled).not.toHaveBeenCalled()
    await evidence('partial-batch-and-missing-originals.json', { status: 'Passed', boundary, profileDirectory: a.f.root, batch: a.batch, exactSuccessfulChildId: child.id, retainedFailedItem: a.batch.items[1], sourceOriginal: source.sourceOriginal, noRecoveryWrite: true })
  }), 60000)

  it('preserves private optional binding args, refuses legacy guessing and stale/foreign placement or same-content provenance borrowing', async () => run('exact-arguments', { optionalBinding: true }, async a => {
    const source = await a.readSource(), initial = await a.adoption(); expect(initial.selections).toHaveLength(1)
    const prepareOperation = (await a.projects.get('operation', a.prepared.operationId))!, prepareReceipt = prepareOperation.value.receipt as Record<string, unknown>
    await a.projects.commit('negative-corrupt-original-prepare-dimension', {}, [{ kind: 'operation', id: prepareOperation.id, projectId: a.created.projectId, expectedRevision: prepareOperation.revision, value: { ...prepareOperation.value, receipt: { ...prepareReceipt, result: { ...a.prepared.result as Record<string, unknown>, width: 25, height: 18 } } } }], null)
    await expect(a.readSource()).rejects.toThrow('native_goal_library_canvas_adoption_proof_unavailable')
    const corruptedPrepare = (await a.projects.get('operation', prepareOperation.id))!
    await a.projects.commit('restore-actual-prepare-dimensions', {}, [{ kind: 'operation', id: prepareOperation.id, projectId: a.created.projectId, expectedRevision: corruptedPrepare.revision, value: prepareOperation.value }], null)
    expect((await a.adoption()).selections).toEqual(initial.selections)
    const saved = (await a.projects.get('operation', a.bound.operationId))!, { args: _args, ...withoutArgs } = saved.value
    await a.projects.commit('remove-private-optional-args-negative-case', {}, [{ kind: 'operation', id: saved.id, projectId: a.created.projectId, expectedRevision: saved.revision, value: withoutArgs }], null)
    expect((await a.adoption()).selections).toEqual([])
    const legacy = (await a.projects.get('operation', saved.id))!
    await a.projects.commit('restore-original-private-args', {}, [{ kind: 'operation', id: saved.id, projectId: a.created.projectId, expectedRevision: legacy.revision, value: saved.value }], null)
    expect((await a.adoption()).selections).toEqual(initial.selections)
    await expect(readGoalLibrarySource(a.dependencies, a.context, { ...a.source, revision: a.source.revision + 1 })).rejects.toThrow()
    await expect(readGoalLibrarySource(a.dependencies, a.context, { ...a.source, parentId: 'same-bytes-unaccepted-placement' })).rejects.toThrow()
    const other = await a.projects.createProject({ operationId: 'foreign-library-project', title: 'Foreign project', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    await expect(readGoalLibrarySource(a.dependencies, { ...a.context, ...other }, a.source)).rejects.toThrow()
    const graph = await a.f.repository.getWorkflow(a.target.parentId), node = graph.nodes.find(item => item.id === a.target.id)!
    if (node.type !== 'image_asset') throw new Error('Expected native reference node.')
    // A fabricated asset must fail current Main project authority before any
    // graph change. Use a second genuinely imported/prepared local original to
    // verify that an authorized human reference change invalidates old adoption.
    await expect(a.execute('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...node, data: { ...node.data, assetId: 'ungranted-fabricated-asset' } }] }] }, 'reject-ungranted-reference-identity')).rejects.toThrow('Object is outside the granted project: asset')
    expect(await a.f.repository.getWorkflow(a.target.parentId)).toEqual(graph)
    expect((await a.adoption()).selections).toEqual(initial.selections)
    const replacementBytes = await sharp({ create: { width: 24, height: 18, channels: 3, background: '#713d25' } }).png().toBuffer()
    await writeFile(join(a.directory, 'replacement.png'), replacementBytes)
    const acceptedReplacement = await a.execute('library_import', { grantId: a.granted.grantId, relativePaths: ['replacement.png'] }, 'library-import-authorized-replacement')
    await vi.waitFor(async () => expect((await a.library.batches.get(acceptedReplacement.operationId)).state).toBe('completed'), { timeout: 15000 })
    const replacementBatch = await a.library.batches.get(acceptedReplacement.operationId), replacementItem = replacementBatch.items[0]!
    const replacementEntry = await a.library.sources.requireEntry(replacementItem.entryId!), replacementPlacement = replacementEntry.placements.find(item => item.id === replacementItem.placementId)!
    const replacementReceipt = await a.execute('library_prepare_asset', { entryId: replacementEntry.entry.id, placementId: replacementPlacement.id, expectedEntryRevision: replacementEntry.entry.revision, expectedPlacementRevision: replacementPlacement.revision }, 'library-prepare-authorized-replacement')
    // The model-facing prepare DTO deliberately omits native assetUrl/private
    // storage fields. Resolve its real Main-owned ID before a human graph edit.
    const replacementId = (replacementReceipt.result as { id: string }).id
    const replacement = (await a.f.data.readStrict()).assetCache.items.find(item => item.id === replacementId)
    if (!replacement) throw new Error('Expected the genuinely prepared native replacement asset.')
    expect(replacement.id).not.toBe(a.asset.id)
    expect(replacement.contentHash).toBe(digest(replacementBytes))
    expect((await a.projects.list('link', a.created.projectId)).some(link => link.value.objectKind === 'asset' && link.value.objectId === replacement.id && link.value.access === 'write')).toBe(true)
    await a.execute('canvas_apply', { workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...node, data: { ...node.data, assetId: replacement.id, assetUrl: replacement.assetUrl, name: replacement.name, status: replacement.status } }] }] }, 'human-changes-reference-identity')
    expect((await a.adoption()).selections).toEqual([])
    // Register this destructive-to-the-frozen-version negative case only after
    // the independent authorized identity change above: adding a placement can
    // advance the source entry revision and must invalidate its old prepare.
    // The registered-only placement shares bytes, but has no accepted import
    // child/preparation and cannot borrow the local placement's source proof.
    const stored = await a.library.sources.requireEntry(a.source.id)
    const [registered] = await a.projects.store.workbench({ type: 'syncSources', input: { sources: [{ source: stored.entry.source, title: stored.entry.title, contentKind: stored.entry.contentKind, createdAt: stored.entry.createdAt, metadata: {
      availability: 'available',
      ...(stored.entry.mimeType === undefined ? {} : { mimeType: stored.entry.mimeType }),
      ...(stored.entry.sizeBytes === undefined ? {} : { sizeBytes: stored.entry.sizeBytes }),
      ...(stored.entry.width === undefined ? {} : { width: stored.entry.width }),
      ...(stored.entry.height === undefined ? {} : { height: stored.entry.height }),
    }, placements: [{ scope: { kind: 'local' } }, { scope: { kind: 'cloud', connectionId: 'fixture-registered-only' }, cloudObject: { connectionId: 'fixture-registered-only', vendor: 'oss', bucket: 'no-network-fixture', key: 'same-original.png', publicUrl: 'https://no-network.invalid/same-original.png', contentHash: source.original.sha256 } }] }] } })
    const otherPlacement = registered!.placements.find(item => item.scope.kind === 'cloud')!
    await expect(readGoalLibrarySource(a.dependencies, a.context, { ...a.source, parentId: otherPlacement.id })).rejects.toThrow()
    expect(a.f.notCalled).not.toHaveBeenCalled()
    await evidence('exact-arguments-and-placement-boundaries.json', { status: 'Passed', boundary, profileDirectory: a.f.root, sourceOriginal: source.sourceOriginal, originalBinding: saved, initial, otherPlacementId: otherPlacement.id, replacementReceipt, replacementBatch, legacyOptionalGuessRefused: true, foreignProjectRefused: true, fabricatedAssetAuthorityRefused: true, changedAuthorizedNativeIdentityRefused: true })
  }), 60000)
})

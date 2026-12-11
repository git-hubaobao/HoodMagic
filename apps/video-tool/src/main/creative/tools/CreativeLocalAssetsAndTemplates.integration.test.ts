import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { AssetItem, CanvasCommandResult } from '@hoodmagic/video-core'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../../shared/creative/tools'
import type { LibraryImportBatch, LibraryPage } from '../../../shared/workbench/libraryContracts'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import type { GenerationStore } from '../../features/generation/GenerationStore'
import type { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import { CanvasAssetAdoptionService } from '../../features/generation/canvas/CanvasAssetAdoptionService'
import { CanvasAssetIntegrityResolver } from '../../features/generation/canvas/CanvasAssetIntegrityResolver'
import { createMainCanvasAssetVerifiedFactsStore } from '../../features/generation/canvas/CanvasAssetVerifiedFacts'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { WorkbenchLibraryService } from '../../workbench/library/WorkbenchLibraryService'
import { templateServiceTestFixture, templateTestMetadata } from '../../workbench/templates/templateServiceTestFixture'
import { CreativeDirectoryGrants } from '../CreativeDirectoryGrants'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import type { RuntimeMessage } from '../runtime/contracts'
import { OpenCodeRuntimeAdapter } from '../runtime/OpenCodeRuntimeAdapter'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'

const cleanup: (() => Promise<unknown>)[] = []
const invoked: { tool: string; operationId: string; phase?: string; projectId: string; artifacts?: unknown; error?: string }[] = []
const proofs: Record<string, unknown>[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  const output = resolve('../../output/creative-harness'); await mkdir(output, { recursive: true })
  await writeFile(join(output, 'local-assets-and-templates-proof.json'), JSON.stringify({
    evidenceClass: 'Actual CreativeHarnessService business authorization/journal/linking + production Main business ports + native library/template/Canvas services + SQLite + real files. No Electron, model, network or paid supplier.',
    status: proofs.length === 5 ? 'Passed' : 'Failed', invokedTools: invoked, proofs,
    boundary: 'A real import-file call is paused before its production implementation to make cancellation deterministic; it then receives the actual cancelled AbortSignal. Native dialogs are test-controlled. No registry-only assertion is used as execution evidence.',
  }, null, 2))
})
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const poll = async (check: () => Promise<boolean>) => { const started = Date.now(); while (!await check()) { if (Date.now() - started > 15_000) throw new Error('local_business_proof_timeout'); await new Promise(resolve => setTimeout(resolve, 15)) } }
async function fixture() {
  const f = await templateServiceTestFixture(); cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data), grants = new CreativeDirectoryGrants(projects)
  // Production adoption needs the real JSON transaction port, intentionally absent
  // from the older template-only fixture's library configuration.
  const library = new WorkbenchLibraryService({ ...f.library.dependencies, transactData: update => f.data.transact(update) })
  cleanup.push(() => library.dispose())
  // The template fixture exposes a narrow database type; the underlying real
  // SQLite repository also owns native generation history and selections.
  const database = f.database as unknown as GenerationStore
  const hostStore = new Proxy(database, { get(target, key) { if (key === 'close') return undefined; const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
  const generationHost = new GenerationRuntimeHost({ dataDirectory: f.dataDirectory, store: hostStore, getWorkflow: id => f.repository.getWorkflow(id) })
  cleanup.push(() => generationHost.dispose())
  const facts = createMainCanvasAssetVerifiedFactsStore(f.data)
  const assets = { ...facts, getAsset: async (id: string) => { const asset = (await f.data.read()).assetCache.items.find(item => item.id === id); if (!asset) throw new Error('asset_missing'); return asset } }
  const assetAdoption = new CanvasAssetAdoptionService({ assets,
    assetIntegrityResolver: new CanvasAssetIntegrityResolver({ assets, localAssetDirectory: join(f.dataDirectory, 'local-assets') }),
    generationHost, workflows: f.repository,
  })
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
  const core = { readVideoToolData: () => f.data.read(), getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => library,
    getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects,
    getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => ({ schemaVersion: 1, models: [], retiredModels: [], defaults: {} }) }),
  } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => generationHost } as unknown as MainWorkflowRuntime
  // Same Main-only grant resolution and importGranted composition as CreativeMainComposition.
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText,
    canvas: { application: {} as CanvasGenerationApplicationService, assetAdoption },
    importGrantedFiles: async request => library.importGranted({ operationId: request.operationId, target: { scope: { kind: 'local' }, folderId: null } },
      await Promise.all(request.relativePaths.map(async rel => ({ kind: 'path' as const, path: await grants.resolve(request.scope.projectId, request.grantId, rel) })))),
  })
  const extensions = new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
  const harness = new CreativeHarnessService({ projects, ports, grants, extensions, directory: join(f.root, 'creative'), animation: {} as AnimationApi,
    resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  cleanup.push(() => harness.close())
  const created = await projects.createProject({ operationId: 'new-parent', title: 'Local Main proof', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  let sequence = 0
  const scope = (operationId = `proof-${++sequence}`): CreativeToolScope => ({ ...created, operationId })
  const execute = async (tool: string, input: unknown, operationId?: string, actor?: { projectId: string; sessionId: string }) => {
    const context = { ...scope(operationId), ...actor }, entry = { tool, operationId: context.operationId, projectId: context.projectId } as (typeof invoked)[number]; invoked.push(entry)
    try { const receipt = await harness.business.execute(tool, input, context); entry.phase = receipt.phase; entry.artifacts = receipt.artifacts; return receipt }
    catch (error) { entry.error = error instanceof Error ? error.message : String(error); throw error }
  }
  const imports = async () => (await execute('library_imports', {})).result as LibraryImportBatch[]
  const batch = async (id: string) => (await imports()).find(item => item.id === id)!
  return { f, projects, grants, library, generationHost, assetAdoption, harness, created, scope, execute, imports, batch }
}

describe('T05 and T09 real Main library and template tool execution', () => {
  it('captures, commits and applies a real reusable template twice with remapped identities, original bytes, project ownership and durable receipts', async () => {
    const a = await fixture()
    await a.execute('project_canvas_import_inspect', { format: 'folder' }, 'source-inspect')
    const source = (await a.execute('project_publish_canvas', { preparedOperationId: 'source-inspect', title: 'Original mixed canvas' }, 'source-publish')).result as { workspaceItemId: string; workflow: { id: string; revision: number; nodes: { id: string }[] } }
    await a.projects.assertTask(a.created.projectId, source.workspaceItemId)
    const request = { workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Actual tool template'), includeExamples: true }
    const prepared = await a.execute('template_save_prepare', request, 'save-template-prepare')
    expect(prepared.result).toMatchObject({ operationId: 'save-template-prepare', state: 'captured' })
    const savedReceipt = await a.execute('template_save_commit', { preparedOperationId: 'save-template-prepare' }, 'save-template-commit')
    const saved = savedReceipt.result as { id: string; version: number; revision: number }
    expect(saved).toMatchObject({ version: 1, revision: expect.any(Number) })
    expect(await a.execute('template_save_commit', { preparedOperationId: 'save-template-prepare' }, 'save-template-commit')).toEqual(savedReceipt)
    const frozen = await a.f.store.workbench({ type: 'templateVersion', input: { id: saved.id, version: 1 } })
    expect(frozen!.bundle.results.length).toBeGreaterThan(0)
    const instances: { workspaceItemId: string; workflow: { id: string; nodes: { id: string }[] } }[] = []
    for (const suffix of ['a', 'b']) {
      const applyRequest = { templateId: saved.id, version: saved.version, title: `Editable instance ${suffix}` }
      const applying = await a.execute('template_apply', applyRequest, `apply-${suffix}`)
      expect(applying.result).toMatchObject({ operationId: `apply-${suffix}`, state: 'inspected' })
      const publishing = await a.execute('project_publish_canvas', { preparedOperationId: `apply-${suffix}` }, `publish-${suffix}`)
      const instance = publishing.result as (typeof instances)[number]; instances.push(instance)
      await a.projects.assertTask(a.created.projectId, instance.workspaceItemId)
      expect(await a.execute('template_apply', applyRequest, `apply-${suffix}`)).toEqual(applying)
      expect(await a.execute('project_publish_canvas', { preparedOperationId: `apply-${suffix}` }, `publish-${suffix}`)).toEqual(publishing)
    }
    expect(new Set(instances.map(item => item.workspaceItemId)).size).toBe(2)
    expect(instances[0]!.workflow.nodes.some(node => instances[1]!.workflow.nodes.some(other => other.id === node.id))).toBe(false)
    expect((await a.projects.snapshot(a.created.projectId)).tasks).toHaveLength(3)
    const originalHashes = []
    for (const asset of (await a.f.data.readStrict()).assetCache.items) if (asset.localFilePath && asset.contentHash) {
      expect(sha(await readFile(asset.localFilePath))).toBe(asset.contentHash); originalHashes.push(asset.contentHash)
    }
    expect(originalHashes.length).toBeGreaterThan(0)
    expect(await a.f.store.workbench({ type: 'templateVersion', input: { id: saved.id, version: 1 } })).toEqual(frozen)
    expect((await a.f.createService().getWorkbenchTemplate(saved.id)).versions).toHaveLength(1)
    await expect(a.execute('template_save_prepare', { ...request, metadata: templateTestMetadata('Substituted') }, 'save-template-prepare')).rejects.toThrow('different arguments')
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'T09', status: 'Passed', templateId: saved.id, templateVersion: saved.version, sourceWorkspaceItemId: source.workspaceItemId,
      instances: instances.map(item => ({ workspaceItemId: item.workspaceItemId, workflowId: item.workflow.id, nodeIds: item.workflow.nodes.map(node => node.id) })),
      originalHashes, noModelOrMediaCalls: true, receipts: [savedReceipt.operationId, 'apply-a', 'publish-a', 'apply-b', 'publish-b'] })
  })

  it('imports only granted originals, paginates directory and library, deduplicates bytes and binds the exact prepared asset to a real Canvas node', async () => {
    const a = await fixture(), directory = join(a.f.root, 'granted'); await mkdir(directory)
    const sharp = (await import('sharp')).default
    for (let i = 1; i <= 4; i++) await writeFile(join(directory, `product-${i}.png`), await sharp({ create: { width: 8, height: 9, channels: 3, background: { r: i * 40, g: 80, b: 30 } } }).png().toBuffer())
    await copyFile(join(directory, 'product-1.png'), join(directory, 'duplicate.png'))
    await writeFile(join(a.f.root, 'outside.png'), 'outside')
    const grant = await a.grants.grant({ operationId: 'directory-grant', projectId: a.created.projectId, directory }) as { grantId: string }
    const names: string[] = []; let after: string | undefined
    do { const page = await a.grants.entries({ projectId: a.created.projectId, grantId: grant.grantId, limit: 2, ...(after ? { after } : {}) }); names.push(...page.entries.map(item => item.name)); after = page.next } while (after)
    expect(names).toHaveLength(5); expect(new Set(names).size).toBe(5)
    const request = { grantId: grant.grantId, relativePaths: names }, admitted = await a.execute('library_import', request, 'import-products')
    expect(admitted.result).toMatchObject({ id: 'import-products', scope: { kind: 'local' } })
    await poll(async () => (await a.batch('import-products')).state === 'completed')
    const completed = await a.batch('import-products')
    expect(completed.items).toHaveLength(5); expect(completed.items.every(item => item.state === 'succeeded')).toBe(true)
    expect(new Set(completed.items.map(item => item.entryId)).size).toBe(4)
    expect(completed.items.filter(item => item.reusedExisting)).toHaveLength(1)
    expect(await a.execute('library_import', request, 'import-products')).toEqual(admitted)
    const pages: LibraryPage[] = []; let cursor: string | undefined
    do { const page = (await a.execute('library_search', { scope: { kind: 'local' }, category: 'image', limit: 2, ...(cursor ? { cursor } : {}) })).result as LibraryPage; pages.push(page); cursor = page.nextCursor } while (cursor)
    const rows = pages.flatMap(page => page.items)
    expect(rows).toHaveLength(4); expect(new Set(rows.map(row => row.entry.id)).size).toBe(4); expect(pages.length).toBe(2)
    const selected = rows[0]!, selection = { entryId: selected.entry.id, placementId: selected.placement.id, expectedEntryRevision: selected.entry.revision, expectedPlacementRevision: selected.placement.revision }
    const asset = (await a.execute('library_prepare_asset', selection, 'prepare-imported-asset')).result as AssetItem
    const canvas = (await a.execute('project_create_task', { kind: 'canvas', title: 'Bound original' }, 'new-bound-canvas')).result as { workflowId: string }
    const added = (await a.execute('canvas_create_nodes', { workflowId: canvas.workflowId, expectedGraphRevision: 0,
      nodes: [{ key: 'upload-slot', kind: 'image_slot', position: { x: 20, y: 30 }, name: 'Original input' }],
    }, 'add-reference-node')).result as CanvasCommandResult
    const slotNodeId = added.nodeIdentityAssignments.find(item => item.draftNodeId === 'upload-slot')!.permanentNodeId
    const binding = { workflowId: canvas.workflowId, nodeId: slotNodeId, expectedWorkflowRevision: added.graphRevision, assetId: asset.id }
    const bound = await a.execute('canvas_bind_asset', binding, 'bind-real-asset')
    expect(bound.result).not.toHaveProperty('adoptedCandidate')
    expect(await a.execute('canvas_bind_asset', binding, 'bind-real-asset')).toEqual(bound)
    const graph = await a.f.repository.getWorkflow(canvas.workflowId), node = graph.nodes.find(item => item.id === slotNodeId)!
    expect(node).toMatchObject({ type: 'image_asset', data: { assetId: asset.id, status: 'Active' } })
    const cached = (await a.f.data.read()).assetCache.items.find(item => item.id === asset.id)!
    expect(sha(await readFile(cached.localFilePath!))).toBe(cached.contentHash)
    const originalBytes = await readFile(cached.localFilePath!), libraryOriginal = await a.library.sources.requireEntry(selected.entry.id)
    const draft = (await a.execute('canvas_create_nodes', { workflowId: graph.id, expectedGraphRevision: graph.revision,
      nodes: [
        { key: 'original-image', kind: 'image', position: { x: 260, y: 30 }, prompt: 'Keep editable intent' },
        { key: 'motion', kind: 'text', position: { x: 20, y: 180 }, documentText: 'The camera moves slowly forward.' },
        { key: 'video', kind: 'video', position: { x: 480, y: 30 }, generationMode: 'first_frame', duration: 5 },
      ],
    }, 'create-editable-draft')).result as CanvasCommandResult
    const assignedId = (key: string) => draft.nodeIdentityAssignments.find(item => item.draftNodeId === key)!.permanentNodeId
    const generationNodeId = assignedId('original-image')
    expect(draft.workflow.nodes.find(item => item.id === assignedId('motion'))).toMatchObject({ type: 'text_generation', data: { documentText: 'The camera moves slowly forward.' } })
    expect(draft.workflow.nodes.find(item => item.id === assignedId('video'))).toMatchObject({ type: 'video_generation', data: { generationMode: 'first_frame', duration: 5 } })
    const adoptInput = { workflowId: graph.id, nodeId: generationNodeId, expectedWorkflowRevision: draft.graphRevision, assetId: asset.id }
    const adopted = await a.execute('canvas_bind_asset', adoptInput, 'adopt-native-original')
    const adoptedResult = adopted.result as { workflowRevision: number; adoptedCandidate: { runId: string; artifactId: string; active: boolean } }
    expect(adoptedResult.adoptedCandidate).toMatchObject({ runId: expect.any(String), artifactId: expect.any(String), active: true })
    const { runId: adoptedRunId, artifactId: adoptedArtifactId } = adoptedResult.adoptedCandidate
    const adoptedGraph = await a.f.repository.getWorkflow(graph.id)
    expect(adoptedGraph.nodes.find(item => item.id === generationNodeId)).toMatchObject({ type: 'image_generation', data: { prompt: 'Keep editable intent', sourceAsset: { assetId: asset.id } } })
    expect(adoptedGraph.nodes.find(item => item.id === node.id)).toEqual(node)
    const selectedOriginal = await a.generationHost.queries.getSelection(graph.id, generationNodeId)
    expect(selectedOriginal).toMatchObject({ workflowId: graph.id, nodeId: generationNodeId, availability: 'available', runId: adoptedRunId, artifactId: adoptedArtifactId })
    const savedArtifacts = await a.generationHost.queries.getArtifacts(adoptedRunId)
    expect(savedArtifacts).toContainEqual(expect.objectContaining({ id: adoptedArtifactId, role: 'uploaded_asset', metadata: expect.objectContaining({ assetId: asset.id }) }))
    expect((await a.execute('generation_read', { runId: adoptedRunId })).result).toMatchObject({ id: adoptedRunId, artifactIds: [adoptedArtifactId] })
    expect(await a.execute('canvas_bind_asset', adoptInput, 'adopt-native-original')).toEqual(adopted)
    expect(await a.f.repository.getWorkflow(graph.id)).toEqual(adoptedGraph)
    expect(await a.generationHost.queries.getSelection(graph.id, generationNodeId)).toEqual(selectedOriginal)
    const detachInput = { workflowId: graph.id, nodeId: generationNodeId, expectedWorkflowRevision: adoptedResult.workflowRevision, expectedAssetId: asset.id }
    const detached = await a.execute('canvas_detach_asset', detachInput, 'detach-native-generation-source')
    expect(detached).toMatchObject({ operationId: 'detach-native-generation-source', tool: 'canvas_detach_asset', projectId: a.created.projectId, sessionId: a.created.sessionId, phase: 'completed', result: { ok: true, workflowId: graph.id, workflowRevision: adoptedResult.workflowRevision + 1, nodeId: generationNodeId, assetId: asset.id } })
    expect(detached.readVersions).toContainEqual({ kind: 'workflow', id: graph.id, revision: adoptedResult.workflowRevision })
    const afterDetach = await a.f.repository.getWorkflow(graph.id), detachedNode = afterDetach.nodes.find(item => item.id === generationNodeId)!
    expect(afterDetach.revision).toBe(adoptedResult.workflowRevision + 1)
    expect(detachedNode).toMatchObject({ id: generationNodeId, type: 'image_generation', data: { label: 'Image', prompt: 'Keep editable intent' } })
    expect(detachedNode.data).not.toHaveProperty('sourceAsset'); expect(afterDetach.nodes.find(item => item.id === node.id)).toEqual(node)
    const cleared = await a.generationHost.queries.getSelection(graph.id, generationNodeId)
    expect(cleared?.availability).toBe('none'); expect(cleared?.revision).toBe(selectedOriginal!.revision + 1)
    expect(await a.execute('canvas_detach_asset', detachInput, 'detach-native-generation-source')).toEqual(detached)
    expect(await a.f.repository.getWorkflow(graph.id)).toEqual(afterDetach)
    expect(await a.generationHost.queries.getSelection(graph.id, generationNodeId)).toEqual(cleared)
    expect(await a.generationHost.queries.getArtifacts(adoptedRunId)).toEqual(savedArtifacts)
    expect(await a.library.sources.requireEntry(selected.entry.id)).toEqual(libraryOriginal)
    expect(await readFile(cached.localFilePath!)).toEqual(originalBytes)
    expect((await a.f.data.read()).assetCache.items.find(item => item.id === asset.id)).toEqual(cached)
    expect(await a.projects.get('operation', detached.operationId)).toMatchObject({ id: detached.operationId, projectId: a.created.projectId, revision: 2, value: { tool: 'canvas_detach_asset', phase: 'completed', receipt: detached } })
    const importGranted = vi.spyOn(a.library, 'importGranted')
    await expect(a.execute('library_import', { ...request, relativePaths: ['../outside.png'] }, 'escape-import')).rejects.toMatchObject({
      code: 'native_parameter_invalid', outcome: 'not_executed', path: '$.relativePaths[0]',
      diagnostics: [expect.objectContaining({ category: 'parameter', effect: 'none', path: '$.relativePaths[0]', recovery: 'after_correction' })],
    })
    expect(importGranted).not.toHaveBeenCalled()
    expect(await a.projects.get('operation', 'escape-import')).toBeUndefined()
    await expect(a.grants.resolve(a.created.projectId, grant.grantId, join(directory, names[0]!))).rejects.toThrow('relative paths')
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'T05-import', status: 'Passed', directoryPages: 3, libraryPages: pages.length, batchId: completed.id, items: completed.items,
      uniqueOriginals: 4, deduplicatedItems: 1, assetId: asset.id, nodeId: node.id, workflowId: graph.id, graphRevision: graph.revision, contentHash: cached.contentHash,
      detachedGenerationNodeId: generationNodeId, detachedGraphRevision: afterDetach.revision, detachedSelectionRevision: cleared!.revision, retainedUploadedArtifactId: adoptedArtifactId,
      receiptIds: [admitted.operationId, 'prepare-imported-asset', bound.operationId, detached.operationId], cloudOrModelCalls: 0 })
  })

  it('cancels a genuine accepted file batch between originals and preserves its completed original and exact batch identity', async () => {
    const a = await fixture(), directory = join(a.f.root, 'cancel-granted'); await mkdir(directory)
    for (const name of ['first.txt', 'hold.txt', 'last.txt']) await writeFile(join(directory, name), `Real original ${name}`)
    const grant = await a.grants.grant({ operationId: 'cancel-grant', projectId: a.created.projectId, directory }) as { grantId: string }
    let entered!: () => void, release!: () => void
    const started = new Promise<void>(resolve => { entered = resolve }), held = new Promise<void>(resolve => { release = resolve })
    const originalImport = a.library.managed.importFile.bind(a.library.managed)
    vi.spyOn(a.library.managed, 'importFile').mockImplementation(async (...args) => { if (args[0] === join(directory, 'hold.txt')) { entered(); await held } return originalImport(...args) })
    const input = { grantId: grant.grantId, relativePaths: ['first.txt', 'hold.txt', 'last.txt'] }, accepted = await a.execute('library_import', input, 'cancellable-import')
    await started
    const before = await a.batch('cancellable-import'); expect(before.items[0]!.state).toBe('succeeded')
    const cancelled = await a.execute('library_import_cancel', { batchId: before.id }, 'cancel-import-request')
    release()
    await poll(async () => (await a.batch(before.id)).state === 'cancelled')
    const after = await a.batch(before.id)
    expect(after.cancelRequested).toBe(true); expect(after.items.map(item => item.state)).toEqual(['succeeded', 'cancelled', 'not_started'])
    expect(after.items[0]!.entryId).toBe(before.items[0]!.entryId)
    const stored = await a.library.sources.requireEntry(after.items[0]!.entryId!), original = await a.library.sources.resolveLocal(stored.entry)
    expect('filePath' in original && await readFile(original.filePath, 'utf8')).toBe('Real original first.txt')
    expect(await a.execute('library_import', input, 'cancellable-import')).toEqual(accepted)
    expect((await a.imports()).filter(batch => batch.id === before.id)).toHaveLength(1)
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'T05-cancel', status: 'Passed', batchId: before.id, states: after.items.map(item => item.state), retainedEntryId: after.items[0]!.entryId,
      receiptIds: [accepted.operationId, cancelled.operationId], cloudOrModelCalls: 0 })
  })

  it('refuses foreign and unscoped native batches and fabricated import provenance before granting writes or cancellation', async () => {
    const a = await fixture(), directory = join(a.f.root, 'scope-granted'); await mkdir(directory)
    const png = await (await import('sharp')).default({ create: { width: 8, height: 9, channels: 3, background: '#193357' } }).png().toBuffer()
    const nativePng = await (await import('sharp')).default({ create: { width: 8, height: 9, channels: 3, background: '#aaccff' } }).png().toBuffer()
    await writeFile(join(directory, 'owned.png'), png); await writeFile(join(directory, 'native.png'), nativePng)
    const grant = await a.grants.grant({ operationId: 'scope-grant', projectId: a.created.projectId, directory }) as { grantId: string }
    await a.execute('library_import', { grantId: grant.grantId, relativePaths: ['owned.png'] }, 'owned-import')
    await poll(async () => (await a.batch('owned-import')).state === 'completed')
    const owned = (await a.batch('owned-import')).items[0]!, row = await a.library.sources.requireEntry(owned.entryId!)
    const selection = { entryId: row.entry.id, placementId: owned.placementId!, expectedEntryRevision: row.entry.revision, expectedPlacementRevision: row.placements[0]!.revision }
    const other = await a.projects.createProject({ operationId: 'foreign-parent', title: 'Foreign project', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    expect((await a.execute('library_imports', {}, 'foreign-import-list', other)).result).toEqual([])
    await expect(a.execute('library_prepare_asset', selection, 'foreign-prepare', other)).rejects.toThrow('outside the granted project')
    const nativeCancel = vi.spyOn(a.library, 'cancelImport')
    await expect(a.execute('library_import_cancel', { batchId: 'owned-import' }, 'foreign-cancel', other)).rejects.toMatchObject({ code: 'creative_import_scope_invalid' })
    expect(await a.projects.get('operation', 'foreign-cancel')).toBeUndefined()
    await a.library.importGranted({ operationId: 'native-without-project-origin', target: { scope: { kind: 'local' }, folderId: null } }, [{ kind: 'path', path: join(directory, 'native.png') }])
    await poll(async () => (await a.library.batches.get('native-without-project-origin')).state === 'completed')
    const native = (await a.library.batches.get('native-without-project-origin')).items[0]!, nativeRow = await a.library.sources.requireEntry(native.entryId!)
    const nativeSelection = { entryId: nativeRow.entry.id, placementId: native.placementId!, expectedEntryRevision: nativeRow.entry.revision, expectedPlacementRevision: nativeRow.placements[0]!.revision }
    await expect(a.execute('library_prepare_asset', nativeSelection, 'unscoped-prepare')).rejects.toThrow('outside the granted project')
    await expect(a.execute('library_import_cancel', { batchId: 'native-without-project-origin' }, 'fake-cancel')).rejects.toMatchObject({ code: 'creative_import_scope_invalid' })
    await a.projects.commit('forge-receipt', {}, [{ kind: 'operation', id: 'native-without-project-origin', projectId: a.created.projectId, expectedRevision: 0,
      value: { tool: 'library_import', phase: 'completed', scope: { projectId: other.projectId, sessionId: other.sessionId },
        receipt: { operationId: 'native-without-project-origin', projectId: a.created.projectId, sessionId: a.created.sessionId, tool: 'library_import', result: { id: 'native-without-project-origin', scope: { kind: 'local' } } } } }], null)
    await expect(a.execute('library_prepare_asset', nativeSelection, 'forged-prepare')).rejects.toThrow('outside the granted project')
    await expect(a.execute('library_import_cancel', { batchId: 'native-without-project-origin' }, 'forged-cancel')).rejects.toMatchObject({ code: 'creative_import_scope_invalid' })
    expect(nativeCancel).not.toHaveBeenCalled()
    expect((await a.projects.list('link', other.projectId)).some(link => link.value.objectId === row.entry.id)).toBe(false)
    expect((await a.projects.list('link', a.created.projectId)).some(link => link.value.objectId === nativeRow.entry.id)).toBe(false)
    // The same physical bytes may be deduplicated across projects, but each
    // project must prove its own admitted grant/import before preparing them.
    const ownPrepared = await a.execute('library_prepare_asset', selection, 'first-project-prepare')
    const otherGrant = await a.grants.grant({ operationId: 'other-project-grant', projectId: other.projectId, directory }) as { grantId: string }
    await a.execute('library_import', { grantId: otherGrant.grantId, relativePaths: ['owned.png'] }, 'other-owned-import', other)
    await poll(async () => (await a.library.batches.get('other-owned-import')).state === 'completed')
    const independentlyImported = (await a.library.batches.get('other-owned-import')).items[0]!
    expect(independentlyImported.entryId).toBe(row.entry.id); expect(independentlyImported.reusedExisting).toBe(true)
    const otherPrepared = await a.execute('library_prepare_asset', selection, 'other-project-prepare', other)
    expect((otherPrepared.result as AssetItem).id).toBe((ownPrepared.result as AssetItem).id)
    expect((await a.projects.list('link', other.projectId)).find(link => link.value.objectId === row.entry.id)!.value.access).toBe('write')
    expect((await a.projects.list('link', other.projectId)).find(link => link.value.objectId === (otherPrepared.result as AssetItem).id)!.value.access).toBe('write')
    expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'T05-scope', status: 'Passed', foreignProjectId: other.projectId, nativeBatchWithoutCreativeAdmission: native.id,
      rejected: ['foreign-entry-write', 'foreign-batch-cancel', 'unscoped-entry-write', 'unscoped-batch-cancel', 'mismatched-scope-receipt-entry-write', 'mismatched-scope-receipt-batch-cancel'], nativeCancellationCalls: 0,
      independentlyGrantedDeduplicatedImportAllowed: true, sharedEntryId: row.entry.id, sharedAssetId: (otherPrepared.result as AssetItem).id })
  })

  it('does not append whitespace-only native assistant messages while preserving nonempty text and already stored history exactly', async () => {
    const a = await fixture(), legacy = { id: 'old-empty-bubble', role: 'assistant' as const, text: '\n\n' }
    await a.projects.appendMessage(a.created.sessionId, legacy, 'old-history')
    const messages: RuntimeMessage[] = [
      { id: 'empty-new', role: 'assistant', parts: [{ type: 'text', text: ' \n\t' }, { type: 'tool', callId: 'only-tool' }] },
      { id: 'tool-new', role: 'assistant', parts: [{ type: 'tool', callId: 'tool-only' }, { type: 'step-start' }] },
      { id: 'real-new', role: 'assistant', parts: [{ type: 'text', text: '  Actual answer\n' }, { type: 'text', text: '继续回答  ' }] },
    ]
    // Exercise the public input path so Main creates its complete scheduler,
    // runtime context and real conversation projection. Only the native process
    // boundary is replaced; production answer storage and SQLite remain real.
    vi.spyOn(OpenCodeRuntimeAdapter.prototype, 'start').mockResolvedValue()
    vi.spyOn(OpenCodeRuntimeAdapter.prototype, 'createSession').mockResolvedValue('ses_whitespace')
    vi.spyOn(OpenCodeRuntimeAdapter.prototype, 'listSessions').mockResolvedValue([])
    vi.spyOn(OpenCodeRuntimeAdapter.prototype, 'events').mockImplementation(async function* (signal) { await new Promise<void>(resolve => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }) }) })
    const nativeSend = vi.spyOn(OpenCodeRuntimeAdapter.prototype, 'send').mockImplementation(async (_sessionId, _text, inputId) => [{ id: inputId!, role: 'user', parts: [] }, ...messages])
    a.harness.d.resolveModel = async () => ({ binding: { providerId: 'test-local', modelId: 'test-local', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: a.f.notCalled })
    a.harness.d.runtimeExecutable = async () => 'unused-native-test-process.exe'
    a.harness.d.runtimeCheck = async () => ({ installed: true, state: 'ready', version: '1.19.5' })
    const settings = await a.harness.settings()
    await a.harness.request({ type: 'saveSettings', operationId: 'native-answer-selected-model', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'test-local-answer-model' } })
    const request = { type: 'send' as const, sessionId: a.created.sessionId, text: 'Check native answer text.', operationId: 'native-answer' }
    const receipt = await a.harness.request(request)
    await poll(async () => { const phase = (await a.projects.get('operation', request.operationId))?.value.phase; expect(phase).not.toBe('failed_before_submit'); return phase === 'completed' })
    expect(await a.harness.request(request)).toEqual(receipt)
    expect(nativeSend).toHaveBeenCalledTimes(1)
    const saved = (await a.projects.session(a.created.sessionId)).value.messages.filter(message => message.role === 'assistant')
    expect(saved.map(message => message.id)).toEqual(['old-empty-bubble', 'real-new'])
    expect(saved[0]!.text).toBe(legacy.text); expect(saved[1]!.text).toBe('  Actual answer\n\n继续回答  ')
    const projected = (await a.harness.request({ type: 'conversationEvents', sessionId: a.created.sessionId })).result as { events: { type: string; messageId?: string; final?: boolean }[] }
    expect(projected.events.filter(event => event.type === 'assistant_text')).toMatchObject([{ messageId: 'real-new', final: true }])
    proofs.push({ id: 'runtime-answer-whitespace', status: 'Passed', oldHistoryPreserved: true, newWhitespaceMessages: 0, nonemptyTextPreserved: true, exactReplayDidNotDuplicate: true })
  })
})

import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultLegacyVideoToolSettings } from '@hoodmagic/storage'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import type { AnimationDeletionImpact, AnimationDocument, AnimationRender } from '../../shared/animation/contracts'
import { createAnimationContent } from '../../shared/animation/model'
import type { AnimationAdoptionRequest } from '../../shared/animation/adoption'
import { resolveAssetOriginal } from '../assets/AssetOriginalResolver'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { getWorkflowFilePath } from '../workflows/workflowRepositorySupport'
import { AnimationAdoptionService } from './AnimationAdoptionService'
import { createAnimationManagedAssets } from './AnimationManagedAssets'
import { schemaForNativeResult } from '../creative/tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from '../creative/tools/CreativeDomainToolContract'
import { authoritativePreflightProof } from '../persistence/AuthoritativePreflightRefusal'

const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); vi.restoreAllMocks() })

/** Reads a complete V2 profile through the real migration and adopts a locally
 * registered frozen render. No creative parent, model or renderer is required.
 */
async function fixture(separateOwner = true) {
  const parent = resolve('../../tmp/creative-harness/legacy-animation-adoption'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'profile-')), dataPath = join(root, 'data.json'), workspaceItemId = 'legacy-visible-canvas', workflowOwnerId = separateOwner ? 'legacy-folder-workflow-owner' : workspaceItemId
  const now = '2026-07-15T09:00:00.000Z'
  const legacy = { version: 2, settings: createDefaultLegacyVideoToolSettings(),
    folders: [{ id: 'legacy-folder', name: 'Original user grouping', createdAt: now, updatedAt: now, sortOrder: 0 }],
    workspaceItems: [{ id: workspaceItemId, kind: 'canvas', title: 'Original Canvas title', folderId: 'legacy-folder', workflowOwnerId, sortOrder: 0, createdAt: now, updatedAt: now }],
    activeWorkspaceItem: { id: workspaceItemId, kind: 'canvas' }, tasks: [], assetCache: { groups: [], items: [], updatedAt: now }, pendingProjectCleanups: [],
  }
  await writeFile(dataPath, JSON.stringify(legacy))
  const data = new VideoToolDataStore(dataPath), migrated = await data.readStrict()
  expect(migrated.version).toBe(4); expect(await data.getCanvasWorkflowOwner(workspaceItemId)).toBe(workflowOwnerId)
  const store = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanup.push(() => store.close())
  const projects = new CreativeProjectService(store, data), workflows = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('No network, dialog, supplier, model or render execution is authorized.') })
  const library = new WorkbenchLibraryService({ dataDirectory: root, store, readData: () => data.readStrict(), transactData: update => data.transact(update), getTextItem: async () => undefined,
    listCloudConnections: async () => [], listControlledArtifacts: async () => [], cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden,
    dialog: { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden },
  }); cleanup.push(() => library.dispose()); await library.initialize()
  const bytes = await sharp({ create: { width: 64, height: 48, channels: 4, background: '#176d55' } }).png().toBuffer(), sourcePath = join(root, 'completed-original.png')
  await writeFile(sourcePath, bytes)
  const original = (await library.managed.importFile(sourcePath)).content
  const [registered] = await store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: original.id }, title: 'Frozen animation original', contentKind: 'image', createdAt: original.createdAt,
    metadata: { availability: 'available', mimeType: original.mimeType, sizeBytes: original.sizeBytes, width: 64, height: 48 }, placements: [{ scope: { kind: 'local' }, folderId: null }],
  }] } })
  const content = { ...createAnimationContent('Frozen animation original', 'title', key => `legacy-animation-${key}`), width: 64, height: 48 }
  await store.workbench({ type: 'animationCall', input: { type: 'create', input: { operationId: 'native-animation-source', animationId: 'native-animation-source', content } } })
  const render: AnimationRender = { id: 'completed-legacy-animation-render', animationId: 'native-animation-source', sourceRevision: 1, sourceHash: createHash('sha256').update(content.source).digest('hex'), environment: 'local-frozen-render-fixture', format: 'png', snapshot: content,
    state: 'succeeded', completedFrames: 1, totalFrames: 1, contentId: original.id, entryId: registered!.entry.id, createdAt: original.createdAt, updatedAt: original.createdAt,
  }
  await store.workbench({ type: 'animationCall', input: { type: 'renderPut', input: { requestFingerprint: 'native-frozen-render', render } } })
  const core = { readVideoToolData: () => data.readStrict(), getWorkbenchLibraryService: () => library } as unknown as MainCoreRuntime
  const service = new AnimationAdoptionService({ core, projects, workflows: { getWorkflowRepository: () => workflows } as unknown as MainWorkflowRuntime })
  const workflow = await workflows.getPrimaryWorkflow(workflowOwnerId)
  const request: AnimationAdoptionRequest = { operationId: 'adopt-frozen-animation', renderId: render.id, target: { kind: 'canvas', workspaceItemId, expectedGraphRevision: workflow.revision } }
  const humanNode = (id: string) => ({ id, type: 'prompt' as const, position: { x: 5, y: 6 }, data: { label: 'Human source', text: 'Keep the original human edit' } })
  return { root, dataPath, migrated, data, store, projects, workflows, forbidden, library, original, bytes, render, service, workflow, request, workspaceItemId, workflowOwnerId, humanNode }
}

describe('animation adoption preserves migrated Canvas task and graph owner identities', () => {
  it('keeps adopted and newly exported media readable after permanently deleting editable source', async () => {
    const f = await fixture(), first = await f.service.adopt(f.request)
    validateNativeDomainSchema(schemaForNativeResult('animation_adopt')!,first)
    const trashed = await f.store.workbench({ type: 'animationCall', input: { type: 'trash', input: { operationId: 'trash-source', animationId: f.render.animationId, expectedRevision: 1 } } }) as AnimationDocument
    const impact = await f.store.workbench({ type: 'animationCall', input: { type: 'deletionImpact', input: { animationId: f.render.animationId } } }) as AnimationDeletionImpact
    expect(impact.canPurge).toBe(true)
    await f.store.workbench({ type: 'animationCall', input: { type: 'purge', input: { operationId: 'purge-source', animationId: f.render.animationId, expectedRevision: trashed.revision, impactFingerprint: impact.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_ANIMATION' } } })
    const archived = await f.store.workbench({ type: 'animationCall', input: { type: 'renderGet', input: { renderId: f.render.id } } }) as AnimationRender
    expect(archived).toEqual(f.render)
    const graph = await f.workflows.getWorkflow(f.workflow.id), node = graph.nodes.find(item => item.id === first.nodeId)
    expect(node?.type).toBe('image_asset')
    const again = await f.service.adopt({ ...f.request, operationId: 'adopt-retained-render-again', target: { kind: 'canvas', workspaceItemId: f.workspaceItemId, expectedGraphRevision: graph.revision } })
    expect(again.contentId).toBe(f.original.id)
    const original = await f.library.managed.resolve(f.original.id)
    expect(await readFile(original.filePath)).toEqual(f.bytes)
    const exportDirectory = await mkdtemp(join(resolve(f.root, '..'), 'retained-export-')), target = join(exportDirectory, 'export-after-source-purge.png')
    const assets = createAnimationManagedAssets({ library: f.library, store: f.store, dataDirectory: f.root, dialog: { showOpenDialog: f.forbidden, showSaveDialog: vi.fn(async () => ({ canceled: false, filePath: target })) } })
    await assets.exportFile(archived)
    expect(await readFile(target)).toEqual(f.bytes)
    expect(await f.store.workbench({ type: 'animationCall', input: { type: 'get', input: { animationId: f.render.animationId } } })).toBeUndefined()
    expect(f.forbidden).not.toHaveBeenCalled()
  })
  it.each([true, false])('adopts the exact managed original without renaming the task (separate workflow owner: %s)', async separateOwner => {
    const f = await fixture(separateOwner), native = vi.spyOn(f.workflows, 'applyCanvasCommand'), receipt = await f.service.adopt(f.request)
    expect(receipt).toMatchObject({ workspaceItemId: f.workspaceItemId, animationId: f.render.animationId, sourceRevision: 1, renderId: f.render.id, contentId: f.original.id, entryId: f.render.entryId, graphRevision: f.workflow.revision + 1 })
    expect(native).toHaveBeenCalledOnce(); expect(native.mock.calls[0]![0].workflowId).toBe(f.workflow.id)
    expect(f.workflow.id).toBe(createPrimaryWorkflow(f.workflowOwnerId).id)
    const graph = await f.workflows.getWorkflow(f.workflow.id), current = await f.data.readStrict(), node = graph.nodes.find(node => node.id === receipt.nodeId)!
    expect(graph.projectId).toBe(f.workflowOwnerId); expect(graph.nodes).toHaveLength(f.workflow.nodes.length + 1)
    expect(node).toMatchObject({ type: 'image_asset', data: { name: f.render.snapshot.title } })
    if (node.type !== 'image_asset') throw new Error('The adopted original must be a native image asset node.')
    const asset = current.assetCache.items.find(asset => asset.id === node.data.assetId)!
    expect(asset).toMatchObject({ contentHash: f.original.sha256, sizeBytes: f.original.sizeBytes, mimeType: f.original.mimeType, librarySelection: { entryId: f.render.entryId, origin: 'local' } })
    const resolved = await resolveAssetOriginal(asset, { managed: f.library.managed })
    expect(await readFile(resolved.filePath)).toEqual(f.bytes)
    expect(current.workspaceItems).toEqual(f.migrated.workspaceItems); expect(current.folders).toEqual(f.migrated.folders)
    expect(current.activeWorkspaceItem).toEqual(f.migrated.activeWorkspaceItem)
    expect((await new VideoToolDataStore(f.dataPath).readStrict()).workspaceItems).toEqual(f.migrated.workspaceItems)
    if (separateOwner) expect(existsSync(getWorkflowFilePath(join(f.root, 'workflows'), createPrimaryWorkflow(f.workspaceItemId).id))).toBe(false)
    expect(await f.service.adopt(f.request)).toEqual(receipt); expect(native).toHaveBeenCalledOnce()
    expect(await f.store.listActiveRunReferences()).toEqual([])
    expect(f.forbidden).not.toHaveBeenCalled()
  })

  it('rejects a stale graph revision before preparing the asset and preserves the human graph and original task', async () => {
    const f = await fixture(), human = await f.workflows.applyCanvasCommand({ commandId: 'human-before-adoption', workflowId: f.workflow.id, expectedGraphRevision: f.workflow.revision, operations: [{ type: 'add_nodes', nodes: [f.humanNode('human-draft')] }] })
    const asset = vi.spyOn(f.library, 'prepareAsset'), native = vi.spyOn(f.workflows, 'applyCanvasCommand'), beforeData = await f.data.readStrict()
    await expect(f.service.adopt(f.request)).rejects.toThrow('target Canvas changed')
    expect(asset).not.toHaveBeenCalled(); expect(native).not.toHaveBeenCalled()
    expect(await f.workflows.getWorkflow(f.workflow.id)).toEqual(human.workflow)
    expect((await f.data.readStrict()).workspaceItems).toEqual(beforeData.workspaceItems)
    expect((await f.data.readStrict()).assetCache).toEqual(beforeData.assetCache)
    expect(existsSync(getWorkflowFilePath(join(f.root, 'workflows'), createPrimaryWorkflow(f.workspaceItemId).id))).toBe(false)
    expect(await f.projects.replay(f.request.operationId, f.request)).toBeUndefined()
    const retry: AnimationAdoptionRequest = { ...f.request, operationId: 'human-approved-current-adoption', target: { kind: 'canvas', workspaceItemId: f.workspaceItemId, expectedGraphRevision: human.graphRevision } }
    const receipt = await f.service.adopt(retry), graph = await f.workflows.getWorkflow(f.workflow.id)
    for (const node of human.workflow.nodes) expect(graph.nodes.find(current => current.id === node.id)).toEqual(node)
    expect(graph.nodes.some(node => node.id === receipt.nodeId)).toBe(true)
    expect(graph.projectId).toBe(f.workflowOwnerId); expect(receipt.workspaceItemId).toBe(f.workspaceItemId)
    expect(f.forbidden).not.toHaveBeenCalled()
  })

  it('rejects a nonexistent primary graph version without materializing an empty Canvas or freezing a selection', async () => {
    const f = await fixture(), path = getWorkflowFilePath(join(f.root, 'workflows'), f.workflow.id)
    await f.workflows.deletePrimaryWorkflow(f.workflowOwnerId)
    const prepare = vi.spyOn(f.library, 'prepareAsset'), workbench = vi.spyOn(f.store, 'workbench')
    const request: AnimationAdoptionRequest = { ...f.request, target: { kind: 'canvas', workspaceItemId: f.workspaceItemId, expectedGraphRevision: 1 } }
    let refused: unknown
    try { await f.service.adopt(request) } catch (error) { refused = error }
    expect(authoritativePreflightProof(refused)).toEqual({ source: 'animation', code: 'workflow_revision_conflict', path: '$.target.expectedGraphRevision' })
    expect(existsSync(path)).toBe(false); expect(prepare).not.toHaveBeenCalled()
    expect(workbench.mock.calls.filter(([command]) => command.type === 'retainContentRoot')).toEqual([])
    expect(await f.projects.replay(`${request.operationId}:selection`, { request, contentId: f.original.id })).toBeUndefined()
  })

  it('keeps native CAS protection if a human changes the legacy graph after asset preparation', async () => {
    const f = await fixture(), prepare = f.library.prepareAsset.bind(f.library)
    let human: Awaited<ReturnType<WorkflowRepository['applyCanvasCommand']>> | undefined
    vi.spyOn(f.library, 'prepareAsset').mockImplementation(async input => {
      const asset = await prepare(input)
      human = await f.workflows.applyCanvasCommand({ commandId: 'human-during-adoption', workflowId: f.workflow.id, expectedGraphRevision: f.workflow.revision, operations: [{ type: 'add_nodes', nodes: [f.humanNode('racing-human-draft')] }] })
      return asset
    })
    await expect(f.service.adopt(f.request)).rejects.toThrow()
    expect(human).toBeDefined(); expect(await f.workflows.getWorkflow(f.workflow.id)).toEqual(human!.workflow)
    expect(human!.workflow.nodes).toHaveLength(f.workflow.nodes.length + 1)
    expect(human!.workflow.nodes.some(node => node.type === 'prompt' && node.data.text === 'Keep the original human edit')).toBe(true)
    expect((await f.data.readStrict()).workspaceItems).toEqual(f.migrated.workspaceItems)
    expect(await f.projects.replay(f.request.operationId, f.request)).toBeUndefined()
    expect(existsSync(getWorkflowFilePath(join(f.root, 'workflows'), createPrimaryWorkflow(f.workspaceItemId).id))).toBe(false)
    expect(f.forbidden).not.toHaveBeenCalled()
  })

  it('recovers a lost adoption receipt on the original graph after a human edit without duplicating or reverting the node', async () => {
    const f = await fixture(), commit = f.projects.commit.bind(f.projects)
    let loseOnce = true
    vi.spyOn(f.projects, 'commit').mockImplementation(async (operationId, ...args) => {
      if (operationId === f.request.operationId && loseOnce) { loseOnce = false; throw new Error('Lost final adoption receipt after native graph commit') }
      return commit(operationId, ...args)
    })
    await expect(f.service.adopt(f.request)).rejects.toThrow('Lost final adoption receipt')
    const adopted = await f.workflows.getWorkflow(f.workflow.id), node = adopted.nodes.find(node => node.type === 'image_asset')!
    expect(node).toBeDefined()
    const human = await f.workflows.applyCanvasCommand({ commandId: 'human-moves-adopted-node', workflowId: adopted.id, expectedGraphRevision: adopted.revision, operations: [{ type: 'move_nodes', positions: { [node.id]: { x: 700, y: 900 } } }] })
    const native = vi.spyOn(f.workflows, 'applyCanvasCommand'), receipt = await f.service.adopt(f.request)
    expect(receipt).toMatchObject({ workspaceItemId: f.workspaceItemId, nodeId: node.id, contentId: f.original.id, graphRevision: adopted.revision })
    expect(native).not.toHaveBeenCalled(); expect(await f.workflows.getWorkflow(f.workflow.id)).toEqual(human.workflow)
    expect(human.workflow.projectId).toBe(f.workflowOwnerId); expect(human.workflow.nodes).toHaveLength(f.workflow.nodes.length + 1)
    expect(human.workflow.nodes.find(current => current.id === node.id)!.position).toEqual({ x: 700, y: 900 })
    expect(await f.service.adopt(f.request)).toEqual(receipt); expect(native).not.toHaveBeenCalled()
    expect((await f.data.readStrict()).workspaceItems).toEqual(f.migrated.workspaceItems)
    expect(existsSync(getWorkflowFilePath(join(f.root, 'workflows'), createPrimaryWorkflow(f.workspaceItemId).id))).toBe(false)
    const managed = await f.library.managed.resolve(f.original.id)
    expect(await readFile(managed.filePath)).toEqual(f.bytes)
    expect(f.forbidden).not.toHaveBeenCalled()
  })
})

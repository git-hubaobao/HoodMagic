import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationDocument, AnimationRender } from '../../shared/animation/contracts'
import type { AnimationAdoptionRequest } from '../../shared/animation/adoption'
import type { DirectorExport, DirectorScene } from '../../shared/workbench/director'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import type { StoryboardCellAddress, StoryboardDocument } from '../../shared/workbench/storyboardContracts'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { AnimationService } from '../animation/AnimationService'
import { AnimationAdoptionService } from '../animation/AnimationAdoptionService'
import { createAnimationManagedAssets } from '../animation/AnimationManagedAssets'
import { freezeAnimationEnvironment } from '../animation/AnimationEnvironmentSnapshot'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { DirectorSceneService } from '../workbench/director/DirectorSceneService'
import { DirectorExportCoordinator } from '../workbench/director/DirectorExportCoordinator'
import { DirectorReferenceService, directorReferenceOperationId } from '../workbench/director/DirectorReferenceService'
import { StoryboardDocumentService } from '../workbench/storyboard/StoryboardDocumentService'
import { StoryboardMediaService } from '../workbench/storyboard/StoryboardMediaService'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { GoalEvaluation, GoalNativeReader, GoalNativeRef, GoalProposal } from './CreativeGoalTypes'
import { readGoalNativeRenderAdoptions, readGoalNativeRenderCreation, readGoalNativeRenderSource } from './CreativeGoalNativeRenderProof'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
import type { NativeObservationResult } from './tools/NativeMediaObservation'
import type { ObservationReviewIdentity } from './CreativeObservationReviews'

type Domain = 'animation' | 'director'
const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const out = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/goal-native-render')
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const object = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const boundary = {
  deterministicNativeMain: 'Passed', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
  details: 'Real SQLite, native AnimationService/DirectorExportCoordinator render lifecycle, managed publication, native Canvas/Chat/Storyboard adoption, Main proof ports and full-goal reader. Local deterministic pixel-producing callbacks replace Chromium/GPU rendering; no model, supplier, HTTP, cloud, dialog or recovery receipt executes. Existing real-render evidence remains a separately recorded layer.',
} as const
async function evidence(name: string, value: unknown) { await mkdir(out, { recursive: true }); await writeFile(join(out, name), JSON.stringify(value, null, 2)) }
const environment = () => freezeAnimationEnvironment({ version: 1, compiler: { name: 'typescript', version: '5.8.3' }, renderer: { engine: 'HoodMagic Canvas2D', version: '1', electron: 'deterministic-goal-fixture', chromium: 'deterministic-goal-fixture', platform: 'win32', arch: 'x64' }, encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: '4.1.0', version: 'unused-PNG-goal-fixture', sha256: 'a'.repeat(64) }, fonts: [{ family: 'Arial', fileName: 'arial.ttf', source: 'Windows system font', sha256: 'b'.repeat(64) }], libraries: [{ name: 'AnimationContext', version: '1' }] })

async function fixture(domain: Domain) {
  const parent = resolve('../../tmp/creative-harness/native-render-goal'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, `${domain}-`)), databasePath = join(root, 'generation.sqlite')
  const data = new VideoToolDataStore(join(root, 'data.json')); await data.transact(current => current)
  const store = new SqliteGenerationRepository(databasePath); cleanup.push(() => store.close())
  const projects = new CreativeProjectService(store, data), repository = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('No model, supplier, network, cloud or user dialog is authorized by native render provenance tests.') })
  const dialog = { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden }
  const library = new WorkbenchLibraryService({ dataDirectory: root, store, readData: () => data.readStrict(), transactData: update => data.transact(update), getTextItem: async () => undefined, listCloudConnections: async () => [], listControlledArtifacts: async () => [...await store.listControlledArtifacts()], cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, dialog })
  cleanup.push(() => library.dispose()); await library.initialize()
  const storyboard = new StoryboardDocumentService(store, () => {}), media = new StoryboardMediaService(store, library, () => {}), scenes = new DirectorSceneService(store, () => {})
  const exports = new DirectorExportCoordinator({ dataDirectory: root, store, managed: library.managed, verifyTextures: async () => {}, changed: () => {}, libraryChanged: () => library.notifyContentPublished(),
    render: async (snapshot, directory, signal, progress) => {
      signal.throwIfAborted(); await progress({ state: 'rendering', completedFrames: 1 })
      const originalPath = join(directory, 'original.png'), thumbnailPath = join(directory, 'thumbnail.png')
      await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 4, background: '#247860' } }).png().toFile(originalPath)
      await sharp(originalPath).resize({ width: 80, height: 80, fit: 'inside' }).png().toFile(thumbnailPath)
      await progress({ state: 'verifying', completedFrames: 1 }); return { originalPath, thumbnailPath }
    },
  }); cleanup.push(() => exports.dispose())
  const references = new DirectorReferenceService({ dataDirectory: root, store, library, readData: () => data.readStrict(), transactData: update => data.transact(update), getCanvas: async id => repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(id)), applyCommand: command => repository.applyCanvasCommand(command) })
  cleanup.push(() => references.dispose())
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#247860' } }).png().toBuffer(), rgba = await sharp(png).raw().toBuffer()
  const animation = new AnimationService({ persistence: { execute: input => store.workbench({ type: 'animationCall', input }) }, assets: createAnimationManagedAssets({ library, store, dialog, dataDirectory: root }), directory: join(root, 'animation'), captureEnvironment: async () => environment(), createFrames: async () => ({ frame: async () => ({ rgba, png }), dispose: async () => {} }) })
  cleanup.push(() => animation.dispose())
  const core = { readVideoToolData: () => data.readStrict(), getVideoToolDataStore: () => data, getVideoToolDataDir: () => root, getWorkbenchLibraryService: () => library, getGenerationStorageRuntime: () => ({ writable: true, workbenchStore: store, store }),
    getStoryboardRuntime: () => ({ api: { createStoryboardBook: storyboard.create, getStoryboardBook: storyboard.get, applyStoryboardCommand: storyboard.apply, attachStoryboardLibrarySelection: media.attachLibrary, attachStoryboardDirectorExport: media.attachDirector, listStoryboardCellVersions: (input: StoryboardCellAddress) => store.workbench({ type: 'listStoryboardCellVersions', input }) } }),
    getDirectorRuntime: () => ({ scenes, api: { createDirectorScene: scenes.create.bind(scenes), getDirectorScene: scenes.get.bind(scenes), saveDirectorScene: scenes.save.bind(scenes), startDirectorExport: exports.start.bind(exports), getDirectorExport: exports.get.bind(exports), attachDirectorExport: references.attach.bind(references) } }),
  } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => repository, getGenerationRuntimeHost: () => ({ queries: { requireRun: forbidden } }) } as unknown as MainWorkflowRuntime
  const chatText = new ChatTextService({ store, chatExists: async id => (await data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText }), adoption = new AnimationAdoptionService({ core, workflows, projects })
  const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation })
  const harness = new CreativeHarnessService({ projects, ports, animation, deliveryVerifier: verifier, adoptAnimation: input => adoption.adopt(input), directory: join(root, 'creative'), extensions: new CreativeExtensions({ projects, root: join(root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: forbidden, runtimeCheck: forbidden, runtimeExecutable: forbidden })
  cleanup.push(() => harness.close())
  const settings = await harness.settings(); await harness.request({ type: 'saveSettings', operationId: `${domain}-automatic-review`, expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  const created = await projects.createProject({ operationId: `${domain}-native-render-project`, title: 'Native render exact provenance', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const rootTurnId = `${domain}-native-render-root`, text = '真实渲染原件后分别采用到画板、独立聊天和分镜本，观察确切原件；保留可续改源文档与确切原件身份。', session = await projects.session(created.sessionId)
  await projects.commit(`${rootTurnId}:admit`, {}, [
    { kind: 'operation', id: rootTurnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, inputId: `${rootTurnId}-input`, text, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: text, nativeGoalMessageId: `${rootTurnId}-message`, nativeModelBinding: { modelId: 'unsubmitted-preparation-fixture' }, settings: { reviewPolicy: 'automatic' } }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: `${rootTurnId}-message`, turnId: rootTurnId, role: 'user', text, createdAt: '2026-11-13T00:00:00Z' }] } },
  ], null)
  const scope = (operationId: string): CreativeToolScope => ({ ...created, operationId })
  const native = harness as unknown as { executeNativeAnimation(scope: CreativeToolScope, tool: string, args: Record<string, unknown>): Promise<CreativeToolReceipt>; executeAnimationTransfer(scope: CreativeToolScope, tool: string, args: Record<string, unknown>): Promise<CreativeToolReceipt> }
  const execute = async (tool: string, args: Record<string, unknown>, id: string) => {
    const receipt = tool === 'animation_adopt' ? await native.executeAnimationTransfer(scope(id), tool, args) : tool.startsWith('animation_') ? await native.executeNativeAnimation(scope(id), tool, args) : await harness.business.execute(tool, args, scope(id))
    const turn = (await projects.get('operation', rootTurnId))!
    await projects.commit(`${id}:admitted-tool-membership`, {}, [{ kind: 'operation', id: turn.id, projectId: created.projectId, expectedRevision: turn.revision, value: { ...turn.value, toolOperationIds: [...turn.value.toolOperationIds as string[], id] } }], null)
    return receipt
  }
  const canvas = (await execute('project_create_task', { kind: 'canvas', title: 'Real target Canvas' }, `${domain}-canvas`)).result as { workspaceItemId: string }, chat = (await execute('project_create_task', { kind: 'chat', title: 'Real target Chat' }, `${domain}-chat`)).result as { workspaceItemId: string }
  const book = (await execute('storyboard_create', { title: 'Real formal target Storyboard' }, `${domain}-storyboard`)).result as StoryboardDocument
  const imageColumn = book.columns.find(column => column.kind === 'image')!, cell = book.cells.find(cell => cell.columnId === imageColumn.columnId)!, address = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
  const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'source', kind: domain === 'animation' ? 'animation_render' : 'director_export', source: 'created' }, { id: 'canvas', kind: 'canvas_node', source: 'created' }, { id: 'chat', kind: 'task', source: 'existing', ref: { kind: 'task', id: chat.workspaceItemId } }, { id: 'cell', kind: 'storyboard_cell', source: 'existing', ref: { kind: 'storyboard_cell', id: cell.cellId, parentId: book.book.bookId } }], requirements: [{ id: 'terminal', kind: 'task_terminal', sourceSlot: 'source' }, { id: 'original', kind: 'originals', sourceSlot: 'source', count: 1 }, ...['canvas', 'chat', 'cell'].map(targetSlot => ({ id: `adopted-${targetSlot}`, kind: 'adopted' as const, sourceSlot: 'source', candidateIndex: 0, targetSlot }))] }
  const decision = await harness.goals.propose(scope(`${domain}-goal-proposal`), rootTurnId, proposal)
  await harness.goals.answerHuman({ operationId: `${domain}-complete-checklist-confirmed`, projectId: created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
  const goal = (await harness.goals.read(created.projectId, rootTurnId))!, ref = { rootTurnId, hash: goal.hash, generation: goal.generation }, context = { ...created, rootTurnId, hash: goal.hash }
  const reader = (harness as unknown as { goalReader: GoalNativeReader }).goalReader
  let owner: AnimationDocument | DirectorScene
  if (domain === 'animation') {
    const initial = (await execute('animation_create', { title: 'Exact native Animation', template: 'title' }, 'native-animation-create')).result as AnimationDocument
    owner = (await execute('animation_save', { animationId: initial.id, expectedRevision: initial.revision, content: { ...initial.content, width: 16, height: 16, frameCount: 2, layers: [], source: 'function render(context: AnimationContext) {}' } }, 'native-animation-save')).result as AnimationDocument
  } else {
    const initial = (await execute('director_create', { title: 'Exact native Director' }, 'native-director-create')).result as DirectorScene
    owner = (await execute('director_save', { sceneId: initial.id, expectedRevision: initial.revision, content: { ...initial.content, title: 'Edited frozen Director source' } }, 'native-director-save-before-render')).result as DirectorScene
  }
  const produce = async (id: string) => {
    const receipt = domain === 'animation' ? await execute('animation_render', { animationId: owner.id, expectedRevision: owner.revision, format: 'png', frame: 0 }, id) : await execute('director_render', { sceneId: owner.id, expectedRevision: owner.revision, shotId: (owner as DirectorScene).content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 }, id)
    const accepted = receipt.result as AnimationRender | DirectorExport
    let source!: AnimationRender | DirectorExport
    await vi.waitFor(async () => { source = domain === 'animation' ? (await animation.renders(owner.id)).find(value => value.id === accepted.id)! : await exports.get(accepted.id); expect(source.state).toBe(domain === 'animation' ? 'succeeded' : 'completed') }, { timeout: 15000, interval: 20 })
    return { id, receipt, source, ref: { kind: domain === 'animation' ? 'animation_render' as const : 'director_export' as const, id: source.id } }
  }
  const source = await produce(`${domain}-original-producer`)
  await harness.goals.bindCreated(scope(`${domain}-source-binding`), ref, 'source', source.id, 0)
  const workflow = await repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(canvas.workspaceItemId))
  const adopt = async (target: AnimationAdoptionRequest['target'] | { kind: 'chat'; workspaceItemId: string; expectedDraftRevision: number }, id: string, from = source) => domain === 'animation' ? execute('animation_adopt', { animationId: owner.id, renderId: from.source.id, target }, id) : target.kind === 'storyboard' ? execute('storyboard_attach_director', { target: target.target, expectedValueRevision: target.expectedValueRevision, role: target.role, ...(target.slotId ? { slotId: target.slotId } : {}), exportId: from.source.id }, id) : execute('director_attach', { exportId: from.source.id, target }, id)
  const canvasOperationId = `${domain}-canvas-adoption`, canvasReceipt = await adopt({ kind: 'canvas', workspaceItemId: canvas.workspaceItemId, expectedGraphRevision: workflow.revision }, canvasOperationId)
  const nodeId = String(object(canvasReceipt.result).nodeId), targetCanvas: GoalNativeRef = { kind: 'canvas_node', id: nodeId, parentId: workflow.id }
  await harness.goals.bindCreated(scope(`${domain}-canvas-binding`), ref, 'canvas', canvasOperationId, 0)
  const chatItem = (await data.readStrict()).workspaceItems.find(item => item.id === chat.workspaceItemId)!
  const chatReceipt = await adopt(domain === 'animation' ? { kind: 'chat', workspaceItemId: chat.workspaceItemId } : { kind: 'chat', workspaceItemId: chat.workspaceItemId, expectedDraftRevision: chatItem.kind === 'chat' ? chatItem.videoDraftRevision ?? 0 : 0 }, `${domain}-chat-adoption`)
  const cellReceipt = await adopt({ kind: 'storyboard', target: address, expectedValueRevision: cell.valueRevision, role: 'reference_image' }, `${domain}-cell-adoption`)
  const evaluations: GoalEvaluation[] = [], evaluate = async () => { const result = await harness.goals.evaluateRoot(created.projectId, rootTurnId, true); evaluations.push(result); return result }
  return { domain, root, databasePath, data, store, projects, repository, library, forbidden, animation, exports, references, storyboard, media, harness, ports, verifier, created, rootTurnId, scope, context, reader, execute, owner, source, produce, adopt, canvas, chat, cell, address, book, canvasOperationId, canvasReceipt, chatReceipt, cellReceipt, targetCanvas, evaluations, evaluate }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function run(domain: Domain, name: string, action: (f: Fixture) => Promise<void>) {
  const f = await fixture(domain)
  try { await action(f) } catch (error) { await evidence(`${name}-failure-${Date.now()}.json`, { status: 'Failed', boundary, error: String(error), stack: error instanceof Error ? error.stack : undefined, profileDirectory: f.root, evaluations: f.evaluations, operations: await f.projects.list('operation', f.created.projectId), workflow: await f.repository.getWorkflow(f.targetCanvas.parentId!) }); throw error }
}
async function replaceGoal(f: Fixture, proposal: GoalProposal, id: string) {
  const previous = (await f.harness.goals.read(f.created.projectId, f.rootTurnId))!, decision = (await f.projects.get('document', previous.decisionId))!
  await f.harness.goals.reviseHuman({ operationId: `${id}:revise-complete-checklist`, projectId: f.created.projectId, decisionId: decision.id, expectedRevision: decision.revision, answer: 'revise_complete_checklist' })
  const next = await f.harness.goals.propose(f.scope(`${id}:proposal`), f.rootTurnId, proposal)
  await f.harness.goals.answerHuman({ operationId: `${id}:confirm-complete-checklist`, projectId: f.created.projectId, decisionId: next.decisionId, expectedRevision: next.revision, answer: 'confirm_complete_checklist' })
  const goal = (await f.harness.goals.read(f.created.projectId, f.rootTurnId))!
  return { ...f.context, hash: goal.hash }
}

describe('exact native render/export full-goal provenance', () => {
  it('reads historical Director lifecycle revisions as the exact frozen source without rewriting the original journal', async () => run('director', 'director-historical-render-revision', async f => {
    const saved = (await f.projects.get('operation', f.source.id))!, receipt = saved.value.receipt as CreativeToolReceipt
    const legacy = { ...receipt, artifacts: receipt.artifacts.map(ref => ref.kind === 'director_export' ? { kind: ref.kind, id: ref.id, revision: 1 } : ref) }
    await f.projects.commit('preserve-historical-director-render-format', {}, [{ kind: 'operation', id: saved.id, projectId: f.created.projectId, expectedRevision: saved.revision, value: { ...saved.value, receipt: legacy } }], null)
    const before = await f.projects.get('operation', f.source.id), canonical = { kind: 'director_export' as const, id: f.source.source.id, parentId: f.owner.id, revision: 2 }
    expect((await f.reader.created(f.context, f.source.id)).refs).toEqual([canonical])
    expect(await f.reader.resolveExisting(f.context, canonical)).toMatchObject({ ref: canonical, sourceOperationId: f.source.id })
    expect(await f.reader.observations(f.context, f.source.id)).toEqual([])
    expect(await f.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    expect(await f.projects.get('operation', f.source.id)).toEqual(before)
    expect(f.forbidden).not.toHaveBeenCalled()
    await evidence('director-historical-render-revision.json', { status: 'Passed', boundary, profileDirectory: f.root, canonical, oldLifecycleRevision: 1, frozenSourceRevision: 2, journalUnchanged: true })
  }), 60_000)

  it('rejects a new stale animation adoption before selection, retention or graph writes without creating an unknown gate', async () => run('animation', 'animation-stale-adoption-known-refusal', async f => {
    const graph = await f.repository.getWorkflow(f.targetCanvas.parentId!), data = await f.data.readStrict(), prepare = vi.spyOn(f.library, 'prepareAsset'), native = vi.spyOn(f.repository, 'applyCanvasCommand'), workbench = vi.spyOn(f.store, 'workbench')
    const id = 'animation-new-stale-adoption', request = { operationId: id, renderId: f.source.source.id, target: { kind: 'canvas' as const, workspaceItemId: f.canvas.workspaceItemId, expectedGraphRevision: graph.revision - 1 } }
    await expect(f.execute('animation_adopt', { animationId: f.owner.id, renderId: request.renderId, target: request.target }, id)).rejects.toMatchObject({ code: 'workflow_revision_conflict', outcome: 'not_executed', diagnostics: [{ path: '$.target.expectedGraphRevision', effect: 'none', recovery: 'after_reread' }] })
    expect((await f.projects.get('operation', id))?.value).toMatchObject({ phase: 'rejected', rejectionCode: 'workflow_revision_conflict', outcome: 'not_executed' })
    expect(await f.projects.replay(`${id}:selection`, { request, contentId: f.source.source.contentId })).toBeUndefined()
    expect(workbench.mock.calls.filter(([command]) => command.type === 'retainContentRoot')).toEqual([])
    expect(prepare).not.toHaveBeenCalled(); expect(native).not.toHaveBeenCalled()
    expect(await f.repository.getWorkflow(graph.id)).toEqual(graph)
    expect((await f.data.readStrict()).assetCache).toEqual(data.assetCache)
    expect((await f.projects.list('operation', f.created.projectId)).filter(row => row.value.kind === 'effect_reconciliation_gate')).toEqual([])
    await evidence('animation-stale-adoption-known-refusal.json', { status: 'Passed', boundary, profileDirectory: f.root, originalGraphRevision: graph.revision, rejectedOperation: await f.projects.get('operation', id), newSelection: false, newRetention: false, newAsset: false, newGraphWrite: false, unknownGate: false })
  }), 60_000)

  it('keeps animation adoption unknown after its graph commit loses the durable receipt and never repeats that original command', async () => run('animation', 'animation-adoption-committed-unknown', async f => {
    const id = 'animation-committed-adoption-lost-ack', graph = await f.repository.getWorkflow(f.targetCanvas.parentId!), commit = f.projects.commit.bind(f.projects), native = vi.spyOn(f.repository, 'applyCanvasCommand')
    vi.spyOn(f.projects, 'commit').mockImplementation(async (operationId, ...args) => {
      if (operationId === id) throw new Error('Lost adoption receipt after the native graph committed')
      return commit(operationId, ...args)
    })
    const args = { animationId: f.owner.id, renderId: f.source.source.id, target: { kind: 'canvas', workspaceItemId: f.canvas.workspaceItemId, expectedGraphRevision: graph.revision } }
    await expect(f.execute('animation_adopt', args, id)).rejects.toThrow('Lost adoption receipt')
    const after = await f.repository.getWorkflow(graph.id)
    expect(after.revision).toBe(graph.revision + 1); expect(after.nodes).toHaveLength(graph.nodes.length + 1)
    expect((await f.projects.get('operation', id))?.value.phase).toBe('reconciliation_required')
    expect((await f.projects.list('operation', f.created.projectId)).filter(row => row.value.kind === 'effect_reconciliation_gate' && row.value.active)).toHaveLength(1)
    await expect(f.execute('animation_adopt', args, id)).rejects.toThrow()
    expect(native).toHaveBeenCalledOnce(); expect(await f.repository.getWorkflow(graph.id)).toEqual(after)
    await evidence('animation-adoption-committed-unknown.json', { status: 'Passed', boundary, profileDirectory: f.root, operationId: id, beforeGraphRevision: graph.revision, afterGraphRevision: after.revision, exactNativeCommandCount: native.mock.calls.length, originalUnknownRetained: true })
  }), 60_000)

  it('rejects converting an adopted asset into an invalid placeholder before any native write', async () => run('animation', 'animation-empty-slot-refusal', async f => {
    const before = await f.repository.getWorkflow(f.targetCanvas.parentId!), node = before.nodes.find(item => item.id === f.targetCanvas.id)!
    if (node.type !== 'image_asset') throw new Error('The actual PNG adoption must create an image asset node.')
    await expect(f.repository.applyCanvasCommand({ commandId: 'human-invalid-placeholder-retains-asset-id', workflowId: before.id, expectedGraphRevision: before.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...node, data: { ...node.data, placeholder: true } }] }] })).rejects.toThrow('canvas_graph_invalid')
    expect(await f.repository.getWorkflow(before.id)).toEqual(before)
    expect(await f.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    await evidence('animation-empty-slot-refusal.json', { status: 'Passed', boundary, profileDirectory: f.root, nativeValidationRejectedBeforeWrite: true, originalBindingUnchanged: true })
  }), 60_000)

  it.each(['changed-locator', 'changed-preview', 'changed-public-url'] as const)('does not retain animation adoption after a legal human Canvas edit makes the node %s', async change => run('animation', `animation-${change}`, async f => {
    expect(await f.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const before = await f.repository.getWorkflow(f.targetCanvas.parentId!), node = before.nodes.find(item => item.id === f.targetCanvas.id)!
    if (node.type !== 'image_asset') throw new Error('The actual PNG adoption must create an image asset node.')
    const locator = `hoodmagic-project://missing/${node.data.assetId}`
    const changed = { ...node, data: { ...node.data, ...(change === 'changed-locator' ? { assetUrl: locator } : change === 'changed-preview' ? { previewUrl: locator } : { publicUrl: locator }) } }
    const command = { commandId: `human-${change}-retains-asset-id`, workflowId: before.id, expectedGraphRevision: before.revision, operations: [{ type: 'replace_nodes' as const, nodes: [changed] }] }
    const edited = await f.repository.applyCanvasCommand(command)
    expect(edited.workflow.nodes.find(item => item.id === node.id)).toEqual(changed)
    const current = await f.reader.adoption(f.context, f.targetCanvas), assessment = await f.evaluate()
    expect(current.selections).toEqual([])
    expect(assessment).toMatchObject({ status: 'Failed', complete: false })
    expect(assessment.conditions.find(condition => condition.id === 'adopted-canvas')).toMatchObject({ status: 'Failed', code: 'native_condition_missing' })
    expect(assessment.conditions.find(condition => condition.id === 'original')).toMatchObject({ status: 'Passed' })
    const afterRead = await f.repository.getWorkflow(before.id)
    expect(afterRead).toEqual(edited.workflow)
    await f.repository.applyCanvasCommand({ commandId: `human-restores-${change}-exact-original`, workflowId: before.id, expectedGraphRevision: afterRead.revision, operations: [{ type: 'replace_nodes', nodes: [node] }] })
    expect(await f.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    expect(f.forbidden).not.toHaveBeenCalled()
    await evidence(`animation-${change}.json`, { status: 'Passed', boundary, profileDirectory: f.root, command, current, assessment, readDidNotChangeGraph: true, exactHumanRestorationPassed: true })
  }), 60_000)

  it.each(['animation', 'director'] as const)('proves actual %s originals and native Canvas/Chat/Storyboard adoption, preserves human moves and frozen source revisions, and exposes only its exact Library observation refs', async domain => run(domain, `${domain}-three-targets`, async f => {
    const source = await readGoalNativeRenderSource(f, f.context, f.source.ref), refs: GoalNativeRef[] = [f.targetCanvas, { kind: 'task', id: f.chat.workspaceItemId }, { kind: 'storyboard_cell', id: f.cell.cellId, parentId: f.book.book.bookId }]
    expect(f.owner.revision).toBe(2)
    const canonicalSource = { ...f.source.ref, parentId: f.owner.id, revision: 2 }
    expect((await f.reader.created(f.context, f.source.id)).refs).toEqual([canonicalSource])
    expect((await f.harness.goals.read(f.created.projectId, f.rootTurnId))?.bindings.source?.ref).toEqual(canonicalSource)
    await expect(f.reader.resolveExisting(f.context, { ...canonicalSource, revision: 1 })).rejects.toThrow()
    await expect(f.reader.resolveExisting(f.context, { ...canonicalSource, parentId: 'foreign-native-owner' })).rejects.toThrow()
    const adopted = await Promise.all(refs.map(ref => f.reader.adoption(f.context, ref)))
    const initial = await f.evaluate(); expect(initial).toMatchObject({ status: 'Passed', complete: true })
    for (const proof of adopted) expect(proof.selections).toEqual([{ sourceOperationId: f.source.id, original: source.original, nativeAdoptionOperationId: `${domain}-${proof.targetRef.kind === 'canvas_node' ? 'canvas' : proof.targetRef.kind === 'task' ? 'chat' : 'cell'}-adoption` }])
    expect(source.observationRefs).toEqual(source.entry.placements.filter(item => item.scope.kind === 'local' && !item.deletedAt).map(item => ({ kind: 'library_entry', id: source.entry.entry.id, parentId: item.id, revision: source.entry.entry.revision })))
    const original = await f.library.managed.resolve(source.contentId); expect(hash(await readFile(original.filePath))).toBe(source.original.sha256)
    const graph = await f.repository.getWorkflow(f.targetCanvas.parentId!)
    await f.repository.applyCanvasCommand({ commandId: `${domain}-human-moves-adopted-original`, workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'move_nodes', positions: { [f.targetCanvas.id]: { x: 777, y: 333 } } }] })
    if (domain === 'animation') await f.animation.save({ operationId: 'human-edits-animation-after-render', animationId: f.owner.id, expectedRevision: f.owner.revision, content: { ...(f.owner as AnimationDocument).content, title: 'Human continuation after render' } })
    else await f.store.workbench({ type: 'saveDirectorScene', input: { operationId: 'human-edits-director-after-export', sceneId: f.owner.id, expectedRevision: f.owner.revision, content: { ...(f.owner as DirectorScene).content, title: 'Human continuation after export' } } })
    const continued = await f.evaluate(); expect(continued).toMatchObject({ status: 'Passed', complete: true })
    expect((await f.reader.created(f.context, f.source.id)).refs).toEqual([canonicalSource])
    const saved = (await f.projects.get('operation', f.canvasOperationId))!, receipt = saved.value.receipt as CreativeToolReceipt, scope = saved.value.scope as CreativeToolScope
    expect(await readGoalNativeRenderCreation(f, f.context, { operation: saved, receipt, scope })).toEqual([{ ...f.targetCanvas, revision: graph.revision }])
    expect((await f.repository.getWorkflow(graph.id)).nodes.find(node => node.id === f.targetCanvas.id)?.position).toEqual({ x: 777, y: 333 })
    expect(f.forbidden).not.toHaveBeenCalled()
    await evidence(`${domain}-three-targets.json`, { status: 'Passed', boundary, profileDirectory: f.root, initial, continued, source, adopted, canvasReceipt: f.canvasReceipt, chatReceipt: f.chatReceipt, cellReceipt: f.cellReceipt, humanMove: { x: 777, y: 333 } })
  }), 60000)

  it.each(['animation', 'director'] as const)('fails known-missing %s originals and blocks legacy native proof without recovery, resubmission or graph mutation', async domain => run(domain, `${domain}-readonly-boundaries`, async f => {
    expect(await f.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const source = await readGoalNativeRenderSource(f, f.context, f.source.ref), resolved = await f.library.managed.resolve(source.contentId), held = `${resolved.filePath}.held-by-goal-test`
    await rename(resolved.filePath, held)
    let missing
    try {
      missing = await f.evaluate()
      expect(missing).toMatchObject({ status: 'Failed', complete: false })
      expect(missing.conditions.find(condition => condition.id === 'terminal')).toMatchObject({ status: 'Passed' })
      expect(missing.conditions.find(condition => condition.id === 'adopted-canvas')).toMatchObject({ status: 'Failed', code: 'native_terminal_failure' })
    } finally { await rename(held, resolved.filePath) }
    expect(await f.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const before = await f.repository.getWorkflow(f.targetCanvas.parentId!), operationsBefore = await f.store.workbench({ type: 'listOperations', input: { kinds: ['director_reference'], limit: 500 } })
    if (domain === 'animation') {
      const db = new DatabaseSync(f.databasePath)
      try { const row = db.prepare('SELECT result_json FROM creative_receipts WHERE operation_id=?').get(`${f.canvasOperationId}:selection`)!; const legacy = JSON.parse(String(row.result_json)); delete legacy.request; db.prepare('UPDATE creative_receipts SET result_json=? WHERE operation_id=?').run(JSON.stringify(legacy), `${f.canvasOperationId}:selection`) } finally { db.close() }
    } else {
      const nativeId = directorReferenceOperationId(f.canvasOperationId), original = (await f.store.workbench({ type: 'getOperation', input: { id: nativeId } }))!
      await f.store.workbench({ type: 'updateOperation', input: { id: nativeId, expectedRevision: original.revision, state: 'version', privateData: original.privateData, publicResult: original.publicResult } })
    }
    const stateBeforeRead = await f.store.workbench({ type: 'listOperations', input: { kinds: ['director_reference'], limit: 500 } }), missingProof = await f.evaluate()
    expect(missingProof).toMatchObject({ status: 'Blocked', complete: false }); expect(missingProof.conditions.find(condition => condition.id === 'adopted-canvas')?.status).toBe('Blocked')
    await expect(readGoalNativeRenderAdoptions(f, f.context, f.targetCanvas)).rejects.toThrow('native_goal_render_proof_unavailable')
    expect(await f.repository.getWorkflow(before.id)).toEqual(before)
    expect(await f.store.workbench({ type: 'listOperations', input: { kinds: ['director_reference'], limit: 500 } })).toEqual(stateBeforeRead)
    expect(f.forbidden).not.toHaveBeenCalled()
    await evidence(`${domain}-readonly-boundaries.json`, { status: 'Passed', boundary, profileDirectory: f.root, missingOriginal: missing, missingNativeProof: missingProof, operationsBefore, stateBeforeRead, graphUnchanged: true })
  }), 60000)

  it.each(['animation', 'director'] as const)('keeps distinct same-byte %s producer identities when the other actual render is adopted', async domain => run(domain, `${domain}-same-bytes`, async f => {
    const first = await readGoalNativeRenderSource(f, f.context, f.source.ref), second = await f.produce(`${domain}-second-producer-same-pixels`), other = await readGoalNativeRenderSource(f, f.context, second.ref)
    expect(second.source.id).not.toBe(f.source.source.id); expect(other.original.sha256).toBe(first.original.sha256)
    const graph = await f.repository.getWorkflow(f.targetCanvas.parentId!), adopted = await f.adopt({ kind: 'canvas', workspaceItemId: f.canvas.workspaceItemId, expectedGraphRevision: graph.revision }, `${domain}-other-source-canvas-adoption`, second)
    const target: GoalNativeRef = { kind: 'canvas_node', id: String(object(adopted.result).nodeId), parentId: graph.id }, selections = await f.reader.adoption(f.context, target)
    expect(selections.selections).toEqual([{ sourceOperationId: second.id, original: other.original, nativeAdoptionOperationId: `${domain}-other-source-canvas-adoption` }])
    let sharedAnimationObservation: unknown
    if (domain === 'animation') {
      expect(first.entryId).toBe(other.entryId)
      const currentFirst = await readGoalNativeRenderSource(f, f.context, f.source.ref)
      expect(currentFirst.observationRefs).toEqual([]); expect(other.observationRefs).toEqual([])
      const placement = currentFirst.entry.placements.find(item => item.scope.kind === 'local' && !item.deletedAt)!, reference: GoalNativeRef = { kind: 'library_entry', id: currentFirst.entryId, parentId: placement.id, revision: currentFirst.entry.entry.revision }, operationId = 'observe-content-shared-by-two-animation-renders'
      await f.projects.commit(`${operationId}:selected-original-permission`, { entryId: reference.id }, [{ kind: 'link', id: `${operationId}:library-read-link`, projectId: f.created.projectId, expectedRevision: 0, value: { objectKind: 'library_entry', objectId: reference.id, relation: 'reference', access: 'read', createdBySessionId: f.created.sessionId } }], null)
      const receipt = await f.execute('native_observe', { source: reference, expectedEntryRevision: reference.revision, expectedPlacementRevision: placement.revision, expectedContentHash: currentFirst.original.sha256, method: 'original' }, operationId)
      const identity: ObservationReviewIdentity = { rootTurnId: f.rootTurnId, inputOperationId: f.rootTurnId, inputId: `${f.rootTurnId}-input`, runtimeSessionId: 'unstarted-preparation-fixture', runtimeMessageId: `${operationId}:unsubmitted-message` }
      sharedAnimationObservation = await (f.harness as unknown as { prepareToolObservation(scope: CreativeToolScope, identity: ObservationReviewIdentity, result: NativeObservationResult): Promise<NativeObservationResult> }).prepareToolObservation(f.scope(operationId), identity, receipt.result as NativeObservationResult)
      // The real Library observation exists, but the native publication has no
      // distinct render identity. It is never attributed to either producer.
      expect(await f.reader.observations(f.context, f.source.id)).toEqual([]); expect(await f.reader.observations(f.context, second.id)).toEqual([])
      expect((await f.reader.adoption(f.context, target)).selections).toEqual(selections.selections)
    }
    const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'source', kind: f.source.ref.kind, source: 'existing', ref: f.source.ref }, { id: 'target', kind: 'canvas_node', source: 'existing', ref: target }], requirements: [{ id: 'exact-source-only', kind: 'adopted', sourceSlot: 'source', candidateIndex: 0, targetSlot: 'target' }] }
    await replaceGoal(f, proposal, `${domain}-same-bytes-wrong-source`)
    const wrongSource = await f.evaluate(); expect(wrongSource).toMatchObject({ status: 'Failed', complete: false, conditions: [{ id: 'exact-source-only', status: 'Failed' }] })
    expect(f.forbidden).not.toHaveBeenCalled()
    await evidence(`${domain}-same-bytes.json`, { status: 'Passed', boundary, profileDirectory: f.root, first, other, second, adopted, selections, wrongSource, ...(sharedAnimationObservation ? { sharedAnimationObservation, ambiguousLibraryObservationNotAttributedToAnyRender: true } : {}) })
  }), 60000)

  it.each(['animation', 'director'] as const)('relates exact %s render observations without Library grants and rejects bare or changed frozen identities', async domain => run(domain, `${domain}-direct-render-observation`, async f => {
    const first = await readGoalNativeRenderSource(f, f.context, f.source.ref), second = await f.produce(`${domain}-other-direct-observation-producer`), other = await readGoalNativeRenderSource(f, f.context, second.ref)
    expect(first.original.sha256).toBe(other.original.sha256)
    expect(first.renderObservationRef).toEqual({ ...f.source.ref, parentId: first.ownerId, revision: first.sourceRevision })
    expect(other.renderObservationRef.id).not.toBe(first.renderObservationRef.id)
    // Storyboard adoption can have linked a Library entry. Explicitly revoke
    // those grants so this observation exercises only the native render owner.
    for (const link of (await f.projects.list('link', f.created.projectId)).filter(link => link.value.objectKind === 'library_entry' && [first.entryId, other.entryId].includes(String(link.value.objectId)) && !link.value.unlinkedAt)) {
      await f.projects.commit(`${domain}-revoke-observation-library:${link.id}`, {}, [{ kind: 'link', id: link.id, projectId: f.created.projectId, expectedRevision: link.revision, value: { ...link.value, unlinkedAt: '2026-11-13T00:00:00Z' } }], null)
    }
    expect((await f.projects.list('link', f.created.projectId)).filter(link => link.value.objectKind === 'library_entry' && [first.entryId, other.entryId].includes(String(link.value.objectId)) && !link.value.unlinkedAt)).toEqual([])
    const prepare = async (native: typeof first, operationId: string) => {
      const receipt = await f.execute('native_observe', { source: native.renderObservationRef, expectedContentHash: native.original.sha256, method: 'original' }, operationId)
      expect(receipt.phase).toBe('completed')
      const result = receipt.result as NativeObservationResult
      expect(result.observation.sourceRef).toEqual(native.renderObservationRef)
      expect(result.media[0]!.contentHash).toBe(native.original.sha256)
      const identity: ObservationReviewIdentity = { rootTurnId: f.rootTurnId, inputOperationId: f.rootTurnId, inputId: `${f.rootTurnId}-input`, runtimeSessionId: 'unstarted-preparation-fixture', runtimeMessageId: `${operationId}:unsubmitted-message` }
      return (f.harness as unknown as { prepareToolObservation(scope: CreativeToolScope, identity: ObservationReviewIdentity, result: NativeObservationResult): Promise<NativeObservationResult> }).prepareToolObservation(f.scope(operationId), identity, result)
    }
    const otherPrepared = await prepare(other, `${domain}-observe-other-render`)
    expect(await f.reader.observations(f.context, f.source.id)).toEqual([])
    expect(await f.reader.observations(f.context, second.id)).toMatchObject([{ sourceOperationId: second.id, observationOperationId: otherPrepared.observation.observationId, state: 'prepared' }])
    const exactPrepared = await prepare(first, `${domain}-observe-exact-render`), exact = await f.reader.observations(f.context, f.source.id)
    expect(exact).toMatchObject([{ sourceOperationId: f.source.id, observationOperationId: exactPrepared.observation.observationId, sourceSha256: first.original.sha256, state: 'prepared' }])
    expect(exact[0]!.acknowledgedInputId).toBeUndefined(); expect(exact[0]!.conclusion).toBeUndefined()
    const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'source', kind: f.source.ref.kind, source: 'existing', ref: f.source.ref }], requirements: [{ id: 'exact-render-received-and-reviewed', kind: 'observed', sourceSlot: 'source', candidateIndex: 0, modality: 'image', review: 'model' }] }
    const context = await replaceGoal(f, proposal, `${domain}-prepared-render-is-not-reviewed`), unsubmitted = await f.evaluate()
    expect(unsubmitted).toMatchObject({ status: 'Failed', complete: false, conditions: [{ id: 'exact-render-received-and-reviewed', status: 'Failed' }] })
    const db = new DatabaseSync(f.databasePath)
    try {
      const row = db.prepare('SELECT value_json FROM creative_observation WHERE id=?').get(exactPrepared.observation.observationId!)!, original = JSON.parse(String(row.value_json))
      for (const changedRef of [{ kind: f.source.ref.kind, id: f.source.ref.id }, { ...original.sourceRef, parentId: 'wrong-native-owner' }, { ...original.sourceRef, revision: original.sourceRef.revision + 1 }]) {
        db.prepare('UPDATE creative_observation SET value_json=? WHERE id=?').run(JSON.stringify({ ...original, sourceRef: changedRef }), exactPrepared.observation.observationId!)
        expect(await f.reader.observations(context, f.source.id)).toEqual([])
      }
      db.prepare('UPDATE creative_observation SET value_json=? WHERE id=?').run(JSON.stringify(original), exactPrepared.observation.observationId!)
    } finally { db.close() }
    expect(f.forbidden).not.toHaveBeenCalled()
    await evidence(`${domain}-direct-render-observation.json`, { status: 'Passed', boundary, preparationOnly: true, profileDirectory: f.root, first, other, otherPrepared, exactPrepared, exact, unsubmitted, noLibraryGrantOrPrepare: true, sameHashOtherRenderExcluded: true, bareOwnerAndRevisionMismatchExcluded: true })
  }), 60000)

  it('joins Director observations through only the exact native export Library entry and revision; same bytes from another export and prepared media never satisfy an observed goal', async () => run('director', 'director-observation-identity', async f => {
    const source = await readGoalNativeRenderSource(f, f.context, f.source.ref), second = await f.produce('director-other-export-for-observation'), other = await readGoalNativeRenderSource(f, f.context, second.ref)
    expect(source.entryId).not.toBe(other.entryId); expect(source.contentId).toBe(other.contentId)
    const prepare = async (native: typeof source, id: string) => {
      const reference = native.observationRefs[0]!, placement = native.entry.placements.find(item => item.id === reference.parentId)!
      await f.projects.commit(`${id}:selected-original-permission`, { entryId: native.entryId }, [{ kind: 'link', id: `${id}:exact-library-read-link`, projectId: f.created.projectId, expectedRevision: 0, value: { objectKind: 'library_entry', objectId: native.entryId, relation: 'reference', access: 'read', createdBySessionId: f.created.sessionId } }], null)
      const receipt = await f.execute('native_observe', { source: reference, expectedEntryRevision: reference.revision, expectedPlacementRevision: placement.revision, expectedContentHash: native.original.sha256, method: 'original' }, id)
      const identity: ObservationReviewIdentity = { rootTurnId: f.rootTurnId, inputOperationId: f.rootTurnId, inputId: `${f.rootTurnId}-input`, runtimeSessionId: 'unstarted-preparation-fixture', runtimeMessageId: `${id}:unsubmitted-message` }
      // Actual Main preparation only: no transport acknowledgement or model
      // conclusion is installed. Runtime perception is a separate evidence layer.
      return (f.harness as unknown as { prepareToolObservation(scope: CreativeToolScope, identity: ObservationReviewIdentity, result: NativeObservationResult): Promise<NativeObservationResult> }).prepareToolObservation(f.scope(id), identity, receipt.result as NativeObservationResult)
    }
    const otherPrepared = await prepare(other, 'observe-other-exact-library-export')
    expect(await f.reader.observations(f.context, f.source.id)).toEqual([])
    expect(await f.reader.observations(f.context, second.id)).toMatchObject([{ sourceOperationId: second.id, state: 'prepared', contentHashes: [otherPrepared.media[0]!.contentHash] }])
    const exactPrepared = await prepare(source, 'observe-original-exact-library-export'), exact = await f.reader.observations(f.context, f.source.id)
    expect(exact).toMatchObject([{ sourceOperationId: f.source.id, state: 'prepared', sourceSha256: source.original.sha256 }]); expect(exact[0]!.conclusion).toBeUndefined(); expect(exact[0]!.acknowledgedInputId).toBeUndefined()
    const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'source', kind: 'director_export', source: 'existing', ref: f.source.ref }], requirements: [{ id: 'must-receive-and-review-exact-original', kind: 'observed', sourceSlot: 'source', candidateIndex: 0, modality: 'image', review: 'model' }] }
    const context = await replaceGoal(f, proposal, 'director-prepared-is-not-observed'), unsubmitted = await f.evaluate()
    expect(unsubmitted).toMatchObject({ status: 'Failed', complete: false, conditions: [{ id: 'must-receive-and-review-exact-original', status: 'Failed' }] })
    const db = new DatabaseSync(f.databasePath)
    try { const row = db.prepare('SELECT value_json FROM creative_observation WHERE id=?').get(exactPrepared.observation.observationId!)!; const changed = JSON.parse(String(row.value_json)); changed.sourceRef.revision += 1; db.prepare('UPDATE creative_observation SET value_json=? WHERE id=?').run(JSON.stringify(changed), exactPrepared.observation.observationId!) } finally { db.close() }
    expect(await f.reader.observations(context, f.source.id)).toEqual([])
    expect(f.forbidden).not.toHaveBeenCalled()
    await evidence('director-observation-identity.json', { status: 'Passed', boundary, preparationOnly: true, profileDirectory: f.root, source, other, otherPrepared, exactPrepared, exact, unsubmitted, alteredRevisionExcluded: true })
  }), 60000)
})

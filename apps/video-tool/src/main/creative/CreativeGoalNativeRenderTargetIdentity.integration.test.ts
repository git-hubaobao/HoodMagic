import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationDocument, AnimationRender } from '../../shared/animation/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import type { DirectorExport, DirectorScene } from '../../shared/workbench/director'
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
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { readGoalNativeRenderAdoptions, readGoalNativeRenderSource } from './CreativeGoalNativeRenderProof'
import type { GoalEvaluation, GoalNativeRef, GoalProposal } from './CreativeGoalTypes'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'

type Case = Readonly<{ domain: 'animation' | 'director'; format: 'png' | 'mp4'; nodeId: string }>
const cases: readonly Case[] = [{ domain: 'animation', format: 'png', nodeId: 'image-1' }, { domain: 'animation', format: 'mp4', nodeId: 'video-1' }, { domain: 'director', format: 'png', nodeId: 'node-1' }]
const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/native-render-target-identity')
const boundary = 'Real Main SQLite, native AnimationService/DirectorExportCoordinator publication, AnimationAdoptionService/DirectorReferenceService, Canvas identity ledger, production proof ports and complete-goal evaluator. Deterministic local pixels replace Chromium/GPU; Animation MP4 uses the existing local encoder. No model, media supplier, network, cloud, dialog, official Agent runtime or Electron UI.'
const object = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const environment = () => freezeAnimationEnvironment({ version: 1, compiler: { name: 'typescript', version: '5.8.3' }, renderer: { engine: 'HoodMagic Canvas2D', version: '1', electron: 'deterministic-target-fixture', chromium: 'deterministic-target-fixture', platform: 'win32', arch: 'x64' }, encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: '4.1.0', version: 'local-target-fixture', sha256: 'a'.repeat(64) }, fonts: [{ family: 'Arial', fileName: 'arial.ttf', source: 'Windows system font', sha256: 'b'.repeat(64) }], libraries: [{ name: 'AnimationContext', version: '1' }] })

// Keep this fixture local: the broader provenance suite remains unchanged and
// continues to cover Chat/Storyboard, original media and immutable producers.
async function fixture(test: Case, includeOtherCanvas: boolean) {
  const parent = resolve('../../tmp/creative-harness/native-render-target-identity'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, `${test.domain}-${test.format}-`)), databasePath = join(root, 'generation.sqlite')
  const data = new VideoToolDataStore(join(root, 'data.json')); await data.transact(current => current)
  const store = new SqliteGenerationRepository(databasePath); cleanup.push(() => store.close())
  const projects = new CreativeProjectService(store, data), repository = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('No model, supplier, network, cloud or user dialog is authorized in the target identity fixture.') })
  const dialog = { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden }
  const library = new WorkbenchLibraryService({ dataDirectory: root, store, readData: () => data.readStrict(), transactData: update => data.transact(update), getTextItem: async () => undefined, listCloudConnections: async () => [], listControlledArtifacts: async () => [...await store.listControlledArtifacts()], cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, dialog })
  cleanup.push(() => library.dispose()); await library.initialize()
  const scenes = new DirectorSceneService(store, () => {})
  const exports = new DirectorExportCoordinator({ dataDirectory: root, store, managed: library.managed, verifyTextures: async () => {}, changed: () => {}, libraryChanged: () => library.notifyContentPublished(), render: async (snapshot, directory, signal, progress) => {
    signal.throwIfAborted(); await progress({ state: 'rendering', completedFrames: 1 })
    const originalPath = join(directory, 'original.png'), thumbnailPath = join(directory, 'thumbnail.png')
    await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 4, background: '#247860' } }).png().toFile(originalPath)
    await sharp(originalPath).resize({ width: 80, height: 80, fit: 'inside' }).png().toFile(thumbnailPath)
    await progress({ state: 'verifying', completedFrames: 1 }); return { originalPath, thumbnailPath }
  } }); cleanup.push(() => exports.dispose())
  const references = new DirectorReferenceService({ dataDirectory: root, store, library, readData: () => data.readStrict(), transactData: update => data.transact(update), getCanvas: async id => repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(id)), applyCommand: command => repository.applyCanvasCommand(command) })
  cleanup.push(() => references.dispose())
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#247860' } }).png().toBuffer(), rgba = await sharp(png).raw().toBuffer()
  const animation = new AnimationService({ persistence: { execute: input => store.workbench({ type: 'animationCall', input }) }, assets: createAnimationManagedAssets({ library, store, dialog, dataDirectory: root }), directory: join(root, 'animation'), captureEnvironment: async () => environment(), createFrames: async () => ({ frame: async () => ({ rgba, png }), dispose: async () => {} }) })
  cleanup.push(() => animation.dispose())
  const core = { readVideoToolData: () => data.readStrict(), getVideoToolDataStore: () => data, getVideoToolDataDir: () => root, getWorkbenchLibraryService: () => library, getGenerationStorageRuntime: () => ({ writable: true, workbenchStore: store, store }), getDirectorRuntime: () => ({ scenes, api: { createDirectorScene: scenes.create.bind(scenes), getDirectorScene: scenes.get.bind(scenes), saveDirectorScene: scenes.save.bind(scenes), startDirectorExport: exports.start.bind(exports), getDirectorExport: exports.get.bind(exports), attachDirectorExport: references.attach.bind(references) } }) } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => repository, getGenerationRuntimeHost: () => ({ queries: { requireRun: forbidden } }) } as unknown as MainWorkflowRuntime
  const chatText = new ChatTextService({ store, chatExists: async id => (await data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText }), adoption = new AnimationAdoptionService({ core, workflows, projects })
  const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation })
  const harness = new CreativeHarnessService({ projects, ports, animation, deliveryVerifier: verifier, adoptAnimation: input => adoption.adopt(input), directory: join(root, 'creative'), extensions: new CreativeExtensions({ projects, root: join(root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: forbidden, runtimeCheck: forbidden, runtimeExecutable: forbidden })
  cleanup.push(() => harness.close())
  const settings = await harness.settings(); await harness.request({ type: 'saveSettings', operationId: 'target-identity-automatic-review', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  const created = await projects.createProject({ operationId: 'target-identity-project', title: 'Distinct Canvas target identity', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const rootTurnId = 'target-identity-root', text = '将确切原生渲染原件采用到当前明确画板，其他画板的同名节点与旧回执不能满足或阻塞此目标。', session = await projects.session(created.sessionId)
  await projects.commit('target-identity-admit', {}, [
    { kind: 'operation', id: rootTurnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, inputId: `${rootTurnId}-input`, text, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: text, nativeGoalMessageId: `${rootTurnId}-message`, nativeModelBinding: { modelId: 'unsubmitted-target-fixture' }, settings: { reviewPolicy: 'automatic' } }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: `${rootTurnId}-message`, turnId: rootTurnId, role: 'user', text, createdAt: '2026-11-13T00:00:00Z' }] } },
  ], null)
  const scope = (operationId: string): CreativeToolScope => ({ ...created, operationId })
  const native = harness as unknown as { executeNativeAnimation(scope: CreativeToolScope, tool: string, args: Record<string, unknown>): Promise<CreativeToolReceipt>; executeAnimationTransfer(scope: CreativeToolScope, tool: string, args: Record<string, unknown>): Promise<CreativeToolReceipt> }
  const execute = async (tool: string, args: Record<string, unknown>, id: string) => {
    const receipt = tool === 'animation_adopt' ? await native.executeAnimationTransfer(scope(id), tool, args) : tool.startsWith('animation_') ? await native.executeNativeAnimation(scope(id), tool, args) : await harness.business.execute(tool, args, scope(id))
    const turn = (await projects.get('operation', rootTurnId))!
    await projects.commit(`${id}:membership`, {}, [{ kind: 'operation', id: turn.id, projectId: created.projectId, expectedRevision: turn.revision, value: { ...turn.value, toolOperationIds: [...turn.value.toolOperationIds as string[], id] } }], null)
    return receipt
  }
  let owner: AnimationDocument | DirectorScene
  if (test.domain === 'animation') {
    const initial = (await execute('animation_create', { title: 'Exact animation source', template: 'title' }, 'target-animation-create')).result as AnimationDocument
    owner = (await execute('animation_save', { animationId: initial.id, expectedRevision: initial.revision, content: { ...initial.content, width: 16, height: 16, frameCount: 2, layers: [], source: 'function render(context: AnimationContext) {}' } }, 'target-animation-save')).result as AnimationDocument
  } else {
    owner = (await execute('director_create', { title: 'Exact Director source' }, 'target-director-create')).result as DirectorScene
  }
  const producerId = 'target-exact-native-producer'
  const produced = test.domain === 'animation' ? await execute('animation_render', { animationId: owner.id, expectedRevision: owner.revision, format: test.format, ...(test.format === 'png' ? { frame: 0 } : {}) }, producerId) : await execute('director_render', { sceneId: owner.id, expectedRevision: owner.revision, shotId: (owner as DirectorScene).content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 }, producerId)
  const accepted = produced.result as AnimationRender | DirectorExport
  let source!: AnimationRender | DirectorExport
  await vi.waitFor(async () => { source = test.domain === 'animation' ? (await animation.renders(owner.id)).find(value => value.id === accepted.id)! : await exports.get(accepted.id); expect(source.state).toBe(test.domain === 'animation' ? 'succeeded' : 'completed') }, { timeout: 15000, interval: 20 })
  const sourceRef = { kind: test.domain === 'animation' ? 'animation_render' as const : 'director_export' as const, id: source.id }
  async function target(name: string) {
    const canvas = (await execute('project_create_task', { kind: 'canvas', title: `Separate ${name} Canvas` }, `${name}-canvas-create`)).result as { workspaceItemId: string }
    const before = await repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(canvas.workspaceItemId)), operationId = `${name}-native-adopt`
    const destination = { kind: 'canvas', workspaceItemId: canvas.workspaceItemId, expectedGraphRevision: before.revision }
    const receipt = test.domain === 'animation' ? await execute('animation_adopt', { animationId: owner.id, renderId: source.id, target: destination }, operationId) : await execute('director_attach', { exportId: source.id, target: destination }, operationId)
    const ref: GoalNativeRef = { kind: 'canvas_node', id: String(object(receipt.result).nodeId), parentId: before.id }
    return { name, operationId, receipt, workspaceItemId: canvas.workspaceItemId, ref }
  }
  const other = includeOtherCanvas ? await target('unrelated-older') : undefined, current = await target('exact-current')
  const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'source', kind: sourceRef.kind, source: 'existing', ref: sourceRef }, { id: 'target', kind: 'canvas_node', source: 'existing', ref: current.ref }], requirements: [{ id: 'terminal', kind: 'task_terminal', sourceSlot: 'source' }, { id: 'original', kind: 'originals', sourceSlot: 'source', count: 1 }, { id: 'exact-current-adoption', kind: 'adopted', sourceSlot: 'source', candidateIndex: 0, targetSlot: 'target' }] }
  const decision = await harness.goals.propose(scope('target-identity-proposal'), rootTurnId, proposal)
  await harness.goals.answerHuman({ operationId: 'target-identity-confirmed', projectId: created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
  const goal = (await harness.goals.read(created.projectId, rootTurnId))!, context = { ...created, rootTurnId, hash: goal.hash }
  const evaluations: GoalEvaluation[] = [], reads: unknown[] = []
  async function read(ref: GoalNativeRef) {
    try { const result = await readGoalNativeRenderAdoptions({ projects, ports }, context, ref); reads.push({ ref, result }); return result }
    catch (error) { reads.push({ ref, error: String(error) }); throw error }
  }
  async function evaluate() { const result = await harness.goals.evaluateRoot(created.projectId, rootTurnId, true); evaluations.push(result); return result }
  async function removeNativeProof(operationId: string) {
    if (test.domain === 'animation') {
      const db = new DatabaseSync(databasePath)
      try { const row = db.prepare('SELECT result_json FROM creative_receipts WHERE operation_id=?').get(`${operationId}:selection`)!; const legacy = JSON.parse(String(row.result_json)); delete legacy.request; db.prepare('UPDATE creative_receipts SET result_json=? WHERE operation_id=?').run(JSON.stringify(legacy), `${operationId}:selection`) } finally { db.close() }
    } else {
      const id = directorReferenceOperationId(operationId), original = (await store.workbench({ type: 'getOperation', input: { id } }))!
      await store.workbench({ type: 'updateOperation', input: { id, expectedRevision: original.revision, state: 'version', privateData: original.privateData, publicResult: original.publicResult } })
    }
  }
  async function snapshot() {
    return { workflows: await Promise.all([...(other ? [other] : []), current].map(item => repository.getWorkflow(item.ref.parentId!))), nativeDirectorReferences: await store.workbench({ type: 'listOperations', input: { kinds: ['director_reference'], limit: 500 } }), nativeAnimationReceipts: test.domain === 'animation' ? await Promise.all([...(other ? [other] : []), current].map(item => store.workbench({ type: 'creativeReceipt', input: { operationId: `${item.operationId}:selection` } }))) : [], operations: await projects.list('operation', created.projectId) }
  }
  return { root, databasePath, projects, ports, repository, harness, forbidden, owner, source, sourceRef, producerId, context, other, current, evaluations, reads, read, evaluate, removeNativeProof, snapshot }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function run(test: Case, scenario: string, includeOther: boolean, action: (f: Fixture) => Promise<void>) {
  let f: Fixture | undefined, status: 'Passed' | 'Failed' = 'Failed', error: unknown
  try { f = await fixture(test, includeOther); await action(f); status = 'Passed' }
  catch (failure) { error = failure; throw failure }
  finally {
    await mkdir(output, { recursive: true })
    const prefix = process.env.HOODMAGIC_NATIVE_TARGET_EVIDENCE_PREFIX ?? 'native-render-target-first'
    const sourceBytes = await import('node:fs/promises').then(fs => fs.readFile(resolve('src/main/creative/CreativeGoalNativeRenderProof.ts')))
    await writeFile(join(output, `${prefix}-${test.domain}-${test.format}-${scenario}-${Date.now()}.json`), JSON.stringify({ status, boundary, test, scenario, sourceSha256: createHash('sha256').update(sourceBytes).digest('hex'), profileDirectory: f?.root, exactTarget: f?.current, otherWorkspaceTarget: f?.other, sameNodeIdDifferentWorkflow: f?.other ? f.other.ref.id === f.current.ref.id && f.other.ref.parentId !== f.current.ref.parentId : undefined, reads: f?.reads, evaluations: f?.evaluations, state: f ? await f.snapshot() : undefined, error: error instanceof Error ? { message: error.message, stack: error.stack } : error, verification: { nativeMainStorage: status, autonomousModel: 'Unrun', realMediaSupplier: 'Unrun', officialAgentRuntime: 'Unrun', packagedUi: 'Unrun' } }, null, 2))
  }
}

describe('native render adoption proof keeps the full Canvas target identity', () => {
  it.each(cases)('isolates valid $domain $format adoption when two native Canvases both own $nodeId', async test => run(test, 'two-valid-canvases', true, async f => {
    expect(f.current.ref.id).toBe(test.nodeId); expect(f.other!.ref.id).toBe(test.nodeId)
    expect(f.current.ref.parentId).not.toBe(f.other!.ref.parentId)
    expect(f.current.workspaceItemId).not.toBe(f.other!.workspaceItemId)
    const before = await f.snapshot(), source = await readGoalNativeRenderSource(f, f.context, f.sourceRef)
    const current = await f.read(f.current.ref), other = await f.read(f.other!.ref)
    expect(current.selections).toEqual([{ sourceOperationId: f.producerId, original: source.original, nativeAdoptionOperationId: f.current.operationId }])
    expect(other.selections).toEqual([{ sourceOperationId: f.producerId, original: source.original, nativeAdoptionOperationId: f.other!.operationId }])
    expect(await f.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    expect(await f.snapshot()).toEqual(before)
    expect(f.forbidden).not.toHaveBeenCalled()
  }), 60_000)

  it.each(cases)('ignores an unrelated older $domain $format adoption with missing proof in another workspace owning $nodeId', async test => run(test, 'unrelated-legacy-proof', true, async f => {
    expect(f.current.ref.id).toBe(test.nodeId); expect(f.other!.ref.id).toBe(test.nodeId)
    expect(f.current.workspaceItemId).not.toBe(f.other!.workspaceItemId)
    await f.removeNativeProof(f.other!.operationId)
    const before = await f.snapshot(), source = await readGoalNativeRenderSource(f, f.context, f.sourceRef)
    const current = await f.read(f.current.ref)
    expect(current.selections).toEqual([{ sourceOperationId: f.producerId, original: source.original, nativeAdoptionOperationId: f.current.operationId }])
    expect(await f.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    await expect(f.read(f.other!.ref)).rejects.toThrow('native_goal_render_proof_unavailable')
    expect(await f.snapshot()).toEqual(before)
    expect(f.forbidden).not.toHaveBeenCalled()
  }), 60_000)

  it.each(cases)('keeps exact-target missing $domain $format native proof Blocked for $nodeId without any recovery or graph write', async test => run(test, 'exact-target-missing-proof', false, async f => {
    expect(f.current.ref.id).toBe(test.nodeId)
    expect(await f.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    await f.removeNativeProof(f.current.operationId)
    const before = await f.snapshot()
    await expect(f.read(f.current.ref)).rejects.toThrow('native_goal_render_proof_unavailable')
    const blocked = await f.evaluate()
    expect(blocked).toMatchObject({ status: 'Blocked', complete: false })
    expect(blocked.conditions.find(condition => condition.id === 'exact-current-adoption')).toMatchObject({ status: 'Blocked' })
    expect(blocked.conditions.find(condition => condition.id === 'original')).toMatchObject({ status: 'Passed' })
    expect(await f.snapshot()).toEqual(before)
    expect(f.forbidden).not.toHaveBeenCalled()
  }), 60_000)
})

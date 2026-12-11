import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultProviderConfigurationV5, type VideoToolData } from '@hoodmagic/storage'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { ChatResultCanvasReceipt } from '../../shared/ipc/chatResultCanvasTransfer'
import { parseManagedContentLocator } from '../../shared/workbench/managedContentLocator'
import { createLocalAssetUploadService } from '../assets/LocalAssetUploadService'
import { createMainCoreImageProviderService, lookupImageArtifactInVideoToolData } from '../bootstrap/MainCoreImageProviderService'
import { activateImageProviderRuntimes } from '../bootstrap/MainCoreImageRuntimeComposition'
import { createMainCoreModelDiscoveryReadinessResolver } from '../bootstrap/MainCoreRuntimeSupport'
import { createMainProviderGenerationAdapterRegistry } from '../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from '../bootstrap/MainProviderModelDiscoveryComposition'
import { CredentialStore } from '../credentials/credentialStore'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { ImageArtifactStore } from '../images/imageArtifactStore'
import { ImageReferenceStagingService } from '../images/imageReferenceStagingService'
import { ImageTaskCoordinator } from '../images/imageTaskCoordinator'
import { ImageTaskEventBus } from '../images/imageTaskEventBus'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../media/installations/ProviderInstallationService'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog, type ProviderConfigurationV5CatalogStore } from '../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../media/registry/ProviderCapabilityRegistry'
import { createChatResultCanvasTransferRuntime } from '../workbench/canvasTransfer/ChatResultCanvasTransferRuntime'
import { chatResultTransferOperationId } from '../workbench/canvasTransfer/ChatResultCanvasTransferService'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { GoalEvaluation, GoalNativeReader, GoalProposal } from './CreativeGoalTypes'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const out = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/goal-chat-image-canvas-adoption')
const boundary = {
  deterministicNativeMain: 'Passed', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun',
  details: 'Actual V5 discovered/default model, native OpenAI image adapter, ImageTaskCoordinator, original Chat owner, native transfer outbox and permanent graph CREATE, transferred generation claim/events/current selection, production Main goal/delivery readers and real SQLite/local original bytes. Only provider HTTP returns deterministic local PNG bytes. The root input/tool membership is committed through Main to isolate goal integration from autonomous planning. No OpenCode runtime or App is started.',
} as const
async function evidence(name: string, value: unknown) { await mkdir(out, { recursive: true }); await writeFile(join(out, name), JSON.stringify(value, null, 2)) }

// Local exclusive composition follows the existing NativeChatImageChain test.
// Shared fixtures and production code are intentionally not modified.
async function fixture() {
  const f = await templateServiceTestFixture(), directory = f.dataDirectory
  cleanup.push(() => f.close({ preserveFiles: true }))
  const credentials = new CredentialStore({ filePath: join(directory, 'goal-image-fixture-credentials.json'), safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(`fixture:${value}`), decryptString: value => value.toString().replace(/^fixture:/u, '') } })
  const catalogStore: ProviderConfigurationV5CatalogStore = { read: async () => (await f.data.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(), transact: async mutate => {
    let next: ProviderConfigurationV5Catalog | undefined
    await f.data.transact(async data => { next = await mutate(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()); return { ...data, providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']> } })
    if (!next) throw Error('Catalog transaction did not commit.'); return next
  } }
  const adapters = createMainProviderGenerationAdapterRegistry(), builtIn = createBuiltInProviderCapabilityRegistryInput()
  const registry = createProviderCapabilityRegistry({ ...builtIn, runtimeAdapterRegistry: adapters, runtimeAdapterRegistrations: adapters.list() }), support = createBuiltInModelSupportDescriptors(builtIn.modelPresets)
  const configuration = new MediaConfigurationV5Service({ catalogStore, credentialStore: credentials, registry, modelSupportDescriptors: support, modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(f.data) })
  const submissions: { path: string; body: Record<string, unknown>; hashes: string[] }[] = []
  const providerFetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (!init?.method || init.method === 'GET') return Response.json({ data: [{ id: 'gpt-image-2' }] })
    expect(new URL(String(url)).pathname).toBe('/v1/images/generations')
    expect(typeof init.body).toBe('string')
    const body = JSON.parse(init.body as string) as Record<string, unknown>, [width, height] = String(body.size).split('x').map(Number), hashes: string[] = [], outputs: { b64_json: string }[] = []
    for (let index = 0; index < Number(body.n); index++) {
      // A repeated real native generation deliberately returns the same pixel
      // sequence, allowing producer identity to be tested independently of hash.
      const bytes = await sharp({ create: { width: width!, height: height!, channels: 4, background: ['#b02451', '#147d64', '#3f56c6'][index]! } }).png().toBuffer()
      hashes.push(digest(bytes)); outputs.push({ b64_json: bytes.toString('base64') })
    }
    submissions.push({ path: new URL(String(url)).pathname, body, hashes })
    return Response.json({ data: outputs })
  })
  const provider = createMainCoreImageProviderService({ dataStore: f.data, credentialStore: credentials, resolveRuntimeBinding: id => configuration.resolveRuntimeBinding(id, 'image'), generationAdapterRegistry: adapters, providerFetch })
  activateImageProviderRuntimes(adapters, 'chat', provider)
  const discovery = createMainProviderModelDiscoveryService({ getDataStore: () => f.data, getMediaConfigurationV5Service: () => configuration, registry, modelSupportRegistry: new ModelSupportRegistry(support), createDefaultCatalog: createDefaultProviderConfigurationV5, providerFetch })
  const installations = new ProviderInstallationService({ mediaConfigurationV5Service: configuration, providerModelDiscoveryService: discovery }), { registryFingerprint } = await installations.listProviderDefinitions()
  const installation = await installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'official', displayName: 'Local exact-goal image fixture', url: 'https://api.openai.com/v1', apiKey: 'test-fixture-only-image-goal-key' })
  const preview = await installations.previewProviderModels({ providerInstallationId: installation.id }), candidate = preview.items.find(item => item.upstreamModel === 'gpt-image-2')
  if (!candidate) throw Error('Actual image model discovery did not return the supported native candidate.')
  const model = (await installations.addSelectedProviderModels({ registryFingerprint, providerInstallationId: installation.id, previewToken: preview.previewToken, selectedModelIds: [candidate.id] })).models[0]!
  await installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'image', modelConfigId: model.id })
  const projects = new CreativeProjectService(f.store, f.data), created = await projects.createProject({ operationId: 'image-goal-project', title: 'Exact Chat image Canvas goal', creationMode: 'chat' }) as { projectId: string; sessionId: string }
  const store = new Proxy(f.database as SqliteGenerationRepository, { get(target, key) { if (key === 'close') return async () => {}; const value: unknown = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
  const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow: id => f.repository.getWorkflow(id) }); cleanup.push(() => host.dispose())
  const lookup = async (id: string) => lookupImageArtifactInVideoToolData(await f.data.readStrict(), id)
  const staging = new ImageReferenceStagingService({ directory: join(directory, 'image-references'), artifactDirectory: join(directory, 'image-artifacts'), lookupArtifact: lookup, readArtifact: artifact => readFile(artifact.filePath), readTasks: async () => (await f.data.read()).imageTasks })
  const coordinator = new ImageTaskCoordinator({ dataStore: f.data, providerService: provider, stagingService: staging, artifactStore: new ImageArtifactStore({ directory: join(directory, 'image-artifacts') }), eventBus: new ImageTaskEventBus() }); cleanup.push(() => coordinator.dispose())
  const localAssets = createLocalAssetUploadService({ dataStore: f.data, readData: () => f.data.readStrict(), localAssetResultsDir: join(directory, 'local-assets'), dialog: { showOpenDialog: f.notCalled }, objectStorageService: {} as never })
  const core = { readVideoToolData: () => f.data.readStrict(), getVideoToolDataDir: () => directory, getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects, getGenerationStorageRuntime: () => ({ writable: true, workbenchStore: f.store, store }), getMediaConfigurationV5Service: () => configuration, getImageTaskCoordinator: () => coordinator, getImageReferenceStagingService: () => staging, lookupImageArtifact: lookup, getLocalAssetUploadService: () => localAssets } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as MainWorkflowRuntime
  const transfer = createChatResultCanvasTransferRuntime({ core, workflows, publish: vi.fn() }); cleanup.push(() => transfer.dispose())
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, getChatResultCanvasTransfer: () => transfer })
  const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as never })
  const harness = new CreativeHarnessService({ projects, ports, deliveryVerifier: verifier, directory: join(directory, 'creative-image-goal'), animation: {} as never, extensions: new CreativeExtensions({ projects, root: join(directory, 'image-goal-extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled }); cleanup.push(() => harness.close())
  const rootTurnId = 'original-image-user-goal', text = '在独立 Chat 生成三张图片，把第二张准确原件采用到可编辑的原生画板图片节点；保留来源和人工续改。', session = await projects.session(created.sessionId)
  await projects.commit(`${rootTurnId}:admit`, {}, [
    { kind: 'operation', id: rootTurnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, inputId: `${rootTurnId}-input`, text, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: text, nativeGoalMessageId: `${rootTurnId}-message`, settings: { reviewPolicy: 'automatic' } }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, messages: [{ id: `${rootTurnId}-message`, turnId: rootTurnId, role: 'user', text, createdAt: '2026-11-13T00:00:00Z' }] } },
  ], null)
  const scope = (operationId: string) => ({ ...created, operationId })
  const execute = async (tool: string, input: unknown, operationId: string) => {
    const receipt = await harness.business.execute(tool, input, scope(operationId)), root = (await projects.get('operation', rootTurnId))!
    await projects.commit(`${operationId}:admitted-tool-membership`, {}, [{ kind: 'operation', id: root.id, projectId: created.projectId, expectedRevision: root.revision, value: { ...root.value, toolOperationIds: [...root.value.toolOperationIds as string[], operationId] } }], null)
    return receipt
  }
  const chat = (await execute('project_create_task', { kind: 'chat', title: 'Native image-only Chat' }, 'create-source-chat')).result as { workspaceItemId: string }
  expect((await f.data.readStrict()).workspaceItems.some(item => item.kind === 'canvas')).toBe(false)
  const canvas = (await execute('project_create_task', { kind: 'canvas', title: 'Explicit native image adoption target' }, 'create-target-canvas')).result as { workspaceItemId: string; workflowId: string }
  const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'source', kind: 'image_task', source: 'created' }, { id: 'target', kind: 'canvas_node', source: 'created' }, { id: 'graph', kind: 'workflow', source: 'existing', ref: { kind: 'workflow', id: canvas.workflowId } }], requirements: [
    { id: 'editable-native-graph', kind: 'canvas_graph', targetSlot: 'graph', exact: true, nodes: [{ key: 'image', type: 'image_generation', data: { functionMode: 'generate', modelConfigId: model.id } }], edges: [] },
    { id: 'terminal', kind: 'task_terminal', sourceSlot: 'source' }, { id: 'all-three-originals', kind: 'originals', sourceSlot: 'source', count: 3 }, { id: 'second-original-adopted', kind: 'adopted', sourceSlot: 'source', candidateIndex: 1, targetSlot: 'target' },
  ] }
  const decision = await harness.goals.propose(scope('propose-whole-image-goal'), rootTurnId, proposal)
  await harness.goals.answerHuman({ operationId: 'human-confirms-whole-image-goal', projectId: created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
  const goal = (await harness.goals.read(created.projectId, rootTurnId))!, ref = { rootTurnId, hash: goal.hash, generation: goal.generation }, context = { ...created, rootTurnId, hash: goal.hash }
  const reader = (harness as unknown as { goalReader: GoalNativeReader }).goalReader
  const generate = async (id: string, prompt = 'Three exact local color candidates; select the second green original.') => {
    const generated = await execute('chat_image_generate', { workspaceItemId: chat.workspaceItemId, request: { prompt, count: 3 } }, id), taskId = (generated.result as { taskId: string }).taskId
    await vi.waitFor(async () => expect((await coordinator.list()).find(item => item.id === taskId)?.status).toBe('succeeded'), { timeout: 15000 })
    const task = (await coordinator.list()).find(item => item.id === taskId)!, artifacts = (await f.data.readStrict()).imageArtifacts.filter(item => item.taskId === taskId)
    expect(artifacts).toHaveLength(3)
    expect(task.request).toMatchObject({ origin: { kind: 'chat', workspaceItemId: chat.workspaceItemId }, modelConfigId: model.id, count: 3, prompt })
    return { id, generated, task, artifacts, chosen: artifacts[1]! }
  }
  const source = await generate('original-chat-image-producer')
  await harness.goals.bindCreated(scope('bind-real-source-task'), ref, 'source', source.id, 0)
  const adopt = async (id: string, from = source) => {
    const graph = await f.repository.getWorkflow(canvas.workflowId), input = { source: { kind: 'image_artifact' as const, workspaceItemId: chat.workspaceItemId, taskId: from.task.id, artifactId: from.chosen.id }, target: { kind: 'existing' as const, workspaceItemId: canvas.workspaceItemId, expectedGraphRevision: graph.revision } }
    const accepted = await execute('chat_result_to_canvas', input, id), transferred = accepted.result as ChatResultCanvasReceipt
    return { id, input, accepted, transferred, target: { kind: 'canvas_node' as const, id: transferred.nodeId, parentId: transferred.workflowId } }
  }
  const adopted = await adopt('adopt-exact-second-chat-image')
  await harness.goals.bindCreated(scope('bind-real-transfer-node'), ref, 'target', adopted.id, 0)
  const evaluations: GoalEvaluation[] = [], evaluate = async () => { const result = await harness.goals.evaluateRoot(created.projectId, rootTurnId, true); evaluations.push(result); return result }
  return { f, projects, created, configuration, model, host, coordinator, harness, execute, scope, chat, canvas, submissions, source, generate, adopted, adopt, reader, ref, context, evaluations, evaluate, rootTurnId }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function run(name: string, check: (a: Fixture) => Promise<void>) {
  const a = await fixture()
  try { await check(a) } catch (error) { await evidence(`${name}-failure-${Date.now()}.json`, { status: 'Failed', boundary, error: String(error), stack: error instanceof Error ? error.stack : undefined, profileDirectory: a.f.root, submissions: a.submissions, evaluations: a.evaluations, operations: await a.projects.list('operation', a.created.projectId), workflow: await a.f.repository.getWorkflow(a.canvas.workflowId) }); throw error }
}

describe('E08 complete native Chat image to Canvas goal', () => {
  it('proves the exact second original, native editable structure and transfer CREATE/current selection, then preserves actual human continuation and original pin across cold read', async () => run('exact-image-adoption', async a => {
    const initial = await a.evaluate(); expect(initial).toMatchObject({ status: 'Passed', complete: true })
    expect(initial.conditions).toHaveLength(4); expect(initial.conditions.every(item => item.status === 'Passed')).toBe(true)
    const nativeId = chatResultTransferOperationId(a.adopted.id), outbox = (await a.projects.store.workbench({ type: 'getOperation', input: { id: nativeId } }))!, graph = await a.f.repository.getWorkflow(a.canvas.workflowId)
    const nativeRun = await a.host.queries.requireRun(a.adopted.transferred.runId), targetArtifact = (await a.host.queries.getArtifacts(nativeRun.id)).find(item => item.id === a.adopted.transferred.artifactId)!, selection = (await a.host.queries.getSelection(graph.id, a.adopted.target.id))!
    const originalBytes = await readFile(a.source.chosen.filePath), original = { id: a.source.chosen.id, sha256: digest(originalBytes), sizeBytes: originalBytes.length }, adoption = await a.reader.adoption(a.context, a.adopted.target)
    expect(outbox).toMatchObject({ kind: 'chat_result_canvas_transfer', state: 'published', publicResult: { nodeId: a.adopted.target.id, workflowId: graph.id, runId: nativeRun.id, artifactId: targetArtifact.id } })
    expect(graph.appliedCanvasCommands?.some(command => command.nodeIdentityAssignments?.some(assignment => assignment.permanentNodeId === a.adopted.target.id))).toBe(true)
    expect(nativeRun).toMatchObject({ purpose: 'result_transfer', status: 'succeeded', transferSource: { sourceIdentity: a.adopted.input.source } })
    expect(selection).toMatchObject({ runId: nativeRun.id, artifactId: targetArtifact.id, availability: 'available' })
    expect(targetArtifact.id).not.toBe(original.id)
    expect(adoption.selections).toEqual([{ sourceOperationId: a.source.id, original, nativeAdoptionOperationId: nativeRun.commandId }])
    expect(a.source.artifacts.map(artifact => artifact.contentHash)).toEqual(a.submissions[0]!.hashes)
    expect(new Set(a.submissions[0]!.hashes).size).toBe(3)
    const locator = parseManagedContentLocator(targetArtifact.locator.kind === 'controlled_local' ? targetArtifact.locator.url : '')
    if (!locator) throw Error('Actual transferred image must have its managed original locator.')
    const targetOriginal = await a.f.library.managed.resolve(locator.id)
    expect(digest(await readFile(targetOriginal.filePath))).toBe(original.sha256)
    expect(await a.harness.business.execute('chat_result_to_canvas', a.adopted.input, a.scope(a.adopted.id))).toEqual(a.adopted.accepted)
    const node = graph.nodes.find(item => item.id === a.adopted.target.id)!
    if (node.type !== 'image_generation') throw Error('Transferred result must remain an editable native image-generation node.')
    const humanPrompt = '人工续改：保留第二张原件和节点身份，下一次改为夜景。'
    await a.f.repository.applyCanvasCommand({ commandId: 'human-edits-exact-image-node', workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...node, position: { x: 712, y: 318 }, data: { ...node.data, prompt: humanPrompt } }] }] })
    const afterHuman = await a.evaluate(); expect(afterHuman).toMatchObject({ status: 'Passed', complete: true })
    await a.host.pinArtifact({ type: 'pin_generation_artifact', commandId: 'human-pins-original-second-image', workflowId: graph.id, nodeId: node.id, runId: nativeRun.id, artifactId: targetArtifact.id, expectedSelectionRevision: selection.revision })
    const pinned = await a.reader.adoption(a.context, a.adopted.target)
    expect(pinned.selections).toEqual([{ sourceOperationId: a.source.id, original, nativeAdoptionOperationId: 'human-pins-original-second-image' }])
    const final = await a.evaluate(); expect(final).toMatchObject({ status: 'Passed', complete: true })
    const reopened = new SqliteGenerationRepository(a.f.databasePath)
    try {
      const cold = await reopened.readAtomicProjection(graph.id)
      expect(cold.selections.find(item => item.nodeId === node.id)).toMatchObject({ runId: nativeRun.id, artifactId: targetArtifact.id, policy: 'pinned' })
      expect(cold.runs.find(item => item.id === nativeRun.id)).toEqual(nativeRun)
    } finally { await reopened.close() }
    expect((await a.f.repository.getWorkflow(graph.id)).nodes.find(item => item.id === node.id)).toMatchObject({ position: { x: 712, y: 318 }, data: { prompt: humanPrompt } })
    expect(a.submissions).toHaveLength(1); expect(a.f.notCalled).not.toHaveBeenCalled()
    await evidence('exact-image-adoption.json', { status: 'Passed', boundary, profileDirectory: a.f.root, initial, afterHuman, final, sourceOperationId: a.source.id, sourceTask: a.source.task, sourceArtifacts: a.source.artifacts, selectedCandidateIndex: 1, original, adopted: a.adopted, nativeOutbox: outbox, nativeRun, targetArtifact, selection, adoption, pinned, humanPrompt, humanPosition: { x: 712, y: 318 }, submissions: a.submissions, coldNativeRead: 'Passed' })
  }), 60000)

  it('refuses same-byte adoption from a distinct real Chat image producer while preserving that valid second producer and its native target', async () => run('same-byte-source-isolation', async a => {
    expect(await a.evaluate()).toMatchObject({ status: 'Passed', complete: true })
    const second = await a.generate('other-real-chat-image-producer', 'A distinct actual Chat image task deliberately receives identical local pixels.'), adopted = await a.adopt('adopt-other-real-image-same-bytes', second)
    const firstBytes = await readFile(a.source.chosen.filePath), secondBytes = await readFile(second.chosen.filePath)
    expect(second.task.id).not.toBe(a.source.task.id); expect(second.chosen.id).not.toBe(a.source.chosen.id); expect(digest(secondBytes)).toBe(digest(firstBytes))
    const otherAdoption = await a.reader.adoption(a.context, adopted.target), otherRun = await a.host.queries.requireRun(adopted.transferred.runId)
    expect(otherAdoption.selections).toEqual([{ sourceOperationId: second.id, original: { id: second.chosen.id, sha256: digest(secondBytes), sizeBytes: secondBytes.length }, nativeAdoptionOperationId: otherRun.commandId }])
    const previousGoal = (await a.harness.goals.read(a.created.projectId, a.rootTurnId))!, previousDecision = (await a.projects.get('document', previousGoal.decisionId))!
    await a.harness.goals.reviseHuman({ operationId: 'human-revises-exact-image-checklist', projectId: a.created.projectId, decisionId: previousDecision.id, expectedRevision: previousDecision.revision, answer: 'revise_complete_checklist' })
    const proposal: GoalProposal = { purpose: 'goal_proposal', intent: 'native', slots: [
      { id: 'original-source', kind: 'image_task', source: 'existing', ref: { kind: 'image_task', id: a.source.task.id, parentId: a.chat.workspaceItemId } }, { id: 'actual-target', kind: 'canvas_node', source: 'existing', ref: adopted.target },
    ], requirements: [{ id: 'only-original-source-counts', kind: 'adopted', sourceSlot: 'original-source', candidateIndex: 1, targetSlot: 'actual-target' }] }
    const decision = await a.harness.goals.propose(a.scope('propose-explicit-original-image-source-goal'), a.rootTurnId, proposal)
    await a.harness.goals.answerHuman({ operationId: 'human-confirms-original-image-source-target', projectId: a.created.projectId, decisionId: decision.decisionId, expectedRevision: decision.revision, answer: 'confirm_complete_checklist' })
    const wrongSource = await a.evaluate()
    expect(wrongSource).toMatchObject({ status: 'Failed', complete: false, conditions: [{ id: 'only-original-source-counts', status: 'Failed' }] })
    expect(a.submissions).toHaveLength(2)
    expect(await a.host.queries.requireRun(otherRun.id)).toEqual(otherRun)
    expect(a.f.notCalled).not.toHaveBeenCalled()
    await evidence('same-byte-source-isolation.json', { status: 'Passed', boundary, profileDirectory: a.f.root, firstSource: { operationId: a.source.id, taskId: a.source.task.id, artifactId: a.source.chosen.id }, secondSource: { operationId: second.id, taskId: second.task.id, artifactId: second.chosen.id }, sameSha256: digest(firstBytes), secondNativeAdoption: adopted, otherAdoption, wrongSource, submissions: a.submissions })
  }), 60000)
})

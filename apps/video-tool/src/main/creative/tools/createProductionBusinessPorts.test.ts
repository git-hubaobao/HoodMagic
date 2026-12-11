import { writeFile, mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createAcceptedGenerationRun, type GenerationExecutor, type GenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import { createCanvasPrimaryWorkflow, type CanvasCommandResult } from '@hoodmagic/video-core'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeTask } from '../../../shared/creative/contracts'
import type { ChatTextMessage, ChatTextPage, ChatTextVersion } from '../../../shared/workbench/chatText'
import type { ChatAudioMessagePage, ChatAudioMessageView } from '../../../shared/workbench/chatAudio'
import type { CanvasProjectExportInspection } from '../../../shared/workbench/portableProject'
import type { WorkbenchTemplateDetail, WorkbenchTemplatePage, WorkbenchTemplateSummary } from '../../../shared/workbench/templates'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { chatTextMessageId } from '../../workbench/chatText/ChatTextInvocationFactory'
import { ChatAudioService } from '../../workbench/chatAudio/ChatAudioService'
import { ChatAudioInvocationFactory } from '../../workbench/chatAudio/ChatAudioInvocationFactory'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import type { GenerationStore } from '../../features/generation/GenerationStore'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { DirectorSceneService } from '../../workbench/director/DirectorSceneService'
import { DirectorExportCoordinator } from '../../workbench/director/DirectorExportCoordinator'
import { StoryboardRuntime } from '../../workbench/storyboard/StoryboardRuntime'
import { officialVideoCapabilityValues } from '../../media/registry/officialVideoManifests'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Service'
import { stageProjectContainer } from '../../workbench/projects/ProjectContainerReader'
import { validateStagedPortableProject } from '../../workbench/projects/PortableProjectValidation'
import { templateServiceTestFixture, templateTestMetadata } from '../../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import type { CreativeToolReceipt, CreativeToolScope } from '../../../shared/creative/tools'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { CreativeBusinessTools } from './CreativeBusinessTools'
import { CreativeCanvasHistoryService } from './CreativeCanvasHistoryService'
import { CreativeChatMediaDraftService } from './CreativeChatMediaDraftService'

const cleanup: (() => Promise<void>)[] = []
const observed = new Map<string, { invocations: number; phases: string[]; rejected: number }>()
let catalog: ReturnType<CreativeBusinessTools['catalog']> = [], capabilities: ReturnType<CreativeBusinessTools['capabilities']> = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
afterAll(async () => {
  const output = resolve('../../output/creative-harness'); await mkdir(output, { recursive: true })
  await writeFile(resolve(output, 'business-tool-coverage.json'), JSON.stringify({
    evidenceClass: 'Production Main port factory with isolated application services, SQLite and real managed files. This report is not full App, paid-provider or all-tools execution evidence.',
    distinction: { bound: 'A Main function is registered. Binding alone does not prove execution.', invoked: 'This test file actually called the tool. Rejections include intentional stale-write and unsafe-input cases.', notInvoked: 'Registered but not invoked by this integration file; assess dedicated tests and packaged App separately.', notBoundInFixture: 'Optional services intentionally absent from this isolated fixture; use packaged settings.capabilities for the complete live production composition.' },
    boundTools: catalog.map(tool => tool.name), invokedTools: [...observed].map(([tool, facts]) => ({ tool, ...facts })),
    boundButNotInvoked: catalog.map(tool => tool.name).filter(name => !observed.has(name)),
    notBoundInFixture: capabilities.filter(capability => capability.status === 'unsupported'),
    dedicatedEvidence: [
      { file: 'native-chat-text-tests.json', scope: 'Native Chat SQLite messages, immutable versions, generation and existing audio regressions' },
      { file: 'delivery-and-business-tools-tests.json', scope: 'Authoritative delivery receipts, actual originals, unknown-no-resubmit and cloud transfer admission' },
      { file: 'canvas-history-merge-chat-adoption-tests.json', scope: 'Actual Canvas undo/redo/restart/merge and Chat text/image/audio adoption, source/target revision protection. Native Chat image/audio bindings are executed in the separate CreativeChatAdoption integration suite.' },
      { file: 'native-chat-text-ui-tests.json', scope: 'Electron renderer with real SQLite bridge; theme/language/narrow editor; not full packaged App' },
    ], catalog,
  }, null, 2))
})

/** Production port factory and real application services, SQLite and files. This is not a full App test. */
async function fixture(useHarness = false, withAudio = false) {
  const f = await templateServiceTestFixture(); cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data), scenes = new DirectorSceneService(f.store, () => {})
  const shotCatalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
    version: 5,
    providerProfiles: [{ id: 'shot-profile', providerDefinitionId: 'bailian', name: 'Local native compiler fixture', enabled: true }],
    providerConnections: [{ id: 'shot-connection', providerProfileId: 'shot-profile', slotId: 'generation', enabled: true, endpoint: { status: 'configured' }, credential: { fields: [], complete: true, usable: true }, configurationStatus: { state: 'complete' } }],
    mediaModelConfigs: [{ id: 'shot-model', providerConnectionId: 'shot-connection', mediaKind: 'video', label: 'Local native compiler fixture', upstreamModel: 'wan2.1-vace-plus', adapterId: 'bailian.wan', contractVersion: 1, capabilitySchemaId: 'capability.bailian.wan.v1', capabilityValues: officialVideoCapabilityValues('wan2.1-vace-plus')!, enabled: true, buildStatus: { state: 'supported' }, configurationStatus: { state: 'complete' }, connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' }, runtimeReadiness: { state: 'ready' }, surfaceAvailability: { chat: { state: 'ready' }, canvas: { state: 'ready' } } }],
    retiredModelBindings: [], defaults: {},
  }
  type StoryboardDependencies = ConstructorParameters<typeof StoryboardRuntime>[0]
  const storyboardRuntime = new StoryboardRuntime({
    store: f.store, library: f.library, catalog: async () => shotCatalog,
    host: { registerStoryboardOwnerGuard: () => {}, registerRunUpdatedListener: () => () => {} } as unknown as StoryboardDependencies['host'],
    text: {} as StoryboardDependencies['text'], image: {} as StoryboardDependencies['image'], audioArtifacts: {} as StoryboardDependencies['audioArtifacts'],
    resolveAudioBinding: f.notCalled, resolveVideoBinding: f.notCalled, validateAudioReferences: f.notCalled, readImage: f.notCalled,
  })
  cleanup.push(() => storyboardRuntime.dispose())
  const storyboard = storyboardRuntime.documents
  const project = await projects.createProject({ operationId: 'create-creative-project', title: '生产业务工具集成', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
  let chatAudio: ChatAudioService | undefined
  const database = f.database as unknown as GenerationStore
  if (withAudio) {
    const hostStore = new Proxy(database, { get(target, key) { if (key === 'close') return undefined; const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
    const host = new GenerationRuntimeHost({ dataDirectory: f.dataDirectory, store: hostStore, getWorkflow: f.notCalled })
    cleanup.push(async () => { await host.dispose() })
    chatAudio = new ChatAudioService({ store: f.store, host,
      factory: new ChatAudioInvocationFactory({ resolveBinding: f.notCalled, getLibrary: () => f.library, validateReferences: f.notCalled }),
      chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.kind === 'chat' && item.id === id), listModelIdentities: async () => [], enabled: () => false })
    cleanup.push(() => chatAudio!.dispose())
  }
  // These getters expose real production services. Unused app facilities are intentionally absent.
  const core = {
    readVideoToolData: () => f.data.read(), getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects,
    getDirectorRuntime: () => ({ scenes, api: { createDirectorScene: scenes.create.bind(scenes), getDirectorScene: scenes.get.bind(scenes), saveDirectorScene: scenes.save.bind(scenes) } }),
    getStoryboardRuntime: () => storyboardRuntime,
    ...(chatAudio ? { getChatAudioService: () => chatAudio } : {}),
  } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText })
  const harness = useHarness ? new CreativeHarnessService({ projects, ports, directory: resolve(f.root, 'creative'), animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: resolve(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled }) : undefined
  if (harness) cleanup.push(() => harness.close())
  const tools = harness?.business ?? new CreativeBusinessTools({ ports, authorize: async (scope, targets) => { for (const target of targets) if (target.kind === 'task') await projects.assertTask(scope.projectId, target.id) }, journal: { run: async (input, execute) => {
    const key = `tool-receipt:${input.operationId}`, prior = await projects.replay(key, { fingerprint: input.fingerprint }); if (prior) return prior.result as CreativeToolReceipt
    const result = await execute(); await projects.commit(key, { fingerprint: input.fingerprint }, [], result); return result
  } } })
  const execute = tools.execute.bind(tools)
  catalog = tools.catalog(); capabilities = tools.capabilities()
  tools.execute = async (...args: Parameters<typeof execute>) => {
    const entry = observed.get(args[0]) ?? { invocations: 0, phases: [], rejected: 0 }; observed.set(args[0], entry); entry.invocations++
    try { const receipt = await execute(...args); entry.phases.push(receipt.phase); return receipt } catch (error) { entry.rejected++; throw error }
  }
  let sequence = 0
  const scope = (operationId = `tool-${++sequence}`): CreativeToolScope => ({ projectId: project.projectId, sessionId: project.sessionId, operationId })
  return { f, projects, scenes, storyboard, storyboardRuntime, chatText, chatAudio, database, tools, ports, scope, core, workflows, harness }
}

async function attachLegacyCanvas(a: Awaited<ReturnType<typeof fixture>>) {
  const workspaceItemId = 'legacy-task', workflowOwnerId = 'legacy-owner', now = new Date().toISOString()
  await a.f.data.transact(data => ({ ...data, workspaceItems: [...data.workspaceItems, { id: workspaceItemId, kind: 'canvas', workflowOwnerId, title: 'Legacy Canvas', createdAt: now, updatedAt: now, sortOrder: 0 }] }))
  const workflow = await a.f.repository.getPrimaryWorkflow(workflowOwnerId, createCanvasPrimaryWorkflow)
  await a.projects.moveTask({ operationId: 'attach-native-legacy-canvas', workspaceItemId, projectId: a.scope().projectId, expectedRevision: 0 })
  return { workspaceItemId, workflowOwnerId, workflowId: workflow.id, workflow }
}

async function expectDurableHarnessReceipt(projects: CreativeProjectService, receipt: CreativeToolReceipt) {
  expect(receipt).toMatchObject({ operationId: expect.any(String), projectId: expect.any(String), sessionId: expect.any(String), phase: 'completed' })
  expect(await projects.get('operation', receipt.operationId)).toMatchObject({
    kind: 'operation', id: receipt.operationId, projectId: receipt.projectId, revision: 2,
    value: { tool: receipt.tool, phase: 'completed', scope: { projectId: receipt.projectId, sessionId: receipt.sessionId, operationId: receipt.operationId }, receipt },
  })
}

describe('production Main business port bindings with real stores', () => {
  it('binds template merge preparation and publication to the exact Canvas owner, worker grant and current human lease', async () => {
    const a = await fixture(true)
    await a.tools.execute('project_canvas_import_inspect', { format: 'folder' }, a.scope('merge-template-source-inspect'))
    const source = (await a.tools.execute('project_publish_canvas', { preparedOperationId: 'merge-template-source-inspect' }, a.scope('merge-template-source-publish'))).result as { workspaceItemId: string; workflow: { id: string; revision: number; nodes: { id: string }[] } }
    await a.tools.execute('template_save_prepare', { workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Scoped merge template'), includeExamples: true }, a.scope('merge-template-save'))
    const saved = (await a.tools.execute('template_save_commit', { preparedOperationId: 'merge-template-save' }, a.scope('merge-template-commit'))).result as WorkbenchTemplateSummary
    const target = (await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Existing merge destination' }, a.scope('merge-target-create'))).result as { workspaceItemId: string; workflowId: string; workflowRevision: number }
    const destination = { kind: 'current_canvas' as const, workspaceItemId: target.workspaceItemId, workflowId: target.workflowId, expectedRevision: target.workflowRevision }
    const input = { templateId: saved.id, version: saved.version, title: 'Merge reusable contents', destination }
    const prepare = vi.spyOn(a.f.service, 'prepareCanvasTemplateInstance')
    await expect(a.tools.execute('template_apply', { ...input, destination: { ...destination, workflowId: source.workflow.id } }, a.scope('merge-wrong-owner'))).rejects.toMatchObject({ code: 'canvas_preparation_target_invalid' })
    expect(await a.projects.get('operation', 'merge-wrong-owner')).toBeUndefined()
    const contexts = (a.harness as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes, scope = a.scope('merge-worker-denied')
    contexts.set(scope.projectId, Promise.resolve({ projectId: scope.projectId, ownerSessionId: scope.sessionId, scheduler: { snapshot: () => ({ paused: false, works: [{ id: 'source-only-worker', targetRefs: [saved.id, source.workflow.id, source.workspaceItemId] }] }) } }))
    try { await expect(a.tools.execute('template_apply', input, { ...scope, workItemId: 'source-only-worker' })).rejects.toThrow('granted targets') } finally { contexts.delete(scope.projectId) }
    expect(await a.projects.get('operation', scope.operationId)).toBeUndefined()
    expect(prepare).not.toHaveBeenCalled()
    const lease = async (revision: number, active: boolean) => a.projects.commit(`merge-lease-${revision}`, { active }, [{ kind: 'lease', id: 'merge-human-lease', projectId: scope.projectId, expectedRevision: revision, value: { targetId: target.workspaceItemId, active, actor: 'human' } }], null)
    await lease(0, true)
    await expect(a.tools.execute('template_apply', input, a.scope('merge-human-preparation-denied'))).rejects.toThrow('manual editing')
    expect(prepare).not.toHaveBeenCalled()
    await lease(1, false)
    const prepared = await a.tools.execute('template_apply', input, a.scope('merge-admitted-preparation'))
    expect(prepared.result).toMatchObject({ operationId: prepared.operationId, destination })
    expect((await a.f.repository.getWorkflow(target.workflowId)).nodes).toHaveLength(0)
    expect(prepared.targets).toEqual(expect.arrayContaining([{ kind: 'task', id: target.workspaceItemId, revision: target.workflowRevision }, { kind: 'workflow', id: target.workflowId, revision: target.workflowRevision }]))
    await lease(2, true)
    const publish = { preparedOperationId: prepared.operationId }
    await expect(a.tools.execute('project_publish_canvas', publish, a.scope('merge-human-publication-denied'))).rejects.toThrow('manual editing')
    expect((await a.f.repository.getWorkflow(target.workflowId)).nodes).toHaveLength(0)
    await lease(3, false)
    const published = await a.tools.execute('project_publish_canvas', publish, a.scope('merge-published'))
    expect(published.result).toMatchObject({ workspaceItemId: target.workspaceItemId, workflow: { id: target.workflowId, revision: target.workflowRevision + 1 } })
    const graph = await a.f.repository.getWorkflow(target.workflowId)
    expect(graph.nodes).toHaveLength(source.workflow.nodes.length)
    expect(graph.nodes.every(node => !source.workflow.nodes.some(original => original.id === node.id))).toBe(true)
    expect(await a.tools.execute('project_publish_canvas', publish, a.scope('merge-published'))).toEqual(published)
    expect((await a.f.repository.getWorkflow(target.workflowId)).revision).toBe(graph.revision)
    expect(await a.projects.list('task', scope.projectId)).toHaveLength(2)
    for (const receipt of [prepared, published]) await expectDurableHarnessReceipt(a.projects, receipt)
    expect(prepare).toHaveBeenCalledOnce(); expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it.each(['canvas', 'legacy_canvas', 'chat', 'storyboard'] as const)('protects the real %s generation owner from indirect cancellation under a human lease and a restricted work grant', async caseKind => {
    const a = await fixture(true), kind = caseKind === 'legacy_canvas' ? 'canvas' : caseKind
    const task = caseKind === 'legacy_canvas' ? await attachLegacyCanvas(a) : kind === 'storyboard' ? undefined : (await a.tools.execute('project_create_task', { kind, title: 'Protected generation owner' }, a.scope('cancel-owner-task'))).result as { workspaceItemId: string; workflowId?: string }
    if(task&&caseKind!=='legacy_canvas')expect((await a.projects.list('task',a.scope().projectId)).find(record=>record.value.workspaceItemId===task.workspaceItemId)!.value.sessionId).toBe(a.scope().sessionId)
    const book = kind === 'storyboard' ? (await a.tools.execute('storyboard_create', { title: 'Protected generation book' }, a.scope('cancel-owner-book'))).result as { book: { bookId: string } } : undefined
    const targetId = task?.workspaceItemId ?? book!.book.bookId, workflowId = task?.workflowId ?? `native-${kind}-execution-scope`, nodeId = 'native-generation-slot'
    const owner: StartGenerationCommand['owner'] = kind === 'canvas' ? { kind, workspaceItemId: targetId, workflowId, nodeId } : kind === 'chat' ? { kind, workspaceItemId: targetId, messageId: nodeId } : { kind, bookId: targetId, rowId: 'row-1', columnId: 'column-1', cellId: nodeId }
    let command: StartGenerationCommand = { type: 'start_generation', commandId: `owner-${kind}-command`, workflowId, nodeId, owner, mediaKind: 'text', submittedBy: 'user', expectedNodeRevision: 0, inputSnapshot: { prompt: 'No supplier execution.' }, configurationSnapshot: { modelConfigId: 'local-owner-history' } }
    if (kind === 'chat') {
      const draft = await a.chatText.saveDraft({ operationId: 'owner-native-chat-draft', workspaceItemId: targetId, expectedRevision: 0, text: 'No supplier execution.', modelConfigId: 'local-owner-history' })
      const state = await a.f.store.workbench({ type: 'chatTextGenerationState', input: { workspaceItemId: targetId, proposedExecutionScopeId: 'native-chat-text-scope' } })
      const messageId = chatTextMessageId(command.commandId)
      command = { ...command, workflowId: state!.executionScopeId, nodeId: messageId, owner: { kind: 'chat', workspaceItemId: targetId, messageId }, expectedNodeRevision: draft.revision, inputSnapshot: { version: 1, nativeChatText: true, prompt: draft.text } }
    } else if (kind === 'storyboard') {
      let document = await a.storyboard.get(targetId)
      if (!document.rows.length) { await a.storyboard.apply({ commandId: 'owner-native-book-row', clientId: 'owner-test', bookId: targetId, guard: { structureRevision: document.book.structureRevision }, operation: { kind: 'insertRows', count: 1 } }); document = await a.storyboard.get(targetId) }
      const cell = document.cells[0]!, target = { bookId: targetId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
      const prepared = await a.f.store.workbench({ type: 'prepareStoryboardGeneration', input: { request: { commandId: command.commandId, target, expectedValueRevision: cell.valueRevision, expectedDraftRevision: cell.draftRevision, expectedContextToken: 'native-owner-context-token' }, dependencyGuard: {}, frozenInput: { mediaKind: command.mediaKind, inputSnapshot: command.inputSnapshot, configurationSnapshot: command.configurationSnapshot }, contentIds: [] } })
      command = { ...command, workflowId: prepared.executionScopeId, nodeId: cell.cellId, owner: { kind: 'storyboard', ...target } }
    }
    const run = createAcceptedGenerationRun(command, 1, { clock: { now: () => '2026-11-07T00:00:00.000Z' }, ids: { nextId: () => `owner-${kind}-run` } })
    await a.database.transact(run.workflowId, async unit => { await unit.claimCommand({ commandId: run.commandId, fingerprint: run.commandFingerprint, runId: run.id, claimedAt: '2026-11-07T00:00:00.000Z' }); await unit.insertRun(run) })
    const database = new Proxy(a.database, { get(target, key) { if (key === 'close') return undefined; const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
    const host = new GenerationRuntimeHost({ dataDirectory: a.f.dataDirectory, store: database, getWorkflow: id => a.f.repository.getWorkflow(id) }); cleanup.push(async () => { await host.dispose() })
    host.registerExecutor({ mediaKind: 'text', capabilities: { mediaKind: 'text', asynchronous: false, supportsCancellation: true, supportsReconciliation: false, supportsMultipleOutputs: false, supportsIdempotencyKey: false, maxOutputs: 1, acceptedInputMedia: [] },
      prepare: a.f.notCalled, submit: a.f.notCalled, reconcile: a.f.notCalled, materialize: a.f.notCalled, cancel: async () => ({ disposition: 'cancelled' }),
    } as GenerationExecutor<unknown>)
    const nativeCancel = vi.spyOn(host, 'cancel'), workflows = { getWorkflowRepository: () => a.f.repository, getGenerationRuntimeHost: () => host } as unknown as MainWorkflowRuntime
    const ports = createProductionBusinessPorts({ core: a.core, workflows, projects: a.projects, chatText: a.chatText })
    const harness = new CreativeHarnessService({ ...a.harness!.d, ports }); cleanup.push(() => harness.close())
    const scope = a.scope('indirect-cancel'), input = { runId: run.id }
    await a.projects.commit('link-owned-generation', { runId: run.id }, [{ kind: 'link', id: 'owned-generation-link', projectId: scope.projectId, expectedRevision: 0, value: { objectId: run.id, objectKind: 'generation_run', access: 'write' } }], null)
    await a.projects.commit('takeover-generation-owner', { targetId }, [{ kind: 'lease', id: 'generation-owner-lease', projectId: scope.projectId, expectedRevision: 0, value: { targetId, active: true } }], null)
    await expect(harness.business.execute('generation_cancel', input, scope)).rejects.toThrow('manual editing')
    expect(nativeCancel).not.toHaveBeenCalled(); expect((await host.queries.requireRun(run.id)).status).toBe('accepted')
    await a.projects.commit('release-generation-owner', { targetId }, [{ kind: 'lease', id: 'generation-owner-lease', projectId: scope.projectId, expectedRevision: 1, value: { targetId, active: false } }], null)
    const contexts = (harness as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes
    contexts.set(scope.projectId, Promise.resolve({ projectId: scope.projectId, ownerSessionId: scope.sessionId, scheduler: { snapshot: () => ({ paused: false, works: [{ id: 'restricted-canceller', targetRefs: [run.id] }] }) } }))
    try { await expect(harness.business.execute('generation_cancel', input, { ...scope, operationId: 'restricted-indirect-cancel', workItemId: 'restricted-canceller' })).rejects.toThrow('granted targets') } finally { contexts.delete(scope.projectId) }
    expect(nativeCancel).not.toHaveBeenCalled()
    contexts.set(scope.projectId, Promise.resolve({ projectId: scope.projectId, ownerSessionId: scope.sessionId, scheduler: { snapshot: () => ({ paused: false, works: [{ id: 'authorized-canceller', targetRefs: [kind === 'canvas' ? workflowId : targetId] }] }) } }))
    let receipt: CreativeToolReceipt
    try { receipt = await harness.business.execute('generation_cancel', input, { ...scope, operationId: 'authorized-owner-cancel', workItemId: 'authorized-canceller' }) } finally { contexts.delete(scope.projectId) }
    expect(receipt.targets).toContainEqual({ kind: kind === 'storyboard' ? 'storyboard' : 'task', id: targetId })
    expect((await host.queries.requireRun(run.id)).status).toBe('cancelled'); expect(nativeCancel).toHaveBeenCalledOnce()
  })
  it('protects a real queued Director export scene from indirect cancellation under a human lease and restricted work grant', async () => {
    const a = await fixture(true), scene = (await a.tools.execute('director_create', { title: 'Protected export scene' }, a.scope('protected-director-create'))).result as Awaited<ReturnType<DirectorSceneService['create']>>
    const exports = new DirectorExportCoordinator({ dataDirectory: a.f.dataDirectory, store: a.f.store, managed: a.f.library.managed,
      render: async (_snapshot, _directory, signal) => new Promise((_resolve, reject) => { if (signal.aborted) reject(new Error('Native cancelled render')); else signal.addEventListener('abort', () => reject(new Error('Native cancelled render')), { once: true }) }),
      verifyTextures: async () => {}, changed: () => {}, libraryChanged: () => {},
    }); cleanup.push(() => exports.dispose())
    const core = { ...a.core, getDirectorRuntime: () => ({ scenes: a.scenes, api: { getDirectorExport: (id: string) => exports.get(id), cancelDirectorExport: (id: string) => exports.cancel(id) } }) } as unknown as MainCoreRuntime
    const ports = createProductionBusinessPorts({ core, workflows: a.workflows, projects: a.projects, chatText: a.chatText })
    const harness = new CreativeHarnessService({ ...a.harness!.d, ports }); cleanup.push(() => harness.close())
    const job = await exports.start({ operationId: 'protected-native-director-export', sceneId: scene.id, expectedRevision: scene.revision, shotId: scene.content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 })
    const nativeCancel = vi.spyOn(exports, 'cancel'), scope = a.scope('indirect-director-cancel'), input = { exportId: job.id }
    await a.projects.commit('link-owned-director-export', input, [{ kind: 'link', id: 'owned-director-export-link', projectId: scope.projectId, expectedRevision: 0, value: { objectId: job.id, objectKind: 'director_export', access: 'write' } }], null)
    await a.projects.commit('takeover-director-owner', { targetId: scene.id }, [{ kind: 'lease', id: 'director-owner-lease', projectId: scope.projectId, expectedRevision: 0, value: { targetId: scene.id, active: true } }], null)
    await expect(harness.business.execute('director_render_cancel', input, scope)).rejects.toThrow('manual editing')
    expect(nativeCancel).not.toHaveBeenCalled(); expect(['queued', 'rendering']).toContain((await exports.get(job.id)).state)
    await a.projects.commit('release-director-owner', { targetId: scene.id }, [{ kind: 'lease', id: 'director-owner-lease', projectId: scope.projectId, expectedRevision: 1, value: { targetId: scene.id, active: false } }], null)
    const contexts = (harness as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes
    contexts.set(scope.projectId, Promise.resolve({ projectId: scope.projectId, ownerSessionId: scope.sessionId, scheduler: { snapshot: () => ({ paused: false, works: [{ id: 'restricted-director-canceller', targetRefs: [job.id] }] }) } }))
    try { await expect(harness.business.execute('director_render_cancel', input, { ...scope, operationId: 'restricted-director-cancel', workItemId: 'restricted-director-canceller' })).rejects.toThrow('granted targets') } finally { contexts.delete(scope.projectId) }
    expect(nativeCancel).not.toHaveBeenCalled()
    contexts.set(scope.projectId, Promise.resolve({ projectId: scope.projectId, ownerSessionId: scope.sessionId, scheduler: { snapshot: () => ({ paused: false, works: [{ id: 'authorized-director-canceller', targetRefs: [scene.id] }] }) } }))
    let receipt: CreativeToolReceipt
    try { receipt = await harness.business.execute('director_render_cancel', input, { ...scope, operationId: 'authorized-director-owner-cancel', workItemId: 'authorized-director-canceller' }) } finally { contexts.delete(scope.projectId) }
    expect(receipt.targets).toContainEqual({ kind: 'director_scene', id: scene.id })
    expect((await exports.get(job.id)).state).toBe('cancelled'); expect(nativeCancel).toHaveBeenCalledOnce()
  })
  it.each(['project', 'session', 'work'] as const)('rejects a foreign %s actor cancelling a running sibling local import without stopping its original', async changed => {
    const a = await fixture(true), originalPath = resolve(a.f.root, 'held-real-import.txt')
    await writeFile(originalPath, 'Original bytes must finish after the rejected foreign cancellation.')
    let entered!: () => void, release!: () => void
    const started = new Promise<void>(resolve => { entered = resolve }), held = new Promise<void>(resolve => { release = resolve })
    const originalImport = a.f.library.managed.importFile.bind(a.f.library.managed)
    vi.spyOn(a.f.library.managed, 'importFile').mockImplementation(async (...args) => { entered(); await held; return originalImport(...args) })
    const nativeCancel = vi.spyOn(a.f.library, 'cancelImport')
    const ports = createProductionBusinessPorts({ core: a.core, workflows: a.workflows, projects: a.projects, chatText: a.chatText,
      importGrantedFiles: request => a.f.library.importGranted({ operationId: request.operationId, target: { scope: { kind: 'local' }, folderId: null } }, [{ kind: 'path', path: originalPath }]),
    })
    const harness = new CreativeHarnessService({ ...a.harness!.d, ports }); cleanup.push(() => harness.close())
    const importScope = { ...a.scope('guarded-running-import'), workItemId: 'original-import-worker' }
    await harness.business.execute('library_import', { grantId: 'fixture-native-grant', relativePaths: ['held-real-import.txt'] }, importScope)
    await started
    let foreignScope = { ...importScope, operationId: `foreign-import-cancel-${changed}` }
    if (changed === 'project') foreignScope = { ...foreignScope, ...await a.projects.createProject({ operationId: 'foreign-import-parent', title: 'Foreign import parent', creationMode: 'mixed' }) as { projectId: string; sessionId: string } }
    else if (changed === 'session') foreignScope = { ...foreignScope, ...await a.projects.createSession({ operationId: 'foreign-import-session', projectId: importScope.projectId, title: 'Sibling import session' }) as { sessionId: string } }
    else foreignScope.workItemId = 'foreign-import-worker'
    try {
      await expect(harness.business.execute('library_import_cancel', { batchId: importScope.operationId }, foreignScope)).rejects.toMatchObject({ code: 'creative_import_scope_invalid' })
      expect(nativeCancel).not.toHaveBeenCalled()
      expect(await a.f.library.batches.get(importScope.operationId)).toMatchObject({ state: 'running', cancelRequested: false })
    } finally { release() }
    const startedAt = Date.now()
    while ((await a.f.library.batches.get(importScope.operationId)).state === 'running') { if (Date.now() - startedAt > 3000) throw new Error('Original local import did not continue'); await new Promise(resolve => setTimeout(resolve, 10)) }
    const completed = await a.f.library.batches.get(importScope.operationId)
    expect(completed).toMatchObject({ state: 'completed', cancelRequested: false, items: [expect.objectContaining({ state: 'succeeded' })] })
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('keeps project-wide import reads while allowing only the original actor cancellation and idempotent replay', async () => {
    const a = await fixture(true), originalPath = resolve(a.f.root, 'owned-import-cancel.txt')
    await writeFile(originalPath, 'A native local original.')
    let entered!: () => void, release!: () => void
    const started = new Promise<void>(resolve => { entered = resolve }), held = new Promise<void>(resolve => { release = resolve })
    const originalImport = a.f.library.managed.importFile.bind(a.f.library.managed)
    vi.spyOn(a.f.library.managed, 'importFile').mockImplementation(async (...args) => { entered(); await held; return originalImport(...args) })
    const nativeCancel = vi.spyOn(a.f.library, 'cancelImport')
    const ports = createProductionBusinessPorts({ core: a.core, workflows: a.workflows, projects: a.projects, chatText: a.chatText,
      importGrantedFiles: request => a.f.library.importGranted({ operationId: request.operationId, target: { scope: { kind: 'local' }, folderId: null } }, [{ kind: 'path', path: originalPath }]),
    })
    const harness = new CreativeHarnessService({ ...a.harness!.d, ports }); cleanup.push(() => harness.close())
    const importScope = { ...a.scope('owned-running-import'), workItemId: 'owned-import-worker' }, input = { batchId: importScope.operationId }
    await harness.business.execute('library_import', { grantId: 'fixture-native-grant', relativePaths: ['owned-import-cancel.txt'] }, importScope)
    await started
    try {
      const sibling = await a.projects.createSession({ operationId: 'import-read-sibling', projectId: importScope.projectId, title: 'Sibling reads' }) as { sessionId: string }
      expect((await harness.business.execute('library_imports', {}, { ...a.scope('sibling-import-list'), ...sibling })).result).toEqual(expect.arrayContaining([expect.objectContaining({ id: importScope.operationId })]))
      const cancellationScope = { ...importScope, operationId: 'owned-import-cancellation' }
      const receipt = await harness.business.execute('library_import_cancel', input, cancellationScope)
      expect(await harness.business.execute('library_import_cancel', input, cancellationScope)).toEqual(receipt)
      expect(nativeCancel).toHaveBeenCalledOnce()
    } finally { release() }
    // The native Main human API stays callable independently from Harness scope.
    await a.f.library.cancelImport(importScope.operationId)
    expect(nativeCancel).toHaveBeenCalledTimes(2)
  })
  it.each(['project', 'session', 'work'] as const)('rejects a foreign %s actor committing another native template preparation', async changed => {
    const a = await fixture(true)
    const source = (await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Template source' }, a.scope('template-source'))).result as { workspaceItemId: string; workflowId: string }
    const workflow = await a.f.repository.getWorkflow(source.workflowId)
    const preparationScope = { ...a.scope('guarded-template-prepare'), workItemId: 'template-worker' }
    await a.tools.execute('template_save_prepare', { workspaceItemId: source.workspaceItemId, expectedGraphRevision: workflow.revision, metadata: templateTestMetadata('Scoped template') }, preparationScope)
    let foreignScope = { ...preparationScope, operationId: `foreign-template-${changed}` }
    if (changed === 'project') {
      const other = await a.projects.createProject({ operationId: 'foreign-template-project', title: 'Foreign parent', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
      foreignScope = { ...foreignScope, ...other }
    } else if (changed === 'session') {
      const other = await a.projects.createSession({ operationId: 'foreign-template-session', projectId: preparationScope.projectId, title: 'Sibling main conversation' }) as { sessionId: string }
      foreignScope = { ...foreignScope, ...other }
    } else foreignScope.workItemId = 'sibling-template-worker'
    await expect(a.tools.execute('template_save_commit', { preparedOperationId: preparationScope.operationId }, foreignScope)).rejects.toMatchObject({ code: 'template_preparation_scope_invalid' })
    expect((await a.f.service.queryWorkbenchTemplates({ search: 'Scoped template' })).items).toEqual([])
    expect(await a.projects.get('operation', foreignScope.operationId)).toBeUndefined()
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('refuses unadmitted human template preparations while preserving the native human save workflow', async () => {
    const a = await fixture(true)
    const source = (await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Human template source' }, a.scope('human-template-source'))).result as { workspaceItemId: string; workflowId: string }
    const workflow = await a.f.repository.getWorkflow(source.workflowId)
    const prepared = await a.f.service.prepareCanvasTemplate({ operationId: 'human-native-prepare', workspaceItemId: source.workspaceItemId, expectedGraphRevision: workflow.revision, metadata: templateTestMetadata('Human native template') })
    await expect(a.tools.execute('template_save_commit', { preparedOperationId: prepared.operationId }, a.scope('steal-human-preparation'))).rejects.toMatchObject({ code: 'template_preparation_scope_invalid' })
    const saved = await a.f.service.commitCanvasTemplateSave(prepared.operationId)
    expect(saved).toMatchObject({ title: 'Human native template', version: 1 })
    expect(await a.f.service.commitCanvasTemplateSave(prepared.operationId)).toEqual(saved)
  })
  it('retains frozen template authority in SQLite across port reconstruction and rechecks a newly restored human lease before commit', async () => {
    const a = await fixture(true)
    const source = (await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Durable template source' }, a.scope('durable-template-source'))).result as { workspaceItemId: string; workflowId: string }
    const workflow = await a.f.repository.getWorkflow(source.workflowId), prepareScope = a.scope('durable-template-prepare')
    await a.tools.execute('template_save_prepare', { workspaceItemId: source.workspaceItemId, expectedGraphRevision: workflow.revision, metadata: templateTestMetadata('Lease-protected template') }, prepareScope)
    const reopenedDatabase = new SqliteGenerationRepository(a.f.databasePath); cleanup.push(async () => { await reopenedDatabase.close() })
    const projects = new CreativeProjectService(reopenedDatabase, a.f.data)
    const ports = createProductionBusinessPorts({ core: a.core, workflows: a.workflows, projects, chatText: a.chatText })
    const restarted = new CreativeHarnessService({ ...a.harness!.d, projects, ports }); cleanup.push(() => restarted.close())
    await projects.commit('restore-human-template-lease', { targetId: source.workspaceItemId }, [{ kind: 'lease', id: 'restored-template-lease', projectId: prepareScope.projectId, expectedRevision: 0, value: { targetId: source.workspaceItemId, active: true, actor: 'human' } }], null)
    await expect(restarted.business.execute('template_save_commit', { preparedOperationId: prepareScope.operationId }, a.scope('leased-template-commit'))).rejects.toThrow('manual editing')
    expect((await a.f.service.queryWorkbenchTemplates({ search: 'Lease-protected template' })).items).toEqual([])
    expect(await projects.get('operation', 'leased-template-commit')).toBeUndefined()
    await projects.commit('release-human-template-lease', { targetId: source.workspaceItemId }, [{ kind: 'lease', id: 'restored-template-lease', projectId: prepareScope.projectId, expectedRevision: 1, value: { targetId: source.workspaceItemId, active: false, actor: 'human' } }], null)
    const saved = await restarted.business.execute('template_save_commit', { preparedOperationId: prepareScope.operationId }, a.scope('released-template-commit'))
    expect(saved.targets).toEqual(expect.arrayContaining([{ kind: 'task', id: source.workspaceItemId, revision: workflow.revision }, { kind: 'workflow', id: workflow.id, revision: workflow.revision }]))
    expect(saved.result).toMatchObject({ title: 'Lease-protected template', version: 1 })
  })
  it.each(['native_ack', 'capture_marker'] as const)('reconciles the original frozen template after %s loss without preparing again or replaying the unknown tool', async loss => {
    const a = await fixture(true), source = (await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Interrupted template capture' }, a.scope(`capture-source-${loss}`))).result as { workspaceItemId: string; workflowId: string }
    const before = await a.f.repository.getWorkflow(source.workflowId)
    const frozen = await a.f.repository.applyCanvasCommand({ commandId: `frozen-node-${loss}`, workflowId: before.id, expectedGraphRevision: before.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'frozen-prompt', type: 'prompt', position: { x: 10, y: 20 }, data: { label: 'Frozen original', text: 'Preserve this accepted snapshot' } }] }] })
    const preparationScope = a.scope(`interrupted-capture-${loss}`)
    const input = { workspaceItemId: source.workspaceItemId, expectedGraphRevision: frozen.graphRevision, metadata: templateTestMetadata('Interrupted frozen template') }
    const nativePrepare = a.f.service.prepareCanvasTemplate.bind(a.f.service), prepare = vi.spyOn(a.f.service, 'prepareCanvasTemplate').mockImplementation(async request => {
      const inspection = await nativePrepare(request)
      if (loss === 'native_ack') throw new Error('Injected native capture acknowledgement loss')
      return inspection
    })
    const nativeCommit = vi.spyOn(a.f.service, 'commitCanvasTemplateSave'), commit = a.projects.commit.bind(a.projects)
    let markerLost = false
    vi.spyOn(a.projects, 'commit').mockImplementation(async (...args: Parameters<typeof commit>) => {
      if (loss === 'capture_marker' && args[0].endsWith(':capture') && !markerLost) { markerLost = true; throw new Error('Injected captured marker write loss') }
      return commit(...args)
    })
    await expect(a.tools.execute('template_save_prepare', input, preparationScope)).rejects.toThrow('loss')
    const preparation = (await a.projects.list('operation', preparationScope.projectId)).find(record => record.value.kind === 'template_save_preparation')!
    expect(preparation.value.phase).toBe('admitted')
    expect(await a.f.service.getCanvasTemplateSave(preparationScope.operationId)).toMatchObject({ state: 'captured', graphRevision: frozen.graphRevision })
    expect(await a.projects.get('operation', preparationScope.operationId)).toMatchObject({ value: { phase: 'reconciliation_required' } })
    await expect(a.tools.execute('template_save_prepare', input, preparationScope)).rejects.toThrow('no_resubmission')
    const otherProject = await a.projects.createProject({ operationId: `capture-foreign-project-${loss}`, title: 'Foreign project', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
    const otherSession = await a.projects.createSession({ operationId: `capture-foreign-session-${loss}`, projectId: preparationScope.projectId, title: 'Foreign session' }) as { sessionId: string }
    for (const [actor, fields] of [['project', otherProject], ['session', otherSession], ['work', { workItemId: 'foreign-template-worker' }]] as const) {
      await expect(a.tools.execute('template_save_commit', { preparedOperationId: preparationScope.operationId }, { ...preparationScope, ...fields, operationId: `capture-foreign-${loss}-${actor}` })).rejects.toMatchObject({ code: 'template_preparation_scope_invalid' })
    }
    expect(nativeCommit).not.toHaveBeenCalled()
    expect((await a.projects.get('operation', preparation.id))!.value.phase).toBe('admitted')
    await a.projects.commit(`capture-recovery-lease-${loss}`, { targetId: source.workspaceItemId }, [{ kind: 'lease', id: 'capture-recovery-lease', projectId: preparationScope.projectId, expectedRevision: 0, value: { targetId: source.workspaceItemId, active: true, actor: 'human' } }], null)
    await expect(a.tools.execute('template_save_commit', { preparedOperationId: preparationScope.operationId }, { ...preparationScope, operationId: `capture-recovery-leased-${loss}` })).rejects.toThrow('manual editing')
    expect((await a.projects.get('operation', preparation.id))!.value.phase).toBe('admitted')
    expect(nativeCommit).not.toHaveBeenCalled()
    await a.projects.commit(`release-capture-recovery-lease-${loss}`, { targetId: source.workspaceItemId }, [{ kind: 'lease', id: 'capture-recovery-lease', projectId: preparationScope.projectId, expectedRevision: 1, value: { targetId: source.workspaceItemId, active: false, actor: 'human' } }], null)
    await a.f.repository.applyCanvasCommand({ commandId: `human-after-capture-${loss}`, workflowId: before.id, expectedGraphRevision: frozen.graphRevision, operations: [{ type: 'add_nodes', nodes: [{ id: 'later-human-prompt', type: 'prompt', position: { x: 100, y: 200 }, data: { label: 'Later human edit', text: 'Must not replace the frozen snapshot' } }] }] })
    const reopenedDatabase = new SqliteGenerationRepository(a.f.databasePath); cleanup.push(async () => { await reopenedDatabase.close() })
    const projects = new CreativeProjectService(reopenedDatabase, a.f.data), ports = createProductionBusinessPorts({ core: a.core, workflows: a.workflows, projects, chatText: a.chatText })
    const restarted = new CreativeHarnessService({ ...a.harness!.d, projects, ports }); cleanup.push(() => restarted.close())
    const recoveryScope = { ...preparationScope, operationId: `capture-explicit-recovery-${loss}` }, request = { preparedOperationId: preparationScope.operationId }
    const recovered = await restarted.business.execute('template_save_commit', request, recoveryScope), saved = recovered.result as WorkbenchTemplateSummary
    expect(saved).toMatchObject({ title: 'Interrupted frozen template', version: 1 })
    expect(await restarted.business.execute('template_save_commit', request, recoveryScope)).toEqual(recovered)
    expect((await projects.get('operation', preparation.id))!.value.phase).toBe('captured')
    expect((await a.f.service.getWorkbenchTemplate(saved.id)).versions).toHaveLength(1)
    const version = await a.f.store.workbench({ type: 'templateVersion', input: { id: saved.id, version: 1 } })
    expect(version!.bundle.canvas.nodes.map(node => 'label' in node.data ? node.data.label : undefined)).toEqual(['Frozen original'])
    expect((await a.f.repository.getWorkflow(before.id)).nodes).toHaveLength(2)
    expect(prepare).toHaveBeenCalledOnce(); expect(nativeCommit).toHaveBeenCalledOnce()
    await expect(restarted.business.execute('template_save_prepare', input, preparationScope)).rejects.toThrow('no_resubmission')
    expect(await projects.get('operation', preparationScope.operationId)).toMatchObject({ value: { phase: 'reconciliation_required' } })
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it.each(['missing', 'different_request'] as const)('refuses to promote an admitted template with a %s native snapshot instead of recapturing it', async state => {
    const a = await fixture(true), source = (await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Unverified template capture' }, a.scope(`unverified-source-${state}`))).result as { workspaceItemId: string; workflowId: string }
    const workflow = await a.f.repository.getWorkflow(source.workflowId), preparationScope = a.scope(`unverified-capture-${state}`)
    const nativePrepare = a.f.service.prepareCanvasTemplate.bind(a.f.service), prepare = vi.spyOn(a.f.service, 'prepareCanvasTemplate').mockImplementation(async request => {
      if (state === 'different_request') await nativePrepare({ ...request, metadata: templateTestMetadata('Unrelated native request') })
      throw new Error('Injected native preparation loss')
    })
    const nativeCommit = vi.spyOn(a.f.service, 'commitCanvasTemplateSave')
    await expect(a.tools.execute('template_save_prepare', { workspaceItemId: source.workspaceItemId, expectedGraphRevision: workflow.revision, metadata: templateTestMetadata('Admitted original intent') }, preparationScope)).rejects.toThrow('preparation loss')
    const commitScope = a.scope(`refuse-unverified-${state}`)
    await expect(a.tools.execute('template_save_commit', { preparedOperationId: preparationScope.operationId }, commitScope)).rejects.toMatchObject({ code: 'template_preparation_missing' })
    const preparation = (await a.projects.list('operation', preparationScope.projectId)).find(record => record.value.kind === 'template_save_preparation')!
    expect(preparation.value.phase).toBe('admitted')
    expect(await a.projects.get('operation', commitScope.operationId)).toBeUndefined()
    expect(prepare).toHaveBeenCalledOnce(); expect(nativeCommit).not.toHaveBeenCalled()
  })
  it('recovers the same frozen native template version after a lost acknowledgement without replaying an unknown tool or accepting changed prepare arguments', async () => {
    const a = await fixture(true), source = (await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Ack recovery source' }, a.scope('template-ack-source'))).result as { workspaceItemId: string; workflowId: string }
    const workflow = await a.f.repository.getWorkflow(source.workflowId), preparationScope = a.scope('template-ack-prepare')
    const input = { workspaceItemId: source.workspaceItemId, expectedGraphRevision: workflow.revision, metadata: templateTestMetadata('Native template once') }
    await a.tools.execute('template_save_prepare', input, preparationScope)
    const preparation = (await a.projects.list('operation', preparationScope.projectId)).find(record => record.value.kind === 'template_save_preparation')!
    expect(preparation.value).toMatchObject({ phase: 'captured', operationId: preparationScope.operationId, authority: { projectId: preparationScope.projectId, sessionId: preparationScope.sessionId, actor: { kind: 'session', id: preparationScope.sessionId } }, request: { ...input, operationId: preparationScope.operationId }, targets: [{ kind: 'task', id: source.workspaceItemId, revision: workflow.revision }, { kind: 'workflow', id: workflow.id, revision: workflow.revision }] })
    await expect(a.ports.prepareCreativeTemplateSave!({ ...input, operationId: preparationScope.operationId, metadata: templateTestMetadata('Different intent'), scope: preparationScope }, async () => {})).rejects.toMatchObject({ code: 'operation_conflict' })
    a.f.fail('version_ack')
    const commitScope = a.scope('template-lost-ack-tool'), commit = { preparedOperationId: preparationScope.operationId }, nativeCommit = vi.spyOn(a.f.service, 'commitCanvasTemplateSave')
    await expect(a.tools.execute('template_save_commit', commit, commitScope)).rejects.toThrow('acknowledgement failure')
    expect(await a.projects.get('operation', commitScope.operationId)).toMatchObject({ value: { phase: 'reconciliation_required' } })
    await expect(a.tools.execute('template_save_commit', commit, commitScope)).rejects.toThrow('no_resubmission')
    expect(nativeCommit).toHaveBeenCalledOnce()
    const restartedPorts = createProductionBusinessPorts({ core: a.core, workflows: a.workflows, projects: new CreativeProjectService(a.f.store, a.f.data), chatText: a.chatText })
    // Explicit local recovery reuses the original native prepared ID; it does
    // not replay the uncertain original Harness tool operation.
    const recovered = await restartedPorts.commitCreativeTemplateSave!({ ...commit, scope: a.scope('template-explicit-local-recovery') }, async () => {})
    expect(recovered).toMatchObject({ title: 'Native template once', version: 1 })
    expect(await restartedPorts.commitCreativeTemplateSave!({ ...commit, scope: a.scope('template-explicit-local-recovery') }, async () => {})).toEqual(recovered)
    expect((await a.f.service.getWorkbenchTemplate(recovered.id))!.versions).toHaveLength(1)
    expect(await a.f.service.getCanvasTemplateSaveStatus(preparationScope.operationId)).toMatchObject({ state: 'completed', savedTemplate: recovered })
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('reauthorizes the frozen existing-template target and the worker current target grant before saving an update', async () => {
    const a = await fixture(true)
    const source = (await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Worker template source' }, a.scope('worker-template-source'))).result as { workspaceItemId: string; workflowId: string }
    const workflow = await a.f.repository.getWorkflow(source.workflowId)
    await a.tools.execute('template_save_prepare', { workspaceItemId: source.workspaceItemId, expectedGraphRevision: workflow.revision, metadata: templateTestMetadata('Original guarded template') }, a.scope('initial-template-prepare'))
    const initial = (await a.tools.execute('template_save_commit', { preparedOperationId: 'initial-template-prepare' }, a.scope('initial-template-commit'))).result as WorkbenchTemplateSummary
    const prepareScope = { ...a.scope('worker-template-prepare'), workItemId: 'scoped-template-worker' }
    await a.tools.execute('template_save_prepare', { workspaceItemId: source.workspaceItemId, expectedGraphRevision: workflow.revision, metadata: templateTestMetadata('Worker template update'), templateId: initial.id, expectedTemplateRevision: initial.revision }, prepareScope)
    await a.projects.commit('takeover-template-update', { targetId: initial.id }, [{ kind: 'lease', id: 'template-update-lease', projectId: prepareScope.projectId, expectedRevision: 0, value: { targetId: initial.id, active: true, actor: 'human' } }], null)
    await expect(a.tools.execute('template_save_commit', { preparedOperationId: prepareScope.operationId }, { ...prepareScope, operationId: 'template-update-blocked-by-lease' })).rejects.toThrow('manual editing')
    await a.projects.commit('release-template-update', { targetId: initial.id }, [{ kind: 'lease', id: 'template-update-lease', projectId: prepareScope.projectId, expectedRevision: 1, value: { targetId: initial.id, active: false, actor: 'human' } }], null)
    // Supply only the scheduler contract read by production authorization; no runtime/model is started.
    const contexts = (a.harness as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes
    contexts.set(prepareScope.projectId, Promise.resolve({ projectId: prepareScope.projectId, ownerSessionId: prepareScope.sessionId, scheduler: { snapshot: () => ({ paused: false, works: [{ id: prepareScope.workItemId, targetRefs: ['another-target'] }] }) } }))
    try {
      await expect(a.tools.execute('template_save_commit', { preparedOperationId: prepareScope.operationId }, { ...prepareScope, operationId: 'template-update-blocked-by-work-grant' })).rejects.toThrow('granted targets')
    } finally { contexts.delete(prepareScope.projectId) }
    expect((await a.f.service.getWorkbenchTemplate(initial.id))!.template.version).toBe(1)
    const saved = await a.tools.execute('template_save_commit', { preparedOperationId: prepareScope.operationId }, { ...prepareScope, operationId: 'template-update-authorized' })
    expect(saved.targets).toContainEqual({ kind: 'template', id: initial.id, revision: initial.revision })
    expect(saved.result).toMatchObject({ id: initial.id, version: 2 })
  })
  it('lists only parent-owned native tasks and pages and restores exact native Chat text through the Harness journal without duplicate versions', async () => {
    const a = await fixture(true)
    const chat = (await a.tools.execute('project_create_task', { kind: 'chat', title: 'Harness native text' }, a.scope('read-tools-chat'))).result as { workspaceItemId: string }
    const canvas = (await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Separate native Canvas' }, a.scope('read-tools-canvas'))).result as { workspaceItemId: string; workflowId: string }
    const foreign = await a.projects.createProject({ operationId: 'read-tools-foreign', title: 'Another parent', creationMode: 'chat' }) as { projectId: string }
    await a.projects.createTask({ operationId: 'foreign-native-chat', projectId: foreign.projectId, kind: 'chat', title: 'Foreign child' })
    const listed = await a.tools.execute('project_list_tasks', {}, a.scope('list-native-tasks')), tasks = listed.result as CreativeTask[]
    expect(tasks).toHaveLength(2)
    expect(tasks.map(task => task.value.workspaceItemId).sort()).toEqual([chat.workspaceItemId, canvas.workspaceItemId].sort())
    for (const task of tasks) {
      expect(task.projectId).toBe(listed.projectId); expect(task.id).not.toBe(task.value.workspaceItemId)
      expect((await a.f.data.read()).workspaceItems.find(item => item.id === task.value.workspaceItemId)?.kind).toBe(task.value.taskKind)
    }
    expect(await a.tools.execute('project_list_tasks', {}, a.scope('list-native-tasks'))).toEqual(listed)
    const original = (await a.tools.execute('chat_text_write', { workspaceItemId: chat.workspaceItemId, expectedRevision: 0, text: 'Immutable original text' }, a.scope('native-original'))).result as ChatTextMessage
    const sibling = (await a.tools.execute('chat_text_write', { workspaceItemId: chat.workspaceItemId, expectedRevision: 0, text: 'Second independent message' }, a.scope('native-sibling'))).result as ChatTextMessage
    const human = await a.chatText.write({ operationId: 'native-human-edit', workspaceItemId: chat.workspaceItemId, messageId: original.id, expectedRevision: original.revision, role: 'assistant', text: 'Human revision remains in history' })
    const firstPage = await a.tools.execute('chat_text_list', { workspaceItemId: chat.workspaceItemId, limit: 1 }, a.scope('native-text-first-page')), first = firstPage.result as ChatTextPage
    expect(first).toMatchObject({ workspaceItemId: chat.workspaceItemId, total: 2, items: [expect.objectContaining({ workspaceItemId: chat.workspaceItemId })], nextCursor: expect.any(String) })
    const secondPage = await a.tools.execute('chat_text_list', { workspaceItemId: chat.workspaceItemId, limit: 1, cursor: first.nextCursor }, a.scope('native-text-second-page')), second = secondPage.result as ChatTextPage
    expect(second.items).toHaveLength(1); expect(second.nextCursor).toBeUndefined()
    expect([...first.items, ...second.items].map(message => message.id).sort()).toEqual([original.id, sibling.id].sort())
    expect(first.nextCursor!.length).toBeGreaterThan(200)
    // Exercise the native 4096-character limit with the same exact decoded token;
    // JSON whitespace changes neither its owner nor its keyset boundary.
    const decodedCursor = Buffer.from(first.nextCursor!, 'base64url').toString('utf8')
    const boundaryCursor = Buffer.from(decodedCursor.padEnd(3072, ' ')).toString('base64url')
    expect(boundaryCursor).toHaveLength(4096)
    const boundaryPage = await a.tools.execute('chat_text_list', { workspaceItemId: chat.workspaceItemId, limit: 1, cursor: boundaryCursor }, a.scope('native-text-boundary-page'))
    expect(boundaryPage.result).toEqual(second)
    expect(firstPage.targets).toEqual([{ kind: 'task', id: chat.workspaceItemId }]); expect(firstPage.artifacts).toEqual([])
    const versionInput = { workspaceItemId: chat.workspaceItemId, messageId: original.id }
    const versionsReceipt = await a.tools.execute('chat_text_versions', versionInput, a.scope('native-text-versions')), before = versionsReceipt.result as ChatTextVersion[]
    expect(before.map(version => ({ messageId: version.messageId, revision: version.revision, text: version.text }))).toEqual([
      { messageId: original.id, revision: human.revision, text: human.text }, { messageId: original.id, revision: original.revision, text: original.text },
    ])
    const restoreInput = { ...versionInput, expectedRevision: human.revision, sourceRevision: original.revision }
    const restored = await a.tools.execute('chat_text_restore', restoreInput, a.scope('native-text-restore'))
    expect(restored.result).toMatchObject({ id: original.id, workspaceItemId: chat.workspaceItemId, revision: human.revision + 1, text: original.text })
    expect(restored.artifacts).toContainEqual({ kind: 'chat_message', id: original.id, revision: human.revision + 1, parentId: chat.workspaceItemId })
    expect(await a.tools.execute('chat_text_restore', restoreInput, a.scope('native-text-restore'))).toEqual(restored)
    const after = await a.chatText.versions(versionInput)
    expect(after).toHaveLength(3); expect(after.slice(1)).toEqual(before)
    expect(await a.tools.execute('chat_text_versions', versionInput, a.scope('native-text-versions'))).toEqual(versionsReceipt)
    expect((await a.chatText.get(versionInput))?.revision).toBe(human.revision + 1)
    expect((await a.f.data.read()).workspaceItems.filter(item => item.kind === 'canvas').map(item => item.id)).toEqual([canvas.workspaceItemId])
    expect(await a.f.repository.getWorkflow(canvas.workflowId)).toMatchObject({ nodes: [], revision: 0 })
    for (const receipt of [listed, firstPage, secondPage, boundaryPage, versionsReceipt, restored]) await expectDurableHarnessReceipt(a.projects, receipt)
    const wrongOwnerCursor = Buffer.from(JSON.stringify({ ...JSON.parse(decodedCursor), workspace: canvas.workspaceItemId })).toString('base64url')
    await expect(a.tools.execute('chat_text_list', { workspaceItemId: chat.workspaceItemId, limit: 1, cursor: wrongOwnerCursor }, a.scope('native-text-wrong-cursor-owner'))).rejects.toMatchObject({ code: 'chat_text_invalid_cursor' })
    expect(await a.chatText.versions(versionInput)).toEqual(after)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })

  it('rejects over-limit opaque cursors before journaling while retaining the object identity limit', async () => {
    const a = await fixture(true)
    const chat = (await a.tools.execute('project_create_task', { kind: 'chat', title: 'Bounded cursor target' }, a.scope('cursor-boundary-chat'))).result as { workspaceItemId: string }
    const requests: { tool: string; maximum: number; input: Record<string, unknown> }[] = [
      { tool: 'chat_text_list', maximum: 4096, input: { workspaceItemId: chat.workspaceItemId, limit: 1 } },
      { tool: 'chat_audio_list', maximum: 2048, input: { workspaceItemId: chat.workspaceItemId, limit: 1 } },
      { tool: 'chat_audio_read', maximum: 2048, input: { workspaceItemId: chat.workspaceItemId, messageId: 'not-dispatched' } },
      { tool: 'library_search', maximum: 2048, input: { scope: { kind: 'local' }, limit: 1 } },
      { tool: 'template_search', maximum: 2048, input: { kind: 'canvas', limit: 1 } },
    ]
    for (const { tool, maximum, input } of requests) {
      const operationId = `oversized-cursor-${tool}`
      await expect(a.tools.execute(tool, { ...input, cursor: 'x'.repeat(maximum + 1) }, a.scope(operationId))).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
      expect(await a.projects.get('operation', operationId)).toBeUndefined()
    }
    await expect(a.tools.execute('chat_text_list', { workspaceItemId: 'x'.repeat(201) }, a.scope('oversized-owner-id'))).rejects.toMatchObject({ code: 'creative_tool_input_invalid' })
    expect(await a.projects.get('operation', 'oversized-owner-id')).toBeUndefined()
    expect((await a.chatText.messages({ workspaceItemId: chat.workspaceItemId })).items).toEqual([])
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })

  it('round-trips native audio message and attempt cursors through production Harness tools without executing any provider', async () => {
    const a = await fixture(true, true), audio = a.chatAudio!
    const chat = (await a.tools.execute('project_create_task', { kind: 'chat', title: 'Audio history pages' }, a.scope('audio-cursor-chat'))).result as { workspaceItemId: string }
    const draft = await audio.draft(chat.workspaceItemId)
    const saved = await audio.saveDraft({ operationId: 'audio-history-draft', workspaceItemId: chat.workspaceItemId, expectedRevision: draft.revision,
      draft: { ...draft.draft, speech: { ...draft.draft.speech, modelConfigId: 'local-history-model', prompt: 'Persisted history fixture' } } })
    const state = await audio.owners.state(chat.workspaceItemId), messageId = `audio-history-message-${'m'.repeat(140)}`
    const base: StartGenerationCommand = { type: 'start_generation', commandId: 'audio-history-original', workflowId: state.scope.id, nodeId: messageId,
      mediaKind: 'audio', owner: { kind: 'chat', workspaceItemId: chat.workspaceItemId, messageId }, submittedBy: 'user', expectedNodeRevision: saved.revision,
      inputSnapshot: { version: 4, prompt: saved.draft.speech.prompt, creation: { intent: 'speech' }, references: [] }, configurationSnapshot: { modelConfigId: 'local-history-model' } }
    const runs: GenerationRun[] = []
    // Seed terminal local history through the real atomic catalog. No execution
    // adapter is registered and no supplier/model request is made by this test.
    for (let index = 0; index < 22; index++) {
      const sibling = index === 21, nodeId = sibling ? `audio-sibling-${'s'.repeat(140)}` : messageId
      const command: StartGenerationCommand = { ...base, commandId: `audio-history-command-${index}`, nodeId,
        owner: { kind: 'chat', workspaceItemId: chat.workspaceItemId, messageId: nodeId },
        ...(index > 0 && !sibling ? { submittedBy: 'retry', retryMode: 'same_snapshot', retrySourceRunId: runs[0]!.id } : {}) }
      const at = `2026-11-07T00:00:${String(index).padStart(2, '0')}.000Z`
      const run: GenerationRun = { ...createAcceptedGenerationRun(command, index + 1, { clock: { now: () => at }, ids: { nextId: () => `audio-history-run-${index}-${'r'.repeat(110)}` } }),
        status: 'failed', completedAt: at, error: { code: 'local_history_fixture', message: 'Synthetic recorded failure; no provider submitted.', retryable: false } }
      await a.database.transact(run.workflowId, async unit => {
        const claim = await unit.claimCommand({ commandId: run.commandId, fingerprint: run.commandFingerprint, runId: run.id, claimedAt: at })
        expect(claim.kind).toBe('claim'); await unit.insertRun(run)
      })
      runs.push(run)
    }
    const firstReceipt = await a.tools.execute('chat_audio_list', { workspaceItemId: chat.workspaceItemId, limit: 1 }, a.scope('audio-list-first')), first = firstReceipt.result as ChatAudioMessagePage
    expect(first.total).toBe(2); expect(first.nextCursor!.length).toBeGreaterThan(256)
    const secondReceipt = await a.tools.execute('chat_audio_list', { workspaceItemId: chat.workspaceItemId, limit: 1, cursor: first.nextCursor }, a.scope('audio-list-second')), second = secondReceipt.result as ChatAudioMessagePage
    expect(second.nextCursor).toBeUndefined()
    expect([...first.items, ...second.items].map(item => item.message.id).sort()).toEqual([messageId, runs[21]!.nodeId].sort())
    const target = { workspaceItemId: chat.workspaceItemId, messageId }
    const recentReceipt = await a.tools.execute('chat_audio_read', target, a.scope('audio-attempt-first')), recent = recentReceipt.result as ChatAudioMessageView
    expect(recent.generation.runs).toHaveLength(20); expect(recent.nextAttemptCursor!.length).toBeGreaterThan(256)
    const olderReceipt = await a.tools.execute('chat_audio_read', { ...target, cursor: recent.nextAttemptCursor }, a.scope('audio-attempt-second')), older = olderReceipt.result as ChatAudioMessageView
    expect(older.generation.runs.map(run => run.id)).toEqual([runs[0]!.id]); expect(older.nextAttemptCursor).toBeUndefined()
    expect([...recent.generation.runs, ...older.generation.runs].map(run => run.id).sort()).toEqual(runs.slice(0, 21).map(run => run.id).sort())
    const fullCursor = (value: string) => Buffer.from(Buffer.from(value, 'base64url').toString('utf8').padEnd(1536, ' ')).toString('base64url')
    const fullMessageCursor = fullCursor(first.nextCursor!), fullAttemptCursor = fullCursor(recent.nextAttemptCursor!)
    expect(fullMessageCursor).toHaveLength(2048); expect(fullAttemptCursor).toHaveLength(2048)
    const boundaryList = await a.tools.execute('chat_audio_list', { workspaceItemId: chat.workspaceItemId, limit: 1, cursor: fullMessageCursor }, a.scope('audio-list-boundary'))
    const boundaryRead = await a.tools.execute('chat_audio_read', { ...target, cursor: fullAttemptCursor }, a.scope('audio-attempt-boundary'))
    expect(boundaryList.result).toEqual(second); expect(boundaryRead.result).toEqual(older)
    const wrongOwner = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(first.nextCursor!, 'base64url').toString('utf8')), workspace: 'another-chat' })).toString('base64url')
    await expect(a.tools.execute('chat_audio_list', { workspaceItemId: chat.workspaceItemId, cursor: wrongOwner }, a.scope('audio-list-foreign-cursor'))).rejects.toMatchObject({ code: 'invalid_chat_audio_cursor' })
    await expect(a.tools.execute('chat_audio_read', { ...target, messageId: runs[21]!.nodeId, cursor: recent.nextAttemptCursor }, a.scope('audio-attempt-foreign-cursor'))).rejects.toMatchObject({ code: 'invalid_chat_audio_cursor' })
    for (const receipt of [firstReceipt, secondReceipt, recentReceipt, olderReceipt, boundaryList, boundaryRead]) await expectDurableHarnessReceipt(a.projects, receipt)
    expect((await a.f.database.readAtomicProjection(state.scope.id)).runs).toHaveLength(22)
    expect((await a.f.data.read()).workspaceItems.filter(item => item.kind === 'canvas')).toEqual([])
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })

  it('reads and saves a real project-linked Director scene with exact versions and idempotent replay through Harness business dispatch', async () => {
    const a = await fixture(true), created = await a.tools.execute('director_create', { title: 'Harness Director read/save' }, a.scope('read-save-director-create'))
    const scene = created.result as Awaited<ReturnType<DirectorSceneService['create']>>
    const read = await a.tools.execute('director_read', { sceneId: scene.id }, a.scope('director-read-before'))
    expect(read.result).toEqual(await a.scenes.get(scene.id)); expect(read.targets).toEqual([{ kind: 'director_scene', id: scene.id }]); expect(read.artifacts).toEqual([])
    const content = { ...scene.content, objects: scene.content.objects.map((object, index) => index === 0 ? { ...object, name: 'Saved editable original object' } : object) }
    const request = { sceneId: scene.id, expectedRevision: scene.revision, content }
    const saved = await a.tools.execute('director_save', request, a.scope('director-save-current'))
    expect(saved.result).toEqual(await a.scenes.get(scene.id))
    expect(saved.result).toMatchObject({ id: scene.id, revision: scene.revision + 1, content })
    expect(saved.readVersions).toContainEqual({ kind: 'director_scene', id: scene.id, revision: scene.revision })
    expect(saved.artifacts).toContainEqual({ kind: 'director_scene', id: scene.id, revision: scene.revision + 1 })
    expect(await a.tools.execute('director_save', request, a.scope('director-save-current'))).toEqual(saved)
    const versions = await a.scenes.versions(scene.id)
    expect(versions).toHaveLength(2)
    expect(versions).toEqual(expect.arrayContaining([
      expect.objectContaining({ sceneId: scene.id, revision: scene.revision, content: scene.content }),
      expect.objectContaining({ sceneId: scene.id, revision: scene.revision + 1, content }),
    ]))
    const current = await a.tools.execute('director_read', { sceneId: scene.id }, a.scope('director-read-after'))
    expect(current.result).toEqual(saved.result)
    expect(await a.tools.execute('director_read', { sceneId: scene.id }, a.scope('director-read-before'))).toEqual(read)
    for (const receipt of [read, saved, current]) await expectDurableHarnessReceipt(a.projects, receipt)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })

  it('searches real persisted reusable Canvas templates with pagination and reads an exact immutable version through the Harness', async () => {
    const a = await fixture(true)
    await a.tools.execute('project_canvas_import_inspect', { format: 'folder' }, a.scope('template-read-source-inspect'))
    const source = (await a.tools.execute('project_publish_canvas', { preparedOperationId: 'template-read-source-inspect', title: 'Template read source' }, a.scope('template-read-source-publish'))).result as { workspaceItemId: string; workflow: { id: string; revision: number; nodes: { id: string }[] } }
    const saved: WorkbenchTemplateSummary[] = []
    for (const suffix of ['one', 'two']) {
      const preparedOperationId = `template-read-prepare-${suffix}`
      await a.tools.execute('template_save_prepare', { workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata(`Harness search original ${suffix}`), includeExamples: true }, a.scope(preparedOperationId))
      saved.push((await a.tools.execute('template_save_commit', { preparedOperationId }, a.scope(`template-read-commit-${suffix}`))).result as WorkbenchTemplateSummary)
    }
    const query = { kind: 'canvas', search: 'Harness search original', limit: 1 }
    const firstReceipt = await a.tools.execute('template_search', query, a.scope('template-search-first')), first = firstReceipt.result as WorkbenchTemplatePage
    expect(first).toMatchObject({ total: 2, items: [expect.objectContaining({ kind: 'canvas', version: 1 })], nextCursor: expect.any(String) })
    const secondReceipt = await a.tools.execute('template_search', { ...query, cursor: first.nextCursor }, a.scope('template-search-second')), second = secondReceipt.result as WorkbenchTemplatePage
    expect(second.items).toHaveLength(1); expect(second.nextCursor).toBeUndefined()
    expect([...first.items, ...second.items].map(template => template.id).sort()).toEqual(saved.map(template => template.id).sort())
    const template = saved[0]!, frozen = await a.f.store.workbench({ type: 'templateVersion', input: { id: template.id, version: template.version } })
    const request = { templateId: template.id, version: template.version }, read = await a.tools.execute('template_read', request, a.scope('template-read-exact')), detail = read.result as WorkbenchTemplateDetail
    expect(detail.template).toEqual(template)
    expect(detail.canvas).toMatchObject({ templateId: template.id, version: template.version, nodeCount: source.workflow.nodes.length, includesExamples: true })
    expect(detail.canvas!.originalBytes).toBeGreaterThan(0); expect(detail.versions).toHaveLength(1)
    expect(read.targets).toEqual([{ kind: 'template', id: template.id }]); expect(read.artifacts).toEqual([])
    expect(await a.tools.execute('template_read', request, a.scope('template-read-exact'))).toEqual(read)
    expect(await a.tools.execute('template_search', query, a.scope('template-search-first'))).toEqual(firstReceipt)
    expect(await a.f.store.workbench({ type: 'templateVersion', input: { id: template.id, version: template.version } })).toEqual(frozen)
    expect((await a.projects.list('task', read.projectId)).map(task => task.value.workspaceItemId)).toEqual([source.workspaceItemId])
    for (const receipt of [firstReceipt, secondReceipt, read]) await expectDurableHarnessReceipt(a.projects, receipt)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })

  it('captures and exports an exact native Canvas with verified original bytes and durable Harness receipts without repeating dialogs or changing the source', async () => {
    const a = await fixture(true)
    await a.tools.execute('project_canvas_import_inspect', { format: 'folder' }, a.scope('export-source-inspect'))
    const source = (await a.tools.execute('project_publish_canvas', { preparedOperationId: 'export-source-inspect', title: 'Harness export source' }, a.scope('export-source-publish'))).result as { workspaceItemId: string; workflow: { id: string; revision: number } }
    const before = await a.f.repository.getWorkflow(source.workflow.id)
    const request = { workspaceItemId: source.workspaceItemId, expectedRevision: before.revision, format: 'zip' }
    const prepared = await a.tools.execute('project_canvas_export_prepare', request, a.scope('export-capture')), inspection = prepared.result as CanvasProjectExportInspection
    expect(inspection).toMatchObject({ operationId: 'export-capture', workspaceItemId: source.workspaceItemId, graphRevision: before.revision, format: 'zip', state: 'captured', nodeCount: before.nodes.length })
    expect(inspection.originalBytes).toBeGreaterThan(0); expect(inspection.fileCount).toBeGreaterThan(0)
    expect(await a.tools.execute('project_canvas_export_prepare', request, a.scope('export-capture'))).toEqual(prepared)
    const path = resolve(a.f.exportDirectory, 'harness-real-canvas.hoodproject'); a.f.destination(path)
    const exported = await a.tools.execute('project_canvas_export', { ...request, allowExternalDependencies: true }, a.scope('export-write'))
    expect(exported.result).toMatchObject({ cancelled: false, files: inspection.fileCount, bytes: inspection.totalBytes })
    expect(exported.targets).toEqual([{ kind: 'task', id: source.workspaceItemId, revision: before.revision }])
    const bytes = await readFile(path), dialogs = a.f.dialog.showSaveDialog.mock.calls.length
    expect(bytes.byteLength).toBeGreaterThan(0); expect(dialogs).toBe(1)
    const staged = await stageProjectContainer(path, resolve(a.f.root, 'verify-tool-export'))
    try {
      const bundle = await validateStagedPortableProject(staged)
      expect(bundle.canvas.nodes.map(node => node.id).sort()).toEqual(before.nodes.map(node => node.id).sort())
      const originals = bundle.manifest.files.filter(file => file.path.startsWith('blobs/'))
      expect(originals.length).toBeGreaterThan(0)
      for (const original of originals) {
        const archived = staged.files.get(original.path)!, managed = await a.f.library.managed.resolve(original.path.slice(6))
        expect(archived).toMatchObject({ sha256: original.sha256, sizeBytes: original.sizeBytes })
        expect(await readFile(archived.filePath)).toEqual(await readFile(managed.filePath))
      }
    } finally { await staged.dispose() }
    expect(await a.tools.execute('project_canvas_export', { ...request, allowExternalDependencies: true }, a.scope('export-write'))).toEqual(exported)
    expect(a.f.dialog.showSaveDialog.mock.calls).toHaveLength(dialogs); expect(await readFile(path)).toEqual(bytes)
    expect(await a.f.repository.getWorkflow(before.id)).toEqual(before)
    for (const receipt of [prepared, exported]) await expectDurableHarnessReceipt(a.projects, receipt)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })

  it('compiles a formal row through the native production binding with explicit model overrides and rejects unsupported nested inputs', async () => {
    const a = await fixture(), created = await a.tools.execute('storyboard_create', { title: '原生模型编译' }, a.scope())
    const bookId = (created.result as { book: { bookId: string } }).book.bookId
    const document = await a.storyboard.get(bookId), row = document.rows[0]!, imageColumn = document.columns.find(column => column.kind === 'image')!
    const imageCell = document.cells.find(cell => cell.rowId === row.rowId && cell.columnId === imageColumn.columnId)!
    const visual = document.columns.find(column => column.binding.kind === 'prompt' && column.binding.role === 'visual')!
    const textCell = document.cells.find(cell => cell.rowId === row.rowId && cell.columnId === visual.columnId)!
    await a.tools.execute('storyboard_apply', { bookId, guard: { cells: [{ cellId: textCell.cellId, expectedValueRevision: textCell.valueRevision }] }, operation: { kind: 'batchSetValues', values: [{ cellId: textCell.cellId, value: { kind: 'text', text: '真实产品画面，保留材质与轮廓。' } }] } }, a.scope())
    a.f.picker(resolve(a.f.sourceDirectory, 'image-A.png'))
    await a.storyboardRuntime.api.importStoryboardCellMedia({ commandId: 'native-shot-reference', target: { bookId, rowId: row.rowId, columnId: imageColumn.columnId, cellId: imageCell.cellId }, expectedValueRevision: imageCell.valueRevision, role: 'reference_image' })
    const request = { bookId, rowId: row.rowId }
    const unconfigured = await a.tools.execute('storyboard_compile_shot', request, a.scope())
    expect(unconfigured.result).toMatchObject({ state: 'unconfigured', diagnostics: [expect.objectContaining({ code: 'storyboard_model_unavailable' })] })
    const configured = await a.tools.execute('storyboard_compile_shot', { ...request, overrides: { configuration: { modelConfigId: 'shot-model', durationSeconds: 5, aspectRatio: '16:9', resolution: '720p' } } }, a.scope())
    expect(configured.result).toMatchObject({ state: 'ready', configuration: { modelConfigId: 'shot-model', mode: 'reference' }, references: [expect.objectContaining({ role: 'reference_image' })] })
    expect(configured.artifacts).toEqual([])
    const beforeRefusal = await a.storyboard.get(bookId)
    await expect(a.tools.execute('storyboard_compile_shot', { ...request, overrides: { configuration: { modelConfigId: 'shot-model', providerUrl: 'https://forbidden.invalid' } } }, a.scope())).rejects.toMatchObject({ outcome: 'not_executed', diagnostics: expect.arrayContaining([expect.objectContaining({ category: 'parameter', effect: 'none', path: expect.stringContaining('overrides.configuration.providerUrl') })]) })
    expect(await a.storyboard.get(bookId)).toEqual(beforeRefusal)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('creates a real parent-owned Chat child and persists two distinct native text deliveries and protected versions', async () => {
    const a = await fixture(), created = await a.tools.execute('project_create_task', { kind: 'chat', title: '中文文案任务' }, a.scope('new-chat'))
    const workspaceItemId = (created.result as { workspaceItemId: string }).workspaceItemId
    expect((await a.f.data.read()).workspaceItems.find(item => item.id === workspaceItemId)?.kind).toBe('chat')
    const write = { workspaceItemId, expectedRevision: 0, text: '真实原生文本消息' }, one = await a.tools.execute('chat_text_write', write, a.scope('write-one')), two = await a.tools.execute('chat_text_write', write, a.scope('write-two'))
    expect((one.result as { id: string }).id).not.toBe((two.result as { id: string }).id)
    expect(await a.tools.execute('chat_text_write', write, a.scope('write-one'))).toEqual(one)
    const message = one.result as { id: string; revision: number }
    await a.chatText.write({ operationId: 'human-change', workspaceItemId, messageId: message.id, expectedRevision: message.revision, role: 'assistant', text: '人工编辑后的版本' })
    await expect(a.tools.execute('chat_text_write', { ...write, messageId: message.id, expectedRevision: message.revision }, a.scope())).rejects.toThrow('changed')
    expect((await a.chatText.versions({ workspaceItemId, messageId: message.id })).map(version => version.text)).toEqual(['人工编辑后的版本', '真实原生文本消息'])
  })
  it('creates an immediately editable real Canvas child and applies Main-remapped nodes with stale-write rejection', async () => {
    const a = await fixture(), created = await a.tools.execute('project_create_task', { kind: 'canvas', title: '真实画板任务' }, a.scope())
    const task = created.result as { workspaceItemId: string; workflowId: string }, workflow = await a.f.repository.getWorkflow(task.workflowId)
    expect(workflow.projectId).toBe(task.workspaceItemId)
    const result = await a.tools.execute('canvas_apply', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'text-1', type: 'text_generation', position: { x: 100, y: 100 }, data: { label: '文案', prompt: '可编辑的指令', providerId: '', model: '', temperature: 0.7, maxTokens: 512 } }] }] }, a.scope())
    expect(result.artifacts.some(ref => ref.kind === 'canvas_node')).toBe(true)
    const saved = await a.f.repository.getWorkflow(workflow.id); expect(saved.nodes).toHaveLength(1)
    await expect(a.tools.execute('canvas_apply', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'move_nodes', positions: [{ nodeId: saved.nodes[0]!.id, position: { x: 20, y: 20 } }] }] }, a.scope())).rejects.toThrow()
  })
  it('keeps a legacy Canvas task identity distinct from its workflow owner through editing, history, Chat adoption, templates and alias leases', async () => {
    const a = await fixture(true), { workspaceItemId, workflowOwnerId, workflow } = await attachLegacyCanvas(a)
    const applied = await a.tools.execute('canvas_apply', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'legacy-prompt', type: 'prompt', position: { x: 30, y: 40 }, data: { label: 'Legacy object', text: 'Preserve both native identities' } }] }] }, a.scope('legacy-canvas-apply'))
    const result = applied.result as CanvasCommandResult, permanentNodeId = result.workflow.nodes[0]!.id
    const undone = await a.tools.execute('canvas_undo', { workflowId: workflow.id, expectedGraphRevision: result.graphRevision, sourceOperationId: 'legacy-canvas-apply' }, a.scope('legacy-canvas-undo'))
    const redone = await a.tools.execute('canvas_redo', { workflowId: workflow.id, expectedGraphRevision: (undone.result as CanvasCommandResult).graphRevision, sourceOperationId: 'legacy-canvas-undo' }, a.scope('legacy-canvas-redo'))
    expect((redone.result as CanvasCommandResult).workflow.nodes.map(node => node.id)).toEqual([permanentNodeId])
    const chat = (await a.tools.execute('project_create_task', { kind: 'chat', title: 'Text for legacy Canvas' }, a.scope('legacy-adoption-chat'))).result as { workspaceItemId: string }
    const message = (await a.tools.execute('chat_text_write', { workspaceItemId: chat.workspaceItemId, expectedRevision: 0, text: 'Adopt into the actual legacy Canvas' }, a.scope('legacy-chat-text'))).result as { id: string; revision: number }
    const adopted = await a.tools.execute('chat_text_to_canvas', { workspaceItemId: chat.workspaceItemId, messageId: message.id, expectedMessageRevision: message.revision, targetWorkspaceItemId: workspaceItemId, expectedGraphRevision: (redone.result as CanvasCommandResult).graphRevision }, a.scope('legacy-chat-adopt'))
    const current = await a.f.repository.getWorkflow(workflow.id)
    expect(current.projectId).toBe(workflowOwnerId); expect(current.nodes).toHaveLength(2)
    expect(adopted.result).toMatchObject({ targetWorkspaceItemId: workspaceItemId, workflow: { id: workflow.id, projectId: workflowOwnerId } })
    for (const [index, targetId] of [workspaceItemId, workflow.id].entries()) {
      const leaseId = `legacy-alias-lease-${index}`
      await a.projects.commit(`${leaseId}:takeover`, { targetId }, [{ kind: 'lease', id: leaseId, projectId: a.scope().projectId, expectedRevision: 0, value: { targetId, active: true, actor: 'human' } }], null)
      const blockedScope = a.scope(`legacy-blocked-write-${index}`)
      await expect(a.tools.execute('canvas_apply', { workflowId: workflow.id, expectedGraphRevision: current.revision, operations: [{ type: 'move_nodes', positions: { [permanentNodeId]: { x: 800, y: 900 } } }] }, blockedScope)).rejects.toThrow('manual editing')
      expect(await a.projects.get('operation', blockedScope.operationId)).toBeUndefined()
      await a.projects.commit(`${leaseId}:release`, { targetId }, [{ kind: 'lease', id: leaseId, projectId: a.scope().projectId, expectedRevision: 1, value: { targetId, active: false, actor: 'human' } }], null)
    }
    await a.tools.execute('template_save_prepare', { workspaceItemId, expectedGraphRevision: current.revision, metadata: templateTestMetadata('Legacy Canvas template') }, a.scope('legacy-template-prepare'))
    const saved = await a.tools.execute('template_save_commit', { preparedOperationId: 'legacy-template-prepare' }, a.scope('legacy-template-commit'))
    expect(saved.targets).toEqual(expect.arrayContaining([{ kind: 'task', id: workspaceItemId, revision: current.revision }, { kind: 'workflow', id: workflow.id, revision: current.revision }]))
    expect(saved.result).toMatchObject({ title: 'Legacy Canvas template', version: 1 })
    expect((await a.f.data.read()).workspaceItems.find(item => item.id === workspaceItemId)).toMatchObject({ id: workspaceItemId, workflowOwnerId })
    expect((await a.f.repository.getWorkflow(workflow.id)).projectId).toBe(workflowOwnerId)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('undoes and redoes real Canvas commands across a service restart without changing permanent node identities or overwriting human edits', async () => {
    const a = await fixture(), created = await a.tools.execute('project_create_task', { kind: 'canvas', title: '可撤销画板' }, a.scope())
    const task = created.result as { workspaceItemId: string; workflowId: string }, before = await a.f.repository.getWorkflow(task.workflowId)
    const applied = await a.tools.execute('canvas_apply', { workflowId: before.id, expectedGraphRevision: before.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'temporary-text', type: 'prompt', position: { x: 30, y: 40 }, data: { label: '正式文本', text: '原文' } }] }] }, a.scope('history-apply'))
    const first = applied.result as { graphRevision: number; workflow: { nodes: { id: string }[] } }, permanentId = first.workflow.nodes[0]!.id
    expect(permanentId).not.toBe('temporary-text')
    const undone = await a.tools.execute('canvas_undo', { workflowId: before.id, expectedGraphRevision: first.graphRevision, sourceOperationId: 'history-apply' }, a.scope('history-undo'))
    expect((await a.f.repository.getWorkflow(before.id)).nodes).toHaveLength(0)
    const restarted = new CreativeCanvasHistoryService({ projects: a.projects, repository: a.f.repository })
    a.ports.redoCanvasCommand = input => restarted.reverse(input, 'redo')
    const redone = (await a.tools.execute('canvas_redo', { workflowId: before.id, expectedGraphRevision: (undone.result as { graphRevision: number }).graphRevision, sourceOperationId: 'history-undo' }, a.scope('history-redo'))).result as CanvasCommandResult
    expect(redone.workflow.nodes.map(node => node.id)).toEqual([permanentId])
    const human = await a.f.repository.applyCanvasCommand({ commandId: 'human-later-edit', workflowId: before.id, expectedGraphRevision: redone.graphRevision, operations: [{ type: 'move_nodes', positions: { [permanentId]: { x: 700, y: 900 } } }] })
    await expect(restarted.reverse({ workflowId: before.id, expectedGraphRevision: human.graphRevision, sourceOperationId: 'history-redo', commandId: 'stale-undo', scope: a.scope('stale-undo') }, 'undo')).rejects.toThrow('changed')
    expect((await a.f.repository.getWorkflow(before.id)).nodes[0]!.position).toEqual({ x: 700, y: 900 })
    expect(await a.tools.execute('canvas_undo', { workflowId: before.id, expectedGraphRevision: first.graphRevision, sourceOperationId: 'history-apply' }, a.scope('history-undo'))).toEqual(undone)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('keeps Main text guards monotonic while an Agent continues a human document and undoes or redoes it after restart', async () => {
    const a = await fixture(), created = await a.tools.execute('project_create_task', { kind: 'canvas', title: '人工正文续改' }, a.scope('guarded-text-canvas'))
    const task = created.result as { workflowId: string }, empty = await a.f.repository.getWorkflow(task.workflowId)
    const added = await a.tools.execute('canvas_apply', { workflowId: empty.id, expectedGraphRevision: empty.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'body', type: 'text_generation', position: { x: 10, y: 20 }, data: { label: '正文', documentText: '原稿', prompt: '保留产品', providerId: '', model: '', temperature: 0.7, maxTokens: 512 } }] }] }, a.scope('guarded-text-add'))
    const first = (added.result as CanvasCommandResult).workflow, nodeId = first.nodes[0]!.id
    const human = await a.f.repository.applyCanvasCommand({ commandId: 'guarded-text-human', workflowId: first.id, expectedGraphRevision: first.revision, operations: [{ type: 'edit_text_document', nodeId, documentText: '人工保存的真实表达' }] })
    const text = (workflow: typeof first) => {
      const node = workflow.nodes.find(item => item.id === nodeId)
      if (node?.type !== 'text_generation') throw new Error('Expected the original text node')
      return node.data
    }
    const humanGuard = text(human.workflow).documentGuard!
    expect(humanGuard.bodyRevision).toBe(1)
    const applied = await a.tools.execute('canvas_apply', { workflowId: first.id, expectedGraphRevision: human.graphRevision, operations: [{ type: 'edit_text_document', nodeId, documentText: '人工保存的真实表达\n助手续写' }] }, a.scope('guarded-text-continue'))
    expect(applied.phase).toBe('completed')
    const continued = applied.result as CanvasCommandResult
    expect(text(continued.workflow).documentGuard).toEqual({ instanceId: humanGuard.instanceId, bodyRevision: 2 })
    const restarted = new CreativeCanvasHistoryService({ projects: a.projects, repository: a.f.repository })
    const undone = await restarted.reverse({ workflowId: first.id, expectedGraphRevision: continued.graphRevision, sourceOperationId: applied.operationId, commandId: 'guarded-text-undo', scope: a.scope('guarded-text-undo') }, 'undo')
    expect(text(undone.workflow).documentText).toBe('人工保存的真实表达')
    expect(text(undone.workflow).documentGuard).toEqual({ instanceId: humanGuard.instanceId, bodyRevision: 3 })
    const redone = await restarted.reverse({ workflowId: first.id, expectedGraphRevision: undone.graphRevision, sourceOperationId: 'guarded-text-undo', commandId: 'guarded-text-redo', scope: a.scope('guarded-text-redo') }, 'redo')
    expect(text(redone.workflow).documentText).toBe('人工保存的真实表达\n助手续写')
    expect(text(redone.workflow).documentGuard).toEqual({ instanceId: humanGuard.instanceId, bodyRevision: 4 })
    expect(await a.tools.execute('canvas_apply', { workflowId: first.id, expectedGraphRevision: human.graphRevision, operations: [{ type: 'edit_text_document', nodeId, documentText: '人工保存的真实表达\n助手续写' }] }, a.scope('guarded-text-continue'))).toEqual(applied)
    expect((await a.f.repository.getWorkflow(first.id)).revision).toBe(redone.graphRevision)
    await expect(restarted.reverse({ workflowId: first.id, expectedGraphRevision: continued.graphRevision, sourceOperationId: applied.operationId, commandId: 'guarded-text-stale-undo', scope: a.scope('guarded-text-stale-undo') }, 'undo')).rejects.toThrow()
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('recovers a lost native Canvas acknowledgement under the original command, then undoes only that accepted graph', async () => {
    const a = await fixture(), created = await a.tools.execute('project_create_task', { kind: 'canvas', title: '恢复画板' }, a.scope())
    const task = created.result as { workflowId: string }, before = await a.f.repository.getWorkflow(task.workflowId), nativeApply = a.f.repository.applyCanvasCommand.bind(a.f.repository)
    const input = { workflowId: before.id, expectedGraphRevision: before.revision, commandId: 'lost-ack', scope: a.scope('lost-ack'), operations: [{ type: 'add_nodes' as const, nodes: [{ id: 'draft', type: 'prompt' as const, position: { x: 1, y: 2 }, data: { label: '交付', text: '一次' } }] }] }
    a.f.repository.applyCanvasCommand = async command => { const result = await nativeApply(command); a.f.repository.applyCanvasCommand = nativeApply; throw new Error(`Lost acknowledgement ${result.graphRevision}`) }
    await expect(new CreativeCanvasHistoryService({ projects: a.projects, repository: a.f.repository }).apply(input)).rejects.toThrow('Lost acknowledgement')
    const restarted = new CreativeCanvasHistoryService({ projects: a.projects, repository: a.f.repository }), recovered = await restarted.apply(input)
    expect(recovered.duplicate).toBe(true); expect(recovered.workflow.nodes).toHaveLength(1)
    await restarted.reverse({ workflowId: before.id, expectedGraphRevision: recovered.graphRevision, sourceOperationId: 'lost-ack', commandId: 'undo-recovered', scope: a.scope('undo-recovered') }, 'undo')
    expect((await a.f.repository.getWorkflow(before.id)).nodes).toHaveLength(0)
  })
  it('adopts a selected historical native Chat message into editable Canvas documentText without publishing the draft or changing the assistant session', async () => {
    const a = await fixture(true)
    const chat = await a.tools.execute('project_create_task', { kind: 'chat', title: '文案' }, a.scope())
    const canvas = await a.tools.execute('project_create_task', { kind: 'canvas', title: '采用画板' }, a.scope())
    const workspaceItemId = (chat.result as { workspaceItemId: string }).workspaceItemId
    const target = canvas.result as { workspaceItemId: string; workflowId: string }
    const assistantBefore = await a.projects.get('session', a.scope().sessionId)
    expect(assistantBefore).toBeDefined()
    expect(workspaceItemId).not.toBe(assistantBefore!.id)
    const draftText = '只留在输入框里的未发送草稿'
    const draft = await a.tools.execute('chat_text_save_draft', { workspaceItemId, expectedRevision: 0, modelConfigId: null, text: draftText }, a.scope())
    expect(draft.result).toMatchObject({ workspaceItemId, revision: 1, text: draftText })
    expect((await a.tools.execute('chat_text_list', { workspaceItemId }, a.scope())).result).toMatchObject({ total: 0, items: [] })
    const firstText = '第一版正式正文'
    const first = (await a.tools.execute('chat_text_write', { workspaceItemId, expectedRevision: 0, text: firstText }, a.scope())).result as ChatTextMessage
    const second = await a.chatText.write({ operationId: 'human-source-edit-before-adoption', workspaceItemId, messageId: first.id, expectedRevision: first.revision, role: first.role, text: '人工保存的第二版正文' })
    const messageAddress = { workspaceItemId, messageId: first.id }
    const versions = (await a.tools.execute('chat_text_versions', messageAddress, a.scope())).result as ChatTextVersion[]
    expect(versions).toEqual(expect.arrayContaining([expect.objectContaining({ revision: first.revision, text: firstText }), expect.objectContaining({ revision: second.revision, text: second.text })]))
    // An existing lookalike cannot satisfy a receipt for adopting another node.
    const before = await a.f.repository.getWorkflow(target.workflowId)
    const old = await a.f.repository.applyCanvasCommand({ commandId: 'human-text-lookalike', workflowId: target.workflowId, expectedGraphRevision: before.revision,
      operations: [{ type: 'add_nodes', nodes: [{ id: 'lookalike', type: 'text_generation', position: { x: 10, y: 20 }, data: { label: '正文', documentText: firstText, prompt: '', providerId: '', model: '', temperature: 0.7, maxTokens: 512 } }] }] })
    const oldId = old.nodeIdentityAssignments[0]!.permanentNodeId
    const input = { ...messageAddress, expectedMessageRevision: second.revision, sourceRevision: first.revision, targetWorkspaceItemId: target.workspaceItemId, expectedGraphRevision: old.graphRevision }
    await expect(a.tools.execute('chat_text_to_canvas', { ...input, expectedMessageRevision: first.revision }, a.scope('adopt-text-stale-source')))
      .rejects.toMatchObject({ code: 'chat_text_source_changed', outcome: 'not_executed' })
    expect(await a.f.repository.getWorkflow(target.workflowId)).toEqual(old.workflow)
    const adopted = await a.tools.execute('chat_text_to_canvas', input, a.scope('adopt-text-historical-canvas'))
    const { targetNodeId } = adopted.result as CanvasCommandResult & { targetNodeId: string }
    expect(targetNodeId).toBeTruthy(); expect(targetNodeId).not.toBe(oldId)
    expect(adopted.result).toMatchObject({ sourceMessageId: first.id, sourceMessageRevision: first.revision, targetNodeState: 'present', graphRevision: old.graphRevision + 1, changedNodeIds: [targetNodeId] })
    const graph = await a.f.repository.getWorkflow(target.workflowId)
    expect(graph.nodes.find(node => node.id === targetNodeId)).toMatchObject({ type: 'text_generation', data: { documentText: firstText } })
    expect(graph.nodes.filter(node => node.id !== targetNodeId)).toEqual(old.workflow.nodes)
    const third = await a.chatText.write({ operationId: 'human-source-edit-after-adoption', ...messageAddress, expectedRevision: second.revision, role: second.role, text: '采用后人工作者又改了一词' })
    expect((await a.tools.execute('chat_text_read', messageAddress, a.scope())).result).toEqual(third)
    expect(await a.f.repository.getWorkflow(target.workflowId)).toEqual(graph)
    const canvasText = `${firstText}，由用户在画板独立修改。`
    const takenOver = await a.f.repository.applyCanvasCommand({ commandId: 'human-adopted-text-takeover', workflowId: graph.id, expectedGraphRevision: graph.revision,
      operations: [{ type: 'edit_text_document', nodeId: targetNodeId, documentText: canvasText }] })
    expect(await a.tools.execute('chat_text_to_canvas', input, a.scope('adopt-text-historical-canvas'))).toEqual(adopted)
    const readBack = (await a.tools.execute('canvas_read', { workflowId: graph.id }, a.scope())).result as typeof graph
    expect(readBack).toEqual({ ...takenOver.workflow, appliedCanvasCommands: undefined })
    expect(readBack.nodes.find(node => node.id === targetNodeId)).toMatchObject({ type: 'text_generation', data: { documentText: canvasText } })
    expect((await a.tools.execute('chat_text_draft', { workspaceItemId }, a.scope())).result).toEqual(draft.result)
    expect((await a.tools.execute('chat_text_list', { workspaceItemId }, a.scope())).result).toMatchObject({ total: 1, items: [third] })
    expect(await a.projects.get('session', assistantBefore!.id)).toEqual(assistantBefore)
    const coldDb = new SqliteGenerationRepository(a.f.databasePath)
    try {
      const coldChat = new ChatTextService({ store: coldDb, chatExists: async id => id === workspaceItemId })
      expect(await coldChat.get(messageAddress)).toEqual(third)
      expect(await coldChat.draft(workspaceItemId)).toEqual(draft.result)
      expect(await coldChat.getVersion({ ...messageAddress, expectedMessageRevision: third.revision, sourceRevision: first.revision })).toMatchObject({ revision: first.revision, text: firstText })
    } finally { await coldDb.close() }
    expect(await new WorkflowRepository({ dataDirectory: a.f.dataDirectory }).getWorkflow(graph.id)).toEqual(takenOver.workflow)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('adopts the latest native Chat text into the managed library and rejects a stale source revision', async () => {
    const a = await fixture()
    const chat = await a.tools.execute('project_create_task', { kind: 'chat', title: '文案素材' }, a.scope())
    const workspaceItemId = (chat.result as { workspaceItemId: string }).workspaceItemId
    const message = (await a.tools.execute('chat_text_write', { workspaceItemId, expectedRevision: 0, text: '原生文本正式采用' }, a.scope())).result as ChatTextMessage
    const input = { workspaceItemId, messageId: message.id, expectedMessageRevision: message.revision, title: '原生文本素材', folderId: null }
    const saved = await a.tools.execute('chat_text_to_library', input, a.scope('adopt-text-library'))
    const entry = await a.f.library.sources.requireEntry((saved.result as { entryId: string }).entryId)
    expect((await a.f.library.preview(entry.entry.id, entry.placements[0]!.id)).text).toBe(message.text)
    await a.chatText.write({ operationId: 'human-library-source-edit', workspaceItemId, messageId: message.id, expectedRevision: message.revision, role: message.role, text: '人工修改的文本' })
    await expect(a.tools.execute('chat_text_to_library', input, a.scope())).rejects.toThrow('changed')
    expect((await a.f.library.preview(entry.entry.id, entry.placements[0]!.id)).text).toBe(message.text)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('persists the native Chat image/video composer with exact CAS and survives a lost JSON write acknowledgement without restoring later human intent', async () => {
    const a = await fixture(), created = await a.tools.execute('project_create_task', { kind: 'chat', title: '共享媒体草稿' }, a.scope()), workspaceItemId = (created.result as { workspaceItemId: string }).workspaceItemId
    expect((await a.tools.execute('chat_media_draft', { workspaceItemId }, a.scope())).result).toMatchObject({ workspaceItemId, revision: 0, draft: null })
    const draft = { videoGenerationMode: 'text_only', modelConfigId: 'video-fixture', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '-1', composer: { videoPrompt: '视频草稿', imagePrompt: '图片草稿', videoReferences: [], image: { modelConfigId: 'image-fixture', providerProfileId: 'image-provider', size: '1024x1024', aspectRatio: '1:1', resolutionTier: '1k', explicitPixels: false, quality: 'auto', outputFormat: 'png', count: 1, references: [] } } }
    const saved = await a.tools.execute('chat_media_save_draft', { workspaceItemId, expectedRevision: 0, draft }, a.scope('media-draft-one'))
    expect(saved.result).toMatchObject({ revision: 1, draft: { composer: { imagePrompt: '图片草稿', videoPrompt: '视频草稿' } } })
    await expect(a.tools.execute('chat_media_save_draft', { workspaceItemId, expectedRevision: 0, draft: { ...draft, seed: '12' } }, a.scope())).rejects.toThrow('changed')
    const service = new CreativeChatMediaDraftService({ core: a.core, projects: a.projects }), nativeTransact = a.f.data.transact.bind(a.f.data)
    const request = { workspaceItemId, expectedRevision: 1, draft: { ...draft, seed: '36' }, operationId: 'lost-media-ack', scope: a.scope('lost-media-ack') }
    a.f.data.transact = async update => { const result = await nativeTransact(update); a.f.data.transact = nativeTransact; throw new Error(`Lost JSON draft acknowledgement ${result.workspaceItems.length}`) }
    await expect(service.save(request)).rejects.toThrow('Lost JSON')
    const recovered = await new CreativeChatMediaDraftService({ core: a.core, projects: a.projects }).save(request)
    expect(recovered).toMatchObject({ revision: 2, draft: { seed: '36' } })
    await service.save({ workspaceItemId, expectedRevision: 2, draft: { ...draft, seed: '99' }, operationId: 'human-media-next', scope: a.scope('human-media-next') })
    expect(await service.save(request)).toEqual(recovered)
    expect((await service.read({ workspaceItemId, scope: a.scope() })).draft?.seed).toBe('99')
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('creates real Storyboard, Director and managed library objects through the shared Main use cases', async () => {
    const a = await fixture()
    const storyboard = await a.tools.execute('storyboard_create', { title: '正式分镜' }, a.scope())
    const bookId = (storyboard.result as { book: { bookId: string } }).book.bookId, before = await a.storyboard.get(bookId)
    await a.tools.execute('storyboard_apply', { bookId, guard: { structureRevision: before.book.structureRevision }, operation: { kind: 'insertRows', count: 1 } }, a.scope('storyboard-edit'))
    expect((await a.storyboard.get(bookId)).rows).toHaveLength(before.rows.length + 1)
    await a.tools.execute('storyboard_undo', { bookId, targetCommandId: 'storyboard-edit' }, a.scope('storyboard-undo'))
    expect((await a.storyboard.get(bookId)).rows).toHaveLength(before.rows.length)
    await a.tools.execute('storyboard_redo', { bookId, targetCommandId: 'storyboard-edit' }, a.scope('storyboard-redo'))
    expect((await a.storyboard.get(bookId)).rows).toHaveLength(before.rows.length + 1)
    const director = await a.tools.execute('director_create', { title: '导演场景' }, a.scope()), scene = director.result as Awaited<ReturnType<DirectorSceneService['create']>>
    const edited = await a.tools.execute('director_edit', { sceneId: scene.id, expectedRevision: scene.revision, edits: [{ type: 'change_object', objectId: scene.content.objects[0]!.id, patch: { name: '人工可继续编辑的地面' } }] }, a.scope())
    expect((edited.result as typeof scene).revision).toBe(scene.revision + 1)
    await expect(a.tools.execute('director_edit', { sceneId: scene.id, expectedRevision: scene.revision + 1, edits: [{ type: 'change_object', objectId: scene.content.objects[0]!.id, patch: { id: 'forged-identity' } }] }, a.scope())).rejects.toMatchObject({ outcome: 'not_executed', diagnostics: expect.arrayContaining([expect.objectContaining({ category: 'parameter', effect: 'none', path: expect.stringContaining('edits[0].patch.id') })]) })
    expect(await a.scenes.get(scene.id)).toEqual(edited.result)
    const library = await a.tools.execute('library_text', { title: '正式文案素材', content: '真实托管原件', format: 'plain', folderId: null }, a.scope())
    const entryId = (library.result as { id: string }).id, stored = await a.f.library.sources.requireEntry(entryId)
    expect(library.artifacts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'library_entry', id: entryId })]))
    const preview = await a.tools.execute('library_preview', { entryId, placementId: stored.placements[0]!.id }, a.scope())
    expect(JSON.stringify(preview.result)).toContain('真实托管原件'); expect(preview.artifacts).toEqual([])
    const exportPath = resolve(a.f.exportDirectory, 'native-text-original.txt'); a.f.destination(exportPath)
    expect((await a.tools.execute('library_export', { entryId, placementId: stored.placements[0]!.id }, a.scope())).result).toEqual({ cancelled: false })
    expect(await readFile(exportPath, 'utf8')).toBe('真实托管原件')
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('imports a real portable Canvas through inspect/publish', async () => {
    const a = await fixture()
    const inspected = await a.tools.execute('project_canvas_import_inspect', { format: 'folder' }, a.scope('inspect-source-project'))
    expect(inspected.result).toMatchObject({ state: 'inspected', nodeCount: a.f.original.bundle.canvas.nodes.length })
    const published = await a.tools.execute('project_publish_canvas', { preparedOperationId: 'inspect-source-project', title: '导入项目成果' }, a.scope('publish-source-project'))
    const result = published.result as { workspaceItemId: string; workflow: { id: string; nodes: unknown[] } }
    expect((await a.f.repository.getWorkflow(result.workflow.id)).nodes).toHaveLength(result.workflow.nodes.length)
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it.each(['current', 'legacy'] as const)('merges a real portable project into the exact %s Canvas and rejects cross-project preparation reuse and stale targets', async kind => {
    const a = await fixture(), task = kind === 'legacy' ? await attachLegacyCanvas(a) : (await a.tools.execute('project_create_task', { kind: 'canvas', title: '合并目标' }, a.scope())).result as { workspaceItemId: string; workflowId: string }
    const before = await a.f.repository.getWorkflow(task.workflowId)
    const inspected = await a.tools.execute('project_canvas_import_inspect', { format: 'folder', destination: { kind: 'current_canvas', workspaceItemId: task.workspaceItemId, workflowId: before.id, expectedRevision: before.revision } }, a.scope('inspect-merge'))
    expect(inspected.result).toMatchObject({ destination: { kind: 'current_canvas', workspaceItemId: task.workspaceItemId } })
    const other = await a.projects.createProject({ operationId: 'other-project', title: '无权项目', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
    await expect(a.tools.execute('project_publish_canvas', { preparedOperationId: 'inspect-merge' }, { ...other, operationId: 'steal-preparation' })).rejects.toThrow('current project')
    const read = await a.tools.execute('project_canvas_import_read', { preparedOperationId: 'inspect-merge' }, a.scope())
    expect(read.targets).toEqual(expect.arrayContaining([{ kind: 'task', id: task.workspaceItemId }, { kind: 'workflow', id: before.id, revision: before.revision }]))
    const merged = await a.tools.execute('project_publish_canvas', { preparedOperationId: 'inspect-merge' }, a.scope('publish-merge'))
    expect(merged.result).toMatchObject({ workspaceItemId: task.workspaceItemId, workflow: { id: before.id, revision: before.revision + 1 } })
    expect((await a.f.repository.getWorkflow(before.id)).nodes).toHaveLength(a.f.original.bundle.canvas.nodes.length)
    expect((await a.f.data.read()).workspaceItems.filter(item => item.kind === 'canvas')).toHaveLength(1)
    const after = await a.f.repository.getWorkflow(before.id)
    await a.tools.execute('project_canvas_import_inspect', { format: 'folder', destination: { kind: 'current_canvas', workspaceItemId: task.workspaceItemId, workflowId: before.id, expectedRevision: after.revision } }, a.scope('inspect-stale-merge'))
    await a.f.repository.applyCanvasCommand({ commandId: 'human-graph-edit', workflowId: before.id, expectedGraphRevision: after.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'human', type: 'prompt', position: { x: 1, y: 1 }, data: { label: '人工', text: '保留' } }] }] })
    await expect(a.tools.execute('project_publish_canvas', { preparedOperationId: 'inspect-stale-merge' }, a.scope())).rejects.toThrow()
    expect((await a.f.repository.getWorkflow(before.id)).nodes).toHaveLength(after.nodes.length + 1)
    expect((await a.f.repository.getWorkflow(before.id)).projectId).toBe(before.projectId)
    if (kind === 'legacy') expect((await a.f.data.read()).workspaceItems.find(item => item.id === task.workspaceItemId)).toMatchObject({ id: 'legacy-task', workflowOwnerId: 'legacy-owner' })
    expect(a.f.notCalled).not.toHaveBeenCalled()
  })
})

import { createHash } from 'node:crypto'
import { lstat, mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'
import type { AssetItem, ObjectStorageConfig, VideoTask } from '@hoodmagic/video-core'
import type { GenerationStore } from '../../features/generation/GenerationStore'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../../shared/creative/tools'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { FileTextContentStore } from '../../features/generation/text/FileTextContentStore'
import { TextGenerationExecutor } from '../../features/generation/text/TextGenerationExecutor'
import { TextGenerationRuntime } from '../../features/generation/text/TextGenerationRuntime'
import { TextMaterializer } from '../../features/generation/text/TextMaterializer'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { StoryboardDocumentService } from '../../workbench/storyboard/StoryboardDocumentService'
import { DirectorSceneService } from '../../workbench/director/DirectorSceneService'
import { VideoTaskCoordinator } from '../../videoTaskCoordinator'
import { TaskEventBus } from '../../taskEventBus'
import { ImageTaskCoordinator } from '../../images/imageTaskCoordinator'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { WorkbenchLibraryService } from '../../workbench/library/WorkbenchLibraryService'
import { libraryConnectionFingerprint } from '../../workbench/library/WorkbenchLibraryItemProcessor'
import { CreativeProjectDeletionService } from '../CreativeProjectDeletionService'
import { createCreativeProjectAdmissionBarrier } from '../CreativeProjectAdmissionBarrier'
import { CreativeProjectService } from '../CreativeProjectService'
import { CreativeContinuations } from '../CreativeContinuations'
import { verifiedContinuationDelivery } from '../CreativeContinuationDelivery'
import { CreativeBusinessTools } from './CreativeBusinessTools'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './createProductionCreativeDeliveryVerifier'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
async function fixture() {
  const f = await templateServiceTestFixture(), projects = new CreativeProjectService(f.store, f.data)
  const created = await projects.createProject({ operationId: 'parent', title: 'Main delivery proof', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const work = { id: 'work-a', projectId: created.projectId, sessionId: created.sessionId }
  const scope = (operationId: string, workItemId = work.id): CreativeToolScope => ({ ...created, workItemId, operationId })
  const task = await projects.createTask({ operationId: 'create-chat', projectId: created.projectId, kind: 'chat', title: 'Native Chat' }) as { workspaceItemId: string }
  let gate: Promise<void> | undefined, unknown = false
  const generate = vi.fn(async () => { await gate; if (unknown) throw Object.assign(new Error('response lost'), { code: 'responses_stream_incomplete', textExecutionOutcome: 'unknown' }); return { text: '真正通过 Main 保存的文案原件', model: 'fixture-text', warnings: [] } })
  // The fixture's narrow public type intentionally hides production generation methods.
  // Its actual database is the same SQLite store used by GenerationRuntimeHost.
  const database = f.database as unknown as GenerationStore
  const hostStore = new Proxy(database, { get(target, key) { if (key === 'close') return undefined; const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
  const host = new GenerationRuntimeHost({ dataDirectory: f.dataDirectory, store: hostStore, getWorkflow: id => f.repository.getWorkflow(id) })
  const contentStore = new FileTextContentStore(f.dataDirectory)
  host.registerExecutor(new TextGenerationExecutor({ generate }, undefined, undefined, new TextMaterializer({ contentStore, inlineCharacterLimit: 0 })))
  const textRuntime = new TextGenerationRuntime({ host, contentStore, getWorkflow: id => f.repository.getWorkflow(id), resolveModelConfig: async id => ({ supportsImageInput: false, runtimeBinding: { modelConfigId: id, providerProfileId: 'local-profile', providerConnectionId: 'local-connection', adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'fixture-text' } }) })
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.id === id && item.kind === 'chat'), generation: { host, textRuntime, listModels: async () => [{ id: 'fixture-text', name: 'Local text fixture' }], listWorkspaceIds: async () => [task.workspaceItemId] } })
  const core = { getVideoToolDataDir: () => f.dataDirectory, readVideoToolData: () => f.data.read(), getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as unknown as MainWorkflowRuntime
  const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as AnimationApi })
  const tools = new CreativeBusinessTools({ ports: createProductionBusinessPorts({ core, workflows, projects, chatText, deliveryVerifier: verifier }), authorize: async () => {}, onCreated: async (trusted, refs) => {
    for (const ref of refs) { const key = `link-${ref.kind}-${ref.id}`; if (await projects.get('link', key)) continue; await projects.commit(`${trusted.operationId}:${key}`, ref, [{ kind: 'link', id: key, projectId: trusted.projectId, expectedRevision: 0, value: { objectKind: ref.kind, objectId: ref.id, access: 'write', relation: 'owned' } }], null) }
  }, journal: { run: async (input, execute) => {
    const prior = await projects.get('operation', input.operationId)
    if (prior) { if (prior.value.fingerprint !== input.fingerprint) throw new Error('operation_conflict'); return prior.value.receipt as CreativeToolReceipt }
    const receipt = await execute(); await projects.commit(`${input.operationId}:saved`, input, [{ kind: 'operation', id: input.operationId, projectId: input.scope.projectId, expectedRevision: 0, value: { ...input, phase: 'completed', receipt } }], receipt); return receipt
  } } })
  cleanup.push(async () => { await host.waitForIdle(); await host.dispose(); await f.close() })
  // Replay historical receipts using the native Chat service. The current tool
  // catalog intentionally no longer offers Chat actions to new conversations.
  async function historicalChat(tool:'chat_text_write'|'chat_text_generate'|'project_create_task',args:{workspaceItemId?:string;expectedRevision?:number;text?:string;expectedDraftRevision?:number;kind?:string;title?:string},trusted:CreativeToolScope){
    const {operationId,projectId}=trusted, workspaceItemId=args.workspaceItemId!
    let receipt:CreativeToolReceipt={...trusted,tool,phase:'completed',targets:[],artifacts:[],readVersions:[],warnings:[],nextActions:[],result:{}}
    if(tool==='chat_text_write'){
      const result=await chatText.write({operationId,workspaceItemId,expectedRevision:args.expectedRevision!,text:args.text!,role:'assistant'})
      receipt={...receipt,result,artifacts:[{kind:'chat_message',id:result.id,revision:result.revision,parentId:workspaceItemId}]}
    }else if(tool==='chat_text_generate'){
      const result=await chatText.submit({commandId:operationId,workspaceItemId,expectedDraftRevision:args.expectedDraftRevision!})
      receipt={...receipt,result,phase:'accepted',artifacts:[{kind:'generation_run',id:result.run.id,revision:result.run.revision}]}
    }else{
      const result=await projects.createTask({operationId:operationId+'-native',projectId,kind:'chat',title:args.title!}) as {workspaceItemId:string}
      receipt={...receipt,result,artifacts:[{kind:'task',id:result.workspaceItemId}]}
    }
    await projects.commit(operationId+':saved',args,[{kind:'operation',id:operationId,projectId,expectedRevision:0,value:{tool,scope:trusted,phase:'completed',receipt}}],receipt)
    return receipt
  }
  return { f, core, projects, work, scope, task, chatText, host, tools, historicalChat, verifier, generate, gate: (value: Promise<void>) => { gate = value }, uncertain: () => { unknown = true } }
}
const runtime = (receipt: CreativeToolReceipt) => ({ ...receipt, state: receipt.phase, targetRefs: receipt.artifacts })

async function nativeSavedVideo(a: Awaited<ReturnType<typeof fixture>>, localSaveStatus: 'pending' | 'saved') {
  const operationId = `native-video-${localSaveStatus}`, trusted = a.scope(operationId)
  const taskId = `creative-video-${createHash('sha256').update(JSON.stringify(operationId)).digest('hex').slice(0, 32)}`
  const directory = join(a.f.dataDirectory, 'generated-results'), filePath = join(directory, `${taskId}.mp4`)
  // This verifies authoritative file identity/availability, not video decoding.
  const bytes = Buffer.from('persisted-original-video-byte-fixture')
  await mkdir(directory, { recursive: true }); await writeFile(filePath, bytes)
  const task: VideoTask = { id: taskId, provider: 'volcengine', model: 'doubao-seedance-1-0-lite-i2v-250428', status: 'succeeded', origin: { kind: 'quick_generate', conversationId: a.task.workspaceItemId }, conversationId: a.task.workspaceItemId, localSaveStatus, localFilePath: filePath, localFileUrl: `hoodmagic-media://artifact/${taskId}`, createdAt: '2026-11-07T00:00:00Z', updatedAt: '2026-11-07T00:00:00Z' }
  await a.f.data.transact(data => ({ ...data, tasks: [...data.tasks, task] }))
  const coordinator = new VideoTaskCoordinator({ dataStore: a.f.data, eventBus: new TaskEventBus(), createProviderService: () => ({ createTask: a.f.notCalled, refreshTask: a.f.notCalled, cancelTask: a.f.notCalled }) })
  Object.assign(a.core, { getVideoTaskCoordinator: () => coordinator })
  const ref = { kind: 'video_task' as const, id: taskId, parentId: a.task.workspaceItemId }
  const receipt: CreativeToolReceipt = { ...trusted, tool: 'chat_video_generate', phase: 'accepted', targets: [], artifacts: [ref], readVersions: [], warnings: [], nextActions: [], result: { taskId } }
  await a.projects.commit(`${operationId}:saved`, { fixture: 'Main-native-video-original' }, [{ kind: 'operation', id: operationId, projectId: trusted.projectId, expectedRevision: 0, value: { tool: receipt.tool, scope: trusted, phase: 'completed', receipt } }], receipt)
  return { coordinator, operationId, taskId, ref, filePath, bytes }
}

async function nativeImageOutputs(a: Awaited<ReturnType<typeof fixture>>, kind: 'generation' | 'chat-image', outputs: number, failedOutputCount: number, missingLast = false, aspectRatio?: string) {
  const operationId = `native-${kind}`, trusted = a.scope(operationId), now = '2026-11-13T00:00:00.000Z'
  const taskId = `creative-image-${createHash('sha256').update(JSON.stringify(operationId)).digest('hex').slice(0, 32)}`
  const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1wAAAABJRU5ErkJggg==', 'base64')
  const sha256 = createHash('sha256').update(bytes).digest('hex'), directory = join(a.f.dataDirectory, 'generated-results', 'images')
  await mkdir(directory, { recursive: true })
  const images: ImageArtifact[] = []
  for (let index = 0; index < outputs; index++) {
    const id = `${kind}-output-${index}`, filePath = join(directory, `${id}.png`)
    await writeFile(filePath, bytes)
    images.push({ id, taskId, outputId: id, outputIndex: index, filePath, fileUrl: `hoodmagic-image://artifact/${id}`, mimeType: 'image/png', width: 1, height: 1, sizeBytes: bytes.length, source: 'provider_base64', contentHash: sha256, contentIdentity: `sha256:${sha256}`, promotions: [], createdAt: now })
  }
  const task: ImageTask = { id: taskId, type: 'image_generation', status: 'succeeded', request: { providerProfileId: 'local-fixture', modelConfigId: 'fixture-image', upstreamModelSnapshot: 'fixture-image', configurationFingerprint: 'fixture-only', prompt: 'Retained native image originals', size: '1x1', quality: 'auto', outputFormat: 'png', count: Math.max(1, outputs + failedOutputCount), origin: { kind: 'chat', workspaceItemId: a.task.workspaceItemId } }, result: { artifactIds: images.map(image => image.id), failedOutputCount }, createdAt: now, updatedAt: now }
  await a.f.data.transact(data => ({ ...data, imageTasks: [...data.imageTasks, task], imageArtifacts: [...data.imageArtifacts, ...images] }))
  const coordinator = new ImageTaskCoordinator({ dataStore: a.f.data, stagingService: { acquire: a.f.notCalled, releaseTask: a.f.notCalled }, providerService: { prepare: a.f.notCalled, execute: a.f.notCalled }, artifactStore: { persist: a.f.notCalled }, eventBus: { emit: a.f.notCalled } })
  Object.assign(a.core, { getImageTaskCoordinator: () => coordinator, lookupImageArtifact: async (id: string) => (await a.f.data.read()).imageArtifacts.find(image => image.id === id) })
  const canvasTask = kind === 'generation' ? await a.projects.createTask({ operationId: 'partial-native-canvas', projectId: a.work.projectId, kind: 'canvas', title: 'Partial native results' }) as { workspaceItemId: string } : undefined
  const workflow = canvasTask ? await a.f.repository.getPrimaryWorkflow(canvasTask.workspaceItemId) : undefined
  const outputSummary: GenerationRun['outputSummary'] = aspectRatio ? { failedOutputCount, parameterEvidence: {
    version: 1, intent: { aspectRatio, size: '1920x1920' }, frozen: { aspectRatio }, stage: 'completed', outputs: [],
  } } : failedOutputCount ? { failedOutputCount } : undefined
  const run: GenerationRun = { id: `run-${kind}`, commandId: operationId, commandFingerprint: 'persisted-native-result-fixture', workflowId: workflow?.id ?? `execution-${kind}`, nodeId: `node-${kind}`, ...(canvasTask && workflow ? { owner: { kind: 'canvas' as const, workspaceItemId: canvasTask.workspaceItemId, workflowId: workflow.id, nodeId: `node-${kind}` } } : {}), mediaKind: 'image', status: 'succeeded', revision: 1, submissionSequence: 1, inputSnapshot: {}, configurationSnapshot: {}, submittedBy: 'user', expectedNodeRevision: 0, artifactIds: images.map(image => image.id), ...(outputSummary ? { outputSummary } : {}), acceptedAt: now, updatedAt: now, completedAt: now }
  if (kind === 'generation') {
    const artifacts: GenerationArtifact[] = images.map(image => ({ id: image.id, runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId, mediaKind: 'image', role: 'output', outputIndex: image.outputIndex, isPrimary: image.outputIndex === 0, availability: 'available', locator: { kind: 'controlled_local', url: image.fileUrl }, contentIdentity: image.contentIdentity, metadata: { mimeType: image.mimeType }, createdAt: now }))
    await (a.f.database as unknown as GenerationStore).adoptReadOnlyProjection(run, artifacts)
    expect((await a.host.queries.requireRun(run.id)).outputSummary?.failedOutputCount ?? 0).toBe(failedOutputCount)
  }
  if (missingLast && images.length) await unlink(images.at(-1)!.filePath)
  const ref = kind === 'generation' ? { kind: 'generation_run' as const, id: run.id, revision: run.revision } : { kind: 'image_task' as const, id: taskId, parentId: a.task.workspaceItemId }
  const receipt: CreativeToolReceipt = { ...trusted, tool: kind === 'generation' ? 'canvas_generate' : 'chat_image_generate', phase: 'accepted', targets: [], artifacts: [ref], readVersions: [], warnings: [], nextActions: [], result: kind === 'generation' ? { runId: run.id } : { taskId } }
  await a.projects.commit(`${operationId}:saved`, { fixture: 'authoritative-native-partial-output' }, [{ kind: 'operation', id: operationId, projectId: trusted.projectId, expectedRevision: 0, value: { tool: receipt.tool, scope: trusted, phase: 'completed', receipt } }], receipt)
  return { operationId, trusted, ref, images, sha256, receipt }
}

describe('Main-authoritative creative delivery verification', () => {
  it('verifies an actual prepared library view by its exact original and rejects replaced identity, stale entry, recycled placement and foreign work', async () => {
    const a = await fixture(), library = new WorkbenchLibraryService({ ...a.f.library.dependencies, transactData: update => a.f.data.transact(update) })
    cleanup.push(() => library.dispose())
    Object.assign(a.core, { getWorkbenchLibraryService: () => library })
    const bytes = await (await import('sharp')).default({ create: { width: 16, height: 20, channels: 3, background: '#9cb9ff' } }).png().toBuffer()
    const inputPath = join(a.f.root, 'prepared-library-original.png')
    await writeFile(inputPath, bytes)
    await library.importGranted({ operationId: 'native-library-view-import', target: { scope: { kind: 'local' }, folderId: null } }, [{ kind: 'path', path: inputPath }])
    await vi.waitFor(async () => expect((await library.batches.get('native-library-view-import')).state).toBe('completed'))
    const imported = (await library.batches.get('native-library-view-import')).items[0]!, stored = await library.sources.requireEntry(imported.entryId!)
    const selection = { entryId: stored.entry.id, placementId: imported.placementId!, expectedEntryRevision: stored.entry.revision, expectedPlacementRevision: stored.placements.find(item => item.id === imported.placementId)!.revision }
    const receipt = await a.tools.execute('library_prepare_asset', selection, a.scope('native-library-view-prepare')), asset = receipt.result as AssetItem
    expect(asset.librarySelection).toMatchObject({ entryId: selection.entryId, placementId: selection.placementId, origin: 'local' })
    expect(await library.dependencies.store.workbench({ type: 'findSource', input: { source: { kind: 'legacy_asset', assetId: asset.id } } })).toBeUndefined()
    expect(await a.verifier.verify(a.work, runtime(receipt))).toBe(true)
    expect(await a.verifier.collect({ sourceOperationId: receipt.operationId, scope: a.scope('native-library-view-collect') })).toMatchObject({ phase: 'completed', delivery: 'ready', result: { proofs: [{ state: 'completed', originals: [{ sha256: createHash('sha256').update(bytes).digest('hex'), sizeBytes: bytes.length }] }] } })
    const replaceAsset = async (next: AssetItem) => a.f.data.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map(item => item.id === asset.id ? next : item) } }))
    const persistedAsset = (await a.f.data.read()).assetCache.items.find(item => item.id === asset.id)!
    await replaceAsset({ ...persistedAsset, contentHash: 'b'.repeat(64) })
    expect(await a.verifier.verify(a.work, runtime(receipt))).toBe(false)
    await replaceAsset({ ...persistedAsset, librarySelection: { ...persistedAsset.librarySelection!, placementId: 'unrelated-placement' } })
    expect(await a.verifier.verify(a.work, runtime(receipt))).toBe(false)
    await replaceAsset(persistedAsset)
    expect(await a.verifier.verify({ ...a.work, id: 'foreign-worker' }, runtime(receipt))).toBe(false)
    await library.mutate({ operationId: 'human-rename-selected-original', type: 'rename_entry', entryId: selection.entryId, expectedRevision: stored.entry.revision, title: 'Human original revision' })
    expect(await a.verifier.verify(a.work, runtime(receipt))).toBe(false)
    const current = await library.sources.requireEntry(selection.entryId)
    const renewed = await a.tools.execute('library_prepare_asset', { ...selection, expectedEntryRevision: current.entry.revision }, a.scope('native-library-view-reprepare'))
    expect(await a.verifier.verify(a.work, runtime(renewed))).toBe(true)
    await library.mutate({ operationId: 'human-trash-selected-placement', type: 'trash_placements', placementIds: [selection.placementId], expectedRevisions: [selection.expectedPlacementRevision] })
    expect(await a.verifier.verify(a.work, runtime(renewed))).toBe(false)
    expect(a.generate).not.toHaveBeenCalled(); expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('verifies primary session Chat and documents with no invented worker identity', async () => {
    const a = await fixture(), primary = { projectId: a.work.projectId, sessionId: a.work.sessionId }
    const written = await a.historicalChat('chat_text_write', { workspaceItemId: a.task.workspaceItemId, expectedRevision: 0, text: 'Primary-session native content' }, { ...primary, operationId: 'primary-native-text' })
    expect(await a.verifier.verify(primary, runtime(written))).toBe(true)
    expect(await a.verifier.aggregate(primary, [runtime(written)])).toEqual({ verified: true, delivery: 'ready' })
    expect(await a.verifier.aggregate(a.work, [runtime(written)])).toEqual({ verified: false, delivery: 'blocked', reason: 'invalid_receipt' })
    const ref = { kind: 'document', id: 'primary-native-document', revision: 1 }
    await a.projects.commit('primary-document-write', {}, [{ kind: 'document', id: ref.id, projectId: primary.projectId, expectedRevision: 0, value: { title: 'Primary native document', text: 'Substantive document content', sourceSessionId: primary.sessionId } }], { documentId: ref.id, revision: 1 })
    const documentReceipt = { operationId: 'primary-document-write', state: 'completed', targetRefs: [ref] }
    expect(await a.verifier.verify(primary, documentReceipt)).toBe(true)
    expect(await a.verifier.aggregate(primary, [documentReceipt])).toEqual({ verified: true, delivery: 'ready' })
    expect(await a.verifier.verify(a.work, documentReceipt)).toBe(false)
    expect(a.generate).not.toHaveBeenCalled()
  })
  it('separates a discussion, valid empty Chat containers, current editable text and a stale historical body', async () => {
    const a = await fixture()
    expect(await a.verifier.aggregate(a.work, [])).toEqual({ verified: true, delivery: 'not_required' })
    const created = await a.historicalChat('project_create_task', { kind: 'chat', title: 'A real initially empty Chat' }, a.scope('aggregate-create-chat'))
    expect(await a.verifier.verify(a.work, runtime(created))).toBe(true)
    expect(await a.verifier.aggregate(a.work, [runtime(created)])).toEqual({ verified: false, delivery: 'blocked', reason: 'no_substantive_content' })
    const workspaceItemId = (created.result as { workspaceItemId: string }).workspaceItemId
    const written = await a.historicalChat('chat_text_write', { workspaceItemId, expectedRevision: 0, text: 'Authored editable native text, without a provider request.' }, a.scope('aggregate-write-text'))
    expect(await a.verifier.aggregate(a.work, [runtime(created), runtime(written)])).toEqual({ verified: true, delivery: 'ready' })
    const message = written.result as { id: string; revision: number }
    await a.chatText.write({ operationId: 'human-cleared-current-text', workspaceItemId, messageId: message.id, expectedRevision: message.revision, role: 'assistant', text: '' })
    expect(await a.verifier.verify(a.work, runtime(written))).toBe(true)
    expect(await a.verifier.aggregate(a.work, [runtime(created), runtime(written)])).toEqual({ verified: false, delivery: 'blocked', reason: 'no_substantive_content' })
    expect(await a.verifier.aggregate(a.work, [{ ...runtime(written), operationId: 'uncommitted-model-claim' }])).toEqual({ verified: false, delivery: 'blocked', reason: 'invalid_receipt' })
    expect(a.generate).not.toHaveBeenCalled(); expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('keeps initial Canvas creation valid but requires current substantive graph content without forcing generation', async () => {
    const a = await fixture(), created = await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Editable native draft' }, a.scope('aggregate-create-canvas'))
    expect(await a.verifier.verify(a.work, runtime(created))).toBe(true)
    expect((await a.verifier.aggregate(a.work, [runtime(created)])).delivery).toBe('blocked')
    const workspaceItemId = (created.result as { workspaceItemId: string }).workspaceItemId, workflow = await a.f.repository.getPrimaryWorkflow(await a.projects.canvasWorkflowOwnerId(workspaceItemId))
    const written = await a.tools.execute('canvas_apply', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'authored-prompt', type: 'prompt', position: { x: 12, y: 18 }, data: { text: 'An editable native creative draft', label: 'Draft' } }] }] }, a.scope('aggregate-native-graph'))
    expect(await a.verifier.aggregate(a.work, [runtime(created), runtime(written)])).toEqual({ verified: true, delivery: 'ready' })
    const current = await a.f.repository.getWorkflow(workflow.id), node = current.nodes[0]!
    await a.f.repository.applyCanvasCommand({ commandId: 'human-cleared-graph-content', workflowId: current.id, expectedGraphRevision: current.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...node, type: 'prompt', data: { label: 'Empty draft', text: '' } }] }] })
    expect(await a.verifier.verify(a.work, runtime(written))).toBe(true)
    expect(await a.verifier.aggregate(a.work, [runtime(created), runtime(written)])).toEqual({ verified: false, delivery: 'blocked', reason: 'no_substantive_content' })
    expect(a.generate).not.toHaveBeenCalled(); expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it('does not treat default formal Storyboard or Director scenes as complete content, then accepts their real authored drafts', async () => {
    const a = await fixture(), books = new StoryboardDocumentService(a.f.store, () => {}), scenes = new DirectorSceneService(a.f.store, () => {})
    Object.assign(a.core, {
      getStoryboardRuntime: () => ({ api: { createStoryboardBook: books.create, getStoryboardBook: books.get, applyStoryboardCommand: books.apply, listStoryboardCellVersions: (input: Parameters<import('../../../shared/workbench/storyboardContracts').StoryboardApi['listStoryboardCellVersions']>[0]) => a.f.store.workbench({ type: 'listStoryboardCellVersions', input }) } }),
      getDirectorRuntime: () => ({ scenes, api: { createDirectorScene: scenes.create.bind(scenes), getDirectorScene: scenes.get.bind(scenes), saveDirectorScene: scenes.save.bind(scenes) } }),
    })
    const bookCreated = await a.tools.execute('storyboard_create', { title: 'Formal editable storyboard' }, a.scope('aggregate-create-book'))
    expect(await a.verifier.verify(a.work, runtime(bookCreated))).toBe(true)
    expect((await a.verifier.aggregate(a.work, [runtime(bookCreated)])).delivery).toBe('blocked')
    const book = bookCreated.result as import('../../../shared/workbench/storyboardContracts').StoryboardDocument, cell = book.cells.find(item => book.columns.find(column => column.columnId === item.columnId)?.kind === 'text')!
    const bookWritten = await a.tools.execute('storyboard_apply', { bookId: book.book.bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: cell.valueRevision }] }, operation: { kind: 'setCellValue', cellId: cell.cellId, value: { kind: 'text', text: 'A real authored shot: hold the product silhouette against a blue background.' } } }, a.scope('aggregate-write-book'))
    const savedBook = await books.get(book.book.bookId)
    expect(bookWritten.artifacts).toContainEqual({kind:'storyboard', id:book.book.bookId, revision:savedBook.book.revision})
    expect(await a.verifier.aggregate(a.work, [runtime(bookCreated), runtime(bookWritten)])).toEqual({ verified: true, delivery: 'ready' })
    const sceneCreated = await a.tools.execute('director_create', { title: 'Formal native stage' }, a.scope('aggregate-create-scene'))
    expect(await a.verifier.verify(a.work, runtime(sceneCreated))).toBe(true)
    expect((await a.verifier.aggregate(a.work, [runtime(sceneCreated)])).delivery).toBe('blocked')
    const scene = sceneCreated.result as import('../../../shared/workbench/director').DirectorScene
    const locked=scene.content.objects.find(item=>item.locked)!,editable=scene.content.objects.find(item=>!item.locked)!
    await expect(a.tools.execute('director_edit',{sceneId:scene.id,expectedRevision:scene.revision,edits:[{type:'change_object',objectId:locked.id,patch:{name:'A renamed default floor'}}]},a.scope('locked-floor'))).rejects.toThrow(/unlock/)
    const renamed = await a.tools.execute('director_edit', { sceneId: scene.id, expectedRevision: scene.revision, edits: [{ type: 'change_object', objectId: editable.id, patch: { name: 'A renamed default item' } }] }, a.scope('aggregate-rename-default'))
    expect((await a.verifier.aggregate(a.work, [runtime(sceneCreated), runtime(renamed)])).delivery).toBe('blocked')
    const authored = await a.tools.execute('director_edit', { sceneId: scene.id, expectedRevision: (renamed.result as { revision: number }).revision, edits: [{ type: 'change_object', objectId: editable.id, patch: { position: [1.5, 0, 0] } }] }, a.scope('aggregate-author-scene'))
    expect(await a.verifier.aggregate(a.work, [runtime(sceneCreated), runtime(renamed), runtime(authored)])).toEqual({ verified: true, delivery: 'ready' })
    expect(a.generate).not.toHaveBeenCalled(); expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it.each(['1:1', 'smart', '16:9'])('checks actual original proportions for %s without resubmitting or losing the original', async ratio => {
    const a = await fixture(), source = await nativeImageOutputs(a, 'generation', 1, 0, false, ratio)
    const collected = await a.tools.execute('delivery_collect', { sourceOperationId: source.operationId }, a.scope('check-original-ratio'))
    const mismatch = ratio === '16:9'
    expect(collected).toMatchObject({ phase: 'completed', execution: mismatch ? 'failed' : 'succeeded', delivery: mismatch ? 'partial' : 'ready' })
    expect(collected.artifacts).toHaveLength(1)
    expect(collected.result).toMatchObject({ terminalFailure: mismatch, proofs: expect.arrayContaining([
      expect.objectContaining({ originals: [expect.objectContaining({ sha256: source.sha256 })] })
    ]) })
    expect(a.generate).not.toHaveBeenCalled()
  })
  for (const kind of ['generation', 'chat-image'] as const) it.each([
    { label: 'complete', outputs: 1, failed: 0, missing: false, delivery: 'ready', retained: 1 },
    { label: 'partial-readable', outputs: 1, failed: 1, missing: false, delivery: 'partial', retained: 1 },
    { label: 'partial-zero-originals', outputs: 0, failed: 2, missing: false, delivery: 'blocked', retained: 0 },
    { label: 'partial-mixed-originals', outputs: 2, failed: 1, missing: true, delivery: 'partial', retained: 1 },
    { label: 'missing-all-without-known-failure', outputs: 0, failed: 0, missing: false, delivery: 'pending', retained: 0 },
    { label: 'mixed-originals-without-known-failure', outputs: 2, failed: 0, missing: true, delivery: 'pending', retained: 1 },
  ])(`keeps ${kind} $label distinct from full delivery and never resubmits its native source`, async scenario => {
    const a = await fixture(), source = await nativeImageOutputs(a, kind, scenario.outputs, scenario.failed, scenario.missing)
    const durable = await a.projects.get('operation', source.operationId)
    const collected = await a.tools.execute('delivery_collect', { sourceOperationId: source.operationId }, a.scope('collect-authoritative-native-result'))
    expect(collected.delivery).toBe(scenario.delivery)
    expect(collected.execution).toBe(scenario.failed ? 'failed' : scenario.delivery === 'ready' ? 'succeeded' : 'running')
    expect(collected.phase).toBe(scenario.failed || scenario.delivery === 'ready' ? 'completed' : 'waiting')
    const result = collected.result as { terminalFailure: boolean; proofs: { state: string; terminalFailure?: boolean; originals?: { id: string; sha256: string; sizeBytes: number }[] }[] }
    expect(result.terminalFailure).toBe(scenario.failed > 0)
    const originals = result.proofs.flatMap(proof => proof.originals ?? [])
    expect(originals).toHaveLength(scenario.retained)
    expect(originals.every(original => original.sha256 === source.sha256 && original.sizeBytes > 0)).toBe(true)
    if (scenario.failed) expect(result.proofs).toContainEqual(expect.objectContaining({ terminalFailure: true, state: 'unavailable' }))
    if (scenario.missing) expect(result.proofs).toContainEqual(expect.objectContaining({ state: 'unavailable', reason: 'The successful native task has missing or unreadable authoritative originals.' }))
    expect(await a.verifier.verify(a.work, runtime(collected))).toBe(scenario.delivery === 'ready')
    expect((await a.verifier.aggregate(a.work, [runtime(collected)])).delivery).toBe(scenario.delivery === 'ready' ? 'ready' : 'blocked')
    expect(verifiedContinuationDelivery(collected)).toBe(scenario.delivery === 'ready')
    await a.projects.commit('continuation-parent', {}, [{ kind: 'operation', id: 'turn-native-result', projectId: a.work.projectId, expectedRevision: 0, value: { phase: 'completed', sessionId: a.work.sessionId, frozenInput: { modelConfigId: 'fixture-only' } } }], null)
    const dispatch = vi.fn(async () => {})
    const continuation = new CreativeContinuations({ projects: a.projects, observe: (scope, sourceOperationId) => a.verifier.collect({ scope, sourceOperationId }), admit: async () => true, authorizeDispatch: async () => {}, dispatch })
    try {
      const row = await continuation.register(source.trusted, 'turn-native-result', { sourceOperationId: source.operationId, stepId: 'continue-on-full-originals', objective: 'Continue only when all original outputs are available.' })
      await continuation.tick(); await continuation.tick()
      expect(dispatch).toHaveBeenCalledTimes(scenario.delivery === 'ready' ? 1 : 0)
      if (scenario.failed) expect((await a.projects.get('continuation', row.id))?.value).toMatchObject({ state: 'waiting_user', error: 'source_failed_or_cancelled' })
      else if (scenario.delivery === 'pending') expect((await a.projects.get('continuation', row.id))?.value.state).toBe('waiting_original')
    } finally { continuation.close() }
    expect(await a.projects.get('operation', source.operationId)).toEqual(durable)
    if (scenario.missing) expect(await a.verifier.inspectForDeletion(a.work.projectId)).toContainEqual(expect.objectContaining({ code: 'native_delivery_unreviewed', id: source.operationId }))
    expect(a.generate).not.toHaveBeenCalled(); expect(a.f.notCalled).not.toHaveBeenCalled()
    expect(JSON.stringify(collected)).not.toContain(a.f.dataDirectory)
  })
  it('rejects persisted Canvas edit receipts with a different command, revision, unchanged node or inherited run', async () => {
    const a = await fixture()
    const task = await a.tools.execute('project_create_task', { kind: 'canvas', title: 'Native manuscript' }, a.scope('canvas-owner'))
    const { workflowId, workflowRevision } = task.result as { workflowId: string; workflowRevision: number }
    const saved = await a.tools.execute('canvas_apply', {
      workflowId, expectedGraphRevision: workflowRevision,
      operations: [{ type: 'add_nodes', nodes: [{ id: 'body', type: 'prompt', position: { x: 10, y: 10 }, data: { text: 'Original', label: 'Body' } }] }],
    }, a.scope('saved-edit'))
    expect(await a.verifier.verify(a.work, runtime(saved))).toBe(true)
    const result = saved.result as { commandId: string; graphRevision: number; changedNodeIds: string[] }
    for (const mismatch of ['command', 'revision', 'node', 'run']) {
      const scope = a.scope('invalid-' + mismatch)
      const receipt: CreativeToolReceipt = {
        ...saved, ...scope,
        result: { ...result, commandId: mismatch === 'command' ? result.commandId : scope.operationId,
          graphRevision: mismatch === 'revision' ? result.graphRevision + 1 : result.graphRevision,
          changedNodeIds: mismatch === 'node' ? [] : result.changedNodeIds },
        artifacts: mismatch === 'run' ? [...saved.artifacts, { kind: 'generation_run', id: 'prior-run' }] : saved.artifacts,
      }
      await a.projects.commit(scope.operationId + ':saved', receipt, [{ kind: 'operation', id: scope.operationId, projectId: scope.projectId,
        expectedRevision: 0, value: { tool: receipt.tool, scope, phase: 'completed', receipt } }], receipt)
      expect(await a.verifier.verify(a.work, runtime(receipt)), mismatch).toBe(false)
    }
    expect(a.generate).not.toHaveBeenCalled()
  })
  it('verifies a persisted legacy Canvas delivery through the native task mapping and rejects ambiguous ownership', async () => {
    const a = await fixture(), trusted = a.scope('legacy-delivery'), createdAt = '2026-11-07T00:00:00.000Z'
    await a.f.data.transact(data => ({ ...data, workspaceItems: [...data.workspaceItems, { id: 'legacy-delivery-task', kind: 'canvas', workflowOwnerId: 'legacy-delivery-owner', title: 'Legacy', sortOrder: 100, createdAt, updatedAt: createdAt }] }))
    await a.projects.moveTask({ operationId: 'join-legacy-delivery', workspaceItemId: 'legacy-delivery-task', projectId: trusted.projectId, expectedRevision: 0 })
    const workflow = await a.f.repository.getPrimaryWorkflow('legacy-delivery-owner')
    const receipt = await a.tools.execute('canvas_apply', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'legacy-delivery-node', type: 'prompt', position: { x: 12, y: 18 }, data: { text: 'Real native graph delivery', label: 'Legacy proof' } }] }] }, trusted)
    expect(receipt.phase).toBe('completed')
    expect(await a.verifier.verify(a.work, runtime(receipt))).toBe(true)
    expect((await a.f.repository.getWorkflow(workflow.id)).projectId).toBe('legacy-delivery-owner')
    await a.f.data.transact(data => ({ ...data, workspaceItems: [...data.workspaceItems, { id: 'ambiguous-delivery-task', kind: 'canvas', workflowOwnerId: 'legacy-delivery-owner', title: 'Ambiguous', sortOrder: 101, createdAt, updatedAt: createdAt }] }))
    expect(await a.verifier.verify(a.work, runtime(receipt))).toBe(false)
    expect(a.generate).not.toHaveBeenCalled()
  })
  it('requires the durable original operation and work scope, and proves an immutable native message even after a human edit', async () => {
    const a = await fixture(), written = await a.historicalChat('chat_text_write', { workspaceItemId: a.task.workspaceItemId, expectedRevision: 0, text: 'Agent 的可编辑交付' }, a.scope('write'))
    expect(await a.verifier.verify(a.work, runtime(written))).toBe(true)
    expect(await a.verifier.verify({ ...a.work, id: 'other-work' }, runtime(written))).toBe(false)
    expect(await a.verifier.verify(a.work, { ...runtime(written), operationId: 'forged-model-claim' })).toBe(false)
    expect(await a.verifier.verify(a.work, { ...runtime(written), targetRefs: [{ kind: 'task', id: a.task.workspaceItemId }] })).toBe(false)
    const message = written.result as { id: string; revision: number }
    await a.chatText.write({ operationId: 'human-edit', workspaceItemId: a.task.workspaceItemId, messageId: message.id, expectedRevision: message.revision, text: '人工修改受保护', role: 'assistant' })
    expect(await a.verifier.verify(a.work, runtime(written))).toBe(true)
    await expect(a.verifier.collect({ sourceOperationId: 'write', scope: a.scope('collect-other', 'other-work') })).rejects.toMatchObject({ code: 'creative_delivery_scope_invalid' })
  })
  it('keeps accepted generation separate, then collects only its real successful original without a second submission', async () => {
    const a = await fixture(); let release!: () => void; a.gate(new Promise(resolve => { release = resolve }))
    try {
      const draft = await a.chatText.draft(a.task.workspaceItemId)
      const saved = await a.chatText.saveDraft({ operationId: 'draft', workspaceItemId: a.task.workspaceItemId, expectedRevision: draft.revision, text: '生成文案', modelConfigId: 'fixture-text' })
      const admitted = await a.historicalChat('chat_text_generate', { workspaceItemId: a.task.workspaceItemId, expectedDraftRevision: saved.revision }, a.scope('submit-text'))
      expect(admitted.phase).toBe('accepted')
      expect(await a.verifier.verify(a.work, { ...runtime(admitted), state: 'completed' })).toBe(false)
      const pending = await a.tools.execute('delivery_collect', { sourceOperationId: admitted.operationId }, a.scope('collect-pending'))
      expect(pending.phase).toBe('waiting'); expect(pending.artifacts).toEqual([])
      release(); const runId = (admitted.result as { run: { id: string } }).run.id; await a.host.waitForRun(runId)
      await a.chatText.generationView({workspaceItemId:a.task.workspaceItemId,runId})
      const collected = await a.tools.execute('delivery_collect', { sourceOperationId: admitted.operationId }, a.scope('collect-completed'))
      expect(collected.phase).toBe('completed'); expect(collected.artifacts).toEqual([expect.objectContaining({ kind: 'generation_run', id: runId })])
      expect(await a.verifier.verify(a.work, runtime(collected))).toBe(true); expect(a.generate).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(collected)).not.toContain(a.f.dataDirectory)
      const output = (await a.chatText.generationView({ workspaceItemId: a.task.workspaceItemId, runId })).artifacts[0]!
      expect(output.locator.kind).toBe('controlled_local')
      const hash = output.contentIdentity.replace(/^sha256:/u, '')
      await writeFile(join(a.f.dataDirectory, 'generation-v2', 'text-content', `${hash}.txt`), 'tampered original')
      expect(await a.verifier.verify(a.work, runtime(collected))).toBe(false); expect(a.generate).toHaveBeenCalledTimes(1)
    } finally { release() }
  })
  it('never promotes an unknown submission, or an unrelated successful run read, into a delivery', async () => {
    const a = await fixture(); a.uncertain()
    const draft = await a.chatText.draft(a.task.workspaceItemId), saved = await a.chatText.saveDraft({ operationId: 'draft', workspaceItemId: a.task.workspaceItemId, expectedRevision: draft.revision, text: 'unknown text', modelConfigId: 'fixture-text' })
    const admitted = await a.historicalChat('chat_text_generate', { workspaceItemId: a.task.workspaceItemId, expectedDraftRevision: saved.revision }, a.scope('submit-unknown'))
    await a.host.waitForRun((admitted.result as { run: { id: string } }).run.id)
    const collected = await a.tools.execute('delivery_collect', { sourceOperationId: admitted.operationId }, a.scope('collect-unknown'))
    expect(collected.phase).toBe('outcome_unknown'); expect(await a.verifier.verify(a.work, runtime(collected))).toBe(false)
    expect(a.generate).toHaveBeenCalledTimes(1)
    await expect(a.tools.execute('delivery_collect', { sourceOperationId: admitted.operationId }, a.scope('steal-delivery', 'other-work'))).rejects.toMatchObject({ code: 'creative_delivery_scope_invalid' })
  })
  it('checks managed library bytes and actual document commit receipts, rather than their links or reported completion', async () => {
    const a = await fixture(), receipt = await a.tools.execute('library_text', { title: '原件', content: '托管文本原件', format: 'plain', folderId: null }, a.scope('library-text'))
    expect(await a.verifier.verify(a.work, runtime(receipt))).toBe(true)
    const stored = await a.f.library.sources.requireEntry((receipt.result as { id: string }).id), resolved = await a.f.library.sources.resolveLocal(stored.entry)
    if (!('filePath' in resolved)) throw new Error('Expected a managed text file')
    await writeFile(resolved.filePath, 'corrupt')
    expect(await a.verifier.verify(a.work, runtime(receipt))).toBe(false)
    const doc = { kind: 'document' as const, id: 'document-real', revision: 1 }
    await a.projects.commit('doc-op', {}, [{ kind: 'document', id: doc.id, projectId: a.work.projectId, expectedRevision: 0, value: { title: 'Real document', text: '真实原子提交', sourceSessionId: a.work.sessionId, sourceWorkItemId: a.work.id } }], { documentId: doc.id, revision: 1 })
    expect(await a.verifier.verify(a.work, { operationId: 'doc-op', state: 'completed', targetRefs: [doc] })).toBe(true)
    const scope=a.scope('doc-op'),journal:CreativeToolReceipt={...scope,tool:'project_document',phase:'completed',targets:[],artifacts:[],readVersions:[],warnings:[],nextActions:[],result:{documentId:doc.id,revision:1}}
    await a.projects.commit('doc-journal',{},[{kind:'operation',id:'doc-op',projectId:scope.projectId,expectedRevision:0,value:{tool:'project_document',scope,phase:'completed',receipt:journal}}],journal)
    expect(await a.verifier.verify(a.work,{operationId:'doc-op',state:'completed',targetRefs:[doc]})).toBe(true)

    expect(await a.verifier.verify(a.work, { operationId: 'made-up', state: 'completed', targetRefs: [doc] })).toBe(false)
    expect(await a.verifier.verify({ ...a.work, id: 'other-work' }, { operationId: 'doc-op', state: 'completed', targetRefs: [doc] })).toBe(false)
  })
  it('returns structured unavailable proofs when a completed library original has been removed, without recreating it', async () => {
    const a = await fixture(), receipt = await a.tools.execute('library_text', { title: 'Missing original', content: 'Original bytes before removal', format: 'plain', folderId: null }, a.scope('library-missing-original'))
    const stored = await a.f.library.sources.requireEntry((receipt.result as { id: string }).id), resolved = await a.f.library.sources.resolveLocal(stored.entry)
    if (!('filePath' in resolved)) throw new Error('Expected a managed file original')
    const durable = await a.projects.get('operation', receipt.operationId)
    await unlink(resolved.filePath)
    const collected = await a.tools.execute('delivery_collect', { sourceOperationId: receipt.operationId }, a.scope('collect-library-missing'))
    expect(collected).toMatchObject({ phase: 'waiting', artifacts: [], result: { sourceOperationId: receipt.operationId, proofs: [expect.objectContaining({ state: 'unavailable', reason: 'The production object or its verified original could not be read.' })] } })
    expect(await a.verifier.verify(a.work, runtime(receipt))).toBe(false)
    expect(await a.projects.get('operation', receipt.operationId)).toEqual(durable)
    await expect(lstat(resolved.filePath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(a.generate).not.toHaveBeenCalled()
    expect(JSON.stringify(collected)).not.toContain(a.f.dataDirectory)
  })
  it('collects a saved native Chat video from the Main coordinator original while renderer DTOs retain path redaction', async () => {
    const a = await fixture(), video = await nativeSavedVideo(a, 'saved')
    const rendererTasks = await video.coordinator.listTasks()
    expect(rendererTasks).toEqual([expect.objectContaining({ id: video.taskId, status: 'succeeded', localSaveStatus: 'saved', localFileUrl: `hoodmagic-media://artifact/${video.taskId}` })])
    expect(rendererTasks[0]).not.toHaveProperty('localFilePath'); expect(JSON.stringify(rendererTasks)).not.toContain(a.f.dataDirectory)
    expect(await video.coordinator.resolveMediaArtifact(video.taskId)).toEqual({ filePath: video.filePath, mimeType: 'video/mp4' })
    const listTasks = vi.spyOn(video.coordinator, 'listTasks').mockRejectedValue(new Error('Delivery reads must not implicitly recover unrelated videos.'))
    const before = await a.f.data.read()
    const collected = await a.tools.execute('delivery_collect', { sourceOperationId: video.operationId }, a.scope('collect-native-video'))
    expect(collected).toMatchObject({ phase: 'completed', artifacts: [video.ref], result: { proofs: [{ ref: video.ref, state: 'completed', originals: [{ id: video.taskId, sha256: createHash('sha256').update(video.bytes).digest('hex'), sizeBytes: video.bytes.length }] }] } })
    expect(await a.verifier.verify(a.work, runtime(collected))).toBe(true)
    expect(await a.f.data.read()).toEqual(before)
    expect(JSON.stringify(collected)).not.toContain(a.f.dataDirectory)
    await unlink(video.filePath)
    const missing = await a.tools.execute('delivery_collect', { sourceOperationId: video.operationId }, a.scope('collect-native-video-after-removal'))
    expect(missing).toMatchObject({ phase: 'waiting', artifacts: [], result: { proofs: [{ ref: video.ref, state: 'unavailable' }] } })
    expect(await a.verifier.verify(a.work, runtime(collected))).toBe(false)
    expect(a.generate).not.toHaveBeenCalled(); expect(a.f.notCalled).not.toHaveBeenCalled(); expect(listTasks).not.toHaveBeenCalled()
  })
  it('keeps a succeeded native Chat video pending while its local save is unfinished, even if an old file can resolve', async () => {
    const a = await fixture(), video = await nativeSavedVideo(a, 'pending'), resolve = vi.spyOn(video.coordinator, 'resolveMediaArtifact')
    const collected = await a.tools.execute('delivery_collect', { sourceOperationId: video.operationId }, a.scope('collect-pending-native-video'))
    expect(collected).toMatchObject({ phase: 'waiting', artifacts: [], result: { proofs: [{ ref: video.ref, state: 'accepted', reason: 'local_save_pending' }] } })
    expect(resolve).not.toHaveBeenCalled(); expect(a.generate).not.toHaveBeenCalled(); expect(a.f.notCalled).not.toHaveBeenCalled()
  })
  it.each(['image', 'video'] as const)('keeps a successful native Chat %s task with a missing file waiting instead of rejecting collection', async medium => {
    const a = await fixture(), operationId = `chat-${medium}-missing-original`, trusted = a.scope(operationId)
    const taskId = `creative-${medium}-${createHash('sha256').update(JSON.stringify(operationId)).digest('hex').slice(0, 32)}`
    const ref = { kind: medium === 'image' ? 'image_task' as const : 'video_task' as const, id: taskId, parentId: a.task.workspaceItemId }
    const missingPath = join(a.f.dataDirectory, 'generated-results', ...(medium === 'image' ? ['images'] : []), `missing-${medium}-original`)
    const list = vi.fn(async () => {
      if (medium === 'video') throw new Error('Missing-original inspection must not list or recover unrelated videos.')
      return [{ id: taskId, status: 'succeeded', request: { origin: { kind: 'chat', workspaceItemId: a.task.workspaceItemId } }, result: { artifactIds: ['missing-native-image-artifact'] } }]
    })
    if (medium === 'video') {
      const saved: VideoTask = { id: taskId, provider: 'volcengine', model: 'fixture-native-video', status: 'succeeded', origin: { kind: 'quick_generate', conversationId: a.task.workspaceItemId }, conversationId: a.task.workspaceItemId, localSaveStatus: 'saved', localFilePath: missingPath, createdAt: '2026-11-14T00:00:00Z', updatedAt: '2026-11-14T00:00:00Z' }
      await a.f.data.transact(data => ({ ...data, tasks: [...data.tasks, saved] }))
    }
    Object.assign(a.core, medium === 'image' ? {
      getImageTaskCoordinator: () => ({ list }),
      lookupImageArtifact: async () => ({ id: 'missing-native-image-artifact', taskId, filePath: missingPath, contentHash: 'missing', sizeBytes: 1 }),
    } : { getVideoTaskCoordinator: () => ({ listTasks: list, resolveMediaArtifact: async () => ({ filePath: missingPath, mimeType: 'video/mp4' }) }) })
    const receipt: CreativeToolReceipt = { ...trusted, tool: `chat_${medium}_generate`, phase: 'accepted', targets: [], artifacts: [ref], readVersions: [], warnings: [], nextActions: [], result: { taskId } }
    await a.projects.commit(`${operationId}:saved`, { fixture: 'successful-native-task-with-missing-file' }, [{ kind: 'operation', id: operationId, projectId: trusted.projectId, expectedRevision: 0, value: { tool: receipt.tool, scope: trusted, phase: 'completed', receipt } }], receipt)
    const durable = await a.projects.get('operation', operationId)
    const collected = await a.verifier.collect({ sourceOperationId: operationId, scope: a.scope(`collect-${medium}-missing`) })
    expect(collected).toMatchObject({ phase: 'waiting', artifacts: [], result: { sourceOperationId: operationId, proofs: [{ ref, state: 'unavailable', reason: medium === 'image' ? 'The successful native task has missing or unreadable authoritative originals.' : 'The production object or its verified original could not be read.' }] } })
    if (medium === 'image') expect(list).toHaveBeenCalledOnce()
    else expect(list).not.toHaveBeenCalled()
    expect(await a.projects.get('operation', operationId)).toEqual(durable)
    await expect(lstat(missingPath)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(a.generate).not.toHaveBeenCalled()
    expect(JSON.stringify(collected)).not.toContain(a.f.dataDirectory)
  })
  it.each(['readable','running','failed','cancelled','missing-task','missing-original','wrong-identity','prompt-error-word'] as const)('checks the exact accepted native video in trash: %s',async state=>{
    const a=await fixture(),video=await nativeSavedVideo(a,'saved')
    const deletion=new CreativeProjectDeletionService({store:a.f.store,inspectNativeAdmissions:id=>a.verifier.inspectForDeletion(id)})
    const barrier=createCreativeProjectAdmissionBarrier({resolveGenerationProjects:async()=>[]})
    if(['running','failed','cancelled','missing-task'].includes(state))await a.f.data.transact(data=>({...data,tasks:state==='missing-task'?data.tasks.filter(task=>task.id!==video.taskId):data.tasks.map(task=>task.id===video.taskId?{...task,status:state as 'running'|'failed'|'cancelled'}:task)}))
    if(state==='missing-original')await unlink(video.filePath)
    if(state==='prompt-error-word')await a.f.data.transact(data=>({...data,tasks:data.tasks.map(task=>task.id===video.taskId?{...task,prompt:'Explain submission_unknown and cancel_unknown in this successful clip'}:task)}))
    if(state==='wrong-identity'){
      const operation=(await a.projects.get('operation',video.operationId))!,receipt=operation.value.receipt as CreativeToolReceipt
      await a.projects.commit('corrupt-exact-identity',{},[{kind:'operation',id:operation.id,projectId:a.work.projectId,expectedRevision:operation.revision,value:{...operation.value,receipt:{...receipt,artifacts:[{...video.ref,id:'another-task'}]}}}],null)
    }
    const project=await a.projects.requireProject(a.work.projectId)
    await a.projects.updateProject({operationId:'trash-native-source',projectId:project.id,expectedRevision:project.revision,lifecycle:'trashed'})
    const impact=await deletion.impact(project.id),allowed=['readable','failed','cancelled','prompt-error-word'].includes(state)
    expect(impact.canDelete).toBe(allowed)
    expect(await a.verifier.inspectForDeletion(project.id, a.work.sessionId)).toEqual(impact.blockers)
    expect(await a.verifier.inspectForDeletion(project.id, 'unrelated-session')).toEqual([])
    const request={operationId:'delete-native-source',projectId:project.id,expectedProjectRevision:impact.projectRevision,impactFingerprint:impact.impactFingerprint,confirmation:'PERMANENTLY_DELETE_PROJECT' as const}
    if(allowed){
      expect((await barrier.runDeletion(project.id,()=>deletion.delete(request))).deleted).toBe(true)
      expect(await a.projects.get('project',project.id)).toBeUndefined()
      expect((await a.f.data.read()).tasks.some(task=>task.id===video.taskId)).toBe(true)
      expect((await lstat(video.filePath)).size).toBe(video.bytes.length)
    }else{
      expect(impact.blockers).toContainEqual(expect.objectContaining({code:'native_delivery_unreviewed',id:video.operationId}))
      await expect(barrier.runDeletion(project.id,()=>deletion.delete(request))).rejects.toMatchObject({code:'project_deletion_active_native_task'})
      expect(await a.projects.get('project',project.id)).toBeDefined()
    }
    expect(a.generate).not.toHaveBeenCalled()
  })

  it('blocks an accepted upload whose exact durable native batch is missing, with no cloud request',async()=>{
    const a=await fixture(),scope=a.scope('missing-upload-batch')
    const receipt:CreativeToolReceipt={...scope,tool:'library_upload',phase:'accepted',targets:[],artifacts:[],readVersions:[],warnings:[],nextActions:[],result:{id:scope.operationId,scope:{kind:'cloud',connectionId:'local-fixture-only'},state:'running'}}
    // Compatibility fixture: the acknowledged operation exists, but the native
    // batch has disappeared. This does not claim that an upload was performed.
    await a.projects.commit('accepted-upload',{},[{kind:'operation',id:scope.operationId,projectId:scope.projectId,expectedRevision:0,value:{tool:receipt.tool,scope,phase:'completed',receipt}}],receipt)
    const project=await a.projects.requireProject(scope.projectId)
    await a.projects.updateProject({operationId:'trash-upload',projectId:project.id,expectedRevision:project.revision,lifecycle:'trashed'})
    const deletion=new CreativeProjectDeletionService({store:a.f.store,inspectNativeAdmissions:id=>a.verifier.inspectForDeletion(id)}),impact=await deletion.impact(project.id)
    expect(impact.blockers).toContainEqual(expect.objectContaining({code:'native_delivery_unreviewed',id:scope.operationId}))
    await expect(deletion.delete({operationId:'delete-upload',projectId:project.id,expectedProjectRevision:impact.projectRevision,impactFingerprint:impact.impactFingerprint,confirmation:'PERMANENTLY_DELETE_PROJECT'})).rejects.toMatchObject({code:'project_deletion_active_native_task'})
    expect(a.generate).not.toHaveBeenCalled()
  })

  it.each([
    { label: 'complete', valid: 2, invalid: 0, missingFirst: false, retained: 2, delivery: 'ready', failed: false },
    { label: 'partial', valid: 1, invalid: 1, missingFirst: false, retained: 1, delivery: 'partial', failed: true },
    { label: 'all-failed', valid: 0, invalid: 2, missingFirst: false, retained: 0, delivery: 'blocked', failed: true },
    { label: 'partial-with-missing-first-original', valid: 2, invalid: 1, missingFirst: true, retained: 1, delivery: 'partial', failed: true },
    { label: 'completed-with-missing-first-original', valid: 2, invalid: 0, missingFirst: true, retained: 1, delivery: 'pending', failed: false },
  ])('collects actual local Library $label per item without losing good originals or restarting the batch', async scenario => {
    const a = await fixture(), trusted = a.scope(`native-library-${scenario.label}`), library = a.f.library
    const content = Array.from({ length: scenario.valid }, (_, index) => `Actual immutable local original ${index} 原件`)
    const files: string[] = []
    for (let index = 0; index < scenario.valid + scenario.invalid; index++) {
      const path = join(a.f.root, `library-source-${index}.txt`)
      await writeFile(path, index < scenario.valid ? content[index]! : Buffer.from([0xff, 0xfe, 0xff]))
      files.push(path)
    }
    a.f.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: files })
    const accepted = await library.importNative({ operationId: trusted.operationId, target: { scope: { kind: 'local' }, folderId: null }, source: { kind: 'native_picker' } })
    expect(accepted).toBeDefined()
    await vi.waitFor(async () => expect((await library.batches.get(trusted.operationId)).state).toBe(scenario.failed ? 'partial' : 'completed'))
    const batch = await library.batches.get(trusted.operationId)
    expect(batch.items.filter(item => item.state === 'failed')).toHaveLength(scenario.invalid)
    if (scenario.missingFirst) {
      const first = await library.sources.resolveLocal((await library.sources.requireEntry(batch.items[0]!.entryId!)).entry)
      if (!('filePath' in first)) throw new Error('Expected the actual managed text-file original.')
      await unlink(first.filePath)
    }
    const receipt: CreativeToolReceipt = { ...trusted, tool: 'library_import', phase: 'accepted', targets: [], artifacts: [], readVersions: [], warnings: [], nextActions: [], result: accepted }
    await a.projects.commit(`${trusted.operationId}:saved`, {}, [{ kind: 'operation', id: trusted.operationId, projectId: trusted.projectId, expectedRevision: 0, value: { tool: receipt.tool, scope: trusted, phase: 'completed', receipt } }], receipt)
    const durable = await a.projects.get('operation', trusted.operationId), retry = vi.spyOn(library.batches, 'retry'), importFile = vi.spyOn(library.managed, 'importFile')
    const collected = await a.tools.execute('delivery_collect', { sourceOperationId: trusted.operationId }, a.scope('collect-native-library'))
    expect(collected.delivery).toBe(scenario.delivery)
    expect(collected.execution).toBe(scenario.failed ? 'failed' : scenario.delivery === 'ready' ? 'succeeded' : 'running')
    const result = collected.result as { terminalFailure: boolean; proofs: { ref: { id: string }; state: string; terminalFailure?: boolean; originals?: { id: string; sha256: string; sizeBytes: number }[] }[] }
    expect(result.terminalFailure).toBe(scenario.failed)
    const originals = result.proofs.flatMap(proof => proof.originals ?? [])
    expect(originals).toHaveLength(scenario.retained)
    for (const value of originals) {
      const index = batch.items.findIndex(item => item.entryId === value.id)
      expect(value).toMatchObject({ sha256: createHash('sha256').update(content[index]!).digest('hex'), sizeBytes: Buffer.byteLength(content[index]!) })
    }
    if (scenario.failed) expect(result.proofs).toContainEqual(expect.objectContaining({ state: 'unavailable', terminalFailure: true }))
    if (scenario.missingFirst) expect(result.proofs).toContainEqual(expect.objectContaining({ ref: expect.objectContaining({ id: batch.items[0]!.entryId }), state: 'unavailable' }))
    expect(verifiedContinuationDelivery(collected)).toBe(scenario.delivery === 'ready')
    expect(await a.verifier.verify(a.work, runtime(collected))).toBe(scenario.delivery === 'ready')
    await a.projects.commit('library-continuation-parent', {}, [{ kind: 'operation', id: 'turn-library-result', projectId: trusted.projectId, expectedRevision: 0, value: { phase: 'completed', sessionId: trusted.sessionId, frozenInput: { modelConfigId: 'fixture-only' } } }], null)
    const dispatch = vi.fn(async () => {}), continuation = new CreativeContinuations({ projects: a.projects, observe: (scope, sourceOperationId) => a.verifier.collect({ scope, sourceOperationId }), admit: async () => true, authorizeDispatch: async () => {}, dispatch })
    try {
      const row = await continuation.register(trusted, 'turn-library-result', { sourceOperationId: trusted.operationId, stepId: 'continue-library', objective: 'Continue with all imported originals.' })
      await continuation.tick(); await continuation.tick()
      expect(dispatch).toHaveBeenCalledTimes(scenario.delivery === 'ready' ? 1 : 0)
      if (scenario.failed) expect((await a.projects.get('continuation', row.id))?.value).toMatchObject({ state: 'waiting_user', error: 'source_failed_or_cancelled' })
      else if (scenario.missingFirst) {
        for (let count = 2; count < 20; count++) await continuation.tick()
        expect((await a.projects.get('continuation', row.id))?.value).toMatchObject({ state: 'waiting_user', error: 'original_unavailable', observations: 20 })
      }
    } finally { continuation.close() }
    expect(await library.batches.get(trusted.operationId)).toEqual(batch)
    expect(await a.projects.get('operation', trusted.operationId)).toEqual(durable)
    expect(retry).not.toHaveBeenCalled(); expect(importFile).not.toHaveBeenCalled()
    expect(a.f.dialog.showOpenDialog).toHaveBeenCalledOnce(); expect(a.f.notCalled).not.toHaveBeenCalled(); expect(a.generate).not.toHaveBeenCalled()
    expect(JSON.stringify(collected)).not.toContain(a.f.root)
  })

  it('stops at the native Library batch limit and retains the accepted original until an explicit retry', async () => {
    const a = await fixture(), trusted = a.scope('native-library-batch-limit'), library = a.f.library
    await library.initialize()
    const filePath = join(a.f.root, 'batch-limit-original.txt'); await writeFile(filePath, 'One actual original selected 101 times')
    const sources = Array.from({ length: 101 }, () => ({ name: 'batch-limit-original.txt', filePath }))
    const accepted = await library.batches.start(trusted.operationId, { scope: { kind: 'local' }, folderId: null }, sources)
    await vi.waitFor(async () => expect((await library.batches.get(trusted.operationId)).state).toBe('partial'), { timeout: 15000 })
    const batch = await library.batches.get(trusted.operationId)
    expect(batch.items.filter(item => item.state === 'succeeded')).toHaveLength(100)
    expect(batch.items[100]).toMatchObject({ state: 'not_started', reason: 'batch_limit' })
    const receipt: CreativeToolReceipt = { ...trusted, tool: 'library_import', phase: 'accepted', targets: [], artifacts: [], readVersions: [], warnings: [], nextActions: [], result: accepted }
    await a.projects.commit('batch-limit-saved', {}, [{ kind: 'operation', id: trusted.operationId, projectId: trusted.projectId, expectedRevision: 0, value: { tool: receipt.tool, scope: trusted, phase: 'completed', receipt } }], receipt)
    const retry = vi.spyOn(library.batches, 'retry'), collected = await a.tools.execute('delivery_collect', { sourceOperationId: trusted.operationId }, a.scope('collect-native-library-limit'))
    expect(collected).toMatchObject({ phase: 'completed', execution: 'failed', delivery: 'partial' })
    expect(collected.artifacts).toHaveLength(1)
    expect((collected.result as { proofs: unknown[] }).proofs).toContainEqual(expect.objectContaining({ state: 'unavailable', terminalFailure: true, reason: expect.stringContaining('batch_limit') }))
    expect(await library.batches.get(trusted.operationId)).toEqual(batch)
    expect(retry).not.toHaveBeenCalled(); expect(a.f.notCalled).not.toHaveBeenCalled(); expect(a.generate).not.toHaveBeenCalled()
  }, 20000)

  it('keeps a lost native Library upload acknowledgement unknown and reconciles only the same batch and item without another PUT', async () => {
    const a = await fixture(), trusted = a.scope('native-library-upload-unknown')
    const data = await a.f.data.read(), config: ObjectStorageConfig = { ...data.settings.objectStorage, connectionId: 'simulated-cloud', enabled: true, vendor: 'aliyun-oss', bucket: 'local-simulator', region: 'oss-cn-hangzhou', endpoint: 'https://oss-cn-hangzhou.aliyuncs.com', publicDomain: 'https://local-simulator.invalid', generatePublicUrl: true, accessKeyId: 'local-fixture-only', accessKeySecret: 'local-fixture-only' }
    const remote = new Map<string, { exists: true; size: number; contentHash: string }>()
    const cloud = {
      headObject: vi.fn(async (key: string) => remote.get(key) ?? { exists: false }),
      uploadFile: vi.fn<typeof a.f.library.dependencies.cloud.uploadFile>(async input => { remote.set(input.objectKey!, { exists: true, size: input.size, contentHash: input.contentHash! }); throw new Error('Local simulator lost the original upload response') }),
    }
    const library = new WorkbenchLibraryService({ ...a.f.library.dependencies, listCloudConnections: async () => [config], cloud })
    cleanup.push(() => library.dispose()); Object.assign(a.core, { getWorkbenchLibraryService: () => library })
    await library.initialize()
    const entry = await library.createText({ operationId: 'upload-original-local', title: 'Immutable upload original', content: 'Original bytes before an unknown acknowledgement', format: 'plain', folderId: null })
    const fingerprint = libraryConnectionFingerprint(config)
    await a.f.store.workbench({ type: 'publicUploadConsent', input: { connectionId: config.connectionId!, endpointFingerprint: fingerprint, accept: true } })
    const accepted = await library.batches.start(trusted.operationId, { scope: { kind: 'cloud', connectionId: config.connectionId! }, folderId: null }, [{ entryId: entry.id, name: entry.title }], 'upload', fingerprint)
    await vi.waitFor(async () => expect((await library.batches.get(trusted.operationId)).state).toBe('partial'))
    const batch = await library.batches.get(trusted.operationId)
    expect(batch.items[0]).toMatchObject({ state: 'failed', errorCode: 'import_failed' })
    const children = await a.f.store.workbench({ type: 'listOperations', input: { kinds: ['library_item'], limit: 10 } })
    expect(children).toHaveLength(1); expect(children[0]!.state).toBe('submission_unknown')
    const receipt: CreativeToolReceipt = { ...trusted, tool: 'library_upload', phase: 'accepted', targets: [], artifacts: [], readVersions: [], warnings: [], nextActions: [], result: accepted }
    await a.projects.commit('upload-unknown-saved', {}, [{ kind: 'operation', id: trusted.operationId, projectId: trusted.projectId, expectedRevision: 0, value: { tool: receipt.tool, scope: trusted, phase: 'completed', receipt } }], receipt)
    const durable = await a.projects.get('operation', trusted.operationId), retry = vi.spyOn(library.batches, 'retry')
    for (const operationId of ['collect-upload-unknown-a', 'collect-upload-unknown-b']) {
      const collected = await a.verifier.collect({ scope: a.scope(operationId), sourceOperationId: trusted.operationId })
      expect(collected).toMatchObject({ phase: 'outcome_unknown', execution: 'outcome_unknown', delivery: 'blocked' })
      expect((collected.result as { proofs: unknown[] }).proofs).toContainEqual(expect.objectContaining({ state: 'outcome_unknown' }))
    }
    expect(await library.batches.get(trusted.operationId)).toEqual(batch)
    expect(retry).not.toHaveBeenCalled(); expect(cloud.uploadFile).toHaveBeenCalledOnce(); expect(cloud.headObject).toHaveBeenCalledOnce()
    await a.projects.commit('unknown-upload-continuation-parent', {}, [{ kind: 'operation', id: 'turn-unknown-upload', projectId: trusted.projectId, expectedRevision: 0, value: { phase: 'completed', sessionId: trusted.sessionId, frozenInput: { modelConfigId: 'fixture-only' } } }], null)
    const dispatch = vi.fn(async () => {}), continuation = new CreativeContinuations({ projects: a.projects, observe: (scope, sourceOperationId) => a.verifier.collect({ scope, sourceOperationId }), admit: async () => true, authorizeDispatch: async () => {}, dispatch })
    try {
      const row = await continuation.register(trusted, 'turn-unknown-upload', { sourceOperationId: trusted.operationId, stepId: 'continue-unknown-upload', objective: 'Continue only after the original upload is verified.' })
      await continuation.tick(); await continuation.tick()
      expect((await a.projects.get('continuation', row.id))?.value).toMatchObject({ state: 'reconciliation_required', error: 'source_outcome_unknown' })
      expect(dispatch).not.toHaveBeenCalled(); expect(retry).not.toHaveBeenCalled(); expect(cloud.uploadFile).toHaveBeenCalledOnce()
    } finally { continuation.close() }
    // A human's explicit original-identity retry performs native HEAD recovery.
    await library.batches.retry(trusted.operationId)
    await vi.waitFor(async () => expect((await library.batches.get(trusted.operationId)).state).toBe('completed'))
    const recovered = await library.batches.get(trusted.operationId)
    expect(recovered.items[0]!.id).toBe(batch.items[0]!.id); expect(recovered.items[0]!.entryId).toBe(entry.id)
    expect(await a.verifier.collect({ scope: a.scope('collect-upload-recovered'), sourceOperationId: trusted.operationId })).toMatchObject({ phase: 'completed', execution: 'succeeded', delivery: 'ready' })
    expect(cloud.uploadFile).toHaveBeenCalledOnce(); expect(cloud.headObject).toHaveBeenCalledTimes(2)
    expect(await a.projects.get('operation', trusted.operationId)).toEqual(durable)
    expect(a.f.notCalled).not.toHaveBeenCalled(); expect(a.generate).not.toHaveBeenCalled()
  })

  it('permits a real cancelled unsubmitted upload batch while preserving its managed local source and native batch',async()=>{
    const a=await fixture(),scope=a.scope('cancelled-upload-batch'),library=a.f.library
    const entry=await library.createText({operationId:'upload-local-source',title:'Local source',content:'No cloud connection is used',format:'plain',folderId:null})
    // Actual durable upload batch starts paused: no processor or cloud account
    // is invoked. Native cancellation is authoritative for these unsubmitted items.
    const batch=await library.batches.start(scope.operationId,{scope:{kind:'cloud',connectionId:'local-fixture-only'},folderId:null},[{entryId:entry.id,name:entry.title}],'upload',undefined,true)
    const receipt:CreativeToolReceipt={...scope,tool:'library_upload',phase:'accepted',targets:[],artifacts:[],readVersions:[],warnings:[],nextActions:[],result:batch}
    await a.projects.commit('accepted-paused-upload',{},[{kind:'operation',id:scope.operationId,projectId:scope.projectId,expectedRevision:0,value:{tool:receipt.tool,scope,phase:'completed',receipt}}],receipt)
    expect(await a.verifier.inspectForDeletion(scope.projectId)).toContainEqual(expect.objectContaining({id:scope.operationId}))
    expect((await library.batches.cancel(batch.id)).state).toBe('cancelled')
    const project=await a.projects.requireProject(scope.projectId)
    await a.projects.updateProject({operationId:'trash-cancelled-upload',projectId:project.id,expectedRevision:project.revision,lifecycle:'trashed'})
    const deletion=new CreativeProjectDeletionService({store:a.f.store,inspectNativeAdmissions:id=>a.verifier.inspectForDeletion(id)}),impact=await deletion.impact(project.id)
    expect(impact.canDelete).toBe(true)
    await deletion.delete({operationId:'delete-cancelled-upload',projectId:project.id,expectedProjectRevision:impact.projectRevision,impactFingerprint:impact.impactFingerprint,confirmation:'PERMANENTLY_DELETE_PROJECT'})
    expect((await library.batches.get(batch.id)).state).toBe('cancelled')
    const source=await library.sources.resolveLocal((await library.sources.requireEntry(entry.id)).entry)
    expect('text' in source?source.text:(await lstat(source.filePath)).size).toBeTruthy()
    expect(a.f.notCalled).not.toHaveBeenCalled();expect(a.generate).not.toHaveBeenCalled()
  })

})

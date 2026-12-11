import { unlink } from 'node:fs/promises'
import { createCreativeNativeObjectLocation } from '../CreativeNativeObjectLocation'
import { createCreativeArtifactPresentation } from './CreativeArtifactPresentation'
import { createProductionCreativeDeliveryVerifier } from './createProductionCreativeDeliveryVerifier'
import { createImageComposerActionController } from '../../../renderer/src/views/generation/imageComposerActions'
import { getInitialImageDraft } from '../../../renderer/src/views/generation/imageGenerationModel'
import { projectReadyRuntimeImageProfiles } from '../../../renderer/src/app/AppImageState'
import { parseCreateTask } from '../../images/registerImageIpcValidation'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultProviderConfigurationV5, setChatVideoDraft, type ChatVideoDraft, type VideoToolData } from '@hoodmagic/storage'
import type { WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { canvasImageDefaults } from '../../../shared/nativeTools/canvasDefaults'
import type { ChatResultCanvasReceipt } from '../../../shared/ipc/chatResultCanvasTransfer'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { createLocalAssetUploadService } from '../../assets/LocalAssetUploadService'
import { createMainCoreImageProviderService, lookupImageArtifactInVideoToolData } from '../../bootstrap/MainCoreImageProviderService'
import { activateImageProviderRuntimes } from '../../bootstrap/MainCoreImageRuntimeComposition'
import { createMainCoreModelDiscoveryReadinessResolver } from '../../bootstrap/MainCoreRuntimeSupport'
import { createMainProviderGenerationAdapterRegistry } from '../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from '../../bootstrap/MainProviderModelDiscoveryComposition'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { CredentialStore } from '../../credentials/credentialStore'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ImageArtifactStore } from '../../images/imageArtifactStore'
import { ImageReferenceStagingService } from '../../images/imageReferenceStagingService'
import { ImageTaskCoordinator } from '../../images/imageTaskCoordinator'
import { ImageTaskEventBus } from '../../images/imageTaskEventBus'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../../media/installations/ProviderInstallationService'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog, type ProviderConfigurationV5CatalogStore } from '../../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../../media/registry/ProviderCapabilityRegistry'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { createChatResultCanvasTransferRuntime } from '../../workbench/canvasTransfer/ChatResultCanvasTransferRuntime'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import type { NativeObservationResult } from './NativeMediaObservation'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const out = resolve('../../output/creative-assistant-result-delivery/native-chat-image-chain')

async function fixture(protocol: 'openai' | 'gemini' = 'openai') {
  const f = await templateServiceTestFixture(), directory = f.dataDirectory
  const credentials = new CredentialStore({ filePath: join(directory, 'chat-image-fixture-credentials.json'), safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(`fixture:${value}`), decryptString: value => value.toString().replace(/^fixture:/u, '') } })
  const catalogStore: ProviderConfigurationV5CatalogStore = { read: async () => (await f.data.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(), transact: async mutate => {
    let next: ProviderConfigurationV5Catalog | undefined
    await f.data.transact(async data => { next = await mutate(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()); return { ...data, providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']> } })
    if (!next) throw Error('Catalog transaction did not commit.'); return next
  } }
  const adapters = createMainProviderGenerationAdapterRegistry(), builtIn = createBuiltInProviderCapabilityRegistryInput()
  const registry = createProviderCapabilityRegistry({ ...builtIn, runtimeAdapterRegistry: adapters, runtimeAdapterRegistrations: adapters.list() }), support = createBuiltInModelSupportDescriptors(builtIn.modelPresets)
  const configuration = new MediaConfigurationV5Service({ catalogStore, credentialStore: credentials, registry, modelSupportDescriptors: support, modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(f.data) })
  const submissions: { path: string; body: Record<string, unknown>; hashes: string[] }[] = [], originals: Buffer[] = []
  const providerFetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (!init?.method || init.method === 'GET') return Response.json({ data: [{ id: 'gpt-image-2' }] })
    if (protocol === 'gemini') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      const bytes = await sharp({ create: { width: 32, height: 32, channels: 4, background: '#222222' } }).png().toBuffer()
      originals.push(bytes); submissions.push({ path: new URL(String(url)).pathname, body, hashes: [digest(bytes)] })
      return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: bytes.toString('base64') } }] } }] })
    }
    expect(typeof init.body).toBe('string')
    const body = JSON.parse(init.body as string) as Record<string, unknown>, [width, height] = String(body.size).split('x').map(Number)
    const outputs: { b64_json: string }[] = [], hashes: string[] = []
    for (let index = 0; index < Number(body.n); index++) {
      const bytes = await sharp({ create: { width: width!, height: height!, channels: 4, background: ['#b02451', '#147d64', '#3f56c6'][index]! } }).png().toBuffer()
      originals.push(bytes); hashes.push(digest(bytes)); outputs.push({ b64_json: bytes.toString('base64') })
    }
    submissions.push({ path: new URL(String(url)).pathname, body, hashes })
    return Response.json({ data: outputs })
  })
  const provider = createMainCoreImageProviderService({ dataStore: f.data, credentialStore: credentials, resolveRuntimeBinding: id => configuration.resolveRuntimeBinding(id, 'image'), generationAdapterRegistry: adapters, providerFetch })
  activateImageProviderRuntimes(adapters, 'chat', provider)
  const discovery = createMainProviderModelDiscoveryService({ getDataStore: () => f.data, getMediaConfigurationV5Service: () => configuration, registry, modelSupportRegistry: new ModelSupportRegistry(support), createDefaultCatalog: createDefaultProviderConfigurationV5, providerFetch })
  const installations = new ProviderInstallationService({ mediaConfigurationV5Service: configuration, providerModelDiscoveryService: discovery }), { registryFingerprint } = await installations.listProviderDefinitions()
  const model = await (async () => {
    if (protocol === 'gemini') {
      const profile = await configuration.createProviderProfile({ providerDefinitionId: 'google', name: 'Local Gemini Chat fixture' })
      const connection = await configuration.createProviderConnection({ providerProfileId: profile.id, slotId: 'image-generation', endpointConfig: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta' }, credentialValues: { apiKey: 'fixture-key' } })
      return configuration.createMediaModel({ providerProfileId: profile.id, providerConnectionId: connection.id, adapterId: 'google.gemini-images', modelPresetId: 'preset.google.gemini-3-pro-image-preview.v1' })
    }
    const installation = await installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'official', displayName: 'Local Chat image fixture', url: 'https://api.openai.com/v1', apiKey: 'fixture-key' })
    const preview = await installations.previewProviderModels({ providerInstallationId: installation.id }), selected = preview.items.find(item => item.upstreamModel === 'gpt-image-2')!
    return (await installations.addSelectedProviderModels({ registryFingerprint, providerInstallationId: installation.id, previewToken: preview.previewToken, selectedModelIds: [selected.id] })).models[0]!
  })()
  await installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'image', modelConfigId: model.id })
  const projects = new CreativeProjectService(f.store, f.data), created = await projects.createProject({ operationId: 'chat-image-parent', title: 'B02 independent Chat images', creationMode: 'chat' }) as { projectId: string; sessionId: string }
  const store = new Proxy(f.database as SqliteGenerationRepository, { get(target, key) { if (key === 'close') return async () => {}; const value: unknown = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
  const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow: id => f.repository.getWorkflow(id) })
  const lookup = async (id: string) => lookupImageArtifactInVideoToolData(await f.data.readStrict(), id)
  const staging = new ImageReferenceStagingService({ directory: join(directory, 'image-references'), artifactDirectory: join(directory, 'image-artifacts'), lookupArtifact: lookup, readArtifact: artifact => readFile(artifact.filePath), readTasks: async () => (await f.data.read()).imageTasks })
  const coordinator = new ImageTaskCoordinator({ dataStore: f.data, providerService: provider, stagingService: staging, artifactStore: new ImageArtifactStore({ directory: join(directory, 'image-artifacts') }), eventBus: new ImageTaskEventBus() })
  const localAssets = createLocalAssetUploadService({ dataStore: f.data, readData: () => f.data.readStrict(), localAssetResultsDir: join(directory, 'local-assets'), dialog: { showOpenDialog: f.notCalled }, objectStorageService: {} as never })
  const core = { readVideoToolData: () => f.data.readStrict(), getVideoToolDataDir: () => directory, getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects, getGenerationStorageRuntime: () => ({ writable: true, workbenchStore: f.store }), getMediaConfigurationV5Service: () => configuration, getImageTaskCoordinator: () => coordinator, getImageReferenceStagingService: () => staging, lookupImageArtifact: lookup, getLocalAssetUploadService: () => localAssets } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as MainWorkflowRuntime
  const transfer = createChatResultCanvasTransferRuntime({ core, workflows, publish: vi.fn() }), chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const originalReaders = { core, workflows, projects, chatText, animation: {} as never }
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, getChatResultCanvasTransfer: () => transfer })
  const harness = new CreativeHarnessService({ projects, ports, directory: join(directory, 'creative'), animation: {} as never, extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  const execute = (name: string, input: unknown, operationId: string) => harness.business.execute(name, input, { ...created, operationId })
  const nativeChat = (await execute('project_create_task', { kind: 'chat', title: 'Actual independent image Chat' }, 'b02-create-chat')).result as { workspaceItemId: string }
  const chat = { workspaceItemId: nativeChat.workspaceItemId }
  return { f, projects, created, configuration, originalReaders, model, host, coordinator, transfer, harness, execute, chat, submissions, originals, close: async () => { await harness.close(); await transfer.dispose(); await coordinator.dispose(); await host.dispose(); await f.close({ preserveFiles: true }) } }
}

describe('B02 complete independent Chat image chain using a controlled local provider', () => {
  it('saves the real Chat draft, generates three actual candidates, adopts the second original as native version, then reopens human edits with stable identities', async () => {
    const f = await fixture(), prompt = 'Three local original candidate colors for an independent native Chat.', humanPrompt = '人工续改：保留第二个已采用图片，调整下一次图片构图。'
    let failure: unknown, proof: Record<string, unknown> | undefined
    try {
      expect((await f.f.data.readStrict()).workspaceItems.some(item => item.kind === 'canvas')).toBe(false)
      const draft = (await f.execute('chat_media_draft', f.chat, 'b02-read-draft')).result as { workspaceItemId: string; revision: number; draft: ChatVideoDraft | null }
      expect(draft).toEqual({ ...f.chat, revision: 0, draft: null })
      const catalog = await f.configuration.listRendererGenerationRuntimeCatalog(), defaults = canvasImageDefaults(catalog, f.model.id, 'chat'), binding = await f.configuration.resolveRuntimeBinding(f.model.id, 'image')
      if (!defaults.aspectRatio || !defaults.resolutionTier) throw new Error('native_chat_image_default_parameters_unavailable')
      const nativeDraft: ChatVideoDraft = { videoGenerationMode: 'text_only', modelConfigId: '', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '', composer: { videoPrompt: '', videoReferences: [], imagePrompt: prompt, image: { modelConfigId: f.model.id, providerProfileId: binding.providerProfileId, size: defaults.size, aspectRatio: defaults.aspectRatio, resolutionTier: defaults.resolutionTier, explicitPixels: false, quality: defaults.quality, outputFormat: defaults.outputFormat, count: 3, references: [] } } }
      const saved = (await f.execute('chat_media_save_draft', { ...f.chat, expectedRevision: draft.revision, draft: nativeDraft }, 'b02-save-draft')).result as { revision: number; draft: ChatVideoDraft }
      expect(saved.revision).toBe(1); expect(saved.draft.composer!.imagePrompt).toBe(prompt)
      expect(f.submissions).toHaveLength(0)
      const generated = await f.execute('chat_image_generate', { ...f.chat, request: { prompt: saved.draft.composer!.imagePrompt, count: saved.draft.composer!.image.count } }, 'b02-original-generate')
      const taskId = (generated.result as { taskId: string }).taskId
      await vi.waitFor(async () => expect(['succeeded', 'failed', 'submission_unknown', 'cancelled']).toContain((await f.coordinator.list()).find(item => item.id === taskId)?.status), { timeout: 20000 })
      const task = (await f.coordinator.list()).find(item => item.id === taskId)!
      await mkdir(out, { recursive: true }); await writeFile(join(out, 'actual-chat-task.json'), JSON.stringify({ task, submissions: f.submissions }, null, 2))
      expect(task.status, JSON.stringify(task.error)).toBe('succeeded')
      expect(task.request).toMatchObject({ origin: { kind: 'chat', workspaceItemId: f.chat.workspaceItemId }, modelConfigId: f.model.id, providerProfileId: binding.providerProfileId, upstreamModelSnapshot: 'gpt-image-2', size: defaults.size, quality: defaults.quality, outputFormat: defaults.outputFormat, count: 3, prompt })
      expect((await f.f.data.readStrict()).workspaceItems.some(item => item.kind === 'canvas')).toBe(false)
      expect(f.submissions).toHaveLength(1); expect(f.submissions[0]).toMatchObject({ path: '/v1/images/generations', body: { model: 'gpt-image-2', prompt, n: 3, size: defaults.size } })
      const currentData = await f.f.data.readStrict(), artifacts = currentData.imageArtifacts.filter(item => item.taskId === taskId)
      expect(artifacts).toHaveLength(3); expect(task.result!.artifactIds).toEqual(artifacts.map(item => item.id))
      expect(new Set(artifacts.map(item => item.contentHash)).size).toBe(3)
      for (const [index, artifact] of artifacts.entries()) {
        expect(artifact.contentHash).toBe(f.submissions[0]!.hashes[index]); expect(digest(await readFile(artifact.filePath))).toBe(artifact.contentHash)
        await writeFile(join(out, `candidate-${index + 1}-original.png`), await readFile(artifact.filePath))
      }
      const chosen = artifacts[1]!, observed = (await f.execute('native_observe', { source: { kind: 'image_task', id: taskId, parentId: f.chat.workspaceItemId }, artifactId: chosen.id, expectedContentHash: chosen.contentHash, method: 'original' }, 'b02-read-selected-original')).result as NativeObservationResult
      expect(observed.media).toHaveLength(1); expect(digest(Buffer.from(observed.media[0]!.data, 'base64'))).toBe(chosen.contentHash)
      expect(observed.media[0]).toMatchObject({ sourceRef: { kind: 'image_task', id: taskId, parentId: f.chat.workspaceItemId }, contentHash: chosen.contentHash, method: 'original_image' })
      const canvas = (await f.execute('project_create_task', { kind: 'canvas', title: 'Selected exact Chat original' }, 'b02-create-adoption-target')).result as { workflowId: string; workspaceItemId: string }
      const adoptInput = { source: { kind: 'image_artifact', workspaceItemId: f.chat.workspaceItemId, taskId, artifactId: chosen.id }, target: { kind: 'existing', workspaceItemId: canvas.workspaceItemId, expectedGraphRevision: 0 } }
      const adopted = await f.execute('chat_result_to_canvas', adoptInput, 'b02-adopt-second-original'), receipt = adopted.result as ChatResultCanvasReceipt
      expect(adopted.phase).toBe('completed'); expect(receipt).toMatchObject({ state: 'published', targetWorkspaceItemId: canvas.workspaceItemId, workflowId: canvas.workflowId, graphRevision: 1 })
      const workflow = await f.f.repository.getWorkflow(receipt.workflowId), node = workflow.nodes.find(item => item.id === receipt.nodeId) as WorkflowImageGenerationNode
      expect(workflow.nodes).toHaveLength(1); expect(node).toMatchObject({ type: 'image_generation', data: { prompt, modelConfigId: f.model.id, functionMode: 'generate' } })
      const run = await f.host.queries.requireRun(receipt.runId), imported = (await f.host.queries.getArtifacts(receipt.runId)).find(item => item.id === receipt.artifactId)!, selection = await f.host.queries.getSelection(receipt.workflowId, receipt.nodeId)
      expect(run.status).toBe('succeeded'); expect(run.inputSnapshot.prompt).toBe(prompt)
      expect(imported).toMatchObject({ availability: 'available', mediaKind: 'image', contentIdentity: `sha256:${chosen.contentHash}` })
      expect(selection).toMatchObject({ runId: receipt.runId, artifactId: receipt.artifactId, availability: 'available' })
      expect(imported.locator.kind).toBe('controlled_local')
      const locator = parseManagedContentLocator(imported.locator.kind === 'controlled_local' ? imported.locator.url : '')
      expect(locator).toBeDefined()
      const original = await f.f.library.managed.resolve(locator!.id)
      expect(digest(await readFile(original.filePath))).toBe(chosen.contentHash)
      expect(await f.execute('chat_result_to_canvas', adoptInput, 'b02-adopt-second-original')).toEqual(adopted)
      expect(f.submissions).toHaveLength(1); expect((await f.f.repository.getWorkflow(receipt.workflowId)).nodes).toHaveLength(1)
      // Human continuation uses the ordinary native JSON draft and Canvas
      // command services. The original task/request/history remain immutable.
      await f.f.data.transact(data => setChatVideoDraft(data, f.chat.workspaceItemId, { ...saved.draft, composer: { ...saved.draft.composer!, imagePrompt: humanPrompt } }))
      const human = await f.f.repository.applyCanvasCommand({ commandId: 'b02-native-human-edit', workflowId: receipt.workflowId, expectedGraphRevision: workflow.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...node, data: { ...node.data, prompt: humanPrompt } }] }] })
      const reopenedData = await new VideoToolDataStore(join(f.f.dataDirectory, 'data.json')).readStrict(), reopenedChat = reopenedData.workspaceItems.find(item => item.id === f.chat.workspaceItemId)
      expect(reopenedChat).toMatchObject({ kind: 'chat', videoDraftRevision: 2, videoDraft: { composer: { imagePrompt: humanPrompt } } })
      expect(reopenedData.imageTasks.find(item => item.id === taskId)).toEqual(task)
      expect(reopenedData.imageArtifacts.filter(item => item.taskId === taskId)).toEqual(artifacts)
      const reopened = await new WorkflowRepository({ dataDirectory: f.f.dataDirectory, assertProjectExists: id => f.f.data.assertExistingWorkflowOwner(id) }).getWorkflow(receipt.workflowId)
      expect(reopened.revision).toBe(human.graphRevision); expect(reopened.nodes.find(item => item.id === receipt.nodeId)).toMatchObject({ type: 'image_generation', data: { prompt: humanPrompt } })
      const reopenedStore = new SqliteGenerationRepository(f.f.databasePath)
      try {
        const projection = await reopenedStore.readAtomicProjection(receipt.workflowId)
        expect(projection.runs.find(item => item.id === receipt.runId)).toMatchObject({ status: 'succeeded', inputSnapshot: { prompt } })
        expect(projection.artifacts.find(item => item.id === receipt.artifactId)).toMatchObject({ contentIdentity: `sha256:${chosen.contentHash}` })
        expect(projection.selections.find(item => item.nodeId === receipt.nodeId)).toEqual(selection)
      } finally { await reopenedStore.close() }
      const readback = await f.execute('chat_image_read', { ...f.chat, taskId }, 'b02-read-original-task')
      expect(readback.result).toMatchObject({ workspaceItemId: f.chat.workspaceItemId, taskId, state: 'succeeded' })
      expect(await f.harness.gates.list(f.created.projectId)).toEqual([]); expect(f.f.notCalled).not.toHaveBeenCalled()
      proof = { status: 'Passed', boundary: 'Actual V5 supplier selection/credential/default/model discovery, production OpenAI adapter serialization, ImageTaskCoordinator, actual Chat JSON draft, Main ports/Harness journal, native source resolver/transfer/CAS, managed originals, GenerationRuntimeHost version/selection, SQLite and disk reopening. Sole external media fetch returns three generated local PNG originals. No autonomous planning model, paid media supplier, cloud upload, production Electron or packaged UI.', profileDirectory: f.f.root, ...f.created, ...f.chat, modelConfigId: f.model.id, nativeDefaults: defaults, draft, saved, generated, task, candidateArtifacts: artifacts, selectedOutputIndex: chosen.outputIndex, selectedOriginalHash: chosen.contentHash, observedOriginalHash: digest(Buffer.from(observed.media[0]!.data, 'base64')), importedOriginalHash: digest(await readFile(original.filePath)), adopted, run, imported, selection, humanGraphRevision: human.graphRevision, reopenedChat, reopened, submissions: f.submissions, model: 'Unrun', realMediaSupplier: 'Unrun', productionMain: 'Unrun', packagedUi: 'Unrun' }
      await writeFile(join(out, 'B02-complete-native-chat-image-proof.json'), JSON.stringify(proof, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      if (failure) { await mkdir(out, { recursive: true }); await writeFile(join(out, `failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', profileDirectory: f.f.root, error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, submissions: f.submissions, data: await f.f.data.readStrict(), operations: await f.projects.list('operation', f.created.projectId) }, null, 2)) }
      await f.close()
    }
  }, 60000)
})


it('uses the same V5 Gemini Chat parameters and wire body through manual and assistant submissions', async () => {
  const f = await fixture('gemini')
  try {
    const catalog = await f.configuration.listRendererGenerationRuntimeCatalog()
    const providerProfiles = projectReadyRuntimeImageProfiles(catalog)
    const model = providerProfiles.flatMap(profile => profile.models).find(model => model.id === f.model.id)!
    expect(model).toMatchObject({ supportedQualities: [], supportedFormats: [], capabilities: { textToImage: true } })
    const selection = model.sizeSelections!.find(option => option.available && option.aspectRatio === '1:1' && option.resolutionTier === '2k')!
    const parameterSelection = { aspectRatio: selection.aspectRatio, resolutionTier: selection.resolutionTier }
    const prompt = 'Black Shiba Inu avatar, expressive eyes, centered silhouette, room to crop.'
    const manual = createImageComposerActionController({ createImageTask: request => f.coordinator.create(parseCreateTask([request])), stageArtifactReference: vi.fn(), releaseReferences: vi.fn(), getMaxReferenceImages: () => 1, onReferencesChange: vi.fn(), onPromptChange: vi.fn(), onTaskCreated: vi.fn(), onSubmittingChange: vi.fn() })
    const submitted = await manual.submit({ workspaceItemId: f.chat.workspaceItemId, state: { ...getInitialImageDraft(providerProfiles, f.model.id), prompt, size: selection.size!, parameterSelection, providerProfiles, referenceImages: [] } })
    expect(submitted?.ok).toBe(true)
    await vi.waitFor(() => expect(f.submissions).toHaveLength(1))
    const assistant = await f.execute('chat_image_generate', { ...f.chat, request: { prompt, parameterSelection } }, 'optional-menus-assistant')
    expect(assistant.result).toMatchObject({ state: 'queued' })
    const result = assistant.result as { taskId: string }
    await vi.waitFor(async () => expect((await f.coordinator.list()).find(task => task.id === result.taskId)).toMatchObject({ status: 'succeeded' }), { timeout: 5000 })
    expect(f.submissions).toHaveLength(2)
    expect(f.submissions[0]).toEqual(f.submissions[1])
    const body = f.submissions[1]!.body
    expect(body).toMatchObject({ generationConfig: { imageConfig: { aspectRatio: '1:1', imageSize: '2K' } } })
    expect(JSON.stringify(body)).not.toMatch(/"(?:quality|output_format|outputFormat)"/u)
    for (const [request, path] of [[{ size: '999x999' }, 'size'], [{ count: model.maxOutputCount + 1 }, 'count']] as const) {
      await expect(f.execute('chat_image_generate', { ...f.chat, request: { prompt, ...request } }, `optional-menus-invalid-${path}`)).rejects.toMatchObject({ outcome: 'not_executed', diagnostics: [{ path: `$.request.${path}` }] })
    }
    await expect(f.execute('chat_image_generate', { ...f.chat, request: { prompt, referenceImages: [{ source: 'staged_file', referenceId: 'expired-fixture-reference' }] } }, 'missing-required-reference')).rejects.toMatchObject({ outcome: 'not_executed', diagnostics: [{ path: '$.request.referenceImages', effect: 'none' }] })
    await expect(f.execute('chat_image_generate', { ...f.chat, request: { prompt, modelConfigId: 'unavailable-fixture-model' } }, 'missing-binding')).rejects.toMatchObject({ outcome: 'not_executed', diagnostics: [{ path: '$.request.modelConfigId', effect: 'none' }] })
    expect(f.submissions).toHaveLength(2)
    const nativeTask = (await f.coordinator.list()).find(task => task.id === result.taskId)
    const original = (await f.f.data.readStrict()).imageArtifacts.find(artifact => artifact.taskId === result.taskId)!
    expect(digest(await readFile(original.filePath))).toBe(f.submissions[1]!.hashes[0])
    await mkdir(out, { recursive: true })
    await writeFile(join(out, 'v5-gemini-parity.json'), JSON.stringify({ status: 'Passed', manualAndAssistantBody: body, calls: f.submissions.length, taskId: nativeTask?.id, chatId: f.chat.workspaceItemId, originalSha256: original.contentHash, rejectedSubmissions: 0 }, null, 2))
    await writeFile(join(out, 'v5-gemini-original.png'), await readFile(original.filePath))
  } finally { await f.close() }
}, 30000)


it('keeps readable originals in exact Chat and formal candidate order when a stored original disappears', async () => {
  const f = await fixture()
  try {
    const source = await f.execute('chat_image_generate', { ...f.chat, request: { prompt: 'Three test originals', count: 3 } }, 'three-chat-originals')
    const taskId = (source.result as { taskId: string }).taskId
    const ref = { kind: 'image_task' as const, id: taskId, parentId: f.chat.workspaceItemId }
    const present = createCreativeArtifactPresentation(f.originalReaders)
    const verify = createProductionCreativeDeliveryVerifier(f.originalReaders)
    const collect = (suffix: string) => verify.collect({ sourceOperationId: source.operationId, scope: { ...f.created, operationId: `collect-${suffix}` } })
    const locate = createCreativeNativeObjectLocation(f.originalReaders)
    await vi.waitFor(async () => expect((await f.coordinator.list()).find(task => task.id === taskId)?.status).toBe('succeeded'), { timeout: 5000 })
    const data = await f.f.data.readStrict()
    const candidates = data.imageArtifacts.filter(artifact => artifact.taskId === taskId).sort((a, b) => a.outputIndex - b.outputIndex)
    // Persisted list order is not the candidate index. Reversing the fixture
    // list cannot affect the visible order or the verifier's binding.
    await f.f.data.transact(value => ({ ...value, imageTasks: value.imageTasks.map(task => task.id === taskId && task.result ? { ...task, result: { ...task.result, artifactIds: [...task.result.artifactIds].reverse() } } : task) }))
    const view = async () => (await present(f.created.projectId, [ref]))[0]
    const expected = candidates.map(({ id, outputIndex }) => ({ id, outputIndex, mediaUrl: `hoodmagic-image://artifact/${encodeURIComponent(id)}` }))
    expect(await view()).toMatchObject({ state: 'available', imageDelivery: { requestedCount: 3, originals: expected } })
    expect(await collect('all')).toMatchObject({ delivery: 'ready', result: { proofs: [{ originals: candidates.map(({ id }) => ({ id })) }] } })
    const request = { type: 'locateObject' as const, projectId: f.created.projectId, objectKind: ref.kind, objectId: ref.id, parentId: ref.parentId }
    expect(await locate(request)).toMatchObject({ kind: 'task', id: ref.parentId, targetId: taskId, media: 'image' })
    await expect(locate({ ...request, revision: 7 })).rejects.toMatchObject({ detail: { code: 'creative_object_version_missing' } })
    const lost = candidates[0]!
    await unlink(lost.filePath)
    const partial = await view()
    expect(partial).toMatchObject({ state: 'available', imageDelivery: { requestedCount: 3, originals: expected.slice(1) } })
    const collected = await collect('missing-first')
    expect(collected).toMatchObject({ phase: 'waiting', delivery: 'pending', result: { proofs: [{ originals: candidates.slice(1).map(({ id }) => ({ id })) }, { state: 'unavailable' }] } })
    expect(JSON.stringify(partial)).not.toContain(lost.id)
    for (const candidate of candidates.slice(1)) await unlink(candidate.filePath)
    expect(await view()).toMatchObject({ state: 'unavailable', reasonCode: 'original_missing', imageDelivery: { requestedCount: 3, originals: [] } })
    expect((await view())?.mediaUrl).toBeUndefined()
    expect(f.submissions).toHaveLength(1)
    await mkdir(out, { recursive: true })
    await writeFile(join(out, 'partial-chat-originals.json'), JSON.stringify({ status: 'Passed', taskId, chatId: ref.parentId, submissions: f.submissions.length, partial, proof: collected.result }, null, 2))
  } finally { await f.close() }
}, 15000)

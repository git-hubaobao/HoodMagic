import { createProductionCreativeDeliveryVerifier } from './createProductionCreativeDeliveryVerifier'
/** Shared production Main/native media fixture. Only provider HTTP and media downloads return local deterministic content; no model planning or paid calls. */
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { createDefaultProviderConfigurationV5, type VideoToolData } from '@hoodmagic/storage'
import { expect, vi } from 'vitest'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createMainCoreModelDiscoveryReadinessResolver } from '../../bootstrap/MainCoreRuntimeSupport'
import { createMainProviderGenerationAdapterRegistry } from '../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from '../../bootstrap/MainProviderModelDiscoveryComposition'
import { createMainWorkflowTextGenerationRuntime } from '../../bootstrap/MainWorkflowTextGenerationRuntime'
import { createMainVideoGenerationRuntimeComposition } from '../../bootstrap/MainVideoGenerationRuntimeComposition'
import { createRoutedVideoTaskService } from '../../bootstrap/RoutedVideoTaskService'
import { CredentialStore } from '../../credentials/credentialStore'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { resolveGenerationCatalogCapability } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import type { CanvasAssetAdoptionService } from '../../features/generation/canvas/CanvasAssetAdoptionService'
import { CanvasGenerationBindingResolver } from '../../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../../features/generation/canvas/CanvasGenerationPreflightService'
import { createCanvasGenerationOwnerResolver } from '../../features/generation/canvas/CanvasGenerationOwnerResolver'
import { AudioArtifactStore } from '../../features/generation/audio/AudioArtifactStore'
import { AudioGenerationRuntime } from '../../features/generation/audio/AudioGenerationRuntime'
import { audioAdapterModelFromRuntimeBinding } from '../../features/generation/audio/AudioProviderAdapter'
import { createAudioReferenceResolver } from '../../features/generation/audio/AudioReferenceResolver'
import { registerAudioGenerationRuntime } from '../../features/generation/audio/registerAudioGenerationRuntime'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../../media/installations/ProviderInstallationService'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog, type ProviderConfigurationV5CatalogStore } from '../../media/mediaConfigurationV5Service'
import { resolveVideoGenerationConfig } from '../../videoGenerationConfig'
import { MediaProviderAdmissionCoordinator } from '../../media/mediaProviderAdmission'
import { createBuiltInProviderCapabilityRegistryInput } from '../../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../../media/registry/ProviderCapabilityRegistry'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { ChatAudioInvocationFactory } from '../../workbench/chatAudio/ChatAudioInvocationFactory'
import { ChatAudioOutputService } from '../../workbench/chatAudio/ChatAudioOutputService'
import { ChatAudioService } from '../../workbench/chatAudio/ChatAudioService'
import { createChatResultCanvasTransferRuntime } from '../../workbench/canvasTransfer/ChatResultCanvasTransferRuntime'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { VideoTaskCoordinator } from '../../videoTaskCoordinator'
import { TaskEventBus } from '../../taskEventBus'
import { VideoResultStore } from '../../videos/videoResultStore'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const digest = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
const ffmpeg = createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe')
export const audioTone = (ordinal: number) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `sine=frequency=${440 + ordinal * 110}:duration=0.5`, '-c:a', 'libmp3lame', '-f', 'mp3', 'pipe:1'], { windowsHide: true, maxBuffer: 2 * 1024 * 1024 })
const videoColor = (ordinal: number) => {
  const temporary = resolve('../../tmp/native-text-video-audio-media'); mkdirSync(temporary, { recursive: true })
  const path = join(temporary, `${ordinal}-${randomUUID()}.mp4`)
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=${['red', 'green', 'blue', 'yellow'][ordinal % 4]}:s=1280x720:r=24:d=1`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path], { windowsHide: true, maxBuffer: 8 * 1024 * 1024 })
  return readFileSync(path)
}

/** Real V5, Main adapter, native scheduler/SQLite, graph, document guard and CAS.
 * Only the HTTP boundary is deterministic local transport; no business port is replaced. */
export async function createNativeTextVideoAudioChainFixture() {
  const f = await templateServiceTestFixture(), directory = f.dataDirectory
  const credentials = new CredentialStore({ filePath: join(directory, 'native-media-fixture-credentials.json'), safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(`fixture:${value}`), decryptString: value => value.toString().replace(/^fixture:/u, '') } })
  const catalogStore: ProviderConfigurationV5CatalogStore = { read: async () => (await f.data.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(), transact: async mutate => {
    let next: ProviderConfigurationV5Catalog | undefined
    await f.data.transact(async data => { next = await mutate(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()); return { ...data, providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']> } })
    if (!next) throw Error('Catalog transaction did not commit.'); return next
  } }
  const adapters = createMainProviderGenerationAdapterRegistry(), builtIn = createBuiltInProviderCapabilityRegistryInput()
  const registry = createProviderCapabilityRegistry({ ...builtIn, runtimeAdapterRegistry: adapters, runtimeAdapterRegistrations: adapters.list() }), support = createBuiltInModelSupportDescriptors(builtIn.modelPresets)
  const configuration = new MediaConfigurationV5Service({ catalogStore, credentialStore: credentials, registry, modelSupportDescriptors: support, modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(f.data) })
  const submissions: { path: string; body: Record<string, unknown>; output: string }[] = []
  const audioSubmissions: { path: string; body: Record<string, unknown>; hash?: string; stopped?: boolean }[] = []
  const audioOriginals: Buffer[] = []
  const videoRequests: { method: string; path: string; body?: Record<string, unknown> }[] = [], videoTasks = new Map<string, { body: Record<string, unknown>; ordinal: number; status: 'succeeded' | 'queued' | 'cancelled' }>(), videoOriginals: Buffer[] = []
  const videoDownloads: { taskId: string; hash: string; blocked: boolean }[] = [], videoTransport = { blockDownloads: false }
  const providerFetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    const path = new URL(String(url)).pathname
    if (path.startsWith('/api/v3/contents/generations/tasks')) {
      const method = init?.method ?? 'GET'
      if (method === 'POST') {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>, id = `native_local_video_${videoTasks.size + 1}`, ordinal = videoTasks.size
        expect(body).toMatchObject({ model: 'doubao-seedance-2-0-260128', content: expect.any(Array) })
        videoRequests.push({ method, path, body }); videoTasks.set(id, { body, ordinal, status: JSON.stringify(body).includes('保持排队供取消') ? 'queued' : 'succeeded' })
        return Response.json({ id })
      }
      videoRequests.push({ method, path })
      const id = path.split('/').at(-1)!, task = videoTasks.get(id)
      if (!task) return Response.json({ error: 'unknown fixture task' }, { status: 404 })
      if (method === 'DELETE') { task.status = 'cancelled'; return Response.json({}) }
      return Response.json({ id, model: 'doubao-seedance-2-0-260128', status: task.status, ...(task.status === 'succeeded' ? { content: { video_url: `https://native-media.example.test/${id}.mp4` } } : {}) })
    }
    if (!init?.method || init.method === 'GET') return Response.json({ data: [{ id: 'gpt-6-astra' }] })
    if (path === '/v1/t2a_v2') {
      expect(typeof init.body).toBe('string')
      const body = JSON.parse(init.body as string) as Record<string, unknown>
      expect(body).toMatchObject({ model: 'speech-2.8-hd', stream: false, output_format: 'hex', audio_setting: { format: 'mp3' } })
      const admission: typeof audioSubmissions[number] = { path, body }; audioSubmissions.push(admission)
      if (String(body.text).includes('停止本地等待')) return new Promise<Response>((_resolve, reject) => {
        const abort = () => { admission.stopped = true; reject(new DOMException('Test local waiting stopped.', 'AbortError')) }
        if (init.signal?.aborted) abort(); else init.signal?.addEventListener('abort', abort, { once: true })
      })
      const bytes = audioTone(audioOriginals.length); audioOriginals.push(bytes); admission.hash = digest(bytes)
      return Response.json({ base_resp: { status_code: 0 }, data: { status: 2, audio: bytes.toString('hex') }, extra_info: { usage_characters: String(body.text).length, audio_length: 500 } })
    }
    expect(path).toBe('/v1/responses'); expect(typeof init.body).toBe('string')
    const body = JSON.parse(init.body as string) as Record<string, unknown>
    const output = submissions.length === 0 ? '第一版：黄昏的纸船驶入安静港湾。' : '人工保留：纸船的名字叫归航。\n续写：灯塔亮起，港口迎来新的旅程。'
    submissions.push({ path, body, output })
    return Response.json({ id: `fixture-text-${submissions.length}`, model: 'gpt-6-astra', status: 'completed', output: [{ type: 'message', status: 'completed', role: 'assistant', content: [{ type: 'output_text', text: output }] }], usage: { input_tokens: 16, output_tokens: 24, total_tokens: 40 } })
  })
  const http = new FetchProviderHttpClient({ fetch: providerFetch })
  const projects = new CreativeProjectService(f.store, f.data), created = await projects.createProject({ operationId: 'native-text-media-parent', title: 'Native text and media integration', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const store = new Proxy(f.database as SqliteGenerationRepository, { get(target, key) { if (key === 'close') return async () => {}; const value: unknown = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
  const getWorkflow = (id: string) => f.repository.getWorkflow(id)
  const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow, getRuntimeCatalog: () => configuration.listRuntimeCatalog(), resolveCanvasOwner: createCanvasGenerationOwnerResolver(async () => (await f.data.readStrict()).workspaceItems), reconcileDelayMs: 0 })
  const videoDirectory = join(directory, 'generated-results', 'videos')
  const videoResultStore = new VideoResultStore({ directory: videoDirectory, lookup: async () => [{ address: '8.8.8.8', family: 4 }], fetchImpl: async url => {
    const target = new URL(url); expect(target.origin).toBe('https://native-media.example.test')
    const taskId = target.pathname.slice(1).replace(/\.mp4$/u, ''), task = videoTasks.get(taskId)
    if (!task) return new Response('Fixture original missing.', { status: 404 })
    const bytes = videoOriginals[task.ordinal] ??= videoColor(task.ordinal)
    videoDownloads.push({ taskId, hash: digest(bytes), blocked: videoTransport.blockDownloads })
    return videoTransport.blockDownloads ? new Response('Deliberate local transport failure after provider success.', { status: 503 }) : new Response(new Uint8Array(bytes), { headers: { 'content-type': 'video/mp4', 'content-length': String(bytes.length) } })
  } })
  const videoCoordinator = new VideoTaskCoordinator({ dataStore: f.data, eventBus: new TaskEventBus(), createProviderService: provider => createRoutedVideoTaskService(provider, { httpClient: http, routingDirectory: join(videoDirectory, '.task-routes') }), resolveVideoGenerationConfig: id => resolveVideoGenerationConfig(id, { directTaskRuntime: true, resolveRuntimeBinding: async (modelId, kind) => { const binding = await configuration.resolveRuntimeBinding(modelId, kind); adapters.assertRuntimeBinding(binding, 'chat'); return binding } }), providerAdmission: new MediaProviderAdmissionCoordinator(), videoResultStore, defaultDownloadDirectory: videoDirectory, localSaveRetryDelaysMs: [] })
  const video = createMainVideoGenerationRuntimeComposition({ getHost: () => host, getWorkflow, readVideoToolData: () => f.data.readStrict(), getGenerationStorageRuntime: () => ({ store, writable: true, workbenchStore: f.store }) as never, getMediaConfigurationV5Service: () => configuration, generationAdapterRegistry: adapters, providerHttpClient: http, getGeneratedVideoResultsDir: () => videoDirectory, getLocalAssetResultsDir: () => join(directory, 'local-assets'), getVideoResultStore: () => videoResultStore, objectStorageService: { headObject: f.notCalled, uploadFile: f.notCalled } as never })
  video.registerRuntime()
  const videoRegistration = adapters.get('volcengine.seedance', 1)!
  adapters.activateRuntime(videoRegistration.runtimeRegistrationKey, { surface: 'canvas', runtime: video.getRuntime() }); adapters.activateRuntime(videoRegistration.runtimeRegistrationKey, { surface: 'chat', runtime: videoCoordinator })
  const audioArtifacts = new AudioArtifactStore(join(directory, 'generated-results', 'audio'), directory)
  const resolveAudioReferences = createAudioReferenceResolver({ audioArtifactStore: audioArtifacts, resolveLocalAsset: async id => {
    const asset = (await f.data.readStrict()).assetCache.items.find(item => item.id === id && item.libraryKind === 'local')
    return asset?.localFilePath && asset.assetType === 'Audio' ? { mediaKind: 'audio', filePath: asset.localFilePath, ...(asset.mimeType ? { mimeType: asset.mimeType } : {}), ...(asset.contentHash ? { contentHash: asset.contentHash } : {}) } : undefined
  }, resolveGenerationArtifact: async target => (await host.queries.getArtifacts(target.runId)).find(item => item.id === target.artifactId), resolveWorkbenchContent: async id => { const value = await f.library.managed.resolve(id); return { mediaKind: 'audio', filePath: value.filePath, mimeType: value.content.mimeType, contentHash: value.content.sha256, sizeBytes: value.content.sizeBytes } } })
  const resolveAudioBinding = (id: string) => configuration.resolveRuntimeBinding(id, 'audio')
  const audio = new AudioGenerationRuntime({ host, getWorkflow, resolveModel: async id => audioAdapterModelFromRuntimeBinding(await resolveAudioBinding(id)) })
  const chatAudio = new ChatAudioService({ store: f.store, host, factory: new ChatAudioInvocationFactory({ getLibrary: () => f.library, resolveBinding: async id => { const binding = await resolveAudioBinding(id); adapters.assertRuntimeBinding(binding, 'chat'); return binding }, validateReferences: resolveAudioReferences }), chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat'), listModelIdentities: async () => ((await f.data.readStrict()).providerConfigurationV5?.mediaModelConfigs ?? []).filter(item => item.enabled && item.mediaKind === 'audio').map(item => ({ id: item.id, name: item.label || item.upstreamModel })), enabled: () => true })
  registerAudioGenerationRuntime({ host, httpClient: http, artifactStore: audioArtifacts, resolveRuntimeBinding: resolveAudioBinding, resolveReferences: resolveAudioReferences, assertRunAvailable: async run => { if (run.owner?.kind === 'chat') return chatAudio.owners.assertRunAvailable(run); const graph = await getWorkflow(run.workflowId); if (!graph.nodes.some(node => node.id === run.nodeId && node.type === 'audio_generation')) throw Error('Native Canvas audio owner missing.') } })
  const audioRegistration = adapters.get('minimax.speech', 1)!
  adapters.activateRuntime(audioRegistration.runtimeRegistrationKey, { surface: 'canvas', runtime: audio }); adapters.activateRuntime(audioRegistration.runtimeRegistrationKey, { surface: 'chat', runtime: chatAudio })
  const chatAudioOutput = new ChatAudioOutputService({ dataDirectory: directory, store: f.store, audio: chatAudio, artifacts: audioArtifacts, library: () => f.library, readData: () => f.data.readStrict(), transactData: update => f.data.transact(update), getCanvas: async id => { const task = (await f.data.readStrict()).workspaceItems.find(item => item.id === id && item.kind === 'canvas'); if (!task || task.kind !== 'canvas') throw Error('Explicit Canvas target missing.'); return f.repository.getPrimaryWorkflow(task.workflowOwnerId) }, applyCommand: command => f.repository.applyCanvasCommand(command), dialog: { showSaveDialog: f.notCalled } })
  const core = { readVideoToolData: () => f.data.readStrict(), getVideoToolDataDir: () => directory, getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects, getGenerationStorageRuntime: () => ({ writable: true, workbenchStore: f.store, store }), getVideoTaskCoordinator: () => videoCoordinator, resolveVideoGenerationArtifact: video.resolveArtifact, getChatAudioService: () => chatAudio, getChatAudioOutputService: () => chatAudioOutput, getAudioSharedExecutionServices: () => ({ artifactStore: audioArtifacts }), getMediaConfigurationV5Service: () => configuration, getProviderGenerationAdapterRegistry: () => adapters, getTextProviderHttpClient: () => ({ request: http.request.bind(http) }), getCanvasExecutionWorkflow: getWorkflow, getWorkflowWithModelConfigMigration: getWorkflow } as unknown as MainCoreRuntime
  const text = createMainWorkflowTextGenerationRuntime({ core, getGenerationRuntimeHost: () => host, getWorkflowRepository: () => f.repository })
  const discovery = createMainProviderModelDiscoveryService({ getDataStore: () => f.data, getMediaConfigurationV5Service: () => configuration, registry, modelSupportRegistry: new ModelSupportRegistry(support), createDefaultCatalog: createDefaultProviderConfigurationV5, providerFetch })
  const installations = new ProviderInstallationService({ mediaConfigurationV5Service: configuration, providerModelDiscoveryService: discovery }), { registryFingerprint } = await installations.listProviderDefinitions()
  const installation = await installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'official', displayName: 'Local native text fixture', url: 'https://api.openai.com/v1', apiKey: 'fixture-only-key', endpointValues: { textProtocol: 'responses' } })
  const preview = await installations.previewProviderModels({ providerInstallationId: installation.id }), candidate = preview.items.find(item => item.upstreamModel === 'gpt-6-astra')
  if (!candidate) throw new Error('Fixture native model was not discovered.')
  const model = (await installations.addSelectedProviderModels({ registryFingerprint, providerInstallationId: installation.id, previewToken: preview.previewToken, selectedModelIds: [candidate.id] })).models[0]!
  await installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'text', modelConfigId: model.id })
  const audioInstallation = await installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'minimax', connectionKind: 'official', connectionScope: 'minimax.speech', url: 'https://api.minimax.cn/v1', apiKey: 'test-fixture-only-audio-key' })
  const audioModel = await installations.addManagedModel({ registryFingerprint, providerInstallationId: audioInstallation.id, upstreamModel: 'speech-2.8-hd' })
  await installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'audio', audioIntent: 'speech', modelConfigId: audioModel.id })
  const videoInstallation = await installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official', connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'test-fixture-only-video-key' })
  const videoModel = await installations.addManagedModel({ registryFingerprint, providerInstallationId: videoInstallation.id, upstreamModel: 'doubao-seedance-2-0-260128' })
  await installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'video', modelConfigId: videoModel.id })
  const application = new CanvasGenerationApplicationService({ generationHost: host, textRuntime: text, preflight: new CanvasGenerationPreflightService({ getWorkflow, bindings: new CanvasGenerationBindingResolver({ queries: host.queries }), resolveCatalogCapability: async node => resolveGenerationCatalogCapability(node, await configuration.listRuntimeCatalog()) }) })
  text.registerCanvasStart(input => application.start({ commandId: input.commandId, workflowId: input.workflowId, nodeId: input.nodeId, expectedWorkflowRevision: input.expectedNodeRevision }))
  audio.registerCanvasStart(input => application.start(input))
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as MainWorkflowRuntime
  const transfer = createChatResultCanvasTransferRuntime({ core, workflows, publish: vi.fn() })
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, canvas: { application, assetAdoption: {} as CanvasAssetAdoptionService } })
  const deliveryVerifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as never })
  const harness = new CreativeHarnessService({ projects, ports, deliveryVerifier, directory: join(directory, 'creative'), animation: {} as never, extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  const execute = (name: string, input: unknown, operationId: string) => harness.business.execute(name, input, { ...created, operationId })
  const canvas = (await execute('project_create_task', { kind: 'canvas', title: 'B04 editable native text' }, 'b04-create-canvas')).result as { workflowId: string; workspaceItemId: string }
  return { f, created, projects, ports, workflows, chatText, application, providerFetch, configuration, model, audioModel, videoModel, video, videoCoordinator, videoRequests, videoOriginals, videoDownloads, videoTransport, host, core, text, audio, audioArtifacts, chatAudio, chatAudioOutput, transfer, execute, harness, canvas, submissions, audioSubmissions, audioOriginals, getWorkflow, close: async () => { await harness.close(); await transfer.dispose(); await chatAudioOutput.dispose(); await chatAudio.dispose(); await host.dispose(); video.dispose(); await f.close({ preserveFiles: true }) } }
}


export type NativeTextVideoAudioChainFixture = Awaited<ReturnType<typeof createNativeTextVideoAudioChainFixture>>

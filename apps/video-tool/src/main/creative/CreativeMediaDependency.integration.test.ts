import { afterEach, describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { createImageTask, markImageTaskRunning, markImageTaskSucceeded, type CreateImageTaskRequest, type ImageArtifact } from '@hoodmagic/image-core'
import { commitImageTaskArtifacts, createDefaultProviderConfigurationV5, upsertImageTask, upsertVideoTask, type VideoToolData } from '@hoodmagic/storage'
import type { GenerationRun } from '@hoodmagic/generation-core'
import { compileWorkflowVideoRequest, type CanvasCommandResult } from '@hoodmagic/video-core'
import type { AssetItem, VideoGenerationRequest, VideoTask } from '@hoodmagic/video-core'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import type { LibraryPage } from '../../shared/workbench/libraryContracts'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { createMainCoreImageProviderService } from '../bootstrap/MainCoreImageProviderService'
import { createMainCoreModelDiscoveryReadinessResolver } from '../bootstrap/MainCoreRuntimeSupport'
import { createMainProviderGenerationAdapterRegistry } from '../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from '../bootstrap/MainProviderModelDiscoveryComposition'
import { CredentialStore } from '../credentials/credentialStore'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../media/installations/ProviderInstallationService'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog, type ProviderConfigurationV5CatalogStore } from '../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../media/registry/ProviderCapabilityRegistry'
import { bundledVideoTranscoder } from '../videos/videoPreviewProxy'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeDirectoryGrants } from './CreativeDirectoryGrants'
import { CreativeExtensions } from './CreativeExtensions'
import { effectiveCreativeDeliveries } from './CreativeEffectiveDeliveries'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { HarnessWork } from './runtime/HarnessScheduler'
import { NATIVE_AGENT_VERSION } from './runtime/contracts'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
// @ts-expect-error The reusable local model protocol fixture is outside the app TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parse embedded agent tool outputs, using the packaged acceptance parser.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type ModelCall = { id: string; function: { name: string; arguments: string } }
type ModelInput = { body: unknown; requestIndex: number; userText: string; call(name: string, args: Record<string, unknown>): ModelCall }
type FixtureEvidence = { requestIndex: number; emittedToolNames: string[]; startedAt: string; finishedAt: string | null }
const runFile = promisify(execFile)
const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function poll(check: () => Promise<boolean>, label: string, timeout = 90000) {
  const started = Date.now()
  while (!await check()) { if (Date.now() - started > timeout) throw new Error(`media_dependency_timeout:${label}`); await pause(30) }
}
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const phase = (receipt: Record<string, unknown>) => receipt.phase ?? receipt.state

/**
 * Actual production Main services + official native runtime/SDK + local MODEL protocol.
 * Image/video coordinator ports are deliberately local fixtures, not real suppliers.
 * They persist native tasks through real storage mutations and create new managed PNG/MP4
 * originals. The production verifier reads/hashes those bytes before dependency release.
 */
describe('first-frame media dependency through production Main Harness and embedded agent', () => {
  it('delivers independent editable project text with a native Chat compatibility copy while a real first-frame original is unavailable, then submits exactly one dependent video with that verified original identity', async () => {
    const f = await templateServiceTestFixture(); cleanup.push(() => f.close({ preserveFiles: true }))
    const credentials = new CredentialStore({ filePath: path.join(f.dataDirectory, 'media-dependency-fixture-credentials.json'), safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(`fixture:${value}`), decryptString: value => value.toString().replace(/^fixture:/u, '') } })
    const catalogStore: ProviderConfigurationV5CatalogStore = { read: async () => (await f.data.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(), transact: async mutate => {
      let next: ProviderConfigurationV5Catalog | undefined
      await f.data.transact(async data => { next = await mutate(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()); return { ...data, providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']> } })
      if (!next) throw Error('Catalog transaction did not commit.'); return next
    } }
    const adapters = createMainProviderGenerationAdapterRegistry(), builtIn = createBuiltInProviderCapabilityRegistryInput()
    const registry = createProviderCapabilityRegistry({ ...builtIn, runtimeAdapterRegistry: adapters, runtimeAdapterRegistrations: adapters.list() }), support = createBuiltInModelSupportDescriptors(builtIn.modelPresets)
    const configuration = new MediaConfigurationV5Service({ catalogStore, credentialStore: credentials, registry, modelSupportDescriptors: support, modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(f.data) })
    const projects = new CreativeProjectService(f.store, f.data)
    const library = new WorkbenchLibraryService({ ...f.library.dependencies, transactData: update => f.data.transact(update) }); cleanup.push(() => library.dispose())
    const created = await projects.createProject({ operationId: 'media-dependency-project', title: '首帧与视频依赖的本地集成验收', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    // Exercise the actual Main policy in this disposable project. The local
    // coordinator below never calls an upload transport; all remote/library
    // provider transports remain the fixture's fail-if-called functions.
    await projects.commit('media-dependency-fixture-cloud-permission', { projectId: created.projectId, fixtureOnly: true }, [{ kind: 'settings', id: `cloud-upload-${created.projectId}`, projectId: created.projectId, expectedRevision: 0, value: { enabled: true } }], { fixtureOnly: true })
    const chat = await projects.createTask({ operationId: 'media-dependency-chat', projectId: created.projectId, kind: 'chat', title: '原生媒体与文案任务' }) as { workspaceItemId: string }
    const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
    const output = process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ? path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT, 'media-dependency', 'native') : path.resolve(process.cwd(), '../../output/creative-harness'); await mkdir(output, { recursive: true })
    const evidence = process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ? path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT, 'media-dependency', 'fault-recovery') : path.resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/fault-recovery'), attempt = `media-dependency-${Date.now()}`
    await mkdir(evidence, { recursive: true })
    const writeEvidence = async (name: string, bytes: string | Buffer) => {
      await writeFile(path.join(output, `media-firstframe-dependency-${name}`), bytes)
      await writeFile(path.join(evidence, `${attempt}-${name}`), bytes)
    }
    const runtimeVersion = NATIVE_AGENT_VERSION
    const timeline: { event: string; at: string; details?: unknown }[] = []
    const record = (event: string, details?: unknown) => { const at = new Date().toISOString(); timeline.push({ event, at, ...(details === undefined ? {} : { details }) }); return at }
    const imageDirectory = path.join(f.dataDirectory, 'generated-results', 'images'); await mkdir(imageDirectory, { recursive: true })
    const grants = new CreativeDirectoryGrants(projects), grant = await grants.grant({ operationId: 'media-dependency-local-original-grant', projectId: created.projectId, directory: imageDirectory }) as { grantId: string }
    const imagePath = path.join(imageDirectory, 'dependency-firstframe.png')
    const videoPath = path.join(f.dataDirectory, 'generated-results', 'dependency-result.mp4')
    let png = Buffer.alloc(0)
    let imageSubmissions = 0, videoSubmissions = 0, originalVerifiedAt: string | undefined
    let imageArtifact: ImageArtifact | undefined, firstFrameAsset: AssetItem | undefined, videoOriginal: Buffer | undefined, videoMaterialization: Promise<void> | undefined
    const mediaErrors: string[] = []
    let releaseImage!: () => void
    const imageGate = new Promise<void>(resolve => { releaseImage = resolve })
    let firstFrameWaitingForOriginal = false
    const core = {
      getVideoToolDataDir: () => f.dataDirectory,
      readVideoToolData: () => f.data.read(),
      getWorkbenchLibraryService: () => library,
      getWorkbenchTemplateService: () => f.service,
      lookupImageArtifact: async (id: string) => (await f.data.read()).imageArtifacts.find(item => item.id === id),
      getMediaConfigurationV5Service: () => configuration,
      getImageTaskCoordinator: () => ({
        list: async () => (await f.data.read()).imageTasks,
        create: async (request: CreateImageTaskRequest, options: { taskId: string }) => {
          imageSubmissions++; expect(imageSubmissions).toBe(1)
          expect(request.referenceImages).toBeUndefined(); expect(request.mask).toBeUndefined()
          const binding = await configuration.resolveRuntimeBinding(request.modelConfigId, 'image')
          expect(binding.upstreamModel).toBe('gpt-image-2'); expect(request.providerProfileId).toBe(binding.providerProfileId)
          const [width, height] = request.size.split('x').map(Number)
          expect(width).toBeGreaterThan(0); expect(height).toBeGreaterThan(0)
          png = await sharp({ create: { width: width!, height: height!, channels: 3, background: '#3a7a5a' } }).png().toBuffer()
          const { referenceImages: _references, mask: _mask, ...plainRequest } = request
          const task = markImageTaskRunning(createImageTask({ ...plainRequest, upstreamModel: binding.upstreamModel, configurationFingerprint: 'local-coordinator-fixture-only' }, options))
          await f.data.transact(current => upsertImageTask(current, task))
          imageArtifact = { id: `artifact-${task.id}`, taskId: task.id, outputId: `output-${task.id}`, outputIndex: 0, filePath: imagePath, fileUrl: `hoodmagic-image://artifact/artifact-${task.id}`, mimeType: 'image/png', width: width!, height: height!, sizeBytes: png.length, source: 'provider_base64', contentHash: hash(png), contentIdentity: `sha256:${hash(png)}`, promotions: [], createdAt: new Date().toISOString() }
          record('firstframe_submitted', { taskId: task.id, status: task.status }); return task
        },
      }),
      getVideoTaskCoordinator: () => ({
        // Follow the real Renderer projection: absolute paths are available only
        // through the Main-only original resolver used by the production verifier.
        listTasks: async () => (await f.data.read()).tasks.map(({ localFilePath: _path, ...task }) => task),
        resolveMediaArtifact: async (taskId: string) => {
          const task = (await f.data.read()).tasks.find(item => item.id === taskId)
          return task?.status === 'succeeded' && task.localFilePath ? { filePath: task.localFilePath } : undefined
        },
        createTask: async (request: VideoGenerationRequest, origin: NonNullable<VideoTask['origin']>, options: { taskId: string }) => {
          record('video_native_prepared_request_received', { taskId: options.taskId, request })
          videoSubmissions++; expect(videoSubmissions).toBe(1)
          expect(originalVerifiedAt).toBeTruthy(); expect(imageArtifact).toBeDefined()
          expect(firstFrameAsset).toMatchObject({ assetType: 'Image', contentHash: imageArtifact!.contentHash })
          const frame = request.content.find(item => item.type === 'image_url')
          expect(frame).toEqual({ type: 'image_url', image_url: { url: firstFrameAsset!.assetUrl }, role: 'first_frame', name: firstFrameAsset!.name })
          expect(request.mode).toBe('first_frame')
          const firstFrame = await readFile(imageArtifact!.filePath)
          expect(hash(firstFrame)).toBe(imageArtifact!.contentHash)
          expect(hash(await readFile(firstFrameAsset!.localFilePath!))).toBe(imageArtifact!.contentHash)
          const binding = await configuration.resolveRuntimeBinding(request.modelConfigId!, 'video')
          expect(request.model).toBe(binding.upstreamModel); expect(binding.upstreamModel).toBe('doubao-seedance-2-0-260128')
          const now = record('video_submitted_after_original_verification', { taskId: options.taskId, firstFrameArtifactId: imageArtifact!.id, firstFrameAssetId: firstFrameAsset!.id, firstFrameSha256: hash(firstFrame), originalVerifiedAt })
          const running: VideoTask = { id: options.taskId, conversationId: chat.workspaceItemId, origin, provider: 'volcengine', status: 'running', model: binding.upstreamModel, mode: 'first_frame', request, createdAt: now, updatedAt: now }
          await f.data.transact(current => upsertVideoTask(current, running))
          // Match production admission: return the running task, then materialize
          // asynchronously; completion must be observed through its original ID.
          videoMaterialization = (async () => {
            await runFile(bundledVideoTranscoder(), ['-nostdin', '-v', 'error', '-loop', '1', '-i', firstFrameAsset!.localFilePath!, '-t', '1', '-vf', 'scale=128:72', '-r', '12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an', '-y', videoPath], { windowsHide: true })
            videoOriginal = await readFile(videoPath); expect(videoOriginal.subarray(4, 8).toString()).toBe('ftyp')
            await runFile(bundledVideoTranscoder(), ['-nostdin', '-v', 'error', '-i', videoPath, '-frames:v', '1', '-f', 'null', '-'], { windowsHide: true })
            const finished = record('video_original_written_and_decoded', { taskId: options.taskId, sha256: hash(videoOriginal), sizeBytes: videoOriginal.length })
            const complete: VideoTask = { ...running, status: 'succeeded', updatedAt: finished, completedAt: finished, localSaveStatus: 'saved', localFilePath: videoPath, localFileUrl: `hoodmagic-media://artifact/${options.taskId}`, outputDurationSeconds: 1, raw: { localFixtureOnly: true, firstFrameArtifactId: imageArtifact!.id, firstFrameSha256: imageArtifact!.contentHash } }
            await f.data.transact(current => upsertVideoTask(current, complete))
          })().catch(error => { mediaErrors.push(error instanceof Error ? error.message : String(error)) })
          return running
        },
      }),
    } as unknown as MainCoreRuntime
    const imageProvider = createMainCoreImageProviderService({ dataStore: f.data, credentialStore: credentials, resolveRuntimeBinding: id => configuration.resolveRuntimeBinding(id, 'image'), generationAdapterRegistry: adapters, providerFetch: f.notCalled })
    adapters.activateRuntime(adapters.get('openai.images', 1)!.runtimeRegistrationKey, { surface: 'chat', runtime: imageProvider })
    const videoRegistration = adapters.get('volcengine.seedance', 1)!.runtimeRegistrationKey
    adapters.activateRuntime(videoRegistration, { surface: 'chat', runtime: core.getVideoTaskCoordinator() })
    // The isolated generation port below owns admission. Never dispatch a provider request.
    adapters.activateRuntime(adapters.get('openai.images', 1)!.runtimeRegistrationKey, { surface: 'canvas', runtime: { start: f.notCalled, getNodeView: f.notCalled } })
    adapters.activateRuntime(videoRegistration, { surface: 'canvas', runtime: { start: f.notCalled, getNodeView: f.notCalled } })
    const discovery = createMainProviderModelDiscoveryService({ getDataStore: () => f.data, getMediaConfigurationV5Service: () => configuration, registry, modelSupportRegistry: new ModelSupportRegistry(support), createDefaultCatalog: createDefaultProviderConfigurationV5, providerFetch: async () => Response.json({ data: [{ id: 'gpt-image-2' }] }) })
    const installations = new ProviderInstallationService({ mediaConfigurationV5Service: configuration, providerModelDiscoveryService: discovery }), { registryFingerprint } = await installations.listProviderDefinitions()
    const imageInstallation = await installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'official', displayName: 'Local dependency image fixture', url: 'https://api.openai.com/v1', apiKey: 'test-fixture-only-image-key' })
    const preview = await installations.previewProviderModels({ providerInstallationId: imageInstallation.id }), selected = preview.items.find(item => item.upstreamModel === 'gpt-image-2')!
    const imageModel = (await installations.addSelectedProviderModels({ registryFingerprint, providerInstallationId: imageInstallation.id, previewToken: preview.previewToken, selectedModelIds: [selected.id] })).models[0]!
    await installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'image', modelConfigId: imageModel.id })
    const videoInstallation = await installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'volcengine', connectionKind: 'official', connectionScope: 'volcengine.ark-language-image-video', url: 'https://ark.cn-beijing.volces.com/api/v3', apiKey: 'test-fixture-only-video-key' })
    const videoModel = await installations.addManagedModel({ registryFingerprint, providerInstallationId: videoInstallation.id, upstreamModel: 'doubao-seedance-2-0-260128' })
    expect(videoModel).toMatchObject({ enabled: true, runtimeReadiness: 'ready', availability: 'available' })
    await installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'video', modelConfigId: videoModel.id })
    // Project the local coordinators' persistent tasks into the Canvas query port.
    // Status and locators come from storage on every read, including missing-file checks.
    const admissions = new Map<string, { commandId: string; workflowId: string; nodeId: string; mediaKind: 'image' | 'video' }>()
    const requireRun = async (id: string): Promise<GenerationRun> => {
      const admission = admissions.get(id)!
      const data = await f.data.readStrict()
      const task = (admission.mediaKind === 'image' ? data.imageTasks : data.tasks).find(item => item.id === id)!
      if (task.status !== 'running' && task.status !== 'succeeded') throw Error('Unexpected task state: ' + task.status)
      return { ...admission, id, commandFingerprint: hash(Buffer.from(JSON.stringify(admission))),
        inputSnapshot: { nodeId: admission.nodeId }, configurationSnapshot: { modelConfigId: admission.mediaKind === 'image' ? imageModel.id : videoModel.id }, owner: { kind: 'canvas', workspaceItemId: canvas.workspaceItemId, workflowId: admission.workflowId, nodeId: admission.nodeId },
        acceptedAt: task.createdAt, updatedAt: task.updatedAt, submittedBy: 'user', expectedNodeRevision: nodes.graphRevision, submissionSequence: [...admissions.keys()].indexOf(id) + 1,
        status: task.status, revision: task.status === 'succeeded' ? 2 : 1,
        artifactIds: task.status !== 'succeeded' ? [] : admission.mediaKind === 'image' ? data.imageArtifacts.filter(item => item.taskId === id).map(item => item.id) : [id] }
    }
    const getArtifacts = async (runId: string) => {
      const { workflowId, nodeId, mediaKind, artifactIds } = await requireRun(runId)
      const data = await f.data.readStrict()
      return artifactIds.map(id => {
        const image = data.imageArtifacts.find(item => item.id === id)
        const video = data.tasks.find(item => item.id === id)
        return { id, runId, workflowId, nodeId, mediaKind, availability: 'available', metadata: { sha256: image?.contentHash ?? hash(videoOriginal!) },
          locator: { kind: 'controlled_local', url: image?.fileUrl ?? video?.localFileUrl },
          contentIdentity: image?.contentIdentity ?? 'sha256:' + hash(videoOriginal!) }
      })
    }
    const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => ({ queries: { requireRun, getArtifacts } }) } as unknown as MainWorkflowRuntime
    const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as AnimationApi })
    const actualVerify = verifier.verify.bind(verifier)
    verifier.verify = async (work, receipt) => {
      const verified = await actualVerify(work, receipt)
      if (verified && receipt.targetRefs.some(ref => (ref as { kind?: string }).kind === 'generation_run' && (ref as { id?: string }).id === imageArtifact?.taskId)) originalVerifiedAt ??= record('production_scheduler_verified_firstframe_original', { workItemId: work.id, collectOperationId: receipt.operationId })
      return verified
    }
    const modelRoles = new Map<string, string>(), callNames = new Map<string, { role: string; name: string }>(), modelRequests: { role: string; requestIndex: number; startedAt: string; toolNames?: string[] }[] = [], modelErrors: string[] = []
    let videoDependency: unknown
    const importAuthorizationRejections: { case: string; workItemId: string; entryId: string; placementId: string; code: string; videoSubmissions: number }[] = []
    const scenario = { async selectCalls(input: ModelInput) {
      const { body, requestIndex, userText, call: wireCall } = input
      const role = userText.match(/Role:\s*([a-z]+)/u)?.[1] ?? 'primary'
      const call = (name: string, args: Record<string, unknown>) => { const next = wireCall(name, args); next.function.arguments = JSON.stringify({ input: args }); callNames.set(next.id, { role, name }); return next }
      const request = { role, requestIndex, startedAt: new Date().toISOString(), toolNames: [] as string[] }; modelRequests.push(request)
      try {
        const replies = creativeScenarioReplies(body) as Map<string, Record<string, unknown>>
        const current = [...replies].filter(([id]) => callNames.get(id)?.role === role)
        const byName = (name: string) => [...current].reverse().find(([id]) => callNames.get(id)?.name === name)?.[1]
        const allByName = (name: string) => current.filter(([id]) => callNames.get(id)?.name === name).map(([, reply]) => reply)
        for (const [id, reply] of current) if (reply.error) throw new Error(`native_tool_failed:${callNames.get(id)?.name}:${JSON.stringify(reply)}`)
        if (allByName('delivery_collect').length > 8) throw Error('Repeated collection failed: ' + JSON.stringify(byName('delivery_collect')))
        let calls: ModelCall[] = []
        if (role === 'primary') {
          const delegated = [...modelRoles].flatMap(([id, assigned]) => { const reply = replies.get(id); return reply?.workItemId ? [{ role: assigned, id: String(reply.workItemId) }] : [] })
          if (!byName('native_load_modules')) calls = [call('native_load_modules', { modules: [], toolNames: ['harness_delegate'] })]
          else if (!delegated.length) calls = ['firstframe', 'independent'].map(assigned => {
            const next = call('harness_delegate', { role: assigned, objective: assigned === 'firstframe' ? 'Generate a local first-frame image and collect its verified original before completing.' : 'Write an editable project brief while first-frame generation is blocked.', dependsOn: [], targetRefs: [canvas.workspaceItemId, canvas.workflowId] }); modelRoles.set(next.id, assigned); return next
          })
          else if (!delegated.some(item => item.role === 'video')) {
            const firstFrame = delegated.find(item => item.role === 'firstframe'); if (!firstFrame) throw new Error('firstframe_delegation_missing')
            const next = call('harness_delegate', { role: 'video', objective: 'Use the exact verified first-frame dependency original to create a first-frame video. Never resubmit the upstream image.', dependsOn: [firstFrame.id], targetRefs: [canvas.workspaceItemId, canvas.workflowId] }); modelRoles.set(next.id, 'video'); calls = [next]
          }
        } else if (!byName('native_modules')) calls = [call('native_modules', {})]
        else if (!byName('native_load_modules')) calls = [call('native_load_modules', { modules: role === 'video' ? ['canvas', 'assets'] : role === 'firstframe' ? ['canvas'] : [], toolNames: role === 'video' ? ['library_import', 'library_search', 'library_prepare_asset', 'canvas_generate', 'delivery_collect'] : role === 'firstframe' ? ['canvas_generate', 'delivery_collect'] : ['project_document'] })]
        else if (role === 'independent') {
          if (!byName('project_document')) calls = [call('project_document', { title: 'Brief', expectedRevision: 0, text: '真正可编辑的独立文案交付：镜头由产品细节切入，再展示使用场景与体验，最后以品牌与行动提示收束。首帧仍在等待时，本工作已完成项目文档持久化。' })]
        } else if (role === 'firstframe') {
          const submission = byName('canvas_generate'), collections = allByName('delivery_collect')
          if (!submission) calls = [call('canvas_generate', generationInput('image'))]
          else if (!collections.length) calls = [call('delivery_collect', { sourceOperationId: submission.operationId })]
          else if (!collections.some(receipt => phase(receipt) === 'completed')) {
            firstFrameWaitingForOriginal = true; record('native_worker_waits_for_firstframe_original', { sourceOperationId: submission.operationId })
            await imageGate; calls = [call('delivery_collect', { sourceOperationId: submission.operationId })]
          }
        } else if (role === 'video') {
          const dependencyLine = userText.split('\n').find(line => line.startsWith('Dependency deliveries: '))
          videoDependency = JSON.parse(dependencyLine?.slice('Dependency deliveries: '.length) ?? '[]')
          const dependency = videoDependency as { id: string; deliveries: { tool?: string; phase?: string; operationId: string; result?: { sourceOperationId?: string; proofs?: { originals?: { id: string; sha256: string }[] }[] } }[] }[]
          expect(dependency).toHaveLength(1)
          const completedDependency = dependency[0]!.deliveries.find(receipt => receipt.tool === 'delivery_collect' && receipt.phase === 'completed')!
          expect(completedDependency.result?.proofs?.[0]?.originals?.[0]).toMatchObject({ id: imageArtifact!.id, sha256: imageArtifact!.contentHash })
          const submission = byName('canvas_generate')
          const imported = byName('library_import'), importCollection = imported && allByName('delivery_collect').find(receipt => (receipt.result as { sourceOperationId?: string })?.sourceOperationId === imported.operationId && phase(receipt) === 'completed')
          if (!imported) calls = [call('library_import', { grantId: grant.grantId, relativePaths: [path.basename(imagePath)] })]
          else if (!importCollection) {
            await poll(async () => (await library.batches.get(String((imported.result as { id: string }).id))).state === 'completed', 'verified_firstframe_native_import')
            calls = [call('delivery_collect', { sourceOperationId: imported.operationId })]
          }
          else if (!byName('library_search')) calls = [call('library_search', { scope: { kind: 'local' }, limit: 100 })]
          else if (!byName('library_prepare_asset')) {
            const page = byName('library_search')!.result as LibraryPage
            const importedEntries = new Set((importCollection.artifacts as { kind: string; id: string }[]).filter(ref => ref.kind === 'library_entry').map(ref => ref.id))
            const selected = page.items.find(item => importedEntries.has(item.entry.id))!
            expect(selected.entry.contentKind).toBe('image')
            const selection = { entryId: selected.entry.id, placementId: selected.placement.id, expectedEntryRevision: selected.entry.revision, expectedPlacementRevision: selected.placement.revision }
            if (!importAuthorizationRejections.length) {
              const workers = await projects.list('work', created.projectId), owner = workers.find(work => work.value.role === 'video')!, sibling = workers.find(work => work.value.role === 'independent')!
              const assetIds = (await f.data.readStrict()).assetCache.items.map(asset => asset.id).sort()
              for (const candidate of [
                { case: 'wrong-placement-same-entry', workItemId: owner.id, input: { ...selection, placementId: `${selection.placementId}-wrong` } },
                { case: 'foreign-worker-same-native-import', workItemId: sibling.id, input: selection },
              ]) {
                const operationId = `media-dependency-denied-${candidate.case}`
                await expect(service.business.execute('library_prepare_asset', candidate.input, { ...created, workItemId: candidate.workItemId, operationId })).rejects.toMatchObject({ code: 'worker_target_not_granted' })
                expect(await projects.get('operation', operationId)).toBeUndefined()
                expect((await f.data.readStrict()).assetCache.items.map(asset => asset.id).sort()).toEqual(assetIds)
                expect(videoSubmissions).toBe(0)
                importAuthorizationRejections.push({ case: candidate.case, workItemId: candidate.workItemId, entryId: candidate.input.entryId, placementId: candidate.input.placementId, code: 'worker_target_not_granted', videoSubmissions })
              }
            }
            calls = [call('library_prepare_asset', selection)]
          }
          else if (!submission) {
            expect(originalVerifiedAt).toBeTruthy()
            if (!firstFrameAsset) {
              const prepared = byName('library_prepare_asset')!.result as AssetItem
              firstFrameAsset = (await f.data.readStrict()).assetCache.items.find(item => item.id === prepared.id)!
              expect(firstFrameAsset.contentHash).toBe(imageArtifact!.contentHash)
              record('verified_firstframe_imported_by_native_asset_service', { artifactId: imageArtifact!.id, assetId: firstFrameAsset.id, sha256: firstFrameAsset.contentHash })
            }
            calls = [call('canvas_generate', generationInput('video'))]
          }
          else if (!allByName('delivery_collect').some(reply => (reply.result as { sourceOperationId?: string })?.sourceOperationId === submission.operationId && phase(reply) === 'completed')) {
            const collections = allByName('delivery_collect').filter(reply => (reply.result as { sourceOperationId?: string })?.sourceOperationId === submission.operationId)
            if (collections.length) {
              // Observe one real pending receipt first. Model-speed polling must
              // not race FFmpeg under parallel build/test CPU load. Await only
              // this admitted task's original; never submit another video.
              record('native_worker_waits_for_same_video_original', { sourceOperationId: submission.operationId })
              await poll(async () => {
                if (mediaErrors.length) throw new Error(mediaErrors.join('\n'))
                return (await f.data.read()).tasks.some(task => task.id === (submission.result as { id: string }).id && task.status === 'succeeded')
              }, 'same_video_original_materialized')
              await videoMaterialization
            }
            calls = [call('delivery_collect', { sourceOperationId: submission.operationId })]
          }
        } else throw new Error(`unexpected_worker_role:${role}`)
        request.toolNames = calls.map(item => item.function.name); return calls
      } catch (error) { modelErrors.push(error instanceof Error ? error.message : String(error)); throw error }
    } }
    const fixture = await startCreativeHarnessFixture({ scenario, delayMs: 40, outputDirectory: path.join(evidence, `${attempt}-fixture`) }) as { origin: string; evidence: FixtureEvidence[]; close(): Promise<void> }
    cleanup.push(() => fixture.close())
    const extensionCredentials = new Map<string, string>(), extensions = new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async id => extensionCredentials.get(id), set: async (id, value) => { extensionCredentials.set(id, value) }, delete: async id => { extensionCredentials.delete(id) } } })
    const service = new CreativeHarnessService({ projects, directory: path.join(f.root, 'creative'), extensions, grants, animation: {} as AnimationApi, deliveryVerifier: verifier, ports: { ...createProductionBusinessPorts({ core, workflows, projects, chatText, deliveryVerifier: verifier, importGrantedFiles: async request => {
      const files = []
      for (const relative of request.relativePaths) files.push({ kind: 'path' as const, path: await grants.resolve(request.scope.projectId, request.grantId, relative) })
      return library.importGranted({ operationId: request.operationId, target: { scope: { kind: 'local' }, folderId: null } }, files)
    } }),
    async startCanvasNodeGeneration(raw, authorize) {
      try {
      const { commandId, workflowId, nodeId, expectedWorkflowRevision } = raw as ReturnType<typeof generationInput> & { commandId: string }
      const graph = await f.repository.getWorkflow(workflowId)
      expect(graph.revision).toBe(expectedWorkflowRevision)
      const node = graph.nodes.find(item => item.id === nodeId)!
      const runId = 'media-' + hash(Buffer.from(commandId)).slice(0, 32)
      const origin = { kind: 'workflow' as const, projectId: graph.projectId, workflowId, nodeId, runId }
      const mediaKind = node.type === 'image_generation' ? 'image' : 'video'
      if (node.type !== 'image_generation' && node.type !== 'video_generation') throw Error('Unexpected media node')
      await authorize!({ kind: mediaKind, modelConfigId: node.data.modelConfigId, hasReferences: mediaKind === 'video', hasVideoReferences: false })
      if (node.type === 'image_generation') {
        const { modelConfigId, prompt, quality, count, size, outputFormat } = node.data
        const { providerProfileId } = await configuration.resolveRuntimeBinding(modelConfigId, 'image')
        await core.getImageTaskCoordinator().create({ modelConfigId, providerProfileId, prompt: prompt!, size, quality, count, outputFormat, origin }, { taskId: runId })
      } else {
        // Compile the historical first-frame mode only inside this local coordinator.
        const asset = (await f.data.readStrict()).assetCache.items.find(item => item.id === firstFrameAsset!.id)!
        expect(asset.contentHash).toBe(imageArtifact!.contentHash)
        const binding = await configuration.resolveRuntimeBinding(node.data.modelConfigId!, 'video')
        const { request } = compileWorkflowVideoRequest({ ...graph,
          nodes: [...graph.nodes.filter(item => item.id !== nodeId), { ...node, data: { ...node.data, provider: 'volcengine', model: binding.upstreamModel, generationMode: 'first_frame' } },
            { id: 'original', type: 'image_asset', position: { x: 0, y: 0 }, data: { assetId: asset.id, name: asset.name, assetUrl: asset.assetUrl, status: asset.status, namespace: 'hoodmagic' } }],
          edges: [{ id: 'input', sourceNodeId: 'original', sourceHandle: 'image', targetNodeId: nodeId, targetHandle: 'referenceImages', order: 0, inputRole: 'first_frame' }],
        }, nodeId, { conversationId: chat.workspaceItemId })
        await core.getVideoTaskCoordinator().createTask({ ...request, content: request.content.map(item => item.type === 'image_url' ? { type: item.type, image_url: item.image_url, ...(item.role ? { role: item.role } : {}), name: asset.name } : item) }, origin, { taskId: runId })
      }
      admissions.set(runId, { commandId, workflowId, nodeId, mediaKind })
      return await requireRun(runId)
      } catch (error) {
        mediaErrors.push(error instanceof Error ? error.stack ?? error.message : String(error))
        throw error
      }
    } }, resolveModel: async settings => {
      requireFixtureAgentModel(settings.modelId)
      return { binding: { providerId: 'local-protocol-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) }
    }, runtimeCheck: async () => ({ installed: true, state:'ready', version:'1.19.5' }) })
    cleanup.push(() => service.close()); cleanup.push(async () => { await videoMaterialization }); cleanup.push(() => releaseImage())
    await service.initialize(); await selectFixtureAgentModel(service)
    const canvas = (await service.business.execute('project_create_task', { kind: 'canvas', title: 'Dependency' }, { ...created, operationId: 'dependency-canvas' })).result as { workflowId: string; workspaceItemId: string }
    const graph = await f.repository.getWorkflow(canvas.workflowId)
    const nodes = (await service.business.execute('canvas_create_nodes', { workflowId: graph.id, expectedGraphRevision: graph.revision, nodes: [
      { key: 'image', kind: 'image', imageIntent: 'text_to_image', position: { x: 0, y: 0 }, prompt: 'Create the first frame for a product video.' },
      { key: 'video', kind: 'video', position: { x: 400, y: 0 }, prompt: 'Animate the verified first frame.' },
    ] }, { ...created, operationId: 'dependency-nodes' })).result as CanvasCommandResult
    function generationInput(key: string) {
      return { workflowId: graph.id, nodeId: nodes.nodeIdentityAssignments.find(item => item.draftNodeId === key)!.permanentNodeId, expectedWorkflowRevision: nodes.graphRevision }
    }
    let blockedSnapshot: unknown, missingOriginalReceipt: CreativeToolReceipt | undefined
    try {
      await service.request({ type: 'send', operationId: 'media-dependency-main-input', sessionId: created.sessionId, text: 'Create a first-frame image and an independent project brief concurrently, then create a video only from the verified original first-frame dependency.' })
      await poll(async () => { if (modelErrors.length) throw new Error(modelErrors.join('\n')); const snapshot = await projects.snapshot(created.projectId); if (snapshot.work.some(item => ['failed', 'reconciliation_required'].includes(String(item.value.state)))) throw new Error(`native_work_failed:${JSON.stringify(snapshot.work)}`); return firstFrameWaitingForOriginal && snapshot.work.length === 3 && snapshot.work.some(item => item.value.role === 'independent' && item.value.state === 'succeeded') }, 'independent_delivered_while_firstframe_waits')
      const pending = await projects.snapshot(created.projectId), firstFrameWork = pending.work.find(item => item.value.role === 'firstframe')!, dependentVideo = pending.work.find(item => item.value.role === 'video')!
      expect(firstFrameWork.value.state).toBe('running'); expect(dependentVideo.value.state).toBe('waiting_dependency'); expect(dependentVideo.value.runtimeSessionId).toBeUndefined()
      const brief = (await projects.list('document', created.projectId)).find(item => item.value.sourceWorkItemId === pending.work.find(worker => worker.value.role === 'independent')!.id)!
      expect(brief.value.text).toContain('真正可编辑的独立文案交付')
      await chatText.write({ operationId: 'legacy-brief', workspaceItemId: chat.workspaceItemId, expectedRevision: 0, role: 'assistant', text: String(brief.value.text) })
      const nativeMessages = await chatText.messages({ workspaceItemId: chat.workspaceItemId })
      expect(nativeMessages.items.some(item => item.text.includes('真正可编辑的独立文案交付'))).toBe(true)
      expect(imageSubmissions).toBe(1); expect(videoSubmissions).toBe(0)
      blockedSnapshot = { work: pending.work, nativeMessages, imageSubmissions, videoSubmissions }
      record('independent_native_chat_delivered_with_video_never_submitted', { workItemId: pending.work.find(item => item.value.role === 'independent')!.id })
      const originalOperation = (await projects.list('operation', created.projectId)).find(item => item.value.tool === 'canvas_generate')!
      const scope = originalOperation.value.scope as CreativeToolScope
      const nativeImageTask = (await f.data.read()).imageTasks.find(item => item.id === imageArtifact!.taskId)!
      await f.data.transact(current => commitImageTaskArtifacts(current, markImageTaskSucceeded(nativeImageTask, { artifactIds: [imageArtifact!.id] }), [imageArtifact!]))
      missingOriginalReceipt = await verifier.collect({ sourceOperationId: originalOperation.id, scope: { ...scope, operationId: 'test-read-missing-original' } })
      expect(missingOriginalReceipt.phase).toBe('waiting')
      expect(missingOriginalReceipt.artifacts).toEqual([])
      expect((missingOriginalReceipt.result as { proofs: { state: string }[] }).proofs[0]!.state).toBe('unavailable')
      await pause(350)
      expect(videoSubmissions).toBe(0); expect((await projects.get('work', dependentVideo.id))!.value.state).toBe('waiting_dependency')
      record('successful_image_metadata_with_missing_original_rejected', { originalOperationId: originalOperation.id, taskId: imageArtifact!.taskId, videoSubmissions })
      await writeFile(imagePath, png); record('firstframe_original_materialized', { artifactId: imageArtifact!.id, sha256: hash(png), sizeBytes: png.length }); releaseImage()
      await poll(async () => { if (modelErrors.length || mediaErrors.length) throw new Error([...modelErrors, ...mediaErrors].join('\n')); const snapshot = await projects.snapshot(created.projectId); if (snapshot.work.some(item => ['failed', 'reconciliation_required'].includes(String(item.value.state)))) throw new Error(`native_work_failed:${JSON.stringify(snapshot.work)}`); return snapshot.work.every(item => item.value.state === 'succeeded') }, 'all_three_real_workers_delivered')
      const delivered = await projects.snapshot(created.projectId), works = delivered.work.map(item => item.value as HarnessWork)
      expect(new Set(works.map(work => work.runtimeSessionId)).size).toBe(3)
      expect(imageSubmissions).toBe(1); expect(videoSubmissions).toBe(1); expect(modelErrors).toEqual([]); expect(mediaErrors).toEqual([])
      const first = works.find(work => work.role === 'firstframe')!, independent = works.find(work => work.role === 'independent')!, video = works.find(work => work.role === 'video')!
      expect(Date.parse(independent.startedAt!)).toBeLessThan(Date.parse(first.finishedAt!))
      expect(Date.parse(first.startedAt!)).toBeLessThan(Date.parse(independent.finishedAt!))
      expect(Date.parse(video.startedAt!)).toBeGreaterThanOrEqual(Date.parse(first.finishedAt!))
      const mediaOperations = (await projects.list('operation', created.projectId)).filter(item => ['canvas_generate'].includes(String(item.value.tool)))
      expect(mediaOperations).toHaveLength(2)
      const imageCollect = first.deliveries.find(receipt => receipt.tool === 'delivery_collect' && receipt.state === 'completed')!
      expect((imageCollect.result as { sourceOperationId: string }).sourceOperationId).toBe(originalOperation.id)
      expect(imageCollect.operationId).not.toBe(originalOperation.id)
      const dependencyReceipts = (videoDependency as { deliveries: { operationId: string; tool?: string; phase?: string }[] }[])[0]!.deliveries
      expect(dependencyReceipts.find(receipt => receipt.tool === 'delivery_collect' && receipt.phase === 'completed')!.operationId).toBe(imageCollect.operationId)
      for (const work of works) {
        for (const receipt of effectiveCreativeDeliveries(work.deliveries)) expect(await verifier.verify(work, receipt)).toBe(true)
        for (const receipt of work.deliveries.filter(item => ['accepted', 'waiting'].includes(item.state))) expect(await verifier.verify(work, receipt)).toBe(false)
        const workerTools = modelRequests.filter(item => item.role === work.role).flatMap(item => item.toolNames ?? [])
        expect(workerTools.indexOf('native_modules')).toBeLessThan(workerTools.indexOf('native_load_modules'))
        expect(workerTools.indexOf('native_load_modules')).toBeLessThan(workerTools.findIndex(tool => ['project_document', 'canvas_generate'].includes(tool)))
      }
      await poll(async () => {
        const scheduler = await service.nativeScheduler.snapshot(created.projectId)
        return !!scheduler && mediaOperations.every(operation => scheduler.budgets.media.completed.includes(operation.id))
      }, 'original_media_budget_settled')
      const finalScheduler = (await service.nativeScheduler.snapshot(created.projectId))!
      expect([...finalScheduler.budgets.media.completed].sort()).toEqual(mediaOperations.map(item => item.id).sort())
      expect(finalScheduler.budgets.media.reservations).toEqual([])
      expect(importAuthorizationRejections).toHaveLength(2); expect(f.notCalled).not.toHaveBeenCalled()
      await writeEvidence('original.png', png)
      await writeEvidence('result.mp4', videoOriginal!)
      await writeEvidence('proof.json', JSON.stringify({ status: 'Passed', evidenceBoundary: 'Actual production CreativeHarnessService, scheduler, business ports, durable journals, SQLite/native Chat/storage, V5 installation/discovery/default binding, native directory grant/library import/prepare and production original-byte verifier + embedded agent + local deterministic model protocol. The worker delivers a project document, copied by the test to historical Chat storage. The test projects persisted tasks into Canvas run queries and compiles the historical first-frame mode locally. The local image/video coordinator fixture creates PNG with sharp at the real native image defaults and encodes/decodes a reduced 128x72 1-second MP4 with bundled FFmpeg. The video fixture is not evidence of supplier quality, dimensions or requested duration. This disposable local project enables the actual Main cloud-transfer permission; all remote provider/library transports are fail-if-called and no upload occurs. No Electron UI, autonomous real model or real/paid media supplier.', runtimeVersion, profileDirectory: f.root, identities: { ...created, workspaceItemId: chat.workspaceItemId, imageModelConfigId: imageModel.id, videoModelConfigId: videoModel.id, firstFrameAsset, mediaOperations: mediaOperations.map(item => ({ id: item.id, tool: item.value.tool, scope: item.value.scope, receipt: item.value.receipt })), imageArtifact: { id: imageArtifact!.id, taskId: imageArtifact!.taskId, sha256: imageArtifact!.contentHash, sizeBytes: imageArtifact!.sizeBytes } }, timeline, blockedSnapshot, missingOriginalReceipt, dependencyPassedToVideo: videoDependency, importAuthorizationRejections, finalScheduler, imageSubmissions, videoSubmissions, localVideo: { sha256: hash(videoOriginal!), sizeBytes: videoOriginal!.length, decoded: true }, requests: modelRequests, nativeFixtureEvidence: fixture.evidence, modelErrors, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun' }, null, 2))
    } catch (error) {
      const snapshot = await projects.snapshot(created.projectId), operations = await projects.list('operation', created.projectId), deliveryChecks: unknown[] = []
      for (const item of snapshot.work) {
        const work = item.value as HarnessWork
        for (const receipt of effectiveCreativeDeliveries(work.deliveries)) {
          const operation = operations.find(operation => operation.id === receipt.operationId), saved = operation?.value.receipt as CreativeToolReceipt | undefined
          const sourceOperationId = saved?.tool === 'delivery_collect' ? (saved.result as { sourceOperationId: string }).sourceOperationId : receipt.operationId
          const source = operations.find(operation => operation.id === sourceOperationId)
          let collection: unknown
          try { collection = await verifier.collect({ sourceOperationId, scope: { ...source!.value.scope as CreativeToolScope, operationId: `diagnose-${receipt.operationId}` } }) }
          catch (diagnosticError) { collection = { error: diagnosticError instanceof Error ? diagnosticError.message : String(diagnosticError) } }
          deliveryChecks.push({ role: work.role, operationId: receipt.operationId, tool: receipt.tool, verified: await verifier.verify(work, receipt), collection })
        }
      }
      await writeEvidence('failure.json', JSON.stringify({ status: 'Failed', error: error instanceof Error ? error.stack : String(error), profileDirectory: f.root, timeline, blockedSnapshot, missingOriginalReceipt, dependencyPassedToVideo: videoDependency, importAuthorizationRejections, imageSubmissions, videoSubmissions, modelRequests, modelErrors, mediaErrors, snapshot, operations, deliveryChecks, gates: await service.gates.list(created.projectId), nativeFixtureEvidence: fixture.evidence }, null, 2)); throw error
    }
  }, 180000)
})

function requireFixtureAgentModel(modelConfigId: string): void {
  if (modelConfigId !== 'fixture-agent') throw new Error('Select the explicit local fixture Agent model configuration.')
}

async function selectFixtureAgentModel(service: CreativeHarnessService): Promise<void> {
  const current = await service.settings()
  if (current.settings.modelId === 'fixture-agent') return
  if (current.settings.modelId) throw new Error('Unexpected persisted fixture Agent model configuration.')
  await service.request({
    type: 'saveSettings', operationId: 'fixture-agent-model-selection', expectedRevision: current.revision,
    settings: { ...current.settings, modelId: 'fixture-agent' },
  })
  const selected = await service.settings()
  expect(selected.settings).toMatchObject({ modelId: 'fixture-agent', reviewPolicy: current.settings.reviewPolicy })
  expect(selected.revision).toBe(current.revision + 1)
}

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultProviderConfigurationV5, type VideoToolData } from '@hoodmagic/storage'
import type { GenerationRun } from '@hoodmagic/generation-core'
import { getAssetLibraryKind, type AssetItem, type CanvasCommandResult, type WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createLocalAssetUploadService } from '../../assets/LocalAssetUploadService'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createMainCoreImageProviderService, lookupImageArtifactInVideoToolData } from '../../bootstrap/MainCoreImageProviderService'
import { activateImageProviderRuntimes } from '../../bootstrap/MainCoreImageRuntimeComposition'
import { createMainCoreModelDiscoveryReadinessResolver } from '../../bootstrap/MainCoreRuntimeSupport'
import { createMainProviderGenerationAdapterRegistry } from '../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from '../../bootstrap/MainProviderModelDiscoveryComposition'
import { CredentialStore } from '../../credentials/credentialStore'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { resolveGenerationCatalogCapability } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import type { CanvasAssetAdoptionService } from '../../features/generation/canvas/CanvasAssetAdoptionService'
import { CanvasGenerationBindingResolver } from '../../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../../features/generation/canvas/CanvasGenerationPreflightService'
import { createCanvasGenerationOwnerResolver } from '../../features/generation/canvas/CanvasGenerationOwnerResolver'
import { CanvasImageInvocationBindingResolver } from '../../features/generation/canvas/CanvasImageInvocationBindingResolver'
import { createMainImageExecutionConfiguration } from '../../features/generation/image/ImageGenerationRequestPreparerSnapshot'
import { createAuthoritativeImageAssetResolver, createImageGenerationComposition } from '../../features/generation/image/imageGenerationComposition'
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
const outputDirectory = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/image-chains')
const proofs: Record<string, unknown>[] = []
afterAll(async () => {
  await mkdir(outputDirectory, { recursive: true })
  await writeFile(join(outputDirectory, 'local-native-image-chains.json'), JSON.stringify({ status: proofs.length === 4 ? 'Passed' : 'Failed', boundary: 'Actual production provider configuration, adapter serialization, ImageTaskCoordinator, generation scheduler, SQLite, managed content, Main business ports/Harness journal, native graph/history and native original observation. Sole provider fetch returns locally generated PNG fixtures. Model planning, paid provider, cloud upload, production Electron and packaged UI are Unrun in this test.', proofs }, null, 2))
})

async function fixture() {
  const f = await templateServiceTestFixture(), directory = f.dataDirectory
  const credentials = new CredentialStore({ filePath: join(directory, 'image-chain-credentials.json'), safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(`fixture:${value}`), decryptString: value => value.toString().replace(/^fixture:/u, '') } })
  const catalogStore: ProviderConfigurationV5CatalogStore = {
    read: async () => (await f.data.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(),
    transact: async mutate => {
      let next: ProviderConfigurationV5Catalog | undefined
      await f.data.transact(async data => { next = await mutate(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()); return { ...data, providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']> } })
      if (!next) throw Error('Catalog transaction did not commit.'); return next
    },
  }
  const adapters = createMainProviderGenerationAdapterRegistry(), builtIn = createBuiltInProviderCapabilityRegistryInput()
  const registry = createProviderCapabilityRegistry({ ...builtIn, runtimeAdapterRegistry: adapters, runtimeAdapterRegistrations: adapters.list() })
  const support = createBuiltInModelSupportDescriptors(builtIn.modelPresets)
  const configuration = new MediaConfigurationV5Service({ catalogStore, credentialStore: credentials, registry, modelSupportDescriptors: support, modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(f.data) })
  const submissions: { path: string; fields: Record<string, string>; files: { field: string; hash: string; bytes: number; mimeType: string }[]; outputHash: string }[] = []
  const providerFetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (!init?.method || init.method === 'GET') return Response.json({ data: [{ id: 'gpt-image-2' }] })
    const fields: Record<string, string> = {}, files: { field: string; hash: string; bytes: number; mimeType: string }[] = []
    if (init.body instanceof FormData) {
      for (const [field, value] of init.body.entries()) {
        if (typeof value === 'string') fields[field] = value
        else { const bytes = new Uint8Array(await value.arrayBuffer()); files.push({ field, hash: digest(bytes), bytes: bytes.length, mimeType: value.type }) }
      }
    } else {
      expect(typeof init.body).toBe('string')
      for (const [field, value] of Object.entries(JSON.parse(init.body as string) as Record<string, unknown>)) fields[field] = String(value)
    }
    const [width, height] = (fields.size ?? '1024x1024').split('x').map(Number)
    const output = await sharp({ create: { width: width!, height: height!, channels: 4, background: files.some(file => file.field === 'mask') ? '#254abc' : '#18a999' } }).png().toBuffer()
    submissions.push({ path: new URL(String(url)).pathname, fields, files, outputHash: digest(output) })
    return Response.json({ data: [{ b64_json: output.toString('base64') }] })
  })
  const provider = createMainCoreImageProviderService({ dataStore: f.data, credentialStore: credentials, resolveRuntimeBinding: id => configuration.resolveRuntimeBinding(id, 'image'), generationAdapterRegistry: adapters, providerFetch })
  activateImageProviderRuntimes(adapters, 'chat', provider)
  const discovery = createMainProviderModelDiscoveryService({ getDataStore: () => f.data, getMediaConfigurationV5Service: () => configuration, registry, modelSupportRegistry: new ModelSupportRegistry(support), createDefaultCatalog: createDefaultProviderConfigurationV5, providerFetch })
  const installations = new ProviderInstallationService({ mediaConfigurationV5Service: configuration, providerModelDiscoveryService: discovery })
  const { registryFingerprint } = await installations.listProviderDefinitions()
  const installation = await installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'official', displayName: 'Local fixture only', url: 'https://api.openai.com/v1', apiKey: 'fixture-key' })
  const preview = await installations.previewProviderModels({ providerInstallationId: installation.id }), selected = preview.items.find(item => item.upstreamModel === 'gpt-image-2')!
  const model = (await installations.addSelectedProviderModels({ registryFingerprint, providerInstallationId: installation.id, previewToken: preview.previewToken, selectedModelIds: [selected.id] })).models[0]!
  await installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'image', modelConfigId: model.id })
  const projects = new CreativeProjectService(f.store, f.data), created = await projects.createProject({ operationId: 'create-project', title: 'Image chain', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const getWorkflow = (id: string) => f.repository.getWorkflow(id)
  // The host shares the actual SQLite store. The fixture owns its final close.
  const store = new Proxy(f.database as SqliteGenerationRepository, { get(target, key) { if (key === 'close') return async () => {}; const value: unknown = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
  const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow, getRuntimeCatalog: () => configuration.listRuntimeCatalog(), resolveCanvasOwner: createCanvasGenerationOwnerResolver(async () => (await f.data.readStrict()).workspaceItems), reconcileDelayMs: 0 })
  const lookup = async (id: string) => lookupImageArtifactInVideoToolData(await f.data.readStrict(), id), localRoot = join(directory, 'local-assets')
  const staging = new ImageReferenceStagingService({ directory: join(directory, 'references'), artifactDirectory: join(directory, 'image-artifacts'), additionalArtifactDirectories: [localRoot], lookupArtifact: lookup, readArtifact: artifact => readFile(artifact.filePath), readTasks: async () => (await f.data.read()).imageTasks })
  const coordinator = new ImageTaskCoordinator({ dataStore: f.data, providerService: provider, stagingService: staging, artifactStore: new ImageArtifactStore({ directory: join(directory, 'image-artifacts') }), eventBus: new ImageTaskEventBus() })
  const resolveAsset = createAuthoritativeImageAssetResolver({ readData: () => f.data.readStrict(), lookupOwnedArtifact: lookup, isLocalAsset: asset => getAssetLibraryKind(asset) === 'local' })
  const composition = createImageGenerationComposition({ getHost: () => host, dataDirectory: directory, getWorkflow, legacyRuns: { getRun: (workflowId, runId) => f.repository.getRun(workflowId, runId) }, resolveAsset, resolveActiveText: async () => undefined, resolveRuntimeBinding: async id => createMainImageExecutionConfiguration(await configuration.resolveRuntimeBinding(id, 'image')), runtimeV2Enabled: true,
    getRegistration: () => ({ coordinator, dataStore: f.data, readArtifact: artifact => readFile(artifact.filePath), downloadAsset: f.notCalled, staging }),
    getReferenceResolverOptions: () => { throw Error('Legacy reference resolver must not run.') },
  })
  composition.registerRuntime(); const image = composition.getRuntime(); activateImageProviderRuntimes(adapters, 'canvas', image)
  const getAsset = async (id: string): Promise<AssetItem> => { const asset = (await f.data.readStrict()).assetCache.items.find(item => item.id === id); if (!asset) throw Error('Asset missing'); return asset }
  const application = new CanvasGenerationApplicationService({ generationHost: host, preflight: new CanvasGenerationPreflightService({ getWorkflow, resolveCatalogCapability: async node => resolveGenerationCatalogCapability(node, await configuration.listRuntimeCatalog()),
    bindings: new CanvasGenerationBindingResolver({ queries: host.queries, getAsset }),
    imageInvocationBindings: new CanvasImageInvocationBindingResolver({ queries: host.queries, resolveAsset, resolveManagedInput: composition.resolveManagedInput, getLegacyArtifact: lookup, getLegacyRun: (workflowId, runId) => f.repository.getRun(workflowId, runId) }),
    resolveStaticAssetContentIdentity: async ({ assetId }) => { const asset = await getAsset(assetId); return asset.contentHash ? `sha256:${asset.contentHash}` : undefined }, resolveAssetMediaKind: async () => 'image',
  }) })
  const core = { readVideoToolData: () => f.data.readStrict(), getVideoToolDataDir: () => directory, getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects,
    getMediaConfigurationV5Service: () => configuration, getImageGenerationRuntime: () => image, resolveAuthoritativeImageAsset: resolveAsset, resolveManagedImageInput: composition.resolveManagedInput, lookupImageArtifact: lookup, getImageReferenceStagingService: () => staging,
  } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as MainWorkflowRuntime
  const chatText = new ChatTextService({ store: f.store, chatExists: async () => false })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, canvas: { application, assetAdoption: {} as CanvasAssetAdoptionService } })
  const harness = new CreativeHarnessService({ projects, ports, directory: join(directory, 'creative'), animation: {} as never, extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  const scope = (operationId: string) => ({ ...created, operationId })
  const execute = (name: string, input: unknown, operationId: string) => harness.business.execute(name, input, scope(operationId))
  const canvas = (await execute('project_create_task', { kind: 'canvas', title: 'Native image chain' }, 'create-canvas')).result as { workflowId: string; workspaceItemId: string }
  const uploads = createLocalAssetUploadService({ dataStore: f.data, readData: () => f.data.readStrict(), localAssetResultsDir: localRoot, dialog: { showOpenDialog: f.notCalled }, objectStorageService: {} as never })
  const upload = async (name: string, background: string) => {
    const bytes = await sharp({ create: { width: 1024, height: 1024, channels: 4, background } }).png().toBuffer()
    const asset = (await uploads.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Image', fileName: name, mimeType: 'image/png', bytes: Uint8Array.from(bytes).buffer })).asset!
    // A human local import explicitly grants this retained input to the current project.
    await projects.commit(`grant:${asset.id}`, { assetId: asset.id }, [{ kind: 'link', id: `fixture-input:${asset.id}`, projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'asset', objectId: asset.id, relation: 'owned', access: 'write', createdBySessionId: created.sessionId } }], { assetId: asset.id })
    return { asset, bytes }
  }
  const seedAsset = async (asset: AssetItem, key: string) => {
    const workflow = await getWorkflow(canvas.workflowId)
    const saved = (await execute('canvas_apply', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [{ id: key, type: 'image_asset', position: { x: 0, y: workflow.nodes.length * 240 }, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: asset.status, namespace: 'hoodmagic' } }] }] }, `seed:${key}`)).result as CanvasCommandResult
    return saved.nodeIdentityAssignments.find(item => item.draftNodeId === key)!.permanentNodeId
  }
  return { f, projects, host, image, execute, canvas, configuration, model, upload, seedAsset, getWorkflow, submissions, providerFetch, close: async () => { await harness.close(); await coordinator.dispose(); await host.dispose(); await f.close() } }
}

async function finishChain(f: Awaited<ReturnType<typeof fixture>>, label: string, nodeId: string, expectedMode: 'text_to_image' | 'image_to_image' | 'edit', expectedHashes: readonly string[], extraProof: Record<string, unknown> = {}) {
  const workflow = await f.getWorkflow(f.canvas.workflowId), node = workflow.nodes.find(item => item.id === nodeId) as WorkflowImageGenerationNode
  const identity = { workflowId: workflow.id, nodeId, expectedWorkflowRevision: workflow.revision }
  expect((await f.execute('canvas_preflight', identity, `${label}:preflight`)).result).toMatchObject({ ok: true, imageSize: node.data.size })
  const accepted = (await f.execute('canvas_generate', identity, `${label}:generate`)).result as GenerationRun
  await vi.waitFor(async () => expect(['succeeded', 'failed', 'submission_unknown', 'cancelled']).toContain((await f.host.queries.requireRun(accepted.id)).status), { timeout: 20000 })
  const completed = await f.host.queries.requireRun(accepted.id), artifacts = await f.host.queries.getArtifacts(accepted.id), artifact = artifacts[0]!
  await mkdir(outputDirectory, { recursive: true }); await writeFile(join(outputDirectory, `${label}-actual-run.json`), JSON.stringify({ run: completed, artifacts, submissions: f.submissions }, null, 2))
  expect(completed.status, JSON.stringify(completed.error)).toBe('succeeded')
  expect(completed.inputSnapshot.mode).toMatchObject({ type: expectedMode }); expect(completed.owner).toMatchObject({ kind: 'canvas', workspaceItemId: f.canvas.workspaceItemId, nodeId })
  expect(artifacts).toHaveLength(1); expect(artifact.availability).toBe('available')
  expect(f.submissions).toHaveLength(1)
  const submission = f.submissions[0]!
  expect(submission.path).toBe(expectedMode === 'text_to_image' ? '/v1/images/generations' : '/v1/images/edits'); expect(submission.fields.model).toBe('gpt-image-2')
  expect(submission.files.map(file => file.hash)).toEqual(expectedHashes)
  expect(submission.files.some(file => file.field === 'mask')).toBe(expectedMode === 'edit')
  const hash = String(artifact.metadata.contentHash)
  const observed = (await f.execute('native_observe', { source: { kind: 'generation_run', id: completed.id, revision: completed.revision }, artifactId: artifact.id, expectedContentHash: hash, method: 'original' }, `${label}:observe`)).result as NativeObservationResult
  const bytes = Buffer.from(observed.media[0]!.data, 'base64')
  expect(digest(bytes)).toBe(hash); expect(hash).toBe(submission.outputHash)
  const selected = (await f.image.getNodeView(workflow.id, nodeId)).selection!
  const pinned = await f.image.pinArtifact({ commandId: `${label}:human-adopt`, workflowId: workflow.id, nodeId, runId: completed.id, artifactId: artifact.id, expectedSelectionRevision: selected.revision })
  expect(pinned).toMatchObject({ policy: 'pinned', runId: completed.id, artifactId: artifact.id, availability: 'available' })
  const human = await f.f.repository.applyCanvasCommand({ commandId: `${label}:human-edit`, workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...node, data: { ...node.data, prompt: '人工续改：保留当前采用结果，调整下一次生成。' } }] }] })
  const reopened = await new WorkflowRepository({ dataDirectory: f.f.dataDirectory, assertProjectExists: id => f.f.data.assertExistingWorkflowOwner(id) }).getWorkflow(workflow.id)
  expect(reopened.nodes.find(item => item.id === nodeId)).toMatchObject({ data: { prompt: '人工续改：保留当前采用结果，调整下一次生成。', functionMode: expectedMode === 'edit' ? 'image_editor' : 'generate' } })
  expect(reopened.revision).toBe(human.graphRevision)
  const reopenedStore = new SqliteGenerationRepository(f.f.databasePath)
  try { const projection = await reopenedStore.readAtomicProjection(workflow.id); expect(projection.runs.some(run => run.id === completed.id && run.status === 'succeeded')).toBe(true); expect(projection.selections.find(selection => selection.nodeId === nodeId)).toMatchObject({ policy: 'pinned', artifactId: artifact.id }) } finally { await reopenedStore.close() }
  expect(f.f.notCalled).not.toHaveBeenCalled()
  await mkdir(outputDirectory, { recursive: true }); await writeFile(join(outputDirectory, `${label}-actual-original.png`), bytes)
  proofs.push({ id: label, status: 'Passed', nativeMode: node.data.functionMode, canonicalMode: expectedMode, modelConfigId: node.data.modelConfigId, defaultModelId: f.model.id, workflowId: workflow.id, nodeId, acceptedRunId: accepted.id, completedRunRevision: completed.revision, actualArtifactId: artifact.id, originalHash: hash, originalSizeBytes: bytes.length, inputHashes: expectedHashes, submission, selection: pinned, humanGraphRevision: reopened.revision, durableReopen: true, autonomousModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun', ...extraProof })
}

describe('B05/B06 independent complete native Canvas image chains', () => {
  it('B05 generates a text-only native image with the actual default model and retains editable adopted output', async () => {
    const f = await fixture()
    try {
      const workflow = await f.getWorkflow(f.canvas.workflowId)
      const created = (await f.execute('canvas_create_nodes', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, nodes: [{ key: 'text-only-generate', kind: 'image', position: { x: 0, y: 0 }, imageIntent: 'text_to_image', aspectRatio: '1:1', resolutionTier: '2k', prompt: 'Create a green square in a quiet studio.' }] }, 'text-only:create')).result as CanvasCommandResult
      const nodeId = created.nodeIdentityAssignments[0]!.permanentNodeId
      await finishChain(f, 'B05-text-to-image', nodeId, 'text_to_image', [])
      expect(f.submissions[0]!.fields.size).toBe('1920x1920')
    } finally { await f.close() }
  }, 60000)
  it('B05 creates an ordinary reference-image generate node, generates actual bytes, observes, adopts and permits native human continuation', async () => {
    const f = await fixture()
    try {
      const source = await f.upload('ordinary-reference.png', '#cc4422'), sourceNodeId = await f.seedAsset(source.asset, 'ordinary-reference')
      const workflow = await f.getWorkflow(f.canvas.workflowId)
      const created = (await f.execute('canvas_create_nodes', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, nodes: [{ key: 'ordinary-generate', kind: 'image', position: { x: 420, y: 0 }, imageIntent: 'reference_image', prompt: 'Keep the subject and make the backdrop green.' }] }, 'ordinary:create')).result as CanvasCommandResult
      const nodeId = created.nodeIdentityAssignments[0]!.permanentNodeId, node = created.workflow.nodes.find(item => item.id === nodeId) as WorkflowImageGenerationNode
      expect(node.data.functionMode).toBe('generate'); expect(node.data.modelConfigId).toBe(f.model.id)
      await f.execute('canvas_apply', { workflowId: workflow.id, expectedGraphRevision: created.graphRevision, operations: [{ type: 'connect_edges', edges: [{ id: 'ordinary-reference-edge', sourceNodeId, sourceHandle: 'image', targetNodeId: nodeId, targetHandle: 'referenceImages', order: 0 }] }] }, 'ordinary:connect')
      await finishChain(f, 'B05-ordinary-reference', nodeId, 'image_to_image', [digest(source.bytes)])
    } finally { await f.close() }
  }, 60000)
  it('B05 retains a missing-original reference draft, rejects generation without submission, and continues after filling the same native slot', async () => {
    const f = await fixture()
    try {
      const workflow = await f.getWorkflow(f.canvas.workflowId)
      const created = (await f.execute('canvas_create_nodes', { workflowId: workflow.id, expectedGraphRevision: workflow.revision, nodes: [
        { key: 'retained-upload-slot', kind: 'image_slot', position: { x: 0, y: 0 }, name: 'Fill this original later' },
        { key: 'retained-reference-generator', kind: 'image', position: { x: 420, y: 0 }, imageIntent: 'reference_image', prompt: 'Keep the subject and make the backdrop green.' },
      ] }, 'missing-original:create')).result as CanvasCommandResult
      const slotId = created.nodeIdentityAssignments.find(item => item.draftNodeId === 'retained-upload-slot')!.permanentNodeId
      const nodeId = created.nodeIdentityAssignments.find(item => item.draftNodeId === 'retained-reference-generator')!.permanentNodeId
      await f.execute('canvas_apply', { workflowId: workflow.id, expectedGraphRevision: created.graphRevision, operations: [{ type: 'connect_edges', edges: [{ id: 'retained-reference-edge', sourceNodeId: slotId, sourceHandle: 'image', targetNodeId: nodeId, targetHandle: 'referenceImages', order: 0 }] }] }, 'missing-original:connect')
      const draft = await f.getWorkflow(workflow.id)
      const rejected = (await f.execute('canvas_preflight', { workflowId: workflow.id, nodeId, expectedWorkflowRevision: draft.revision }, 'missing-original:preflight')).result as { ok: boolean; diagnostics: readonly { code: string }[] }
      expect(rejected.ok).toBe(false); expect(rejected.diagnostics.length).toBeGreaterThan(0)
      await expect(f.execute('canvas_generate', { workflowId: workflow.id, nodeId, expectedWorkflowRevision: draft.revision }, 'missing-original:generate')).rejects.toThrow()
      expect(f.submissions).toHaveLength(0)
      expect(await f.getWorkflow(workflow.id)).toEqual(draft)
      const source = await f.upload('filled-later-original.png', '#cc4422')
      const slot = draft.nodes.find(item => item.id === slotId)!
      await f.f.repository.applyCanvasCommand({ commandId: 'missing-original:human-fill', workflowId: workflow.id, expectedGraphRevision: draft.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...slot, type: 'image_asset', data: { assetId: source.asset.id, assetUrl: source.asset.assetUrl, name: source.asset.name, status: source.asset.status, namespace: 'hoodmagic' } }] }] })
      const filled = await f.getWorkflow(workflow.id)
      expect(filled.nodes.map(node => node.id)).toEqual(draft.nodes.map(node => node.id)); expect(filled.edges).toEqual(draft.edges)
      await finishChain(f, 'B05-missing-original-filled-later', nodeId, 'image_to_image', [digest(source.bytes)], { retainedSlotId: slotId, rejectedBeforeFill: rejected, nativeNodeAndEdgeIdsPreserved: true, submissionsBeforeFill: 0 })
    } finally { await f.close() }
  }, 60000)
  it('B06 freezes a separate source and same-size real PNG mask, generates an image_editor output, observes, adopts and permits native human continuation', async () => {
    const f = await fixture()
    try {
      const source = await f.upload('mask-source.png', '#884422'), mask = await f.upload('actual-mask.png', '#ffffff80')
      const sourceNodeId = await f.seedAsset(source.asset, 'mask-source'), maskNodeId = await f.seedAsset(mask.asset, 'mask-original'), workflow = await f.getWorkflow(f.canvas.workflowId)
      const prepared = (await f.execute('canvas_prepare_mask_edit', { workspaceItemId: f.canvas.workspaceItemId, workflowId: workflow.id, expectedGraphRevision: workflow.revision, sourceNodeId, source: { kind: 'asset', assetId: source.asset.id }, expectedSourceHash: digest(source.bytes), maskNodeId, maskSource: { kind: 'asset', assetId: mask.asset.id }, expectedMaskHash: digest(mask.bytes), modelConfigId: f.model.id, prompt: 'Change only the selected area to blue.' }, 'mask:prepare')).result as CanvasCommandResult
      const nodeId = prepared.nodeIdentityAssignments[0]!.permanentNodeId, node = prepared.workflow.nodes.find(item => item.id === nodeId) as WorkflowImageGenerationNode
      expect(node.data).toMatchObject({ functionMode: 'image_editor', invocationInputs: [{ role: 'image', order: 0 }, { role: 'mask', order: 1 }] })
      expect(f.submissions).toHaveLength(0)
      await finishChain(f, 'B06-real-mask-editor', nodeId, 'edit', [digest(source.bytes), digest(mask.bytes)])
    } finally { await f.close() }
  }, 60000)
})

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultProviderConfigurationV5, type VideoToolData } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow, getAssetLibraryKind, type WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { expect, it, vi } from 'vitest'
import type { StoryboardCell, StoryboardDocument, StoryboardGenerationView, StoryboardCellVersion } from '../../shared/workbench/storyboardContracts'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { createMainCoreImageProviderService, lookupImageArtifactInVideoToolData } from '../bootstrap/MainCoreImageProviderService'
import { activateImageProviderRuntimes } from '../bootstrap/MainCoreImageRuntimeComposition'
import { createMainCoreModelDiscoveryReadinessResolver } from '../bootstrap/MainCoreRuntimeSupport'
import { createMainProviderGenerationAdapterRegistry } from '../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from '../bootstrap/MainProviderModelDiscoveryComposition'
import { CredentialStore } from '../credentials/credentialStore'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { resolveGenerationCatalogCapability } from '../features/generation/GenerationCatalogCapabilityResolver'
import { CanvasGenerationApplicationService } from '../features/generation/canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../features/generation/canvas/CanvasGenerationBindingResolver'
import { createCanvasGenerationOwnerResolver } from '../features/generation/canvas/CanvasGenerationOwnerResolver'
import { CanvasGenerationPreflightService } from '../features/generation/canvas/CanvasGenerationPreflightService'
import { CanvasStoryboardCommandService } from '../features/generation/canvas/CanvasStoryboardCommandService'
import { CanvasStoryboardCreationService } from '../features/generation/canvas/CanvasStoryboardCreationService'
import { CanvasStoryboardInputService } from '../features/generation/canvas/CanvasStoryboardInputService'
import { createAuthoritativeImageAssetResolver, createImageGenerationComposition } from '../features/generation/image/imageGenerationComposition'
import { createMainImageExecutionConfiguration } from '../features/generation/image/ImageGenerationRequestPreparerSnapshot'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { ImageArtifactStore } from '../images/imageArtifactStore'
import { ImageReferenceStagingService } from '../images/imageReferenceStagingService'
import { ImageTaskCoordinator } from '../images/imageTaskCoordinator'
import { ImageTaskEventBus } from '../images/imageTaskEventBus'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../media/installations/ProviderInstallationService'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog, type ProviderConfigurationV5CatalogStore, type ProviderConfigurationV5RuntimeCatalogPublicDto } from '../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../media/registry/ProviderCapabilityRegistry'
import { officialVideoCapabilityValues } from '../media/registry/officialVideoManifests'
import { resolveStoryboardBoard } from '../plugins/StoryboardBoard'
import { matchesCanvasRun } from '../workbench/storyboard/StoryboardCanvasOwnership'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { StoryboardDocumentService } from '../workbench/storyboard/StoryboardDocumentService'
import { StoryboardRuntime } from '../workbench/storyboard/StoryboardRuntime'
import * as storyboardIntent from '../workflows/StoryboardCanvasIntent'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const evidenceDirectory = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/storyboard-creative-chain')
const address = (cell: StoryboardCell) => ({ bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId })

async function nativeStoryboardFixture() {
  const f = await templateServiceTestFixture(), directory = f.dataDirectory
  const credentials = new CredentialStore({ filePath: join(directory, 'local-storyboard-credentials.json'), safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(`fixture:${value}`), decryptString: value => value.toString().replace(/^fixture:/u, '') } })
  const catalogStore: ProviderConfigurationV5CatalogStore = {
    read: async () => (await f.data.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(),
    transact: async mutate => {
      let next: ProviderConfigurationV5Catalog | undefined
      await f.data.transact(async data => { next = await mutate(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()); return { ...data, providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']> } })
      if (!next) throw Error('Catalog transaction did not commit.'); return next
    },
  }
  const adapters = createMainProviderGenerationAdapterRegistry(), builtIn = createBuiltInProviderCapabilityRegistryInput()
  const registry = createProviderCapabilityRegistry({ ...builtIn, runtimeAdapterRegistry: adapters, runtimeAdapterRegistrations: adapters.list() }), support = createBuiltInModelSupportDescriptors(builtIn.modelPresets)
  const configuration = new MediaConfigurationV5Service({ catalogStore, credentialStore: credentials, registry, modelSupportDescriptors: support, modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(f.data) })
  const submissions: { path: string; fields: Record<string, string>; inputs: { field: string; sha256: string; sizeBytes: number }[]; outputSha256: string }[] = []
  let held: Promise<void> | undefined
  const providerFetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (!init?.method || init.method === 'GET') return Response.json({ data: [{ id: 'gpt-image-2' }] })
    expect(init.body).toBeInstanceOf(FormData)
    const fields: Record<string, string> = {}, inputs: { field: string; sha256: string; sizeBytes: number }[] = []
    for (const [key, value] of (init.body as FormData).entries()) {
      if (typeof value === 'string') fields[key] = value
      else { const bytes = new Uint8Array(await value.arrayBuffer()); inputs.push({ field: key, sha256: digest(bytes), sizeBytes: bytes.length }) }
    }
    const [width, height] = fields.size!.split('x').map(Number)
    const output = await sharp({ create: { width: width!, height: height!, channels: 3, background: '#18a999' } }).png().toBuffer()
    submissions.push({ path: new URL(String(url)).pathname, fields, inputs, outputSha256: digest(output) })
    await held
    return Response.json({ data: [{ b64_json: output.toString('base64') }] })
  })
  const provider = createMainCoreImageProviderService({ dataStore: f.data, credentialStore: credentials, resolveRuntimeBinding: id => configuration.resolveRuntimeBinding(id, 'image'), generationAdapterRegistry: adapters, providerFetch })
  activateImageProviderRuntimes(adapters, 'chat', provider)
  const discovery = createMainProviderModelDiscoveryService({ getDataStore: () => f.data, getMediaConfigurationV5Service: () => configuration, registry, modelSupportRegistry: new ModelSupportRegistry(support), createDefaultCatalog: createDefaultProviderConfigurationV5, providerFetch })
  const installations = new ProviderInstallationService({ mediaConfigurationV5Service: configuration, providerModelDiscoveryService: discovery }), { registryFingerprint } = await installations.listProviderDefinitions()
  const installation = await installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'official', displayName: 'Local Storyboard fixture', url: 'https://api.openai.com/v1', apiKey: 'fixture-key' })
  const models = await installations.previewProviderModels({ providerInstallationId: installation.id }), selected = models.items.find(item => item.upstreamModel === 'gpt-image-2')!
  const model = (await installations.addSelectedProviderModels({ registryFingerprint, providerInstallationId: installation.id, previewToken: models.previewToken, selectedModelIds: [selected.id] })).models[0]!
  await installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'image', modelConfigId: model.id })
  // This reviewed video catalog fixture is used only to compile/retain native
  // Canvas shot recipes. There is no video executor or video supplier request.
  const catalog = async (): Promise<ProviderConfigurationV5RuntimeCatalogPublicDto> => {
    const actual = await configuration.listRuntimeCatalog()
    return { ...actual, providerProfiles: [...actual.providerProfiles, { id: 'local-video-profile', providerDefinitionId: 'bailian', name: 'Local reviewed Wan', enabled: true }],
      providerConnections: [...actual.providerConnections, { id: 'local-video-connection', providerProfileId: 'local-video-profile', slotId: 'generation', enabled: true, endpoint: { status: 'configured' }, credential: { fields: [], complete: true, usable: true }, configurationStatus: { state: 'complete' } }],
      mediaModelConfigs: [...actual.mediaModelConfigs, { id: 'local-video-model', providerConnectionId: 'local-video-connection', mediaKind: 'video', label: 'Local reviewed Wan', upstreamModel: 'wan2.6-r2v-flash', adapterId: 'bailian.wan', contractVersion: 1, capabilitySchemaId: 'capability.bailian.wan.v1', capabilityValues: officialVideoCapabilityValues('wan2.6-r2v-flash')!, enabled: true, buildStatus: { state: 'supported' }, configurationStatus: { state: 'complete' }, connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' }, runtimeReadiness: { state: 'ready' }, surfaceAvailability: { chat: { state: 'ready' }, canvas: { state: 'ready' } } }],
    }
  }
  const database = f.database as SqliteGenerationRepository
  const store = new Proxy(database, { get(target, key) { if (key === 'close') return async () => {}; const value: unknown = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
  const getWorkflow = (id: string) => f.repository.getWorkflow(id)
  const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow, getRuntimeCatalog: catalog, reconcileDelayMs: 0,
    resolveCanvasOwner: createCanvasGenerationOwnerResolver(async () => (await f.data.readStrict()).workspaceItems) })
  const lookup = async (id: string) => lookupImageArtifactInVideoToolData(await f.data.readStrict(), id)
  const resolveAsset = createAuthoritativeImageAssetResolver({ readData: () => f.data.readStrict(), lookupOwnedArtifact: lookup, isLocalAsset: asset => getAssetLibraryKind(asset) === 'local' })
  const staging = new ImageReferenceStagingService({ directory: join(directory, 'references'), artifactDirectory: join(directory, 'image-artifacts'),
    additionalArtifactDirectories: [join(directory, 'local-assets')], lookupArtifact: lookup, readArtifact: artifact => readFile(artifact.filePath), readTasks: async () => (await f.data.readStrict()).imageTasks })
  const coordinator = new ImageTaskCoordinator({ dataStore: f.data, providerService: provider, stagingService: staging, artifactStore: new ImageArtifactStore({ directory: join(directory, 'image-artifacts') }), eventBus: new ImageTaskEventBus() })
  const composition = createImageGenerationComposition({ getHost: () => host, dataDirectory: directory, getWorkflow, resolveAsset, runtimeV2Enabled: true,
    legacyRuns: { getRun: (workflowId, runId) => f.repository.getRun(workflowId, runId) }, resolveActiveText: async () => undefined,
    resolveRuntimeBinding: async id => createMainImageExecutionConfiguration(await configuration.resolveRuntimeBinding(id, 'image')),
    getRegistration: () => ({ coordinator, dataStore: f.data, readArtifact: artifact => readFile(artifact.filePath), downloadAsset: f.notCalled, staging }),
    getReferenceResolverOptions: () => { throw Error('Unexpected legacy reference lookup.') },
  })
  composition.registerRuntime()
  const image = composition.getRuntime()
  activateImageProviderRuntimes(adapters, 'canvas', image)
  const library = new WorkbenchLibraryService({ ...f.library.dependencies, transactData: update => f.data.transact(update), dialog: f.dialog as never })
  type RuntimeDependencies = ConstructorParameters<typeof StoryboardRuntime>[0]
  const storyboard = new StoryboardRuntime({ store: f.store, host, library, catalog, image, text: {} as RuntimeDependencies['text'], audioArtifacts: {} as RuntimeDependencies['audioArtifacts'], resolveAudioBinding: f.notCalled, resolveVideoBinding: f.notCalled, validateAudioReferences: f.notCalled, readImage: composition.readArtifact })
  const projects = new CreativeProjectService(f.store, f.data), created = await projects.createProject({ operationId: 'native-storyboard-project', title: 'Native Storyboard chain', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const task = await projects.createTask({ operationId: 'native-storyboard-canvas', projectId: created.projectId, kind: 'canvas', title: 'Explicit Storyboard Canvas' }) as { workspaceItemId: string }
  const workflow = await f.repository.getPrimaryWorkflow(task.workspaceItemId, createCanvasPrimaryWorkflow)
  const resolveCanvasWorkspace = async (id: string) => { if (id !== task.workspaceItemId) throw Error('Wrong native Canvas owner.'); return { workspaceItemId: id, workflowId: workflow.id, workflowOwnerId: workflow.projectId } }
  const inputs = new CanvasStoryboardInputService({ runtime: storyboard, store: f.store, resolveCanvasWorkspace }, async node => resolveGenerationCatalogCapability(node, await catalog()))
  const canvasCommands = new CanvasStoryboardCommandService({ inputs, workflows: f.repository, queries: host.queries, resolveCanvasWorkspace, defaultVideoModelConfigId: async () => 'local-video-model' })
  const canvasCreate = new CanvasStoryboardCreationService({ store: f.store, documents: storyboard.documents, workflows: f.repository, resolveCanvasWorkspace })
  storyboard.registerCanvasApi({ ...canvasCommands, createStoryboardOnCanvas: canvasCreate.create }); host.registerStoryboardSnapshotValidator(inputs.validateRun)
  const core = { readVideoToolData: () => f.data.readStrict(), getVideoToolDataDir: () => directory, getStoryboardRuntime: () => storyboard, getWorkbenchLibraryService: () => library, getWorkbenchTemplateService: () => f.service, getMediaConfigurationV5Service: () => configuration } as unknown as MainCoreRuntime
  const getAsset = async (id: string) => {
    const asset = (await f.data.readStrict()).assetCache.items.find(item => item.id === id)
    if (!asset || asset.status !== 'Active' || asset.assetType !== 'Image' || !asset.contentHash) throw Error('Missing native image reference.')
    return asset
  }
  const preflight = new CanvasGenerationPreflightService({ getWorkflow, storyboard: inputs,
    bindings: new CanvasGenerationBindingResolver({ queries: host.queries, getAsset }),
    resolveCatalogCapability: async node => resolveGenerationCatalogCapability(node, await catalog()),
    resolveStaticAssetContentIdentity: async ({ assetId }) => (await resolveAsset(assetId))?.contentIdentity,
    resolveAssetMediaKind: async ({ assetId }) => (await resolveAsset(assetId))?.assetType === 'Image' ? 'image' : undefined,
  })
  const application = new CanvasGenerationApplicationService({ preflight, generationHost: host })
  storyboard.registerCanvasIntents({ workflows: f.repository, application,
    resolveBoard: ({ bookId }) => resolveStoryboardBoard(bookId, created.projectId, projects, core, f.repository) })
  await storyboard.initialize()
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as MainWorkflowRuntime, chatText = new ChatTextService({ store: f.store, chatExists: async () => false })
  const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as never })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, deliveryVerifier: verifier })
  const harness = new CreativeHarnessService({ projects, ports, directory: join(directory, 'creative'), animation: {} as never, extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  const execute = (name: string, input: unknown, operationId: string) => harness.business.execute(name, input, { ...created, operationId })
  return { f, directory, database, host, storyboard, projects, gates: harness.gates, created, model, catalog, library, workflow, task, canvasCommands, inputs, verifier, execute, submissions, providerFetch,
    hold: (gate: Promise<void> | undefined) => { held = gate },
    close: async () => { await harness.close(); await storyboard.dispose(); await coordinator.dispose(); await host.dispose(); await library.dispose(); await f.close() },
  }
}

it('keeps formal Storyboard identities stable through human cell edits and rejects a stale guard', async () => {
  const f = await templateServiceTestFixture()
  try {
    const documents = new StoryboardDocumentService(f.store, () => {})
    const created = await documents.create({ commandId: 'native-chain-create', title: 'Native creative Storyboard chain' })
    const cell = created.cells.find(item => created.columns.find(column => column.columnId === item.columnId)?.kind === 'text')!
    const command = { clientId: 'human-native-editor', bookId: created.book.bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: cell.valueRevision }] }, operation: { kind: 'setCellValue' as const, cellId: cell.cellId, value: { kind: 'text' as const, text: 'Human authored one stable cell.' } } }
    await documents.apply({ ...command, commandId: 'native-human-cell' })
    await expect(documents.apply({ ...command, commandId: 'native-stale-human-cell' })).rejects.toThrow()
    const current = await documents.get(created.book.bookId)
    expect(current.cells.find(item => item.cellId === cell.cellId)).toMatchObject({ bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, valueRevision: cell.valueRevision + 1, value: command.operation.value })
    expect(current.cells.filter(item => item.cellId !== cell.cellId)).toEqual(created.cells.filter(item => item.cellId !== cell.cellId))
    expect(f.notCalled).not.toHaveBeenCalled()
  } finally { await f.close() }
})

it('changes only the guarded third shot camera text, preserving the adopted main image and dialogue on native takeover and reopen, with zero submissions', async () => {
  const a = await nativeStoryboardFixture()
  try {
    const initial = (await a.execute('storyboard_create', { title: 'Third shot motion only' }, 'third-shot-book')).result as StoryboardDocument
    const bookId = initial.book.bookId
    const native = a.storyboard.documents
    let seq = 0
    const read = async () => (await a.execute('storyboard_read', { bookId }, `third-shot-read-${++seq}`)).result as StoryboardDocument
    await native.apply({ commandId: 'human-add-shots', clientId: 'editor', bookId, guard: { structureRevision: initial.book.structureRevision }, operation: { kind: 'insertRows', count: 2 } })
    const seeded = await native.get(bookId)
    expect(seeded.rows).toHaveLength(3)
    const rowId = seeded.rows[2]!.rowId
    const camera = seeded.columns.find(col => col.kind === 'motion' && col.binding.kind === 'prompt' && col.binding.role === 'camera')!
    const dialogue = seeded.columns.find(col => col.binding.kind === 'prompt' && col.binding.role === 'dialogue')!
    const image = seeded.columns.find(col => col.kind === 'image' && col.binding.kind === 'reference' && col.binding.role === 'reference_image')!
    const cell = (doc: StoryboardDocument, columnId: string, ownerId = rowId) => doc.cells.find(item => item.rowId === ownerId && item.columnId === columnId)!
    const firstShotCamera = cell(seeded, camera.columnId, seeded.rows[0]!.rowId)
    const shotCamera = cell(seeded, camera.columnId), shotDialogue = cell(seeded, dialogue.columnId), shotImage = cell(seeded, image.columnId)
    const dialogueText = 'Keep the lantern lit until morning.'
    const oldMotion = 'Static camera, locked frame.'
    const motionValue = { kind: 'motion', text: oldMotion, slots: [] } as const
    await native.apply({ commandId: 'human-seed-shot-bodies', clientId: 'editor', bookId,
      guard: { cells: [shotCamera, firstShotCamera, shotDialogue].map(({ cellId, valueRevision }) => ({ cellId, expectedValueRevision: valueRevision })) },
      operation: { kind: 'batchSetValues', values: [{ cellId: shotCamera.cellId, value: motionValue }, { cellId: firstShotCamera.cellId, value: motionValue }, { cellId: shotDialogue.cellId, value: { kind: 'text', text: dialogueText } }] } })
    const originalBytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#5577aa' } }).png().toBuffer()
    const path = join(a.directory, 'third-shot-main.png')
    await writeFile(path, originalBytes)
    const importId = 'third-shot-original-import'
    await a.library.importGranted({ operationId: importId, target: { scope: { kind: 'local' }, folderId: null } }, [{ kind: 'path', path }])
    await vi.waitFor(async () => expect((await a.library.batches.get(importId)).state).toBe('completed'))
    const imported = (await a.library.batches.get(importId)).items[0]!
    const { entry, placements } = await a.library.sources.requireEntry(imported.entryId!)
    const placement = placements.find(item => item.id === imported.placementId)!
    await a.projects.commit('third-shot-library-link', {}, [{ kind: 'link', id: 'third-shot-library-link', projectId: a.created.projectId, expectedRevision: 0,
      value: { objectKind: 'library_entry', objectId: entry.id, parentId: placement.id, relation: 'owned', access: 'write' } }], null)
    await a.execute('storyboard_attach_library', { target: address(shotImage), expectedValueRevision: shotImage.valueRevision, role: 'reference_image',
      entryId: entry.id, placementId: placement.id, expectedEntryRevision: entry.revision, expectedPlacementRevision: placement.revision }, 'third-shot-attach-original')
    const observed = await read()
    const observedCamera = cell(observed, camera.columnId), observedMain = cell(observed, image.columnId)
    if (observedMain.value.kind !== 'media') throw Error('Third shot must start with adopted media.')
    const versionId = observedMain.value.slots[0]?.selectedVersionId
    expect(versionId).toBeTruthy()
    const original = await a.f.store.workbench({ type: 'getStoryboardVersion', input: { versionId: versionId!, cellId: observedMain.cellId } })
    expect(original?.mediaSource?.contentId).toBeTruthy()
    expect((await a.library.managed.resolve(original!.mediaSource!.contentId)).content.sha256).toBe(digest(originalBytes))
    expect(cell(observed, dialogue.columnId).value).toEqual({ kind: 'text', text: dialogueText })
    // The user moves the captured third shot to the front; never retarget by current row index.
    await native.apply({ commandId: 'human-reorder-shots', clientId: 'editor', bookId, guard: { structureRevision: observed.book.structureRevision },
      operation: { kind: 'moveRows', rowIds: [rowId, ...observed.rows.filter(row => row.rowId !== rowId).map(row => row.rowId)] } })
    const before = await native.get(bookId)
    expect(before.rows[0]!.rowId).toBe(rowId)
    const motionText = 'Slow dolly in toward the lantern.'
    const edit = { bookId, guard: { cells: [{ cellId: observedCamera.cellId, expectedValueRevision: observedCamera.valueRevision }] },
      operation: { kind: 'setCameraMotionText', cellId: observedCamera.cellId, text: motionText } }
    const receipt = await a.execute('storyboard_apply', edit, 'third-shot-camera')
    expect(receipt.phase).toBe('completed')
    const after = await native.get(bookId)
    const edited = cell(after, camera.columnId)
    expect(edited).toMatchObject({ cellId: shotCamera.cellId, rowId, value: { ...motionValue, text: motionText }, valueRevision: observedCamera.valueRevision + 1, draftRevision: observedCamera.draftRevision, draft: observedCamera.draft })
    expect(after.rows).toEqual(before.rows)
    expect(after.cells.filter(item => item.cellId !== edited.cellId)).toEqual(before.cells.filter(item => item.cellId !== edited.cellId))
    const compile = (operationId: string) => a.execute('storyboard_compile_shot', { bookId, rowId, overrides: { configuration: { modelConfigId: 'local-video-model' } } }, operationId)
    expect((await compile('third-shot-compile')).result).toMatchObject({ bookId, rowId, state: 'incompatible', prompt: '',
      diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'storyboard_prompt_invalid' })]),
      segments: expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining(motionText) }),
        expect.objectContaining({ text: expect.stringContaining(dialogueText) })]),
      references: [expect.objectContaining({ cellId: observedMain.cellId, versionId, source: original!.mediaSource })] })
    const humanText = 'Continue the dolly, then stop on the lantern.'
    await native.apply({ commandId: 'human-takes-over-camera', clientId: 'editor', bookId, guard: { cells: [{ cellId: edited.cellId, expectedValueRevision: edited.valueRevision }] },
      operation: { kind: 'setCellValue', cellId: edited.cellId, value: { ...motionValue, text: humanText } } })
    await expect(a.execute('storyboard_apply', { ...edit, guard: { cells: [{ cellId: edited.cellId, expectedValueRevision: edited.valueRevision }] } }, 'third-shot-stale-camera'))
      .rejects.toMatchObject({ code: 'storyboard_revision_conflict', outcome: 'not_executed' })
    expect(await a.execute('storyboard_apply', edit, 'third-shot-camera')).toEqual(receipt)
    const readBack = await read()
    expect(cell(readBack, camera.columnId).value).toEqual({ ...motionValue, text: humanText })
    expect(readBack.cells.filter(item => item.cellId !== edited.cellId)).toEqual(after.cells.filter(item => item.cellId !== edited.cellId))
    const reopened = new SqliteGenerationRepository(a.f.databasePath)
    try {
      expect(await new StoryboardDocumentService(reopened, () => {}).get(bookId)).toEqual(readBack)
      expect(await reopened.workbench({ type: 'getStoryboardVersion', input: { versionId: versionId!, cellId: observedMain.cellId } })).toEqual(original)
    } finally { await reopened.close() }
    expect(await a.gates.list(a.created.projectId)).toEqual([])
    expect(a.submissions).toEqual([])
    expect(a.f.notCalled).not.toHaveBeenCalled()
  } finally { await a.close() }
}, 30000)

it('executes a formal cell image chain with independent draft bytes, stale-context refusal, candidate adoption, human revisions and native Canvas detach boundaries', async () => {
  const a = await nativeStoryboardFixture()
  const submit = vi.spyOn(storyboardIntent, 'submitStoryboardCanvasIntent')
  let release: (() => void) | undefined
  try {
    const document = (await a.execute('storyboard_create', { title: 'Formal native storyboard' }, 'creative-chain-book')).result as StoryboardDocument
    const bookId = document.book.bookId, imageCell = document.cells.find(item => document.columns.find(column => column.columnId === item.columnId)?.kind === 'image')!
    const contextCell = document.cells.find(item => item.rowId === imageCell.rowId && document.columns.find(column => column.columnId === item.columnId)?.binding.kind === 'prompt')!
    const target = address(imageCell)
    let readSequence = 0
    const read = async () => (await a.execute('storyboard_read', { bookId }, `read:${++readSequence}`)).result as StoryboardDocument
    const currentCell = async () => (await read()).cells.find(cell => cell.cellId === target.cellId)!
    const contextValue = 'Adopted shot: one small boat on a quiet lake.'
    await a.execute('storyboard_apply', { bookId, guard: { cells: [{ cellId: contextCell.cellId, expectedValueRevision: contextCell.valueRevision }] }, operation: { kind: 'setCellValue', cellId: contextCell.cellId, value: { kind: 'text', text: contextValue } } }, 'creative-chain-context')
    const originals: { name: string; bytes: Buffer; filePath: string }[] = []
    for (const [name, color] of [['adopted-body.png', '#5577aa'], ['independent-draft.png', '#aa7755'], ['human-replacement.png', '#bb44aa']] as const) {
      const bytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: color } }).png().toBuffer(), filePath = join(a.directory, name)
      await writeFile(filePath, bytes); originals.push({ name, bytes, filePath })
    }
    const acceptedImport = await a.library.importGranted({ operationId: 'creative-chain-originals', target: { scope: { kind: 'local' }, folderId: null } }, originals.map(item => ({ kind: 'path', path: item.filePath })))
    expect(acceptedImport).toBeDefined()
    await vi.waitFor(async () => expect((await a.library.batches.get('creative-chain-originals')).state).toBe('completed'))
    const batch = await a.library.batches.get('creative-chain-originals'), selections = []
    for (const item of batch.items) {
      const source = await a.library.sources.requireEntry(item.entryId!), placement = source.placements.find(value => value.id === item.placementId)!
      selections.push({ entryId: source.entry.id, placementId: placement.id, expectedEntryRevision: source.entry.revision, expectedPlacementRevision: placement.revision })
      await a.projects.commit(`project-input:${item.id}`, {}, [{ kind: 'link', id: `project-input:${item.id}`, projectId: a.created.projectId, expectedRevision: 0, value: { objectKind: 'library_entry', objectId: source.entry.id, parentId: placement.id, relation: 'owned', access: 'write' } }], null)
    }
    await a.execute('storyboard_attach_library', { target, expectedValueRevision: imageCell.valueRevision, role: 'reference_image', ...selections[0] }, 'creative-chain-body')
    const body = await currentCell()
    if (body.value.kind !== 'media') throw Error('Expected actual adopted media.')
    const slotId = body.value.slots[0]!.slotId, bodyVersionId = body.value.slots[0]!.selectedVersionId!
    await a.execute('storyboard_apply', { bookId, guard: { cells: [{ cellId: imageCell.cellId, expectedDraftRevision: body.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: imageCell.cellId, draft: { prompt: 'Render a cinematic lake shot.', mode: 'image_to_image', parameters: { aspectRatio: '1:1', resolution: '2k', quality: 'high', outputFormat: 'png', count: 1 }, contextSelections: [contextCell.cellId], mediaSelections: [] } } }, 'creative-chain-draft')
    const beforeReference = await currentCell()
    await a.execute('storyboard_draft_attach_library', { target, expectedDraftRevision: beforeReference.draftRevision, ...selections[1] }, 'creative-chain-draft-original')
    const referenced = await currentCell(), previews = (await a.execute('storyboard_draft_previews', target, 'creative-chain-reference-preview')).result as { source: { contentId: string } }[]
    expect(referenced.value).toEqual(body.value); expect(referenced.valueRevision).toBe(body.valueRevision)
    expect(referenced.draftRevision).toBe(beforeReference.draftRevision + 1)
    expect(previews).toHaveLength(1); expect((await a.library.managed.resolve(previews[0]!.source.contentId)).content.sha256).toBe(digest(originals[1]!.bytes))
    const firstPreflight = (await a.execute('storyboard_preflight', target, 'creative-chain-first-preflight')).result as { contextToken: string; diagnostics: unknown[] }
    expect(firstPreflight.diagnostics).toEqual([]); expect(a.submissions).toHaveLength(0)
    const beforeHuman = await read(), humanContext = beforeHuman.cells.find(item => item.cellId === contextCell.cellId)!
    const manualText = 'Human revised one shot: the same boat beside a lighthouse.'
    await a.storyboard.documents.apply({ commandId: 'human-context-before-submit', clientId: 'actual-human-editor', bookId, guard: { cells: [{ cellId: humanContext.cellId, expectedValueRevision: humanContext.valueRevision }] }, operation: { kind: 'setCellValue', cellId: humanContext.cellId, value: { kind: 'text', text: manualText } } })
    await expect(a.execute('storyboard_generate', { target, expectedValueRevision: referenced.valueRevision, expectedDraftRevision: referenced.draftRevision, expectedContextToken: firstPreflight.contextToken }, 'creative-chain-stale-context')).rejects.toMatchObject({ code: 'storyboard_input_changed', outcome: 'not_executed', diagnostics: [{ path: '$.expectedContextToken', effect: 'none' }] })
    expect(a.submissions).toHaveLength(0)
    expect((await a.projects.get('operation', 'creative-chain-stale-context'))?.value.phase).toBe('rejected')
    expect(await a.gates.list(a.created.projectId)).toEqual([])
    const freshPreflight = (await a.execute('storyboard_preflight', target, 'creative-chain-fresh-preflight')).result as { contextToken: string; diagnostics: unknown[] }
    expect(freshPreflight.contextToken).not.toBe(firstPreflight.contextToken)
    const gate = new Promise<void>(resolve => { release = resolve }); a.hold(gate)
    const admitted = await a.execute('storyboard_generate', { target, expectedValueRevision: referenced.valueRevision, expectedDraftRevision: referenced.draftRevision, expectedContextToken: freshPreflight.contextToken }, 'creative-chain-generate')
    const accepted = admitted.result as StoryboardGenerationView
    await vi.waitFor(() => expect(a.submissions).toHaveLength(1), { timeout: 15000 })
    // A native human changes only this cell while its frozen request is in flight.
    await a.storyboard.media.attachLibrary({ commandId: 'human-cell-during-generation', target, expectedValueRevision: referenced.valueRevision, role: 'reference_image', slotId, ...selections[2]! })
    const manualCell = await currentCell()
    release?.(); release = undefined; a.hold(undefined)
    await vi.waitFor(async () => expect((await a.storyboard.generations.get({ commandId: 'creative-chain-generate', target }))?.state).toBe('succeeded'), { timeout: 20000 })
    const completed = (await a.execute('storyboard_generation_read', { target, existingCommandId: 'creative-chain-generate' }, 'creative-chain-observe')).result as StoryboardGenerationView
    const run = await a.host.queries.requireRun(accepted.runId!), artifacts = await a.host.queries.getArtifacts(run.id)
    // The cell still owns the frozen request; the native board owns execution.
    expect(submit).toHaveBeenCalledTimes(1)
    const { command } = submit.mock.calls[0]![1]
    expect(command.owner).toEqual({ kind: 'storyboard', ...target })
    expect(command.inputSnapshot).toMatchObject({ mode: { type: 'image_to_image', input: { kind: 'managed_input', contentHash: digest(originals[1]!.bytes) } } })
    const record = await a.f.store.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: command.commandId, canvasRunId: run.id } })
    expect(record?.view.target).toEqual(target)
    expect(record?.frozenInput).toMatchObject({ inputSnapshot: command.inputSnapshot })
    expect(matchesCanvasRun(record!, run)).toBe(true)
    expect(run.owner).toEqual({ kind: 'canvas', workspaceItemId: a.task.workspaceItemId, workflowId: a.workflow.id, nodeId: run.nodeId })
    expect(run.status).toBe('succeeded'); expect(artifacts).toHaveLength(1)
    expect(run.configurationSnapshot.modelConfigId).toBe(a.model.id)
    expect(run.inputSnapshot).toMatchObject({ mode: { type: 'image_to_image', input: { kind: 'asset', contentHash: digest(originals[1]!.bytes) } } })
    expect(a.submissions[0]).toMatchObject({ path: '/v1/images/edits', fields: { model: 'gpt-image-2', prompt: `${manualText}\n\nRender a cinematic lake shot.`, quality: 'high', output_format: 'png', n: '1' }, inputs: [{ sha256: digest(originals[1]!.bytes), sizeBytes: originals[1]!.bytes.length }] })
    expect(JSON.stringify(a.submissions)).not.toContain('human-replacement.png')
    const afterGeneration = await currentCell()
    expect(afterGeneration.value).toEqual(manualCell.value); expect(afterGeneration.valueRevision).toBe(manualCell.valueRevision)
    expect(afterGeneration.draft).toEqual(referenced.draft); expect(afterGeneration.draftRevision).toBe(referenced.draftRevision)
    const candidates = (await a.execute('storyboard_cell_versions', target, 'creative-chain-versions')).result as StoryboardCellVersion[]
    const generated = candidates.find(version => version.versionId === completed.versionIds[0])!
    expect(generated).toMatchObject({ cellId: target.cellId, sourceRunId: run.id, sourceArtifactId: artifacts[0]!.id, frozenInputId: 'creative-chain-generate', origin: 'generation', mediaSource: { mediaKind: 'image' } })
    expect(candidates.some(version => version.versionId === bodyVersionId)).toBe(true)
    const resultOriginal = await a.library.managed.resolve(generated.mediaSource!.contentId), resultBytes = await readFile(resultOriginal.filePath)
    expect(digest(resultBytes)).toBe(a.submissions[0]!.outputSha256)
    const { data: pixels, info } = await sharp(resultBytes).raw().toBuffer({ resolveWithObject: true })
    expect(info.width).toBe(1920); expect(info.height).toBe(1920); expect([...pixels.subarray(0, 3)]).toEqual([24, 169, 153])
    for (const [operationId, versionId] of [['creative-chain-adopt-generated', generated.versionId], ['creative-chain-select-original', bodyVersionId], ['creative-chain-select-generated', generated.versionId]] as const) {
      const current = await currentCell()
      await a.execute('storyboard_apply', { bookId, guard: { cells: [{ cellId: current.cellId, expectedValueRevision: current.valueRevision }] }, operation: { kind: 'adoptCellVersion', cellId: current.cellId, slotId, versionId } }, operationId)
      expect((await currentCell()).value).toMatchObject({ kind: 'media', slots: [{ slotId, selectedVersionId: versionId }] })
    }
    expect(a.submissions).toHaveLength(1)
    const collected = await a.execute('delivery_collect', { sourceOperationId: 'creative-chain-generate' }, 'creative-chain-collected')
    expect(collected).toMatchObject({ phase: 'completed', execution: 'succeeded', delivery: 'ready' })
    const beforeCanvas = await read(), additions = []
    for (const suffix of ['restore', 'retain']) {
      const workflow = await a.f.repository.getWorkflow(a.workflow.id)
      const added = (await a.execute('storyboard_add_canvas', { bookId, workspaceItemId: a.task.workspaceItemId, expectedGraphRevision: workflow.revision, rowIds: [target.rowId], createVideoNodes: true }, `creative-chain-canvas-${suffix}`)).result as { nodeId: string; createdVideoNodeIds: string[]; graphRevision: number }
      additions.push(added)
      const linked = await a.f.repository.getWorkflow(a.workflow.id)
      expect(linked.edges).toContainEqual(expect.objectContaining({ sourceNodeId: added.nodeId, targetNodeId: added.createdVideoNodeIds[0], targetHandle: 'shotInput', binding: expect.objectContaining({ bookId, rowId: target.rowId, mode: 'storyboard_row' }) }))
      expect((linked.nodes.find(node => node.id === added.nodeId) as { data: { bookId: string } }).data.bookId).toBe(bookId)
    }
    let graph = await a.f.repository.getWorkflow(a.workflow.id)
    const restoreNodeId = additions[0]!.createdVideoNodeIds[0]!, retainNodeId = additions[1]!.createdVideoNodeIds[0]!
    const restoreNode = graph.nodes.find(node => node.id === restoreNodeId) as WorkflowVideoGenerationNode
    // A newly created native target has no historical localDraft. Its native
    // restore action clears the recipe while retaining the real target/model.
    expect(restoreNode.data.storyboardInput?.localDraft).toBeUndefined()
    expect(await a.canvasCommands.previewCanvasStoryboardInput({ workflowId: graph.id, nodeId: retainNodeId }))
      .toMatchObject({ state: 'incompatible', prompt: '' })
    const updated = await a.f.repository.applyCanvasCommand({ commandId: 'explicit-target-prompt', workflowId: graph.id,
      expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: graph.nodes.flatMap(node =>
        node.id === retainNodeId && node.type === 'video_generation' ? [{ ...node, data: { ...node.data,
          storyboardInput: { ...node.data.storyboardInput, overrides: { prompt: { mode: 'replace' as const, text: 'Pan across the lake' } } } } }] : []) }] })
    graph = updated.workflow
    expect(await a.canvasCommands.previewCanvasStoryboardInput({ workflowId: graph.id, nodeId: retainNodeId }))
      .toMatchObject({ state: 'ready', prompt: 'Pan across the lake' })
    await a.execute('storyboard_detach_canvas', { workflowId: graph.id, nodeId: restoreNodeId, expectedGraphRevision: graph.revision, mode: 'restore_local' }, 'creative-chain-restore-local')
    graph = await a.f.repository.getWorkflow(graph.id)
    expect(graph.nodes.find(node => node.id === restoreNodeId)).toMatchObject({ id: restoreNodeId, type: 'video_generation', data: { label: restoreNode.data.label, modelConfigId: 'local-video-model', prompt: '', generationMode: 'reference', resolution: '720p', ratio: '16:9', duration: 5 } })
    expect((graph.nodes.find(node => node.id === restoreNodeId) as WorkflowVideoGenerationNode).data.storyboardInput).toBeUndefined()
    expect(graph.edges.filter(edge => edge.targetNodeId === restoreNodeId)).toHaveLength(0)
    const beforeRetain = await a.canvasCommands.previewCanvasStoryboardInput({ workflowId: graph.id, nodeId: retainNodeId })
    const retainRequest = { workflowId: graph.id, nodeId: retainNodeId, expectedGraphRevision: graph.revision, mode: 'retain_effective' as const }
    await a.execute('storyboard_detach_canvas', retainRequest, 'creative-chain-retain-effective')
    graph = await a.f.repository.getWorkflow(graph.id)
    const retained = graph.nodes.find(node => node.id === retainNodeId) as WorkflowVideoGenerationNode, snapshotId = retained.data.storyboardInput!.retainedSnapshotId!
    expect(snapshotId).toBeTruthy(); expect(graph.edges.filter(edge => edge.targetNodeId === retainNodeId)).toHaveLength(0)
    const storedSnapshot = await a.f.store.workbench({ type: 'getStoryboardShotSnapshot', input: { snapshotId } })
    expect(storedSnapshot).toMatchObject({ bookId, rowId: target.rowId, contentIds: [generated.mediaSource!.contentId] })
    expect(await read()).toEqual(beforeCanvas)
    const currentContext = (await read()).cells.find(cell => cell.cellId === contextCell.cellId)!
    await a.storyboard.documents.apply({ commandId: 'human-after-canvas-detach', clientId: 'actual-human-editor', bookId, guard: { cells: [{ cellId: currentContext.cellId, expectedValueRevision: currentContext.valueRevision }] }, operation: { kind: 'setCellValue', cellId: currentContext.cellId, value: { kind: 'text', text: 'New live shot after retaining the old native recipe.' } } })
    const afterRetain = await a.canvasCommands.previewCanvasStoryboardInput({ workflowId: graph.id, nodeId: retainNodeId })
    expect(afterRetain.prompt).toEqual(beforeRetain.prompt); expect(afterRetain.semanticHash).toEqual(beforeRetain.semanticHash)
    expect((await a.host.queries.requireRun(run.id)).inputSnapshot).toEqual(run.inputSnapshot)
    await expect(a.execute('storyboard_detach_canvas', { ...retainRequest, mode: 'restore_local' }, 'creative-chain-stale-detach')).rejects.toMatchObject({ code: 'workflow_revision_conflict', outcome: 'not_executed', diagnostics: [{ path: '$.expectedGraphRevision', effect: 'none' }] })
    expect((await a.projects.get('operation', 'creative-chain-stale-detach'))?.value.phase).toBe('rejected')
    expect(await a.gates.list(a.created.projectId)).toEqual([])
    await a.execute('storyboard_detach_canvas', { workflowId: graph.id, nodeId: retainNodeId, expectedGraphRevision: graph.revision, mode: 'restore_local' }, 'creative-chain-restore-retained-local')
    graph = await a.f.repository.getWorkflow(graph.id)
    expect((graph.nodes.find(node => node.id === retainNodeId) as WorkflowVideoGenerationNode).data.storyboardInput).toBeUndefined()
    const persistedDocument = await read(), cold = new SqliteGenerationRepository(a.f.databasePath)
    try {
      expect(await cold.workbench({ type: 'getStoryboardBook', input: { bookId } })).toEqual(persistedDocument)
      expect(await cold.workbench({ type: 'getStoryboardVersion', input: { versionId: generated.versionId, cellId: target.cellId } })).toEqual(generated)
      expect(await cold.workbench({ type: 'getStoryboardShotSnapshot', input: { snapshotId } })).toEqual(storedSnapshot)
    } finally { await cold.close() }
    expect(await new WorkflowRepository({ dataDirectory: a.directory }).getWorkflow(graph.id)).toEqual(graph)
    expect(a.submissions).toHaveLength(1); expect(a.f.notCalled).not.toHaveBeenCalled()
    await mkdir(evidenceDirectory, { recursive: true })
    await writeFile(join(evidenceDirectory, 'generated-original.png'), resultBytes)
    await writeFile(join(evidenceDirectory, 'draft-reference.png'), originals[1]!.bytes)
    await writeFile(join(evidenceDirectory, 'local-native-storyboard-chain.json'), JSON.stringify({ status: 'Passed', boundary: 'Production Main services/ports/Harness journal, actual image adapter HTTP serialization with local PNG response, native scheduler, SQLite with atomic cell acceptance, originals, cell history and Canvas commands. Autonomous real model, real media supplier, production Electron and packaged UI are Unrun in this test.', bookId, target, bodyVersionId, generated, run, artifacts, submissions: a.submissions, firstPreflight, freshPreflight, completed, collected, snapshotId, storedSnapshot, rejectedContextOperation: await a.projects.get('operation', 'creative-chain-stale-context'), rejectedDetachOperation: await a.projects.get('operation', 'creative-chain-stale-detach'), activeUnknownGates: await a.gates.list(a.created.projectId), finalDocument: persistedDocument, finalGraph: graph, originalSha256: digest(resultBytes), inputSha256: digest(originals[1]!.bytes) }, null, 2))
  } finally { submit.mockRestore(); release?.(); a.hold(undefined); await a.close() }
}, 60000)

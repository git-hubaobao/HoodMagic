/** Reuses the already-authorized local PNG provider pattern from
 * NativeChatImageChain.integration.test.ts. All business services are production;
 * the only media transport is this isolated in-memory response and wait gate. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createDefaultProviderConfigurationV5, type ChatVideoDraft, type VideoToolData } from '@hoodmagic/storage'
import sharp from 'sharp'
import { expect, vi } from 'vitest'
import { canvasImageDefaults } from '../../../../shared/nativeTools/canvasDefaults'
import type { MainCoreRuntime } from '../../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../../bootstrap/MainWorkflowRuntime'
import { createMainCoreImageProviderService, lookupImageArtifactInVideoToolData } from '../../../bootstrap/MainCoreImageProviderService'
import { activateImageProviderRuntimes } from '../../../bootstrap/MainCoreImageRuntimeComposition'
import { createMainCoreModelDiscoveryReadinessResolver } from '../../../bootstrap/MainCoreRuntimeSupport'
import { createMainProviderGenerationAdapterRegistry } from '../../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from '../../../bootstrap/MainProviderModelDiscoveryComposition'
import { CredentialStore } from '../../../credentials/credentialStore'
import { ImageArtifactStore } from '../../../images/imageArtifactStore'
import { ImageReferenceStagingService } from '../../../images/imageReferenceStagingService'
import { ImageTaskCoordinator } from '../../../images/imageTaskCoordinator'
import { ImageTaskEventBus } from '../../../images/imageTaskEventBus'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../../../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../../../media/installations/ProviderInstallationService'
import { MediaConfigurationV5Service, type ProviderConfigurationV5Catalog, type ProviderConfigurationV5CatalogStore } from '../../../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../../../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../../../media/registry/ProviderCapabilityRegistry'
import { ChatTextService } from '../../../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../../../workbench/templates/templateServiceTestFixture'
import { CreativeProjectService } from '../../CreativeProjectService'
import { createProductionBusinessPorts } from '../../tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from '../../tools/createProductionCreativeDeliveryVerifier'

export async function runtimeImageContinuationFixture(prompt: string) {
  const f = await templateServiceTestFixture(), directory = f.dataDirectory
  const credentials = new CredentialStore({ filePath: join(directory, 'runtime-image-fixture-credentials.json'), safeStorage: { isEncryptionAvailable: () => true, encryptString: value => Buffer.from(`fixture:${value}`), decryptString: value => value.toString().replace(/^fixture:/u, '') } })
  const catalogStore: ProviderConfigurationV5CatalogStore = { read: async () => (await f.data.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(), transact: async mutate => {
    let next: ProviderConfigurationV5Catalog | undefined
    await f.data.transact(async data => { next = await mutate(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5()); return { ...data, providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']> } })
    if (!next) throw Error('Catalog transaction did not commit'); return next
  } }
  const adapters = createMainProviderGenerationAdapterRegistry(), builtIn = createBuiltInProviderCapabilityRegistryInput()
  const registry = createProviderCapabilityRegistry({ ...builtIn, runtimeAdapterRegistry: adapters, runtimeAdapterRegistrations: adapters.list() }), support = createBuiltInModelSupportDescriptors(builtIn.modelPresets)
  const configuration = new MediaConfigurationV5Service({ catalogStore, credentialStore: credentials, registry, modelSupportDescriptors: support, modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(f.data) })
  let release!: () => void
  const gate = new Promise<void>(done => { release = done }), submissions: { at: string; path: string; body: Record<string, unknown>; hashes: string[] }[] = [], originals: Buffer[] = []
  const providerFetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (!init?.method || init.method === 'GET') return Response.json({ data: [{ id: 'gpt-image-2' }] })
    expect(typeof init.body).toBe('string')
    const body = JSON.parse(init.body as string) as Record<string, unknown>, [width, height] = String(body.size).split('x').map(Number)
    const submission = { at: new Date().toISOString(), path: new URL(String(url)).pathname, body, hashes: [] as string[] }; submissions.push(submission)
    await gate
    const bytes = await sharp({ create: { width: width!, height: height!, channels: 4, background: '#147d64' } }).png().toBuffer()
    originals.push(bytes); submission.hashes.push(createHash('sha256').update(bytes).digest('hex'))
    return Response.json({ data: [{ b64_json: bytes.toString('base64') }] })
  })
  const provider = createMainCoreImageProviderService({ dataStore: f.data, credentialStore: credentials, resolveRuntimeBinding: id => configuration.resolveRuntimeBinding(id, 'image'), generationAdapterRegistry: adapters, providerFetch }); activateImageProviderRuntimes(adapters, 'chat', provider)
  const discovery = createMainProviderModelDiscoveryService({ getDataStore: () => f.data, getMediaConfigurationV5Service: () => configuration, registry, modelSupportRegistry: new ModelSupportRegistry(support), createDefaultCatalog: createDefaultProviderConfigurationV5, providerFetch })
  const installations = new ProviderInstallationService({ mediaConfigurationV5Service: configuration, providerModelDiscoveryService: discovery }), { registryFingerprint } = await installations.listProviderDefinitions()
  const installation = await installations.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'official', displayName: 'Existing isolated local PNG fixture', url: 'https://api.openai.com/v1', apiKey: 'fixture-key' })
  const preview = await installations.previewProviderModels({ providerInstallationId: installation.id }), selected = preview.items.find(item => item.upstreamModel === 'gpt-image-2')!
  const model = (await installations.addSelectedProviderModels({ registryFingerprint, providerInstallationId: installation.id, previewToken: preview.previewToken, selectedModelIds: [selected.id] })).models[0]!
  await installations.setDefaultManagedModel({ registryFingerprint, mediaKind: 'image', modelConfigId: model.id })
  const projects = new CreativeProjectService(f.store, f.data), created = await projects.createProject({ operationId: 'image-continuation-project', title: 'Durable original PNG job', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const lookup = async (id: string) => lookupImageArtifactInVideoToolData(await f.data.readStrict(), id)
  const staging = new ImageReferenceStagingService({ directory: join(directory, 'image-references'), artifactDirectory: join(directory, 'image-artifacts'), lookupArtifact: lookup, readArtifact: artifact => readFile(artifact.filePath), readTasks: async () => (await f.data.read()).imageTasks })
  const coordinator = new ImageTaskCoordinator({ dataStore: f.data, providerService: provider, stagingService: staging, artifactStore: new ImageArtifactStore({ directory: join(directory, 'image-artifacts') }), eventBus: new ImageTaskEventBus() })
  const core = { readVideoToolData: () => f.data.readStrict(), getVideoToolDataDir: () => directory, getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects, getMediaConfigurationV5Service: () => configuration, getImageTaskCoordinator: () => coordinator, getImageReferenceStagingService: () => staging, lookupImageArtifact: lookup } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const animation = {} as never, verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation }), ports = createProductionBusinessPorts({ core, workflows, projects, chatText, deliveryVerifier: verifier })
  const catalog = await configuration.listRendererGenerationRuntimeCatalog(), defaults = canvasImageDefaults(catalog, model.id, 'chat'), binding = await configuration.resolveRuntimeBinding(model.id, 'image')
  const configuredModel = catalog.models.find(item => item.modelConfigId === model.id)
  const square = configuredModel?.mediaKind === 'image' ? configuredModel.capabilities.sizeSelections?.find(option => option.available && option.aspectRatio === '1:1' && !!option.size && option.size !== 'auto') : undefined
  if (!square?.size) throw Error('Exact supported native Chat square image option required')
  const parameterSelection = { aspectRatio: square.aspectRatio, resolutionTier: square.resolutionTier }
  const draft: ChatVideoDraft = { videoGenerationMode: 'text_only', modelConfigId: '', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '', composer: { videoPrompt: '', videoReferences: [], imagePrompt: prompt, image: { modelConfigId: model.id, providerProfileId: binding.providerProfileId, size: square.size, ...parameterSelection, explicitPixels: false, quality: defaults.quality, outputFormat: defaults.outputFormat, count: 1, references: [] } } }
  return { f, created, projects, coordinator, verifier, ports, draft, modelConfigId: model.id, parameterSelection, size: square.size, submissions, originals, release, close: async () => { release(); await coordinator.dispose(); await f.close({ preserveFiles: true }) } }
}

import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import type { GenerationArtifact, GenerationExecutor, GenerationRun } from '@hoodmagic/generation-core'
import { createVolcengineSeedanceProvider } from '@hoodmagic/provider-adapters'
import { createDefaultVideoToolData, deleteWorkspaceItem } from '@hoodmagic/storage'
import {
  type AssetItem,
  createCanvasPrimaryWorkflow,
  getReviewedVideoModelCapabilities,
  type ProviderHttpClient,
  type ProviderHttpRequest,
  type VideoTask,
} from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalAssetUploadService } from '../../assets/LocalAssetUploadService'
import { registerAssetLibraryIpc } from '../../assets/registerAssetLibraryIpc'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { createMainVideoGenerationRuntimeComposition } from '../../bootstrap/MainVideoGenerationRuntimeComposition'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createMainVideoStaticAssetContentIdentityResolver } from '../../bootstrap/MainWorkflowRuntimeDependencies'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { VideoGenerationReferenceResolver } from '../../features/generation/video/VideoGenerationReferences'
import {
  type PreparedVideoExecution,
  VideoGenerationRequestPreparer,
} from '../../features/generation/video/VideoGenerationRequestPreparer'
import { createVideoGenerationComposition } from '../../features/generation/video/videoGenerationComposition'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Contracts'
import { builtInModelPresets } from '../../media/registry/builtInProviderPresets'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { createChatResultCanvasTransferRuntime } from './ChatResultCanvasTransferRuntime'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, id: string) => Promise<void>>())
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, callback: (event: unknown, id: string) => Promise<void>) =>
      handlers.set(channel, callback),
  },
}))
vi.mock('../../features/generation/video/videoGenerationComposition', () => ({
  createVideoGenerationComposition: vi.fn(() => ({})),
}))

const parent = resolve(process.cwd(), '../../tmp/chat-canvas-transfer/native-media-facts-tests')
const cleanups: (() => Promise<void>)[] = []
const model = 'doubao-seedance-2-5-260628'
const now = '2026-10-05T08:00:00.000Z'
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
type Mode = 'reference' | 'edit' | 'extend'

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  handlers.clear()
})

async function fixture(mode: Mode, framesPerSecond = 24, preMetadata = false) {
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'case-'))
  cleanups.push(async () => {
    if (!resolve(root).startsWith(parent + sep)) throw new Error('Unsafe fixture cleanup')
    await rm(root, { recursive: true, force: true })
  })
  const sourceDirectory = join(root, 'local-assets')
  await mkdir(sourceDirectory)
  const sources: AssetItem[] = []
  for (const [index, kind] of (['Image', 'Image', 'Video', 'Video', 'Audio'] as const).entries()) {
    const id = `source-${index}`
    const extension = kind === 'Image' ? 'png' : kind === 'Video' ? 'mp4' : 'wav'
    const filePath = join(sourceDirectory, `${id}.${extension}`)
    if (kind === 'Image') {
      await sharp({ create: { width: 480, height: 640, channels: 3, background: index === 0 ? '#c03030' : '#3050c0' } })
        .png()
        .toFile(filePath)
    } else if (kind === 'Video') {
      await promisify(execFile)(
        bundledVideoTranscoder(),
        [
          '-nostdin',
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          `color=c=blue:s=${index === 2 ? '960x540' : '540x960'}:r=${framesPerSecond}:d=4`,
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-pix_fmt',
          'yuv420p',
          '-n',
          filePath,
        ],
        { windowsHide: true, timeout: 15_000 },
      )
    } else {
      const bytes = Buffer.alloc(44 + 16000 * 2 * 3)
      bytes.write('RIFF')
      bytes.writeUInt32LE(bytes.length - 8, 4)
      bytes.write('WAVEfmt ', 8)
      bytes.writeUInt32LE(16, 16)
      bytes.writeUInt16LE(1, 20)
      bytes.writeUInt16LE(1, 22)
      bytes.writeUInt32LE(16000, 24)
      bytes.writeUInt32LE(32000, 28)
      bytes.writeUInt16LE(2, 32)
      bytes.writeUInt16LE(16, 34)
      bytes.write('data', 36)
      bytes.writeUInt32LE(bytes.length - 44, 40)
      await writeFile(filePath, bytes)
    }
    const bytes = await readFile(filePath)
    const mediaFacts = await inspectVideoInputFile(filePath, kind)
    sources.push({
      id,
      name: `${id}.${extension}`,
      assetType: kind,
      status: 'Active',
      libraryKind: 'local',
      sourceType: 'local_file',
      assetUrl: `hoodmagic-${kind === 'Image' ? 'image' : 'media'}://artifact/${id}`,
      localFilePath: filePath,
      mimeType: mediaFacts.mimeType,
      sizeBytes: bytes.length,
      contentHash: hash(bytes),
      videoInputMediaFacts: mediaFacts,
      ...(mediaFacts.width ? { width: mediaFacts.width } : {}),
      ...(mediaFacts.height ? { height: mediaFacts.height } : {}),
    })
  }
  const primary = sources[3]
  const output = sources[2]
  if (!primary || !output?.localFilePath) throw new Error('Missing real video fixture')
  const outputDirectory = join(root, 'generated-results', 'videos')
  await mkdir(outputDirectory, { recursive: true })
  const outputPath = join(outputDirectory, 'source-output.mp4')
  await copyFile(output.localFilePath, outputPath)
  const configuration = {
    provider: 'volcengine' as const,
    model,
    modelConfigId: 'native-seedance25',
    generationMode: mode,
    ratio: mode === 'reference' ? ('16:9' as const) : ('adaptive' as const),
    resolution: '720p' as const,
    duration: mode === 'edit' ? -1 : 4,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
    outputFormat: 'mp4' as const,
    ...(mode === 'reference' ? {} : { primarySource: { kind: 'asset' as const, assetId: primary.id } }),
    ...(mode === 'extend' ? { extendDirection: 'backward' as const } : {}),
  }
  const sourceTask: VideoTask = {
    id: 'source-task',
    provider: 'volcengine',
    model,
    status: 'succeeded',
    conversationId: 'source-chat',
    origin: { kind: 'quick_generate', conversationId: 'source-chat' },
    localFilePath: outputPath,
    outputDurationSeconds: 4,
    createdAt: now,
    updatedAt: now,
    acceptedRecipe: {
      version: 1,
      inputSnapshot: {
        prompt: `Native ${mode} uses the five original inputs, not V1 output.`,
        references: sources.map((asset, order) => {
          if (!asset.contentHash) throw new Error('Missing verified fixture hash')
          return {
            source: { kind: 'asset' as const, assetId: asset.id },
            mediaKind:
              asset.assetType === 'Image'
                ? ('image' as const)
                : asset.assetType === 'Video'
                  ? ('video' as const)
                  : ('audio' as const),
            role:
              asset.assetType === 'Image'
                ? ('reference_image' as const)
                : asset.assetType === 'Video'
                  ? ('reference_video' as const)
                  : ('reference_audio' as const),
            order,
            name: asset.name,
            contentHash: asset.contentHash,
          }
        }),
      },
      configurationSnapshot: configuration,
    },
  }
  let dataStore = new VideoToolDataStore(join(root, 'data.json'))
  const data = createDefaultVideoToolData()
  data.workspaceItems = [
    {
      id: 'source-chat',
      kind: 'chat',
      title: 'Source',
      taskIds: [sourceTask.id],
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'target-canvas',
      kind: 'canvas',
      title: 'Target',
      workflowOwnerId: 'target-canvas',
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
  ]
  data.tasks = [sourceTask]
  data.assetCache.items = sources
  await writeFile(dataStore.dataPath, JSON.stringify(data))
  const repositoryOptions = {
    dataDirectory: root,
    assertProjectExists: async (id: string) => {
      if (!(await dataStore.readStrict()).workspaceItems.some((item) => item.kind === 'canvas' && item.id === id)) {
        throw new Error('Missing target')
      }
    },
  }
  let repository = new WorkflowRepository(repositoryOptions)
  await repository.getPrimaryWorkflow('target-canvas', createCanvasPrimaryWorkflow)
  const databasePath = join(root, 'generation.sqlite')
  let database = new SqliteGenerationRepository(databasePath)
  const preset = builtInModelPresets().find(p => p.providerDefinitionId === 'volcengine' && p.upstreamModel === model)!
  const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
    version: 5,
    providerProfiles: [{ id: 'volcengine', name: 'Test Ark', providerDefinitionId: 'volcengine', enabled: true }],
    providerConnections: [{
      id: 'native-connection', providerProfileId: 'volcengine', slotId: 'generation', enabled: true,
      endpoint: { status: 'configured' }, credential: { fields: [], complete: true, usable: true },
      configurationStatus: { state: 'complete' },
    }],
    mediaModelConfigs: [{
      id: configuration.modelConfigId, providerConnectionId: 'native-connection', mediaKind: 'video',
      upstreamModel: model, label: model, adapterId: preset.adapterId, contractVersion: 1,
      capabilitySchemaId: preset.capabilitySchemaId, capabilityValues: preset.capabilityValues,
      enabled: true, buildStatus: { state: 'supported' }, configurationStatus: { state: 'complete' },
      connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' }, runtimeReadiness: { state: 'ready' },
    }],
    defaults: {}, retiredModelBindings: [],
  }
  const makeHost = () =>
    new GenerationRuntimeHost({
      dataDirectory: root,
      store: database,
      getRuntimeCatalog: async () => catalog,
      getWorkflow: (id) => repository.getWorkflow(id),
      resolveVideoStaticAssetContentIdentity: createMainVideoStaticAssetContentIdentityResolver(() =>
        dataStore.readStrict(),
      ),
    })
  let host = makeHost()
  let managed = new ManagedContentStore(root, database)
  const ownerDataStore = dataStore
  const localAssets = createLocalAssetUploadService({
    dataStore,
    readData: () => dataStore.readStrict(),
    localAssetResultsDir: sourceDirectory,
    dialog: { showOpenDialog: vi.fn() },
    objectStorageService: {},
    assetService: {},
    assetLibraryRuntime: {},
    resolveAssetProviderContext: vi.fn(),
  } as unknown as Parameters<typeof createLocalAssetUploadService>[0])
  const core = {
    getVideoToolDataDir: () => root,
    getGenerationStorageRuntime: () => ({ writable: true, workbenchStore: database }),
    getWorkbenchLibraryService: () => ({ managed }),
    getVideoToolDataStore: () => dataStore,
    getLocalAssetUploadService: () => localAssets,
  } as unknown as MainCoreRuntime
  const workflows = {
    getWorkflowRepository: () => repository,
    getGenerationRuntimeHost: () => host,
  } as unknown as MainWorkflowRuntime
  let transfer = createChatResultCanvasTransferRuntime({ core, workflows, publish: vi.fn() })
  cleanups.push(async () => {
    await transfer.dispose()
    await host.dispose()
  })
  registerAssetLibraryIpc({
    readData: () => dataStore.readStrict(),
    dataStore,
    localAssets,
    localAssetResultsDir: sourceDirectory,
    assertAssetMutable: vi.fn(),
    getAssetService: vi.fn(),
    getAssetConfig: vi.fn(),
    getAssetContext: vi.fn(),
  } as unknown as Parameters<typeof registerAssetLibraryIpc>[0])
  const deleteAsset = handlers.get('video-tool:delete-asset')
  if (!deleteAsset) throw new Error('Missing production asset delete handler')
  const receipt = await transfer.add({
    operationId: `native-facts-${mode}`,
    source: { kind: 'video_task', workspaceItemId: 'source-chat', taskId: sourceTask.id },
    target: { kind: 'existing', workspaceItemId: 'target-canvas', expectedGraphRevision: 0 },
  })
  await dataStore.transact((current) => deleteWorkspaceItem(current, 'source-chat'))
  for (const source of sources) await deleteAsset({}, source.id)
  if (preMetadata) {
    await dataStore.transact((current) => ({
      ...current,
      assetCache: {
        ...current.assetCache,
        items: current.assetCache.items.map(({ videoInputMediaFacts: _facts, ...asset }) => asset),
      },
    }))
  }
  await transfer.dispose()
  await host.dispose()
  dataStore = new VideoToolDataStore(dataStore.dataPath)
  repository = new WorkflowRepository(repositoryOptions)
  database = new SqliteGenerationRepository(databasePath)
  host = makeHost()
  managed = new ManagedContentStore(root, database)
  transfer = createChatResultCanvasTransferRuntime({ core, workflows, publish: vi.fn() })
  const uploads: { hash: string; size: number }[] = []
  const mediaReads: Promise<AssetItem | undefined>[] = []
  const resolutions: ReturnType<VideoGenerationReferenceResolver['resolve']>[] = []
  cleanups.push(async () => {
    await Promise.allSettled(mediaReads)
    await Promise.allSettled(resolutions)
  })
  createMainVideoGenerationRuntimeComposition({
    getHost: () => host,
    getWorkflow: (id) => repository.getWorkflow(id),
    readVideoToolData: () => dataStore.readStrict(),
    ensureImportedOwnerMediaFacts: (id) => {
      const read = localAssets.ensureImportedOwnerMediaFacts(id)
      mediaReads.push(read)
      return read
    },
    getGenerationStorageRuntime: vi.fn(),
    generationAdapterRegistry: {} as never,
    getGeneratedVideoResultsDir: () => outputDirectory,
    getLocalAssetResultsDir: () => sourceDirectory,
    getVideoResultStore: vi.fn(),
    objectStorageService: {
      headObject: async () => ({ exists: false }),
      uploadFile: async (input: { filePath: string; contentHash: string; size: number }) => {
        const bytes = await readFile(input.filePath)
        expect(hash(bytes)).toBe(input.contentHash)
        expect(bytes.length).toBe(input.size)
        uploads.push({ hash: hash(bytes), size: bytes.length })
        return { size: bytes.length, publicUrl: `https://storage.example.test/retained/${basename(input.filePath)}` }
      },
    } as never,
  })
  const references = vi.mocked(createVideoGenerationComposition).mock.calls.at(-1)?.[0].references
  if (!references) throw new Error('Missing production Main reference composition')
  const preparer = new VideoGenerationRequestPreparer({
    references: {
      resolve: (input) => {
        const resolution = references.resolve(input)
        resolutions.push(resolution)
        return resolution
      },
    },
    resolveMediaModel: vi.fn(),
    getMediaProviderCredential: vi.fn(),
    resolveRuntimeBinding: async () => ({
      providerDefinitionId: 'volcengine',
      modelConfigId: 'native-seedance25',
      providerProfileId: 'volcengine',
      providerConnectionId: 'native-connection',
      adapterId: 'volcengine.seedance',
      contractVersion: 1,
      mediaKind: 'video',
      upstreamModel: model,
      endpointSchemaId: 'endpoint.volcengine-ark.v1',
      endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', region: 'cn-beijing' },
      credentials: { apiKey: 'test-native-facts-not-a-secret' },
      capabilitySchemaId: 'capability.volcengine.seedance.v1',
      capabilityValues: getReviewedVideoModelCapabilities(model) ?? {},
    }),
  })
  const requests: ProviderHttpRequest[] = []
  const httpClient: ProviderHttpClient = {
    async request(request) {
      requests.push(request)
      return {
        status: 200,
        headers: {},
        elapsedMs: 0,
        correlationId: request.correlationId,
        body: new TextEncoder().encode('{"id":"native-fixture-v2"}'),
      }
    },
  }
  const adapter = createVolcengineSeedanceProvider(undefined, { httpClient })
  const materialize = async (run: GenerationRun): Promise<readonly GenerationArtifact[]> => {
    const filePath = join(outputDirectory, 'native-v2.mp4')
    await copyFile(outputPath, filePath)
    const bytes = await readFile(filePath)
    return [
      {
        id: `v2-${run.id}`,
        runId: run.id,
        workflowId: run.workflowId,
        nodeId: run.nodeId,
        mediaKind: 'video',
        origin: 'provider_generation',
        role: 'video',
        outputIndex: 0,
        isPrimary: true,
        availability: 'available',
        locator: { kind: 'controlled_local', url: `hoodmagic-media://artifact/v2-${run.id}` },
        contentIdentity: `sha256:${hash(bytes)}`,
        metadata: { mimeType: 'video/mp4', sizeBytes: bytes.length, sha256: hash(bytes) },
        createdAt: now,
      },
    ]
  }
  const executor: GenerationExecutor<PreparedVideoExecution> = {
    mediaKind: 'video',
    capabilities: {
      mediaKind: 'video',
      asynchronous: false,
      supportsCancellation: true,
      supportsReconciliation: false,
      supportsMultipleOutputs: false,
      supportsIdempotencyKey: false,
      maxOutputs: 1,
      acceptedInputMedia: ['image', 'video', 'audio'],
    },
    prepare: ({ run }) => preparer.prepare(run),
    submit: async (prepared, context) => {
      await adapter.createTask(prepared.request, prepared.binding.config)
      return { disposition: 'completed', artifacts: await materialize(context.run) }
    },
    materialize,
    reconcile: async () => ({ status: 'unknown' }),
    cancel: async () => ({ disposition: 'cancelled' }),
  }
  host.registerExecutor(executor)
  return {
    root,
    sources,
    receipt,
    host,
    requests,
    uploads,
    dataStore,
    ownerDataStore,
    localAssets,
    start: async () => {
      const graph = await repository.getWorkflow(receipt.workflowId)
      const run = await host.startMainAuthoredVideo({
        commandId: `native-v2-${mode}`,
        workflowId: receipt.workflowId,
        nodeId: receipt.nodeId,
        expectedNodeRevision: graph.revision,
      })
      await host.waitForIdle()
      await Promise.allSettled(resolutions)
      return host.queries.requireRun(run.id)
    },
  }
}

describe('transferred native inputs preserve real media facts through source cleanup and restart', () => {
  it.each(['reference', 'edit'] as const)(
    '%s reaches the native Seedance 2.5 POST and V2 after source cleanup',
    async (mode) => {
      const f = await fixture(mode)
      const data = await f.dataStore.readStrict()
      expect(data.tasks).toHaveLength(0)
      expect(data.workspaceItems.some((item) => item.id === 'source-chat')).toBe(false)
      expect(data.assetCache.items).toHaveLength(5)
      const v2 = await f.start()
      expect(v2, `Native preparation failed: ${JSON.stringify(v2.error)}`).toMatchObject({
        status: 'succeeded',
        purpose: 'generation',
        submissionSequence: 1,
      })
      expect(f.requests).toHaveLength(1)
      const request = f.requests[0]
      if (!request) throw new Error('Native POST missing')
      expect(request.method).toBe('POST')
      expect(request.url.pathname).toBe('/api/v3/contents/generations/tasks')
      const body = JSON.parse(String(request.body))
      expect(body.model).toBe(model)
      expect(body.duration).toBe(mode === 'edit' ? -1 : 4)
      if (mode !== 'reference') {
        expect(body.omni_reference_task_type).toBe(mode)
        expect(body.ratio).toBe('adaptive')
        expect(body.content[0].text).toContain('主源@视频2')
      }
      expect(body.content.filter((item: { type: string }) => item.type !== 'text')).toHaveLength(5)
      for (const asset of data.assetCache.items) {
        if (!asset.localFilePath) throw new Error('Retained original missing')
        const facts = await inspectVideoInputFile(asset.localFilePath, asset.assetType as 'Image' | 'Video' | 'Audio')
        expect(asset.videoInputMediaFacts).toEqual(facts)
        expect(hash(await readFile(asset.localFilePath))).toBe(asset.contentHash)
        expect(asset.localAssetOwner?.workspaceItemId).toBe('target-canvas')
      }
      expect((await f.host.queries.listNodeRuns(f.receipt.workflowId, f.receipt.nodeId)).items).toHaveLength(2)
      expect((await f.host.queries.getSelection(f.receipt.workflowId, f.receipt.nodeId))?.runId).toBe(v2.id)
      const selection = await f.host.queries.getSelection(f.receipt.workflowId, f.receipt.nodeId)
      if (!selection) throw new Error('Missing V2 selection')
      await f.host.pinArtifact({
        type: 'pin_generation_artifact',
        commandId: `repin-v1-${mode}`,
        workflowId: f.receipt.workflowId,
        nodeId: f.receipt.nodeId,
        runId: f.receipt.runId,
        artifactId: f.receipt.artifactId,
        expectedSelectionRevision: selection.revision,
      })
      expect((await f.host.queries.getSelection(f.receipt.workflowId, f.receipt.nodeId))?.runId).toBe(f.receipt.runId)
    },
  )

  it('records an actual 23fps original without inventing valid facts, then rejects native submission and preserves V1', async () => {
    const f = await fixture('reference', 23)
    const v2 = await f.start()
    expect(v2.status).toBe('failed')
    expect(f.requests).toHaveLength(0)
    const videos = (await f.dataStore.readStrict()).assetCache.items.filter((asset) => asset.assetType === 'Video')
    expect(videos.map((asset) => asset.videoInputMediaFacts?.framesPerSecond)).toEqual([23, 23])
    expect((await f.host.queries.getSelection(f.receipt.workflowId, f.receipt.nodeId))?.runId).toBe(f.receipt.runId)
  })

  it.each([false, true])('keeps historical extend inputs but blocks a new submission (missing facts: %s)', async missingFacts => {
    const f = await fixture('extend', 24, missingFacts)
    const originals = (await f.dataStore.readStrict()).assetCache.items
    expect(originals).toHaveLength(5)
    for (const asset of originals) {
      expect(asset.localAssetOwner?.workspaceItemId).toBe('target-canvas')
      expect(hash(await readFile(asset.localFilePath!))).toBe(asset.contentHash)
    }
    await expect(f.start()).rejects.toMatchObject({ code: 'invalid_graph', message: expect.stringContaining('.model') })
    expect(f.uploads).toHaveLength(0)
    expect(f.requests).toHaveLength(0)
    expect((await f.host.queries.listNodeRuns(f.receipt.workflowId, f.receipt.nodeId)).items).toHaveLength(1)
    expect((await f.host.queries.getSelection(f.receipt.workflowId, f.receipt.nodeId))?.runId).toBe(f.receipt.runId)
    expect((await f.dataStore.readStrict()).assetCache.items).toEqual(originals)
  })

  it.each(['reference', 'edit'] as const)(
    '%s backfills already-published aliases from verified originals at the actual Main resolver boundary',
    async (mode) => {
      const f = await fixture(mode, 24, true)
      const before = (await f.dataStore.readStrict()).assetCache.items
      expect(before).toHaveLength(5)
      expect(before.every((asset) => asset.videoInputMediaFacts === undefined)).toBe(true)
      const v2 = await f.start()
      expect(v2, `Native preparation failed: ${JSON.stringify(v2.error)}`).toMatchObject({ status: 'succeeded' })
      expect(f.requests).toHaveLength(1)
      expect(f.uploads).toHaveLength(5)
      const reopened = new VideoToolDataStore(f.dataStore.dataPath)
      const after = (await reopened.readStrict()).assetCache.items
      for (const [index, asset] of after.entries()) {
        if (!asset.localFilePath) throw new Error('Missing retained original')
        const facts = await inspectVideoInputFile(asset.localFilePath, asset.assetType as 'Image' | 'Video' | 'Audio')
        expect(asset.videoInputMediaFacts).toEqual(facts)
        const { videoInputMediaFacts: _facts, ...identity } = asset
        expect(identity).toEqual(before[index])
      }
      expect((await f.host.queries.getSelection(f.receipt.workflowId, f.receipt.nodeId))?.runId).toBe(v2.id)
    },
  )

  it('legacy lazy probe records a real 23fps original and still fails closed before native POST', async () => {
    const f = await fixture('reference', 23, true)
    const v2 = await f.start()
    expect(v2).toMatchObject({
      status: 'failed',
      error: { code: 'invalid_request', providerCode: 'video_reference_media_invalid' },
    })
    expect(f.requests).toHaveLength(0)
    const videos = (await f.dataStore.readStrict()).assetCache.items.filter((asset) => asset.assetType === 'Video')
    expect(videos.map((asset) => asset.videoInputMediaFacts?.framesPerSecond)).toContain(23)
    expect((await f.host.queries.getSelection(f.receipt.workflowId, f.receipt.nodeId))?.runId).toBe(f.receipt.runId)
  })

  it('backfills incomplete facts from actual bytes and concurrent reads replay the same verified catalog entry', async () => {
    const f = await fixture('reference', 24, true)
    const video = (await f.dataStore.readStrict()).assetCache.items.find((asset) => asset.assetType === 'Video')
    if (!video?.localFilePath || !video.mimeType || !video.sizeBytes) throw new Error('Missing fixture video')
    await f.dataStore.transact((current) => ({
      ...current,
      assetCache: {
        ...current.assetCache,
        items: current.assetCache.items.map((asset) =>
          asset.id === video.id
            ? {
                ...asset,
                videoInputMediaFacts: {
                  mimeType: video.mimeType!,
                  sizeBytes: video.sizeBytes!,
                  width: 960,
                  height: 540,
                  durationSeconds: 600,
                  framesPerSecond: 120,
                },
              }
            : asset,
        ),
      },
    }))
    const reads = await Promise.all(
      Array.from({ length: 5 }, () => f.localAssets.ensureImportedOwnerMediaFacts(video.id)),
    )
    const measured = await inspectVideoInputFile(video.localFilePath, 'Video')
    expect(measured).toMatchObject({ codec: 'avc1', framesPerSecond: 24, durationSeconds: 4 })
    for (const read of reads) expect(read?.videoInputMediaFacts).toEqual(measured)
    expect(
      (await new VideoToolDataStore(f.dataStore.dataPath).readStrict()).assetCache.items.find(
        (asset) => asset.id === video.id,
      )?.videoInputMediaFacts,
    ).toEqual(measured)
    await expect(f.localAssets.ensureImportedOwnerMediaFacts(video.id)).resolves.toEqual(reads[0])
  })

  it.each(['hash', 'size', 'path', 'owner', 'mime'] as const)(
    'does not backfill or submit an old alias with changed %s',
    async (change) => {
      const f = await fixture('reference', 24, true)
      const video = (await f.dataStore.readStrict()).assetCache.items.find((asset) => asset.assetType === 'Video')
      if (!video?.localFilePath || !video.localAssetOwner) throw new Error('Missing fixture video')
      if (change === 'hash') {
        const changed = await readFile(video.localFilePath)
        changed[changed.length - 1] = (changed[changed.length - 1] ?? 0) ^ 1
        await writeFile(video.localFilePath, changed)
      } else {
        const changes: Partial<AssetItem> =
          change === 'size'
            ? { sizeBytes: (video.sizeBytes ?? 0) + 1 }
            : change === 'path'
              ? { localFilePath: f.sources[2]?.localFilePath ?? '' }
              : change === 'owner'
                ? { localAssetOwner: { ...video.localAssetOwner, workspaceItemId: 'different-owner' } }
                : { mimeType: 'video/webm' }
        await f.dataStore.transact((current) => ({
          ...current,
          assetCache: {
            ...current.assetCache,
            items: current.assetCache.items.map((asset) => (asset.id === video.id ? { ...asset, ...changes } : asset)),
          },
        }))
      }
      const unchanged = (await f.dataStore.readStrict()).assetCache.items.find((asset) => asset.id === video.id)
      await expect(f.localAssets.ensureImportedOwnerMediaFacts(video.id)).rejects.toThrow(
        change === 'path' || change === 'owner' ? 'invalid_imported_asset_owner' : 'invalid_imported_asset_original',
      )
      expect((await f.dataStore.readStrict()).assetCache.items.find((asset) => asset.id === video.id)).toEqual(
        unchanged,
      )
      const v2 = await f.start()
      expect(v2.status).toBe('failed')
      expect(f.requests).toHaveLength(0)
      expect((await f.host.queries.getSelection(f.receipt.workflowId, f.receipt.nodeId))?.runId).toBe(f.receipt.runId)
    },
  )

  it('does not resurrect a legacy alias deleted before the serialized backfill commit', async () => {
    const f = await fixture('reference', 24, true)
    const video = (await f.dataStore.readStrict()).assetCache.items.find((asset) => asset.assetType === 'Video')
    if (!video) throw new Error('Missing fixture video')
    const transact = f.ownerDataStore.transact.bind(f.ownerDataStore)
    vi.spyOn(f.ownerDataStore, 'transact').mockImplementationOnce((update) =>
      transact((current) =>
        update({
          ...current,
          assetCache: {
            ...current.assetCache,
            items: current.assetCache.items.filter((asset) => asset.id !== video.id),
          },
        }),
      ),
    )
    await expect(f.localAssets.ensureImportedOwnerMediaFacts(video.id)).resolves.toBeUndefined()
    expect((await f.dataStore.readStrict()).assetCache.items.some((asset) => asset.id === video.id)).toBe(false)
    await expect(f.localAssets.ensureImportedOwnerMediaFacts(video.id)).resolves.toBeUndefined()
  })
})

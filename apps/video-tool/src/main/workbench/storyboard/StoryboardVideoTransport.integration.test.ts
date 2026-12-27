import { DatabaseSync } from 'node:sqlite'
import { SqliteStoryboardDocuments } from './SqliteStoryboardDocuments'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type AssetItem,
  type CanvasGenerationNode,
  type ProviderHttpRequest,
  type WorkflowEdge,
  type WorkflowNode,
  sanitizeGenerationInputSnapshot,
} from '@hoodmagic/video-core'
import sharp from 'sharp'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import type { StoryboardCellAddress, StoryboardReferenceRole } from '../../../shared/workbench/storyboardContracts'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { createKlingEditSessionMedia } from '../../../test-support/klingEditSessionMedia'
import { createLocalAssetUploadService } from '../../assets/LocalAssetUploadService'
import { createOfficialVideoTaskService } from '../../bootstrap/OfficialVideoTaskService'
import { CanvasAssetIntegrityResolver } from '../../features/generation/canvas/CanvasAssetIntegrityResolver'
import { createMainCanvasAssetVerifiedFactsStore } from '../../features/generation/canvas/CanvasAssetVerifiedFacts'
import { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../../features/generation/canvas/CanvasGenerationPreflightService'
import { CanvasStoryboardCommandService } from '../../features/generation/canvas/CanvasStoryboardCommandService'
import { CanvasStoryboardInputService } from '../../features/generation/canvas/CanvasStoryboardInputService'
import { resolveGenerationCatalogCapability } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { createAuthoritativeVideoReferenceResolver } from '../../features/generation/video/authoritativeVideoReferenceResolver'
import { VideoArtifactMaterializer } from '../../features/generation/video/VideoArtifactMaterializer'
import { VideoBoundTaskPreparer } from '../../features/generation/video/VideoBoundTaskPreparer'
import { VideoGenerationExecutor } from '../../features/generation/video/VideoGenerationExecutor'
import { VideoGenerationRequestPreparer } from '../../features/generation/video/VideoGenerationRequestPreparer'
import { ContractBackedVideoProviderGateway } from '../../features/generation/video/VideoProviderGateway'
import type {
  MainOnlyResolvedProviderRuntimeBinding,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from '../../media/mediaConfigurationV5Service'
import { officialVideoCapabilityValues } from '../../media/registry/officialVideoManifests'
import { standardSeedanceValues } from '../../media/registry/volcengineVideoContract'
import type { ObjectStorageService } from '../../services/objectStorage/objectStorageService'
import { VideoResultStore } from '../../videos/videoResultStore'
import { createLocalVideoReferenceTransport } from '../../videos/videoOperationSourceTransport'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { downloadSafeRemoteImage } from '../../images/safeRemoteImageDownload'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { managedContentUrl } from '../library/ManagedContentStore'
import { freezeDirectorRender } from '../director/DirectorSnapshots'
import { createStoryboardCanvasReferenceTransport } from './StoryboardCanvasReferenceTransport'
import { StoryboardRuntime } from './StoryboardRuntime'

const required = <T>(value: T | undefined | null): T => {
  if (value === undefined || value === null) throw Error('Required fixture/result is missing')
  return value
}
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const forbidden = async (): Promise<never> => {
  throw Error('No real network, other media runtime or unrelated source is permitted')
}
const cases = [
  { model: 'wan2.6-r2v-flash', mode: 'first_frame' as const, mixedSources: false },
  { model: 'wan2.6-r2v-flash', mode: 'first_last_frame' as const, mixedSources: false },
  { model: 'doubao-seedance-2-0-260128', mode: 'first_frame' as const, mixedSources: false },
  { model: 'doubao-seedance-2-0-260128', mode: 'reference' as const, mixedSources: true },
]

/** A real, bounded PCM original read by the production audio metadata parser. */
const pcmOriginal = () => {
  const rate = 16000, seconds = 3, samples = rate * seconds, bytes = Buffer.alloc(44 + samples * 2)
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28)
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40)
  for (let index = 0; index < samples; index++) bytes.writeInt16LE(Math.round(Math.sin(index * 2 * Math.PI * 440 / rate) * 1200), 44 + index * 2)
  return bytes
}

/**
 * The catalog/credential is an explicit reviewed, ready fixture. Object-storage
 * upload/head, provider HTTP, download fetch/DNS and file-picker selection are
 * the only I/O boundary doubles. No compiler, preflight, command factory, host,
 * reference verifier, adapter, SQLite, managed original or materializer is mocked.
 */
describe('Storyboard Canvas video through the final native transport', () => {
  it.each(cases)(
    '$model / $mode preserves live and retained adopted inputs and matches ordinary video transport (mixed provenance: $mixedSources)',
    async ({ model, mode, mixedSources }) => {
      const root = join(process.cwd(), 'tmp', 'main-tests')
      await mkdir(root, { recursive: true })
      const directory = await mkdtemp(join(root, 'storyboard-video-transport-'))
      const seedance = model === 'doubao-seedance-2-0-260128'
      const values = seedance ? standardSeedanceValues() : required(officialVideoCapabilityValues(model))
      const provider = seedance ? 'volcengine' : 'bailian'
      const adapterId = seedance ? 'volcengine.seedance' : 'bailian.wan'
      const endpointSchemaId = seedance ? 'endpoint.volcengine-ark.v1' : 'endpoint.bailian-wan.v1'
      const baseUrl = seedance ? 'https://ark.cn-beijing.volces.com' : 'https://dashscope.aliyuncs.com'
      const capabilitySchemaId = `capability.${adapterId}.v1`
      const resolution = seedance ? '480p' : '720p', duration = seedance ? 8 : 5
      const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
        version: 5,
        providerProfiles: [
          { id: 'profile', providerDefinitionId: provider, name: 'Synthetic native video', enabled: true },
        ],
        providerConnections: [
          {
            id: 'connection',
            providerProfileId: 'profile',
            slotId: 'generation',
            enabled: true,
            endpoint: { status: 'configured' },
            credential: { fields: [], complete: true, usable: true },
            configurationStatus: { state: 'complete' },
          },
        ],
        mediaModelConfigs: [
          {
            id: 'model',
            providerConnectionId: 'connection',
            mediaKind: 'video',
            label: model,
            upstreamModel: model,
            adapterId,
            contractVersion: 1,
            capabilitySchemaId,
            capabilityValues: values,
            enabled: true,
            buildStatus: { state: 'supported' },
            configurationStatus: { state: 'complete' },
            connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' },
            runtimeReadiness: { state: 'ready' },
            surfaceAvailability: { chat: { state: 'ready' }, canvas: { state: 'ready' } },
          },
        ],
        retiredModelBindings: [],
        defaults: {},
      }
      const binding: MainOnlyResolvedProviderRuntimeBinding = {
        modelConfigId: 'model',
        providerProfileId: 'profile',
        providerConnectionId: 'connection',
        providerDefinitionId: provider,
        adapterId,
        contractVersion: 1,
        mediaKind: 'video',
        upstreamModel: model,
        endpointSchemaId,
        endpointConfig: { baseUrl, ...(seedance ? { region: 'cn-beijing' } : {}) },
        credentials: { apiKey: 'fixture-only-key' },
        capabilitySchemaId,
        capabilityValues: values,
      }
      const resolveRuntimeBinding = async (id: string) => {
        expect(id).toBe('model')
        return binding
      }
      const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
      const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
      const workflows = new WorkflowRepository({ dataDirectory: directory })
      const initial = await workflows.getPrimaryWorkflow('canvas')
      const hostErrors: unknown[] = []
      const host = new GenerationRuntimeHost({
        dataDirectory: directory,
        store,
        getWorkflow: (id) => workflows.getWorkflow(id),
        getRuntimeCatalog: async () => catalog,
        reconcileDelayMs: 0,
        onExecutionError: (error) => {
          hostErrors.push(error)
        },
      })
      const pickedFiles: string[] = []
      const controlledArtifacts: GenerationArtifact[] = []
      const cloudOriginals = new Map<string, Buffer>()
      const expiredCloudOriginals = new Set<string>()
      const cloudDownloads = vi.fn(async (url: string, options?: Parameters<typeof downloadSafeRemoteImage>[1]) => downloadSafeRemoteImage(url, {
        ...options,
        lookup: async () => [{ address: '93.184.216.34', family: 4 }],
        transport: async request => ({ status: expiredCloudOriginals.has(request.toString()) ? 403 : 200, headers: {},
          body: { async *[Symbol.asyncIterator]() { yield new Uint8Array(required(cloudOriginals.get(request.toString()))) } }, cancel: () => {} }),
      }))
      const library = new WorkbenchLibraryService({
        dataDirectory: directory,
        store,
        readData: () => dataStore.read(),
        listCloudConnections: async () => [],
        listControlledArtifacts: async () => controlledArtifacts,
        getTextItem: async () => undefined,
        dialog: {
          showOpenDialog: async () => ({ canceled: false, filePaths: [required(pickedFiles.shift())] }),
          showSaveDialog: forbidden,
          showMessageBox: forbidden,
        },
        cloud: { headObject: forbidden, uploadFile: forbidden },
        fetchImpl: forbidden,
        downloadOriginal: cloudDownloads,
      })
      type RuntimeDependencies = ConstructorParameters<typeof StoryboardRuntime>[0]
      const runtime = new StoryboardRuntime({
        store,
        host,
        library,
        catalog: async () => catalog,
        // These independent cell-generation runtimes are deliberately unavailable,
        // not replacements for any component on the video path under test.
        image: {} as RuntimeDependencies['image'],
        text: {} as RuntimeDependencies['text'],
        audioArtifacts: {} as RuntimeDependencies['audioArtifacts'],
        resolveAudioBinding: forbidden,
        resolveVideoBinding: resolveRuntimeBinding,
        validateAudioReferences: forbidden,
        readImage: forbidden,
      })
      const resolveCanvasWorkspace = async () => ({ workspaceItemId: 'canvas', workflowId: initial.id, workflowOwnerId: initial.projectId })
      const capabilityFor = async (node: CanvasGenerationNode) => resolveGenerationCatalogCapability(node, catalog)
      const inputs = new CanvasStoryboardInputService({ runtime, store, resolveCanvasWorkspace }, capabilityFor)
      host.registerStoryboardSnapshotValidator(inputs.validateRun)
      const commands = new CanvasStoryboardCommandService({
        inputs,
        workflows,
        queries: host.queries,
        resolveCanvasWorkspace,
        defaultVideoModelConfigId: async () => 'model',
      })
      const preflight = new CanvasGenerationPreflightService({
        storyboard: inputs,
        getWorkflow: (id) => workflows.getWorkflow(id),
        resolveCatalogCapability: capabilityFor,
        bindings: { resolve: forbidden } as never,
      })
      const application = new CanvasGenerationApplicationService({ preflight, generationHost: host })
      const transported = new Map<string, { bytes: Buffer; objectKey: string; url: string }>()
      const upload = vi.fn<ObjectStorageService['uploadFile']>(async (source, config) => {
        const bytes = await readFile(source.filePath)
        expect(sha256(bytes)).toBe(source.contentHash)
        expect(bytes.length).toBe(source.size)
        const extension = source.mimeType.startsWith('video/') ? 'mp4' : source.mimeType.startsWith('audio/') ? 'wav' : 'png'
        const url = 'https://storyboard-fixture.invalid/originals/' + source.contentHash + '.' + extension
        transported.set(required(source.contentHash), { bytes, objectKey: required(source.objectKey), url })
        return {
          vendor: config.vendor,
          bucket: config.bucket,
          key: required(source.objectKey),
          url,
          publicUrl: url,
          size: bytes.length,
          mimeType: source.mimeType,
        }
      })
      const head = vi.fn(async () => ({ exists: false }))
      const localAssetDirectory = join(directory, 'local-assets')
      const localAssets = createLocalAssetUploadService({
        dataStore,
        readData: () => dataStore.read(),
        localAssetResultsDir: localAssetDirectory,
        dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [required(pickedFiles.shift())] }) },
        objectStorageService: { uploadFile: upload, headObject: head } as unknown as ObjectStorageService,
      })
      const integrity = new CanvasAssetIntegrityResolver({
        assets: createMainCanvasAssetVerifiedFactsStore(dataStore),
        localAssetDirectory,
      })
      const readAsset = async (assetId: string) => {
        const asset = (await dataStore.readStrict()).assetCache.items.find((candidate) => candidate.id === assetId)
        return asset ? integrity.resolveAndPersist(asset) : undefined
      }
      const localTransport = createLocalVideoReferenceTransport({ uploadFile: upload, headObject: head })
      const transport = createStoryboardCanvasReferenceTransport({
        store,
        library,
        storage: { uploadFile: upload, headObject: head },
        readData: () => dataStore.read(),
        catalog: async () => catalog,
      })
      const references = createAuthoritativeVideoReferenceResolver({
        queries: host.queries,
        readAsset,
        promoteLocalAsset: async ({ asset, expectedContentIdentity, signal }) => {
          if (signal?.aborted) return undefined
          const resolved = await localTransport(asset, await dataStore.readStrict())
          expect(resolved?.contentHash).toBe(expectedContentIdentity.replace(/^sha256:/u, ''))
          return signal?.aborted ? undefined : resolved?.url
        },
        resolvePublicAsset: forbidden,
        promoteGenerationArtifact: forbidden,
        resolveWorkbenchContent: async (input) => {
          const ref = input.reference
          const result = await transport({
            snapshotId: ref.snapshotId,
            bookId: ref.bookId,
            rowId: ref.rowId,
            contentId: ref.contentId,
            sha256: ref.contentHash,
            workflowId: input.workflowId,
            nodeId: ref.ownerNodeId,
            modelConfigId: input.modelConfigId,
            ...(input.signal ? { signal: input.signal } : {}),
          })
          return {
            kind: 'workbench_content',
            origin: 'storyboard',
            snapshotId: ref.snapshotId,
            contentId: ref.contentId,
            bookId: ref.bookId,
            rowId: ref.rowId,
            workflowId: input.workflowId,
            nodeId: ref.ownerNodeId,
            availability: 'available',
            ...result,
          }
        },
      })
      const posts: { path: string; body: Record<string, unknown>; headers: ProviderHttpRequest['headers'] }[] = []
      const requests: ProviderHttpRequest[] = []
      let releaseFirstPost = () => {}
      const firstPost = new Promise<void>((resolve) => {
        releaseFirstPost = resolve
      })
      const http = vi.fn(async (request: ProviderHttpRequest) => {
        requests.push(request)
        expect(request.url.origin).toBe(baseUrl)
        let body: unknown
        if (request.method === 'POST') {
          posts.push({ path: request.url.pathname, body: JSON.parse(String(request.body)), headers: request.headers })
          const taskId = 'storyboard_task_' + posts.length
          if (posts.length === 1) await firstPost
          body = seedance ? { id: taskId } : { output: { task_id: taskId, task_status: 'PENDING' } }
        } else {
          expect(request.method).toBe('GET')
          expect(request.url.pathname).toMatch(seedance ? /^\/api\/v3\/contents\/generations\/tasks\/storyboard_task_[1-4]$/ : /^\/api\/v1\/tasks\/storyboard_task_[1-4]$/)
          body = seedance ? { id: request.url.pathname.split('/').at(-1), status: 'succeeded', model, content: { video_url: 'https://storyboard-fixture.invalid/result.mp4' } } : {
            output: {
              task_id: request.url.pathname.split('/').at(-1),
              task_status: 'SUCCEEDED',
              video_url: 'https://storyboard-fixture.invalid/result.mp4',
            },
          }
        }
        return { status: 200, headers: {}, elapsedMs: 1, body: new TextEncoder().encode(JSON.stringify(body)) }
      })
      const artifactDirectory = join(directory, 'video-artifacts')
      const fixtureMedia = await createKlingEditSessionMedia(directory)
      const download = vi.fn(async (url: string) => {
        expect(url).toBe('https://storyboard-fixture.invalid/result.mp4')
        return new Response(new Uint8Array(fixtureMedia.resultBytes), {
          status: 200,
          headers: { 'content-type': 'video/mp4', 'content-length': String(fixtureMedia.resultBytes.length) },
        })
      })
      const materializer = new VideoArtifactMaterializer({
        directory: artifactDirectory,
        resultStore: new VideoResultStore({
          directory: artifactDirectory,
          fetchImpl: download,
          lookup: async (hostname) => {
            expect(hostname).toBe('storyboard-fixture.invalid')
            return [{ address: '93.184.216.34', family: 4 }]
          },
        }),
      })
      const executor = new VideoGenerationExecutor({
        requestPreparer: new VideoGenerationRequestPreparer({
          resolveRuntimeBinding,
          resolveMediaModel: forbidden,
          getMediaProviderCredential: forbidden,
          references,
        }),
        boundTaskPreparer: new VideoBoundTaskPreparer({
          resolveRuntimeBinding,
          routingSnapshots: {
            getProviderTaskRoutingSnapshot: async (runId) => {
              const run = await host.queries.requireRun(runId)
              return store.transact(run.workflowId, (unit) => unit.getProviderTaskRoutingSnapshot(runId))
            },
          },
        }),
        gateway: new ContractBackedVideoProviderGateway({
          createTaskService: (route) => createOfficialVideoTaskService(route.provider, { request: http }),
        }),
        materializer,
      })
      host.registerExecutor(executor)
      try {
        await runtime.initialize()
        const document = await runtime.documents.create({
          commandId: 'create-book',
          title: 'Synthetic native video chain',
        })
        const bookId = document.book.bookId,
          rowId = required(document.rows[0]).rowId
        const promptCell = required(
          document.cells.find(
            (cell) =>
              cell.rowId === rowId &&
              document.columns.some(
                (column) =>
                  column.columnId === cell.columnId &&
                  column.binding.kind === 'prompt' &&
                  column.binding.role === 'storyboard_video',
              ),
          ),
        )
        const imageCell = required(
          document.cells.find(
            (cell) =>
              cell.rowId === rowId &&
              document.columns.some((column) => column.columnId === cell.columnId && column.kind === 'image'),
          ),
        )
        const target = { bookId, rowId, columnId: imageCell.columnId, cellId: imageCell.cellId }
        await runtime.documents.apply({
          commandId: 'defaults',
          clientId: 'fixture',
          bookId,
          guard: { defaultsRevision: document.book.defaultsRevision },
          operation: {
            kind: 'setDefaults',
            defaults: {
              configuration: {
                modelConfigId: 'model',
                mode,
                resolution,
                aspectRatio: '16:9',
                durationSeconds: duration,
                generateAudio: false,
                ...(!seedance ? { seed: 0 } : {}),
              },
            },
            globalContext: 'Soft light.',
          },
        })
        // Seed a portable historical candidate. Its first write must use the normal adoption command.
        const history = new DatabaseSync(join(directory, 'generation.sqlite'))
        try {
          const now = () => new Date().toISOString()
          new SqliteStoryboardDocuments(history, now).putVersion({ versionId: 'prior-prompt', cellId: promptCell.cellId,
            origin: 'generation', foreignHistory: true, text: 'An adopted paper bird unfolds.', createdAt: now() })
        } finally { history.close() }
        await runtime.documents.apply({
          commandId: 'adopt-prompt',
          clientId: 'fixture',
          bookId,
          guard: { cells: [{ cellId: promptCell.cellId, expectedValueRevision: 0 }] },
          operation: {
            kind: 'adoptCellVersion', cellId: promptCell.cellId, versionId: 'prior-prompt',
          },
        })
        await runtime.documents.apply({
          commandId: 'unadopted-draft',
          clientId: 'fixture',
          bookId,
          guard: { cells: [{ cellId: promptCell.cellId, expectedDraftRevision: 0 }] },
          operation: {
            kind: 'saveCellDraft',
            cellId: promptCell.cellId,
            draft: { ...emptyStoryboardDraft(), prompt: 'UNADOPTED_DRAFT_MUST_NOT_LEAK' },
          },
        })
        const sourceBytes = new Map<string, Buffer>()
        const extraSources: {
          key: string; role: 'reference_image' | 'reference_video' | 'reference_audio'; kind: 'image' | 'video' | 'audio'
          target: StoryboardCellAddress; slotId: string; versionId: string; semanticOrder: number
        }[] = []
        const roles =
          mode === 'first_last_frame' ? (['last_frame', 'first_frame'] as const) : (['first_frame'] as const)
        for (const role of roles) {
          const bytes = await sharp({
            create: {
              width: 1280,
              height: 720,
              channels: 3,
              background: role === 'first_frame' ? '#dd5522' : '#2255dd',
            },
          })
            .png()
            .toBuffer()
          sourceBytes.set(role, bytes)
          const path = join(directory, role + '.png')
          await writeFile(path, bytes)
          pickedFiles.push(path)
          const cell = await store.workbench({ type: 'getStoryboardCell', input: { target } })
          await runtime.media.import({
            commandId: 'import-' + role,
            target,
            expectedValueRevision: cell.valueRevision,
            role: 'reference_image',
          })
        }
        if (mixedSources) {
          const append = async (key: string, kind: 'image' | 'video' | 'audio', address: StoryboardCellAddress,
            semanticOrder: number, bytes: Buffer, attach: (revision: number) => Promise<unknown>) => {
            const before = await store.workbench({ type: 'getStoryboardCell', input: { target: address } })
            const previousIds = before.value.kind === 'media' || before.value.kind === 'motion' ? before.value.slots.map(slot => slot.slotId) : []
            await attach(before.valueRevision)
            const after = await store.workbench({ type: 'getStoryboardCell', input: { target: address } })
            if (after.value.kind !== 'media' && after.value.kind !== 'motion') throw Error('Missing adopted mixed original')
            const slot = required(after.value.slots.find(slot => !previousIds.includes(slot.slotId)))
            const version = required(await store.workbench({ type: 'getStoryboardVersion', input: { versionId: required(slot.selectedVersionId) } }))
            expect(version.mediaSource).toMatchObject({ mediaKind: kind, contentId: expect.stringContaining(sha256(bytes)) })
            expect(await readFile((await library.managed.resolve(required(version.mediaSource).contentId)).filePath)).toEqual(bytes)
            sourceBytes.set(key, bytes)
            extraSources.push({ key, kind, role: kind === 'image' ? 'reference_image' : kind === 'video' ? 'reference_video' : 'reference_audio',
              target: address, slotId: slot.slotId, versionId: required(slot.selectedVersionId), semanticOrder })
          }
          const generatedBytes = await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#7048aa' } }).png().toBuffer()
          const generatedPath = join(directory, 'generated-source.png'); await writeFile(generatedPath, generatedBytes)
          const generated = await library.managed.importFile(generatedPath)
          controlledArtifacts.push({ id: 'registered-generated-source', runId: 'source-generation-run', workflowId: initial.id, nodeId: 'source-image-node',
            mediaKind: 'image', origin: 'provider_generation', role: 'original', outputIndex: 0, isPrimary: true, availability: 'available',
            locator: { kind: 'controlled_local', url: managedContentUrl(generated.content.id) }, contentIdentity: 'sha256:' + generated.content.sha256,
            metadata: { contentId: generated.content.id, sha256: generated.content.sha256, mimeType: generated.content.mimeType,
              sizeBytes: generated.content.sizeBytes, width: 1280, height: 720 }, createdAt: generated.content.createdAt })
          await library.sources.sync(true)
          const generatedEntry = required(await store.workbench({ type: 'findSource', input: { source: { kind: 'generation_artifact', artifactId: 'registered-generated-source' } } }))
          expect(generatedEntry.entry.source).toEqual({ kind: 'generation_artifact', artifactId: 'registered-generated-source' })
          const generatedPlacement = required(generatedEntry.placements.find(placement => placement.scope.kind === 'local'))
          await append('generated', 'image', target, 30000, generatedBytes, revision => runtime.media.attachLibrary({ commandId: 'attach-generated', target,
            expectedValueRevision: revision, role: 'reference_image', entryId: generatedEntry.entry.id, placementId: generatedPlacement.id,
            expectedEntryRevision: generatedEntry.entry.revision, expectedPlacementRevision: generatedPlacement.revision }))

          const cloudBytes = await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#29a8cc' } }).png().toBuffer()
          const cloudUrl = 'https://registered-cloud-fixture.invalid/frozen-original.png', cloudHash = sha256(cloudBytes)
          const cloudPath = join(directory, 'registered-cloud-original.png'); await writeFile(cloudPath, cloudBytes)
          const cloudContent = await library.managed.importFile(cloudPath)
          // Keep the registered identity and cloud placement while deliberately
          // removing only this isolated fixture's disposable local cache.
          await unlink((await library.managed.resolve(cloudContent.content.id)).filePath)
          await expect(library.managed.resolve(cloudContent.content.id)).rejects.toMatchObject({ code: 'ENOENT' })
          cloudOriginals.set(cloudUrl, cloudBytes)
          const [cloudEntry] = await store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: cloudContent.content.id },
            title: 'Registered cloud original without a local cache', contentKind: 'image', createdAt: new Date().toISOString(),
            metadata: { availability: 'remote', mimeType: 'image/png', sizeBytes: cloudBytes.length, width: 1280, height: 720 },
            placements: [{ scope: { kind: 'cloud', connectionId: 'registered-cloud' }, cloudObject: { connectionId: 'registered-cloud', vendor: 'oss', bucket: 'fixture',
              key: 'frozen-original.png', publicUrl: cloudUrl, contentHash: cloudHash } }] }] } })
          const cloud = required(cloudEntry), cloudPlacement = required(cloud.placements[0])
          const beforeExpiredImport = await store.workbench({ type: 'getStoryboardCell', input: { target } })
          expiredCloudOriginals.add(cloudUrl)
          await expect(runtime.media.attachLibrary({ commandId: 'reject-expired-cloud', target,
            expectedValueRevision: beforeExpiredImport.valueRevision, role: 'reference_image', entryId: cloud.entry.id, placementId: cloudPlacement.id,
            expectedEntryRevision: cloud.entry.revision, expectedPlacementRevision: cloudPlacement.revision })).rejects.toMatchObject({ code: 'remote_response_rejected' })
          expect(cloudDownloads).toHaveBeenCalledTimes(1)
          expect(await store.workbench({ type: 'getStoryboardCell', input: { target } })).toEqual(beforeExpiredImport)
          expect(await store.workbench({ type: 'getEntry', input: { entryId: cloud.entry.id } })).toEqual(cloud)
          expect(posts).toHaveLength(0)
          expect(upload).not.toHaveBeenCalled()
          expiredCloudOriginals.delete(cloudUrl)
          await append('cloud', 'image', target, 30000, cloudBytes, revision => runtime.media.attachLibrary({ commandId: 'attach-cloud', target,
            expectedValueRevision: revision, role: 'reference_image', entryId: cloud.entry.id, placementId: cloudPlacement.id,
            expectedEntryRevision: cloud.entry.revision, expectedPlacementRevision: cloudPlacement.revision }))
          expect(cloudDownloads).toHaveBeenCalledTimes(2); expect(cloudDownloads.mock.calls[0]?.[0]).toBe(cloudUrl)

          let entity = 0
          const sceneContent = createDirectorSceneContent('Registered Director source', () => 'entity-' + ++entity)
          const scene = await store.workbench({ type: 'createDirectorScene', input: { operationId: 'create-provenance-scene', sceneId: 'provenance-scene', content: sceneContent } })
          const frozen = freezeDirectorRender(scene, { operationId: 'director-source', sceneId: scene.id, expectedRevision: scene.revision,
            shotId: sceneContent.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 })
          const directorBytes = await sharp({ create: { width: frozen.width, height: frozen.height, channels: 3, background: '#bb9843' } }).png().toBuffer()
          const directorPath = join(directory, 'director-source.png'); await writeFile(directorPath, directorBytes)
          const directorOriginal = await library.managed.importFile(directorPath)
          await store.workbench({ type: 'publishDirectorOutput', input: { exportId: 'director-provenance-output', contentId: directorOriginal.content.id, snapshot: frozen } })
          await append('director', 'image', target, 30000, directorBytes, revision => runtime.media.attachDirector({ commandId: 'attach-director', target,
            expectedValueRevision: revision, role: 'reference_image', exportId: 'director-provenance-output' }))
          const directorVersion = required(await store.workbench({ type: 'getStoryboardVersion', input: { versionId: required(extraSources.find(source => source.key === 'director')).versionId } }))
          expect(directorVersion.mediaSource?.director).toMatchObject({ exportId: 'director-provenance-output', sceneId: scene.id, sceneRevision: scene.revision })

          const currentBook = await store.workbench({ type: 'getStoryboardBook', input: { bookId } })
          const mediaAddress = (kind: 'audio' | 'video') => {
            const column = required(currentBook.columns.find(column => column.kind === kind && column.binding.kind === 'reference'))
            const cell = required(currentBook.cells.find(cell => cell.columnId === column.columnId && cell.rowId === rowId))
            return { bookId, rowId, columnId: column.columnId, cellId: cell.cellId }
          }
          for (const kind of ['video', 'audio'] as const) {
            const address = mediaAddress(kind), bytes = kind === 'video' ? fixtureMedia.sourceBytes : pcmOriginal()
            const file = kind === 'video' ? fixtureMedia.source : join(directory, 'mixed-audio.wav')
            if (kind === 'audio') await writeFile(file, bytes)
            await append('mixed-' + kind, kind, address, kind === 'video' ? 140000 : 120000, bytes, revision => {
              pickedFiles.push(file)
              return runtime.media.import({ commandId: 'import-mixed-' + kind, target: address, expectedValueRevision: revision, role: ('reference_' + kind) as StoryboardReferenceRole })
            })
          }
        }
        const attached = await store.workbench({ type: 'getStoryboardCell', input: { target } })
        if (attached.value.kind !== 'media') throw Error('Expected adopted image slots')
        // The serialized array is deliberately last-before-first. Semantic order,
        // not attachment timing or array position, determines the native frame URLs.
        const orderedSlots = attached.value.slots.map((slot, index) => ({
          ...slot,
          order: roles[index] === 'first_frame' ? 2 : mixedSources ? 8 + index * 3 : 8,
        }))
        await runtime.documents.apply({
          commandId: 'order-roles',
          clientId: 'fixture',
          bookId,
          guard: { cells: [{ cellId: imageCell.cellId, expectedValueRevision: attached.valueRevision }] },
          operation: { kind: 'setCellValue', cellId: imageCell.cellId, value: { kind: 'media', slots: orderedSlots } },
        })
        const added = await commands.addStoryboardToCanvas({
          commandId: 'create-canvas-shot',
          bookId,
          workspaceItemId: 'canvas',
          expectedGraphRevision: initial.revision,
          rowIds: [rowId],
          createVideoNodes: true,
        })
        const nodeId = required(added.createdVideoNodeIds[0]),
          workflowId = added.workflowId
        const identity = { workflowId, nodeId, expectedWorkflowRevision: added.graphRevision }
        const preview = await commands.previewCanvasStoryboardInput({ workflowId, nodeId })
        expect(preview.state, JSON.stringify(preview.diagnostics)).toBe('ready')
        expect(preview.prompt).toBe('An adopted paper bird unfolds.')
        expect((await application.preflight(identity)).ok).toBe(true)
        expect(requests).toHaveLength(0)
        expect(upload).not.toHaveBeenCalled()
        expect(download).not.toHaveBeenCalled()
        const firstRequest = { ...identity, commandId: 'generate-live' }
        const live = await application.start(firstRequest)
        await vi.waitFor(
          async () => {
            const current = await host.queries.requireRun(live.id)
            expect(posts.length === 1 || current.status === 'failed').toBe(true)
          },
          { timeout: 15000 },
        )
        expect(
          posts,
          JSON.stringify({
            run: await host.queries.requireRun(live.id),
            hostErrors,
            uploads: upload.mock.calls.length,
          }),
        ).toHaveLength(1)
        const accepted = await host.queries.requireRun(live.id)
        expect(accepted.owner).toEqual({ kind: 'canvas', workspaceItemId: 'canvas', workflowId, nodeId })
        const snapshot = required(sanitizeGenerationInputSnapshot(accepted.graphSnapshot))
        const shot = required(snapshot.storyboard)
        expect(snapshot).toMatchObject({ workflowId, targetNodeId: nodeId, storyboard: { bookId, rowId } })
        expect(accepted.inputSnapshot.prompt).toBe(preview.prompt)
        expect(accepted.configurationSnapshot).toMatchObject({
          modelId: model,
          generationMode: 'reference',
          ...(!seedance ? { seed: 0 } : {}),
          generateAudio: false,
        })
        const expectedSourceRoles = mode === 'first_last_frame' ? ['first_frame', 'last_frame'] : ['first_frame']
        const expectedSources: typeof extraSources = expectedSourceRoles.map((key) => {
          const slot = required(orderedSlots[roles.findIndex(role => role === key)])
          return { key, role: 'reference_image' as const, kind: 'image' as const, target,
            slotId: slot.slotId, versionId: required(slot.selectedVersionId), semanticOrder: 30000 }
        })
        expectedSources.push(...extraSources)
        const expectedReferences: (typeof extraSources[number] & { bytes: Buffer; hash: string; order: number; url: string })[] = []
        for (const source of expectedSources) {
          const cell = await store.workbench({ type: 'getStoryboardCell', input: { target: source.target } })
          if (cell.value.kind !== 'media' && cell.value.kind !== 'motion') throw Error('Expected adopted original slots')
          const slot = required(cell.value.slots.find((candidate) => candidate.slotId === source.slotId))
          const bytes = required(sourceBytes.get(source.key)), hash = sha256(bytes)
          expectedReferences.push({ ...source, bytes, hash, order: source.semanticOrder + slot.order,
            url: required(transported.get(hash)).url })
        }
        expectedReferences.sort((left, right) => left.order - right.order)
        expect(snapshot.references).toHaveLength(mixedSources ? 6 : expectedSourceRoles.length)
        expect(snapshot.references.map((ref) => ref.role)).toEqual(expectedReferences.map((source) => source.role))
        expect(snapshot.references.map((ref) => ref.mediaKind)).toEqual(expectedReferences.map((source) => source.kind))
        expect(snapshot.references.map((ref) => ref.order)).toEqual(expectedReferences.map((_, index) => index))
        const persisted = await store.workbench({ type: 'getStoryboardShotSnapshot', input: { snapshotId: shot.snapshotId } })
        expect(persisted).toMatchObject({
          bookId, rowId, semanticHash: shot.semanticHash,
          snapshot: { canvasOwner: { workflowId, nodeId, modelConfigId: 'model' } },
        })
        for (const [index, source] of expectedReferences.entries()) {
          const { role, kind, bytes, hash } = source
          const ref = required(snapshot.references[index])
          expect(ref).toMatchObject({
            contentIdentity: 'sha256:' + hash,
            contentHash: hash,
            mediaKind: kind,
            role,
            order: index,
            source: { kind: 'workbench_content', snapshotId: shot.snapshotId, bookId, rowId, ownerNodeId: nodeId },
          })
          expect(required(transported.get(hash)).bytes).toEqual(bytes)
          expect(source.url).toBe('https://storyboard-fixture.invalid/originals/' + hash + (kind === 'video' ? '.mp4' : kind === 'audio' ? '.wav' : '.png'))
          expect(persisted?.contentIds).toContain(ref.source.kind === 'workbench_content' ? ref.source.contentId : '')
          expect(persisted).toMatchObject({
            snapshot: {
              compiled: {
                references: expect.arrayContaining([
                  {
                    cellId: source.target.cellId,
                    columnId: source.target.columnId,
                    slotId: source.slotId,
                    versionId: source.versionId,
                    role,
                    order: source.order,
                    original: expect.objectContaining({ sha256: hash, mediaKind: kind,
                      ...(kind === 'image' ? { width: 1280, height: 720 } : kind === 'video' ? { width: 720, height: 720, durationMs: 2000 } : { durationMs: 3000 }) }),
                    source: expect.objectContaining({ mediaKind: kind, availability: 'available' }),
                  },
                ]),
              },
            },
          })
        }
        const expectedInput = {
          prompt: preview.prompt,
          reference_urls: expectedReferences.map((source) => source.url),
        }
        const expectedPayload = seedance ? {
          model, content: [{ type: 'text', text: preview.prompt }, ...expectedReferences.map(({ kind, role, url }) => ({ type: kind + '_url', [kind + '_url']: { url }, role }))],
          resolution, ratio: '16:9', duration, generate_audio: false, watermark: false, return_last_frame: false,
        } : {
          model,
          input: expectedInput,
          parameters: { duration: 5, seed: 0, watermark: false, audio: false, size: '1280*720' },
        }
        expect(required(posts[0]).path).toBe(
          seedance ? '/api/v3/contents/generations/tasks' : '/api/v1/services/aigc/video-generation/video-synthesis',
        )
        expect(required(posts[0]).body).toEqual(expectedPayload)
        expect(new Headers(required(posts[0]).headers).get('Authorization')).toBe('Bearer fixture-only-key')
        expect(JSON.stringify(posts)).not.toContain('UNADOPTED_DRAFT_MUST_NOT_LEAK')
        expect(JSON.stringify(posts)).not.toMatch(/hoodmagic-|\"(?:url|image_url|video_url|audio_url)\":\"(?:file:|blob:|data:)/)

        // Edit the actual book while the original generation POST is in flight.
        await runtime.documents.apply({
          commandId: 'edit-live-prompt',
          clientId: 'fixture',
          bookId,
          guard: { cells: [{ cellId: promptCell.cellId, expectedValueRevision: 1 }] },
          operation: {
            kind: 'setCellValue',
            cellId: promptCell.cellId,
            value: { kind: 'text', text: 'LATER_LIVE_EDIT' },
          },
        })
        const changedBytes = await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#22bb55' } })
          .png()
          .toBuffer()
        const changedPath = join(directory, 'later-first.png')
        await writeFile(changedPath, changedBytes)
        pickedFiles.push(changedPath)
        const currentImage = await store.workbench({ type: 'getStoryboardCell', input: { target } })
        await runtime.media.import({
          commandId: 'replace-live-first',
          target,
          expectedValueRevision: currentImage.valueRevision,
          role: 'reference_image',
          slotId: required(orderedSlots[roles.findIndex(role => role === 'first_frame')]).slotId,
        })
        const livePreview = await commands.previewCanvasStoryboardInput({ workflowId, nodeId })
        expect(livePreview.prompt).toContain('LATER_LIVE_EDIT')
        expect(livePreview.semanticHash).not.toBe(preview.semanticHash)
        expect(posts).toHaveLength(1)
        releaseFirstPost()
        await host.waitForIdle()
        const liveResult = await host.queries.requireRun(live.id)
        expect(liveResult.status, JSON.stringify({ run: liveResult, hostErrors })).toBe('succeeded')
        expect(liveResult.inputSnapshot).toEqual(accepted.inputSnapshot)
        expect((await application.start(firstRequest)).id).toBe(live.id)
        await host.waitForIdle()
        expect(posts).toHaveLength(1)

        // A new task with the live edge captures the edited adopted row, while
        // the already completed task retains its original recipe and media.
        const editedLive = await application.start({ ...identity, commandId: 'generate-edited-live' })
        await host.waitForIdle()
        const editedLiveResult = await host.queries.requireRun(editedLive.id)
        expect(editedLiveResult.status, JSON.stringify({ run: editedLiveResult, hostErrors })).toBe('succeeded')
        expect(editedLiveResult.inputSnapshot.prompt).toBe(livePreview.prompt)
        expect(editedLiveResult.inputSnapshot.prompt).toContain('LATER_LIVE_EDIT')
        expect(editedLiveResult.graphSnapshot).not.toEqual(liveResult.graphSnapshot)
        expect(posts).toHaveLength(2)
        const editedUrls = expectedReferences.map(source => source.key === 'first_frame'
          ? 'https://storyboard-fixture.invalid/originals/' + sha256(changedBytes) + '.png' : source.url)
        expect(required(posts[1]).body).toEqual(seedance ? {
          ...expectedPayload,
          content: [{ type: 'text', text: livePreview.prompt }, ...expectedReferences.map(({ kind, role }, index) => ({ type: kind + '_url', [kind + '_url']: { url: editedUrls[index] }, role }))],
        } : { ...expectedPayload, input: { prompt: livePreview.prompt, reference_urls: editedUrls } })
        expect(required(transported.get(sha256(changedBytes))).bytes).toEqual(changedBytes)
        expect((await host.queries.requireRun(live.id)).inputSnapshot).toEqual(accepted.inputSnapshot)
        expect((await host.queries.requireRun(live.id)).graphSnapshot).toEqual(accepted.graphSnapshot)

        // Explicitly retain the already accepted original, not today's edited row.
        const detached = await commands.detachStoryboardInput({
          commandId: 'retain-accepted',
          workflowId,
          nodeId,
          expectedGraphRevision: added.graphRevision,
          mode: 'retain_effective',
          snapshotId: shot.snapshotId,
        })
        const persistedWorkflow = await new WorkflowRepository({ dataDirectory: directory }).getWorkflow(workflowId)
        expect(persistedWorkflow.edges.filter((edge) => edge.targetNodeId === nodeId)).toHaveLength(0)
        expect(persistedWorkflow.nodes.find((node) => node.id === nodeId)).toMatchObject({
          data: { storyboardInput: { retainedSnapshotId: shot.snapshotId } },
        })
        const retainedPreview = await commands.previewCanvasStoryboardInput({ workflowId, nodeId })
        expect(retainedPreview.prompt).toBe(preview.prompt)
        expect(retainedPreview.semanticHash).toBe(preview.semanticHash)
        expect(posts).toHaveLength(2)
        const retainedRequest = {
          commandId: 'generate-retained',
          workflowId,
          nodeId,
          expectedWorkflowRevision: detached.graphRevision,
        }
        const retained = await application.start(retainedRequest)
        await host.waitForIdle()
        const retainedResult = await host.queries.requireRun(retained.id)
        expect(retainedResult.status, JSON.stringify({ run: retainedResult, hostErrors })).toBe('succeeded')
        expect(retainedResult.owner).toEqual(liveResult.owner)
        expect(retainedResult.inputSnapshot).toEqual(liveResult.inputSnapshot)
        expect(retainedResult.graphSnapshot).toMatchObject({
          storyboard: shot,
          workflowRevision: detached.graphRevision,
        })
        expect(posts).toHaveLength(3)
        expect(required(posts[2]).body).toEqual(expectedPayload)
        expect(JSON.stringify([posts[0], posts[2]])).not.toMatch(/UNADOPTED_DRAFT_MUST_NOT_LEAK|LATER_LIVE_EDIT/)
        expect((await application.start(retainedRequest)).id).toBe(retained.id)
        await host.waitForIdle()
        expect(posts).toHaveLength(3)
        expect(download).toHaveBeenCalledTimes(3)
        for (const run of [liveResult, editedLiveResult, retainedResult]) {
          const artifacts = await host.queries.getArtifacts(run.id)
          expect(artifacts).toHaveLength(1)
          const artifact = required(artifacts[0])
          expect(artifact).toMatchObject({
            runId: run.id,
            workflowId,
            nodeId,
            availability: 'available',
            contentIdentity: 'sha256:' + sha256(fixtureMedia.resultBytes),
            metadata: {
              storage: 'managed_local',
              videoInputMediaFacts: { width: 720, height: 720, durationSeconds: 5 },
            },
          })
          const local = required(await materializer.resolveArtifact(artifact.id, artifact.contentIdentity))
          expect(await readFile(local.filePath)).toEqual(fixtureMedia.resultBytes)
          expect(JSON.stringify(run)).not.toMatch(/fixture-only-key|storyboard-fixture.invalid|later-first.png/)
        }
        const firstRef = required(snapshot.references[0])
        if (firstRef.source.kind !== 'workbench_content') throw Error('Expected an exact accepted managed source')
        const transportRequest = {
          snapshotId: shot.snapshotId,
          bookId,
          rowId,
          contentId: firstRef.source.contentId,
          sha256: required(firstRef.contentHash),
          workflowId,
          nodeId,
          modelConfigId: 'model',
        }
        const uploadCount = upload.mock.calls.length
        await expect(transport({ ...transportRequest, nodeId: 'another-node' })).rejects.toMatchObject({
          code: 'storyboard_owner_invalid',
        })
        await expect(transport({ ...transportRequest, workflowId: 'another-workflow' })).rejects.toMatchObject({
          code: 'storyboard_owner_invalid',
        })
        await expect(transport({ ...transportRequest, sha256: 'f'.repeat(64) })).rejects.toMatchObject({
          code: 'storyboard_reference_missing',
        })
        expect(upload).toHaveBeenCalledTimes(uploadCount)
        expect(posts).toHaveLength(3)

        // V01 control: independently import the same accepted original bytes via
        // the ordinary Main asset service, compile real Canvas edges and run the
        // normal video path. Equal hashes alone are not enough: compare the
        // actual native POST, the bytes uploaded, and each target's durable result.
        const ordinaryAssets: AssetItem[] = []
        for (const [index, source] of expectedReferences.entries()) {
          const reference = required(snapshot.references[index])
          if (reference.source.kind !== 'workbench_content') throw Error('Expected accepted managed content')
          const original = await library.managed.resolve(reference.source.contentId)
          expect(await readFile(original.filePath)).toEqual(source.bytes)
          pickedFiles.push(original.filePath)
          const imported = await localAssets.importLocalAssets({
            assetType: source.kind === 'image' ? 'Image' : source.kind === 'video' ? 'Video' : 'Audio',
            allowMultiple: false,
          })
          expect(imported.cancelled).toBe(false)
          expect(imported.items).toHaveLength(1)
          const asset = required(await readAsset(required(imported.items[0]).id))
          expect(asset).toMatchObject({
            contentHash: source.hash, sizeBytes: source.bytes.length, status: 'Active',
            sourceType: 'local_file', libraryKind: 'local',
          })
          expect(await readFile(required(asset.localFilePath))).toEqual(source.bytes)
          ordinaryAssets.push(asset)
        }
        expect(upload).toHaveBeenCalledTimes(uploadCount)
        const ordinaryDraftId = 'ordinary-video-control'
        const ordinaryNodes: WorkflowNode[] = mixedSources ? [] : ordinaryAssets.map((asset, index) => ({
          id: 'ordinary-source-' + index,
          type: asset.assetType === 'Image' ? 'image_asset' : asset.assetType === 'Video' ? 'video_asset' : 'audio_asset',
          position: { x: 0, y: index * 120 },
          data: {
            assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: asset.status, namespace: 'hoodmagic',
            ...(asset.width ? { width: asset.width } : {}), ...(asset.height ? { height: asset.height } : {}),
          },
        }))
        ordinaryNodes.push({
          id: ordinaryDraftId, type: 'video_generation', position: { x: 300, y: 0 },
          data: {
            label: 'Ordinary video dual-path control', modelConfigId: 'model', prompt: preview.prompt,
            generationMode: 'reference', resolution, ratio: '16:9', duration, generateAudio: false,
            enableWebSearch: false, watermark: false, returnLastFrame: false, ...(!seedance ? { seed: 0 } : {}),
            // Normal Canvas stores explicit mixed-media chip order in this
            // production contract; edge order is scoped separately per port.
            ...(mixedSources ? { operationReferenceAssets: ordinaryAssets.map((asset, index) => ({
              assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: asset.status, namespace: 'hoodmagic' as const,
              mediaType: asset.assetType, role: required(expectedReferences[index]).role, order: index,
              ...(asset.width ? { width: asset.width } : {}), ...(asset.height ? { height: asset.height } : {}),
            })) } : {}),
          },
        })
        const ordinaryEdges: WorkflowEdge[] = mixedSources ? [] : expectedReferences.map(({ kind }, index) => ({
          id: 'ordinary-edge-' + index, sourceNodeId: 'ordinary-source-' + index, sourceHandle: kind,
          targetNodeId: ordinaryDraftId,
          targetHandle: kind === 'image' ? 'referenceImages' : kind === 'video' ? 'referenceVideos' : 'referenceAudios',
          order: index,
          binding: { mode: 'asset', sourceNodeId: 'ordinary-source-' + index, assetId: required(ordinaryAssets[index]).id },
        }))
        const ordinaryGraph = await workflows.applyCanvasCommand({
          commandId: 'add-ordinary-video-control', workflowId, expectedGraphRevision: detached.graphRevision,
          operations: [{ type: 'add_nodes', nodes: ordinaryNodes }, ...(ordinaryEdges.length ? [{ type: 'connect_edges' as const, edges: ordinaryEdges }] : [])],
        })
        const ordinaryNodeId = required(ordinaryGraph.nodeIdentityAssignments.find((assignment) => assignment.draftNodeId === ordinaryDraftId)).permanentNodeId
        const plainWorkflow = await workflows.getWorkflow(workflowId)
        expect(required(plainWorkflow.nodes.find((node) => node.id === ordinaryNodeId)).data).not.toHaveProperty('storyboardInput')
        expect(plainWorkflow.edges.some((edge) => edge.targetNodeId === ordinaryNodeId && edge.targetHandle === 'shotInput')).toBe(false)
        const ordinaryPreflight = new CanvasGenerationPreflightService({
          storyboard: inputs,
          getWorkflow: (id) => workflows.getWorkflow(id),
          resolveCatalogCapability: capabilityFor,
          bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
          resolveStaticAssetContentIdentity: async ({ assetId }) => {
            const asset = await readAsset(assetId)
            return asset?.contentHash ? 'sha256:' + asset.contentHash : undefined
          },
          resolveAssetMediaKind: async ({ assetId }) => {
            const asset = await readAsset(assetId)
            return asset?.assetType === 'Image' ? 'image' : asset?.assetType === 'Video' ? 'video' : asset?.assetType === 'Audio' ? 'audio' : undefined
          },
        })
        const ordinaryApplication = new CanvasGenerationApplicationService({ preflight: ordinaryPreflight, generationHost: host })
        const ordinaryIdentity = { workflowId, nodeId: ordinaryNodeId, expectedWorkflowRevision: ordinaryGraph.graphRevision }
        const ordinaryPreview = await ordinaryPreflight.preflight(ordinaryIdentity)
        expect(ordinaryPreview.ok, JSON.stringify(ordinaryPreview.diagnostics)).toBe(true)
        expect(ordinaryPreview.snapshot?.storyboard).toBeUndefined()
        expect(upload).toHaveBeenCalledTimes(uploadCount)
        expect(posts).toHaveLength(3)
        const ordinaryRequest = { ...ordinaryIdentity, commandId: 'generate-ordinary-video-control' }
        const ordinary = await ordinaryApplication.start(ordinaryRequest)
        await host.waitForIdle()
        const ordinaryResult = await host.queries.requireRun(ordinary.id)
        expect(ordinaryResult.status, JSON.stringify({ run: ordinaryResult, hostErrors })).toBe('succeeded')
        expect(ordinaryResult).toMatchObject({ workflowId, nodeId: ordinaryNodeId })
        expect(ordinaryResult.inputSnapshot.prompt).toBe(preview.prompt)
        const ordinarySnapshot = required(sanitizeGenerationInputSnapshot(ordinaryResult.graphSnapshot))
        expect(ordinarySnapshot.storyboard).toBeUndefined()
        expect(ordinarySnapshot.references).toHaveLength(expectedReferences.length)
        for (const [index, source] of expectedReferences.entries()) {
          expect(ordinarySnapshot.references[index]).toMatchObject({
            origin: mixedSources ? 'uploaded_asset' : 'legacy_static_asset', contentIdentity: 'sha256:' + source.hash, contentHash: source.hash,
            mediaKind: source.kind, role: source.role, order: index,
            source: { kind: 'asset', assetId: required(ordinaryAssets[index]).id },
          })
        }
        const ordinaryUploads = upload.mock.calls.slice(uploadCount)
        expect(ordinaryUploads).toHaveLength(expectedReferences.length)
        expect(ordinaryUploads.map(([source]) => source.contentHash).sort()).toEqual(expectedReferences.map((source) => source.hash).sort())
        for (const [source] of ordinaryUploads) {
          const expected = required(expectedReferences.find((reference) => reference.hash === source.contentHash))
          const asset = required(ordinaryAssets.find((candidate) => candidate.contentHash === source.contentHash))
          expect(source.filePath).toBe(asset.localFilePath)
          expect(await readFile(source.filePath)).toEqual(expected.bytes)
        }
        expect(posts).toHaveLength(4)
        expect(required(posts[3]).path).toBe(required(posts[0]).path)
        expect(required(posts[3]).body).toEqual(expectedPayload)
        expect(required(posts[3]).body).toEqual(required(posts[0]).body)
        expect(new Headers(required(posts[3]).headers).get('Authorization')).toBe('Bearer fixture-only-key')
        expect(JSON.stringify(posts)).not.toMatch(/hoodmagic-|\"(?:url|image_url|video_url|audio_url)\":\"(?:file:|blob:|data:)/)
        expect(download).toHaveBeenCalledTimes(4)
        const ordinaryArtifacts = await host.queries.getArtifacts(ordinary.id)
        expect(ordinaryArtifacts).toHaveLength(1)
        const ordinaryArtifact = required(ordinaryArtifacts[0])
        expect(ordinaryArtifact).toMatchObject({
          workflowId, nodeId: ordinaryNodeId, runId: ordinary.id, availability: 'available',
          contentIdentity: 'sha256:' + sha256(fixtureMedia.resultBytes),
          metadata: { storage: 'managed_local', videoInputMediaFacts: { width: 720, height: 720, durationSeconds: 5 } },
        })
        expect(await readFile(required(await materializer.resolveArtifact(ordinaryArtifact.id, ordinaryArtifact.contentIdentity)).filePath)).toEqual(fixtureMedia.resultBytes)
        const retainedArtifact = required((await host.queries.getArtifacts(retained.id))[0])
        expect(await host.queries.getSelection(workflowId, ordinaryNodeId)).toMatchObject({ runId: ordinary.id, artifactId: ordinaryArtifact.id, nodeId: ordinaryNodeId })
        expect(await host.queries.getSelection(workflowId, nodeId)).toMatchObject({ runId: retained.id, artifactId: retainedArtifact.id, nodeId })
        const replayApplication = new CanvasGenerationApplicationService({ preflight: ordinaryPreflight, generationHost: host })
        expect((await replayApplication.start(ordinaryRequest)).id).toBe(ordinary.id)
        await host.waitForIdle()
        expect(posts).toHaveLength(4)
        expect(download).toHaveBeenCalledTimes(4)
        expect(upload).toHaveBeenCalledTimes(uploadCount + expectedReferences.length)
        expect((await host.queries.requireRun(live.id)).graphSnapshot).toEqual(accepted.graphSnapshot)
        const reopened = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
        try {
          await reopened.transact(workflowId, async (unit) => {
            for (const [run, artifact, targetNodeId] of [
              [ordinaryResult, ordinaryArtifact, ordinaryNodeId],
              [retainedResult, retainedArtifact, nodeId],
            ] as const) {
              expect(await unit.getRun(run.id)).toEqual(run)
              expect(await unit.getArtifacts(run.id)).toEqual([artifact])
              expect(await unit.getSelection(workflowId, targetNodeId)).toMatchObject({ runId: run.id, artifactId: artifact.id, nodeId: targetNodeId })
            }
          })
        } finally { await reopened.close() }
        const reopenedGraph = await new WorkflowRepository({ dataDirectory: directory }).getWorkflow(workflowId)
        const reopenedAssets = (await new VideoToolDataStore(join(directory, 'data.json')).readStrict()).assetCache.items
        for (const asset of ordinaryAssets) {
          expect(reopenedAssets.find((candidate) => candidate.id === asset.id)).toMatchObject({
            id: asset.id, contentHash: asset.contentHash, sizeBytes: asset.sizeBytes, localFilePath: asset.localFilePath,
          })
        }
        const reopenedOrdinary = required(reopenedGraph.nodes.find((node) => node.id === ordinaryNodeId))
        expect(reopenedOrdinary).toMatchObject({ type: 'video_generation', data: { prompt: preview.prompt, modelConfigId: 'model', generationMode: 'reference' } })
        expect(reopenedOrdinary.data).not.toHaveProperty('storyboardInput')
        expect(reopenedGraph.edges.some((edge) => edge.targetNodeId === ordinaryNodeId && edge.targetHandle === 'shotInput')).toBe(false)
        expect(reopenedGraph.edges.filter((edge) => edge.targetNodeId === ordinaryNodeId)).toHaveLength(ordinaryEdges.length)
        if (mixedSources) expect(reopenedOrdinary.data).toMatchObject({ operationReferenceAssets: ordinaryAssets.map((asset, index) => ({ assetId: asset.id, role: required(expectedReferences[index]).role, order: index })) })
        if (!seedance && mode === 'first_frame') {
          // Reproduce post-acceptance disappearance/corruption using the real
          // managed store, executor, host and SQLite. Faults affect only this
          // isolated fixture and are restored before checking the observations.
          expect(hostErrors).toEqual([])
          const acceptedOriginal = await library.managed.resolve(firstRef.source.contentId)
          const originalBytes = await readFile(acceptedOriginal.filePath)
          const beforeSourceRecord = await store.workbench({ type: 'getManagedContent', input: { id: firstRef.source.contentId } })
          const beforeShot = await store.workbench({ type: 'getStoryboardShotSnapshot', input: { snapshotId: shot.snapshotId } })
          const beforeBook = await runtime.documents.get(bookId)
          const beforeSelection = await host.queries.getSelection(workflowId, nodeId)
          const failures = []
          for (const fault of ['missing', 'tampered'] as const) {
            try {
              if (fault === 'missing') await unlink(acceptedOriginal.filePath)
              else await writeFile(acceptedOriginal.filePath, Buffer.alloc(originalBytes.length, 0x61))
              const failed = await application.start({
                workflowId, nodeId, expectedWorkflowRevision: ordinaryGraph.graphRevision,
                commandId: 'generate-retained-' + fault + '-original',
              })
              await host.waitForIdle()
              const result = await host.queries.requireRun(failed.id)
              failures.push({ fault, status: result.status, error: result.error })
              expect(await host.queries.getArtifacts(failed.id)).toEqual([])
              expect(result.inputSnapshot).toEqual(retainedResult.inputSnapshot)
              expect(result.graphSnapshot).toMatchObject({ storyboard: shot })
              expect(await store.transact(workflowId, (unit) => unit.getRun(failed.id))).toEqual(result)
            } finally {
              await writeFile(acceptedOriginal.filePath, originalBytes)
            }
          }
          expect(posts).toHaveLength(4)
          expect(download).toHaveBeenCalledTimes(4)
          expect(upload).toHaveBeenCalledTimes(uploadCount + expectedReferences.length)
          expect(await store.workbench({ type: 'getManagedContent', input: { id: firstRef.source.contentId } })).toEqual(beforeSourceRecord)
          expect(await store.workbench({ type: 'getStoryboardShotSnapshot', input: { snapshotId: shot.snapshotId } })).toEqual(beforeShot)
          expect(await runtime.documents.get(bookId)).toEqual(beforeBook)
          expect(await host.queries.getSelection(workflowId, nodeId)).toEqual(beforeSelection)
          expect(await readFile(acceptedOriginal.filePath)).toEqual(originalBytes)
          expect(failures).toMatchObject([
            { fault: 'missing', status: 'failed', error: { code: 'video_reference_original_unreadable', retryable: false } },
            { fault: 'tampered', status: 'failed', error: { code: 'video_reference_source_changed', retryable: false } },
          ])
          expect(JSON.stringify(failures)).not.toMatch(/(?:[A-Za-z]:[\\/]|ENOENT|signature|filePath|blobs[\\/])/u)
        }
        expect(hostErrors).toEqual(!seedance && mode === 'first_frame' ? [
          expect.objectContaining({ code: 'video_reference_original_unreadable' }),
          expect.objectContaining({ code: 'video_reference_source_changed' }),
        ] : [])
      } finally {
        releaseFirstPost()
        await runtime.dispose()
        await host.dispose()
        await library.dispose()
        await store.close()
        await rm(directory, { recursive: true, force: true })
      }
    },
    60000,
  )
})

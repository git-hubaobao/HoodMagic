import { DatabaseSync } from 'node:sqlite'
import { SqliteStoryboardDocuments } from './SqliteStoryboardDocuments'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  type CanvasGenerationNode,
  type ProviderHttpRequest,
  sanitizeGenerationInputSnapshot,
} from '@hoodmagic/video-core'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { emptyStoryboardDraft } from '../../../shared/workbench/storyboardDefaults'
import { createKlingEditSessionMedia } from '../../../test-support/klingEditSessionMedia'
import { createOfficialVideoTaskService } from '../../bootstrap/OfficialVideoTaskService'
import { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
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
import type { ObjectStorageService } from '../../services/objectStorage/objectStorageService'
import { VideoResultStore } from '../../videos/videoResultStore'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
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
const cases: { model: string; mode: 'first_frame' | 'first_last_frame' }[] = [
  { model: 'wan2.6-r2v-flash', mode: 'first_frame' as const },
]

/**
 * The catalog/credential is an explicit reviewed, ready fixture. Object-storage
 * upload/head, provider HTTP, download fetch/DNS and file-picker selection are
 * the only I/O boundary doubles. No compiler, preflight, command factory, host,
 * reference verifier, adapter, SQLite, managed original or materializer is mocked.
 */
describe('Storyboard SB36 accepted versus next live video transport', () => {
  it.each(cases)(
    'SB36 $model retains the in-flight accepted input and compiles current row values for the next generation',
    async ({ model, mode }) => {
      const root = join(process.cwd(), 'tmp', 'main-tests')
      await mkdir(root, { recursive: true })
      const directory = await mkdtemp(join(root, 'storyboard-video-transport-'))
      const values = required(officialVideoCapabilityValues(model))
      const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
        version: 5,
        providerProfiles: [
          { id: 'profile', providerDefinitionId: 'bailian', name: 'Synthetic native Wan', enabled: true },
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
            adapterId: 'bailian.wan',
            contractVersion: 1,
            capabilitySchemaId: 'capability.bailian.wan.v1',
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
        providerDefinitionId: 'bailian',
        adapterId: 'bailian.wan',
        contractVersion: 1,
        mediaKind: 'video',
        upstreamModel: model,
        endpointSchemaId: 'endpoint.bailian-wan.v1',
        endpointConfig: { baseUrl: 'https://dashscope.aliyuncs.com' },
        credentials: { apiKey: 'fixture-only-key' },
        capabilitySchemaId: 'capability.bailian.wan.v1',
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
      const library = new WorkbenchLibraryService({
        dataDirectory: directory,
        store,
        readData: () => dataStore.read(),
        listCloudConnections: async () => [],
        listControlledArtifacts: async () => [],
        getTextItem: async () => undefined,
        dialog: {
          showOpenDialog: async () => ({ canceled: false, filePaths: [required(pickedFiles.shift())] }),
          showSaveDialog: forbidden,
          showMessageBox: forbidden,
        },
        cloud: { headObject: forbidden, uploadFile: forbidden },
        fetchImpl: forbidden,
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
        const url = 'https://storyboard-fixture.invalid/originals/' + source.contentHash + '.png'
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
      const transport = createStoryboardCanvasReferenceTransport({
        store,
        library,
        storage: { uploadFile: upload, headObject: head },
        readData: () => dataStore.read(),
        catalog: async () => catalog,
      })
      const references = createAuthoritativeVideoReferenceResolver({
        queries: host.queries,
        readAsset: forbidden,
        promoteLocalAsset: forbidden,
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
        expect(request.url.origin).toBe('https://dashscope.aliyuncs.com')
        let body: unknown
        if (request.method === 'POST') {
          posts.push({ path: request.url.pathname, body: JSON.parse(String(request.body)), headers: request.headers })
          const taskId = 'storyboard_task_' + posts.length
          if (posts.length === 1) await firstPost
          body = { output: { task_id: taskId, task_status: 'PENDING' } }
        } else {
          expect(request.method).toBe('GET')
          expect(request.url.pathname).toMatch(/^\/api\/v1\/tasks\/storyboard_task_[12]$/)
          body = {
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
                resolution: '720p',
                aspectRatio: '16:9',
                durationSeconds: 5,
                generateAudio: false,
                seed: 0,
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
        const attached = await store.workbench({ type: 'getStoryboardCell', input: { target } })
        if (attached.value.kind !== 'media') throw Error('Expected adopted image slots')
        // The serialized array is deliberately last-before-first. Semantic order,
        // not attachment timing or array position, determines the native frame URLs.
        const orderedSlots = attached.value.slots.map((slot, index) => ({
          ...slot,
          order: roles[index] === 'first_frame' ? 2 : 8,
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
          seed: 0,
          generateAudio: false,
        })
        const expectedRoles = mode === 'first_last_frame' ? ['first_frame', 'last_frame'] : ['first_frame']
        expect(snapshot.references.map((ref) => ref.role)).toEqual(expectedRoles.map(()=>'reference_image'))
        expect(snapshot.references.map((ref) => ref.order)).toEqual(expectedRoles.map((_, index) => index))
        for (const [index, sourceRole] of expectedRoles.entries()) {
          const role = 'reference_image'
          const ref = required(snapshot.references[index])
          const bytes = required(sourceBytes.get(sourceRole)),
            hash = sha256(bytes)
          expect(ref).toMatchObject({
            contentIdentity: 'sha256:' + hash,
            contentHash: hash,
            role,
            order: index,
            source: { kind: 'workbench_content', snapshotId: shot.snapshotId, bookId, rowId, ownerNodeId: nodeId },
          })
          expect(required(transported.get(hash)).bytes).toEqual(bytes)
          const persisted = await store.workbench({
            type: 'getStoryboardShotSnapshot',
            input: { snapshotId: shot.snapshotId },
          })
          expect(persisted).toMatchObject({
            bookId,
            rowId,
            semanticHash: shot.semanticHash,
            snapshot: { canvasOwner: { workflowId, nodeId, modelConfigId: 'model' } },
          })
          expect(persisted?.contentIds).toContain(ref.source.kind === 'workbench_content' ? ref.source.contentId : '')
          const adoptedSlot = required(orderedSlots[roles.findIndex(role => role === sourceRole)])
          expect(persisted).toMatchObject({
            snapshot: {
              compiled: {
                references: expect.arrayContaining([
                  {
                    cellId: imageCell.cellId,
                    columnId: imageCell.columnId,
                    slotId: adoptedSlot.slotId,
                    versionId: adoptedSlot.selectedVersionId,
                    role,
                    order: 30000 + adoptedSlot.order,
                    original: expect.objectContaining({ sha256: hash, mediaKind: 'image', width: 1280, height: 720 }),
                    source: expect.objectContaining({ mediaKind: 'image', availability: 'available' }),
                  },
                ]),
              },
            },
          })
        }
        const expectedInput = {
          prompt: preview.prompt,
          reference_urls: expectedRoles.map(role=>required(transported.get(sha256(required(sourceBytes.get(role))))).url),
        }
        const expectedPayload = {
          model,
          input: expectedInput,
          parameters: { duration: 5, seed: 0, watermark: false, audio: false, size: '1280*720' },
        }
        expect(required(posts[0]).path).toBe(
          '/api/v1/services/aigc/video-generation/video-synthesis',
        )
        expect(required(posts[0]).body).toEqual(expectedPayload)
        expect(new Headers(required(posts[0]).headers).get('Authorization')).toBe('Bearer fixture-only-key')
        expect(JSON.stringify(posts)).not.toContain('UNADOPTED_DRAFT_MUST_NOT_LEAK')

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

        // A fresh live invocation, not retained snapshot replay, must use current row values.
        const latestWorkflow = await workflows.getWorkflow(workflowId)
        const nextRequest = {
          commandId: 'generate-next-live',
          workflowId,
          nodeId,
          expectedWorkflowRevision: latestWorkflow.revision,
        }
        const next = await application.start(nextRequest)
        await host.waitForIdle()
        const nextResult = await host.queries.requireRun(next.id)
        expect(nextResult.status, JSON.stringify({ run: nextResult, hostErrors })).toBe('succeeded')
        expect(nextResult.owner).toEqual(liveResult.owner)
        expect(nextResult.inputSnapshot.prompt).toBe(livePreview.prompt)
        expect(nextResult.inputSnapshot.prompt).toContain('LATER_LIVE_EDIT')
        expect(nextResult.inputSnapshot).not.toEqual(liveResult.inputSnapshot)
        expect(nextResult.graphSnapshot).toMatchObject({
          storyboard: { bookId, rowId, semanticHash: livePreview.semanticHash },
        })
        expect(posts).toHaveLength(2)
        expect(required(posts[1]).body).toEqual({
          ...expectedPayload,
          input: { prompt: livePreview.prompt, reference_urls: [required(transported.get(sha256(changedBytes))).url] },
        })
        expect(JSON.stringify(posts[1])).not.toContain('UNADOPTED_DRAFT_MUST_NOT_LEAK')
        expect(required(posts[0]).body).toEqual(expectedPayload)
        expect(transported.has(sha256(changedBytes))).toBe(true)
        expect((await application.start(nextRequest)).id).toBe(next.id)
        await host.waitForIdle()
        expect(posts).toHaveLength(2)
        expect(download).toHaveBeenCalledTimes(2)
        for (const run of [liveResult, nextResult]) {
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
        expect(posts).toHaveLength(2)
        expect(hostErrors).toEqual([])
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

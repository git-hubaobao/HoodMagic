import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { vi } from 'vitest'
import { parseManagedContentLocator } from '../shared/workbench/managedContentLocator'
import { createLocalAssetUploadService } from '../main/assets/LocalAssetUploadService'
import type { MainCoreRuntime } from '../main/bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../main/bootstrap/MainWorkflowRuntime'
import { GenerationRuntimeHost } from '../main/features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../main/features/generation/sqlite/SqliteGenerationRepository'
import { ImageReferenceStagingService } from '../main/images/imageReferenceStagingService'
import { WorkflowRepository } from '../main/workflows/workflowRepository'
import { ManagedContentStore } from '../main/workbench/library/ManagedContentStore'
import { createChatResultCanvasTransferRuntime } from '../main/workbench/canvasTransfer/ChatResultCanvasTransferRuntime'

const temporary = resolve(process.cwd(), '../../tmp/chat-canvas-transfer/runtime-tests')
const cleanups: (() => Promise<void>)[] = []
export async function disposeConnectedTransferFixture() {
  for (const close of cleanups.splice(0).reverse()) await close()
}

export async function createConnectedTransferFixture(withReference = false) {
  await mkdir(temporary, { recursive: true })
  const root = await mkdtemp(join(temporary, 'case-'))
  cleanups.push(async () => {
    const child = relative(temporary, root)
    if (!child || child.startsWith('..')) throw new Error('Unsafe fixture cleanup')
    await rm(root, { recursive: true, force: true })
  })
  const data = createDefaultVideoToolData(),
    now = '2026-09-30T00:00:00.000Z'
  data.workspaceItems = [
    { id: 'chat-A', kind: 'chat', title: 'Chat', taskIds: [], createdAt: now, updatedAt: now, sortOrder: 0 },
    ...['canvas-A', 'canvas-B'].map((id, index) => ({
      id,
      kind: 'canvas' as const,
      title: id,
      workflowOwnerId: id,
      createdAt: now,
      updatedAt: now,
      sortOrder: index + 1,
    })),
  ]
  data.activeWorkspaceItem = { kind: 'chat', id: 'chat-A' }
  const directory = join(root, 'generated-results', 'images')
  await mkdir(directory, { recursive: true })
  const artifacts: ImageArtifact[] = []
  for (let index = 0; index < 4; index++) {
    const id = randomUUID()
    const filePath = join(directory, `${id}.png`)
    await sharp({
      create: {
        width: 640 + index,
        height: 480,
        channels: 4,
        background: ['#f08080', '#abcdef', '#abcdef', '#f0f0f0'][index]!,
      },
    })
      .png()
      .toFile(filePath)
    const bytes = await readFile(filePath),
      contentHash = createHash('sha256').update(bytes).digest('hex')
    artifacts.push({
      id,
      taskId: 'original-task',
      outputId: `output-${index}`,
      outputIndex: index,
      filePath,
      fileUrl: `hoodmagic-image://artifact/${id}`,
      contentHash,
      contentIdentity: `sha256:${contentHash}`,
      mimeType: 'image/png',
      sizeBytes: bytes.length,
      width: 640 + index,
      height: 480,
      source: 'provider_base64',
      promotions: [],
      createdAt: now,
    })
  }
  const task: ImageTask = {
    id: 'original-task',
    type: 'image_generation',
    status: 'succeeded',
    createdAt: now,
    updatedAt: now,
    request: {
      origin: { kind: 'chat', workspaceItemId: 'chat-A' },
      prompt: 'Complete accepted prompt\nnot a message summary',
      providerProfileId: 'retired-original-profile',
      modelConfigId: 'retired-original-model',
      upstreamModelSnapshot: 'original-upstream',
      configurationFingerprint: 'a'.repeat(64),
      size: '1024x1536',
      quality: 'high',
      outputFormat: 'png',
      count: 4,
      parameterSelection: { aspectRatio: '2:3', resolutionTier: '2k' },
    },
    result: { artifactIds: artifacts.map((item) => item.id) },
  }
  data.imageTasks = [task]
  data.imageArtifacts = artifacts
  const references = new ImageReferenceStagingService({
    directory: join(root, 'image-references'),
    artifactDirectory: directory,
    lookupArtifact: (id) => artifacts.find((item) => item.id === id),
    readTasks: () => data.imageTasks,
    readArtifact: (artifact) => readFile(artifact.filePath),
  })
  if (withReference) {
    const staged = await references.stageBytes({
      name: 'historical-reference.png',
      mimeType: 'image/png',
      bytes: await readFile(artifacts[0]!.filePath),
    })
    task.request.referenceImages = [
      {
        source: 'staged_file',
        referenceId: staged.referenceId,
        name: staged.name,
        mimeType: staged.mimeType,
        size: staged.size,
      },
    ]
  }
  const repository = new WorkflowRepository({
    generationRuntimeV2: true,
    dataDirectory: root,
    assertProjectExists: async (id) => {
      if (!data.workspaceItems.some((item) => item.kind === 'canvas' && item.id === id))
        throw new Error('Missing Canvas')
    },
  })
  await repository.getPrimaryWorkflow('canvas-A', createCanvasPrimaryWorkflow)
  await repository.getPrimaryWorkflow('canvas-B', createCanvasPrimaryWorkflow)
  let db = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  let host = new GenerationRuntimeHost({
    dataDirectory: root,
    store: db,
    getWorkflow: (id) => repository.getWorkflow(id),
  })
  const provider = vi.fn(async () => {
    throw new Error('Unexpected supplier call')
  })
  const publish = vi.fn()
  let managed = new ManagedContentStore(root, db)
  const dataStore = {
    readStrict: async () => data,
    transact: async (update: (value: typeof data) => typeof data) => {
      Object.assign(data, update(data))
      return data
    },
  }
  const localAssets = createLocalAssetUploadService({
    dataStore,
    readData: () => dataStore.readStrict(),
    localAssetResultsDir: join(root, 'local-assets'),
    dialog: { showOpenDialog: vi.fn() },
    objectStorageService: {},
    assetService: {},
    assetLibraryRuntime: {},
    resolveAssetProviderContext: vi.fn(),
  } as unknown as Parameters<typeof createLocalAssetUploadService>[0])
  const core = {
    readVideoToolData: async () => data,
    getVideoToolDataDir: () => root,
    getGenerationStorageRuntime: () => ({ writable: true, workbenchStore: db }),
    getWorkbenchLibraryService: () => ({ managed }),
    getVideoToolDataStore: () => dataStore,
    getLocalAssetUploadService: () => localAssets,
    getImageReferenceStagingService: () => references,
    getAudioSharedExecutionServices: () => ({
      artifactStore: { get: async () => undefined },
      httpClient: { request: provider },
    }),
    getChatAudioService: provider,
    resolveVideoGenerationArtifact: provider,
  } as unknown as MainCoreRuntime
  const workflows = {
    getWorkflowRepository: () => repository,
    getGenerationRuntimeHost: () => host,
  } as unknown as MainWorkflowRuntime
  let service = createChatResultCanvasTransferRuntime({ core, workflows, publish })
  cleanups.push(async () => {
    await service.dispose()
    await host.dispose()
  })
  const request = {
    operationId: 'runtime-transfer-A',
    source: {
      kind: 'image_artifact' as const,
      workspaceItemId: 'chat-A',
      taskId: task.id,
      artifactId: artifacts[1]!.id,
    },
    target: { kind: 'existing' as const, workspaceItemId: 'canvas-A', expectedGraphRevision: 0 },
  }
  return {
    core, workflows,
    root,
    data,
    task,
    artifacts,
    repository,
    provider,
    publish,
    request,
    service: () => service,
    host: () => host,
    db: () => db,
    managed: () => managed,
    restart: async () => {
      await service.dispose()
      await host.dispose()
      db = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
      managed = new ManagedContentStore(root, db)
      host = new GenerationRuntimeHost({
        dataDirectory: root,
        store: db,
        getWorkflow: (id) => repository.getWorkflow(id),
      })
      service = createChatResultCanvasTransferRuntime({ core, workflows, publish })
      await service.recover()
    },
  }
}


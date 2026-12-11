import { createHash, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import type { ImageArtifact, ImageTask } from '@hoodmagic/image-core'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { createLocalAssetUploadService } from '../../assets/LocalAssetUploadService'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ImageReferenceStagingService } from '../../images/imageReferenceStagingService'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { createChatResultCanvasTransferRuntime } from './ChatResultCanvasTransferRuntime'

const temporary = resolve(process.cwd(), '../../tmp/chat-canvas-transfer/runtime-tests')
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
})

async function fixture(withReference = false, canvasOwnerId = 'canvas-A') {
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
      workflowOwnerId: id === 'canvas-A' ? canvasOwnerId : id,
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
        width: 30 + index,
        height: 20,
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
      width: 30 + index,
      height: 20,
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
    dataDirectory: root,
    assertProjectExists: async (id) => {
      if (!data.workspaceItems.some((item) => item.kind === 'canvas' && item.workflowOwnerId === id))
        throw new Error('Missing Canvas')
    },
  })
  await repository.getPrimaryWorkflow(canvasOwnerId, createCanvasPrimaryWorkflow)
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

describe('production transfer composition with real graph, controlled bytes and SQLite V1', () => {
  it('keeps visible task, legacy graph owner, workflow and real V1 owner distinct through publication and restart', async () => {
    const f = await fixture(false, 'legacy-native-graph-owner')
    const itemsBefore = structuredClone(f.data.workspaceItems), sourceBefore = structuredClone(f.data.imageTasks)
    const receipt = await f.service().add(f.request)
    const graph = await f.repository.getWorkflow(receipt.workflowId)
    const run = await f.host().queries.requireRun(receipt.runId)
    expect(receipt.targetWorkspaceItemId).toBe('canvas-A')
    expect(graph.projectId).toBe('legacy-native-graph-owner')
    expect(graph.id).toBe(receipt.workflowId)
    expect(run.owner).toEqual({ kind: 'canvas', workspaceItemId: 'canvas-A', workflowId: graph.id, nodeId: receipt.nodeId })
    expect(run.transferSource?.sourceIdentity).toMatchObject({ workspaceItemId: 'chat-A', taskId: f.task.id, artifactId: f.artifacts[1]!.id })
    const [artifact] = await f.host().queries.getArtifacts(run.id)
    const locator = artifact?.locator.kind === 'controlled_local' && parseManagedContentLocator(artifact.locator.url)
    if (!locator) throw new Error('Missing retained native V1')
    const retained = await f.managed().resolve(locator.id)
    expect(await readFile(retained.filePath)).toEqual(await readFile(f.artifacts[1]!.filePath))
    expect(retained.content.sha256).toBe(f.artifacts[1]!.contentHash)
    await f.restart()
    expect(await f.service().add(f.request)).toEqual(receipt)
    expect((await f.host().queries.requireRun(receipt.runId)).owner).toEqual(run.owner)
    expect((await f.db().readAtomicProjection(graph.id)).runs).toHaveLength(1)
    expect(f.data.workspaceItems).toEqual(itemsBefore)
    expect(f.data.imageTasks).toEqual(sourceBefore)
    expect(f.data.activeWorkspaceItem).toEqual({ kind: 'chat', id: 'chat-A' })
    expect(f.provider).not.toHaveBeenCalled()
  })

  it('refuses a task-to-graph ownership change after graph publication before registering V1, then recovers once restored', async () => {
    const f = await fixture(false, 'legacy-native-graph-owner')
    const target = f.data.workspaceItems.find(item => item.id === 'canvas-A')
    if (target?.kind !== 'canvas') throw new Error('Missing Canvas task')
    const apply = f.repository.applyCanvasCommand.bind(f.repository)
    const getWorkflow = f.repository.getWorkflow.bind(f.repository)
    let published = false
    const read = vi.spyOn(f.repository, 'getWorkflow').mockImplementation(async (id) => {
      const graph = await getWorkflow(id)
      if (published) {
        published = false
        target.workflowOwnerId = 'canvas-B'
      }
      return graph
    })
    const changed = vi.spyOn(f.repository, 'applyCanvasCommand').mockImplementationOnce(async (...args) => {
      const result = await apply(...args)
      published = true
      return result
    })
    const register = vi.spyOn(f.host(), 'registerTransferredResult')
    await expect(f.service().add(f.request)).rejects.toMatchObject({ code: 'transfer_target_invalid' })
    target.workflowOwnerId = 'legacy-native-graph-owner'
    const graph = await f.repository.getPrimaryWorkflow('legacy-native-graph-owner')
    expect(graph.nodes).toHaveLength(1)
    expect((await f.db().readAtomicProjection(graph.id)).runs).toEqual([])
    expect(register).not.toHaveBeenCalled()
    changed.mockRestore()
    read.mockRestore()
    const receipt = await f.service().receipt(f.request.operationId)
    expect(receipt).toBeDefined()
    expect((await f.host().queries.requireRun(receipt!.runId)).owner).toMatchObject({ kind: 'canvas', workspaceItemId: target.id })
    expect((await f.repository.getWorkflow(graph.id)).nodes).toHaveLength(1)
    expect(register).toHaveBeenCalledOnce()
    expect(f.provider).not.toHaveBeenCalled()
  })

  it('copies only the clicked second image into a real independent V1; count remains four after restart', async () => {
    const f = await fixture(),
      sourceBefore = JSON.stringify(f.data.imageTasks)
    const receipt = await f.service().add(f.request)
    const workflow = await f.repository.getWorkflow(receipt.workflowId)
    expect(workflow.nodes[0]).toMatchObject({
      id: receipt.nodeId,
      type: 'image_generation',
      data: {
        prompt: f.task.request.prompt,
        count: 4,
        quality: 'high',
        outputFormat: 'png',
        aspectRatio: '2:3',
        resolutionTier: '2k',
      },
    })
    expect(workflow.nodes[0]!.data).not.toHaveProperty('sourceAsset')
    const run = await f.host().queries.requireRun(receipt.runId)
    expect(run).toMatchObject({
      purpose: 'result_transfer',
      configurationSnapshot: { count: 4, modelConfigId: f.task.request.modelConfigId },
      artifactIds: [receipt.artifactId],
    })
    const [artifact] = await f.host().queries.getArtifacts(receipt.runId)
    const locator = artifact!.locator.kind === 'controlled_local' && parseManagedContentLocator(artifact!.locator.url)
    if (!locator) throw new Error('Missing retained V1')
    expect(await readFile((await f.managed().resolve(locator.id)).filePath)).toEqual(
      await readFile(f.artifacts[1]!.filePath),
    )
    expect(JSON.stringify(f.data.imageTasks)).toBe(sourceBefore)
    expect(f.data.activeWorkspaceItem).toEqual({ kind: 'chat', id: 'chat-A' })
    expect(f.provider).not.toHaveBeenCalled()
    f.data.imageArtifacts = []
    f.data.imageTasks = []
    await f.restart()
    expect(await f.service().receipt(f.request.operationId)).toEqual(receipt)
    expect((await f.host().queries.getSelection(receipt.workflowId, receipt.nodeId))?.artifactId).toBe(
      receipt.artifactId,
    )
    expect(await readFile((await f.managed().resolve(locator.id)).filePath)).toBeTruthy()
    expect((await f.db().canonicalUsage({ type: 'query', input: { timezone: 'UTC' } })).items).toEqual([])
  })

  it('retains a historical ordinary image reference as generation input, never substitutes clicked output', async () => {
    const f = await fixture(true)
    const receipt = await f.service().add(f.request)
    const node = (await f.repository.getWorkflow(receipt.workflowId)).nodes[0]
    if (node?.type !== 'image_generation') throw new Error('Expected standard image node')
    expect(node.data.transferRecipe?.inputs).toMatchObject([
      { key: 'image:0', state: 'retained', assetId: expect.stringMatching(/^chat-input-/) },
    ])
    expect(node.data.imageReferenceAssets).toHaveLength(1)
    const input = f.data.assetCache.items.find((item) => item.id === node.data.imageReferenceAssets![0]!.assetId)
    expect(input?.contentHash).toBe(f.artifacts[0]!.contentHash)
    expect(input?.contentHash).not.toBe(f.artifacts[1]!.contentHash)
    expect(input?.localAssetOwner).toEqual({
      kind: 'canvas_input',
      workspaceItemId: 'canvas-A',
      operationId: expect.any(String),
      dependencyKey: 'image:0',
    })
    expect(node.data.sourceAsset).toBeUndefined()
    const sourceReferences = resolve(f.root, 'image-references'),
      child = relative(temporary, sourceReferences)
    if (!child || child.startsWith('..')) throw new Error('Unsafe source fixture cleanup')
    await rm(sourceReferences, { recursive: true, force: true })
    expect(await readFile(input!.localFilePath!)).toEqual(await readFile(f.artifacts[0]!.filePath))
    await f.restart()
    expect((await f.repository.getWorkflow(receipt.workflowId)).nodes[0]).toEqual(node)
  })
})

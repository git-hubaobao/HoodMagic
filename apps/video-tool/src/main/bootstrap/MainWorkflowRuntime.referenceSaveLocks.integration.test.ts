import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createPrimaryWorkflow, type AssetItem, type WorkflowDocument, type WorkflowEdge } from '@hoodmagic/video-core'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import type { ImportedResultSnapshot } from '../../shared/workbench/importedResults'
import { createLocalAssetUploadService } from '../assets/LocalAssetUploadService'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { ManagedContentStore } from '../workbench/library/ManagedContentStore'
import { ImportedCanvasResultService } from '../workbench/projects/ImportedCanvasResultService'
import { CanvasRecoveryRepository } from '../workflows/CanvasRecoveryRepository'
import type { CanvasFrameInputValidationDependencies } from '../workflows/CanvasFrameInputValidation'
import { VideoToolDataStore } from '../videoToolDataStore'
import type { MainCoreRuntime } from './MainCoreRuntime'
import { createMainWorkflowRuntime } from './MainWorkflowRuntime'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

const deferred = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
async function bounded<T>(operation: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([operation, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), 750)
    })])
  } finally { if (timer) clearTimeout(timer) }
}

async function fixture(imported = false) {
  const parent = resolve('../../tmp/main-tests')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'reference-save-locks-'))
  const assetsDirectory = join(directory, 'local-assets')
  await mkdir(assetsDirectory)
  const original = await sharp({ create: { width: 24, height: 18, channels: 3, background: '#ef2319' } }).png().toBuffer()
  const filePath = join(assetsDirectory, 'original.png')
  await writeFile(filePath, original)
  const contentHash = createHash('sha256').update(original).digest('hex')
  const asset: AssetItem = {
    id: 'local-image', name: 'Original PNG', assetType: 'Image', status: 'Active', libraryKind: 'local',
    sourceType: 'local_file', assetUrl: 'hoodmagic-image://asset/local-image', localFilePath: filePath,
    mimeType: 'image/png', sizeBytes: original.length, contentHash, originalAvailability: 'available',
  }
  const store = new VideoToolDataStore(join(directory, 'data.json'))
  const database = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const managed = new ManagedContentStore(directory, database)
  const sourceId = imported ? 'imported-source' : 'image-source'
  const reference = { snapshotId: 'snapshot-image', outputId: 'output-image' }
  const workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('reference-save-owner', '2026-10-21T00:00:00.000Z'),
    nodes: [
      imported
        ? { id: sourceId, type: 'imported_result', position: { x: 0, y: 0 }, data: { name: 'Imported PNG', mediaKind: 'image', reference } }
        : { id: sourceId, type: 'image_asset', position: { x: 0, y: 0 }, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: 'Active', namespace: 'public' } },
      { id: 'text-target', type: 'text_generation', position: { x: 400, y: 0 }, data: {
        label: 'Text', prompt: 'Describe the original PNG.', documentText: 'Existing body', model: 'gpt-6.1-sol',
        modelConfigId: 'sol-config', providerId: 'profile', temperature: 0.2, maxTokens: 64,
      } },
    ], edges: [],
  }
  await store.transact(data => ({ ...data, workspaceItems: [{
    id: workflow.projectId, kind: 'canvas', title: 'Reference save', workflowOwnerId: workflow.projectId,
    createdAt: workflow.createdAt, updatedAt: workflow.updatedAt, sortOrder: 0,
  }], assetCache: { ...data.assetCache, items: [asset] } }))
  if (imported) {
    const saved = await managed.importFile(filePath)
    const snapshot: ImportedResultSnapshot = {
      id: reference.snapshotId, workflowId: workflow.id, workspaceItemId: workflow.projectId,
      sourceNodeId: sourceId, mediaKind: 'image', name: 'Original snapshot',
      sourceSummary: { label: 'Local import' }, createdAt: workflow.createdAt,
      outputs: [{ id: reference.outputId, index: 0, role: 'primary', mediaKind: 'image', name: 'Original PNG',
        content: { kind: 'managed', contentId: saved.content.id, sha256: contentHash, mimeType: 'image/png', sizeBytes: original.length } }],
    }
    await database.workbench({ type: 'beginOperation', input: { id: 'import-operation', kind: 'project_import', fingerprint: contentHash, state: 'allocating', privateData: {}, publicResult: {} } })
    await database.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-operation', snapshots: [snapshot] } })
    const operation = await database.workbench({ type: 'updateOperation', input: { id: 'import-operation', expectedRevision: 1, state: 'publishing', privateData: {}, publicResult: {} } })
    await database.workbench({ type: 'commitImportedPublication', input: { operationId: 'import-operation', expectedRevision: operation.revision, publicResult: { workflowId: workflow.id, workspaceItemId: workflow.projectId } } })
  }
  const uploads = createLocalAssetUploadService({
    dataStore: store, readData: () => store.read(), localAssetResultsDir: assetsDirectory,
    dialog: { showOpenDialog: vi.fn() }, objectStorageService: {}, assetService: {}, assetLibraryRuntime: {}, resolveAssetProviderContext: vi.fn(),
  } as unknown as Parameters<typeof createLocalAssetUploadService>[0])
  const catalog = { mediaModelConfigs: [{
    id: 'sol-config', enabled: true, buildStatus: { state: 'supported' }, mediaKind: 'text',
    adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'gpt-6.1-sol',
    capabilityValues: { textToText: true, supportsImageInput: true },
  }] }
  let results: ImportedCanvasResultService
  const listRuntimeCatalog = vi.fn(async () => catalog)
  const runtime = createMainWorkflowRuntime(() => ({
    getVideoToolDataDir: () => directory, getVideoToolDataStore: () => store, readVideoToolData: () => store.read(),
    getGenerationStorageRuntime: () => ({ mode: 'sqlite', store: database, readModel: database }),
    getLocalAssetUploadService: () => uploads,
    getMediaConfigurationV5Service: () => ({ listRuntimeCatalog }),
    getWorkbenchProjectRuntime: () => ({ publishedReferences: async () => [], results }),
    getWorkbenchLibraryService: () => ({ initialize: async () => undefined, managed }),
    cleanupAudioWorkflowReceipts: async () => undefined,
  }) as unknown as MainCoreRuntime)
  const repository = runtime.getWorkflowRepository()
  results = new ImportedCanvasResultService({
    store: database, managed, readData: () => store.read(), getWorkflow: id => repository.getWorkflow(id),
    getProjection: id => database.readAtomicProjection(id), applyCommand: command => repository.applyCanvasCommand(command),
  })
  const initial = await repository.getPrimaryWorkflow(workflow.projectId, () => workflow)
  const edge: WorkflowEdge = {
    id: 'original-to-text', sourceNodeId: sourceId, sourceHandle: 'image', targetNodeId: 'text-target',
    targetHandle: 'referenceImages', order: 0,
    binding: imported ? { mode: 'imported', sourceNodeId: sourceId, ...reference } : { mode: 'asset', sourceNodeId: sourceId, assetId: asset.id },
  }
  const command = { commandId: 'save-reference', workflowId: initial.id, expectedGraphRevision: initial.revision,
    operations: [{ type: 'connect_edges' as const, edges: [edge] }] }
  const validation = (repository as unknown as { frameInputValidation: CanvasFrameInputValidationDependencies }).frameInputValidation
  return { directory, store, database, runtime, repository, initial, edge, command, validation, uploads, listRuntimeCatalog,
    async close() { await runtime.disposeGenerationRuntime(); await database.close(); await rm(directory, { recursive: true, force: true }) },
  }
}

describe('production reference saves and recovery checkpoints share no inverse locks', () => {
  it.each(['save-first', 'checkpoint-first'] as const)(
    'completes a missing-facts original image save when %s reaches its first lock', async order => {
      const f = await fixture()
      const atValidation = deferred(), validate = deferred(), checkpointEntered = deferred(), readWorkflow = deferred(), abort = deferred()
      const validation = f.validation as CanvasFrameInputValidationDependencies & {
        validateTargetReferences: NonNullable<CanvasFrameInputValidationDependencies['validateTargetReferences']>
      }
      const originalValidation = validation.validateTargetReferences
      const validateSpy = vi.spyOn(validation, 'validateTargetReferences').mockImplementation(async (...args) => {
        atValidation.release()
        await validate.promise
        return originalValidation(...args)
      })
      const recovery = new CanvasRecoveryRepository(f.directory, async id => {
        checkpointEntered.release()
        await readWorkflow.promise
        // The abort only releases the real recovery publication lease during a
        // failing regression run. The queued real workflow read is still drained.
        return Promise.race([f.repository.getWorkflow(id), abort.promise.then(() => { throw new Error('Fixture released recovery lease') })])
      })
      const checkpointInput = { sessionId: 'editor', draftRevision: 1, baseRevision: f.initial.revision,
        workflow: { ...f.initial, edges: [f.edge] }, pendingCommand: { envelope: f.command, target: { ...f.initial, edges: [f.edge] } } }
      let saving: Promise<unknown> | undefined, checkpoint: Promise<unknown> | undefined
      const dataTransaction = vi.spyOn(f.store, 'transact')
      try {
        if (order === 'checkpoint-first') {
          checkpoint = recovery.checkpoint(checkpointInput)
          await bounded(checkpointEntered.promise, 'Checkpoint did not acquire publication lease')
        }
        saving = f.repository.applyCanvasCommand(f.command)
        await bounded(atValidation.promise, 'Save did not reach reference facts under workflow lock')
        if (!checkpoint) checkpoint = recovery.checkpoint(checkpointInput)
        await bounded(checkpointEntered.promise, 'Checkpoint did not enter its workflow read')
        readWorkflow.release()
        validate.release()
        await bounded(Promise.all([saving, checkpoint]), 'Reference save and recovery checkpoint deadlocked')
        expect(dataTransaction).not.toHaveBeenCalled()
        expect(f.listRuntimeCatalog).toHaveBeenCalledWith({ persistUpgrades: false })
        const saved = await f.repository.getWorkflow(f.initial.id)
        expect(saved.revision).toBe(f.initial.revision + 1)
        expect(saved.edges).toEqual([f.edge])
        expect(saved.nodes.find(node => node.id === 'text-target')).toMatchObject({ data: { documentText: 'Existing body' } })
        expect((await f.store.readStrict()).assetCache.items[0]?.videoInputMediaFacts).toBeUndefined()
        const reopened = new CanvasRecoveryRepository(f.directory, id => f.repository.getWorkflow(id))
        expect(await reopened.list(f.initial.id)).toMatchObject([{ workflow: { edges: [f.edge] } }])
        expect((await f.database.readAtomicProjection(f.initial.id)).runs).toEqual([])
      } finally {
        validate.release(); readWorkflow.release(); abort.release()
        await Promise.allSettled([saving, checkpoint].filter((value): value is Promise<unknown> => value !== undefined))
        validateSpy.mockRestore(); dataTransaction.mockRestore()
        await f.repository.getWorkflow(f.initial.id)
        await f.close()
      }
    },
  )

  it('validates an imported image against the document already locked by the save', async () => {
    const f = await fixture(true), abort = deferred()
    const getWorkflow = f.repository.getWorkflow.bind(f.repository)
    const read = vi.spyOn(f.repository, 'getWorkflow').mockImplementation(id => Promise.race([
      getWorkflow(id), abort.promise.then(() => { throw new Error('Fixture released recursive workflow read') }),
    ]))
    let saving: Promise<unknown> | undefined
    try {
      saving = f.repository.applyCanvasCommand(f.command)
      await bounded(saving, 'Imported original validation reacquired the workflow lock')
      expect(read).not.toHaveBeenCalled()
      const saved = await getWorkflow(f.initial.id)
      expect(saved.edges).toEqual([f.edge])
      expect(saved.nodes.find(node => node.id === 'text-target')).toMatchObject({ data: { documentText: 'Existing body' } })
      expect((await f.database.readAtomicProjection(f.initial.id)).runs).toEqual([])
    } finally {
      abort.release()
      await Promise.allSettled(saving ? [saving] : [])
      read.mockRestore()
      await getWorkflow(f.initial.id)
      await f.close()
    }
  })
})

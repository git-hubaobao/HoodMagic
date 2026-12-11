import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { type GenerationArtifact, type GenerationRun, immutableJsonSnapshot, recoveryActionForRun } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData, type VideoToolData } from '@hoodmagic/storage'
import { type AssetItem, createPrimaryWorkflow, type WorkflowRecipeReferenceAsset } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  availableSuccessfulGenerationVersions,
  isChatTransferredGenerationVersion,
} from '../../../renderer/src/components/workflow/GenerationVersionsPanel'
import type { VideoDocumentService } from '../../assets/VideoDocumentService'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { ManagedImageInputStore } from '../../features/generation/image/ManagedImageInputStore'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { VideoAnnotationService } from '../../videos/VideoAnnotationService'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ManagedContentStore, managedContentUrl } from '../library/ManagedContentStore'
import { createCanvasTemplateBlueprint } from '../templates/CanvasTemplateBlueprint'
import { portableProjectTestFixture } from './PortableProjectTestFixture'
import { writeProjectContainer } from './ProjectContainerWriter'
import { createWorkbenchProjectRuntime } from './WorkbenchProjectRuntime'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function fixture(mediaKind: 'image' | 'video' | 'audio', withNativeInputs = false) {
  const temporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')
  await mkdir(temporaryRoot, { recursive: true })
  const root = await mkdtemp(join(temporaryRoot, 'portable-transferred-result-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const database = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
  cleanups.push(() => database.close())
  const originals = await portableProjectTestFixture(root, database)
  const source = originals.originals.find((item) => item.content.contentKind === mediaKind)
  if (!source) throw new Error('Missing original fixture.')
  const managed = new ManagedContentStore(root, database)
  const targetId = 'target-canvas',
    sourceId = 'source-chat',
    now = '2026-10-05T08:00:00.000Z'
  const sourceCreatedAt = '2026-10-03T06:00:00.000Z'
  const sourcePath = join(root, `source-output.${source.content.id.split('.').at(-1)}`)
  const bytes = await readFile(source.filePath)
  await writeFile(sourcePath, bytes)
  const content = (
    await managed.importFile(sourcePath, {
      originalName: 'Historical original',
      ownerOperationId: 'transfer-owned-operation',
    })
  ).content
  await database.workbench({
    type: 'retainContentRoot',
    input: { ownerKind: 'project', ownerId: sourceId, referenceId: 'chat-result', contentId: content.id },
  })
  await database.workbench({
    type: 'retainContentRoot',
    input: { ownerKind: 'project', ownerId: targetId, referenceId: 'node:V1', contentId: content.id },
  })
  let data = createDefaultVideoToolData()
  data.workspaceItems = [
    { id: sourceId, kind: 'chat', title: 'Source', taskIds: [], sortOrder: 0, createdAt: now, updatedAt: now },
    {
      id: targetId,
      kind: 'canvas',
      title: 'Target',
      workflowOwnerId: targetId,
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
  ]
  const sourceNode = originals.bundle.canvas.nodes.find((item) => item.type === `${mediaKind}_generation`)
  if (!sourceNode) throw new Error('Missing fixture node.')
  const node = structuredClone(sourceNode)
  if ('importedSelection' in node) delete node.importedSelection
  delete node.groupId
  if (node.type === 'image_generation') {
    delete node.data.invocationInputs
    delete node.data.imageEditorSource
    delete node.data.functionMode
  }
  if ('prompt' in node.data) node.data.prompt = 'Frozen source prompt'
  const nativeInputs: { descriptor?: Awaited<ReturnType<ManagedImageInputStore['put']>>; assets: AssetItem[] } = {
    assets: [],
  }
  if (withNativeInputs) {
    const refs: WorkflowRecipeReferenceAsset[] = []
    for (const kind of ['image', 'video', 'audio'] as const) {
      const original = originals.originals.find((item) => item.content.contentKind === kind)
      if (!original) throw new Error('Missing native input original.')
      const assetId = `chat-input-${kind}`
      const path = join(
        root,
        'local-assets',
        'chat-result-inputs',
        node.id,
        `${assetId}.${original.content.id.split('.').at(-1)}`,
      )
      await mkdir(join(root, 'local-assets', 'chat-result-inputs', node.id), { recursive: true })
      await writeFile(path, await readFile(original.filePath))
      const asset: AssetItem = {
        id: assetId,
        name: `Retained ${kind}`,
        assetType: kind === 'image' ? 'Image' : kind === 'video' ? 'Video' : 'Audio',
        assetUrl: managedContentUrl(original.content.id),
        status: 'Active',
        sourceType: 'local_file',
        libraryKind: 'local',
        localFilePath: path,
        fileName: original.content.id,
        contentHash: original.content.sha256,
        mimeType: original.content.mimeType,
        sizeBytes: original.content.sizeBytes,
        createdAt: now,
        updatedAt: now,
      }
      data.assetCache.items.push(asset)
      nativeInputs.assets.push(asset)
      refs.push({
        assetId,
        assetUrl: asset.assetUrl,
        name: asset.name,
        status: 'Active',
        namespace: 'public',
        mediaType: asset.assetType,
        role: kind === 'image' ? 'last_frame' : kind === 'video' ? 'reference_video' : 'reference_audio',
        order: kind === 'image' ? 7 : kind === 'video' ? 0 : 3,
      })
      if (kind === 'image')
        nativeInputs.descriptor = await new ManagedImageInputStore(root).put(await readFile(original.filePath))
    }
    if (node.type === 'image_generation')
      node.data.imageReferenceAssets = refs
        .filter((ref) => ref.mediaType === 'Image')
        .map((ref) => ({ ...ref, role: 'reference_image' }))
    if (node.type === 'video_generation') node.data.operationReferenceAssets = refs
    if (node.type === 'audio_generation')
      node.data.audioReferenceAssets = refs
        .filter((ref) => ref.mediaType !== 'Video')
        .map((ref) => (ref.mediaType === 'Image' ? { ...ref, role: 'reference_image' } : ref))
    if (node.type !== 'image_generation' && node.type !== 'video_generation' && node.type !== 'audio_generation')
      throw new Error('Invalid transferred node.')
    const recipeAssets =
      node.type === 'image_generation'
        ? nativeInputs.assets.filter((asset) => asset.assetType === 'Image')
        : node.type === 'audio_generation'
          ? nativeInputs.assets.filter((asset) => asset.assetType !== 'Video')
          : nativeInputs.assets
    node.data.transferRecipe = {
      version: 1,
      source: 'chat_result',
      missingFields: [],
      inputs: recipeAssets.map((asset, order) => ({
        key: `${mediaKind}:reference:${order}`,
        mediaKind: asset.assetType.toLowerCase() as 'image' | 'video' | 'audio',
        role: 'reference',
        order,
        state: 'retained',
        contentId: `${asset.contentHash}.${asset.fileName?.split('.').at(-1)}`,
        contentIdentity: `sha256:${asset.contentHash}`,
        assetId: asset.id,
      })),
    }
  }
  const workflow = { ...createPrimaryWorkflow(targetId), nodes: [node], edges: [] }
  const host = new GenerationRuntimeHost({
    dataDirectory: root,
    store: database,
    getWorkflow: async () => workflow,
    now: () => now,
  })
  cleanups.push(async () => {
    await host.dispose()
  })
  const v1 = await host.registerTransferredResult({
    commandId: 'transfer-V1',
    workflowId: workflow.id,
    nodeId: node.id,
    mediaKind,
    inputSnapshot: immutableJsonSnapshot({
      prompt: 'Frozen source prompt',
      seed: -1,
      ...(withNativeInputs
        ? {
            invocationInputs: nativeInputs.descriptor
              ? [{ kind: 'managed_input', ...nativeInputs.descriptor, role: 'image', order: 0 }]
              : [],
            references: nativeInputs.assets.map((asset, order) => ({
              kind: 'asset',
              origin: 'uploaded_asset',
              assetId: asset.id,
              mediaKind: asset.assetType.toLowerCase(),
              contentIdentity: `sha256:${asset.contentHash}`,
              contentHash: asset.contentHash,
              order,
            })),
          }
        : {}),
    }),
    configurationSnapshot: { count: 4, duration: 0, enabled: false },
    sourceCreatedAt,
    sourceIdentity: { workspaceItemId: sourceId, runId: 'chat-run', artifactId: 'chat-output' },
    artifact: {
      role: 'primary',
      locator: { kind: 'controlled_local', url: managedContentUrl(content.id) },
      contentIdentity: `sha256:${content.sha256}`,
      metadata: {
        contentId: content.id,
        sha256: content.sha256,
        mimeType: content.mimeType,
        sizeBytes: content.sizeBytes,
        originalFact: false,
      },
    },
  })
  const savedProjection = await database.readAtomicProjection(workflow.id)
  const projection = {
    ...savedProjection,
    runs: [...savedProjection.runs],
    artifacts: [...savedProjection.artifacts],
    selections: [...savedProjection.selections],
  }
  const unrelated = vi.fn(async (): Promise<never> => {
    throw new Error('A provider/editor operation must not be invoked by collection.')
  })
  const runtime = createWorkbenchProjectRuntime({
    dataDirectory: root,
    store: database,
    managed,
    readData: async () => data,
    transactData: async (update: (value: VideoToolData) => VideoToolData) => {
      data = update(data)
    },
    getWorkflow: async () => workflow,
    getProjection: async () => projection,
    applyCommand: unrelated,
    dialog: { showOpenDialog: unrelated, showSaveDialog: unrelated },
    documents: {} as VideoDocumentService,
    annotations: {} as VideoAnnotationService,
  })
  cleanups.push(() => runtime.dispose())
  const removeSource = async () => {
    data = { ...data, workspaceItems: data.workspaceItems.filter((item) => item.id !== sourceId) }
    await database.workbench({ type: 'replaceRoots', input: { ownerKind: 'project', ownerId: sourceId, roots: [] } })
    await database.workbench({
      type: 'replaceRoots',
      input: { ownerKind: 'operation', ownerId: 'transfer-owned-operation', roots: [] },
    })
    await rm(sourcePath)
  }
  return {
    root,
    database,
    managed,
    bytes,
    workflow,
    v1,
    content,
    sourceCreatedAt,
    projection,
    runtime,
    unrelated,
    removeSource,
    nativeInputs,
  }
}

async function prepareCaptured(
  f: Awaited<ReturnType<typeof fixture>>,
  captured: Awaited<ReturnType<typeof f.runtime.collector.collect>>,
) {
  const root = await mkdtemp(join(resolve(process.cwd(), '..', '..', 'tmp'), 'transferred-project-roundtrip-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const packagePath = join(root, 'portable')
  await writeProjectContainer({
    destination: packagePath,
    format: 'folder',
    entries: captured.entries,
    protectedDataDirectory: f.root,
  })
  const dataDirectory = join(root, 'fresh-profile')
  await mkdir(dataDirectory)
  const database = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite'))
  cleanups.push(() => database.close())
  const data = new VideoToolDataStore(join(dataDirectory, 'data.json'))
  await data.transact((value) => value)
  const managed = new ManagedContentStore(dataDirectory, database)
  const repository = new WorkflowRepository({
    dataDirectory,
    assertProjectExists: (id) => data.assertExistingWorkflowOwner(id),
  })
  const forbidden = vi.fn(async (): Promise<never> => {
    throw new Error('No providers or editors during import.')
  })
  let indexFailure: 'before' | 'after' | undefined
  const openRuntime = (store: SqliteGenerationRepository) => {
    const runtime = createWorkbenchProjectRuntime({
      dataDirectory,
      store,
      managed: new ManagedContentStore(dataDirectory, store),
      readData: () => data.readStrict(),
      transactData: async (update) => {
        if (indexFailure === 'before') {
          indexFailure = undefined
          throw new Error('Injected transfer index failure')
        }
        const result = await data.transact(update)
        if (indexFailure === 'after') {
          indexFailure = undefined
          throw new Error('Injected transfer index acknowledgement failure')
        }
        return result
      },
      getWorkflow: (id) => repository.getWorkflow(id),
      getProjection: (id) => store.readAtomicProjection(id),
      applyCommand: (command) => repository.applyCanvasCommand(command),
      documents: {} as VideoDocumentService,
      annotations: {} as VideoAnnotationService,
      dialog: {
        showOpenDialog: async () => ({ canceled: false, filePaths: [packagePath] }),
        showSaveDialog: forbidden,
      },
    })
    cleanups.push(() => runtime.dispose())
    return runtime
  }
  const runtime = openRuntime(database)
  await runtime.transfers.inspect({ operationId: 'import-transfer-history', format: 'folder' })
  return {
    root,
    dataDirectory,
    database,
    data,
    managed,
    repository,
    runtime,
    forbidden,
    openRuntime,
    failIndex: (phase: typeof indexFailure) => {
      indexFailure = phase
    },
  }
}

async function importCaptured(
  f: Awaited<ReturnType<typeof fixture>>,
  captured: Awaited<ReturnType<typeof f.runtime.collector.collect>>,
) {
  const prepared = await prepareCaptured(f, captured)
  const { runtime, dataDirectory, database, repository } = prepared
  const published = await runtime.transfers.publish({ operationId: 'import-transfer-history' })
  expect(await runtime.transfers.publish({ operationId: 'import-transfer-history' })).toEqual(published)
  const host = new GenerationRuntimeHost({
    dataDirectory,
    store: database,
    getWorkflow: (id) => repository.getWorkflow(id),
  })
  cleanups.push(async () => {
    await host.dispose()
  })
  return { ...prepared, host, published }
}

describe('portable Canvas captures transferred managed originals', () => {
  it('archives unsuccessful native attempts across fresh profiles without restarting supplier work', async () => {
    const f = await fixture('image')
    const statuses = ['failed', 'cancelled', 'interrupted', 'running', 'submission_unknown'] as const
    const { transferSource: _source, ...baseline } = f.v1.run
    f.projection.runs = statuses.map((status, index) => ({ ...baseline, id: `attempt-${index}`, purpose: 'generation', status, submissionSequence: index, artifactIds: [], inputSnapshot: { prompt: `Attempt ${status}`, seed: index }, configurationSnapshot: { modelId: 'private-model', temperature: 0.3 } }))
    f.projection.artifacts = []
    f.projection.selections = []
    const captured = await f.runtime.collector.collect({ workspaceItemId: 'target-canvas', expectedRevision: f.workflow.revision, operationId: 'attempts-export' })
    expect(captured.bundle.transferredHistories).toHaveLength(1)
    expect(JSON.stringify(captured.bundle)).not.toContain('private-model')
    const prepared = await prepareCaptured(f, captured)
    await f.runtime.dispose(); await f.database.close(); await rm(f.root, { recursive: true, force: true })
    prepared.failIndex('before')
    await expect(prepared.runtime.transfers.publish({ operationId: 'import-transfer-history' })).rejects.toThrow('Injected')
    const first = await prepared.runtime.transfers.publish({ operationId: 'import-transfer-history' })
    const projection = await prepared.database.readAtomicProjection(first.workflow.id)
    expect(projection.artifacts).toEqual([])
    expect(projection.runs.map(run => run.status)).toEqual(['failed', 'cancelled', 'interrupted', 'interrupted', 'interrupted'])
    expect(projection.runs.map(run => run.transferSource?.sourceIdentity.originalStatus)).toEqual(statuses)
    expect(projection.runs.every(run => !run.providerBinding && run.purpose === 'result_transfer')).toBe(true)
    expect(projection.runs.every(run => recoveryActionForRun(run.status) === 'none')).toBe(true)
    expect(projection.runs.map(run => run.inputSnapshot.prompt)).toEqual(statuses.map(status => `Attempt ${status}`))
    const secondExport = await prepared.runtime.collector.collect({ workspaceItemId: first.workflow.projectId, expectedRevision: first.workflow.revision, operationId: 'attempts-second-export' })
    const next = await prepareCaptured({ ...f, root: prepared.dataDirectory }, secondExport)
    await prepared.runtime.dispose(); await prepared.database.close(); await rm(prepared.dataDirectory, { recursive: true, force: true })
    const second = await next.runtime.transfers.publish({ operationId: 'import-transfer-history' })
    const restored = await next.database.readAtomicProjection(second.workflow.id)
    expect(restored.runs.map(run => run.transferSource?.sourceIdentity.originalStatus)).toEqual(statuses)
    expect(restored.runs.map(run => run.inputSnapshot)).toEqual(projection.runs.map(run => run.inputSnapshot))
    expect(restored.artifacts).toEqual([])
    expect(next.forbidden).not.toHaveBeenCalled()
  })

  it.each(['text', 'image', 'video', 'audio'] as const)('migrates ordinary native %s history through two fresh profiles without the source profile', async (kind) => {
    const f = await fixture(kind === 'text' ? 'image' : kind)
    let content = f.content
    if (kind === 'text') {
      content = await f.managed.importText('Native document', 'Native historical text', 'plain')
      const current = f.workflow.nodes[0]!
      f.workflow.nodes[0] = { id: current.id, position: current.position, type: 'text_generation', data: { label: 'Text', prompt: 'Write', documentText: 'Edited draft stays distinct', providerId: '', model: '', temperature: 0.4, maxTokens: 1000 } }
    }
    const { transferSource: _transfer, ...nativeRun } = f.v1.run
    f.projection.runs = [{ ...nativeRun, purpose: 'generation', mediaKind: kind, inputSnapshot: { prompt: 'Original native recipe', seed: 42 }, configurationSnapshot: { modelId: 'source-private-model', temperature: 0.4 } }]
    f.projection.artifacts = [{ ...f.v1.artifact, mediaKind: kind, origin: 'provider_generation', locator: { kind: 'controlled_local', url: managedContentUrl(content.id) }, contentIdentity: 'sha256:' + content.sha256, metadata: { contentId: content.id, sha256: content.sha256, mimeType: content.mimeType, sizeBytes: content.sizeBytes } }]
    const captured = await f.runtime.collector.collect({ workspaceItemId: 'target-canvas', expectedRevision: f.workflow.revision, operationId: 'native-history-export' })
    expect(captured.bundle.transferredHistories?.[0]?.versions[0]).toMatchObject({ originalPurpose: 'generation', inputSnapshot: { prompt: 'Original native recipe', seed: 42 }, configurationSnapshot: { temperature: 0.4 } })
    expect(captured.bundle.transferredHistories?.[0]?.versions[0]?.configurationSnapshot).not.toHaveProperty('modelId')
    const prepared = await prepareCaptured(f, captured)
    // After staging, source data is removed: every read must use the destination's published originals.
    await f.runtime.dispose()
    await f.database.close()
    await rm(f.root, { recursive: true, force: true })
    const published = await prepared.runtime.transfers.publish({ operationId: 'import-transfer-history' })
    const first = await prepared.database.readAtomicProjection(published.workflow.id)
    expect(first.runs).toHaveLength(1)
    expect(first.runs[0]?.inputSnapshot).toEqual({ prompt: 'Original native recipe', seed: 42 })
    expect(first.artifacts[0]?.contentIdentity).toBe('sha256:' + content.sha256)
    expect(await prepared.managed.resolve(content.id)).toBeDefined()
    if (kind === 'text') expect(published.workflow.nodes[0]?.type === 'text_generation' && published.workflow.nodes[0].data.documentText).toBe('Edited draft stays distinct')
    const secondExport = await prepared.runtime.collector.collect({ workspaceItemId: published.workflow.projectId, expectedRevision: published.workflow.revision, operationId: 'second-export' })
    expect(secondExport.bundle.transferredHistories?.[0]?.versions[0]?.originalPurpose).toBe('generation')
    const next = await prepareCaptured({ ...f, root: prepared.dataDirectory }, secondExport)
    await prepared.runtime.dispose()
    await prepared.database.close()
    await rm(prepared.dataDirectory, { recursive: true, force: true })
    const second = await next.runtime.transfers.publish({ operationId: 'import-transfer-history' })
    const projection = await next.database.readAtomicProjection(second.workflow.id)
    expect(projection.runs[0]?.inputSnapshot).toEqual({ prompt: 'Original native recipe', seed: 42 })
    expect(projection.artifacts[0]?.contentIdentity).toBe('sha256:' + content.sha256)
    expect(await next.managed.resolve(content.id)).toBeDefined()
    expect(next.forbidden).not.toHaveBeenCalled()
  })

  it('retains native history and rebinding hints while its generation node is hidden by material conversion', async () => {
    const f = await fixture('image')
    const original = f.workflow.nodes[0]!
    if (original.type !== 'image_generation') throw new Error('Invalid image fixture')
    f.workflow.nodes[0] = { id: original.id, type: 'image_asset', position: original.position, data: { assetId: 'converted-asset', assetUrl: managedContentUrl(f.content.id), name: 'Converted', status: 'Active', namespace: 'public' }, materialOrigin: { node: original, incomingEdges: [] } }
    const { transferSource: _source, ...run } = f.v1.run
    f.projection.runs = [{ ...run, purpose: 'generation', inputSnapshot: { prompt: 'Hidden original recipe' } }]
    const captured = await f.runtime.collector.collect({ workspaceItemId: 'target-canvas', expectedRevision: f.workflow.revision, operationId: 'hidden-history' })
    expect(captured.bundle.manifest.runtimeBindingHints).toContainEqual(expect.objectContaining({ nodeId: original.id, mediaKind: 'image' }))
    expect(captured.bundle.transferredHistories?.[0]?.versions[0]?.inputSnapshot).toEqual({ prompt: 'Hidden original recipe' })
    const imported = await importCaptured(f, captured)
    const projection = await imported.database.readAtomicProjection(imported.published.workflow.id)
    expect(projection.runs[0]?.inputSnapshot).toEqual({ prompt: 'Hidden original recipe' })
    const restored = imported.published.workflow.nodes[0]!
    expect('materialOrigin' in restored && restored.materialOrigin?.node.id).toBe(restored.id)
  })

  it.each(['artifact', 'index', 'index-ack'] as const)(
    'recovers an aggregate two-version import after %s failure and SQLite restart without changing allocated identities',
    async (phase) => {
      const f = await fixture('image', true)
      const v2: GenerationRun = {
        ...f.v1.run,
        id: 'source-V2',
        artifactIds: ['source-V2-output'],
        commandId: 'source-generate-V2',
        purpose: 'generation',
        submissionSequence: 1,
      }
      const output: GenerationArtifact = {
        ...f.v1.artifact,
        id: 'source-V2-output',
        runId: v2.id,
        origin: 'provider_generation',
      }
      f.projection.runs.push(v2)
      f.projection.artifacts.push(output)
      f.projection.selections = [{ ...f.v1.selection, runId: v2.id, artifactId: output.id, submissionSequence: 1 }]
      const captured = await f.runtime.collector.collect({
        workspaceItemId: 'target-canvas',
        expectedRevision: f.workflow.revision,
        operationId: `failure-${phase}`,
      })
      const imported = await prepareCaptured(f, captured)
      if (phase === 'artifact') {
        const writer = new DatabaseSync(imported.database.databasePath)
        writer.exec(
          "CREATE TRIGGER reject_portable_v2 BEFORE INSERT ON artifacts WHEN (SELECT submission_sequence FROM generation_runs WHERE id = NEW.run_id) = 1 BEGIN SELECT RAISE(ABORT, 'Injected portable V2 failure'); END;",
        )
        writer.close()
      } else imported.failIndex(phase === 'index' ? 'before' : 'after')
      await expect(imported.runtime.transfers.publish({ operationId: 'import-transfer-history' })).rejects.toThrow(
        'Injected',
      )
      const operation = await imported.database.workbench({
        type: 'getOperation',
        input: { id: 'import-transfer-history' },
      })
      const ids = (
        operation?.privateData as {
          ids: { workflowId: string; workspaceItemId: string; nodes: Record<string, string> }
        }
      ).ids
      expect(operation?.state).toBe('published')
      const before = await imported.database.readAtomicProjection(ids.workflowId)
      expect(before.runs).toHaveLength(phase === 'artifact' ? 0 : 2)
      expect(before.artifacts).toHaveLength(phase === 'artifact' ? 0 : 2)
      expect(before.selections).toHaveLength(phase === 'artifact' ? 0 : 1)
      if (phase === 'artifact') {
        const reader = new DatabaseSync(imported.database.databasePath)
        expect(reader.prepare('SELECT count(*) AS count FROM command_claims').get()?.count).toBe(0)
        expect(reader.prepare('SELECT count(*) AS count FROM run_events').get()?.count).toBe(0)
        reader.exec('DROP TRIGGER reject_portable_v2')
        reader.close()
      }
      if (phase !== 'index-ack') expect((await imported.data.readStrict()).workspaceItems).toHaveLength(0)
      await imported.runtime.dispose()
      await imported.database.close()
      const restarted = new SqliteGenerationRepository(join(imported.dataDirectory, 'generation.sqlite'))
      cleanups.push(() => restarted.close())
      const runtime = imported.openRuntime(restarted)
      const published = await runtime.transfers.publish({ operationId: 'import-transfer-history' })
  expect(await runtime.transfers.publish({ operationId: 'import-transfer-history' })).toEqual(published)
      expect(published.workflow.id).toBe(ids.workflowId)
      expect(published.workspaceItemId).toBe(ids.workspaceItemId)
      expect(published.workflow.nodes.map((node) => node.id)).toEqual(Object.values(ids.nodes))
      const restored = await restarted.readAtomicProjection(ids.workflowId)
      expect(restored.runs).toHaveLength(2)
      expect(restored.artifacts).toHaveLength(2)
      expect(restored.selections).toHaveLength(1)
      if (phase !== 'artifact') expect(restored).toEqual(before)
      const replay = await runtime.transfers.publish({ operationId: 'import-transfer-history' })
      expect(replay).toEqual(published)
      expect((await restarted.readAtomicProjection(ids.workflowId)).runs).toHaveLength(2)
      const data = await imported.data.readStrict()
      expect(data.workspaceItems).toHaveLength(1)
      expect(data.workspaceImportReceipts).toHaveLength(1)
      expect(new Set(data.assetCache.items.map((asset) => asset.id)).size).toBe(data.assetCache.items.length)
      expect(
        (await restarted.canonicalUsage({ type: 'query', input: { timezone: 'UTC' } })).summary.totalAttempts,
      ).toBe(0)
      expect(imported.forbidden).not.toHaveBeenCalled()
    },
  )

  it('restores a missing pinned V1 without fabricating an available original or silently selecting healthy V2', async () => {
    const f = await fixture('image')
    const v2: GenerationRun = {
      ...f.v1.run,
      id: 'healthy-V2',
      artifactIds: ['healthy-V2-output'],
      commandId: 'healthy-V2-command',
      purpose: 'generation',
      submissionSequence: 1,
    }
    const missing = {
      ...f.v1.artifact,
      availability: 'missing' as const,
      locator: { kind: 'provider_asset' as const, assetId: 'missing-original' },
    }
    f.projection.runs.push(v2)
    f.projection.artifacts = [
      missing,
      { ...f.v1.artifact, id: 'healthy-V2-output', runId: v2.id, origin: 'provider_generation' },
    ]
    f.projection.selections = [{ ...f.v1.selection, policy: 'pinned', availability: 'missing' }]
    const captured = await f.runtime.collector.collect({
      workspaceItemId: 'target-canvas',
      expectedRevision: f.workflow.revision,
      operationId: 'missing-pin-export',
    })
    const imported = await importCaptured(f, captured)
    const projection = await imported.database.readAtomicProjection(imported.published.workflow.id)
    const v1 = projection.runs.find((run) => run.submissionSequence === 0)
    const artifact = projection.artifacts.find((artifact) => artifact.runId === v1?.id)
    if (!v1 || !artifact) throw new Error('The missing pinned V1 identity was not persisted.')
    expect(artifact).toMatchObject({ availability: 'missing', locator: { kind: 'provider_asset' } })
    expect(projection.selections[0]).toMatchObject({
      policy: 'pinned',
      availability: 'missing',
      runId: v1?.id,
      artifactId: artifact?.id,
      hasNewerVersion: false,
    })
    expect(await createControlledGenerationArtifactPathResolver(imported.dataDirectory)(artifact)).toBeUndefined()
    await imported.host.dispose()
    await imported.runtime.dispose()
    await imported.database.close()
    const restarted = new SqliteGenerationRepository(join(imported.dataDirectory, 'generation.sqlite'))
    cleanups.push(() => restarted.close())
    const runtime = imported.openRuntime(restarted)
    expect((await restarted.readAtomicProjection(imported.published.workflow.id)).selections).toEqual(
      projection.selections,
    )
    await runtime.transfers.publish({ operationId: 'import-transfer-history' })
    expect((await restarted.readAtomicProjection(imported.published.workflow.id)).selections).toEqual(
      projection.selections,
    )
    const reexport = await runtime.collector.collect({
      workspaceItemId: imported.published.workspaceItemId,
      expectedRevision: imported.published.workflow.revision,
      operationId: 'missing-pin-reexport',
    })
    expect(reexport.bundle.results).toHaveLength(2)
    const history = reexport.bundle.transferredHistories?.[0]
    expect(history?.selection?.policy).toBe('pinned')
    expect(history?.versions).toHaveLength(2)
    expect(
      reexport.bundle.results
        .find((snapshot) => snapshot.id === history?.selection?.snapshotId)
        ?.outputs.find((output) => output.id === history?.selection?.outputId)?.content.kind,
    ).toBe('missing')
  })

  it.each(['artifact', 'selection'] as const)(
    'rejects a damaged %s during pre-index registration replay rather than publishing a partial history',
    async (damage) => {
      const f = await fixture('image')
      const captured = await f.runtime.collector.collect({
        workspaceItemId: 'target-canvas',
        expectedRevision: f.workflow.revision,
        operationId: `damaged-${damage}`,
      })
      const imported = await prepareCaptured(f, captured)
      imported.failIndex('before')
      await expect(imported.runtime.transfers.publish({ operationId: 'import-transfer-history' })).rejects.toThrow(
        'Injected',
      )
      const operation = await imported.database.workbench({
        type: 'getOperation',
        input: { id: 'import-transfer-history' },
      })
      const workflowId = (operation?.privateData as { ids: { workflowId: string } }).ids.workflowId
      const writer = new DatabaseSync(imported.database.databasePath)
      if (damage === 'selection') writer.exec('DELETE FROM selections')
      else
        writer.exec(
          "UPDATE artifacts SET metadata_json = json_set(metadata_json, '$.portableOutputId', 'wrong-output')",
        )
      writer.close()
      const damaged = await imported.database.readAtomicProjection(workflowId)
      await expect(imported.runtime.transfers.publish({ operationId: 'import-transfer-history' })).rejects.toThrow(
        'damaged',
      )
      expect(await imported.database.readAtomicProjection(workflowId)).toEqual(damaged)
      expect((await imported.data.readStrict()).workspaceItems).toHaveLength(0)
      expect((await imported.data.readStrict()).workspaceImportReceipts ?? []).toHaveLength(0)
      expect(imported.forbidden).not.toHaveBeenCalled()
    },
  )

  it('normalizes outer provider origin when a historic generated reference becomes a portable native asset', async () => {
    const f = await fixture('image')
    const sourceRun: GenerationRun = {
      ...f.v1.run,
      id: 'provider-source',
      nodeId: 'provider-node',
      purpose: 'generation',
      artifactIds: ['provider-output'],
    }
    const artifact: GenerationArtifact = {
      ...f.v1.artifact,
      id: 'provider-output',
      runId: sourceRun.id,
      nodeId: sourceRun.nodeId,
      origin: 'provider_generation',
    }
    const sourceNode = f.workflow.nodes[0]
    if (!sourceNode) throw new Error('The source generation node is unavailable.')
    f.workflow.nodes.push({ ...sourceNode, id: sourceRun.nodeId })
    f.projection.runs = [
      {
        ...f.v1.run,
        inputSnapshot: {
          references: [
            {
              source: { kind: 'generation_artifact', runId: sourceRun.id, artifactId: artifact.id },
              origin: 'provider_generation',
              mediaKind: 'image',
              contentHash: f.content.sha256,
              contentIdentity: `sha256:${f.content.sha256}`,
              order: 0,
            },
          ],
        },
      },
      sourceRun,
    ]
    f.projection.artifacts.push(artifact)
    const captured = await f.runtime.collector.collect({
      workspaceItemId: 'target-canvas',
      expectedRevision: f.workflow.revision,
      operationId: 'historical-provider-input',
    })
    expect(captured.bundle.transferredHistories?.[0]?.versions[0]?.inputSnapshot.references).toEqual([
      expect.objectContaining({ origin: 'uploaded_asset', source: expect.objectContaining({ kind: 'asset' }) }),
    ])
    const imported = await importCaptured(f, captured)
    const projection = await imported.database.readAtomicProjection(imported.published.workflow.id)
    const references = projection.runs.find(run => Array.isArray(run.inputSnapshot.references))?.inputSnapshot.references as Array<{
      origin: string
      source: { kind: string; assetId: string }
    }>
    const data = await imported.data.readStrict()
    expect(references[0]?.origin).toBe('uploaded_asset')
    expect(data.assetCache.items.some((asset) => asset.id === references[0]?.source.assetId)).toBe(true)
  })

  it.each(['image', 'video', 'audio'] as const)(
    'keeps %s native recipe closure in a structure-only template without dangling transferred histories',
    async (mediaKind) => {
      const f = await fixture(mediaKind, true)
      const captured = await f.runtime.collector.collect({
        workspaceItemId: 'target-canvas',
        expectedRevision: f.workflow.revision,
        operationId: `template-${mediaKind}`,
      })
      const originals = await Promise.all(
        captured.entries
          .filter((entry) => entry.path.startsWith('blobs/'))
          .map((entry) => f.managed.resolve(entry.path.slice(6))),
      )
      const { assembled } = createCanvasTemplateBlueprint(captured.bundle, originals, {
        title: 'Structure only',
        includeExamples: false,
      })
      expect(assembled.bundle.results).toEqual([])
      expect(assembled.bundle.transferredHistories ?? []).toEqual([])
      const imported = await importCaptured(f, assembled)
      const node = imported.published.workflow.nodes[0]
      if (!node) throw new Error('The imported structure-only node is unavailable.')
      const recipe = 'transferRecipe' in node.data ? node.data.transferRecipe : undefined
      expect(recipe?.inputs.every((input) => input.assetId && assembled.bundle.materials.length > 0)).toBe(true)
      expect((await imported.database.readAtomicProjection(imported.published.workflow.id)).runs).toEqual([])
    },
  )

  it.each(['image', 'video', 'audio'] as const)(
    'retains complete %s V1/V2 and native input closure in a template with examples',
    async (mediaKind) => {
      const f = await fixture(mediaKind, true)
      const v2: GenerationRun = {
        ...f.v1.run,
        id: 'example-V2',
        artifactIds: ['example-V2-output'],
        commandId: 'example-V2-command',
        purpose: 'generation',
        submissionSequence: 1,
      }
      f.projection.runs.push(v2)
      f.projection.artifacts.push({
        ...f.v1.artifact,
        id: 'example-V2-output',
        runId: v2.id,
        origin: 'provider_generation',
      })
      f.projection.selections = [
        { ...f.v1.selection, runId: v2.id, artifactId: 'example-V2-output', submissionSequence: 1 },
      ]
      const captured = await f.runtime.collector.collect({
        workspaceItemId: 'target-canvas',
        expectedRevision: f.workflow.revision,
        operationId: `examples-${mediaKind}`,
      })
      const originals = await Promise.all(
        captured.entries
          .filter((entry) => entry.path.startsWith('blobs/'))
          .map((entry) => f.managed.resolve(entry.path.slice(6))),
      )
      const { assembled } = createCanvasTemplateBlueprint(captured.bundle, originals, {
        title: 'With examples',
        includeExamples: true,
      })
      expect(assembled.bundle.results).toHaveLength(2)
      expect(assembled.bundle.transferredHistories?.[0]?.versions).toHaveLength(2)
      const imported = await importCaptured(f, assembled)
      await f.removeSource()
      for (const asset of f.nativeInputs.assets) if (asset.localFilePath) await rm(asset.localFilePath)
      const projection = await imported.database.readAtomicProjection(imported.published.workflow.id)
      expect(
        availableSuccessfulGenerationVersions(projection.runs, projection.artifacts, mediaKind).map(
          (version) => version.version,
        ),
      ).toEqual([2, 1])
      const paths = createControlledGenerationArtifactPathResolver(imported.dataDirectory)
      for (const artifact of projection.artifacts) {
        const path = await paths(artifact)
        if (!path) throw new Error('The template example original is unavailable.')
        expect(await readFile(path)).toEqual(f.bytes)
      }
      const node = imported.published.workflow.nodes[0]
      if (!node) throw new Error('The imported example node is unavailable.')
      const recipe = 'transferRecipe' in node.data ? node.data.transferRecipe : undefined
      const data = await imported.data.readStrict()
      for (const input of recipe?.inputs ?? []) {
        const asset = data.assetCache.items.find((asset) => asset.id === input.assetId)
        if (!asset?.localFilePath || !input.contentId) throw new Error('The retained template input is unavailable.')
        const original = await imported.managed.resolve(input.contentId)
        expect(await readFile(asset.localFilePath)).toEqual(await readFile(original.filePath))
      }
      if (!f.nativeInputs.descriptor) throw new Error('Native image input missing.')
      await expect(
        new ManagedImageInputStore(imported.dataDirectory).read(f.nativeInputs.descriptor),
      ).resolves.toBeDefined()
    },
  )

  it.each(['image', 'video', 'audio'] as const)(
    'round-trips real %s V1 and native recipe inputs into a fresh profile, with real versions, remapped identities and restart-safe bytes',
    async (mediaKind) => {
      const f = await fixture(mediaKind, true)
      const captured = await f.runtime.collector.collect({
        workspaceItemId: 'target-canvas',
        expectedRevision: f.workflow.revision,
        operationId: 'complete-portable',
      })
      expect(captured.bundle.transferredHistories).toHaveLength(1)
      const sourceNode = f.workflow.nodes[0]
      const imported = await importCaptured(f, captured)
      await f.removeSource()
      await rm(join(f.root, 'workbench', 'blobs', f.content.id))
      for (const asset of f.nativeInputs.assets) if (asset.localFilePath) await rm(asset.localFilePath)
      const node = imported.published.workflow.nodes[0]
      if (
        !node ||
        !sourceNode ||
        node.type !== sourceNode.type ||
        (node.type !== 'image_generation' && node.type !== 'video_generation' && node.type !== 'audio_generation')
      )
        throw new Error('Imported generation node missing.')
      expect(node.id).not.toBe(sourceNode.id)
      expect('importedSelection' in node).toBe(false)
      const projection = await imported.database.readAtomicProjection(imported.published.workflow.id)
      const versions = availableSuccessfulGenerationVersions(projection.runs, projection.artifacts, mediaKind)
      expect(versions).toHaveLength(1)
      const v1 = versions[0]
      if (!v1) throw new Error('No actual native V1.')
      expect(v1.version).toBe(1)
      expect(v1.run.purpose).toBe('result_transfer')
      expect(v1.run.owner).toMatchObject({
        kind: 'canvas',
        workspaceItemId: imported.published.workspaceItemId,
        nodeId: node.id,
      })
      expect(v1.run.transferSource?.sourceCreatedAt).toBe(f.sourceCreatedAt)
      expect(v1.run.providerBinding).toBeUndefined()
      expect(v1.run.progress).toBeUndefined()
      expect(isChatTransferredGenerationVersion(v1.run)).toBe(true)
      expect(projection.selections[0]).toMatchObject({
        policy: 'auto_latest_success',
        runId: v1.run.id,
        artifactId: v1.artifact.id,
      })
      const paths = createControlledGenerationArtifactPathResolver(imported.dataDirectory)
      const outputPath = await paths(v1.artifact)
      if (!outputPath) throw new Error('Imported managed V1 original missing.')
      expect(await readFile(outputPath)).toEqual(f.bytes)
      const refs =
        node.type === 'image_generation'
          ? node.data.imageReferenceAssets
          : node.type === 'video_generation'
            ? node.data.operationReferenceAssets
            : node.data.audioReferenceAssets
      const before =
        sourceNode.type === 'image_generation'
          ? sourceNode.data.imageReferenceAssets
          : sourceNode.type === 'video_generation'
            ? sourceNode.data.operationReferenceAssets
            : sourceNode.type === 'audio_generation'
              ? sourceNode.data.audioReferenceAssets
              : []
      expect(refs?.map((ref) => [ref.mediaType, ref.role, ref.order])).toEqual(
        before?.map((ref) => [ref.mediaType, ref.role, ref.order]),
      )
      expect(refs?.every((ref) => !f.nativeInputs.assets.some((asset) => asset.id === ref.assetId))).toBe(true)
      expect(
        node.data.transferRecipe?.inputs.every(
          (input) => input.assetId && refs?.some((ref) => ref.assetId === input.assetId),
        ),
      ).toBe(true)
      expect(node.data.transferRecipe?.inputs.map((input) => [input.contentId, input.contentIdentity])).toEqual(
        sourceNode.type === 'image_generation' ||
          sourceNode.type === 'video_generation' ||
          sourceNode.type === 'audio_generation'
          ? sourceNode.data.transferRecipe?.inputs.map((input) => [input.contentId, input.contentIdentity])
          : [],
      )
      if (!f.nativeInputs.descriptor) throw new Error('Native image input descriptor missing.')
      expect(await new ManagedImageInputStore(imported.dataDirectory).read(f.nativeInputs.descriptor)).toEqual(
        await readFile(join(f.root, 'generation-v2', 'image-inputs', `${f.nativeInputs.descriptor.inputId}.png`)),
      )
      // No graph roots are provided: historic result_transfer snapshots must protect redo inputs.
      const resolutions = await Promise.all(
        projection.artifacts.map(async (artifact) => {
          const filePath = await paths(artifact)
          return { artifactId: artifact.id, ...(filePath ? { filePath } : {}) }
        }),
      )
      const nativePlan = await imported.database.markArtifactOrphans({
        managedRoot: join(imported.dataDirectory, 'generation-v2', 'image-inputs'),
        reportPath: join(imported.root, 'native-image-plan.json'),
        gracePeriodMs: 60_000,
        markedAt: '2027-01-01T00:00:00.000Z',
        dataDirectory: imported.dataDirectory,
        resolutions,
      })
      expect(nativePlan.candidates).toEqual([])
      const assetPlan = await imported.database.markArtifactOrphans({
        managedRoot: join(imported.dataDirectory, 'local-assets', 'project-imports'),
        reportPath: join(imported.root, 'native-asset-plan.json'),
        gracePeriodMs: 60_000,
        markedAt: '2027-01-01T00:00:00.000Z',
        dataDirectory: imported.dataDirectory,
        resolutions,
      })
      const data = await imported.data.readStrict()
      for (const ref of refs ?? []) {
        const asset = data.assetCache.items.find((asset) => asset.id === ref.assetId)
        if (!asset?.localFilePath) throw new Error('Native imported asset missing.')
        expect(
          assetPlan.candidates.some(
            (candidate) =>
              candidate.relativePath ===
              relative(
                join(imported.dataDirectory, 'local-assets', 'project-imports'),
                asset.localFilePath as string,
              ).replaceAll('\\', '/'),
          ),
        ).toBe(false)
      }
      const replay = await imported.runtime.transfers.publish({ operationId: 'import-transfer-history' })
      expect(replay.workspaceItemId).toBe(imported.published.workspaceItemId)
      expect((await imported.database.readAtomicProjection(replay.workflow.id)).runs).toHaveLength(1)
      const reexport = await imported.runtime.collector.collect({
        workspaceItemId: imported.published.workspaceItemId,
        expectedRevision: replay.workflow.revision,
        operationId: 'reexport-transferred',
      })
      expect(reexport.bundle.transferredHistories?.[0]?.versions).toHaveLength(1)
      expect(reexport.bundle.results).toHaveLength(1)
      expect(reexport.bundle.manifest.externalDependencies).toEqual([])
      expect(imported.forbidden).not.toHaveBeenCalled()
    },
  )

  it('restores transferred-node V1 + V2 as actual selectable versions, survives pin/restart/replay, and never creates usage attempts', async () => {
    const f = await fixture('image', true)
    const v2: GenerationRun = {
      ...f.v1.run,
      id: 'source-V2',
      artifactIds: ['source-V2-output'],
      commandId: 'source-generate-V2',
      purpose: 'generation',
      submissionSequence: 1,
      inputSnapshot: { prompt: 'Second prompt' },
    }
    const output: GenerationArtifact = {
      ...f.v1.artifact,
      id: 'source-V2-output',
      runId: v2.id,
      origin: 'provider_generation',
    }
    f.projection.runs = [v2, f.v1.run]
    f.projection.artifacts = [output, f.v1.artifact]
    f.projection.selections = [{ ...f.v1.selection, runId: v2.id, artifactId: output.id, submissionSequence: 1 }]
    const captured = await f.runtime.collector.collect({
      workspaceItemId: 'target-canvas',
      expectedRevision: f.workflow.revision,
      operationId: 'portable-two-versions',
    })
    const imported = await importCaptured(f, captured)
    const projection = await imported.database.readAtomicProjection(imported.published.workflow.id)
    const versions = availableSuccessfulGenerationVersions(projection.runs, projection.artifacts, 'image')
    expect(versions.map((version) => version.version)).toEqual([2, 1])
    const [second, first] = versions
    if (!first || !second || !projection.selections[0]) throw new Error('Missing restored versions.')
    expect(isChatTransferredGenerationVersion(first.run)).toBe(true)
    expect(isChatTransferredGenerationVersion(second.run)).toBe(false)
    expect(second.run.inputSnapshot.prompt).toBe('Second prompt')
    expect(projection.selections[0].runId).toBe(second.run.id)
    const pinned = await imported.host.pinArtifact({
      type: 'pin_generation_artifact',
      commandId: 'pin-imported-V1',
      workflowId: imported.published.workflow.id,
      nodeId: first.run.nodeId,
      runId: first.run.id,
      artifactId: first.artifact.id,
      expectedSelectionRevision: projection.selections[0].revision,
    })
    await imported.host.dispose()
    const restarted = new SqliteGenerationRepository(join(imported.dataDirectory, 'generation.sqlite'))
    cleanups.push(() => restarted.close())
    expect((await restarted.readAtomicProjection(imported.published.workflow.id)).selections[0]).toEqual(pinned)
    expect((await restarted.canonicalUsage({ type: 'query', input: { timezone: 'UTC' } })).summary.totalAttempts).toBe(
      0,
    )
    expect((await restarted.canonicalUsage({ type: 'query', input: { timezone: 'UTC' } })).items).toEqual([])
    const reexportRuntime = createWorkbenchProjectRuntime({
      dataDirectory: imported.dataDirectory,
      store: restarted,
      managed: new ManagedContentStore(imported.dataDirectory, restarted),
      readData: () => imported.data.readStrict(),
      transactData: (update) => imported.data.transact(update),
      getWorkflow: (id) => imported.repository.getWorkflow(id),
      getProjection: (id) => restarted.readAtomicProjection(id),
      applyCommand: (command) => imported.repository.applyCanvasCommand(command),
      dialog: { showOpenDialog: imported.forbidden, showSaveDialog: imported.forbidden },
      documents: {} as VideoDocumentService,
      annotations: {} as VideoAnnotationService,
    })
    cleanups.push(() => reexportRuntime.dispose())
    const replay = await reexportRuntime.transfers.publish({ operationId: 'import-transfer-history' })
    expect(replay.workspaceItemId).toBe(imported.published.workspaceItemId)
    const again = await reexportRuntime.collector.collect({
      workspaceItemId: replay.workspaceItemId,
      expectedRevision: replay.workflow.revision,
      operationId: 'reexport-two-versions',
    })
    expect(again.bundle.transferredHistories?.[0]?.versions).toHaveLength(2)
    expect(again.bundle.results).toHaveLength(2)
    expect(again.bundle.transferredHistories?.[0]?.selection?.policy).toBe('pinned')
  })
  it.each(['image', 'video', 'audio'] as const)(
    'collects target-owned %s V1 after source Chat/root/original cleanup',
    async (mediaKind) => {
      const f = await fixture(mediaKind)
      await f.removeSource()
      const targetRoot = await f.database.workbench({
        type: 'getManagedRoot',
        input: { ownerKind: 'project', ownerId: 'target-canvas', referenceId: 'node:V1' },
      })
      expect(targetRoot?.id).toBe(f.content.id)
      const captured = await f.runtime.collector.collect({
        workspaceItemId: 'target-canvas',
        expectedRevision: f.workflow.revision,
        operationId: 'portable-export',
      })
      expect(captured.bundle.manifest.externalDependencies).toEqual([])
      expect(captured.bundle.results).toHaveLength(1)
      expect(captured.bundle.results[0]).toMatchObject({
        sourceSummary: { label: 'From Chat', createdAt: f.sourceCreatedAt },
        createdAt: f.v1.run.acceptedAt,
        outputs: [
          {
            content: {
              kind: 'managed',
              contentId: f.content.id,
              mimeType: f.content.mimeType,
              sizeBytes: f.content.sizeBytes,
              sha256: f.content.sha256,
            },
          },
        ],
      })
      const original = captured.entries.find((entry) => entry.path === `blobs/${f.content.id}`)
      if (!original) throw new Error('Missing portable original.')
      expect(original.source.kind).toBe('file')
      if (original.source.kind === 'file') expect(await readFile(original.source.filePath)).toEqual(f.bytes)
      expect(f.unrelated).not.toHaveBeenCalled()
      expect(f.v1.artifact.metadata.originalFact).toBe(false)
      expect(JSON.stringify(captured.bundle)).not.toContain('chat-output')
      expect(JSON.stringify(captured.bundle)).not.toContain('chat-run')
    },
  )

  it('includes unselected transferred V1 when a later successful V2 is currently selected', async () => {
    const f = await fixture('image')
    const v2: GenerationRun = {
      ...f.v1.run,
      id: 'generation-V2',
      commandId: 'generation-V2',
      purpose: 'generation',
      submissionSequence: 1,
    }
    const output: GenerationArtifact = {
      ...f.v1.artifact,
      id: 'output-V2',
      runId: v2.id,
      origin: 'provider_generation',
    }
    const projection = f.projection
    projection.runs = [v2, f.v1.run]
    projection.artifacts = [output, f.v1.artifact]
    projection.selections = [{ ...f.v1.selection, runId: v2.id, artifactId: output.id, submissionSequence: 1 }]
    const captured = await f.runtime.collector.collect({
      workspaceItemId: 'target-canvas',
      expectedRevision: f.workflow.revision,
      operationId: 'history-export',
    })
    expect(captured.bundle.results.map((item) => item.sourceSummary?.label)).toEqual(['Canvas generation', 'From Chat'])
    expect(captured.bundle.results).toHaveLength(2)
    expect(captured.entries.filter((entry) => entry.path.startsWith('blobs/'))).toHaveLength(1)
    expect(f.projection.selections[0]?.artifactId).toBe(output.id)
  })
})

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { type CanvasOperation, createPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it } from 'vitest'
import type { PortableProjectBundle, ProjectImportDestination } from '../../../shared/workbench/portableProject'
import { resolveAssetOriginal } from '../../assets/AssetOriginalResolver'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Contracts'
import { VideoToolDataStore } from '../../videoToolDataStore'
import type { CanvasFrameInputValidationDependencies } from '../../workflows/CanvasFrameInputValidation'
import { validateCanvasReferenceModels } from '../../workflows/CanvasReferenceModelValidation'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { WorkbenchLibrarySources } from '../library/WorkbenchLibrarySources'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { CanvasProjectCollector } from './CanvasProjectCollector'
import { ImportedCanvasResultService } from './ImportedCanvasResultService'
import { assemblePortableProject } from './PortableProjectAssembly'
import { portableAssetUrl } from './PortableProjectIdentityMap'
import { portableProjectTestFixture } from './PortableProjectTestFixture'
import { validateStagedPortableProject } from './PortableProjectValidation'
import { stageProjectContainer } from './ProjectContainerReader'
import { writeProjectContainer } from './ProjectContainerWriter'
import { ProjectImportPublication, type ProjectImportIntent, projectTransferRoot } from './ProjectImportPublication'
import { ProjectPortableInputs } from './ProjectPortableInputs'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})

function required<T>(value: T | undefined): T {
  if (value === undefined) throw Error('A required portable review fixture record is missing.')
  return value
}

function errorMessages(error: unknown): string {
  const messages: string[] = []
  let current = error
  for (let depth = 0; current instanceof Error && depth < 8; depth++) {
    messages.push(current.message)
    current = current.cause
  }
  return messages.join('\n')
}

const emptyCatalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
  version: 5,
  providerProfiles: [],
  providerConnections: [],
  mediaModelConfigs: [],
  retiredModelBindings: [],
  defaults: {},
}
// The runtime catalog is local configuration; credentials and supplier requests
// are not needed for these graph-admission and portable-name regressions.
const imageCatalog = {
  ...emptyCatalog,
  providerProfiles: [{ id: 'review-profile', enabled: true }],
  providerConnections: [{ id: 'review-connection', providerProfileId: 'review-profile', enabled: true }],
  mediaModelConfigs: [
    {
      id: 'review-image-model',
      providerConnectionId: 'review-connection',
      mediaKind: 'image',
      upstreamModel: 'image-01',
      adapterId: 'minimax.images',
      enabled: true,
      buildStatus: { state: 'supported' },
      capabilityValues: { referenceImage: false },
    },
  ],
} as unknown as ProviderConfigurationV5RuntimeCatalogPublicDto

async function fixture(catalog = emptyCatalog) {
  const parent = resolve('../../tmp/portable-repair-review')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'profile-'))
  cleanup.push(() => rm(root, { recursive: true, force: true }))
  const sourceRoot = join(root, 'source'),
    dataDirectory = join(root, 'target')
  await mkdir(sourceRoot)
  await mkdir(dataDirectory)
  const sourceStore = new SqliteGenerationRepository(join(sourceRoot, 'generation.sqlite'))
  cleanup.push(() => sourceStore.close())
  const source = await portableProjectTestFixture(sourceRoot, sourceStore)
  const image = required(source.bundle.materials.find((item) => item.id === 'asset-image'))
  const replacement = required(source.bundle.materials.find((item) => item.id === 'material-B'))
  const video = required(source.bundle.canvas.nodes.find((node) => node.type === 'video_generation'))
  if (video.type !== 'video_generation') throw Error('The existing portable fixture requires a video node.')
  const base: PortableProjectBundle = {
    ...source.bundle,
    results: [],
    inputs: [],
    materials: [
      { id: image.id, name: image.name, mediaKind: image.mediaKind, content: image.content },
      { id: replacement.id, name: replacement.name, mediaKind: replacement.mediaKind, content: replacement.content },
    ],
    manifest: {
      ...source.bundle.manifest,
      externalDependencies: [],
      runtimeBindingHints: [
        {
          nodeId: video.id,
          mediaKind: 'video',
          modelLabel: 'Doubao-Seedance-2.5',
          requiredCapabilities: ['video-generation'],
        },
      ],
    },
    canvas: {
      ...source.bundle.canvas,
      groups: [],
      nodes: [
        {
          id: 'node-asset',
          type: 'image_asset',
          position: { x: 0, y: 0 },
          data: {
            assetId: replacement.id,
            assetUrl: portableAssetUrl(replacement.id),
            name: 'Current B',
            status: 'Active',
            namespace: 'public',
          },
        },
        {
          id: video.id,
          type: 'video_generation',
          position: { ...video.position },
          data: { ...video.data, prompt: 'Keep old A.' },
        },
      ],
      edges: [
        {
          id: 'fixed-A',
          sourceNodeId: 'node-asset',
          sourceHandle: 'image',
          targetNodeId: video.id,
          targetHandle: 'referenceImages',
          order: 0,
          binding: { mode: 'asset', sourceNodeId: 'node-asset', assetId: image.id },
        },
      ],
    },
  }
  let database = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite'))
  cleanup.push(() => database.close())
  const store: WorkbenchStorePort = { workbench: (request) => database.workbench(request) }
  let data = new VideoToolDataStore(join(dataDirectory, 'data.json'))
  let managed = new ManagedContentStore(dataDirectory, store)
  let repository: WorkflowRepository, publication: ProjectImportPublication, results: ImportedCanvasResultService
  let failAfterPreparation = false
  const unused = async (): Promise<never> => {
    throw Error('No attachment, editor or remote service is required.')
  }
  const readData = () => data.readStrict()
  const getWorkflow = (id: string) => repository.getWorkflow(id)
  const projection = async () => ({ runs: [], artifacts: [], selections: [], watermark: 0 })
  const getAsset = async (id: string) => (await readData()).assetCache.items.find((asset) => asset.id === id)
  const frameInputValidation: CanvasFrameInputValidationDependencies = {
    getPublishedImportReferences: (id) => publication.publishedReferences(id),
    getRun: async (id) => {
      const owner = await database.findWorkflowId(id)
      return owner ? database.transact(owner, (tx) => tx.getRun(id)) : undefined
    },
    getArtifacts: async (id) => {
      const owner = await database.findWorkflowId(id)
      return owner ? database.transact(owner, (tx) => tx.getArtifacts(id)) : []
    },
    getAsset,
    verifyAssetIdentity: async (_workflowId, id) => {
      const asset = await getAsset(id)
      if (!asset) return undefined
      const original = await resolveAssetOriginal(asset, { managed })
      return `sha256:${createHash('sha256')
        .update(await readFile(original.filePath))
        .digest('hex')}`
    },
    verifyArtifactIdentity: async (artifact) => {
      if (typeof artifact.metadata.contentId !== 'string') return undefined
      return `sha256:${(await managed.resolve(artifact.metadata.contentId)).content.sha256}`
    },
    resolveImported: (workflow, reference, nodeId, mediaKind, includePrepared) =>
      results.frameIdentity(workflow, reference, nodeId, mediaKind, includePrepared),
    validateTargetReferences: (workflow, targets, recovery) =>
      validateCanvasReferenceModels(workflow, targets, {
        getCatalog: async () => catalog,
        resolveFacts: unused,
        resolveAssetFacts: unused,
        ...(recovery
          ? {
              unavailableEdgeIds: recovery.missingEdgeIds,
              unavailableAssetIds: recovery.missingAssetIds,
            }
          : {}),
      }),
  }
  const initializeRuntime = () => {
    repository = new WorkflowRepository({
      dataDirectory,
      assertProjectExists: (id) => data.assertExistingWorkflowOwner(id),
      frameInputValidation,
    })
    const inputs = new ProjectPortableInputs({
      dataDirectory,
      managed,
      documents: { original: unused, installOriginal: unused },
      annotations: { portable: unused, installPortable: unused },
    })
    publication = new ProjectImportPublication({
      dataDirectory,
      store,
      managed,
      readData,
      getWorkflow,
      getModelCatalog: async () => catalog,
      transactData: (update) => data.transact(update),
      installInputs: (...args) => inputs.install(...args),
      applyCommand: (command, hooks) =>
        repository.applyCanvasCommand(command, {
          ...hooks,
          notify: false,
          preparedImportNodeIds: command.operations.flatMap((op) =>
            op.type === 'restore_nodes' ? op.nodes.map((node) => node.id) : [],
          ),
          preparePublication: async () => {
            await hooks?.preparePublication()
            if (failAfterPreparation) {
              failAfterPreparation = false
              throw Error('Injected failure after import preparation, before graph publication.')
            }
          },
        }),
    })
    results = new ImportedCanvasResultService({
      store,
      managed,
      readData,
      getWorkflow,
      getProjection: projection,
      applyCommand: (command) => repository.applyCanvasCommand(command),
    })
    return repository
  }
  const initialRepository = initializeRuntime()
  await data.transact((value) => ({
    ...value,
    workspaceItems: [
      {
        id: 'review-target',
        kind: 'canvas',
        workflowOwnerId: 'review-target',
        title: 'Existing Canvas',
        sortOrder: 0,
        createdAt: '2026-10-10T00:00:00.000Z',
        updatedAt: '2026-10-10T00:00:00.000Z',
      },
    ],
  }))
  const before = await initialRepository.getPrimaryWorkflow('review-target', (id, createdAt) => ({
    ...createPrimaryWorkflow(id, createdAt),
    nodes: [],
    edges: [],
  }))
  const inspect = async (
    bundle: PortableProjectBundle,
    destination: ProjectImportDestination = {
      kind: 'current_canvas',
      workspaceItemId: before.projectId,
      workflowId: before.id,
      expectedRevision: before.revision,
    },
  ) => {
    const sourcePath = join(root, 'review-package')
    await writeProjectContainer({
      destination: sourcePath,
      format: 'folder',
      entries: assemblePortableProject(bundle, source.originals).entries,
      protectedDataDirectory: sourceRoot,
    })
    const operationId = 'review-import'
    const staged = await stageProjectContainer(sourcePath, projectTransferRoot(dataDirectory, operationId))
    const inspected = await validateStagedPortableProject(staged)
    const intent: ProjectImportIntent = {
      version: 1,
      sourcePath,
      format: 'folder',
      bundle: inspected,
      stagingName: basename(staged.directory),
      files: [...staged.files.values()].map(({ filePath: _privatePath, ...file }) => file),
      destination,
    }
    return store.workbench({
      type: 'beginOperation',
      input: {
        id: operationId,
        kind: 'project_import',
        fingerprint: workbenchFingerprint({ sourcePath }),
        state: 'inspected',
        privateData: intent,
        publicResult: {},
      },
    })
  }
  const command = async (commandId: string, operations: readonly CanvasOperation[]) => {
    const current = await getWorkflow(before.id)
    return repository.applyCanvasCommand({
      commandId,
      workflowId: current.id,
      expectedGraphRevision: current.revision,
      operations,
    })
  }
  return {
    base,
    before,
    source: source.bundle,
    store,
    readData,
    getWorkflow,
    inspect,
    command,
    merge: async (bundle: PortableProjectBundle) => publication.publish(await inspect(bundle)),
    open: async (bundle: PortableProjectBundle) => publication.publish(await inspect(bundle, { kind: 'new_canvas' })),
    publish: (operation: Parameters<ProjectImportPublication['publish']>[0]) => publication.publish(operation),
    cancel: (operation: Parameters<ProjectImportPublication['cancel']>[0]) => publication.cancel(operation),
    failPreparation: () => {
      failAfterPreparation = true
    },
    restart: async () => {
      await database.close()
      database = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite'))
      data = new VideoToolDataStore(join(dataDirectory, 'data.json'))
      managed = new ManagedContentStore(dataDirectory, store)
      initializeRuntime()
    },
    visibleAssets: async () => {
      const library = new WorkbenchLibrarySources({
        dataDirectory,
        store,
        managed,
        readData,
        listCloudConnections: async () => [],
        listControlledArtifacts: async () => [],
        getTextItem: async () => undefined,
      })
      await library.sync(true)
      return (await store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 100 } })).items
    },
    reexport: async () => {
      const workflow = await getWorkflow(before.id)
      const collector = new CanvasProjectCollector({
        dataDirectory,
        store,
        managed,
        readData,
        getWorkflow,
        getProjection: projection,
        getPortableModelHints: (id) => publication.portableBindingHints(id),
        resolveArtifact: unused,
        resolveImageArtifact: unused,
        resolveVideoTask: unused,
        captureInput: unused,
      })
      return collector.collect({
        workspaceItemId: before.projectId,
        expectedRevision: workflow.revision,
        operationId: 'review-reexport',
      })
    },
  }
}

type Fixture = Awaited<ReturnType<typeof fixture>>
function imageReferenceBundle(f: Fixture, missing: boolean): PortableProjectBundle {
  const bundle = structuredClone(f.base)
  const targetId = required(bundle.canvas.edges[0]).targetNodeId
  return {
    ...bundle,
    materials: bundle.materials.map((material) =>
      missing && material.id === 'asset-image'
        ? { ...material, content: { kind: 'missing' as const, dependencyId: 'missing-A', label: 'Missing old A' } }
        : material,
    ),
    manifest: {
      ...bundle.manifest,
      runtimeBindingHints: [
        {
          nodeId: targetId,
          mediaKind: 'image',
          modelLabel: 'image-01',
          requiredCapabilities: ['image-generation'],
        },
      ],
      externalDependencies: missing
        ? [
            {
              id: 'missing-A',
              kind: 'missing_original',
              label: 'Missing old A',
              reason: 'Original unavailable',
              references: [{ nodeId: 'node-asset', slot: 'asset' }],
            },
          ]
        : [],
    },
    canvas: {
      ...bundle.canvas,
      nodes: bundle.canvas.nodes.map((node) =>
        node.id !== targetId
          ? node
          : {
              id: node.id,
              type: 'image_generation',
              position: node.position,
              data: {
                label: 'Image',
                prompt: 'Use the references.',
                providerProfileId: '',
                modelConfigId: '',
                size: '1024x1024',
                quality: 'high',
                outputFormat: 'png',
                count: 1,
              },
            },
      ),
    },
  }
}

function wrongOwnerBundle(f: Fixture, missing: boolean): PortableProjectBundle {
  const bundle = structuredClone(f.base),
    snapshot = required(f.source.results.find((item) => item.id === 'snapshot-A'))
  const output = required(snapshot.outputs[0])
  return {
    ...bundle,
    results: [
      {
        ...snapshot,
        outputs: [
          {
            ...output,
            content: missing
              ? { kind: 'missing', dependencyId: 'missing-owner-image', label: 'Missing owner output' }
              : required(bundle.materials.find((material) => material.id === 'asset-image')).content,
          },
        ],
      },
    ],
    manifest: {
      ...bundle.manifest,
      runtimeBindingHints: [
        ...bundle.manifest.runtimeBindingHints,
        {
          nodeId: snapshot.sourceNodeId,
          mediaKind: 'image',
          requiredCapabilities: ['image-generation'],
        },
      ],
      externalDependencies: missing
        ? [
            {
              id: 'missing-owner-image',
              kind: 'missing_original',
              label: 'Missing owner output',
              reason: 'Original unavailable',
              references: [{ nodeId: snapshot.sourceNodeId, slot: 'importedSelection' }],
            },
          ]
        : [],
    },
    canvas: {
      ...bundle.canvas,
      nodes: [
        ...bundle.canvas.nodes,
        {
          id: snapshot.sourceNodeId,
          type: 'image_generation',
          position: { x: 0, y: 300 },
          data: {
            label: 'Actual owner',
            prompt: 'Image',
            providerProfileId: '',
            modelConfigId: '',
            size: '1024x1024',
            quality: 'high',
            outputFormat: 'png',
            count: 1,
          },
        },
      ],
      edges: bundle.canvas.edges.map((edge) => ({
        ...edge,
        binding: {
          mode: 'imported',
          sourceNodeId: edge.sourceNodeId,
          snapshotId: snapshot.id,
          outputId: output.id,
        },
      })),
    },
  }
}

describe('Portable repair review: correct behavior at real Main publication boundaries', () => {
  it('keeps a failed merge cancellable without exposing pending assets or a receipt', async () => {
    const f = await fixture(),
      operation = await f.inspect(f.base)
    f.failPreparation()
    await expect(f.publish(operation)).rejects.toBeInstanceOf(Error)
    expect(await f.getWorkflow(f.before.id)).toEqual(f.before)
    expect((await f.readData()).workspaceImportReceipts ?? []).toEqual([])
    expect(await f.visibleAssets()).toEqual([])
    await expect(f.cancel(operation)).resolves.toBeUndefined()
    expect((await f.store.workbench({ type: 'getOperation', input: { id: operation.id } }))?.state).toBe('cancelled')
    expect((await f.readData()).assetCache.items.some((asset) => asset.pendingProjectImportId === operation.id)).toBe(
      false,
    )
    expect(await f.visibleAssets()).toEqual([])
    expect(await f.getWorkflow(f.before.id)).toEqual(f.before)
  })

  it('keeps fixed old A through move, edge deletion, undo/redo and reopening the durable runtime', async () => {
    const f = await fixture(),
      merged = await f.merge(f.base)
    const edge = required(merged.workflow.edges[0]),
      target = required(merged.workflow.nodes.find((node) => node.id === edge.targetNodeId))
    const source = required(merged.workflow.nodes.find((node) => node.id === edge.sourceNodeId))
    expect(edge.binding?.mode).toBe('asset')
    if (edge.binding?.mode !== 'asset' || source.type !== 'image_asset')
      throw Error('Expected exact old-A asset binding.')
    expect(source.data.assetId).not.toBe(edge.binding.assetId)
    await f.command('review-move', [
      { type: 'move_nodes', positions: { [target.id]: { x: target.position.x + 24, y: target.position.y } } },
    ])
    await f.command('review-delete-edge', [{ type: 'disconnect_edges', edgeIds: [edge.id] }])
    const undo = await f.command('review-undo', [{ type: 'connect_edges', edges: [edge] }])
    expect(undo.workflow.edges).toEqual([edge])
    await f.command('review-redo', [{ type: 'disconnect_edges', edgeIds: [edge.id] }])
    await f.restart()
    expect((await f.getWorkflow(f.before.id)).edges).toEqual([])
    const restored = await f.command('review-undo-after-restart', [{ type: 'connect_edges', edges: [edge] }])
    expect(restored.workflow.edges).toEqual([edge])
    expect(restored.workflow.nodes.find((node) => node.id === target.id)?.position).toEqual({
      x: target.position.x + 24,
      y: target.position.y,
    })
    expect(restored.workflow.nodes.find((node) => node.id === source.id)?.data).toEqual(source.data)
  })

  it.each([
    { missing: false, mode: 'merge' as const },
    { missing: true, mode: 'merge' as const },
    { missing: false, mode: 'open' as const },
    { missing: true, mode: 'open' as const },
  ])('rejects another source owner before $mode publication, missing=$missing', async ({ missing, mode }) => {
    const f = await fixture()
    await expect(f[mode](wrongOwnerBundle(f, missing))).rejects.toMatchObject({
      code: 'project_reference_owner_mismatch',
    })
    expect(await f.getWorkflow(f.before.id)).toEqual(f.before)
    expect((await f.readData()).workspaceImportReceipts ?? []).toEqual([])
    expect((await f.readData()).workspaceItems).toHaveLength(1)
  })

  it('does not let a missing input admit healthy references to an unsupported bound model', async () => {
    const f = await fixture(imageCatalog),
      bundle = imageReferenceBundle(f, true)
    // Keep a separate healthy reference so ignoring the missing edge alone cannot
    // accidentally satisfy this regression.
    const replacement = required(bundle.materials.find((material) => material.id === 'material-B'))
    const withHealthy: PortableProjectBundle = {
      ...bundle,
      canvas: {
        ...bundle.canvas,
        nodes: [
          ...bundle.canvas.nodes,
          {
            id: 'healthy-source',
            type: 'image_asset',
            position: { x: 0, y: 400 },
            data: {
              assetId: 'healthy-image',
              assetUrl: portableAssetUrl('healthy-image'),
              name: 'Healthy input',
              status: 'Active',
              namespace: 'public',
            },
          },
        ],
        edges: [
          ...bundle.canvas.edges,
          {
            id: 'healthy-edge',
            sourceNodeId: 'healthy-source',
            sourceHandle: 'image',
            targetNodeId: required(bundle.canvas.edges[0]).targetNodeId,
            targetHandle: 'referenceImages',
            order: 1,
            binding: { mode: 'asset', sourceNodeId: 'healthy-source', assetId: 'healthy-image' },
          },
        ],
      },
      materials: [...bundle.materials, { ...replacement, id: 'healthy-image' }],
    }
    const outcome = await f.merge(withHealthy).then(
      (workflow) => ({ workflow }),
      (error) => ({ error }),
    )
    if ('error' in outcome) {
      expect(outcome.error).toBeInstanceOf(Error)
      expect(errorMessages(outcome.error)).toMatch(/support|reference.*count|consume references/i)
      expect(await f.getWorkflow(f.before.id)).toEqual(f.before)
    } else {
      const target = required(outcome.workflow.workflow.nodes.find((node) => node.type === 'image_generation'))
      if (target.type !== 'image_generation') throw Error('Expected editable image node.')
      expect(target.data.modelConfigId ?? '').toBe('')
    }
    expect(imageCatalog.defaults).toEqual({})
  })

  it('preserves an unbound standard model name when reexporting after restart', async () => {
    const f = await fixture()
    await f.merge(f.base)
    await f.restart()
    const exported = await f.reexport()
    expect(exported.bundle.manifest.runtimeBindingHints).toEqual([
      expect.objectContaining({
        mediaKind: 'video',
        modelLabel: 'Doubao-Seedance-2.5',
        requiredCapabilities: ['video-generation'],
      }),
    ])
    expect(exported.bundle.canvas.nodes.find((node) => node.type === 'video_generation')?.data).not.toHaveProperty(
      'modelConfigId',
      'review-image-model',
    )
  })
})

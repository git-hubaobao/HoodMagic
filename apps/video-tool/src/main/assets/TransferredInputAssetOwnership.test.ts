import { createHash } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import type { GenerationArtifact, GenerationExecutor, GenerationRun, JsonObject } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData, deleteWorkspaceItem } from '@hoodmagic/storage'
import { type AssetItem, createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMainVideoStaticAssetContentIdentityResolver } from '../bootstrap/MainWorkflowRuntimeDependencies'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { createAuthoritativeVideoReferenceResolver } from '../features/generation/video/authoritativeVideoReferenceResolver'
import {
  type PreparedVideoExecution,
  VideoGenerationRequestPreparer,
} from '../features/generation/video/VideoGenerationRequestPreparer'
import { VideoToolDataStore } from '../videoToolDataStore'
import { builtInModelPresets } from '../media/registry/builtInProviderPresets'
import { createLocalAssetUploadService } from './LocalAssetUploadService'

const electron = vi.hoisted(() => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('electron', () => ({ ipcMain: electron.ipcMain }))

import { registerAssetLibraryIpc } from './registerAssetLibraryIpc'

const temporary = resolve(process.cwd(), '../../tmp/chat-canvas-transfer/input-owner-tests')
const directories: string[] = []
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    const child = relative(temporary, directory)
    if (!child || child.startsWith('..')) throw new Error('Unsafe fixture cleanup')
    await rm(directory, { recursive: true, force: true })
  }
})

const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex')
const kinds = ['image', 'image', 'video', 'video', 'audio'] as const

async function fixture() {
  await mkdir(temporary, { recursive: true })
  const root = await mkdtemp(join(temporary, 'case-'))
  directories.push(root)
  const local = join(root, 'local-assets')
  const target = 'canvas-target'
  const ownerRoot = join(local, 'chat-result-inputs', hash(target).slice(0, 32))
  await mkdir(ownerRoot, { recursive: true })
  const store = new VideoToolDataStore(join(root, 'data.json'))
  const sources: AssetItem[] = [],
    aliases: AssetItem[] = []
  const now = '2026-10-05T08:00:00.000Z'
  for (const [index, kind] of kinds.entries()) {
    const extension = kind === 'image' ? 'png' : kind === 'video' ? 'mp4' : 'wav'
    const bytes = Buffer.from(`controlled-${kind}-original-${index}`)
    const digest = hash(bytes),
      sourceId = `source-${index}`,
      aliasId = `target-${index}`
    const source: AssetItem = {
      id: sourceId,
      name: `${kind}-${index}`,
      assetType: kind === 'image' ? 'Image' : kind === 'video' ? 'Video' : 'Audio',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      contentHash: digest,
      mimeType: kind === 'audio' ? 'audio/wav' : `${kind}/${extension}`,
      sizeBytes: bytes.length,
      // This ownership fixture supplies the already measured facts at the
      // asset-record boundary; media decoding has separate tests. The original
      // bytes below remain the exact bytes hashed, copied, deleted and reused.
      videoInputMediaFacts: kind === 'image'
        ? { mimeType: 'image/png', sizeBytes: bytes.length, width: 768, height: 768 }
        : kind === 'video'
          ? { mimeType: 'video/mp4', sizeBytes: bytes.length, width: 768, height: 768, durationSeconds: 5, framesPerSecond: 24, codec: 'avc1' }
          : { mimeType: 'audio/wav', sizeBytes: bytes.length, durationSeconds: 5 },
      localFilePath: join(local, `${sourceId}.${extension}`),
      assetUrl: `hoodmagic-media://artifact/${sourceId}`,
    }
    const alias = {
      ...source,
      id: aliasId,
      localFilePath: join(ownerRoot, `${aliasId}.${extension}`),
      assetUrl: `hoodmagic-${kind === 'image' ? 'image' : 'media'}://workbench/${digest}.${extension}`,
      localAssetOwner: {
        kind: 'canvas_input' as const,
        workspaceItemId: target,
        operationId: 'transfer-A',
        dependencyKey: `${kind}:${index}`,
      },
    }
    await writeFile(source.localFilePath!, bytes)
    await writeFile(alias.localFilePath!, bytes)
    sources.push(source)
    aliases.push(alias)
  }
  const ordinaryDuplicate = {
    ...sources[0]!,
    id: 'chat-input-ordinary-duplicate',
    localFilePath: join(local, 'ordinary-duplicate.png'),
  }
  await writeFile(ordinaryDuplicate.localFilePath, await readFile(sources[0]!.localFilePath!))
  const data = createDefaultVideoToolData()
  data.workspaceItems = [
    {
      id: 'source-chat',
      kind: 'chat',
      title: 'Source',
      taskIds: ['source-task'],
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: target,
      kind: 'canvas',
      title: 'Target',
      workflowOwnerId: target,
      sortOrder: 1,
      createdAt: now,
      updatedAt: now,
    },
  ]
  data.tasks = [
    {
      id: 'source-task',
      conversationId: 'source-chat',
      origin: { kind: 'quick_generate' },
      provider: 'volcengine',
      model: 'test-model',
      status: 'succeeded',
      createdAt: now,
      updatedAt: now,
    },
  ]
  data.assetCache.items = [...sources, ordinaryDuplicate, ...aliases]
  await writeFile(store.dataPath, JSON.stringify(data))
  const localAssets = createLocalAssetUploadService({
    dataStore: store,
    readData: () => store.readStrict(),
    localAssetResultsDir: local,
    dialog: { showOpenDialog: vi.fn() },
    objectStorageService: {},
  } as unknown as Parameters<typeof createLocalAssetUploadService>[0])
  electron.ipcMain.handle.mockClear()
  registerAssetLibraryIpc({
    dataStore: store,
    readData: () => store.readStrict(),
    localAssetResultsDir: local,
    localAssets,
    imageReferenceStagingService: {},
  } as unknown as Parameters<typeof registerAssetLibraryIpc>[0])
  const remove = electron.ipcMain.handle.mock.calls.find(([channel]) => channel === 'video-tool:delete-asset')?.[1] as
    | ((event: unknown, id: string) => Promise<void>)
    | undefined
  if (!remove) throw new Error('Production asset delete handler missing')
  return { root, local, target, store, localAssets, sources, aliases, remove, ordinaryDuplicate }
}

describe('transferred input owner deletion boundaries', () => {
  it('cleans the real source conversation/assets without deleting five independently owned native input aliases; reopens and resolves their actual bytes', async () => {
    const f = await fixture()
    await f.store.transact((data) => deleteWorkspaceItem(data, 'source-chat'))
    for (const asset of f.sources) await f.remove({}, asset.id)
    const restarted = new VideoToolDataStore(f.store.dataPath)
    const data = await restarted.readStrict()
    expect(data.workspaceItems.some((item) => item.id === 'source-chat')).toBe(false)
    expect(data.tasks).toEqual([])
    expect(data.assetCache.items.map((item) => item.id)).toEqual(f.aliases.map((item) => item.id))
    expect(data.assetCache.items).toEqual(f.aliases)
    await vi.waitFor(async () => {
      for (const asset of [...f.sources, f.ordinaryDuplicate])
        await expect(access(asset.localFilePath!)).rejects.toThrow()
    })
    const promoted: string[] = []
    const resolver = createAuthoritativeVideoReferenceResolver({
      queries: { getRun: vi.fn(), getArtifacts: vi.fn() },
      readAsset: async (id) => (await restarted.readStrict()).assetCache.items.find((item) => item.id === id),
      promoteLocalAsset: async ({ asset, expectedContentIdentity }) => {
        const bytes = await readFile(asset.localFilePath!)
        expect(expectedContentIdentity).toBe(`sha256:${hash(bytes)}`)
        expect(bytes.length).toBe(asset.sizeBytes)
        promoted.push(asset.id)
        return `https://storage.example.test/retained/${basename(asset.localFilePath!)}`
      },
      resolvePublicAsset: vi.fn(),
      promoteGenerationArtifact: vi.fn(),
    })
    for (const [index, asset] of f.aliases.entries()) {
      const mediaKind = kinds[index]!
      await expect(
        resolver.resolve({
          workflowId: 'target-workflow',
          providerId: 'provider',
          modelConfigId: 'model',
          reference: {
            kind: 'asset',
            origin: 'uploaded_asset',
            assetId: asset.id,
            contentHash: asset.contentHash!,
            contentIdentity: `sha256:${asset.contentHash}`,
            mediaKind,
            role:
              mediaKind === 'image' ? 'reference_image' : mediaKind === 'video' ? 'reference_video' : 'reference_audio',
            order: index,
          },
        }),
      ).resolves.toMatchObject({ assetId: asset.id, availability: 'available' })
      expect(f.localAssets.toRendererAsset(asset)).not.toHaveProperty('localAssetOwner')
    }
    expect(promoted).toEqual(f.aliases.map((item) => item.id))

    // Real graph compilation -> real request preparer/resolver -> simulated
    // supplier execution -> SQLite V2/selection. Never register a fake success
    // directly or reinterpret the failed packaged run as passing.
    const now = '2026-10-05T08:00:00.000Z'
    const model = 'doubao-seedance-2-0-260128'
    const preset = builtInModelPresets().find(p => p.providerDefinitionId === 'volcengine' && p.upstreamModel === model)!
    const base = createPrimaryWorkflow(f.target, now)
    const template = base.nodes.find((node) => node.type === 'video_generation')
    if (!template || template.type !== 'video_generation') throw new Error('Video node template missing')
    const workflow: WorkflowDocument = {
      ...base,
      revision: 1,
      edges: [],
      nodes: [
        {
          ...template,
          id: 'retained-video',
          data: {
            ...template.data,
            prompt: 'Use the exact retained five inputs',
            provider: 'volcengine',
            model,
            modelConfigId: 'configured-video',
            generationMode: 'reference',
            duration: 5,
            resolution: '720p',
            ratio: '16:9',
            operationReferenceAssets: f.aliases.map((asset, index) => ({
              assetId: asset.id,
              assetUrl: asset.assetUrl,
              name: asset.name,
              status: asset.status,
              namespace: 'hoodmagic' as const,
              mediaType: asset.assetType,
              order: index,
              role:
                kinds[index] === 'image'
                  ? ('reference_image' as const)
                  : kinds[index] === 'video'
                    ? ('reference_video' as const)
                    : ('reference_audio' as const),
            })),
          },
        },
      ],
    }
    const database = new SqliteGenerationRepository(join(f.root, 'generation.sqlite'))
    const host = new GenerationRuntimeHost({
      dataDirectory: f.root,
      store: database,
      getRuntimeCatalog: async () => ({
        version: 5,
        providerProfiles: [{ id: 'volcengine', name: 'Test Ark', providerDefinitionId: 'volcengine', enabled: true }],
        providerConnections: [{
          id: 'test-connection', providerProfileId: 'volcengine', slotId: 'generation', enabled: true,
          endpoint: { status: 'configured' }, credential: { fields: [], complete: true, usable: true },
          configurationStatus: { state: 'complete' },
        }],
        mediaModelConfigs: [{
          id: 'configured-video', providerConnectionId: 'test-connection', mediaKind: 'video',
          upstreamModel: model, label: model, adapterId: preset.adapterId, contractVersion: 1,
          capabilitySchemaId: preset.capabilitySchemaId, capabilityValues: preset.capabilityValues,
          enabled: true, buildStatus: { state: 'supported' }, configurationStatus: { state: 'complete' },
          connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' }, runtimeReadiness: { state: 'ready' },
        }],
        defaults: {}, retiredModelBindings: [],
      }),
      getWorkflow: async () => workflow,
      resolveVideoStaticAssetContentIdentity: createMainVideoStaticAssetContentIdentityResolver(() =>
        restarted.readStrict(),
      ),
    })
    try {
      const original = Buffer.from('controlled selected V1 original')
      const originalHash = hash(original)
      const v1 = await host.registerTransferredResult({
        commandId: 'register-target-v1',
        workflowId: workflow.id,
        nodeId: 'retained-video',
        mediaKind: 'video',
        expectedWorkflowRevision: workflow.revision,
        sourceCreatedAt: now,
        sourceIdentity: { kind: 'video_task', taskId: 'deleted-source-task' },
        inputSnapshot: { prompt: 'Accepted source' },
        configurationSnapshot: {},
        artifact: {
          role: 'video',
          locator: {
            kind: 'controlled_local',
            url: `hoodmagic-media://workbench/${originalHash}.mp4`,
          },
          contentIdentity: `sha256:${originalHash}`,
          metadata: {
            contentId: `${originalHash}.mp4`,
            sha256: originalHash,
            mimeType: 'video/mp4',
            sizeBytes: original.length,
          },
        },
      })
      const preparer = new VideoGenerationRequestPreparer({
        references: resolver,
        resolveMediaModel: vi.fn(),
        getMediaProviderCredential: vi.fn(),
        resolveRuntimeBinding: async () => ({
          modelConfigId: 'configured-video',
          providerProfileId: 'volcengine',
          providerDefinitionId: 'volcengine',
          providerConnectionId: 'test-connection',
          adapterId: 'volcengine.seedance',
          contractVersion: 1,
          mediaKind: 'video',
          upstreamModel: model,
          endpointSchemaId: 'endpoint.volcengine-ark.v1',
          endpointConfig: { region: 'cn-beijing' },
          credentials: { apiKey: 'local-simulation-only' },
          capabilitySchemaId: 'capability.volcengine.seedance.v1',
          capabilityValues: preset.capabilityValues,
        }),
      })
      const generated = Buffer.from('simulated Canvas V2 output'),
        generatedHash = hash(generated)
      const generatedPath = join(f.root, 'generated-results', 'video', 'owner-v2.mp4')
      const artifact = (run: GenerationRun): GenerationArtifact => ({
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
        contentIdentity: `sha256:${generatedHash}`,
        metadata: { mimeType: 'video/mp4', sha256: generatedHash, sizeBytes: generated.length },
        createdAt: now,
      })
      const submit = vi.fn(async (prepared: PreparedVideoExecution, context: { run: GenerationRun }) => {
        expect(prepared.request.content).toHaveLength(6)
        expect(JSON.stringify(prepared.request.content)).not.toContain('source-')
        await mkdir(join(f.root, 'generated-results', 'video'), { recursive: true })
        await writeFile(generatedPath, generated)
        return { disposition: 'completed' as const, artifacts: [artifact(context.run)] }
      })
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
        submit,
        materialize: async (run) => [artifact(run)],
        reconcile: async () => ({ status: 'unknown' }),
        cancel: async () => ({ disposition: 'cancelled' }),
      }
      host.registerExecutor(executor)
      const accepted = await host.startMainAuthoredVideo({
        commandId: 'canvas-v2-after-real-source-cleanup',
        workflowId: workflow.id,
        nodeId: 'retained-video',
        expectedNodeRevision: workflow.revision,
      })
      await host.waitForIdle()
      const v2 = await host.queries.requireRun(accepted.id)
      expect(v2.error).toBeUndefined()
      expect(v2).toMatchObject({
        status: 'succeeded',
        purpose: 'generation',
        submissionSequence: 1,
        inputSnapshot: {
          references: expect.arrayContaining(f.aliases.map((asset) => expect.objectContaining({ assetId: asset.id }))),
        } as unknown as JsonObject,
      })
      expect(submit).toHaveBeenCalledOnce()
      expect((await host.queries.listNodeRuns(workflow.id, 'retained-video')).items).toHaveLength(2)
      expect((await host.queries.getSelection(workflow.id, 'retained-video'))?.runId).toBe(accepted.id)
      const selection = await host.queries.getSelection(workflow.id, 'retained-video')
      await host.pinArtifact({
        type: 'pin_generation_artifact',
        commandId: 'pin-original-after-cleanup',
        workflowId: workflow.id,
        nodeId: 'retained-video',
        runId: v1.runId,
        artifactId: v1.artifactId,
        expectedSelectionRevision: selection!.revision,
      })
      expect(await readFile(generatedPath)).toEqual(generated)
      expect((await host.queries.getSelection(workflow.id, 'retained-video'))?.artifactId).toBe(v1.artifactId)
    } finally {
      await host.dispose()
    }
  })

  it('deletes one retained owner without cascading to an equal-byte source or a different target input', async () => {
    const f = await fixture()
    const secondOwner = {
      ...f.aliases[0]!,
      id: 'second-owner',
      localAssetOwner: {
        kind: 'canvas_input' as const,
        workspaceItemId: 'another-canvas',
        operationId: 'transfer-B',
        dependencyKey: 'image:0',
      },
    }
    await f.store.transact((data) => ({
      ...data,
      assetCache: { ...data.assetCache, items: [...data.assetCache.items, secondOwner] },
    }))
    await f.remove({}, f.aliases[0]!.id)
    const ids = (await f.store.readStrict()).assetCache.items.map((asset) => asset.id)
    expect(ids).toContain(f.sources[0]!.id)
    expect(ids).toContain(secondOwner.id)
    expect(ids).not.toContain(f.aliases[0]!.id)
  })

  it('admits verified input owners without content deduplication, replays exactly, and rejects changed owner/original/path', async () => {
    const f = await fixture()
    await f.store.transact((data) => ({ ...data, assetCache: { ...data.assetCache, items: [...f.sources] } }))
    for (const alias of f.aliases) {
      const owner = alias.localAssetOwner!
      const unowned = { ...alias }
      delete unowned.localAssetOwner
      await expect(f.localAssets.registerImportedOwner(unowned, owner)).resolves.toEqual(alias)
      await expect(f.localAssets.registerImportedOwner(unowned, owner)).resolves.toEqual(alias)
      expect(f.localAssets.toRendererAsset(alias)).not.toHaveProperty('localAssetOwner')
    }
    expect((await f.store.readStrict()).assetCache.items.map((asset) => asset.id)).toEqual(
      [...f.sources, ...f.aliases].map((asset) => asset.id),
    )
    const alias = f.aliases[0]!
    await expect(
      f.localAssets.registerImportedOwner(alias, { ...alias.localAssetOwner!, dependencyKey: 'changed-input' }),
    ).rejects.toThrow('imported_asset_identity_conflict')
    await expect(
      f.localAssets.registerImportedOwner(alias, { ...alias.localAssetOwner!, workspaceItemId: 'outside-owner' }),
    ).rejects.toThrow('invalid_imported_asset_owner')
    await expect(
      f.localAssets.registerImportedOwner(
        { ...alias, localFilePath: f.sources[0]!.localFilePath! },
        alias.localAssetOwner!,
      ),
    ).rejects.toThrow('invalid_imported_asset_owner')
    await writeFile(alias.localFilePath!, Buffer.from('bad original'))
    await expect(f.localAssets.registerImportedOwner(alias, alias.localAssetOwner!)).rejects.toThrow(
      'invalid_imported_asset_original',
    )
  })

  it('protects pre-metadata aliases only through matching Main controlled root, filename and managed content identity', async () => {
    const f = await fixture()
    await f.store.transact((data) => ({
      ...data,
      assetCache: {
        ...data.assetCache,
        items: data.assetCache.items.map((asset) => {
          const { localAssetOwner: _owner, ...unowned } = asset
          return unowned
        }),
      },
    }))
    for (const asset of f.sources) await f.remove({}, asset.id)
    expect((await f.store.readStrict()).assetCache.items.map((asset) => asset.id)).toEqual(
      f.aliases.map((asset) => asset.id),
    )
  })

  it('keeps the existing exact deletion semantics for public-url assets with equal hashes', async () => {
    const f = await fixture()
    const first: AssetItem = {
      ...f.sources[0]!,
      id: 'public-a',
      libraryKind: 'public_url',
      sourceType: 'remote',
      assetUrl: 'https://storage.example.test/a.png',
    }
    const second: AssetItem = { ...first, id: 'public-b', assetUrl: 'https://storage.example.test/b.png' }
    await f.store.transact((data) => ({ ...data, assetCache: { ...data.assetCache, items: [first, second] } }))
    await f.remove({}, first.id)
    expect((await f.store.readStrict()).assetCache.items).toEqual([second])
  })
})

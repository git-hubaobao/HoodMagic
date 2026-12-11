import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage'
import { type AssetItem, createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it } from 'vitest'
import type { ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchSourceProjection } from '../WorkbenchStoreContracts'
import { ManagedContentStore, managedContentUrl } from './ManagedContentStore'
import { WorkbenchLibrarySources } from './WorkbenchLibrarySources'

const cleanups: (() => Promise<void>)[] = []
const now = '2026-10-05T09:00:00.000Z'
const local = { kind: 'local' as const }

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function fixture() {
  const temporaryRoot = resolve(process.cwd(), '..', '..', 'tmp')
  await mkdir(temporaryRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'library-canvas-inputs-'))
  cleanups.push(() => rm(directory, { recursive: true, force: true }))
  const databasePath = join(directory, 'generation-runtime.sqlite')
  const data = createDefaultVideoToolData()
  const workflow: WorkflowDocument = {
    ...createPrimaryWorkflow('library-canvas-inputs'),
    nodes: Array.from({ length: 3 }, (_, index) => ({
      id: `audio-${index}`,
      type: 'audio_generation',
      position: { x: index * 100, y: 0 },
      data: { label: `Transferred audio ${index}`, prompt: 'Historical recipe', providerId: '', model: '' },
    })),
    edges: [],
  }
  const open = () => {
    const store = new SqliteGenerationRepository(databasePath, { now: () => now })
    const host = new GenerationRuntimeHost({
      dataDirectory: directory,
      store,
      getWorkflow: async () => workflow,
      now: () => now,
    })
    cleanups.push(async () => {
      await host.dispose()
    })
    const managed = new ManagedContentStore(directory, store)
    const sources = new WorkbenchLibrarySources({
      dataDirectory: directory,
      store,
      managed,
      readData: async () => data,
      listCloudConnections: async () => [],
      listControlledArtifacts: async () => [...(await store.listControlledArtifacts())],
      getTextItem: async (id) => data.textLibraryItems?.find((item) => item.id === id),
    })
    return { store, host, managed, sources }
  }
  const runtime = open()
  // A real, complete PCM WAV original shared by separate owners, not a URL-only fixture.
  const wav = Buffer.alloc(60)
  wav.write('RIFF', 0)
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(8000, 24)
  wav.writeUInt32LE(16000, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  const original = join(directory, 'original.wav')
  await writeFile(original, wav)
  const { content } = await runtime.managed.importFile(original)
  const url = managedContentUrl(content.id)
  const aliases: AssetItem[] = []
  for (let index = 0; index < 3; index += 1) {
    const id = `owned-native-dependency-${index}`
    const localFilePath = join(directory, 'local-assets', 'chat-result-inputs', `target-${index}`, `${id}.wav`)
    await mkdir(join(localFilePath, '..'), { recursive: true })
    await copyFile(original, localFilePath)
    aliases.push({
      id,
      name: `Internal input ${index}`,
      assetType: 'Audio',
      status: 'Active',
      sourceType: 'local_file',
      libraryKind: 'local',
      localFilePath,
      url,
      assetUrl: url,
      mimeType: content.mimeType,
      sizeBytes: content.sizeBytes,
      contentHash: content.sha256,
      createdAt: now,
      localAssetOwner: {
        kind: 'canvas_input',
        workspaceItemId: workflow.projectId,
        operationId: `chat-result-transfer:operation-${index}`,
        dependencyKey: 'video:reference:4',
      },
    })
    await runtime.host.registerTransferredResult({
      commandId: `transfer-audio-${index}`,
      workflowId: workflow.id,
      nodeId: `audio-${index}`,
      mediaKind: 'audio',
      inputSnapshot: { prompt: 'Historical recipe', inputs: [] },
      configurationSnapshot: {},
      sourceCreatedAt: now,
      sourceIdentity: { kind: 'generation_artifact', artifactId: 'source-audio', runId: 'source-run' },
      artifact: {
        role: 'audio_output',
        locator: { kind: 'controlled_local', url },
        contentIdentity: `sha256:${content.sha256}`,
        metadata: {
          contentId: content.id,
          mimeType: content.mimeType,
          sizeBytes: content.sizeBytes,
          sha256: content.sha256,
        },
      },
    })
  }
  data.assetCache.items = [...aliases]
  await runtime.store.workbench({
    type: 'retainContentRoot',
    input: {
      ownerKind: 'project',
      ownerId: workflow.projectId,
      referenceId: 'retained-native-input',
      contentId: content.id,
    },
  })
  const ordinaryAsset = (id: string): AssetItem => {
    const { localAssetOwner: _owner, ...asset } = aliases[0]!
    return { ...asset, id, name: id }
  }
  const legacyProjection = (asset: AssetItem): WorkbenchSourceProjection => ({
    source: { kind: 'legacy_asset', assetId: asset.id },
    contentKind: 'audio',
    title: asset.name,
    createdAt: now,
    metadata: { availability: 'available', previewUrl: url, mimeType: content.mimeType },
    placements: [{ scope: local }],
  })
  return { ...runtime, open, workflow, data, aliases, content, wav, ordinaryAsset, legacyProjection }
}

async function preparePortableImport(snapshotCount = 1) {
  const f = await fixture()
  const operationId = 'portable-native-import'
  const workflow: WorkflowDocument = {
    ...f.workflow,
    nodes: [
      ...f.workflow.nodes,
      {
        id: 'portable-audio',
        type: 'audio_generation',
        position: { x: 400, y: 0 },
        data: { label: 'Prepared portable audio', prompt: 'Imported recipe', providerId: '', model: '' },
      },
    ],
  }
  const snapshots: ImportedResultSnapshot[] = Array.from({ length: snapshotCount }, (_, index) => {
    const suffix = String(index).padStart(3, '0')
    return {
      id: `portable-snapshot-${suffix}`,
      workflowId: workflow.id,
      workspaceItemId: workflow.projectId,
      sourceNodeId: 'portable-audio',
      mediaKind: 'audio',
      name: `Portable version ${suffix}`,
      outputs: [
        {
          id: `portable-output-${suffix}`,
          index: 0,
          role: 'audio_output',
          mediaKind: 'audio',
          name: 'Historical audio',
          content: {
            kind: 'managed',
            contentId: f.content.id,
            sha256: f.content.sha256,
            mimeType: f.content.mimeType,
            sizeBytes: f.content.sizeBytes,
          },
        },
      ],
      selectedOutputId: `portable-output-${suffix}`,
      sourceSummary: { label: 'Imported Canvas', createdAt: now },
      createdAt: now,
    }
  })
  await f.store.workbench({
    type: 'beginOperation',
    input: {
      id: operationId,
      kind: 'project_import',
      fingerprint: workbenchFingerprint(operationId),
      state: 'prepared',
      privateData: {
        destination: {
          kind: 'current_canvas',
          workflowId: workflow.id,
          workspaceItemId: workflow.projectId,
          expectedRevision: workflow.revision,
        },
      },
      publicResult: {},
    },
  })
  for (let index = 0; index < snapshots.length; index += 50) {
    await f.store.workbench({
      type: 'putImportedSnapshots',
      input: { operationId, snapshots: snapshots.slice(index, index + 50) },
    })
  }
  const snapshot = snapshots[snapshots.length - 1]
  if (!snapshot) throw new Error('Expected a prepared portable snapshot.')
  await f.host.registerPortableTransferredHistory({
    commandId: 'restore-prepared-portable-history',
    workflow,
    results: [snapshot],
    histories: [
      {
        nodeId: snapshot.sourceNodeId,
        versions: [
          {
            snapshotId: snapshot.id,
            submissionSequence: 0,
            originalPurpose: 'generation',
            inputSnapshot: { prompt: 'Imported recipe', inputs: [] },
            configurationSnapshot: {},
            outputMetadata: {},
          },
        ],
      },
    ],
  })
  const artifact = (await f.store.listControlledArtifacts()).find(
    (item) => item.metadata.portableOutputId === snapshot.selectedOutputId,
  )
  if (!artifact) throw new Error('Expected the real portable native artifact.')
  expect(artifact).toMatchObject({ origin: 'transferred_generation', locator: { kind: 'controlled_local' } })
  const updateState = async (state: string) => {
    const operation = await f.store.workbench({ type: 'getOperation', input: { id: operationId } })
    if (!operation) throw new Error('Expected the portable import operation.')
    return f.store.workbench({
      type: 'updateOperation',
      input: {
        id: operationId,
        expectedRevision: operation.revision,
        state,
        privateData: operation.privateData,
        publicResult: operation.publicResult,
      },
    })
  }
  const publish = async () => {
    const publishing = await updateState('publishing')
    return f.store.workbench({
      type: 'commitImportedPublication',
      input: {
        operationId,
        expectedRevision: publishing.revision,
        publicResult: { workflowId: workflow.id, workspaceItemId: workflow.projectId },
      },
    })
  }
  return { ...f, operationId, snapshots, artifact, updateState, publish }
}

describe('library source classification of retained native Canvas dependencies', () => {
  it('keeps same-byte internal aliases out of the library without losing real transferred V1s, roots or restart state', async () => {
    const f = await fixture()
    const before = await f.store.readAtomicProjection(f.workflow.id)
    const roots = await f.store.workbench({ type: 'listManagedRoots', input: {} })
    const assets = structuredClone(f.data.assetCache.items)
    await expect(f.sources.sync(true)).resolves.toBeUndefined()
    expect((await f.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(3)
    for (const alias of f.aliases) {
      expect(
        await f.store.workbench({ type: 'findSource', input: { source: { kind: 'legacy_asset', assetId: alias.id } } }),
      ).toBeUndefined()
      expect(await readFile(alias.localFilePath!)).toEqual(f.wav)
    }
    for (const artifact of before.artifacts) {
      if (artifact.locator.kind !== 'controlled_local')
        throw new Error('Expected a controlled transferred V1 original.')
      expect(
        await f.store.workbench({
          type: 'findSource',
          input: { source: { kind: 'generation_artifact', artifactId: artifact.id } },
        }),
      ).toMatchObject({ entry: { contentKind: 'audio', previewUrl: artifact.locator.url } })
    }
    expect(before.runs).toHaveLength(3)
    expect(before.runs.every((run) => run.purpose === 'result_transfer' && run.status === 'succeeded')).toBe(true)
    expect(before.artifacts.every((artifact) => artifact.origin === 'transferred_generation')).toBe(true)
    expect(before.selections).toHaveLength(3)
    expect(await f.store.readAtomicProjection(f.workflow.id)).toEqual(before)
    expect(await f.store.workbench({ type: 'listManagedRoots', input: {} })).toEqual(roots)
    expect(f.data.assetCache.items).toEqual(assets)
    await f.host.dispose()
    const reopened = f.open()
    await expect(reopened.sources.sync(true)).resolves.toBeUndefined()
    await expect(reopened.sources.sync(true)).resolves.toBeUndefined()
    expect((await reopened.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(3)
    expect(await reopened.store.readAtomicProjection(f.workflow.id)).toEqual(before)
    expect(await reopened.store.workbench({ type: 'listManagedRoots', input: {} })).toEqual(roots)
    expect((await reopened.managed.resolve(f.content.id)).content).toEqual(f.content)
  })

  it('does not delete, merge or rewrite previously projected internal entries or user placement state', async () => {
    const f = await fixture()
    const leaked = await f.store.workbench({
      type: 'syncSources',
      input: { sources: f.aliases.map(f.legacyProjection) },
    })
    const first = leaked[0]!
    await f.store.workbench({
      type: 'mutate',
      input: {
        type: 'rename_entry',
        operationId: 'customize-previous-entry',
        entryId: first.entry.id,
        expectedRevision: first.entry.revision,
        title: 'Keep my custom entry',
      },
    })
    await f.store.workbench({
      type: 'mutate',
      input: {
        type: 'trash_placements',
        operationId: 'trash-previous-entry',
        placementIds: [first.placements[0]!.id],
        expectedRevisions: [first.placements[0]!.revision],
      },
    })
    const snapshots = await Promise.all(
      leaked.map((item) => f.store.workbench({ type: 'getEntry', input: { entryId: item.entry.id } })),
    )
    const history = await f.store.readAtomicProjection(f.workflow.id)
    const roots = await f.store.workbench({ type: 'listManagedRoots', input: {} })
    await expect(f.sources.sync(true)).resolves.toBeUndefined()
    for (const [index, item] of leaked.entries()) {
      expect(await f.store.workbench({ type: 'getEntry', input: { entryId: item.entry.id } })).toEqual(snapshots[index])
    }
    expect((await f.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(5)
    expect((await f.store.workbench({ type: 'list', input: { scope: local, trash: true } })).total).toBe(1)
    expect(await f.store.readAtomicProjection(f.workflow.id)).toEqual(history)
    expect(await f.store.workbench({ type: 'listManagedRoots', input: {} })).toEqual(roots)
  })

  it('classifies by Main ownership, not an asset ID prefix, equal hash or managed preview URL', async () => {
    const f = await fixture()
    const ordinary = f.ordinaryAsset('chat-input-ordinary-upload')
    f.data.assetCache.items.push(ordinary)
    await expect(f.sources.sync(true)).resolves.toBeUndefined()
    const entry = await f.store.workbench({
      type: 'findSource',
      input: { source: { kind: 'legacy_asset', assetId: ordinary.id } },
    })
    expect(entry).toMatchObject({ entry: { source: { kind: 'legacy_asset', assetId: ordinary.id } } })
    const history = await f.store.readAtomicProjection(f.workflow.id)
    for (const artifact of history.artifacts) {
      expect(
        await f.store.workbench({
          type: 'findSource',
          input: { source: { kind: 'generation_artifact', artifactId: artifact.id } },
        }),
      ).toMatchObject({ entry: { id: entry!.entry.id } })
    }
    expect((await f.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(1)
    for (const alias of f.aliases) {
      expect(
        await f.store.workbench({ type: 'findSource', input: { source: { kind: 'legacy_asset', assetId: alias.id } } }),
      ).toBeUndefined()
    }
  })

  it('still rejects genuine ordinary-library alias conflicts and rolls back the batch without weakening the guard', async () => {
    const f = await fixture()
    f.data.assetCache.items = [f.ordinaryAsset('ordinary-A'), f.ordinaryAsset('ordinary-B')]
    const history = await f.store.readAtomicProjection(f.workflow.id)
    const roots = await f.store.workbench({ type: 'listManagedRoots', input: {} })
    await expect(f.sources.sync(true)).rejects.toMatchObject({ code: 'source_alias_conflict' })
    expect((await f.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(0)
    expect(await f.store.readAtomicProjection(f.workflow.id)).toEqual(history)
    expect(await f.store.workbench({ type: 'listManagedRoots', input: {} })).toEqual(roots)
  })
})

describe('library visibility of prepared portable native artifacts', () => {
  it.each(['prepared', 'cancelled', 'published'] as const)(
    'keeps %s portable history out of the library while preserving Chat V1s, originals and registry on restart',
    async (state) => {
      const f = await preparePortableImport()
      if (state === 'cancelled') {
        await f.store.workbench({ type: 'discardPreparedImportedSnapshots', input: { operationId: f.operationId } })
        await f.updateState('cancelled')
      } else if (state === 'published') {
        await f.publish()
      }
      expect((await f.store.workbench({ type: 'listImportedSnapshots', input: {} })).items).toEqual([])
      const history = await f.store.readAtomicProjection(f.workflow.id)
      const artifacts = await f.store.listControlledArtifacts()
      const roots = await f.store.workbench({ type: 'listManagedRoots', input: {} })
      expect(artifacts).toHaveLength(4)
      expect(artifacts).toContainEqual(f.artifact)
      await f.sources.sync(true)
      expect(
        await f.store.workbench({
          type: 'findSource',
          input: { source: { kind: 'generation_artifact', artifactId: f.artifact.id } },
        }),
      ).toBeUndefined()
      expect((await f.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(3)
      for (const artifact of artifacts.filter((item) => item.id !== f.artifact.id)) {
        expect(artifact.metadata).not.toHaveProperty('portableOutputId')
        expect(
          await f.store.workbench({
            type: 'findSource',
            input: { source: { kind: 'generation_artifact', artifactId: artifact.id } },
          }),
        ).toMatchObject({ entry: { contentKind: 'audio' } })
      }
      expect(await f.store.readAtomicProjection(f.workflow.id)).toEqual(history)
      expect(await f.store.listControlledArtifacts()).toEqual(artifacts)
      expect(await f.store.workbench({ type: 'listManagedRoots', input: {} })).toEqual(roots)
      await f.host.dispose()
      const reopened = f.open()
      await reopened.sources.sync(true)
      expect((await reopened.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(3)
      expect(await reopened.store.readAtomicProjection(f.workflow.id)).toEqual(history)
      expect(await reopened.store.listControlledArtifacts()).toEqual(artifacts)
      expect(await reopened.store.workbench({ type: 'listManagedRoots', input: {} })).toEqual(roots)
      expect(await readFile((await reopened.managed.resolve(f.content.id)).filePath)).toEqual(f.wav)
    },
  )

  it('projects indexed portable outputs beyond the first snapshot page without coalescing same-byte Chat V1s', async () => {
    const f = await preparePortableImport(101)
    const history = await f.store.readAtomicProjection(f.workflow.id)
    await f.sources.sync(true)
    expect((await f.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(3)
    await f.publish()
    await f.sources.sync(true)
    expect((await f.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(3)
    await f.updateState('indexed')
    const firstPage = await f.store.workbench({ type: 'listImportedSnapshots', input: {} })
    expect(firstPage.items).toHaveLength(100)
    expect(firstPage.nextCursor).toBeDefined()
    expect(firstPage.items.some((snapshot) => snapshot.selectedOutputId === f.artifact.metadata.portableOutputId)).toBe(
      false,
    )
    await f.sources.sync(true)
    expect(
      await f.store.workbench({
        type: 'findSource',
        input: { source: { kind: 'generation_artifact', artifactId: f.artifact.id } },
      }),
    ).toMatchObject({ entry: { contentKind: 'audio', previewUrl: managedContentUrl(f.content.id) } })
    expect((await f.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(4)
    await f.sources.sync(true)
    expect((await f.store.workbench({ type: 'list', input: { scope: local } })).total).toBe(4)
    expect(await f.store.readAtomicProjection(f.workflow.id)).toEqual(history)
  })
})

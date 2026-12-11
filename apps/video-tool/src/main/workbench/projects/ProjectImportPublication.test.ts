import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VideoToolData } from '@hoodmagic/storage'
import { encodeWorkflowAssetMention, parseWorkflowPromptMentions, type WorkflowDocument } from '@hoodmagic/video-core'
import { createCanvasTemplateBlueprint } from '../templates/CanvasTemplateBlueprint'
import { allocateProjectIdentities, remapPortableProject } from './PortableProjectIdentityMap'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { ManagedContentStore } from '../library/ManagedContentStore'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { assemblePortableProject } from './PortableProjectAssembly'
import { portableProjectTestFixture } from './PortableProjectTestFixture'
import { writeProjectContainer } from './ProjectContainerWriter'
import { stageProjectContainer } from './ProjectContainerReader'
import { validateStagedPortableProject } from './PortableProjectValidation'
import { ProjectImportPublication, projectTransferRoot, type ProjectImportIntent } from './ProjectImportPublication'
import { ProjectPortableInputs } from './ProjectPortableInputs'
import { ProjectTransferService } from './ProjectTransferService'
import { CanvasProjectExport } from './CanvasProjectExport'
import { ImportedCanvasResultService } from './ImportedCanvasResultService'
import { CanvasProjectCollector } from './CanvasProjectCollector'
import { createWorkbenchContentHandler } from '../library/WorkbenchContentProtocol'
import { WorkbenchLibrarySources } from '../library/WorkbenchLibrarySources'
import { collapseEquivalentLocalAssets, equivalentLocalAssetIds } from '../../localAssetDeduplication'
import { assetMetadataLine, libraryMetadataLine } from '../../../shared/assetMetadata'
import { registerImageArtifactProtocol, type ImageArtifactProtocolHandler } from '../../images/registerImageArtifactProtocol'
import { createHash } from 'node:crypto'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() })

const expectRestoredMergeNodes = (before: WorkflowDocument, restored: WorkflowDocument, restoredNodeIds: readonly string[]): void => {
  const businessNodes = (workflow: WorkflowDocument) => workflow.nodes.map(node => {
    if (node.type !== 'text_generation') return node
    const { documentGuard: _mainGuard, ...data } = node.data
    return { ...node, data }
  })
  // Redo restores all business data and fixed references exactly. Main's
  // generation instance belongs to this new lifetime, outside undoable content.
  expect(businessNodes(restored)).toEqual(businessNodes(before))
  expect(restored.groups ?? []).toEqual(before.groups ?? [])
  expect(restored.nodes.some(node => node.type === 'text_generation' && restoredNodeIds.includes(node.id))).toBe(true)
  expect(restored.nodes.some(node => node.type === 'text_generation' && !restoredNodeIds.includes(node.id))).toBe(true)
  for (const node of restored.nodes) {
    if (node.type !== 'text_generation') continue
    const prior = before.nodes.find(candidate => candidate.id === node.id)
    if (prior?.type !== 'text_generation') throw new Error('Restored text node lost its prior identity.')
    expect(node.data.documentGuard).toBeDefined()
    expect(prior.data.documentGuard).toBeDefined()
    if (restoredNodeIds.includes(node.id)) {
      expect(node.data.documentGuard!.instanceId).not.toBe(prior.data.documentGuard!.instanceId)
      expect(node.data.documentGuard!.bodyRevision).toBe(0)
      expect(node.data.documentGuard!.appliedGeneration).toBeUndefined()
    } else expect(node.data.documentGuard).toEqual(prior.data.documentGuard)
  }
}

async function fixture(format: 'folder' | 'zip' = 'folder', adjust?: (bundle: PortableProjectBundle) => PortableProjectBundle) {
  const temporaryRoot = resolve(process.cwd(), '../../tmp/completion-2026-10-01')
  await mkdir(temporaryRoot, { recursive: true })
  const root = await mkdtemp(join(temporaryRoot, 'hoodmagic-project-publication-')); cleanups.push(() => rm(root, { recursive: true, force: true }))
  const sourceRoot = join(root, 'source-profile'), dataDirectory = join(root, 'fresh-profile'); await mkdir(sourceRoot); await mkdir(dataDirectory)
  const sourceStore = new SqliteGenerationRepository(join(sourceRoot, 'generation.sqlite')); cleanups.push(() => sourceStore.close())
  const original = await portableProjectTestFixture(sourceRoot, sourceStore)
  if (adjust) original.bundle = adjust(original.bundle)
  const assembled = assemblePortableProject(original.bundle, original.originals)
  const sourcePath = join(root, format === 'zip' ? 'Canvas.hoodproject' : 'Canvas project')
  await writeProjectContainer({ destination: sourcePath, format, entries: assembled.entries, protectedDataDirectory: sourceRoot })
  const database = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite')); cleanups.push(() => database.close())
  let failAt: 'snapshot' | 'index' | 'index-ack' | 'indexed-ack' | 'merge-before' | 'merge-ack' | 'merge-conflict' | 'merge-prepared' | undefined
  const store: WorkbenchStorePort = { async workbench(request) {
    if (request.type === 'putImportedSnapshots' && failAt === 'snapshot') { failAt = undefined; throw new Error('Injected snapshot registration failure') }
    const result = await database.workbench(request)
    if (request.type === 'updateOperation' && 'state' in request.input && request.input.state === 'indexed' && failAt === 'indexed-ack') { failAt = undefined; throw new Error('Injected indexed acknowledgement failure') }
    return result
  } }
  const data = new VideoToolDataStore(join(dataDirectory, 'data.json')); await data.transact((value) => value)
  const managed = new ManagedContentStore(dataDirectory, store)
  let results: ImportedCanvasResultService
  const repository: WorkflowRepository = new WorkflowRepository({ dataDirectory, assertProjectExists: (id) => data.assertExistingWorkflowOwner(id), frameInputValidation: {
    getPublishedImportReferences: id => publication.publishedReferences(id),
    getRun: async id => { const owner = await database.findWorkflowId(id); return owner ? database.transact(owner, tx => tx.getRun(id)) : undefined },
    getArtifacts: async id => { const owner = await database.findWorkflowId(id); return owner ? database.transact(owner, tx => tx.getArtifacts(id)) : [] },
    getAsset: async id => (await data.readStrict()).assetCache.items.find(asset => asset.id === id),
    verifyAssetIdentity: async (_workflowId, id) => {
      const asset = (await data.readStrict()).assetCache.items.find(item => item.id === id)
      if (!asset?.localFilePath || !asset.contentHash) return undefined
      return createHash('sha256').update(await readFile(asset.localFilePath)).digest('hex') === asset.contentHash ? `sha256:${asset.contentHash}` : undefined
    },
    verifyArtifactIdentity: async artifact => {
      if (artifact.locator.kind !== 'controlled_local') return undefined
      const hash = artifact.metadata.sha256
      if (typeof hash !== 'string') return undefined
      const original = await managed.resolve(String(artifact.metadata.contentId))
      return original.content.sha256 === hash ? `sha256:${hash}` : undefined
    },
    resolveImported: (workflow, reference, nodeId, mediaKind, includePrepared) => results.frameIdentity(workflow, reference, nodeId, mediaKind, includePrepared),
  } })
  const notCalled = vi.fn(async (): Promise<never> => { throw new Error('Unrelated provider or editor service must not be called') })
  const inputBridge = new ProjectPortableInputs({ dataDirectory, managed, documents: { original: notCalled, installOriginal: notCalled }, annotations: { portable: notCalled, installPortable: notCalled } })
  const readData = () => data.readStrict()
  const getWorkflow = (id: string) => repository.getWorkflow(id)
  const projection = () => Promise.resolve({ runs: [], artifacts: [], selections: [], watermark: 0 })
  const publication: ProjectImportPublication = new ProjectImportPublication({
    dataDirectory, store, managed, readData, getWorkflow, applyCommand: async (command, publication) => {
      if (failAt === 'merge-conflict') { failAt = undefined; const current = await repository.getWorkflow(command.workflowId); await repository.saveWorkflow({ expectedRevision: current.revision, workflow: { ...current, name: 'New local name' } }) }
      if (failAt === 'merge-before') { failAt = undefined; throw new Error('Injected graph write failure') }
      const hooks = failAt === 'merge-prepared' ? { ...publication, preparePublication: async () => { await publication?.preparePublication(); failAt = undefined; throw new Error('Injected prepared graph write failure') } } : publication
      const result = await repository.applyCanvasCommand(command, { ...hooks, notify: false, preparedImportNodeIds: command.operations.flatMap(op => op.type === "restore_nodes" ? op.nodes.map(node => node.id) : []) })
      if (failAt === 'merge-ack') { failAt = undefined; throw new Error('Injected graph acknowledgement failure') }
      return result
    },
    transactData: async (update) => {
      if (failAt === 'index') { failAt = undefined; throw new Error('Injected index write failure') }
      const result = await data.transact(update)
      if (failAt === 'index-ack') { failAt = undefined; throw new Error('Injected index acknowledgement failure') }
      return result
    },
    installInputs: (...args) => inputBridge.install(...args),
  })
  const inspect = async (operationId: string) => {
    const staged = await stageProjectContainer(sourcePath, projectTransferRoot(dataDirectory, operationId))
    const bundle = await validateStagedPortableProject(staged)
    const intent: ProjectImportIntent = { version: 1, sourcePath, format, stagingName: basename(staged.directory), files: [...staged.files.values()].map(({ filePath: _privatePath, ...file }) => file), bundle }
    return store.workbench({ type: 'beginOperation', input: { id: operationId, kind: 'project_import', fingerprint: workbenchFingerprint({ sourcePath, format }), state: 'inspected', privateData: intent, publicResult: {} } })
  }
  results = new ImportedCanvasResultService({ store, managed, readData, getWorkflow, getProjection: projection, applyCommand: (command) => repository.applyCanvasCommand(command) })
  const collector = new CanvasProjectCollector({ dataDirectory, store, managed, readData, getWorkflow, getProjection: projection, captureInput: inputBridge.capture, resolveArtifact: notCalled, resolveImageArtifact: notCalled, resolveVideoTask: notCalled })
  return { root, sourceRoot, sourcePath, dataDirectory, original, assembled, data, database, store, repository, managed, publication, results, collector, inspect, notCalled, fail: (phase: typeof failAt) => { failAt = phase } }
}

describe('real fresh-profile project publication and re-export', () => {
  it('retains recorded cloud provenance through a portable file and a restarted profile without recreating remote authority', async () => {
    const f = await fixture('folder', bundle => ({ ...bundle, materials: bundle.materials.map(material => material.id === 'asset-image' ? { ...material, libraryOrigin: 'cloud' } : material) }))
    const published = await f.publication.publish(await f.inspect('cloud-provenance'))
    const restarted = await new VideoToolDataStore(join(f.dataDirectory, 'data.json')).readStrict()
    const asset = restarted.assetCache.items.find(value => value.libraryOrigin === 'cloud')!
    expect(asset).toBeDefined()
    expect(asset.librarySelection).toBeUndefined()
    expect(asset.objectStorageConnectionId).toBeUndefined()
    expect(assetMetadataLine(asset, 'zh')).toBe('图片·云端·png')
    const sources = new WorkbenchLibrarySources({ dataDirectory: f.dataDirectory, store: f.store, managed: f.managed, readData: () => f.data.readStrict(), getTextItem: async () => undefined, listCloudConnections: async () => [], listControlledArtifacts: async () => [] })
    await sources.sync(true)
    const localPage = await f.store.workbench({ type: 'list', input: { scope: { kind: 'local' }, limit: 100 } })
    const row = localPage.items.find(item => item.entry.source.kind === 'legacy_asset' && item.entry.source.assetId === asset.id)!
    expect(row).toBeDefined()
    const [projected] = await sources.projectPage([row])
    expect(libraryMetadataLine(projected!, 'zh')).toBe('图片·云端·png')
    const exported = await f.collector.collect({ workspaceItemId: published.workspaceItemId, expectedRevision: published.workflow.revision, operationId: 'cloud-re-export' })
    expect(exported.bundle.materials.find(material => material.id === asset.id)?.libraryOrigin).toBe('cloud')
    expect(JSON.stringify(exported.bundle.materials)).not.toContain('librarySelection')
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('preserves obsolete and unknown nodes, attachment originals and disconnected edges through offline A/B/C publication and merge undo/redo', async () => {
    const futureData = { label: 'Future painter', strokes: [{ x: 0.4, y: 0.8, pressure: 0.7 }], ordinaryText: 'node-image is literal text' }
    const f = await fixture('zip', bundle => ({
      ...bundle,
      canvas: { ...bundle.canvas,
        nodes: [...bundle.canvas.nodes.map(node => node.type === 'video_generation' ? { ...node, data: { ...node.data, duration: -999, futureQuality: 'archival-ultra' } } : node),
          { id: 'future-node', type: 'future-painter', version: 12, position: { x: 173, y: 286 }, data: futureData,
            archiveAttachments: [{ kind: 'material', id: 'asset-image' }] } as unknown as typeof bundle.canvas.nodes[number]],
        edges: [...bundle.canvas.edges, { id: 'disconnected-edge', sourceNodeId: 'missing-source', sourceHandle: 'image', targetNodeId: 'future-node', targetHandle: 'referenceImages', order: 0 }],
      },
    }))
    const published = await f.publication.publish(await f.inspect('archive-B'))
    const unknown = published.workflow.nodes.find(node => node.type === 'compatibility' && node.data.archive.originalType === 'future-painter')!
    const obsolete = published.workflow.nodes.find(node => node.type === 'compatibility' && node.data.archive.originalType === 'video_generation')!
    if (unknown.type !== 'compatibility' || obsolete.type !== 'compatibility') throw Error('Archive nodes missing')
    expect(unknown.data.archive.payload.data).toEqual(futureData)
    expect(unknown.data.archive.files).toHaveLength(1)
    expect(obsolete.data.archive.payload.data).toMatchObject({ duration: -999, futureQuality: 'archival-ultra' })
    expect(published.workflow.edges).toHaveLength(2)
    expect(published.workflow.archivedEdges).toHaveLength(1)
    expect(published.workflow.archivedEdges![0]!.sourceNodeId).not.toBe('missing-source')
    for (const original of f.original.originals) await rm(original.filePath, { force: true })
    const restarted = new WorkflowRepository({ dataDirectory: f.dataDirectory, assertProjectExists: id => f.data.assertExistingWorkflowOwner(id) })
    expect(await restarted.getWorkflow(published.workflow.id)).toEqual(published.workflow)
    const moved = await f.repository.applyCanvasCommand({ commandId: 'archive-move', workflowId: published.workflow.id, expectedGraphRevision: published.workflow.revision, operations: [{ type: 'move_nodes', positions: { [unknown.id]: { x: 500, y: 700 } } }] })
    const exported = await f.collector.collect({ workspaceItemId: published.workspaceItemId, expectedRevision: moved.workflow.revision, operationId: 'archive-B-export' })
    expect(exported.bundle.canvas.nodes.find(node => node.id === unknown.id)).toMatchObject({ position: { x: 500, y: 700 }, data: { archive: { payload: { data: futureData } } } })
    expect(exported.bundle.manifest.externalDependencies.some(item => item.references.some(ref => ref.slot.includes('source')))).toBe(true)
    expect(new Set(exported.bundle.manifest.files.filter(file => file.path.startsWith('blobs/')).map(file => file.sha256))).toEqual(new Set(f.assembled.bundle.manifest.files.filter(file => file.path.startsWith('blobs/')).map(file => file.sha256)))
    let merge = await f.inspect('archive-merge')
    merge = await f.store.workbench({ type: 'updateOperation', input: { id: merge.id, expectedRevision: merge.revision, state: merge.state, privateData: { ...(merge.privateData as object), destination: { kind: 'current_canvas', workspaceItemId: published.workspaceItemId, workflowId: published.workflow.id, expectedRevision: moved.workflow.revision } }, publicResult: {} } })
    const merged = await f.publication.publish(merge)
    expect(merged.workflow.nodes).toHaveLength(moved.workflow.nodes.length * 2)
    const added = merged.workflow.nodes.filter(node => !moved.workflow.nodes.some(old => old.id === node.id))
    const edges = merged.workflow.edges.filter(edge => !moved.workflow.edges.some(old => old.id === edge.id))
    const undone = await f.repository.applyCanvasCommand({ commandId: 'archive-undo', workflowId: merged.workflow.id, expectedGraphRevision: merged.workflow.revision, operations: [{ type: 'remove_nodes', nodeIds: added.map(node => node.id) }, { type: 'replace_groups', groups: moved.workflow.groups ?? [] }] })
    const redone = await f.repository.applyCanvasCommand({ commandId: 'archive-redo', workflowId: merged.workflow.id, expectedGraphRevision: undone.workflow.revision, operations: [{ type: 'restore_nodes', nodes: added }, { type: 'connect_edges', edges }, { type: 'replace_archived_edges', edges: merged.workflow.archivedEdges ?? [] }, { type: 'replace_groups', groups: merged.workflow.groups ?? [] }] })
    expectRestoredMergeNodes(merged.workflow, redone.workflow, added.map(node => node.id))
    expect(redone.workflow.edges).toEqual(merged.workflow.edges)
    const c = await fixture('zip')
    await rm(c.sourcePath)
    await writeProjectContainer({ destination: c.sourcePath, format: 'zip', entries: exported.entries, protectedDataDirectory: c.sourceRoot })
    for (const file of exported.bundle.manifest.files.filter(file => file.path.startsWith('blobs/'))) {
      const original = await f.managed.resolve(file.path.slice(6))
      await rm(original.filePath, { force: true })
    }
    const reopened = await c.publication.publish(await c.inspect('archive-C'))
    const last = reopened.workflow.nodes.find(node => node.type === 'compatibility' && node.data.archive.originalType === 'future-painter')!
    if (last.type !== 'compatibility') throw Error('Archive lost at C')
    expect(last.data.archive.payload.data).toEqual(futureData)
    expect(last.data.archive.identityMap.nodes?.['future-node']).toBe(last.id)
    expect(last.position).toEqual({ x: 500, y: 700 })
    for (const file of last.data.archive.files ?? []) {
      const original = await c.managed.resolve(file.contentId)
      expect(createHash('sha256').update(await readFile(original.filePath)).digest('hex')).toBe(file.sha256)
    }
    expect(reopened.workflow.edges).toHaveLength(2)
    expect(reopened.workflow.archivedEdges).toHaveLength(1)
    expect(redone.workflow.archivedEdges).toEqual(merged.workflow.archivedEdges)
    expect(c.notCalled).not.toHaveBeenCalled()
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 60_000)
  it.each([false, true])('makes verified history without an asset ID usable as a fixed input (omit declared material: %s)', async omitMaterial => {
    const f = await fixture('zip', bundle => ({
      ...bundle,
      materials: omitMaterial ? bundle.materials.filter(material => !material.fromResult) : bundle.materials,
      results: bundle.results.map(snapshot => ({ ...snapshot, outputs: snapshot.outputs.map(output => {
        if (output.content.kind !== 'managed') return output
        const { assetId: _assetId, ...content } = output.content
        return { ...output, content }
      }) })),
    }))
    const accepted = await f.inspect('history-original-import')
    f.fail('snapshot')
    await expect(f.publication.publish(accepted)).rejects.toThrow('Injected snapshot')
    expect((await f.data.readStrict()).workspaceItems).toEqual([])
    expect((await f.data.readStrict()).assetCache.items).toEqual([])
    const prepared = await f.store.workbench({ type: 'getOperation', input: { id: accepted.id } })
    if (!prepared) throw new Error('Missing import operation after interrupted preparation')
    const allocated = (prepared.privateData as ProjectImportIntent).ids!.materials
    const published = await f.publication.publish(prepared)
    const edge = published.workflow.edges.find(edge => edge.binding?.mode === 'imported')!
    const binding = edge.binding
    if (binding?.mode !== 'imported') throw new Error('Missing fixed imported edge')
    const reference = { snapshotId: binding.snapshotId, outputId: binding.outputId }
    const original = await f.results.original(published.workflow.id, reference)
    expect(original.asset).toMatchObject({ status: 'Active', assetType: 'Image' })
    expect(original.output.content).toMatchObject({
      assetId: original.asset!.id, sha256: original.asset!.contentHash, sizeBytes: original.asset!.sizeBytes,
    })
    expect(Object.values(allocated)).toContain(original.asset!.id)
    const execution = await f.results.executionWorkflow(published.workflow, edge.targetNodeId)
    const projectedEdge = execution.edges.find(candidate => candidate.id === edge.id)!
    expect(execution.nodes.find(node => node.id === projectedEdge.sourceNodeId)).toMatchObject({
      type: 'image_asset', data: { assetId: original.asset!.id },
    })
    expect(await f.repository.getWorkflow(published.workflow.id)).toEqual(published.workflow)
    const completed = await f.store.workbench({
      type: 'getOperation', input: { id: 'history-original-import' },
    })
    if (!completed) throw new Error('Missing published import operation')
    const repeated = await f.publication.publish(completed)
    expect(repeated.workflow).toEqual(published.workflow)
    expect((await f.results.original(published.workflow.id, reference)).asset?.id).toBe(original.asset!.id)
    const captured = await f.collector.collect({
      workspaceItemId: published.workspaceItemId, expectedRevision: published.workflow.revision,
      operationId: 'history-original-reexport',
    })
    expect(captured.bundle.results.flatMap(snapshot => snapshot.outputs)).toHaveLength(
      f.original.bundle.results.flatMap(snapshot => snapshot.outputs).length,
    )
    expect(captured.bundle.results.flatMap(snapshot => snapshot.outputs)
      .filter(output => output.mediaKind !== 'text')
      .every(output => output.content.kind === 'managed' && output.content.assetId)).toBe(true)
  })
  it('resumes older allocating imports without changing accepted node or result identities', async () => {
    const f = await fixture('zip', bundle => ({
      ...bundle, materials: bundle.materials.filter(material => !material.fromResult),
      results: bundle.results.map(snapshot => ({ ...snapshot, outputs: snapshot.outputs.map(output => {
        if (output.content.kind !== 'managed') return output
        const { assetId: _assetId, ...content } = output.content
        return { ...output, content }
      }) })),
    }))
    const inspected = await f.inspect('old-allocating-import')
    const intent = inspected.privateData as ProjectImportIntent
    const ids = allocateProjectIdentities(intent.bundle!)
    const allocated = await f.store.workbench({
      type: 'updateOperation', input: { id: inspected.id, expectedRevision: inspected.revision, state: 'allocating',
        privateData: { ...intent, ids, title: intent.bundle!.manifest.title }, publicResult: {} },
    })
    const published = await f.publication.publish(allocated)
    expect(published.workspaceItemId).toBe(ids.workspaceItemId)
    expect(published.workflow.id).toBe(ids.workflowId)
    expect(published.workflow.nodes.map(node => node.id)).toEqual(Object.values(ids.nodes))
    const imported = published.workflow.edges.find(edge => edge.binding?.mode === 'imported')!
    expect(imported.binding).toMatchObject({
      snapshotId: ids.snapshots['snapshot-A'], outputId: ids.outputs['output-A'],
    })
    await expect(f.results.executionWorkflow(published.workflow, imported.targetNodeId)).resolves.toBeTruthy()
    const completed = await f.store.workbench({ type: 'getOperation', input: { id: inspected.id } })
    expect((completed!.privateData as ProjectImportIntent).ids?.nodes).toEqual(ids.nodes)
    expect((completed!.privateData as ProjectImportIntent).ids?.outputs).toEqual(ids.outputs)
  })
  it('merges a fixed old material reference even when its source node currently shows a replacement', async () => {
    const f = await fixture('zip', bundle => {
      const source = bundle.canvas.nodes.find(node => node.type === 'image_asset')!
      if (source.type !== 'image_asset') throw Error('Source missing')
      source.data = { ...source.data, assetId: 'material-B', assetUrl: 'hoodmagic-project://asset/material-B', name: 'Current replacement' }
      return { ...bundle, canvas: { ...bundle.canvas, edges: [...bundle.canvas.edges, { id: 'old-material-edge', sourceNodeId: source.id, sourceHandle: 'image', targetNodeId: 'node-video', targetHandle: 'referenceImages', order: 1, binding: { mode: 'asset', sourceNodeId: source.id, assetId: 'asset-image' } }] } }
    })
    const first = await f.publication.publish(await f.inspect('fixed-base'))
    let operation = await f.inspect('fixed-merge')
    operation = await f.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state: operation.state, privateData: { ...(operation.privateData as object), destination: { kind: 'current_canvas', workspaceItemId: first.workspaceItemId, workflowId: first.workflow.id, expectedRevision: first.workflow.revision } }, publicResult: {} } })
    const merged = await f.publication.publish(operation)
    expect(merged.workflow.nodes).toHaveLength(first.workflow.nodes.length * 2)
    const incoming = merged.workflow.edges.filter(edge => edge.binding?.mode === 'asset')
    expect(incoming).toHaveLength(2)
    for (const edge of incoming) {
      const source = merged.workflow.nodes.find(node => node.id === edge.sourceNodeId)!
      expect('assetId' in source.data && source.data.assetId).not.toBe(edge.binding?.mode === 'asset' ? edge.binding.assetId : '')
    }
    const added = merged.workflow.nodes.filter(node => !first.workflow.nodes.some(old => old.id === node.id))
    const edges = merged.workflow.edges.filter(edge => !first.workflow.edges.some(old => old.id === edge.id))
    const groups = merged.workflow.groups?.filter(group => !first.workflow.groups?.some(old => old.id === group.id)) ?? []
    const undone = await f.repository.applyCanvasCommand({ commandId: 'fixed-undo', workflowId: merged.workflow.id, expectedGraphRevision: merged.workflow.revision, operations: [{ type: 'remove_nodes', nodeIds: added.map(node => node.id) }, { type: 'replace_groups', groups: first.workflow.groups ?? [] }] })
    const redone = await f.repository.applyCanvasCommand({ commandId: 'fixed-redo', workflowId: merged.workflow.id, expectedGraphRevision: undone.workflow.revision, operations: [{ type: 'restore_nodes', nodes: added }, { type: 'connect_edges', edges }, { type: 'replace_groups', groups: [...(first.workflow.groups ?? []), ...groups] }] })
    expectRestoredMergeNodes(merged.workflow, redone.workflow, added.map(node => node.id))
    expect(redone.workflow.edges).toEqual(merged.workflow.edges)
  })
  it('merges an independent subgraph atomically, preserves existing content and replays once', async () => {
    const f = await fixture()
    const first = await f.publication.publish(await f.inspect('merge-base'))
    let operation = await f.inspect('merge-addition')
    operation = await f.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state: operation.state, privateData: { ...(operation.privateData as object), destination: { kind: 'current_canvas', workspaceItemId: first.workspaceItemId, workflowId: first.workflow.id, expectedRevision: first.workflow.revision } }, publicResult: {} } })
    const merged = await f.publication.publish(operation)
    expect(merged.workspaceItemId).toBe(first.workspaceItemId)
    expect(merged.workflow.nodes.slice(0, first.workflow.nodes.length)).toEqual(first.workflow.nodes)
    expect(merged.workflow.nodes).toHaveLength(first.workflow.nodes.length * 2)
    expect(new Set(merged.workflow.nodes.map(node => node.id)).size).toBe(merged.workflow.nodes.length)
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(1)
    expect((await f.publication.publish(operation)).workflow).toEqual(merged.workflow)
    expect(merged.beforeWorkflow).toEqual(first.workflow)
  })
  it.each(['merge-before', 'merge-ack', 'merge-prepared'] as const)('recovers %s without partial nodes or duplicate identities', async phase => {
    const f = await fixture(), first = await f.publication.publish(await f.inspect(`base-${phase}`))
    const beforeAssets = (await f.data.readStrict()).assetCache
    let operation = await f.inspect(`addition-${phase}`)
    operation = await f.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state: operation.state, privateData: { ...(operation.privateData as object), destination: { kind: 'current_canvas', workspaceItemId: first.workspaceItemId, workflowId: first.workflow.id, expectedRevision: first.workflow.revision } }, publicResult: {} } })
    f.fail(phase)
    await expect(f.publication.publish(operation)).rejects.toThrow()
    const stagedData = await f.data.readStrict()
    if (phase === 'merge-prepared') {
      expect(stagedData.assetCache).toEqual(beforeAssets)
      expect(await f.results.list(first.workflow.id)).toHaveLength(f.original.bundle.results.length)
    }
    const interrupted = await f.repository.getWorkflow(first.workflow.id)
    expect(interrupted.nodes).toHaveLength(first.workflow.nodes.length * (phase === 'merge-ack' ? 2 : 1))
    const recovered = await f.publication.publish(operation)
    expect(recovered.workflow.nodes).toHaveLength(first.workflow.nodes.length * 2)
    expect(recovered.workflow.nodes.slice(0, first.workflow.nodes.length)).toEqual(first.workflow.nodes)
    expect((await f.data.readStrict()).workspaceImportReceipts?.filter(receipt => receipt.operationId === operation.id)).toHaveLength(1)
    const roots = await f.database.workbench({ type: 'listManagedRoots', input: {} })
    expect(roots.length).toBeGreaterThan(0)
    expect((await f.publication.publish(operation)).workflow).toEqual(recovered.workflow)
  })
  it('checks a late revision conflict before exposing imported assets or histories', async () => {
    const f = await fixture(), first = await f.publication.publish(await f.inspect('late-conflict-base'))
    const beforeData = await f.data.readStrict()
    const beforeResults = await f.results.list(first.workflow.id)
    let operation = await f.inspect('late-conflict-addition')
    operation = await f.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state: operation.state, privateData: { ...(operation.privateData as object), destination: { kind: 'current_canvas', workspaceItemId: first.workspaceItemId, workflowId: first.workflow.id, expectedRevision: first.workflow.revision } }, publicResult: {} } })
    f.fail('merge-conflict')
    await expect(f.publication.publish(operation)).rejects.toMatchObject({ code: 'project_target_changed' })
    expect((await f.data.readStrict()).assetCache).toEqual(beforeData.assetCache)
    expect(await f.results.list(first.workflow.id)).toEqual(beforeResults)
    expect((await f.repository.getWorkflow(first.workflow.id)).nodes).toEqual(first.workflow.nodes)
    await f.publication.cancel(operation)
    expect(await f.results.list(first.workflow.id)).toEqual(beforeResults)
  })
  it('rejects a changed merge target without adding any graph content', async () => {
    const f = await fixture(), first = await f.publication.publish(await f.inspect('conflict-base'))
    let operation = await f.inspect('conflict-addition')
    operation = await f.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state: operation.state, privateData: { ...(operation.privateData as object), destination: { kind: 'current_canvas', workspaceItemId: first.workspaceItemId, workflowId: first.workflow.id, expectedRevision: first.workflow.revision + 1 } }, publicResult: {} } })
    await expect(f.publication.publish(operation)).rejects.toMatchObject({ code: 'project_target_changed' })
    expect(await f.repository.getWorkflow(first.workflow.id)).toEqual(first.workflow)
  })
  it('collects a verified managed original after its legacy asset cache identity disappears', async () => {
    const f = await fixture(), published = await f.publication.publish(await f.inspect('cache-identity-missing'))
    const source = published.workflow.nodes.find(node => node.type === 'image_asset')!
    if (source.type !== 'image_asset') throw Error('Asset fixture missing')
    await f.data.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.filter(asset => asset.id !== source.data.assetId) } }))
    const captured = await f.collector.collect({ workspaceItemId: published.workspaceItemId, expectedRevision: published.workflow.revision, operationId: 'cache-missing-export' })
    expect(captured.bundle.materials.find(material => material.id === source.data.assetId)?.content).toMatchObject({ kind: 'managed' })
    expect(captured.bundle.manifest.externalDependencies).toEqual([])
  })
  it('collects the verified managed library original when the cache has no legacy file path', async () => {
    const f = await fixture(), published = await f.publication.publish(await f.inspect('managed-library'))
    await f.data.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map(asset => {
      if (asset.assetType !== 'Image') return asset
      const { localFilePath: _oldPath, ...managed } = asset
      return managed
    }) } }))
    const captured = await f.collector.collect({ workspaceItemId: published.workspaceItemId, expectedRevision: published.workflow.revision, operationId: 'managed-library-export' })
    expect(captured.bundle.materials.filter(material => material.mediaKind === 'image').every(material => material.content.kind === 'managed')).toBe(true)
    expect(captured.bundle.manifest.externalDependencies).toEqual([])
  })
  it('retains each imported material identity when the local library refreshes identical original bytes', async () => {
    const f = await fixture()
    await f.publication.publish(await f.inspect('refresh-import'))
    const assets = (await f.data.readStrict()).assetCache.items
    const localDirectory = join(f.dataDirectory, 'local-assets')
    expect(collapseEquivalentLocalAssets(assets, localDirectory).map(asset => asset.id)).toEqual(assets.map(asset => asset.id))
    for (const asset of assets) expect(equivalentLocalAssetIds(assets, asset, localDirectory)).toEqual(new Set([asset.id]))
    // Project materials remain ordinary visible library entries, not hidden Chat inputs.
    expect(assets.every(asset => asset.localAssetOwner === undefined)).toBe(true)
  })
  it('captures and remaps an exact asset edge after the source node shows a replacement', async () => {
    const f = await fixture(), published = await f.publication.publish(await f.inspect('asset-edge-import'))
    const data = await f.data.readStrict()
    const images = data.assetCache.items.filter(asset => asset.assetType === 'Image')
    const old = images[0]!, replacement = images[1]!
    const source = published.workflow.nodes.find(node => node.type === 'image_asset')!
    const target = published.workflow.nodes.find(node => node.type === 'image_generation')!
    const changed = await f.repository.saveWorkflow({ expectedRevision: published.workflow.revision, workflow: { ...published.workflow, nodes: published.workflow.nodes.map(node => node.id === source.id ? { ...node, type: 'image_asset' as const, data: { assetId: replacement.id, assetUrl: replacement.assetUrl, name: 'Replaced', status: 'Active' as const, namespace: 'hoodmagic' as const } } : node), edges: [...published.workflow.edges, { id: 'exact-asset-edge', sourceNodeId: source.id, targetNodeId: target.id, sourceHandle: 'image', targetHandle: 'referenceImages', order: published.workflow.edges.filter(edge => edge.targetNodeId === target.id && edge.targetHandle === 'referenceImages').length, binding: { mode: 'asset', sourceNodeId: source.id, assetId: old.id } }] } })
    const captured = await f.collector.collect({ workspaceItemId: published.workspaceItemId, expectedRevision: changed.revision, operationId: 'asset-edge-capture' })
    expect(captured.bundle.materials.some(item => item.id === old.id)).toBe(true)
    const ids = allocateProjectIdentities(captured.bundle)
    const mapped = remapPortableProject(captured.bundle, ids)
    expect(mapped.canvas.edges.find(edge => edge.id === ids.edges['exact-asset-edge'])?.binding).toMatchObject({ mode: 'asset', assetId: ids.materials[old.id], sourceNodeId: ids.nodes[source.id] })
  })
  it('retains and remaps a converted node generation draft and detached input identities', async () => {
    const f = await fixture(), published = await f.publication.publish(await f.inspect('origin-import'))
    const data = await f.data.readStrict(), asset = data.assetCache.items.find(item => item.assetType === 'Image')!
    const original = published.workflow.nodes.find(node => node.type === 'image_generation')!
    if (original.type !== 'image_generation') throw Error('Missing image fixture')
    const incomingEdges = published.workflow.edges.filter(edge => edge.targetNodeId === original.id)
    const converted = { id: original.id, type: 'image_asset' as const, position: original.position, ...(original.groupId ? {groupId:original.groupId}: {}), data: { assetId: asset.id, assetUrl: asset.assetUrl, name: 'Converted', status: 'Active' as const, namespace: 'public' as const }, materialOrigin: { node: { ...original, data: { ...original.data, prompt: 'Durable conversion draft' } }, incomingEdges } }
    const changed = await f.repository.saveWorkflow({ expectedRevision: published.workflow.revision, workflow: { ...published.workflow, nodes: published.workflow.nodes.map(node => node.id === original.id ? converted : node), edges: published.workflow.edges.filter(edge => edge.targetNodeId !== original.id) } })
    const captured = await f.collector.collect({ workspaceItemId: published.workspaceItemId, expectedRevision: changed.revision, operationId: 'origin-capture' })
    const ids = allocateProjectIdentities(captured.bundle), mapped = remapPortableProject(captured.bundle, ids)
    const result = mapped.canvas.nodes.find(node => node.id === ids.nodes[original.id])!
    expect(result.type).toBe('image_asset')
    if (result.type !== 'image_asset') throw Error('Wrong converted type')
    expect(result.materialOrigin?.node.id).toBe(result.id)
    expect(result.materialOrigin?.node.data.prompt).toBe('Durable conversion draft')
    expect(result.materialOrigin?.incomingEdges.map(edge => edge.targetNodeId)).toEqual(incomingEdges.map(() => result.id))
  })
  it.each(['current', 'legacy'] as const)('serves %s imported library image previews through the actual controlled protocol after source originals are removed', async (version) => {
    const f = await fixture(), published = await f.publication.publish(await f.inspect('preview-import'))
    if (version === 'legacy') await f.data.transact((data) => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map((asset) => asset.assetType === 'Image' ? { ...asset, url: `hoodmagic-image://artifact/${asset.id}`, assetUrl: `hoodmagic-image://artifact/${asset.id}` } : asset) } }))
    const sources = new WorkbenchLibrarySources({ dataDirectory: f.dataDirectory, store: f.store, managed: f.managed, readData: () => f.data.readStrict(), getTextItem: async () => undefined, listCloudConnections: async () => [], listControlledArtifacts: async () => [] })
    await sources.sync(true)
    const managedHandler = createWorkbenchContentHandler(f.managed)
    let handler: ImageArtifactProtocolHandler | undefined
    registerImageArtifactProtocol({ rootDirectory: join(f.dataDirectory, 'local-assets'), handle: (_scheme, legacyHandler) => { handler = (request) => new URL(request.url).hostname === 'workbench' ? managedHandler(request) : legacyHandler(request) } }, async (id) => (await f.data.readStrict()).imageArtifacts.find((item) => item.id === id))
    const images = (await f.data.readStrict()).assetCache.items.filter((item) => item.assetType === 'Image')
    expect(images).toHaveLength(3)
    for (const original of f.original.originals) await rm(original.filePath, { force: true })
    for (const asset of images) {
      const entry = await f.store.workbench({ type: 'findSource', input: { source: { kind: 'legacy_asset', assetId: asset.id } } })
      const preview = await sources.preview(entry!.entry.id, entry!.placements[0]!.id)
      expect(preview.warning).toBeUndefined()
      const response = await handler!(new Request(preview.mediaUrl!))
      expect(response.status).toBe(200)
      expect(Buffer.from(await response.arrayBuffer())).toEqual(await readFile(asset.localFilePath!))
      const node = published.workflow.nodes.find((node) => node.type === 'image_asset' && node.data.assetId === asset.id)
      if (node?.type === 'image_asset') expect((await handler!(new Request(node.data.assetUrl))).status).toBe(200)
    }
  })
  it('reports every owner of a recorded but missing local original while retaining healthy project content', async () => {
    const f = await fixture(), published = await f.publication.publish(await f.inspect('missing-source'))
    const data = await f.data.readStrict(), original = data.assetCache.items.find((asset) => asset.assetType === 'Image')!
    const asset = { ...original, id: 'missing-local-original', assetUrl: 'hoodmagic-image://asset/missing-local-original', url: 'hoodmagic-image://asset/missing-local-original', localFilePath: join(f.dataDirectory, 'never-created.png') }
    await f.data.transact((current) => ({ ...current, assetCache: { ...current.assetCache, items: [...current.assetCache.items, asset] } }))
    const workflow = await f.repository.saveWorkflow({ expectedRevision: published.workflow.revision, workflow: { ...published.workflow, nodes: [...published.workflow.nodes,
      ...['missing-owner-A', 'missing-owner-B'].map((id) => ({ id, type: 'image_asset' as const, position: { x: 0, y: 0 }, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: 'Unavailable original', status: 'Active' as const, namespace: 'public' as const } })),
    ] } })
    const captured = await f.collector.collect({ workspaceItemId: published.workspaceItemId, expectedRevision: workflow.revision, operationId: 'missing-capture' })
    const material = captured.bundle.materials.find((item) => item.id === asset.id)!
    expect(material.content.kind).toBe('missing')
    const dependency = captured.bundle.manifest.externalDependencies.find((item) => item.id === (material.content.kind === 'missing' ? material.content.dependencyId : ''))!
    expect(dependency.references).toEqual([{ nodeId: 'missing-owner-A', slot: 'material' }, { nodeId: 'missing-owner-B', slot: 'material' }])
    expect(captured.bundle.materials.some((item) => item.content.kind === 'managed')).toBe(true)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it.each(['video-draft', 'audio-mode', 'text-generation'] as const)('retains and remaps assets used only in a %s prompt through project and structure-only template capture', async (field) => {
    const f = await fixture(), published = await f.publication.publish(await f.inspect('prompt-source'))
    const data = await f.data.readStrict(), original = data.assetCache.items.find((asset) => asset.assetType === 'Image')!
    const asset = { ...original, id: 'prompt-only-original', name: 'Prompt-only original' }
    await f.data.transact((current) => ({ ...current, assetCache: { ...current.assetCache, items: [...current.assetCache.items, asset] } }))
    const text = `Literal prompt-only-original ${encodeWorkflowAssetMention(asset.id)}`
    const workflow = await f.repository.saveWorkflow({ expectedRevision: published.workflow.revision, workflow: { ...published.workflow, nodes: published.workflow.nodes.map((node) => {
      if (field === 'video-draft' && node.type === 'video_generation') return { ...node, data: { ...node.data, videoOperationDrafts: { edit: { ...node.data, prompt: text } } } }
      if (field === 'audio-mode' && node.type === 'audio_generation') return { ...node, data: { ...node.data, audioContent: { lyrics: '', instrumental: false, musicInputMode: 'description' as const, ...node.data.audioContent, modePrompts: { music: text } } } }
      if (field === 'text-generation' && node.type === 'text_generation') return { ...node, data: { ...node.data, generationPrompt: text } }
      return node
    }) } })
    const captured = await f.collector.collect({ workspaceItemId: published.workspaceItemId, expectedRevision: workflow.revision, operationId: 'prompt-capture' })
    expect(captured.bundle.materials.some((material) => material.id === asset.id)).toBe(true)
    const contents = [...captured.bundle.materials.map((item) => item.content), ...captured.bundle.results.flatMap((result) => result.outputs.map((output) => output.content)), ...captured.bundle.inputs.map((item) => item.content)]
    const contentIds = new Set(contents.flatMap((content) => content.kind === 'managed' ? [content.contentId] : []))
    const originals = await Promise.all([...contentIds].map((id) => f.managed.resolve(id)))
    const blueprint = createCanvasTemplateBlueprint(captured.bundle, originals, { title: 'Structure with prompt dependency', includeExamples: false })
    expect(blueprint.assembled.bundle.materials.some((material) => material.id === asset.id)).toBe(true)
    const ids = allocateProjectIdentities(blueprint.assembled.bundle), remapped = remapPortableProject(blueprint.assembled.bundle, ids)
    const node = remapped.canvas.nodes.find((item) => item.type === (field === 'video-draft' ? 'video_generation' : field === 'audio-mode' ? 'audio_generation' : 'text_generation'))!
    const prompt = node.type === 'video_generation' ? node.data.videoOperationDrafts!.edit!.prompt! : node.type === 'audio_generation' ? node.data.audioContent!.modePrompts!.music! : node.type === 'text_generation' ? node.data.generationPrompt! : ''
    expect(prompt).toContain('Literal prompt-only-original ')
    expect(parseWorkflowPromptMentions(prompt).filter((part) => part.type !== 'text')).toEqual([{ type: 'asset', assetId: ids.materials[asset.id], marker: encodeWorkflowAssetMention(ids.materials[asset.id]!) }])
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it.each(['folder', 'zip'] as const)('imports %s originals and graph, restarts, and retains a pinned older output independently of the latest selection', async (format) => {
    const f = await fixture(format), operation = await f.inspect('import-A')
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(0)
    const published = await f.publication.publish(operation)
    expect(published.workflow.nodes).toHaveLength(f.original.bundle.canvas.nodes.length)
    const snapshots = await f.results.list(published.workflow.id)
    expect(snapshots).toHaveLength(5)
    const oldEdge = published.workflow.edges.find((edge) => edge.binding?.mode === 'imported')!
    const imageNode = published.workflow.nodes.find((node) => node.type === 'image_generation')!
    expect('importedSelection' in imageNode && imageNode.importedSelection?.snapshotId).not.toBe(oldEdge.binding?.mode === 'imported' ? oldEdge.binding.snapshotId : '')
    const textNode = published.workflow.nodes.find((node) => node.type === 'text_generation')!
    expect(textNode.type === 'text_generation' && textNode.data.documentText).toContain('node-image, snapshot-A, output-A, asset-image and edge-old literally')
    expect(published.workflow.viewport).toEqual(f.original.bundle.canvas.viewport)
    expect(published.workflow.groups).toHaveLength(1)
    const restartedData = new VideoToolDataStore(join(f.dataDirectory, 'data.json'))
    const restartedRepo = new WorkflowRepository({ dataDirectory: f.dataDirectory, assertProjectExists: (id) => restartedData.assertExistingWorkflowOwner(id) })
    expect(await restartedRepo.getWorkflow(published.workflow.id)).toEqual(published.workflow)
    const executable = await f.results.executionWorkflow(published.workflow)
    expect(executable.nodes.some((node) => node.type === 'prompt' && node.data.text.includes('Historical source text'))).toBe(true)
    expect(executable.edges.find((edge) => edge.id === oldEdge.id)?.sourceNodeId).not.toBe(oldEdge.sourceNodeId)
    const exported = await f.collector.collect({ workspaceItemId: published.workspaceItemId, expectedRevision: published.workflow.revision, operationId: 'reexport-A' })
    expect(exported.bundle.results).toHaveLength(5)
    expect(exported.bundle.inputs.map((input) => input.kind).sort()).toEqual(['image', 'markdown'])
    const bytes = JSON.stringify(exported.bundle)
    expect(bytes).not.toContain(f.dataDirectory)
    expect(bytes).not.toContain('hoodmagic-media://')
    expect(exported.bundle.canvas.nodes.some((node) => node.type === 'text_generation' && node.data.documentText === (textNode.type === 'text_generation' ? textNode.data.documentText : ''))).toBe(true)
    expect(new Set(exported.bundle.results.flatMap((snapshot) => snapshot.outputs.map((output) => output.content.kind === 'managed' ? output.content.sha256 : '')))).toEqual(new Set(f.original.bundle.results.flatMap((snapshot) => snapshot.outputs.map((output) => output.content.kind === 'managed' ? output.content.sha256 : ''))))
    expect((await f.data.readStrict()).tasks).toEqual([])
    expect((await f.data.readStrict()).imageTasks).toEqual([])
    expect((await f.database.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('replays failed preparation under the same identities, without exposing a half-imported project', async () => {
    const f = await fixture(), op = await f.inspect('import-A'); f.fail('snapshot')
    await expect(f.publication.publish(op)).rejects.toThrow('Injected snapshot')
    expect((await f.data.readStrict()).workspaceItems).toEqual([])
    const interrupted = await f.store.workbench({ type: 'getOperation', input: { id: op.id } }), ids = f.publication.intent(interrupted!).ids!
    const resumed = await f.publication.publish(interrupted!)
    expect(resumed.workspaceItemId).toBe(ids.workspaceItemId)
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(1)
    expect((await f.results.list(ids.workflowId))).toHaveLength(5)
  })
  it.each(['index', 'index-ack', 'indexed-ack'] as const)('recovers %s without duplicate assets, projects, snapshots, or native usage rows', async (phase) => {
    const f = await fixture(), op = await f.inspect('import-A'); f.fail(phase)
    await expect(f.publication.publish(op)).rejects.toThrow('Injected')
    const result = await f.publication.publish(op)
    const second = await f.publication.publish(op)
    expect(second.workspaceItemId).toBe(result.workspaceItemId)
    const data = await f.data.readStrict()
    expect(data.workspaceItems).toHaveLength(1)
    expect(data.assetCache.items).toHaveLength(f.original.bundle.materials.filter((material) => material.mediaKind !== 'text').length)
    expect(data.workspaceImportReceipts).toHaveLength(1)
    expect(await f.results.list(result.workflow.id)).toHaveLength(5)
    expect(data.usageRecords).toEqual([])
  })
  it.each(['publishing', 'published'] as const)('starts after a %s merge loses its deleted destination without discarding originals', async state => {
    const f = await fixture()
    const target = await f.publication.publish(await f.inspect('deleted-merge-target'))
    const healthy = await f.publication.publish(await f.inspect('healthy-startup-project'))
    let operation = await f.inspect('interrupted-deleted-merge')
    operation = await f.store.workbench({ type: 'updateOperation', input: {
      id: operation.id, expectedRevision: operation.revision, state: operation.state,
      privateData: { ...(operation.privateData as object), destination: { kind: 'current_canvas', workspaceItemId: target.workspaceItemId, workflowId: target.workflow.id, expectedRevision: target.workflow.revision } }, publicResult: {},
    } })
    f.fail('merge-before')
    await expect(f.publication.publish(operation)).rejects.toThrow('Injected graph write failure')
    operation = (await f.store.workbench({ type: 'getOperation', input: { id: operation.id } }))!
    if (state === 'published') await f.store.workbench({ type: 'commitImportedPublication', input: { operationId: operation.id, expectedRevision: operation.revision, publicResult: { workspaceItemId: target.workspaceItemId, workflowId: target.workflow.id } } })
    await f.repository.deletePrimaryWorkflow(target.workspaceItemId)
    await f.data.transact(data => ({ ...data, workspaceItems: data.workspaceItems.filter(item => item.id !== target.workspaceItemId) }))
    const before = await f.data.readStrict()
    const originalBytes = await Promise.all(before.assetCache.items.filter(asset => asset.localFilePath).map(async asset => ({ path: asset.localFilePath!, bytes: await readFile(asset.localFilePath!) })))
    const preparedPath = join(projectTransferRoot(f.dataDirectory, operation.id), 'publication.json')
    const prepared = await readFile(preparedPath, 'utf8')
    const dialog = { showOpenDialog: f.notCalled, showSaveDialog: f.notCalled }
    const exporter = new CanvasProjectExport({ dataDirectory: f.dataDirectory, store: f.store, managed: f.managed, capture: f.collector, dialog, title: f.notCalled, progress: () => {} })
    const createTransfers = () => new ProjectTransferService({ dataDirectory: f.dataDirectory, store: f.store, publication: f.publication, exporter, dialog })
    const transfers = createTransfers()
    await expect(transfers.initialize()).resolves.toBeUndefined()
    expect(await f.repository.getWorkflow(healthy.workflow.id)).toEqual(healthy.workflow)
    await expect(f.repository.getWorkflow(target.workflow.id)).rejects.toMatchObject({ name: 'WorkflowNotFoundError' })
    expect(await f.data.readStrict()).toEqual(before)
    const failed = (await f.store.workbench({ type: 'getOperation', input: { id: operation.id } }))!
    expect(failed.state).toBe('failed')
    expect(failed.privateData).toEqual(operation.privateData)
    expect(await readFile(preparedPath, 'utf8')).toBe(prepared)
    for (const original of originalBytes) expect(await readFile(original.path)).toEqual(original.bytes)
    await transfers.dispose()
    const restarted = createTransfers()
    await expect(restarted.initialize()).resolves.toBeUndefined()
    expect((await f.store.workbench({ type: 'getOperation', input: { id: operation.id } }))?.revision).toBe(failed.revision)
    await restarted.dispose()
    expect(f.notCalled).not.toHaveBeenCalled()
  })

  it('does not hide a damaged surviving merge destination during startup recovery', async () => {
    const f = await fixture(), target = await f.publication.publish(await f.inspect('damaged-merge-target'))
    let operation = await f.inspect('damaged-target-merge')
    operation = await f.store.workbench({ type: 'updateOperation', input: {
      id: operation.id, expectedRevision: operation.revision, state: operation.state,
      privateData: { ...(operation.privateData as object), destination: { kind: 'current_canvas', workspaceItemId: target.workspaceItemId, workflowId: target.workflow.id, expectedRevision: target.workflow.revision } }, publicResult: {},
    } })
    f.fail('merge-before')
    await expect(f.publication.publish(operation)).rejects.toThrow('Injected graph write failure')
    const path = join(f.dataDirectory, 'workflows', `${target.workflow.id}.json`)
    await writeFile(path, '{invalid-json')
    const dialog = { showOpenDialog: f.notCalled, showSaveDialog: f.notCalled }
    const exporter = new CanvasProjectExport({ dataDirectory: f.dataDirectory, store: f.store, managed: f.managed, capture: f.collector, dialog, title: f.notCalled, progress: () => {} })
    const transfers = new ProjectTransferService({ dataDirectory: f.dataDirectory, store: f.store, publication: f.publication, exporter, dialog })
    await expect(transfers.initialize()).rejects.toThrow()
    expect((await f.store.workbench({ type: 'getOperation', input: { id: operation.id } }))?.state).toBe('publishing')
    expect(await readFile(path, 'utf8')).toBe('{invalid-json')
    await transfers.dispose()
  })

  it('does not recreate an already-published project deleted before a lost acknowledgement is retried', async () => {
    const f = await fixture(), op = await f.inspect('import-A'); f.fail('index-ack')
    await expect(f.publication.publish(op)).rejects.toThrow('Injected')
    const data = await f.data.readStrict(), owner = data.workspaceItems[0]!
    await f.data.transact((current) => ({ ...current, workspaceItems: [], ...(current.activeWorkspaceItem ? { activeWorkspaceItem: undefined } : {}) } as VideoToolData))
    await expect(f.publication.publish(op)).rejects.toMatchObject({ code: 'imported_project_deleted' })
    expect((await f.data.readStrict()).workspaceItems).toEqual([])
    expect((await f.data.readStrict()).workspaceImportReceipts?.[0]?.workspaceItemId).toBe(owner.id)
  })
  it('refuses tampered staging and keeps the live workspace unchanged', async () => {
    const f = await fixture(), op = await f.inspect('import-A'), staged = await f.publication.restoreStaged(op)
    const blob = [...staged.files.values()].find((file) => file.path.startsWith('blobs/'))!
    await writeFile(blob.filePath, 'Tampered original')
    await expect(f.publication.publish(op)).rejects.toThrow()
    expect((await f.data.readStrict()).workspaceItems).toEqual([])
    expect((await f.data.readStrict()).assetCache.items).toEqual([])
  })
  it('refuses a changed publication descriptor between SQLite commitment and workspace indexing', async () => {
    const f = await fixture(), op = await f.inspect('import-A'); f.fail('index')
    await expect(f.publication.publish(op)).rejects.toThrow('Injected')
    const filePath = join(projectTransferRoot(f.dataDirectory, op.id), 'publication.json')
    const value = JSON.parse(await readFile(filePath, 'utf8')); value.assets[0].localFilePath = join(f.root, 'arbitrary-file')
    await writeFile(filePath, JSON.stringify(value))
    await expect(f.publication.publish(op)).rejects.toMatchObject({ code: 'prepared_project_invalid' })
    expect((await f.data.readStrict()).workspaceItems).toEqual([])
  })
  it('imports two independent mutable instances while deduplicating immutable originals', async () => {
    const f = await fixture(), a = await f.publication.publish(await f.inspect('import-A')), b = await f.publication.publish(await f.inspect('import-B'))
    expect(a.workspaceItemId).not.toBe(b.workspaceItemId)
    expect(a.workflow.nodes.some((node) => b.workflow.nodes.some((other) => node.id === other.id))).toBe(false)
    expect((await f.results.list(a.workflow.id))[0]!.id).not.toBe((await f.results.list(b.workflow.id))[0]!.id)
    const edited = await f.repository.saveWorkflow({ workflow: { ...a.workflow, name: 'Only A changed' }, expectedRevision: a.workflow.revision })
    expect(edited.name).toBe('Only A changed'); expect((await f.repository.getWorkflow(b.workflow.id)).name).toBe(b.workflow.name)
    expect((await f.database.workbench({ type: 'listManagedRoots', input: {} })).length).toBe(f.original.originals.length)
  })
  it('rejects a stale Canvas revision before capturing any new project snapshot', async () => {
    const f = await fixture(), project = await f.publication.publish(await f.inspect('import-A'))
    await expect(f.collector.collect({ workspaceItemId: project.workspaceItemId, expectedRevision: project.workflow.revision + 1, operationId: 'export-stale' })).rejects.toMatchObject({ code: 'project_snapshot_changed' })
  })
})

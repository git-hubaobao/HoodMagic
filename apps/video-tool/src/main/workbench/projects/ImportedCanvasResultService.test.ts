import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import { createGenerationSelection, type GenerationSelection } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type AssetItem, type CanvasCommandResult, type WorkflowDocument, type WorkflowImportedSelection } from '@hoodmagic/video-core'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { ManagedContentStore, managedContentUrl } from '../library/ManagedContentStore'
import { ImportedCanvasResultService } from './ImportedCanvasResultService'
import { allocateProjectIdentities, remapPortableProject } from './PortableProjectIdentityMap'
import { portableCanvasAsWorkflow } from './PortableProjectValidation'
import { portableProjectTestFixture } from './PortableProjectTestFixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const action of cleanups.splice(0).reverse()) await action() })
async function fixture(identity: 'same' | 'legacy' = 'legacy') {
  const parent = resolve('../../tmp/creative-harness'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, 'hoodmagic-imported-execution-')); cleanups.push(() => rm(root, { recursive: true, force: true }))
  const db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanups.push(() => db.close())
  const managed = new ManagedContentStore(root, db), source = await portableProjectTestFixture(root, db), allocated = allocateProjectIdentities(source.bundle)
  const workflowOwnerId = identity === 'same' ? allocated.workspaceItemId : 'legacy-imported-workflow-owner'
  const ids = { ...allocated, workflowId: createPrimaryWorkflow(workflowOwnerId).id }
  const data = createDefaultVideoToolData(), now = '2026-09-30T00:00:00.000Z'
  const mapped = remapPortableProject(source.bundle, ids, { asset(old, id) {
    const material = source.bundle.materials.find((item) => item.id === old)!
    return { assetId: id, assetUrl: material.content.kind === 'managed' ? managedContentUrl(material.content.contentId) : `hoodmagic-project://missing/${id}`, name: material.name, status: 'Active', namespace: 'public' }
  } })
  data.workspaceItems = [{ id: ids.workspaceItemId, title: 'Imported Canvas', kind: 'canvas', workflowOwnerId, createdAt: now, updatedAt: now, sortOrder: 0 }]
  const assets: AssetItem[] = []
  for (const material of mapped.materials) {
    if (material.content.kind !== 'managed' || material.mediaKind === 'text') continue
    const original = await managed.resolve(material.content.contentId)
    assets.push({ id: material.id, name: material.name, assetType: ({ image: 'Image', video: 'Video', audio: 'Audio' } as const)[material.mediaKind], status: 'Active', sourceType: 'local_file', libraryKind: 'local', assetUrl: managedContentUrl(original.content.id), url: managedContentUrl(original.content.id), localFilePath: original.filePath, sizeBytes: original.content.sizeBytes, mimeType: original.content.mimeType, contentHash: original.content.sha256 })
  }
  data.assetCache.items = assets
  await db.workbench({ type: 'beginOperation', input: { id: 'import-A', kind: 'project_import', fingerprint: workbenchFingerprint('import-A'), state: 'allocating', privateData: {}, publicResult: {} } })
  await db.workbench({ type: 'putImportedSnapshots', input: { operationId: 'import-A', snapshots: mapped.results } })
  const operation = await db.workbench({ type: 'updateOperation', input: { id: 'import-A', expectedRevision: 1, state: 'publishing', privateData: {}, publicResult: {} } })
  const publish = () => db.workbench({ type: 'commitImportedPublication', input: { operationId: 'import-A', expectedRevision: operation.revision, publicResult: { workflowId: ids.workflowId, workspaceItemId: ids.workspaceItemId } } })
  let workflow = { ...portableCanvasAsWorkflow(mapped.canvas, ids, now), projectId: workflowOwnerId }
  let selections: GenerationSelection[] = []
  const applyCommand = vi.fn(async (command: Parameters<ConstructorParameters<typeof ImportedCanvasResultService>[0]['applyCommand']>[0]): Promise<CanvasCommandResult> => {
    if (command.expectedGraphRevision !== workflow.revision) throw new Error('Stale graph revision')
    const nodes = command.operations.flatMap((operation) => operation.type === 'replace_nodes' ? operation.nodes : [])
    workflow = { ...workflow, revision: workflow.revision + 1, nodes: workflow.nodes.map((node) => nodes.find((replacement) => replacement.id === node.id) ?? node) }
    return { workflow, commandId: command.commandId, graphRevision: workflow.revision, changedNodeIds: nodes.map((node) => node.id), changedEdgeIds: [], nodeIdentityAssignments: [], duplicate: false }
  })
  const service = new ImportedCanvasResultService({ store: db, managed, readData: async () => data, getWorkflow: async (id) => { if (id !== ids.workflowId) throw new Error('Unknown workflow'); return workflow }, getProjection: async () => ({ selections, artifacts: [] }), applyCommand })
  const selection = (nodeId: string, artifactId: string): GenerationSelection => ({ ...createGenerationSelection(ids.workflowId, nodeId, { clock: { now: () => now }, ids: { nextId: () => 'selection-A' } }), availability: 'available', artifactId, runId: 'real-run-A' })
  return { root, db, ids, managed, mapped, data, service, publish, applyCommand, selection, setSelections: (value: GenerationSelection[]) => { selections = value }, workflow: () => workflow, replaceWorkflow: (value: WorkflowDocument) => { workflow = value } }
}

describe('historical output selection and generation input projection', () => {
  it.each(['same', 'legacy'] as const)('keeps unpublished snapshots hidden with %s task/graph identity', async identity => {
    const f = await fixture(identity), before = structuredClone(f.workflow()), reference = { snapshotId: f.ids.snapshots['snapshot-A']!, outputId: f.ids.outputs['output-A']! }
    await expect(f.service.originalFromWorkflow(f.workflow(), reference)).rejects.toMatchObject({ code: 'imported_snapshot_missing' })
    const prepared = await f.service.originalFromWorkflow(f.workflow(), reference, true)
    expect(prepared.output).toMatchObject({ id: reference.outputId, mediaKind: 'image' })
    expect(await readFile(prepared.filePath)).toBeTruthy()
    await expect(f.service.originalFromWorkflow(f.workflow(), reference)).rejects.toMatchObject({ code: 'imported_snapshot_missing' })
    await f.publish()
    expect(await f.service.originalFromWorkflow(f.workflow(), reference)).toEqual(prepared)
    expect(prepared.snapshot).toMatchObject({ workflowId: f.workflow().id, workspaceItemId: f.ids.workspaceItemId })
    expect(f.workflow()).toEqual(before)
    if (identity === 'legacy') expect(f.workflow().projectId).not.toBe(f.ids.workspaceItemId)
    expect((await f.db.readAtomicProjection(f.ids.workflowId)).runs).toEqual([])
  })
  it('checks live ownership and snapshot ownership for supplied workflow candidates', async () => {
    const f = await fixture(), reference = { snapshotId: f.ids.snapshots['snapshot-A']!, outputId: f.ids.outputs['output-A']! }
    await f.publish()
    const canvas = f.data.workspaceItems[0]
    if (!canvas || canvas.kind !== 'canvas') throw new Error('The fixture requires a native Canvas owner.')
    const wrongOwner = { ...f.workflow(), projectId: 'other-live-canvas' }
    f.data.workspaceItems.push({ ...canvas, id: 'foreign-native-task', workflowOwnerId: wrongOwner.projectId })
    await expect(f.service.originalFromWorkflow(wrongOwner, reference)).rejects.toMatchObject({ code: 'imported_snapshot_missing' })
    // Two native tasks claiming one graph owner are ambiguous, even though
    // the historical snapshot itself names the original native task.
    f.data.workspaceItems.push({ ...canvas, id: 'duplicate-owner-task' })
    await expect(f.service.originalFromWorkflow(f.workflow(), reference)).rejects.toMatchObject({ code: 'imported_owner_unavailable' })
    await expect(f.service.originalFromWorkflow(f.workflow(), reference, true)).rejects.toMatchObject({ code: 'imported_owner_unavailable' })
    f.data.workspaceItems = f.data.workspaceItems.filter(item => item.id !== 'duplicate-owner-task')
    await expect(f.service.originalFromWorkflow(f.workflow(), reference)).resolves.toMatchObject({ snapshot: { workspaceItemId: f.ids.workspaceItemId } })
    f.data.workspaceItems = []
    await expect(f.service.originalFromWorkflow(f.workflow(), reference)).rejects.toMatchObject({ code: 'imported_owner_unavailable' })
    await expect(f.service.originalFromWorkflow(f.workflow(), reference, true)).rejects.toMatchObject({ code: 'imported_owner_unavailable' })
  })
  it('requires both committed historical results and a visible live Canvas owner before exposing content', async () => {
    const f = await fixture(), reference = { snapshotId: f.ids.snapshots['snapshot-text']!, outputId: f.ids.outputs['output-text']! }
    expect(await f.service.list(f.ids.workflowId)).toEqual([])
    await expect(f.service.preview(f.ids.workflowId, reference)).rejects.toMatchObject({ code: 'imported_snapshot_missing' })
    await f.publish(); expect((await f.service.list(f.ids.workflowId)).length).toBe(5)
    f.data.workspaceItems = []
    await expect(f.service.preview(f.ids.workflowId, reference)).rejects.toMatchObject({ code: 'imported_owner_unavailable' })
    expect((await f.db.readAtomicProjection(f.ids.workflowId)).runs).toEqual([])
  })
  it('previews immutable text rather than the current edited document, and exposes only controlled media URLs', async () => {
    const f = await fixture(); await f.publish()
    for (const suffix of ['text', 'A', 'audio', 'video']) {
      const preview = await f.service.preview(f.ids.workflowId, { snapshotId: f.ids.snapshots[`snapshot-${suffix}`]!, outputId: f.ids.outputs[`output-${suffix}`]! })
      expect(preview.availability).toBe('available'); expect(JSON.stringify(preview)).not.toContain(f.root)
      if (suffix === 'text') { expect(preview.text).toContain('Historical source text'); expect(preview.text).not.toContain('Edited body') }
      else if (suffix === 'A') expect(preview.mediaUrl).toMatch(/^hoodmagic-image:\/\/workbench\/[a-f0-9]{64}\.(png|jpg|webp)$/u)
      else expect(preview.mediaUrl).toMatch(/^hoodmagic-media:\/\/workbench\/[a-f0-9]{64}\.(wav|mp3|mp4|webm|mov)$/u)
    }
  })
  it('builds a verified text input without modifying the persisted generation node or its editable text', async () => {
    const f = await fixture(); await f.publish(); const before = structuredClone(f.workflow())
    const projected = await f.service.executionWorkflow(before, f.ids.nodes['node-image'])
    const edge = projected.edges.find((edge) => edge.id === f.ids.edges['edge-text'])!, proxy = projected.nodes.find((node) => node.id === edge.sourceNodeId)!
    expect(proxy.type).toBe('prompt'); if (proxy.type === 'prompt') expect(proxy.data.text).toContain('Historical source text')
    expect(f.workflow()).toEqual(before)
    expect(projected.nodes.find((node) => node.id === f.ids.nodes['node-text'])).toEqual(before.nodes.find((node) => node.id === f.ids.nodes['node-text']))
    expect(f.applyCommand).not.toHaveBeenCalled()
  })
  it('honors fixed old A even with a newer native selection, while follow-active fallback yields to the new native result', async () => {
    const f = await fixture(); await f.publish()
    f.setSelections([f.selection(f.ids.nodes['node-image']!, 'native-new-B'), f.selection(f.ids.nodes['node-text']!, 'native-text')])
    const video = await f.service.executionWorkflow(f.workflow(), f.ids.nodes['node-video'])
    const edge = video.edges.find((edge) => edge.id === f.ids.edges['edge-old'])!, proxy = video.nodes.find((node) => node.id === edge.sourceNodeId)!
    expect(proxy).toMatchObject({ type: 'image_asset', data: { assetId: f.ids.materials['material-A'] } })
    const text = await f.service.executionWorkflow(f.workflow(), f.ids.nodes['node-image'])
    expect(text.edges.find((edge) => edge.id === f.ids.edges['edge-text'])!.sourceNodeId).toBe(f.ids.nodes['node-text'])
  })
  it('does not override a native pinned edge with a generator-level imported fallback or explicit selection', async () => {
    const f = await fixture(); await f.publish()
    const graph = f.workflow(), edgeId = f.ids.edges['edge-old']!
    const native = { ...graph, edges: graph.edges.map((edge) => edge.id === edgeId ? { ...edge, binding: { mode: 'pinned' as const, sourceNodeId: edge.sourceNodeId, runId: 'real-run', artifactId: 'real-artifact' } } : edge) }
    expect((await f.service.executionWorkflow(native, f.ids.nodes['node-video'])).edges.find((edge) => edge.id === edgeId)).toEqual(native.edges.find((edge) => edge.id === edgeId))
  })
  it('does not let missing unrelated history block execution of another target', async () => {
    const f = await fixture(); await f.publish()
    const imageA = f.mapped.materials.find((material) => material.id === f.ids.materials['material-A'])!.content
    if (imageA.kind !== 'managed') throw new Error('Fixture missing')
    await rm((await f.managed.resolve(imageA.contentId)).filePath)
    await expect(f.service.executionWorkflow(f.workflow(), f.ids.nodes['node-image'])).resolves.toBeTruthy()
    await expect(f.service.executionWorkflow(f.workflow(), f.ids.nodes['node-video'])).rejects.toThrow()
    expect(await f.service.preview(f.ids.workflowId, { snapshotId: f.ids.snapshots['snapshot-A']!, outputId: f.ids.outputs['output-A']! })).toMatchObject({ availability: 'missing' })
  })
  it('changes only the selected historical reference under the graph revision guard, without starting generation', async () => {
    const f = await fixture(); await f.publish()
    const selection: WorkflowImportedSelection = { snapshotId: f.ids.snapshots['snapshot-A']!, outputId: f.ids.outputs['output-A']!, mode: 'pinned' }
    const before = f.workflow().nodes.find((node) => node.id === f.ids.nodes['node-image'])!
    const updated = await f.service.select({ operationId: 'choose-old-A', workflowId: f.ids.workflowId, nodeId: before.id, expectedRevision: 0, selection })
    expect(updated.nodes.find((node) => node.id === before.id)).toEqual({ ...before, importedSelection: selection })
    await expect(f.service.select({ operationId: 'stale-select', workflowId: f.ids.workflowId, nodeId: before.id, expectedRevision: 0, selection: null })).rejects.toThrow('Stale')
    expect((await f.db.readAtomicProjection(f.ids.workflowId)).runs).toEqual([])
    await expect(f.service.select({ operationId: 'wrong-owner', workflowId: f.ids.workflowId, nodeId: f.ids.nodes['node-video']!, expectedRevision: 1, selection })).rejects.toMatchObject({ code: 'imported_selection_owner_mismatch' })
  })
})

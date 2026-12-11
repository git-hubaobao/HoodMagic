import { createHash } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CanvasTemplateInstanceRequest } from '../../../shared/workbench/templates'
import type { ProjectImportIntent } from '../projects/ProjectImportPublication'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { createWorkbenchProjectRuntime } from '../projects/WorkbenchProjectRuntime'
import { WorkbenchTemplateService } from './WorkbenchTemplateService'
import { templateServiceTestFixture, templateTestMetadata } from './templateServiceTestFixture'

const cleanups: (() => Promise<void>)[] = []
const required = <T>(value: T | undefined): T => {
  if (value === undefined) throw new Error('Required native fixture value is unavailable')
  return value
}

afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

async function fixture() {
  const f = await templateServiceTestFixture()
  let closed = false
  cleanups.push(async () => {
    if (!closed) await f.close()
    else await rm(f.root, { recursive: true, force: true })
  })
  const source = await f.importSource()
  const captured = await f.service.prepareCanvasTemplate({
    operationId: 'capture-merge-template', workspaceItemId: source.workspaceItemId,
    expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Reusable native structure'),
    includeExamples: true,
  })
  const template = await f.service.commitCanvasTemplateSave(captured.operationId)
  const version = required(await f.store.workbench({ type: 'templateVersion', input: { id: template.id, version: 1 } }))
  const request: CanvasTemplateInstanceRequest = {
    operationId: 'merge-native-template', templateId: template.id, version: 1, title: 'Merge into existing Canvas',
    destination: { kind: 'current_canvas', workspaceItemId: source.workspaceItemId,
      workflowId: source.workflow.id, expectedRevision: source.workflow.revision },
  }
  return { ...f, source, template, version, request,
    closeForRestart: async () => { await f.close({ preserveFiles: true }); closed = true },
  }
}

/** Close and reopen SQLite, JSON, managed originals and the native project runtime; no service-local state survives. */
async function reopen(dataDirectory: string) {
  const database = new SqliteGenerationRepository(join(dataDirectory, 'generation.sqlite'))
  const data = new VideoToolDataStore(join(dataDirectory, 'data.json'))
  const repository = new WorkflowRepository({ dataDirectory,
    assertProjectExists: (id) => data.assertExistingWorkflowOwner(id) })
  const notCalled = vi.fn(async (): Promise<never> => { throw new Error('No network or supplier call is authorized') })
  const dialog = { showOpenDialog: notCalled, showSaveDialog: notCalled }
  const library = new WorkbenchLibraryService({ dataDirectory, store: database,
    readData: () => data.readStrict(), getTextItem: async () => undefined,
    listCloudConnections: async () => [], listControlledArtifacts: async () => [...await database.listControlledArtifacts()],
    cloud: { headObject: notCalled, uploadFile: notCalled }, fetchImpl: notCalled, dialog: dialog as never })
  const projects = createWorkbenchProjectRuntime({ dataDirectory, store: database, managed: library.managed,
    readData: () => data.readStrict(), transactData: (update) => data.transact(update),
    getWorkflow: (id) => repository.getWorkflow(id), getProjection: (id) => database.readAtomicProjection(id),
    applyCommand: (command) => repository.applyCanvasCommand(command),
    applyImportCommand: (command, publication) => repository.applyCanvasCommand(command, {
      ...publication, notify: false,
      preparedImportNodeIds: command.operations.flatMap(operation => operation.type === 'restore_nodes' ? operation.nodes.map(node => node.id) : []),
    }),
    dialog: dialog as never, documents: { original: notCalled, installOriginal: notCalled } as never,
    annotations: { portable: notCalled, installPortable: notCalled } as never })
  const service = new WorkbenchTemplateService({ dataDirectory, store: database, library, projects,
    dialog: dialog as never, readLegacy: async () => ({ categories: [], templates: [] }) })
  cleanups.push(async () => {
    await service.dispose(); await projects.dispose(); await library.dispose(); await database.close()
  })
  return { database, data, repository, library, projects, service, notCalled }
}

describe('native Canvas template merge publication and original-operation recovery', () => {
  it('publishes real originals and independently editable nodes into the exact existing Canvas with remapped identities', async () => {
    const f = await fixture()
    const before = await f.data.readStrict()
    const inspection = await f.service.prepareCanvasTemplateInstance(f.request)
    expect(inspection).toMatchObject({ state: 'inspected', destination: f.request.destination,
      nodeCount: f.version.bundle.canvas.nodes.length, outputCount: 5 })
    expect(await f.repository.getWorkflow(f.source.workflow.id)).toEqual(f.source.workflow)

    const merged = await f.projects.transfers.publish({ operationId: f.request.operationId })
    expect(merged.workspaceItemId).toBe(f.source.workspaceItemId)
    expect(merged.workflow.id).toBe(f.source.workflow.id)
    expect(merged.beforeWorkflow).toEqual(f.source.workflow)
    expect(merged.workflow.nodes.slice(0, f.source.workflow.nodes.length)).toEqual(f.source.workflow.nodes)
    expect(merged.workflow.nodes).toHaveLength(f.source.workflow.nodes.length + f.version.bundle.canvas.nodes.length)
    expect(new Set(merged.workflow.nodes.map(node => node.id)).size).toBe(merged.workflow.nodes.length)
    expect((await f.data.readStrict()).workspaceItems).toEqual(before.workspaceItems)

    const operation = required(await f.store.workbench({ type: 'getOperation', input: { id: f.request.operationId } }))
    const intent = operation.privateData as ProjectImportIntent, ids = required(intent.ids)
    expect(operation.state).toBe('indexed')
    expect(intent.destination).toEqual(f.request.destination)
    expect(ids.workspaceItemId).toBe(f.source.workspaceItemId)
    expect(ids.workflowId).toBe(f.source.workflow.id)
    for (const node of f.version.bundle.canvas.nodes) {
      expect(ids.nodes[node.id]).not.toBe(node.id)
      expect(merged.workflow.nodes.some(item => item.id === ids.nodes[node.id])).toBe(true)
    }
    for (const edge of f.version.bundle.canvas.edges) {
      const incoming = required(merged.workflow.edges.find(item => item.id === ids.edges[edge.id]))
      expect(incoming.sourceNodeId).toBe(ids.nodes[edge.sourceNodeId])
      expect(incoming.targetNodeId).toBe(ids.nodes[edge.targetNodeId])
      if (edge.binding?.mode === 'imported') expect(incoming.binding).toMatchObject({ mode: 'imported',
        sourceNodeId: ids.nodes[edge.binding.sourceNodeId], snapshotId: ids.snapshots[edge.binding.snapshotId],
        outputId: ids.outputs[edge.binding.outputId] })
    }
    const assets = (await f.data.readStrict()).assetCache.items
    for (const material of f.version.bundle.materials) {
      if (material.content.kind !== 'managed' || material.mediaKind === 'text') continue
      const asset = required(assets.find(item => item.id === ids.materials[material.id]))
      const bytes = await readFile(required(asset.localFilePath))
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(material.content.sha256)
      expect(bytes.length).toBe(material.content.sizeBytes)
      if (material.mediaKind === 'image') expect(await sharp(bytes).metadata()).toMatchObject({ width: 16, height: 16 })
    }
    const results = await f.projects.results.list(merged.workflow.id)
    for (const snapshot of f.version.bundle.results) {
      const result = required(results.find(item => item.id === ids.snapshots[snapshot.id]))
      expect(result.sourceNodeId).toBe(ids.nodes[snapshot.sourceNodeId])
      for (const output of snapshot.outputs) {
        expect(result.outputs.some(item => item.id === ids.outputs[output.id])).toBe(true)
        expect(await f.projects.results.preview(merged.workflow.id, {
          snapshotId: result.id, outputId: required(ids.outputs[output.id]),
        })).toMatchObject({ availability: 'available', mediaKind: output.mediaKind })
      }
    }
    const originalImage = required(f.version.bundle.canvas.nodes.find(node => node.type === 'image_generation'))
    const image = required(merged.workflow.nodes.find(node => node.id === ids.nodes[originalImage.id]))
    if (image.type !== 'image_generation' || originalImage.type !== 'image_generation') throw new Error('Editable image node missing')
    expect(image.data.prompt).toBe(originalImage.data.prompt)
    const edited = await f.repository.applyCanvasCommand({ commandId: 'human-continue-template-node',
      workflowId: merged.workflow.id, expectedGraphRevision: merged.workflow.revision,
      operations: [{ type: 'replace_nodes', nodes: [{ ...image, data: { ...image.data, prompt: '人工继续修改 / Human continued editing' } }] }] })
    expect(edited.workflow.nodes.find(node => node.id === image.id)?.data).toMatchObject({ prompt: '人工继续修改 / Human continued editing' })
    expect((await f.store.workbench({ type: 'templateVersion', input: { id: f.template.id, version: 1 } }))?.bundle)
      .toEqual(f.version.bundle)
    expect((await f.data.readStrict()).workspaceImportReceipts?.filter(receipt => receipt.operationId === f.request.operationId))
      .toHaveLength(1)
    expect(f.notCalled).not.toHaveBeenCalled()
  }, 30000)

  it('rejects a stale destination CAS at actual publication and cannot refresh the target under the same operation', async () => {
    const f = await fixture()
    await f.service.prepareCanvasTemplateInstance(f.request)
    const edited = await f.repository.saveWorkflow({ expectedRevision: f.source.workflow.revision,
      workflow: { ...f.source.workflow, name: 'Human edit after template preparation' } })
    const before = await f.data.readStrict(), results = await f.projects.results.list(edited.id)
    await expect(f.projects.transfers.publish({ operationId: f.request.operationId }))
      .rejects.toMatchObject({ code: 'project_target_changed' })
    expect(await f.repository.getWorkflow(edited.id)).toEqual(edited)
    expect((await f.data.readStrict()).assetCache).toEqual(before.assetCache)
    expect(await f.projects.results.list(edited.id)).toEqual(results)
    await expect(f.service.prepareCanvasTemplateInstance({ ...f.request,
      destination: { kind: 'current_canvas', workspaceItemId: f.source.workspaceItemId,
        workflowId: edited.id, expectedRevision: edited.revision } }))
      .rejects.toMatchObject({ code: 'operation_conflict' })
    expect((await f.data.readStrict()).workspaceImportReceipts?.some(receipt => receipt.operationId === f.request.operationId)).toBe(false)
  }, 30000)

  it('binds the instance and internal transfer to one destination and refuses editor takeover before publication', async () => {
    const f = await fixture()
    await f.service.prepareCanvasTemplateInstance(f.request)
    await expect(f.service.prepareCanvasTemplateInstance({ ...f.request, destination: { kind: 'new_canvas' } }))
      .rejects.toMatchObject({ code: 'operation_conflict' })
    await expect(f.service.prepareCanvasTemplateInstance({ ...f.request, destination: {
      kind: 'current_canvas', workspaceItemId: 'different-canvas', workflowId: f.source.workflow.id,
      expectedRevision: f.source.workflow.revision } }))
      .rejects.toMatchObject({ code: 'operation_conflict' })
    await expect(f.service.openCanvasTemplateEditor({ ...f.request, operationId: 'editor-must-not-merge' }))
      .rejects.toMatchObject({ code: 'invalid_template_target' })
    const sourceIdentity = 'direct-internal-template-identity'
    await f.projects.transfers.prepareInternal('direct-internal-template', f.assembled, sourceIdentity, undefined, f.request.destination)
    await expect(f.projects.transfers.prepareInternal('direct-internal-template', f.assembled, sourceIdentity, undefined,
      { kind: 'new_canvas' })).rejects.toMatchObject({ code: 'operation_conflict' })
    expect(await f.repository.getWorkflow(f.source.workflow.id)).toEqual(f.source.workflow)
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(1)
  }, 30000)

  it('reopens all native persistence after a committed merge loses its acknowledgement and never merges twice', async () => {
    const f = await fixture()
    await f.service.prepareCanvasTemplateInstance(f.request)
    const original = f.store.workbench.bind(f.store)
    let lost = false
    vi.spyOn(f.store, 'workbench').mockImplementation(async (request) => {
      const result = await original(request)
      if (!lost && request.type === 'commitImportedPublication') {
        lost = true
        throw new Error('Injected committed native merge acknowledgement loss')
      }
      return result
    })
    await expect(f.projects.transfers.publish({ operationId: f.request.operationId }))
      .rejects.toThrow('Injected committed native merge acknowledgement loss')
    expect(lost).toBe(true)
    const afterCommit = await f.repository.getWorkflow(f.source.workflow.id)
    expect(afterCommit.nodes).toHaveLength(f.source.workflow.nodes.length + f.version.bundle.canvas.nodes.length)
    const operation = required(await f.store.workbench({ type: 'getOperation', input: { id: f.request.operationId } }))
    const identity = (operation.privateData as ProjectImportIntent).ids
    expect(operation.state).toBe('published')
    expect((await f.data.readStrict()).workspaceImportReceipts?.some(receipt => receipt.operationId === f.request.operationId)).toBe(false)
    await f.closeForRestart()

    const restarted = await reopen(f.dataDirectory)
    await restarted.projects.transfers.initialize()
    const recovered = required(await restarted.database.workbench({ type: 'getOperation', input: { id: f.request.operationId } }))
    expect(recovered.state).toBe('indexed')
    expect((recovered.privateData as ProjectImportIntent).ids).toEqual(identity)
    expect(await restarted.repository.getWorkflow(f.source.workflow.id)).toEqual(afterCommit)
    expect(await restarted.service.prepareCanvasTemplateInstance(f.request))
      .toMatchObject({ state: 'published', destination: f.request.destination,
        published: { workspaceItemId: f.source.workspaceItemId, workflowId: f.source.workflow.id } })
    const duplicate = await restarted.projects.transfers.publish({ operationId: f.request.operationId })
    expect(duplicate.workflow).toEqual(afterCommit)
    expect((await restarted.data.readStrict()).workspaceItems).toHaveLength(1)
    expect((await restarted.data.readStrict()).workspaceImportReceipts?.filter(receipt => receipt.operationId === f.request.operationId)).toHaveLength(1)
    expect((await restarted.projects.results.list(afterCommit.id)).length).toBe(10)
    const replayAgain = await restarted.projects.transfers.publish({ operationId: f.request.operationId })
    expect(replayAgain.workflow).toEqual(afterCommit)
    expect(restarted.notCalled).not.toHaveBeenCalled()
  }, 30000)

  it('keeps omitted and explicit new_canvas compatible with a persisted legacy instance identity', async () => {
    const f = await fixture()
    const { destination: _destination, ...request } = { ...f.request, operationId: 'legacy-new-canvas-instance' }
    await f.service.prepareCanvasTemplateInstance(request)
    const operation = required(await f.store.workbench({ type: 'getOperation', input: { id: request.operationId } }))
    const { destination: _storedDestination, ...legacy } = operation.privateData as ProjectImportIntent
    await f.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision,
      state: operation.state, privateData: legacy, publicResult: operation.publicResult } })
    await expect(f.service.prepareCanvasTemplateInstance({ ...request, destination: { kind: 'new_canvas' } }))
      .resolves.toMatchObject({ operationId: request.operationId, state: 'inspected' })
    const published = await f.projects.transfers.publish({ operationId: request.operationId })
    expect(published.workspaceItemId).not.toBe(f.source.workspaceItemId)
    expect(published.workflow.nodes).toHaveLength(f.version.bundle.canvas.nodes.length)
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(2)
  }, 30000)

  it.each([
    { kind: 'unknown' },
    { kind: 'current_canvas', workspaceItemId: 'target', workflowId: 'workflow', expectedRevision: -1 },
    { kind: 'current_canvas', workspaceItemId: '', workflowId: 'workflow', expectedRevision: 0 },
    { kind: 'current_canvas', workspaceItemId: 'target', expectedRevision: 0 },
  ])('rejects malformed native merge destination before accepting an operation: %j', async (destination) => {
    const f = await fixture(), operationId = 'invalid-native-merge'
    await expect(f.service.prepareCanvasTemplateInstance({ ...f.request, operationId, destination } as CanvasTemplateInstanceRequest))
      .rejects.toBeDefined()
    expect(await f.store.workbench({ type: 'getOperation', input: { id: operationId } })).toBeUndefined()
    expect(await f.repository.getWorkflow(f.source.workflow.id)).toEqual(f.source.workflow)
  }, 30000)
})

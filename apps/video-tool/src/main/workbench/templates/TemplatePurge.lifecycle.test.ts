import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { templateServiceTestFixture, templateTestMetadata } from './templateServiceTestFixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })
async function fixture() { const f = await templateServiceTestFixture(); cleanups.push(f.close); return f }
function operationRoots(path: string, ownerId: string) {
  const db = new DatabaseSync(path)
  try { return db.prepare("SELECT content_id FROM workbench_content_roots WHERE owner_kind='operation' AND owner_id=?").all(ownerId) }
  finally { db.close() }
}
describe('purge reference lifetimes and restart', () => {
  it('keeps a resumable captured update and its roots across restart until explicit cancellation, then purges the same request', async () => {
    const f = await fixture(), source = await f.importSource()
    const request = { operationId: 'save', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Saved') }
    await f.service.prepareCanvasTemplate(request)
    const saved = await f.service.commitCanvasTemplateSave(request.operationId)
    const update = { ...request, operationId: 'pending-update', templateId: saved.id, expectedTemplateRevision: saved.revision }
    const inspection = await f.service.prepareCanvasTemplate(update)
    const roots = operationRoots(f.databasePath, update.operationId)
    expect(roots.length).toBeGreaterThan(0)
    const restarted = f.createService()
    await restarted.initialize()
    expect(operationRoots(f.databasePath, update.operationId)).toEqual(roots)
    expect(await restarted.getCanvasTemplateSave(update.operationId)).toEqual(inspection)
    expect((await f.store.workbench({ type: 'getOperation', input: { id: update.operationId } }))?.state).toBe('captured')
    await restarted.mutateWorkbenchTemplates({ operationId: 'trash', type: 'trash', ids: [saved.id], expectedRevisions: [1] })
    const purge = { operationId: 'purge', type: 'purge' as const, ids: [saved.id], expectedRevisions: [2] }
    await expect(restarted.mutateWorkbenchTemplates(purge)).rejects.toMatchObject({ code: 'template_operation_in_progress' })
    await restarted.cancelTemplateOperation(update.operationId)
    expect(operationRoots(f.databasePath, update.operationId)).toEqual([])
    expect((await f.store.workbench({ type: 'getOperation', input: { id: update.operationId } }))?.state).toBe('cancelled')
    const receipt = await restarted.mutateWorkbenchTemplates(purge)
    expect(await restarted.mutateWorkbenchTemplates(purge)).toEqual(receipt)
  })
  it('explicitly cancels a genuinely running capture, waits for abort, and releases only its temporary roots', async () => {
    const f = await fixture(), source = await f.importSource()
    let entered!: () => void
    const ready = new Promise<void>(resolve => { entered = resolve })
    const collect = f.projects.collector.collect.bind(f.projects.collector)
    vi.spyOn(f.projects.collector, 'collect').mockImplementationOnce(async input => {
      const signal = input.signal
      if (!signal) throw new Error('The service capture must own an abort signal')
      await collect(input)
      entered()
      return new Promise((_resolve, reject) => {
        if (signal.aborted) reject(signal.reason)
        else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    })
    const preparing = f.service.prepareCanvasTemplate({ operationId: 'running-capture', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Running') })
    const observed = preparing.catch(error => error)
    await ready
    expect(operationRoots(f.databasePath, 'running-capture').length).toBeGreaterThan(0)
    expect(await f.service.listWorkbenchTemplateOperations()).toContainEqual(expect.objectContaining({ operationId: 'running-capture', running: true }))
    await f.service.cancelTemplateOperation('running-capture')
    expect(await observed).toMatchObject({ code: 'template_operation_cancelled' })
    expect(operationRoots(f.databasePath, 'running-capture')).toEqual([])
    expect((await f.store.workbench({ type: 'getOperation', input: { id: 'running-capture' } }))?.state).toBe('cancelled')
    expect(await f.repository.getWorkflow(source.workflow.id)).toEqual(source.workflow)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('purges all versions, preserves another template and independent/editor Canvases, and saves the detached editor only as a new identity', async () => {
    const f = await fixture(), source = await f.importSource()
    const save = { operationId: 'save-v1', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Versioned') }
    await f.service.prepareCanvasTemplate(save)
    const first = await f.service.commitCanvasTemplateSave(save.operationId)
    await f.service.prepareCanvasTemplate({ ...save, operationId: 'save-v2', templateId: first.id, expectedTemplateRevision: 1 })
    const second = await f.service.commitCanvasTemplateSave('save-v2')
    const version = await f.store.workbench({ type: 'templateVersion', input: { id: first.id, version: 1 } })
    if (!version) throw new Error('Expected first version')
    const shared = await f.store.workbench({ type: 'templateSaveCanvas', input: { operationId: 'shared', metadata: templateTestMetadata('Shared originals'), bundle: version.bundle, requiredSlots: version.summary.requiredSlots, includesExamples: true } })
    await f.service.prepareCanvasTemplateInstance({ operationId: 'independent', templateId: first.id, version: 1, title: 'Independent' })
    const independent = await f.projects.transfers.publish({ operationId: 'independent' })
    const results = await f.projects.results.list(independent.workflow.id)
    expect((await f.service.getCanvasTemplateEditContext(source.workspaceItemId))?.templateId).toBe(first.id)
    await f.service.mutateWorkbenchTemplates({ operationId: 'trash', type: 'trash', ids: [first.id], expectedRevisions: [second.revision] })
    const purge = { operationId: 'purge', type: 'purge' as const, ids: [first.id], expectedRevisions: [second.revision + 1] }
    const receipt = await f.service.mutateWorkbenchTemplates(purge), restarted = f.createService()
    expect(await restarted.mutateWorkbenchTemplates(purge)).toEqual(receipt)
    const raw = new DatabaseSync(f.databasePath)
    try {
      expect(raw.prepare('SELECT version FROM workbench_template_versions WHERE template_id=?').all(first.id)).toEqual([])
      expect(raw.prepare("SELECT owner_id FROM workbench_content_roots WHERE owner_kind='template' AND owner_id LIKE ?").all(`${first.id}@%`)).toEqual([])
      expect(raw.prepare('SELECT template_id FROM workbench_template_tombstones WHERE template_id=?').get(first.id)).toBeDefined()
    } finally { raw.close() }
    expect((await restarted.getCanvasTemplateEditContext(source.workspaceItemId))?.templateId).toBeUndefined()
    expect((await restarted.getWorkbenchTemplate(shared.id)).versions).toHaveLength(1)
    expect(await f.repository.getWorkflow(source.workflow.id)).toEqual(source.workflow)
    expect(await f.repository.getWorkflow(independent.workflow.id)).toEqual(independent.workflow)
    expect(await f.projects.results.list(independent.workflow.id)).toEqual(results)
    await expect(restarted.commitCanvasTemplateSave('save-v1')).rejects.toMatchObject({ code: 'template_purged' })
    await restarted.prepareCanvasTemplate({ ...save, operationId: 'save-detached' })
    const fresh = await restarted.commitCanvasTemplateSave('save-detached')
    expect(fresh.id).not.toBe(first.id)
    expect(fresh.version).toBe(1)
    for (const original of f.original.originals) expect((await f.library.managed.resolve(original.content.id)).content.sha256).toBe(original.content.sha256)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('releases only proven terminal capture roots on restart after completion acknowledgement loss', async () => {
    const f = await fixture(), source = await f.importSource()
    await f.service.prepareCanvasTemplate({ operationId: 'save', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Saved') })
    f.fail('complete_ack')
    await expect(f.service.commitCanvasTemplateSave('save')).rejects.toThrow('Injected')
    expect(operationRoots(f.databasePath, 'save').length).toBeGreaterThan(0)
    const restarted = f.createService()
    await restarted.initialize()
    expect(operationRoots(f.databasePath, 'save')).toEqual([])
    expect((await f.store.workbench({ type: 'getOperation', input: { id: 'save' } }))?.state).toBe('completed')
    expect((await restarted.queryWorkbenchTemplates({ kind: 'canvas' })).total).toBe(1)
  })
  it.each(['failed', 'cancelled'] as const)('atomically releases %s snapshot roots on purge without deleting shared originals', async state => {
    const f = await fixture(), source = await f.importSource()
    await f.service.prepareCanvasTemplate({ operationId: 'save', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Saved') })
    const saved = await f.service.commitCanvasTemplateSave('save')
    await f.service.prepareCanvasTemplate({ operationId: 'interrupted-update', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, templateId: saved.id, expectedTemplateRevision: 1, metadata: templateTestMetadata('Interrupted') })
    const op = await f.store.workbench({ type: 'getOperation', input: { id: 'interrupted-update' } })
    if (!op) throw new Error('Expected interrupted update')
    await f.store.workbench({ type: 'updateOperation', input: { id: op.id, expectedRevision: op.revision, state, privateData: op.privateData, publicResult: {} } })
    expect(operationRoots(f.databasePath, op.id).length).toBeGreaterThan(0)
    await f.service.mutateWorkbenchTemplates({ operationId: 'trash', type: 'trash', ids: [saved.id], expectedRevisions: [1] })
    await f.service.mutateWorkbenchTemplates({ operationId: 'purge', type: 'purge', ids: [saved.id], expectedRevisions: [2] })
    expect(operationRoots(f.databasePath, op.id)).toEqual([])
    expect(await f.store.workbench({ type: 'getOperation', input: { id: op.id } })).toMatchObject({ state: 'purged', privateData: { purged: true }, publicResult: {} })
    expect(await f.repository.getWorkflow(source.workflow.id)).toEqual(source.workflow)
    for (const original of f.original.originals) expect((await f.library.managed.resolve(original.content.id)).content.sha256).toBe(original.content.sha256)
  })
})

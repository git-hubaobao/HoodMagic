import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { stageProjectContainer } from '../projects/ProjectContainerReader'
import { validateStagedPortableProject } from '../projects/PortableProjectValidation'
import { validateCanvasTemplateBundle } from './validateCanvasTemplateBundle'
import { templateServiceTestFixture, templateTestMetadata } from './templateServiceTestFixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })
async function fixture() { const value = await templateServiceTestFixture(); cleanups.push(value.close); return value }

describe('real Canvas template capture, immutable versions and project instances', () => {
  it('saves current results and ungenerated nodes while an active generation keeps running', async () => {
    const f = await fixture(), source = await f.importSource()
    const image = source.workflow.nodes.find((node) => node.type === 'image_generation')!
    if (image.type !== 'image_generation') throw new Error('Expected image fixture')
    const { importedSelection: _selection, ...structure } = image
    const workflow = await f.repository.saveWorkflow({ expectedRevision: source.workflow.revision,
      workflow: { ...source.workflow, nodes: [...source.workflow.nodes, { ...structure, id: 'never-generated',
        data: { ...image.data, prompt: 'An editable node without any generated result.' } }] } })
    const registry = new SqliteGenerationRepository(f.databasePath)
    cleanups.push(() => registry.close())
    const prior = await registry.readAtomicProjection(workflow.id)
    const run = { ...createAcceptedGenerationRun({ type: 'start_generation', commandId: 'running-template-command',
      workflowId: workflow.id, nodeId: image.id, mediaKind: 'image', inputSnapshot: { prompt: 'Still generating.' },
      configurationSnapshot: {}, submittedBy: 'user', expectedNodeRevision: workflow.revision },
    Math.max(0, ...prior.runs.map((item) => item.submissionSequence)) + 1,
    { clock: { now: () => '2026-10-23T00:00:00.000Z' }, ids: { nextId: () => 'running-template-run' } }),
    status: 'running' as const }
    await registry.transact(workflow.id, async (unit) => { await unit.insertRun(run) })
    const before = await registry.readAtomicProjection(workflow.id)
    // Every read observes another progress event. No Canvas intent, result or
    // selected output changes, so an active generation must not veto saving.
    const readProjection = f.database.readAtomicProjection.bind(f.database)
    let progressWatermark = before.watermark
    vi.spyOn(f.database, 'readAtomicProjection').mockImplementation(async (workflowId) => ({
      ...await readProjection(workflowId), watermark: ++progressWatermark,
    }))
    const inspection = await f.service.prepareCanvasTemplate({ operationId: 'save-while-running',
      workspaceItemId: source.workspaceItemId, expectedGraphRevision: workflow.revision,
      metadata: templateTestMetadata('Saved while generating') })
    const saved = await f.service.commitCanvasTemplateSave(inspection.operationId)
    const version = await f.store.workbench({ type: 'templateVersion', input: { id: saved.id } })
    expect(version!.bundle.canvas.nodes.find((node) => node.id === 'never-generated'))
      .toMatchObject({ type: 'image_generation', data: { prompt: 'An editable node without any generated result.' } })
    expect(version!.bundle.results).toHaveLength(f.original.bundle.results.length)
    expect(version!.bundle.transferredHistories?.find((item) => item.nodeId === image.id)?.archivedAttempts)
      .toContainEqual(expect.objectContaining({ originalStatus: 'running', inputSnapshot: { prompt: 'Still generating.' } }))
    expect(await registry.readAtomicProjection(workflow.id)).toEqual(before)
    expect((await registry.readAtomicProjection(workflow.id)).runs.find((item) => item.id === run.id)?.status).toBe('running')
    expect(await f.repository.getWorkflow(workflow.id)).toEqual(workflow)
    const restarted = f.createService()
    expect((await restarted.getWorkbenchTemplate(saved.id)).versions).toHaveLength(1)
    await restarted.prepareCanvasTemplate({ operationId: 'running-template-next-version', workspaceItemId: source.workspaceItemId,
      expectedGraphRevision: workflow.revision, templateId: saved.id, expectedTemplateRevision: saved.revision,
      metadata: templateTestMetadata('Next version while still generating') })
    expect((await restarted.commitCanvasTemplateSave('running-template-next-version')).version).toBe(2)
    expect(await registry.readAtomicProjection(workflow.id)).toEqual(before)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('distinguishes accepted capture without a bundle from not found and permits cancellation', async () => {
    const f = await fixture(), source = await f.importSource()
    const request = { operationId: 'accepted-without-bundle', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision + 1, metadata: templateTestMetadata('Draft') }
    await expect(f.service.prepareCanvasTemplate(request)).rejects.toThrow()
    expect(await f.service.getCanvasTemplateSaveStatus(request.operationId)).toMatchObject({ state: 'accepted', running: false, canResume: true, canCancel: true })
    await expect(f.service.getCanvasTemplateSave(request.operationId)).rejects.toMatchObject({ code: 'template_capture_incomplete' })
    expect(await f.service.cancelTemplateOperation(request.operationId)).toMatchObject({ state: 'cancelled' })
    expect(await f.service.getCanvasTemplateSaveStatus(request.operationId)).toMatchObject({ state: 'cancelled', canResume: false, canCancel: false })
    expect(await f.service.getCanvasTemplateSaveStatus('never-accepted')).toMatchObject({ state: 'not_found' })
    await expect(f.service.prepareCanvasTemplate({ ...request, expectedGraphRevision: source.workflow.revision })).rejects.toMatchObject({ code: 'operation_conflict' })
    expect((await f.service.queryWorkbenchTemplates({})).total).toBe(0)
  })
  it('reports preparing while journal admission is in flight instead of offering a new identity', async () => {
    const f = await fixture(), source = await f.importSource()
    await f.service.initialize()
    let release!: () => void, entered!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve }), started = new Promise<void>((resolve) => { entered = resolve })
    const original = f.store.workbench.bind(f.store)
    vi.spyOn(f.store, 'workbench').mockImplementation(async (input) => {
      if (input.type === 'beginOperation' && 'id' in input.input && input.input.id === 'admission-in-flight') { entered(); await gate }
      return original(input)
    })
    const preparing = f.service.prepareCanvasTemplate({ operationId: 'admission-in-flight', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Preparing') })
    await started
    expect(await f.service.getCanvasTemplateSaveStatus('admission-in-flight')).toMatchObject({ state: 'preparing', running: true, canResume: false, canCancel: true })
    release(); await preparing
  })
  it('resumes an accepted capture with the frozen identity after a temporary collector failure', async () => {
    const f = await fixture(), source = await f.importSource()
    const request = { operationId: 'resume-capture', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Resume') }
    vi.spyOn(f.projects.collector, 'collect').mockRejectedValueOnce(new Error('Injected capture interruption'))
    await expect(f.service.prepareCanvasTemplate(request)).rejects.toThrow('Injected')
    expect(await f.service.getCanvasTemplateSaveStatus(request.operationId)).toMatchObject({ state: 'accepted', canResume: true })
    const captured = await f.service.prepareCanvasTemplate(request)
    expect(captured).toMatchObject({ operationId: request.operationId, state: 'captured' })
    await expect(f.service.prepareCanvasTemplate({ ...request, metadata: templateTestMetadata('Changed payload') })).rejects.toMatchObject({ code: 'operation_conflict' })
    expect(await f.service.getCanvasTemplateSaveStatus(request.operationId)).toMatchObject({ state: 'captured', inspection: { metadata: request.metadata } })
  })
  it('serializes cancellation with an in-flight version commit and returns the authoritative completion', async () => {
    const f = await fixture(), source = await f.importSource()
    const request = { operationId: 'commit-cancel-race', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Race') }
    await f.service.prepareCanvasTemplate(request)
    let release!: () => void, entered!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve }), started = new Promise<void>((resolve) => { entered = resolve })
    const original = f.store.workbench.bind(f.store)
    vi.spyOn(f.store, 'workbench').mockImplementation(async (input) => {
      const result = await original(input)
      if (input.type === 'templateSaveCanvas') { entered(); await gate }
      return result
    })
    const committing = f.service.commitCanvasTemplateSave(request.operationId)
    await started
    const cancelling = f.service.cancelTemplateOperation(request.operationId)
    await Promise.resolve(); await Promise.resolve()
    release()
    const saved = await committing
    expect(await cancelling).toEqual({ operationId: request.operationId, state: 'completed' })
    expect((await f.service.getWorkbenchTemplate(saved.id)).versions).toHaveLength(1)
  })
  it('reports committed after lost reply and cancellation never reports that version cancelled', async () => {
    const f = await fixture(), source = await f.importSource()
    const request = { operationId: 'lost-commit-cancel', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Once') }
    await f.service.prepareCanvasTemplate(request); f.fail('version_ack')
    await expect(f.service.commitCanvasTemplateSave(request.operationId)).rejects.toThrow('Injected')
    expect(await f.service.getCanvasTemplateSaveStatus(request.operationId)).toMatchObject({ state: 'completed', savedTemplate: { version: 1 }, canCancel: false })
    expect(await f.service.cancelTemplateOperation(request.operationId)).toMatchObject({ state: 'completed' })
    const saved = await f.service.commitCanvasTemplateSave(request.operationId)
    expect((await f.service.getWorkbenchTemplate(saved.id)).versions).toHaveLength(1)
  })

  it('archives historical imported outputs even after all selections and historical result nodes are removed', async () => {
    const f = await fixture(), source = await f.importSource()
    const nodes = source.workflow.nodes.filter((node) => node.type !== 'imported_result').map((node) => { const { importedSelection: _selected, ...rest } = node as typeof node & { importedSelection?: unknown }; return rest })
    const edges = source.workflow.edges.map((edge) => { const { binding: _binding, ...rest } = edge; return rest })
    const edited = await f.repository.saveWorkflow({ expectedRevision: source.workflow.revision, workflow: { ...source.workflow, nodes, edges } })
    const inspection = await f.service.prepareCanvasTemplate({ operationId: 'save-unselected-history', workspaceItemId: source.workspaceItemId, expectedGraphRevision: edited.revision, metadata: templateTestMetadata('All historical results') })
    expect(inspection.outputCount).toBe(5)
    const saved = await f.service.commitCanvasTemplateSave(inspection.operationId), snapshot = await f.store.workbench({ type: 'templateVersion', input: { id: saved.id } })
    expect(snapshot!.bundle.results).toHaveLength(5)
    expect(snapshot!.bundle.canvas.nodes.every((node) => !('importedSelection' in node))).toBe(true)
  })
  it('preserves a new editable draft with an unavailable Markdown attachment as an explicit dependency', async () => {
    const f = await fixture(), draft = await f.service.createCanvasTemplateDraft({ operationId: 'missing-input-draft', title: 'Draft with missing original', folderId: null })
    const receipt = (await f.data.readStrict()).workspaceImportReceipts!.find((item) => item.workspaceItemId === draft.workspaceItemId)!
    const workflow = await f.repository.getWorkflow(receipt.workflowId)
    const source = f.original.bundle.canvas.nodes.find((node) => node.type === 'text_generation')!
    if (source.type !== 'text_generation') throw new Error('Expected text fixture')
    const { importedSelection: _selection, ...base } = source
    const edited = await f.repository.saveWorkflow({ expectedRevision: workflow.revision, workflow: { ...workflow, nodes: [{ ...base, data: { ...source.data, documentText: 'Local content must survive a missing attachment.' } }] } })
    const inspected = await f.service.prepareCanvasTemplate({ operationId: 'capture-missing-input', workspaceItemId: draft.workspaceItemId, expectedGraphRevision: edited.revision, metadata: templateTestMetadata('Missing dependency is visible') })
    expect(inspected.externalDependencies.some((item) => item.kind === 'missing_original' && item.label === 'context.md')).toBe(true)
    const saved = await f.service.commitCanvasTemplateSave(inspected.operationId), version = await f.store.workbench({ type: 'templateVersion', input: { id: saved.id } })
    expect(version!.bundle.inputs.find((input) => input.kind === 'markdown')!.content.kind).toBe('missing')
    expect(JSON.stringify(version!.bundle.canvas)).toContain('Local content must survive a missing attachment.')
    await f.service.prepareCanvasTemplateInstance({ operationId: 'instance-missing-input', templateId: saved.id, version: 1, title: 'Still editable' })
    const instance = await f.projects.transfers.publish({ operationId: 'instance-missing-input', confirmedExternalDependencyIds: (await f.projects.transfers.get('instance-missing-input'))!.externalDependencies.map(item => item.id) })
    expect(JSON.stringify(instance.workflow)).toContain('Local content must survive a missing attachment.')
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('creates a persistent editable draft without an empty template and reopens its linked editor without duplicate tasks', async () => {
    const f = await fixture(), request = { operationId: 'new-template-draft', folderId: null, title: 'New project archive' }
    const [draft, duplicate] = await Promise.all([f.service.createCanvasTemplateDraft(request), f.service.createCanvasTemplateDraft(request)])
    expect(duplicate).toEqual(draft)
    expect(await f.service.createCanvasTemplateDraft(request)).toEqual(draft)
    expect((await f.service.queryWorkbenchTemplates({ kind: 'canvas' })).total).toBe(0)
    const data = await f.data.readStrict(), imported = data.workspaceImportReceipts!.find((item) => item.workspaceItemId === draft.workspaceItemId)!
    const workflow = await f.repository.getWorkflow(imported.workflowId)
    await f.service.prepareCanvasTemplate({ operationId: 'save-draft', workspaceItemId: draft.workspaceItemId, expectedGraphRevision: workflow.revision, metadata: templateTestMetadata('Saved archive'), includeExamples: true })
    const saved = await f.service.commitCanvasTemplateSave('save-draft'), restarted = f.createService()
    expect(await restarted.getCanvasTemplateEditContext(draft.workspaceItemId)).toMatchObject({ templateId: saved.id, templateRevision: saved.revision, baseTemplateVersion: 1 })
    const reopened = await restarted.openCanvasTemplateEditor({ operationId: 'open-editor', templateId: saved.id, version: 1, title: saved.title })
    expect(reopened.workspaceItemId).toBe(draft.workspaceItemId)
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(1)
    await restarted.prepareCanvasTemplate({ operationId: 'update-draft', workspaceItemId: draft.workspaceItemId, expectedGraphRevision: workflow.revision, templateId: saved.id, expectedTemplateRevision: 1, metadata: templateTestMetadata('Updated archive'), includeExamples: true })
    expect((await restarted.commitCanvasTemplateSave('update-draft')).version).toBe(2)
    await expect(restarted.prepareCanvasTemplate({ operationId: 'stale-editor', workspaceItemId: draft.workspaceItemId, expectedGraphRevision: workflow.revision, templateId: saved.id, expectedTemplateRevision: 1, metadata: templateTestMetadata('Stale edit'), includeExamples: true })).rejects.toMatchObject({ code: 'template_revision_conflict' })
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('opens an imported template in exactly one durable editing Canvas and defaults new saves to all history', async () => {
    const f = await fixture()
    const imported = await f.service.inspectCanvasTemplateImport({ operationId: 'full-import', format: 'folder', folderId: null })
    expect(imported!.includesExamples).toBe(true)
    const saved = await f.service.commitCanvasTemplateSave('full-import')
    const request = { operationId: 'editor-one', templateId: saved.id, version: 1, title: saved.title }
    const [first, same] = await Promise.all([f.service.openCanvasTemplateEditor(request), f.service.openCanvasTemplateEditor({ ...request, operationId: 'editor-two' })])
    expect(first.workspaceItemId).toBe(same.workspaceItemId)
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(1)
    const restarting = f.createService()
    expect((await restarting.openCanvasTemplateEditor({ ...request, operationId: 'editor-three' })).workspaceItemId).toBe(first.workspaceItemId)
    const receipt = (await f.data.readStrict()).workspaceImportReceipts!.find((receipt) => receipt.workspaceItemId === first.workspaceItemId)!
    const workflow = await f.repository.getWorkflow(receipt.workflowId)
    const capture = await restarting.prepareCanvasTemplate({ operationId: 'default-full-save', workspaceItemId: first.workspaceItemId, expectedGraphRevision: workflow.revision, metadata: templateTestMetadata('Full snapshot') })
    expect(capture.includesExamples).toBe(true)
    expect(capture.outputCount).toBe(imported!.outputCount)
    await expect(restarting.createCanvasTemplateDraft({ operationId: 'invalid-folder-draft', folderId: 'missing-folder', title: 'Invalid draft' })).rejects.toMatchObject({ code: 'template_folder_missing' })
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(1)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('purges every template version while independent Canvas results and shared originals remain usable', async () => {
    const f = await fixture(), source = await f.importSource()
    await f.service.prepareCanvasTemplate({ operationId: 'capture-purge', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Purge archive'), includeExamples: true })
    const saved = await f.service.commitCanvasTemplateSave('capture-purge')
    await f.service.prepareCanvasTemplateInstance({ operationId: 'independent-purge', templateId: saved.id, version: 1, title: 'Independent' })
    await f.service.prepareCanvasTemplateExport({ operationId: 'export-before-purge', templateId: saved.id, version: 1, format: 'zip' })
    await f.service.mutateWorkbenchTemplates({ operationId: 'trash-purge', type: 'trash', ids: [saved.id], expectedRevisions: [1] })
    const purge = { operationId: 'purge-archive', type: 'purge' as const, ids: [saved.id], expectedRevisions: [2] }
    await expect(f.service.mutateWorkbenchTemplates(purge)).rejects.toMatchObject({ code: 'template_operation_in_progress' })
    const independent = await f.projects.transfers.publish({ operationId: 'independent-purge' }), before = await f.projects.results.list(independent.workflow.id)
    await expect(f.service.mutateWorkbenchTemplates(purge)).rejects.toMatchObject({ code: 'template_operation_in_progress' })
    await f.service.cancelTemplateOperation('export-before-purge')
    await f.service.mutateWorkbenchTemplates(purge)
    expect(await f.store.workbench({ type: 'templateVersion', input: { id: saved.id } })).toBeUndefined()
    expect(await f.projects.transfers.exports()).toEqual([])
    expect((await f.service.listWorkbenchTemplateOperations()).some((operation) => operation.operationId === 'capture-purge')).toBe(false)
    expect(await f.projects.results.list(independent.workflow.id)).toEqual(before)
    expect(await f.repository.getWorkflow(independent.workflow.id)).toEqual(independent.workflow)
    expect((await f.service.getCanvasTemplateEditContext(source.workspaceItemId))?.templateId).toBeUndefined()
    await expect(f.service.commitCanvasTemplateSave('capture-purge')).rejects.toMatchObject({ code: 'template_purged' })
    await f.projects.collector.collect({ operationId: 'reexport-independent', workspaceItemId: independent.workspaceItemId, expectedRevision: independent.workflow.revision, signal: new AbortController().signal })
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('creates a genuinely empty reusable blueprint without manufacturing a live Canvas or usage', async () => {
    const f = await fixture(), request = { operationId: 'blank-template', metadata: templateTestMetadata('空白模板') }
    const [first, concurrent] = await Promise.all([f.service.createBlankCanvasTemplate(request), f.service.createBlankCanvasTemplate(request)])
    expect(first.id).toBe(concurrent.id)
    expect(first).toMatchObject({ kind: 'canvas', nodeCount: 0, version: 1 })
    const detail = await f.service.getWorkbenchTemplate(first.id)
    expect(detail.canvas).toMatchObject({ nodeCount: 0, edgeCount: 0, outputCount: 0, originalBytes: 0, includesExamples: false })
    expect((await f.data.readStrict()).workspaceItems).toEqual([])
    expect((await f.database.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('freezes a Canvas revision before confirmation and does not include edits made afterward', async () => {
    const f = await fixture(), source = await f.importSource()
    const request = { operationId: 'capture-A', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('冻结画板'), includeExamples: true }
    const captured = await f.service.prepareCanvasTemplate(request)
    expect(captured).toMatchObject({ state: 'captured', sourceKind: 'canvas', graphRevision: source.workflow.revision })
    const before = (await f.store.workbench({ type: 'getOperation', input: { id: request.operationId } }))!
    const frozen = JSON.stringify(before.privateData)
    await f.repository.saveWorkflow({ workflow: { ...source.workflow, name: 'New name after capture', nodes: source.workflow.nodes.map((node) => node.type === 'text_generation' ? { ...node, data: { ...node.data, prompt: 'A later prompt must not enter this template' } } : node) }, expectedRevision: source.workflow.revision })
    expect(await f.service.prepareCanvasTemplate(request)).toEqual(captured)
    expect(JSON.stringify((await f.store.workbench({ type: 'getOperation', input: { id: request.operationId } }))!.privateData)).toBe(frozen)
    const saved = await f.service.commitCanvasTemplateSave(request.operationId)
    const version = await f.store.workbench({ type: 'templateVersion', input: { id: saved.id, version: 1 } })
    expect(JSON.stringify(version!.bundle)).not.toContain('A later prompt must not enter this template')
    expect(version!.summary.preview?.nodes.map(node => ({ id: node.id, x: node.x, y: node.y }))).toEqual(version!.bundle.canvas.nodes.map(node => ({ id: node.id, x: node.position.x, y: node.position.y })))
    expect(saved.preview).toEqual(version!.summary.preview)
    expect((await f.createService().getWorkbenchTemplate(saved.id)).canvas?.preview).toEqual(version!.summary.preview)
    expect(JSON.stringify(version!.summary.preview)).not.toContain('A later prompt must not enter this template')
    expect(() => validateCanvasTemplateBundle(version!.bundle)).not.toThrow()
    expect((await f.service.getCanvasTemplateSave(request.operationId))!.state).toBe('completed')
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it.each(['version_ack', 'complete_ack'] as const)('resolves %s from the committed version receipt without creating another template or version', async (phase) => {
    const f = await fixture(), source = await f.importSource()
    const request = { operationId: 'capture-A', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Stable template'), includeExamples: false }
    await f.service.prepareCanvasTemplate(request); f.fail(phase)
    await expect(f.service.commitCanvasTemplateSave(request.operationId)).rejects.toThrow('Injected')
    const restarted = f.createService()
    const saved = await restarted.commitCanvasTemplateSave(request.operationId)
    const repeated = await restarted.commitCanvasTemplateSave(request.operationId)
    expect(repeated.id).toBe(saved.id)
    expect((await restarted.queryWorkbenchTemplates({ kind: 'canvas' })).total).toBe(1)
    expect((await restarted.getWorkbenchTemplate(saved.id)).versions).toHaveLength(1)
    expect((await restarted.getCanvasTemplateSave(request.operationId))!.state).toBe('completed')
  })
  it('creates two independent mutable Canvas instances with distinct graph and historical-result IDs', async () => {
    const f = await fixture(), source = await f.importSource()
    await f.service.prepareCanvasTemplate({ operationId: 'capture-template', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Reusable four-media canvas'), includeExamples: true })
    const template = await f.service.commitCanvasTemplateSave('capture-template')
    const frozen = await f.store.workbench({ type: 'templateVersion', input: { id: template.id } })
    const aRequest = { operationId: 'instance-A', templateId: template.id, version: 1, title: 'A 工作副本' }
    const bRequest = { operationId: 'instance-B', templateId: template.id, version: 1, title: 'B 工作副本' }
    await f.service.prepareCanvasTemplateInstance(aRequest); await f.service.prepareCanvasTemplateInstance(bRequest)
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(1)
    const a = await f.projects.transfers.publish({ operationId: aRequest.operationId, title: aRequest.title })
    const b = await f.projects.transfers.publish({ operationId: bRequest.operationId, title: bRequest.title })
    expect(a.workspaceItemId).not.toBe(b.workspaceItemId)
    expect(a.workflow.nodes.some((node) => b.workflow.nodes.some((other) => other.id === node.id))).toBe(false)
    expect(a.workflow.edges.some((edge) => b.workflow.edges.some((other) => other.id === edge.id))).toBe(false)
    expect(a.workflow.groups).toHaveLength(1); expect(b.workflow.groups).toHaveLength(1)
    expect((a.workflow.groups ?? []).some((group) => (b.workflow.groups ?? []).some((other) => other.id === group.id))).toBe(false)
    const aResults = await f.projects.results.list(a.workflow.id), bResults = await f.projects.results.list(b.workflow.id)
    expect(aResults).toHaveLength(5); expect(bResults).toHaveLength(5)
    expect(aResults.some((snapshot) => bResults.some((other) => other.id === snapshot.id))).toBe(false)
    const edited = await f.repository.saveWorkflow({ workflow: { ...a.workflow, name: 'Only A changed', nodes: a.workflow.nodes.map((node) => node.type === 'text_generation' ? { ...node, data: { ...node.data, prompt: 'A-only edited prompt' } } : node) }, expectedRevision: a.workflow.revision })
    expect(edited.name).toBe('Only A changed')
    const restarted = new WorkflowRepository({ dataDirectory: f.dataDirectory, assertProjectExists: (id) => f.data.assertExistingWorkflowOwner(id) })
    expect(await restarted.getWorkflow(b.workflow.id)).toEqual(b.workflow)
    expect(await f.store.workbench({ type: 'templateVersion', input: { id: template.id } })).toEqual(frozen)
    await f.service.mutateWorkbenchTemplates({ operationId: 'trash-template', type: 'trash', ids: [template.id], expectedRevisions: [template.revision] })
    expect(await restarted.getWorkflow(b.workflow.id)).toEqual(b.workflow)
    expect(await f.projects.results.list(b.workflow.id)).toEqual(bResults)
    expect((await f.database.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
    expect((await f.data.readStrict()).tasks).toEqual([])
    expect((await f.data.readStrict()).imageTasks).toEqual([])
    expect(f.notCalled).not.toHaveBeenCalled()
    expect((await f.service.prepareCanvasTemplateInstance(aRequest)).published!.workspaceItemId).toBe(a.workspaceItemId)
    await expect(f.service.prepareCanvasTemplateInstance({ ...aRequest, operationId: 'new-instance-after-trash' })).rejects.toMatchObject({ code: 'template_unavailable' })
  })
  it('preserves pinned originals without including unrelated optional example selections', async () => {
    const f = await fixture(), source = await f.importSource()
    const captured = await f.service.prepareCanvasTemplate({ operationId: 'structure-only', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Structure only'), includeExamples: false })
    expect(captured.includesExamples).toBe(false)
    expect(captured.outputCount).toBeLessThan(f.original.bundle.results.reduce((sum, snapshot) => sum + snapshot.outputs.length, 0))
    expect(captured.requiredSlots.some((slot) => slot.reason === 'example_not_included' && !slot.required)).toBe(true)
    expect(captured.requiredSlots.filter((slot) => slot.reason === 'rebind_model')).toHaveLength(4)
    const template = await f.service.commitCanvasTemplateSave('structure-only')
    const version = await f.store.workbench({ type: 'templateVersion', input: { id: template.id } })
    const pinned = version!.bundle.canvas.edges.find((edge) => edge.binding?.mode === 'imported')!
    expect(pinned.binding!.mode).toBe('imported')
    expect(() => validateCanvasTemplateBundle(version!.bundle)).not.toThrow()
    expect(version!.bundle.inputs.map((input) => input.kind).sort()).toEqual(['image', 'markdown'])
  })
  it.each(['folder', 'zip'] as const)('round-trips the immutable template through %s with version, metadata, required slots and original bytes', async (format) => {
    const f = await fixture()
    f.picker(format === 'folder' ? f.sourceFolder : f.sourceZip)
    const inspection = await f.service.inspectCanvasTemplateImport({ operationId: 'import-template', format, folderId: null, includeExamples: true })
    expect(inspection).toMatchObject({ sourceKind: 'package', graphRevision: null, state: 'captured' })
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(0)
    const saved = await f.service.commitCanvasTemplateSave('import-template')
    const metadata = { ...templateTestMetadata('Portable template'), description: '保留元数据和镜头必填项。', tags: ['roundtrip'], favorite: false }
    const changed = await f.service.mutateWorkbenchTemplates({ operationId: 'update-template-meta', type: 'metadata', id: saved.id, expectedRevision: saved.revision, metadata })
    expect(changed.templateIds).toEqual([saved.id])
    const exported = await f.service.prepareCanvasTemplateExport({ operationId: 'export-template', templateId: saved.id, version: 1, format })
    const destination = join(f.exportDirectory, format === 'folder' ? 'Portable template.hoodproject' : 'Template.hoodproject'); f.destination(destination); if (format === 'folder') f.picker(f.exportDirectory)
    const exportResult = await f.projects.transfers.export({ operationId: exported.operationId, workspaceItemId: exported.workspaceItemId, expectedRevision: exported.graphRevision, format, allowExternalDependencies: true, confirmedExternalDependencyIds: exported.externalDependencies.map(item => item.id) })
    expect(exportResult.cancelled).toBe(false)
    const stage = await stageProjectContainer(destination, join(f.root, 'verify-export'))
    const bundle = await validateStagedPortableProject(stage)
    expect(bundle.manifest.blueprint).toMatchObject({ format: 'hoodmagic-canvas-template/1', version: 1, description: metadata.description, tags: metadata.tags, favorite: false })
    expect(bundle.manifest.blueprint!.requiredSlots).toHaveLength(inspection!.requiredSlots.length)
    await stage.dispose()
    f.picker(destination)
    const second = await f.service.inspectCanvasTemplateImport({ operationId: 'import-exported-template', format, folderId: null, includeExamples: true })
    const copy = await f.service.commitCanvasTemplateSave(second!.operationId)
    expect(copy.id).not.toBe(saved.id)
    expect(copy).toMatchObject(metadata)
    const originalVersion = await f.store.workbench({ type: 'templateVersion', input: { id: saved.id } }), copyVersion = await f.store.workbench({ type: 'templateVersion', input: { id: copy.id } })
    expect(copyVersion!.bundle.manifest.files.filter((file) => file.path.startsWith('blobs/'))).toEqual(originalVersion!.bundle.manifest.files.filter((file) => file.path.startsWith('blobs/')))
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(0)
    expect((await f.database.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('cancelled capture leaves no template version and does not remove the source Canvas or shared originals', async () => {
    const f = await fixture(), source = await f.importSource()
    await f.service.prepareCanvasTemplate({ operationId: 'cancel-template', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Cancelled'), includeExamples: true })
    await f.service.cancelTemplateOperation('cancel-template')
    expect((await f.service.getCanvasTemplateSave('cancel-template'))!.state).toBe('cancelled')
    expect((await f.service.queryWorkbenchTemplates({})).total).toBe(0)
    expect(await f.repository.getWorkflow(source.workflow.id)).toEqual(source.workflow)
    const roots = await f.store.workbench({ type: 'listManagedRoots', input: {} })
    expect(roots.length).toBe(f.original.originals.length)
    for (const root of roots) expect((await f.library.managed.resolve(root.id)).content.sha256).toBe(root.sha256)
  })
  it('committed template versions survive deletion of the original exported package and service restart', async () => {
    const f = await fixture(); f.picker(f.sourceZip)
    await f.service.inspectCanvasTemplateImport({ operationId: 'independent-template', format: 'zip', folderId: null, includeExamples: true })
    const saved = await f.service.commitCanvasTemplateSave('independent-template')
    await rm(f.sourceZip)
    const restarted = f.createService()
    await restarted.prepareCanvasTemplateInstance({ operationId: 'offline-instance', templateId: saved.id, version: saved.version, title: 'Offline instance' })
    const published = await f.projects.transfers.publish({ operationId: 'offline-instance' })
    expect(published.workflow.nodes).toHaveLength(f.original.bundle.canvas.nodes.length)
    for (const asset of (await f.data.readStrict()).assetCache.items) if (asset.localFilePath) expect((await readFile(asset.localFilePath)).length).toBeGreaterThan(0)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
})

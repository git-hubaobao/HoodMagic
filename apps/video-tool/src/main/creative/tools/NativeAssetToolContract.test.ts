import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { templateServiceTestFixture, templateTestMetadata } from '../../workbench/templates/templateServiceTestFixture'
import { WorkbenchLibraryService } from '../../workbench/library/WorkbenchLibraryService'
import { nativeAssetToolFields, nativeAssetToolInputSchemas, validateNativeAssetToolInput } from './NativeAssetToolContract'
import { nativeCanvasTestCatalog } from './NativeCanvasTestFixtures'
import { projectNativeChatCanvasResult, validateNativeChatCanvasResult } from './NativeChatCanvasResultSchemas'

const check = (tool: string, input: unknown): unknown => {
  const output = projectNativeChatCanvasResult(tool, input)
  validateNativeChatCanvasResult(tool, output)
  return output
}
const rejectedAt = (tool: string, value: Record<string, unknown>, field: string) => {
  expect(() => validateNativeAssetToolInput(tool, value)).toThrow(expect.objectContaining({ path: field, effect: 'none', category: 'parameter' }))
}
describe('closed native assets, templates and public catalog contracts', () => {
  it('requires each semantic library mutation and exact revision arrays before service execution', () => {
    expect(nativeAssetToolInputSchemas.library_mutate!.oneOf).toHaveLength(9)
    expect(nativeAssetToolFields.library_mutate!.type).toHaveProperty('enum')
    validateNativeAssetToolInput('library_mutate', { type: 'create_folder', scope: { kind: 'local' }, parentId: null, name: 'Local' })
    validateNativeAssetToolInput('library_mutate', { type: 'rename_entry', entryId: 'entry', expectedRevision: 2, title: 'Human editable' })
    rejectedAt('library_mutate', { type: 'rename_entry', entryId: 'entry', title: 'Omitted revision' }, '$.expectedRevision')
    rejectedAt('library_mutate', { type: 'rename_entry', entryId: 'entry', expectedRevision: 2, title: 'Rename', scope: { kind: 'local' } }, '$.scope')
    rejectedAt('library_mutate', { type: 'move_placements', placementIds: ['p1', 'p2'], expectedRevisions: [2], folderId: null }, '$.expectedRevisions')
    rejectedAt('library_mutate', { type: 'trash_placements', placementIds: ['p1', 'p1'], expectedRevisions: [2, 2] }, '$.placementIds')
    rejectedAt('library_mutate', { type: 'delete_folder', folderId: 'folder', expectedRevision: 1, mode: 'trash_contents', confirmedPlacementCount: 2, expectedImpactFingerprint: 'unreviewed' }, '$.expectedImpactFingerprint')
  })
  it('closes scope, metadata, destination and native grant inputs with field diagnostics', () => {
    rejectedAt('library_search', { scope: { kind: 'local', apiKey: 'forged' } }, '$.scope.apiKey')
    rejectedAt('project_canvas_import_inspect', { format: 'zip', destination: { kind: 'current_canvas', workspaceItemId: 'canvas', workflowId: 'graph' } }, '$.destination.expectedRevision')
    rejectedAt('library_import', { grantId: 'grant', relativePaths: ['../outside.png'] }, '$.relativePaths[0]')
    rejectedAt('library_import', { grantId: 'grant', relativePaths: ['C:\\private\\source.png'] }, '$.relativePaths[0]')
    rejectedAt('template_save_prepare', { workspaceItemId: 'canvas', expectedGraphRevision: 1, metadata: { ...templateTestMetadata('Save'), privatePath: 'forged' } }, '$.metadata.privatePath')
    rejectedAt('template_save_prepare', { workspaceItemId: 'canvas', expectedGraphRevision: 1, metadata: templateTestMetadata('Save'), templateId: 'template' }, '$.expectedTemplateRevision')
    rejectedAt('template_save_prepare', { workspaceItemId: 'canvas', expectedGraphRevision: 1, metadata: { ...templateTestMetadata('Save'), description: '中'.repeat(3000) } }, '$.metadata.description')
    rejectedAt('template_read', { templateId: 'template', version: 0 }, '$.version')
    validateNativeAssetToolInput('template_apply', { templateId: 'template', version: 1, title: 'Merge', destination: { kind: 'current_canvas', workspaceItemId: 'canvas', workflowId: 'graph', expectedRevision: 2 } })
    rejectedAt('template_apply', { templateId: 'template', version: 1, title: 'Merge', destination: { kind: 'current_canvas', workspaceItemId: 'canvas', workflowId: 'graph' } }, '$.destination.expectedRevision')
    rejectedAt('template_apply', { templateId: 'template', version: 1, title: 'Merge', destination: { kind: 'new_canvas', workflowId: 'forged' } }, '$.destination.workflowId')
    validateNativeAssetToolInput('template_apply', { templateId: 'template', version: 1, title: 'Recompute', slotBindings: [{ slotId: 'main-video', assetId: 'prepared' }] })
    rejectedAt('template_apply', { templateId: 'template', version: 1, title: 'Recompute', slotBindings: [{ slotId: 'main-video', assetId: 'prepared', operationId: 'old-job' }] }, '$.slotBindings[0].operationId')
    rejectedAt('models_available', { apiKey: 'forged' }, '$.apiKey')
  })
  it('validates real local library text, folders, rename, image import receipts, exact prepared assets and original preview without disclosing paths', async () => {
    const f = await templateServiceTestFixture()
    try {
      const folder = await f.library.mutate({ operationId: 'schema-folder', type: 'create_folder', scope: { kind: 'local' }, parentId: null, name: 'Native folder' })
      check('library_mutate', folder)
      const entry = await f.library.createText({ operationId: 'schema-text', title: 'Editable original', content: 'Real text 原文', format: 'markdown', folderId: folder.folderId! })
      check('library_text', entry)
      check('library_mutate', await f.library.mutate({ operationId: 'schema-rename', type: 'rename_entry', entryId: entry.id, expectedRevision: entry.revision, title: 'Human rename' }))
      const page = await f.library.list({ scope: { kind: 'local' }, category: 'text', folderId: folder.folderId! })
      check('library_search', page)
      const row = page.items[0]!
      expect(check('library_preview', await f.library.preview(row.entry.id, row.placement.id))).toMatchObject({ text: 'Real text 原文', entry: { title: 'Human rename' } })
      const imagePath = path.join(f.root, 'schema-source.png')
      await writeFile(imagePath, await sharp({ create: { width: 8, height: 9, channels: 3, background: '#123456' } }).png().toBuffer())
      const batch = await f.library.importGranted({ operationId: 'schema-import', target: { scope: { kind: 'local' }, folderId: null } }, [{ kind: 'path', path: imagePath }])
      if (!batch) throw new Error('Expected the selected actual file import batch.')
      check('library_import', batch)
      await vi.waitFor(async () => expect((await f.library.batches.get(batch.id)).state).toBe('completed'))
      check('library_imports', await f.library.imports())
      const images = await f.library.list({ scope: { kind: 'local' }, category: 'image' }), selected = images.items[0]!
      const adopter = new WorkbenchLibraryService({ ...f.library.dependencies, transactData: update => f.data.transact(update) })
      const asset = await adopter.prepareAsset({ entryId: selected.entry.id, placementId: selected.placement.id, expectedEntryRevision: selected.entry.revision, expectedPlacementRevision: selected.placement.revision })
      await adopter.dispose()
      expect((await f.data.readStrict()).assetCache.items.find(item => item.id === asset.id)!.localFilePath).toBeTruthy()
      const projected = check('library_prepare_asset', { ...asset, objectStorageKey: 'private/key', objectStorageConnectionId: 'private-connection', url: 'https://private.invalid?signature=secret' })
      expect(projected).toMatchObject({ id: asset.id, contentHash: asset.contentHash, assetType: 'Image' })
      expect(JSON.stringify(projected)).not.toMatch(/private|assetUrl|localFilePath|objectStorage|thumbnailUrl|https:/u)
      expect(check('library_preview', await f.library.preview(selected.entry.id, selected.placement.id))).not.toHaveProperty('mediaUrl')
      expect(f.notCalled).not.toHaveBeenCalled()
    } finally { await f.close() }
  })
  it('validates actual template preparation, immutable read, instance/import and portable export contracts', async () => {
    const f = await templateServiceTestFixture()
    try {
      const source = await f.importSource('schema-template-source')
      check('project_publish_canvas', source)
      const preparation = await f.service.prepareCanvasTemplate({ operationId: 'schema-template-save', workspaceItemId: source.workspaceItemId, expectedGraphRevision: source.workflow.revision, metadata: templateTestMetadata('Schema template'), includeExamples: true })
      check('template_save_prepare', preparation)
      const saved = await f.service.commitCanvasTemplateSave(preparation.operationId)
      check('template_save_commit', saved)
      check('template_read', await f.service.getWorkbenchTemplate(saved.id, saved.version))
      check('template_search', await f.service.queryWorkbenchTemplates({ kind: 'canvas', limit: 1 }))
      const instance = await f.service.prepareCanvasTemplateInstance({ operationId: 'schema-template-instance', templateId: saved.id, version: saved.version, title: 'Editable instance' })
      check('template_apply', instance)
      check('project_canvas_import_read', await f.projects.transfers.get(instance.operationId))
      check('project_canvas_import_inspect', undefined)
      check('project_publish_canvas', await f.projects.transfers.publish({ operationId: instance.operationId }))
      check('project_canvas_export_prepare', await f.projects.transfers.prepareExport({ operationId: 'schema-export', workspaceItemId: source.workspaceItemId, expectedRevision: source.workflow.revision, format: 'zip' }))
      expect(f.notCalled).not.toHaveBeenCalled()
    } finally { await f.close() }
  })
  it('projects configured models and nested capabilities without URL, credential or endpoint additions', () => {
    const raw = { ...nativeCanvasTestCatalog, privateCredential: 'secret', models: nativeCanvasTestCatalog.models.map(model => ({ ...model, apiKey: 'secret', baseUrl: 'https://private.invalid', capabilities: { ...model.capabilities, endpointConfig: { apiKey: 'secret' }, privateBaseUrl: 'https://private.invalid' } })) }
    const projected = check('models_available', raw)
    expect(projected).toEqual(nativeCanvasTestCatalog)
    expect(JSON.stringify(projected)).not.toMatch(/apiKey|private|https:|endpointConfig/u)
  })
})

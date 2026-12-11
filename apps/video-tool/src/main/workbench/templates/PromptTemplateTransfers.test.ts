import { lstat, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parsePurePromptTemplatePack } from '../../../shared/workbench/promptTemplatePack'
import { templateServiceTestFixture, templateTestMetadata } from './templateServiceTestFixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })
const longPrompt = `  第一行 {{人物}}\r\n${'Long prompt line / 长提示词。 '.repeat(900)}\nKeep ${'${shot}'} literal.  `
const pack = () => ({ format: 'hoodmagic-text-templates', formatVersion: 1, title: 'Test prompt pack', folders: [{ id: 'root', name: '父目录', parentId: null, position: 0 }, { id: 'child', name: '子目录', parentId: 'root', position: 0 }], templates: [{ id: 'template-A', title: '长文本', description: '保留原文', tags: ['文本'], favorite: true, folderId: 'child', prompt: longPrompt }] })
async function fixture() {
  const f = await templateServiceTestFixture(); cleanups.push(f.close)
  const packPath = join(f.root, 'prompts.json'); await writeFile(packPath, JSON.stringify(pack()), 'utf8'); f.picker(packPath)
  return { ...f, packPath }
}
const importPack = async (f: Awaited<ReturnType<typeof fixture>>, operationId = 'prompt-import-A') => {
  const inspected = await f.service.inspectPromptTemplateImport(operationId)
  expect(inspected).toMatchObject({ state: 'inspected', templateCount: 1, folderCount: 2 })
  return f.service.publishPromptTemplateImport(operationId)
}

describe('pure prompt template import, export and original text copying', () => {
  it('migrates legacy preview originals through service startup and keeps them after the source asset is removed and the service restarts', async () => {
    const f = await fixture()
    await f.importSource()
    const asset = (await f.data.readStrict()).assetCache.items.find((item) => item.assetType === 'Image')!
    const legacy = { id: 'legacy-with-preview', title: '旧模板', prompt: '  {{subject}} 原样\r\n', tags: ['旧标签'], isFavorite: true, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z', mediaKind: 'image', templateType: 'reference_to_image', source: 'user', variables: [{ key: 'subject', label: '主体', defaultValue: '不要替换' }], recommendedParams: { size: '1024x1024' }, previewImageAssetId: asset.id }
    f.setLegacy({ categories: [], templates: [legacy] })
    expect((await f.service.queryWorkbenchTemplates({})).total).toBe(1)
    const stored = await f.store.workbench({ type: 'templateGet', input: { id: legacy.id } })
    expect(stored!.prompt).toBe(legacy.prompt)
    expect(stored!.privateLegacyCompatibility).toMatchObject({ original: legacy, preservedOriginals: [{ assetId: asset.id, availability: 'available' }] })
    const compatibility = stored!.privateLegacyCompatibility as { preservedOriginals: { contentId: string }[] }
    const contentId = compatibility.preservedOriginals[0]!.contentId
    const retained = await f.library.managed.resolve(contentId)
    const bytes = await readFile(retained.filePath)
    await f.data.transact((data) => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.filter((item) => item.id !== asset.id) } }))
    await rm(asset.localFilePath!)
    const restarted = f.createService()
    expect((await restarted.queryWorkbenchTemplates({})).total).toBe(1)
    expect((await restarted.getWorkbenchTemplate(legacy.id)).prompt).toBe(legacy.prompt)
    expect(await readFile((await f.library.managed.resolve(contentId)).filePath)).toEqual(bytes)
    expect(await f.store.workbench({ type: 'templateGet', input: { id: legacy.id } })).toEqual(stored)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('preserves long UTF-8, CRLF, surrounding whitespace and variable-looking text without executing it', async () => {
    const f = await fixture()
    const imported = await importPack(f)
    const template = await f.service.getWorkbenchTemplate(imported.templateIds![0]!)
    expect(template.prompt).toBe(longPrompt)
    expect(template.template).toMatchObject({ kind: 'prompt', favorite: true, tags: ['文本'], description: '保留原文' })
    expect((await f.service.queryWorkbenchTemplates({})).folders).toHaveLength(2)
    expect((await f.data.readStrict()).workspaceItems).toHaveLength(0)
    expect(f.notCalled).not.toHaveBeenCalled()
    expect((await f.database.canonicalUsage({ type: 'summary', input: { timezone: 'UTC' } })).totalAttempts).toBe(0)
  })
  it('uses the inspected snapshot after the original JSON is edited or removed', async () => {
    const f = await fixture()
    await f.service.inspectPromptTemplateImport('frozen-prompt-import')
    await writeFile(f.packPath, '{broken after inspection')
    const imported = await f.service.publishPromptTemplateImport('frozen-prompt-import')
    await rm(f.packPath)
    const repeated = await f.createService().publishPromptTemplateImport('frozen-prompt-import')
    expect(repeated.templateIds).toEqual(imported.templateIds)
    expect((await f.service.getWorkbenchTemplate(imported.templateIds![0]!)).prompt).toBe(longPrompt)
    expect((await f.service.queryWorkbenchTemplates({})).total).toBe(1)
  })
  it.each(['prompt_import_ack', 'complete_before', 'complete_ack'] as const)('recovers %s without duplicating templates or directory trees', async (phase) => {
    const f = await fixture()
    await f.service.inspectPromptTemplateImport('import-with-lost-reply'); f.fail(phase)
    await expect(f.service.publishPromptTemplateImport('import-with-lost-reply')).rejects.toThrow('Injected')
    const restarted = f.createService()
    const first = await restarted.publishPromptTemplateImport('import-with-lost-reply')
    const second = await restarted.publishPromptTemplateImport('import-with-lost-reply')
    expect(second.templateIds).toEqual(first.templateIds)
    expect((await restarted.queryWorkbenchTemplates({})).total).toBe(1)
    expect((await restarted.queryWorkbenchTemplates({})).folders).toHaveLength(2)
    expect((await restarted.getPromptTemplateImport('import-with-lost-reply'))!.state).toBe('completed')
  })
  it('rejects broken JSON and malformed strict packs without clearing the existing catalog', async () => {
    const f = await fixture(); await importPack(f)
    await writeFile(f.packPath, '{broken')
    await expect(f.service.inspectPromptTemplateImport('invalid-json')).rejects.toThrow()
    const injected = pack(); (injected.templates[0] as unknown as Record<string, unknown>).modelConfigId = 'must-not-change-current-model'
    await writeFile(f.packPath, JSON.stringify(injected))
    await expect(f.service.inspectPromptTemplateImport('invalid-extra-field')).rejects.toThrow()
    expect((await f.service.queryWorkbenchTemplates({})).total).toBe(1)
    expect(await f.store.workbench({ type: 'getOperation', input: { id: 'invalid-extra-field' } })).toBeUndefined()
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('cancels an inspected pack without importing or deleting the original file', async () => {
    const f = await fixture(), before = await readFile(f.packPath)
    await f.service.inspectPromptTemplateImport('cancelled-import')
    await f.service.cancelTemplateOperation('cancelled-import')
    expect((await f.service.getPromptTemplateImport('cancelled-import'))!.state).toBe('cancelled')
    await expect(f.service.publishPromptTemplateImport('cancelled-import')).rejects.toMatchObject({ code: 'template_operation_cancelled' })
    expect((await f.service.queryWorkbenchTemplates({})).total).toBe(0)
    expect(await readFile(f.packPath)).toEqual(before)
  })
  it('exports exact prompt text and the selected folder ancestry, not runtime or legacy configuration', async () => {
    const f = await fixture(), imported = await importPack(f), id = imported.templateIds![0]!
    const path = join(f.exportDirectory, 'Prompts.json'); f.destination(path)
    expect(await f.service.exportPromptTemplates({ operationId: 'export-prompts', templateIds: [id], name: 'Reusable prompts' })).toEqual({ cancelled: false, count: 1 })
    const bytes = await readFile(path, 'utf8'), exported = parsePurePromptTemplatePack(JSON.parse(bytes))
    expect(exported.templates[0]!.prompt).toBe(longPrompt)
    expect(exported.folders).toHaveLength(2)
    expect(bytes).not.toMatch(/modelConfigId|credential|privateLegacyCompatibility|localFilePath/)
    expect(await readdir(f.exportDirectory)).toEqual(['Prompts.json'])
    f.picker(path); const copied = await importPack(f, 'reimport-prompts')
    expect(copied.templateIds).not.toEqual(imported.templateIds)
    expect((await f.service.getWorkbenchTemplate(copied.templateIds![0]!)).prompt).toBe(longPrompt)
  })
  it('freezes text before the save dialog and resumes that snapshot after the template is edited', async () => {
    const f = await fixture(), imported = await importPack(f), id = imported.templateIds![0]!, previous = await f.service.getWorkbenchTemplate(id)
    const request = { operationId: 'frozen-export', templateIds: [id], name: 'Frozen' }
    f.destination(undefined)
    expect(await f.service.exportPromptTemplates(request)).toEqual({ cancelled: true })
    await f.service.mutateWorkbenchTemplates({ type: 'save_prompt', operationId: 'edit-after-export-capture', id, expectedRevision: previous.template.revision, prompt: 'Later text', metadata: templateTestMetadata('Later title') })
    const path = join(f.exportDirectory, 'Frozen.json'); f.destination(path)
    await f.createService().exportPromptTemplates(request)
    expect(parsePurePromptTemplatePack(JSON.parse(await readFile(path, 'utf8'))).templates[0]!.prompt).toBe(longPrompt)
    expect((await f.service.getWorkbenchTemplate(id)).prompt).toBe('Later text')
  })
  it.each(['complete_before', 'complete_ack'] as const)('verifies the published prompt export after %s rather than overwriting or labelling it cancelled', async (phase) => {
    const f = await fixture(), imported = await importPack(f)
    const path = join(f.exportDirectory, 'Accepted.json'); f.destination(path)
    const request = { operationId: 'accepted-prompt-export', templateIds: imported.templateIds!, name: 'Accepted' }
    f.fail(phase)
    await expect(f.service.exportPromptTemplates(request)).rejects.toThrow('Injected')
    const before = await lstat(path), bytes = await readFile(path)
    const restarted = f.createService()
    await restarted.cancelTemplateOperation(request.operationId)
    expect(await restarted.exportPromptTemplates(request)).toEqual({ cancelled: false, count: 1 })
    expect((await lstat(path)).mtimeMs).toBe(before.mtimeMs)
    expect(await readFile(path)).toEqual(bytes)
    expect(await readdir(f.exportDirectory)).toEqual(['Accepted.json'])
    expect((await restarted.listWorkbenchTemplateOperations()).find((operation) => operation.operationId === request.operationId)!.state).toBe('completed')
  })
  it('creates an independent prompt from a library text original; renaming or trashing either does not alter the other', async () => {
    const f = await fixture()
    const text = await f.library.createText({ operationId: 'library-original', title: '原始文本', content: longPrompt, format: 'plain', folderId: null })
    const stored = await f.library.sources.requireEntry(text.id), placement = stored.placements[0]!
    const request = { operationId: 'copy-original-as-template', entryId: text.id, placementId: placement.id, metadata: templateTestMetadata('模板副本') }
    const copied = await f.service.createPromptTemplateFromLibrary(request)
    expect((await f.service.getWorkbenchTemplate(copied.id)).prompt).toBe(longPrompt)
    await f.service.mutateWorkbenchTemplates({ operationId: 'edit-template-copy', type: 'save_prompt', id: copied.id, expectedRevision: copied.revision, prompt: 'Only template changed', metadata: templateTestMetadata('修改模板') })
    expect((await f.library.preview(text.id, placement.id)).text).toBe(longPrompt)
    await f.library.mutate({ operationId: 'trash-source-text', type: 'trash_placements', placementIds: [placement.id], expectedRevisions: [placement.revision] })
    const repeated = await f.service.createPromptTemplateFromLibrary(request)
    expect(repeated.id).toBe(copied.id)
    expect((await f.service.getWorkbenchTemplate(copied.id)).prompt).toBe('Only template changed')
    expect((await f.service.queryWorkbenchTemplates({})).total).toBe(1)
  })
})

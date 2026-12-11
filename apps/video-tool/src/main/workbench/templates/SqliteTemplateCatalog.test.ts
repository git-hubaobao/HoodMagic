import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { TemplateMetadataInput, WorkbenchTemplateMutation } from '../../../shared/workbench/templates'
import { parsePurePromptTemplatePack } from '../../../shared/workbench/promptTemplatePack'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { portableProjectTestFixture } from '../projects/PortableProjectTestFixture'
import { assemblePortableProject } from '../projects/PortableProjectAssembly'
import { validateCanvasTemplateBundle } from './validateCanvasTemplateBundle'
import type { LegacyTemplateMigration } from './TemplateStoreContracts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const metadata = (title = '模板 {{subject}}'): TemplateMetadataInput => ({ title, description: '文字说明', tags: ['摄影', '图像'], favorite: false, folderId: null })
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'hoodmagic-template-db-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const dbPath = join(root, 'generation.sqlite'), db = new SqliteGenerationRepository(dbPath); cleanup.push(() => db.close())
  const mutate = (input: Omit<WorkbenchTemplateMutation, 'operationId'> & { operationId?: string }) => db.workbench({ type: 'templateMutate', input: { ...input, operationId: input.operationId ?? randomUUID() } as WorkbenchTemplateMutation })
  const prompt = async (body = '拍摄 {{subject}}。\n{{literal}} 不应自动替换。', fields = metadata()) => { const receipt = await mutate({ type: 'save_prompt', prompt: body, metadata: fields } as WorkbenchTemplateMutation); return (await db.workbench({ type: 'templateGet', input: { id: receipt.templateIds[0]! } }))! }
  const folder = async (name: string, parentId: string | null = null) => (await mutate({ type: 'create_folder', name, parentId } as WorkbenchTemplateMutation)).folderId!
  return { root, dbPath, db, mutate, prompt, folder }
}
const legacy = (): LegacyTemplateMigration => ({
  folders: [{ legacyId: 'legacy-root', name: '旧文件夹', parentLegacyId: null, position: 0, compatibility: { id: 'legacy-root', extraCategoryField: 'retain-category-metadata' } }, { legacyId: 'legacy-child', name: '子文件夹', parentLegacyId: 'legacy-root', position: 1, compatibility: {} }],
  templates: [{ legacyId: 'legacy-prompt-A', title: '原始 {{subject}}', prompt: '{{subject}}\n{{unresolved}}', tags: ['未变标签'], favorite: true, categoryLegacyId: 'legacy-child', createdAt: '2026-08-01T00:00:00.000Z', retainedContentIds: [], compatibility: { mediaType: 'image', providerProfileId: 'old-provider', parameters: { size: '1024x1024', temperature: 0.3 }, variables: [{ name: 'subject', defaultValue: '不要代入' }], originalReferences: [{ assetId: 'old-asset-id' }], unknownFutureField: { keep: true } } }],
})

describe('independent prompt and immutable Canvas template storage', () => {
  it('atomically purges only confirmed trash, deduplicates retries and never remigrates purged legacy identities', async () => {
    const f = await fixture(), a = await f.prompt('A'), b = await f.prompt('B')
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'trash-A', type: 'trash', ids: [a.template.id], expectedRevisions: [1] } })
    const request = { operationId: 'purge-batch', type: 'purge' as const, ids: [a.template.id, b.template.id], expectedRevisions: [2, 1] }
    await expect(f.db.workbench({ type: 'templateMutate', input: request })).rejects.toMatchObject({ code: 'template_not_in_trash' })
    expect(await f.db.workbench({ type: 'templateGet', input: { id: a.template.id } })).toBeDefined()
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'trash-B', type: 'trash', ids: [b.template.id], expectedRevisions: [1] } })
    await expect(f.db.workbench({ type: 'templateMutate', input: request })).rejects.toMatchObject({ code: 'template_revision_conflict' })
    const accepted = { ...request, expectedRevisions: [2, 2] }, receipt = await f.db.workbench({ type: 'templateMutate', input: accepted })
    expect(await f.db.workbench({ type: 'templateMutate', input: accepted })).toEqual(receipt)
    expect((await f.db.workbench({ type: 'templateList', input: { trash: true } })).items).toEqual([])
    await f.db.workbench({ type: 'templateMigrateLegacy', input: legacy() })
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'trash-legacy', type: 'trash', ids: ['legacy-prompt-A'], expectedRevisions: [1] } })
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'purge-legacy', type: 'purge', ids: ['legacy-prompt-A'], expectedRevisions: [2] } })
    expect((await f.db.workbench({ type: 'templateMigrateLegacy', input: legacy() })).migratedTemplates).toBe(0)
    expect(await f.db.workbench({ type: 'templateGet', input: { id: 'legacy-prompt-A' } })).toBeUndefined()
  })
  it('rejects unpaired Unicode surrogates instead of silently replacing template text during UTF-8 persistence', async () => {
    const f = await fixture()
    await expect(f.prompt(`bad ${String.fromCharCode(0xd800)}`)).rejects.toMatchObject({ code: 'invalid_template_text' })
    expect((await f.db.workbench({ type: 'templateList', input: {} })).total).toBe(0)
  })
  it('bounds the complete folder depth when creating children or moving a subtree', async () => {
    const f = await fixture()
    let deepest: string | null = null
    for (let i = 0; i < 64; i++) deepest = await f.folder(`level-${i}`, deepest)
    await expect(f.folder('one-level-too-deep', deepest)).rejects.toMatchObject({ code: 'template_folder_tree_limit' })
    const root = await f.folder('Other root'); await f.folder('Subfolder', root)
    await expect(f.db.workbench({ type: 'templateMutate', input: { operationId: 'move-too-deep', type: 'move_folder', id: root, expectedRevision: 1, parentId: deepest, position: 0 } })).rejects.toMatchObject({ code: 'template_folder_tree_limit' })
    expect((await f.db.workbench({ type: 'templateList', input: {} })).folders.find((folder) => folder.id === root)?.parentId).toBeNull()
  })
  it('stores pure text literally, returns safe summary fields and reopens the same content', async () => {
    const f = await fixture(), text = '你好 🌏\r\n{{subject}} {{missing}}\n<script>not executed</script>'
    const item = await f.prompt(text)
    expect(item.prompt).toBe(text)
    expect(item.template).toMatchObject({ kind: 'prompt', version: 1, revision: 1, tags: ['摄影', '图像'], folderId: null, legacyCompatibility: false })
    const page = await f.db.workbench({ type: 'templateList', input: { search: '{{subject}}' } })
    expect(page.total).toBe(1)
    expect(page.items[0]).not.toHaveProperty('parameters')
    expect(page.items[0]).not.toHaveProperty('privateLegacyCompatibility')
    await f.db.close()
    const reopened = new SqliteGenerationRepository(f.dbPath); cleanup.push(() => reopened.close())
    expect((await reopened.workbench({ type: 'templateGet', input: { id: item.template.id } }))?.prompt).toBe(text)
  })
  it('deduplicates exactly the accepted mutation identity, not unrelated templates with equal content', async () => {
    const f = await fixture(), request = { operationId: 'accepted-save', type: 'save_prompt' as const, prompt: 'same body', metadata: metadata() }
    const first = await f.db.workbench({ type: 'templateMutate', input: request })
    expect(await f.db.workbench({ type: 'templateMutate', input: request })).toEqual(first)
    await expect(f.db.workbench({ type: 'templateMutate', input: { ...request, prompt: 'different' } })).rejects.toMatchObject({ code: 'operation_conflict' })
    await f.prompt('same body')
    expect((await f.db.workbench({ type: 'templateList', input: {} })).total).toBe(2)
  })
  it('prevents stale metadata and text saves without losing newer favorite, tags, or text', async () => {
    const f = await fixture(), item = await f.prompt('A')
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'newer-metadata', type: 'metadata', id: item.template.id, expectedRevision: 1, metadata: { ...metadata(), favorite: true, tags: ['新的标签'] } } })
    await expect(f.db.workbench({ type: 'templateMutate', input: { operationId: 'stale-save', type: 'save_prompt', id: item.template.id, expectedRevision: 1, prompt: 'B', metadata: metadata() } })).rejects.toMatchObject({ code: 'template_revision_conflict' })
    expect(await f.db.workbench({ type: 'templateGet', input: { id: item.template.id } })).toMatchObject({ prompt: 'A', template: { favorite: true, tags: ['新的标签'], revision: 2 } })
  })
  it('moves nested folder contents only after checking the exact confirmation count and retains trashed entries', async () => {
    const f = await fixture(), parent = await f.folder('Parent'), child = await f.folder('Child', parent)
    const a = await f.prompt('A', { ...metadata(), folderId: parent }), b = await f.prompt('B', { ...metadata('B'), folderId: child })
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'trash-b', type: 'trash', ids: [b.template.id], expectedRevisions: [1] } })
    expect(await f.db.workbench({ type: 'templateFolderImpact', input: { id: parent } })).toMatchObject({ templateCount: 2, activeTemplateCount: 1, folderCount: 1 })
    await expect(f.db.workbench({ type: 'templateMutate', input: { operationId: 'bad-delete', type: 'delete_folder', id: parent, expectedRevision: 1, mode: 'move_to_root', confirmedTemplateCount: 1 } })).rejects.toMatchObject({ code: 'template_folder_contents_changed' })
    expect((await f.db.workbench({ type: 'templateList', input: { folderId: parent, recursive: true } })).total).toBe(1)
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'delete-preserving', type: 'delete_folder', id: parent, expectedRevision: 1, mode: 'move_to_root', confirmedTemplateCount: 2 } })
    expect((await f.db.workbench({ type: 'templateList', input: {} })).folders).toEqual([])
    expect((await f.db.workbench({ type: 'templateGet', input: { id: a.template.id } }))?.template.folderId).toBeNull()
    expect((await f.db.workbench({ type: 'templateList', input: { trash: true } })).items).toHaveLength(1)
    const removed = await f.db.workbench({ type: 'templateGet', input: { id: b.template.id } })
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'restore-b', type: 'restore', ids: [b.template.id], expectedRevisions: [removed!.template.revision] } })
    expect((await f.db.workbench({ type: 'templateList', input: { folderId: null } })).total).toBe(2)
  })
  it('rejects folder cycles, duplicate current sibling names and stale cursors while permitting quoted SQL search as data', async () => {
    const f = await fixture(), a = await f.folder('A'), b = await f.folder('B', a)
    await expect(f.folder('A')).rejects.toMatchObject({ code: 'template_folder_name_exists' })
    await expect(f.db.workbench({ type: 'templateMutate', input: { operationId: 'cycle', type: 'move_folder', id: a, expectedRevision: 1, parentId: b, position: 0 } })).rejects.toMatchObject({ code: 'template_folder_cycle' })
    for (let i = 0; i < 3; i++) await f.prompt(`literal ${i}`)
    const first = await f.db.workbench({ type: 'templateList', input: { limit: 2 } })
    expect(first.items).toHaveLength(2); expect(first.nextCursor).toBeTruthy()
    expect((await f.db.workbench({ type: 'templateList', input: { limit: 2, cursor: first.nextCursor! } })).items).toHaveLength(1)
    await f.prompt('new item')
    await expect(f.db.workbench({ type: 'templateList', input: { limit: 2, cursor: first.nextCursor! } })).rejects.toMatchObject({ code: 'template_page_changed' })
    expect((await f.db.workbench({ type: 'templateList', input: { search: "%' OR 1=1; --" } })).total).toBe(0)
  })
  it('migrates all legacy fields under original IDs once, without reviving deleted folders or overwriting new edits', async () => {
    const f = await fixture(), input = legacy()
    expect(await f.db.workbench({ type: 'templateMigrateLegacy', input })).toEqual({ migratedTemplates: 1, migratedFolders: 2 })
    const before = await f.db.workbench({ type: 'templateGet', input: { id: 'legacy-prompt-A' } })
    expect(before).toMatchObject({ prompt: '{{subject}}\n{{unresolved}}', template: { id: 'legacy-prompt-A', favorite: true, folderId: 'legacy-child', legacyCompatibility: true }, privateLegacyCompatibility: input.templates[0]!.compatibility })
    const publicData = JSON.stringify(await f.db.workbench({ type: 'templateList', input: {} }))
    expect(publicData).not.toMatch(/old-provider|temperature|defaultValue|old-asset-id|unknownFutureField/)
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'edit-new-library', type: 'save_prompt', id: before!.template.id, expectedRevision: 1, prompt: 'User edited the text', metadata: metadata('Renamed') } })
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'delete-legacy-categories', type: 'delete_folder', id: 'legacy-root', expectedRevision: 1, mode: 'move_to_root', confirmedTemplateCount: 0 } })
    expect(await f.db.workbench({ type: 'templateMigrateLegacy', input })).toEqual({ migratedTemplates: 0, migratedFolders: 0 })
    expect(await f.db.workbench({ type: 'templateGet', input: { id: 'legacy-prompt-A' } })).toMatchObject({ prompt: 'User edited the text', privateLegacyCompatibility: input.templates[0]!.compatibility })
    expect((await f.db.workbench({ type: 'templateList', input: {} })).folders).toEqual([])
    expect(await f.db.workbench({ type: 'templateLegacyIds', input: { kind: 'folder', ids: ['legacy-root', 'legacy-child', 'absent'] } })).toEqual(['legacy-root', 'legacy-child'])
  })
  it('rolls back an invalid legacy batch including any folders inserted earlier in the transaction', async () => {
    const f = await fixture(), input = legacy()
    await expect(f.db.workbench({ type: 'templateMigrateLegacy', input: { ...input, templates: [{ ...input.templates[0]!, retainedContentIds: ['missing-content-id'] }] } })).rejects.toThrow()
    const page = await f.db.workbench({ type: 'templateList', input: {} })
    expect(page.total).toBe(0); expect(page.folders).toEqual([])
    expect(await f.db.workbench({ type: 'templateLegacyIds', input: { kind: 'prompt', ids: ['legacy-prompt-A'] } })).toEqual([])
  })
  it('imports a text pack as independent identities without interpolating variables or copying extra runtime configuration', async () => {
    const f = await fixture()
    const document = parsePurePromptTemplatePack({ format: 'hoodmagic-text-templates', formatVersion: 1, title: 'Literal prompts', folders: [{ id: 'old-folder', name: '分类', parentId: null, position: 0 }], templates: [{ id: 'old-template', title: '示例', description: '', prompt: '{{name}} untouched', tags: ['标签'], favorite: true, folderId: 'old-folder' }] })
    const first = await f.db.workbench({ type: 'templateImportPrompts', input: { operationId: 'pack-A', document } })
    const second = await f.db.workbench({ type: 'templateImportPrompts', input: { operationId: 'pack-B', document } })
    expect(first.templateIds[0]).not.toBe('old-template'); expect(second.templateIds[0]).not.toBe(first.templateIds[0])
    expect(await f.db.workbench({ type: 'templateImportPrompts', input: { operationId: 'pack-A', document } })).toEqual(first)
    const item = await f.db.workbench({ type: 'templateGet', input: { id: first.templateIds[0]! } })
    expect(item?.prompt).toBe('{{name}} untouched'); expect(item?.template.folderId).not.toBe('old-folder')
    expect(() => parsePurePromptTemplatePack({ ...document, templates: [{ ...document.templates[0], model: 'must-not-apply' }] })).toThrow('pure-text')
  })
  it('keeps Canvas versions immutable, pins each version independently, and never releases originals just because a template is trashed', async () => {
    const f = await fixture(); await mkdir(join(f.root, 'originals')); const project = await portableProjectTestFixture(join(f.root, 'originals'), f.db)
    const input = { operationId: 'template-version-A', metadata: metadata('蓝图'), bundle: assemblePortableProject(project.bundle, project.originals).bundle, requiredSlots: [], includesExamples: true }
    const first = await f.db.workbench({ type: 'templateSaveCanvas', input })
    expect(first).toMatchObject({ kind: 'canvas', version: 1, nodeCount: 6, outputCount: 5 })
    const second = await f.db.workbench({ type: 'templateSaveCanvas', input: { ...input, operationId: 'template-version-B', id: first.id, expectedRevision: first.revision, metadata: metadata('蓝图新版') } })
    expect(second).toMatchObject({ id: first.id, version: 2, revision: 2 })
    expect((await f.db.workbench({ type: 'templateVersion', input: { id: first.id, version: 1 } }))?.summary.title).toBe('蓝图')
    expect((await f.db.workbench({ type: 'templateVersions', input: { id: first.id, limit: 1 } })).nextCursor).toBe(2)
    const thirdParty = new DatabaseSync(f.dbPath)
    try {
      expect(() => thirdParty.prepare('UPDATE workbench_template_versions SET bundle_json=? WHERE template_id=?').run('{}', first.id)).toThrow('immutable')
      expect(() => thirdParty.prepare('DELETE FROM workbench_template_versions WHERE template_id=?').run(first.id)).toThrow('only trashed template versions')
    } finally { thirdParty.close() }
    await f.db.workbench({ type: 'templateMutate', input: { operationId: 'trash-blueprint', type: 'trash', ids: [first.id], expectedRevisions: [2] } })
    expect((await f.db.workbench({ type: 'templateList', input: {} })).total).toBe(0)
    expect((await f.db.workbench({ type: 'templateVersions', input: { id: first.id } })).items).toHaveLength(2)
    expect(await f.db.workbench({ type: 'listManagedRoots', input: {} })).toHaveLength(project.originals.length)
    for (const original of project.originals) expect((await readFile(original.filePath)).byteLength).toBe(original.content.sizeBytes)
  })
  it('refuses an unassembled or changed document before publishing a template or any version', async () => {
    const f = await fixture(), project = await portableProjectTestFixture(f.root, f.db)
    const input = { operationId: 'unassembled-template', metadata: metadata('Canvas'), bundle: project.bundle, requiredSlots: [], includesExamples: true }
    await expect(f.db.workbench({ type: 'templateSaveCanvas', input })).rejects.toMatchObject({ code: 'project_document_missing' })
    const assembled = assemblePortableProject(project.bundle, project.originals).bundle
    const changed = { ...assembled, canvas: { ...assembled.canvas, name: 'Changed without updating the manifest' } }
    await expect(f.db.workbench({ type: 'templateSaveCanvas', input: { ...input, operationId: 'changed-document', bundle: changed } })).rejects.toMatchObject({ code: 'template_document_mismatch' })
    expect((await f.db.workbench({ type: 'templateList', input: {} })).total).toBe(0)
    expect(await f.db.workbench({ type: 'listManagedRoots', input: {} })).toEqual([])
    const valid = await f.db.workbench({ type: 'templateSaveCanvas', input: { ...input, operationId: 'valid-document', bundle: assembled } })
    await f.db.close()
    const reopened = new SqliteGenerationRepository(f.dbPath); cleanup.push(() => reopened.close())
    const version = await reopened.workbench({ type: 'templateVersion', input: { id: valid.id, version: 1 } })
    expect(() => validateCanvasTemplateBundle(version!.bundle)).not.toThrow()
    expect(JSON.stringify(version!.bundle)).toBe(JSON.stringify(assembled))
    expect(await reopened.workbench({ type: 'listManagedRoots', input: {} })).toHaveLength(project.originals.length)
  })
  it('never commits a Canvas blueprint with a missing original or overwrites a stale template version', async () => {
    const f = await fixture(), project = await portableProjectTestFixture(f.root, f.db)
    const input = { operationId: 'valid-canvas-version', metadata: metadata('Canvas'), bundle: assemblePortableProject(project.bundle, project.originals).bundle, requiredSlots: [], includesExamples: true }
    const first = await f.db.workbench({ type: 'templateSaveCanvas', input })
    await expect(f.db.workbench({ type: 'templateSaveCanvas', input: { ...input, operationId: 'stale-canvas-version', id: first.id, expectedRevision: 0 } })).rejects.toMatchObject({ code: 'template_revision_conflict' })
    const sourceBundle = structuredClone(input.bundle)
    const bundle = { ...sourceBundle, manifest: { ...sourceBundle.manifest, files: [...sourceBundle.manifest.files, { path: `blobs/${'a'.repeat(64)}.txt`, role: 'original' as const, mimeType: 'text/plain', sha256: 'a'.repeat(64), sizeBytes: 1 }] } }
    await expect(f.db.workbench({ type: 'templateSaveCanvas', input: { ...input, operationId: 'missing-canvas-original', bundle } })).rejects.toMatchObject({ code: 'template_original_missing' })
    expect((await f.db.workbench({ type: 'templateList', input: { kind: 'canvas' } })).total).toBe(1)
    expect((await f.db.workbench({ type: 'templateVersions', input: { id: first.id } })).items).toHaveLength(1)
  })
})

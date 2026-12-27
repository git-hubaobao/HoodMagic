import { mkdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkbenchTemplatesApi } from '../../../preload/workbenchTemplatesApi'
import { SqliteGenerationWorkerStore } from '../../features/generation/sqlite/SqliteGenerationWorkerStore'
import { createStoryboardRowEdge, type WorkflowStoryboardSourceNode } from '@hoodmagic/video-core'
import { registerWorkbenchTemplateIpc, type TemplateIpcRegistrar } from './registerWorkbenchTemplateIpc'
import { templateServiceTestFixture, templateTestMetadata } from './templateServiceTestFixture'
import { validateCanvasTemplateBundle } from './validateCanvasTemplateBundle'

const bundle = vi.hoisted(() => ({ directory: '' }))
vi.mock('../../features/generation/sqlite/SqliteGenerationWorker?nodeWorker', async () => {
  const [{ mkdirSync, mkdtempSync }, { pathToFileURL }, { Worker }, { build }] = await Promise.all([
    import('node:fs'), import('node:url'), import('node:worker_threads'), import('vite'),
  ])
  const temporary = resolve(process.cwd(), '../..', 'tmp')
  mkdirSync(temporary, { recursive: true })
  bundle.directory = mkdtempSync(join(temporary, 'template-purge-worker-'))
  await build({
    configFile: false, logLevel: 'silent',
    build: { emptyOutDir: true, outDir: bundle.directory, ssr: true, target: 'node24',
      rollupOptions: {
        input: resolve(__dirname, '../../features/generation/sqlite/SqliteGenerationWorker.ts'),
        external: ['sharp'],
        output: {
          entryFileNames: 'worker.mjs',
          paths: { sharp: pathToFileURL(createRequire(import.meta.url).resolve('sharp')).href },
        },
      },
    },
    ssr: { noExternal: true, target: 'node' },
  })
  return { default: (options: ConstructorParameters<typeof Worker>[1]) => new Worker(pathToFileURL(join(bundle.directory, 'worker.mjs')), options) }
})
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })
afterAll(async () => { if (bundle.directory) await rm(bundle.directory, { recursive: true, force: true }) })
async function fixture() {
  const f = await templateServiceTestFixture(path => new SqliteGenerationWorkerStore(path))
  cleanups.push(f.close)
  const handlers = new Map<string, Parameters<TemplateIpcRegistrar['handle']>[1]>()
  const ipc = registerWorkbenchTemplateIpc({ handle: (channel, handler) => { handlers.set(channel, handler) } }, () => f.service, () => true)
  cleanups.push(async () => ipc.dispose())
  const invoke = async (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error('Expected registered template handler')
    return structuredClone(await handler({ sender: { id: 42 } }, ...structuredClone(args)))
  }
  const api = createWorkbenchTemplatesApi({
    invoke,
    on() {}, removeListener() {},
  })
  const saved = await api.createBlankCanvasTemplate({ operationId: 'blank', metadata: templateTestMetadata('Isolated purge') })
  await api.mutateWorkbenchTemplates({ operationId: 'trash', type: 'trash', ids: [saved.id], expectedRevisions: [1] })
  const purge = { operationId: 'purge', type: 'purge' as const, ids: [saved.id], expectedRevisions: [2] }
  return { ...f, api, invoke, saved, purge }
}

describe('actual SQLite Worker → template service → IPC envelope → preload purge', () => {
  it.each([true, false])('saves and recovers a Canvas template with its canonical storyboard and originals, examples=%s', async (includeExamples) => {
    const f = await fixture(), published = await f.importSource('storyboard-template-source')
    const book = await f.store.workbench({ type: 'createStoryboardBook', input: { commandId: 'canonical-template-book', title: 'One canonical storyboard' } })
    const imageCell = book.cells.find(cell => book.columns.find(column => column.columnId === cell.columnId)?.kind === 'image')!
    const path = join(f.root, 'storyboard-only-original.png')
    await writeFile(path, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'))
    const original = await f.library.managed.importFile(path, { originalName: 'storyboard-only-original.png', ownerOperationId: 'storyboard-template-original' })
    await f.store.workbench({ type: 'attachStoryboardMedia', input: {
      commandId: 'template-storyboard-image', target: { bookId: imageCell.bookId, rowId: imageCell.rowId, columnId: imageCell.columnId, cellId: imageCell.cellId },
      expectedValueRevision: 0, role: 'reference_image', version: { versionId: 'template-image-version', cellId: imageCell.cellId, origin: 'import', createdAt: book.book.createdAt,
        mediaSource: { contentId: original.content.id, mediaKind: 'image', name: 'Storyboard original', availability: 'available' } },
    } })
    const source: WorkflowStoryboardSourceNode = { id: 'canonical-storyboard', type: 'storyboard_source', position: { x: 0, y: 900 }, data: { bookId: book.book.bookId, rowScope: { kind: 'all' } } }
    const video = published.workflow.nodes.find(node => node.type === 'video_generation')!
    const workflow = await f.repository.saveWorkflow({ expectedRevision: published.workflow.revision, workflow: { ...published.workflow,
      nodes: [...published.workflow.nodes, source], edges: [...published.workflow.edges, createStoryboardRowEdge(source, imageCell.rowId, video.id, 'template-shot-edge')],
    } })
    const request = { operationId: 'save-canonical-storyboard', workspaceItemId: published.workspaceItemId, expectedGraphRevision: workflow.revision,
      metadata: templateTestMetadata('Canvas with storyboard'), includeExamples }
    expect(await f.api.getCanvasTemplateSaveStatus(request.operationId)).toMatchObject({ state: 'not_found' })
    expect(await f.api.prepareCanvasTemplate(request)).toMatchObject({ state: 'captured' })
    expect(await f.api.getCanvasTemplateSaveStatus(request.operationId)).toMatchObject({ state: 'captured', canResume: true })
    expect(await f.api.listWorkbenchTemplateOperations()).toContainEqual(expect.objectContaining({ operationId: request.operationId, state: 'captured' }))
    const saved = await f.api.commitCanvasTemplateSave(request.operationId)
    const version = await f.store.workbench({ type: 'templateVersion', input: { id: saved.id, version: 1 } })
    expect(() => validateCanvasTemplateBundle(version!.bundle)).not.toThrow()
    expect(version!.bundle.storyboards?.books).toHaveLength(1)
    expect(version!.bundle.storyboards?.books[0]?.document.book.bookId).toBe(book.book.bookId)
    expect(version!.bundle.storyboards?.contents).toContainEqual(expect.objectContaining({ contentId: original.content.id, sha256: original.content.sha256 }))
    expect(version!.bundle.manifest.files).toContainEqual(expect.objectContaining({ path: 'canvas/storyboards.json', role: 'metadata' }))
    expect(version!.bundle.manifest.files).toContainEqual(expect.objectContaining({ path: `blobs/${original.content.id}`, sha256: original.content.sha256 }))
    const altered = { ...version!.bundle, storyboards: { ...version!.bundle.storyboards!, books: version!.bundle.storyboards!.books.map(item => ({
      ...item, document: { ...item.document, book: { ...item.document.book, title: 'Changed after capture' } },
    })) } }
    expect(() => validateCanvasTemplateBundle(altered)).toThrowError(expect.objectContaining({ code: 'template_document_mismatch' }))
    const { storyboards: _missing, ...withoutStoryboards } = version!.bundle
    expect(() => validateCanvasTemplateBundle(withoutStoryboards)).toThrowError(expect.objectContaining({ code: 'project_storyboard_missing' }))
    const restarted = f.createService()
    expect(await restarted.getCanvasTemplateSaveStatus(request.operationId)).toMatchObject({ state: 'completed', savedTemplate: { id: saved.id, version: 1 } })
    expect(await restarted.commitCanvasTemplateSave(request.operationId)).toEqual(saved)
    expect((await restarted.getWorkbenchTemplate(saved.id)).versions).toHaveLength(1)
    expect((await f.api.queryWorkbenchTemplates({ kind: 'canvas' })).items).toContainEqual(expect.objectContaining({ id: saved.id }))
    expect((await f.store.workbench({ type: 'getStoryboardBook', input: { bookId: book.book.bookId } })).book.bookId).toBe(book.book.bookId)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('preserves the busy business code and blocks the whole batch for array-form template references', async () => {
    const f = await fixture()
    const prompt = await f.api.mutateWorkbenchTemplates({ operationId: 'prompt', type: 'save_prompt', prompt: 'Isolated literal prompt', metadata: templateTestMetadata('Export prompt') })
    const id = prompt.templateIds[0]
    if (!id) throw new Error('Expected prompt fixture identity')
    // Cancelling the native destination picker leaves an accepted, resumable capture.
    expect(await f.api.exportPromptTemplates({ operationId: 'pending-export', templateIds: [id], name: 'Pending prompt pack' })).toEqual({ cancelled: true })
    expect(await f.api.listWorkbenchTemplateOperations()).toContainEqual(expect.objectContaining({ operationId: 'pending-export', state: 'captured', running: false }))
    await f.api.mutateWorkbenchTemplates({ operationId: 'trash-prompt', type: 'trash', ids: [id], expectedRevisions: [1] })
    const request = { ...f.purge, ids: [f.saved.id, id], expectedRevisions: [2, 2] }
    await expect(f.api.mutateWorkbenchTemplates(request)).rejects.toMatchObject({ code: 'template_operation_in_progress' })
    expect((await f.api.queryWorkbenchTemplates({ kind: 'canvas', trash: true })).total).toBe(1)
    expect((await f.api.queryWorkbenchTemplates({ kind: 'prompt', trash: true })).total).toBe(1)
    expect(await f.store.workbench({ type: 'templateReceipt', input: { operationId: 'purge' } })).toBeUndefined()
    await f.api.cancelTemplateOperation('pending-export')
    const receipt = await f.api.mutateWorkbenchTemplates(request)
    expect(await f.api.mutateWorkbenchTemplates(request)).toEqual(receipt)
    expect((await f.api.queryWorkbenchTemplates({ kind: 'canvas', trash: true })).total).toBe(0)
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('preserves busy, revision, not-in-trash and missing codes through the real Worker', async () => {
    const f = await fixture()
    // Exact formal-App baseline: a prepared export is not running but is still resumable.
    await f.api.mutateWorkbenchTemplates({ ...f.purge, operationId: 'restore-for-export', type: 'restore' })
    await f.api.prepareCanvasTemplateExport({ operationId: 'pending-canvas-export', templateId: f.saved.id, version: 1, format: 'zip' })
    expect(await f.api.listWorkbenchTemplateOperations()).toContainEqual(expect.objectContaining({ operationId: 'pending-canvas-export', state: 'captured', running: false }))
    await f.api.mutateWorkbenchTemplates({ ...f.purge, operationId: 'trash-again', type: 'trash', expectedRevisions: [3] })
    const request = { ...f.purge, expectedRevisions: [4] }
    await expect(f.api.mutateWorkbenchTemplates(request)).rejects.toMatchObject({ code: 'template_operation_in_progress' })
    await f.api.cancelTemplateOperation('pending-canvas-export')
    const receipt = await f.api.mutateWorkbenchTemplates(request)
    expect(await f.api.mutateWorkbenchTemplates(request)).toEqual(receipt)
    // Separate object: a missing object is not evidence that a different purge succeeded.
    const other = await f.api.createBlankCanvasTemplate({ operationId: 'other', metadata: templateTestMetadata('Other') })
    const next = { ...f.purge, ids: [other.id] }
    await expect(f.api.mutateWorkbenchTemplates({ ...next, operationId: 'stale', expectedRevisions: [0] })).rejects.toMatchObject({ code: 'template_revision_conflict' })
    await expect(f.api.mutateWorkbenchTemplates({ ...next, operationId: 'not-trash', expectedRevisions: [1] })).rejects.toMatchObject({ code: 'template_not_in_trash' })
    await expect(f.api.mutateWorkbenchTemplates({ ...next, operationId: 'missing', ids: ['not-this-template'] })).rejects.toMatchObject({ code: 'template_missing' })
  })
  it('redacts a mid-transaction database failure and rolls back versions, roots, tombstones and receipt', async () => {
    const f = await fixture()
    const other = await f.api.createBlankCanvasTemplate({ operationId: 'second', metadata: templateTestMetadata('Second batch target') })
    await f.api.mutateWorkbenchTemplates({ operationId: 'trash-second', type: 'trash', ids: [other.id], expectedRevisions: [1] })
    const request = { ...f.purge, ids: [f.saved.id, other.id], expectedRevisions: [2, 2] }
    const raw = new DatabaseSync(f.databasePath)
    try {
      const before = {
        roots: raw.prepare('SELECT * FROM workbench_content_roots ORDER BY owner_id').all(),
        versions: raw.prepare('SELECT template_id,version FROM workbench_template_versions').all(),
        migration: raw.prepare('SELECT version,name,checksum_sha256 FROM schema_migrations ORDER BY version').all(),
      }
      const triggers = raw.prepare("SELECT name FROM sqlite_schema WHERE type='trigger' AND name LIKE 'workbench_template%' ORDER BY name").all().map(row => row.name)
      expect(triggers).not.toContain('workbench_template_version_no_delete')
      expect(triggers).toContain('workbench_template_version_delete_only_trashed')
      raw.exec(`CREATE TRIGGER test_owned_purge_failure BEFORE DELETE ON workbench_templates WHEN OLD.id='${other.id}' BEGIN SELECT RAISE(ABORT,'PRIVATE_DATABASE_PATH_AND_BUNDLE'); END;`)
      const reply = await f.invoke('hoodmagic:templates:mutate', request)
      expect(reply).toMatchObject({ ok: false, error: { code: 'template_operation_failed' } })
      expect(JSON.stringify(reply)).not.toContain('PRIVATE_DATABASE_PATH_AND_BUNDLE')
      expect(raw.prepare('SELECT * FROM workbench_template_tombstones').all()).toEqual([])
      expect(raw.prepare('SELECT * FROM workbench_content_roots ORDER BY owner_id').all()).toEqual(before.roots)
      expect(raw.prepare('SELECT template_id,version FROM workbench_template_versions').all()).toEqual(before.versions)
      expect(await f.store.workbench({ type: 'templateReceipt', input: { operationId: 'purge' } })).toBeUndefined()
      expect(f.reportFailure).toHaveBeenCalledWith('template_mutation_storage_failed')
      expect((await f.api.queryWorkbenchTemplates({ kind: 'canvas', trash: true })).total).toBe(2)
      const evidence = resolve(process.cwd(), '../..', 'output/template-purge-2026-10-04')
      await mkdir(evidence, { recursive: true })
      await writeFile(join(evidence, 'isolated-db-failure.json'), JSON.stringify({
        kind: 'test-owned-real-worker-database', migrationVersions: before.migration.map(row => row.version), templateTriggers: triggers,
        failure: reply, batchCount: 2, remainingTrashCount: 2, tombstonesAfterFailure: 0, receiptAfterFailure: false,
        versionsRolledBack: true, rootsRolledBack: true, diagnostics: 'template_mutation_storage_failed',
      }, null, 2))
      raw.exec('DROP TRIGGER test_owned_purge_failure')
      const receipt = await f.api.mutateWorkbenchTemplates(request)
      await f.database.close()
      const restarted = new SqliteGenerationWorkerStore(f.databasePath)
      try {
        expect(await restarted.workbench({ type: 'templateGet', input: { id: f.saved.id } })).toBeUndefined()
        expect(await restarted.workbench({ type: 'templateGet', input: { id: other.id } })).toBeUndefined()
        expect(await restarted.workbench({ type: 'templateMutate', input: request })).toEqual(receipt)
        expect(raw.prepare('SELECT version,name,checksum_sha256 FROM schema_migrations ORDER BY version').all()).toEqual(before.migration)
      } finally { await restarted.close() }
    } finally { raw.close() }
  })
  it('does not publish a generic exception merely because it carries a business-looking code and name', async () => {
    const f = await fixture()
    vi.spyOn(f.service, 'mutateWorkbenchTemplates').mockRejectedValueOnce(Object.assign(new Error('PRIVATE_PATH_AND_BUNDLE'), {
      name: 'WorkbenchInputError', code: 'template_operation_in_progress', details: { private: true },
    }))
    const reply = await f.invoke('hoodmagic:templates:mutate', f.purge)
    expect(reply).toMatchObject({ ok: false, error: { code: 'template_operation_failed' } })
    expect(JSON.stringify(reply)).not.toContain('PRIVATE')
    expect((await f.api.queryWorkbenchTemplates({ kind: 'canvas', trash: true })).total).toBe(1)
  })
})

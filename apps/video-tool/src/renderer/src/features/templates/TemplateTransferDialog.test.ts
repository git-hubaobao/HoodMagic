import { describe, expect, it, vi } from 'vitest'
import type { WorkbenchTemplatesApi } from '../../../../shared/workbench/templates'
import type { PortableProjectApi } from '../../../../shared/workbench/portableProject'
import { readTemplateTransferReceipt, resolveTemplateTransfer, type TemplateTransferSeed } from './TemplateTransferDialog'

type Api = WorkbenchTemplatesApi & PortableProjectApi
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>((yes) => { resolve = yes }); return { promise, resolve } }
const metadata = { title: 'Frozen', description: '', tags: [], favorite: false, folderId: null }
const seeds: TemplateTransferSeed[] = [
  { operationId: 'saved-A', title: 'Save', resume: { kind: 'canvas_save', request: { operationId: 'saved-A', workspaceItemId: 'canvas-A', expectedGraphRevision: 7, metadata, includeExamples: false } } },
  { operationId: 'import-A', title: 'Import', resume: { kind: 'canvas_import', request: { operationId: 'import-A', format: 'zip', folderId: null, includeExamples: false } } },
  { operationId: 'prompt-A', title: 'Prompt', resume: { kind: 'prompt_import' } },
  { operationId: 'instance-A', title: 'Instance', resume: { kind: 'canvas_instance', request: { operationId: 'instance-A', templateId: 'template-A', version: 3, title: 'Independent' } } },
  { operationId: 'export-A', title: 'Export', resume: { kind: 'canvas_export', request: { operationId: 'export-A', templateId: 'template-A', version: 2, format: 'folder' } } },
]
function fixture() {
  const read = vi.fn(async (_id?: string): Promise<undefined> => undefined), create = vi.fn(async () => undefined)
  const api = { getCanvasTemplateSaveStatus: async (id: string) => { const inspection = await read(id); return { operationId: id, state: inspection ? 'completed' : 'not_found', running: false, canResume: true, canCancel: true, ...(inspection ? { inspection } : {}) } }, getCanvasTemplateSave: read, getPromptTemplateImport: read, getCanvasProjectImport: read, getCanvasProjectExport: read, prepareCanvasTemplate: create, inspectCanvasTemplateImport: create, inspectPromptTemplateImport: create, prepareCanvasTemplateInstance: create, prepareCanvasTemplateExport: create } as unknown as Api
  return { api, read, create }
}
describe('template preflight and immutable receipt resolution', () => {
  it.each(seeds)('does not accept work or open a picker after cancellation while reading $operationId', async (seed) => {
    const f = fixture(), pending = deferred<undefined>(), abort = new AbortController(), admitted = vi.fn()
    f.read.mockReturnValueOnce(pending.promise)
    const resolving = resolveTemplateTransfer(f.api, seed, { signal: abort.signal, onAdmission: admitted })
    const rejected = expect(resolving).rejects.toThrow('Cancelled before acceptance')
    abort.abort(new Error('Cancelled before acceptance')); pending.resolve(undefined)
    await rejected
    expect(admitted).not.toHaveBeenCalled(); expect(f.create).not.toHaveBeenCalled()
  })
  it.each(seeds)('reuses the existing immutable receipt for $operationId without preparing another version', async (seed) => {
    const f = fixture(), receipt = { operationId: seed.operationId, state: 'completed' }
    f.read.mockResolvedValueOnce(receipt as never)
    const result = await resolveTemplateTransfer(f.api, seed)
    expect('inspection' in result && result.inspection).toBe(receipt)
    expect(f.read).toHaveBeenCalledExactlyOnceWith(seed.operationId)
    expect(f.create).not.toHaveBeenCalled()
  })
  it.each(seeds)('only reads when reconciling cancellation of $operationId', async (seed) => {
    const f = fixture()
    expect(await readTemplateTransferReceipt(f.api, seed)).toBeUndefined()
    expect(f.create).not.toHaveBeenCalled()
  })
  it('preserves the captured version and exact instance request after a preflight failure', async () => {
    const f = fixture(), seed = seeds[3]!, inspected = { operationId: seed.operationId, state: 'inspected' }
    f.create.mockRejectedValueOnce(new Error('Transport unavailable')).mockResolvedValueOnce(inspected as never)
    await expect(resolveTemplateTransfer(f.api, seed)).rejects.toThrow('Transport unavailable')
    await expect(resolveTemplateTransfer(f.api, seed)).resolves.toEqual({ kind: 'project_import', inspection: inspected })
    expect(f.create.mock.calls[0]).toEqual(f.create.mock.calls[1])
    expect(f.create).toHaveBeenLastCalledWith({ operationId: 'instance-A', templateId: 'template-A', version: 3, title: 'Independent' })
  })
})


describe('Canvas accepted operation recovery', () => {
  it('resumes an accepted operation without a bundle with its original identity and payload', async () => {
    const f = fixture(), seed = seeds[0]!, inspection = { operationId: seed.operationId, state: 'captured' }
    Object.assign(f.api, { getCanvasTemplateSaveStatus: vi.fn(async () => ({ operationId: seed.operationId, state: 'accepted' as const, running: false, canResume: true, canCancel: true })) })
    f.create.mockResolvedValueOnce(inspection as never)
    expect(await resolveTemplateTransfer(f.api, seed)).toEqual({ kind: 'save', inspection })
    expect(f.create).toHaveBeenCalledExactlyOnceWith(seed.resume.kind === 'canvas_save' ? seed.resume.request : undefined)
  })
  it.each(['cancelled', 'completed'] as const)('respects authoritative %s without preparing a new version', async (state) => {
    const f = fixture(), seed = seeds[0]!
    Object.assign(f.api, { getCanvasTemplateSaveStatus: vi.fn(async () => ({ operationId: seed.operationId, state, running: false, canResume: false, canCancel: false })) })
    expect(await resolveTemplateTransfer(f.api, seed)).toEqual({ kind: 'done', cancelled: state === 'cancelled' })
    expect(await readTemplateTransferReceipt(f.api, seed)).toEqual({ kind: 'done', cancelled: state === 'cancelled' })
    expect(f.create).not.toHaveBeenCalled()
  })
})

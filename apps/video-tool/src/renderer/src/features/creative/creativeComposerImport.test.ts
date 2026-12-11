import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VideoToolApi } from '../../../../shared/video'
import type { LibraryImportBatch } from '../../../../shared/workbench/libraryContracts'
import { creativeBatchReferences, creativeTransferHasFiles, importCreativeComposerFiles, mergeCreativeImportedReferences } from './creativeComposerImport'

const file = {} as File
const terminal: LibraryImportBatch = {
  id: 'own', scope: { kind: 'local' }, folderId: null, state: 'completed',
  items: [{ id: 'item-1', name: 'fixture.png', state: 'succeeded', entryId: 'entry-1', placementId: 'local-1' }],
  createdAt: '2026-11-21T00:00:00Z', updatedAt: '2026-11-21T00:00:00Z', cancelRequested: false,
}
const ref = { kind: 'library_entry', id: 'entry-1', placementId: 'local-1', revision: 2, placementRevision: 1 }
const wrongRef = { ...ref, placementId: 'foreign-1' }

type Api = Pick<VideoToolApi, 'creative' | 'importWorkbenchFiles' | 'listWorkbenchImports'>
function fakeApi() {
  const importWorkbenchFiles = vi.fn<Api['importWorkbenchFiles']>().mockResolvedValue({ ...terminal, state: 'running' })
  const listWorkbenchImports = vi.fn<Api['listWorkbenchImports']>().mockResolvedValue([{ ...terminal, id: 'unrelated' }, terminal])
  const creative = vi.fn<Api['creative']>().mockResolvedValue({ result: [wrongRef, ref] })
  return { importWorkbenchFiles, listWorkbenchImports, creative }
}

afterEach(() => vi.useRealTimers())

describe('creative composer native attachments', () => {
  it('does not consume ordinary text drags, and recognizes file intent while FileList is protected', () => {
    expect(creativeTransferHasFiles({ types: ['text/plain'], files: [] as unknown as FileList })).toBe(false)
    expect(creativeTransferHasFiles({ types: ['Files'], files: [] as unknown as FileList })).toBe(true)
  })

  it('retains exact successful references in a partial batch, never matching another placement', () => {
    const batch = { ...terminal, state: 'partial' } as const
    expect(creativeBatchReferences(batch, [wrongRef, ref])).toEqual({ refs: [ref], incomplete: true })
    expect(creativeBatchReferences(terminal, [wrongRef])).toEqual({ refs: [], incomplete: true })
    expect(creativeBatchReferences(terminal, [ref])).toEqual({ refs: [ref], incomplete: false })
    expect(creativeBatchReferences(terminal, [{ ...ref, placementRevision: undefined }])).toEqual({ refs: [], incomplete: true })
    expect(creativeBatchReferences(terminal, [{ ...ref, inputSupport: 'unsupported' }])).toEqual({ refs: [], incomplete: true })
    const [item] = terminal.items
    if (!item) throw new Error('Missing fixture import item.')
    expect(creativeBatchReferences({ ...terminal, items: [item, { ...item, id: 'duplicate-receipt' }] }, [ref])).toEqual({ refs: [ref], incomplete: false })
  })

  it('admits only the unique imported references that fit the durable draft', () => {
    const existing = Array.from({ length: 49 }, (_, i) => ({ ...ref, kind: 'library_entry' as const, id: `old-${i}` }))
    const last = { ...ref, kind: 'library_entry' as const }
    const overflows = { ...last, placementId: 'different-placement' }
    expect(mergeCreativeImportedReferences(existing, [existing[0]!, last, last, overflows]))
      .toEqual({ references: [...existing, last], overflow: true })
    expect(mergeCreativeImportedReferences([...existing, last], [last, last]))
      .toEqual({ references: [...existing, last], overflow: false })
  })

  it('starts a single local batch, observes only that batch, and asks Main for project references', async () => {
    vi.useFakeTimers()
    const api = fakeApi()
    const promise = importCreativeComposerFiles({ api, files: [file], projectId: 'project-a', isCurrent: () => true })
    await vi.advanceTimersByTimeAsync(800)
    expect(await promise).toEqual({ refs: [ref], incomplete: false })
    expect(api.importWorkbenchFiles).toHaveBeenCalledTimes(1)
    expect(api.importWorkbenchFiles).toHaveBeenCalledWith(expect.objectContaining({ operationId: expect.any(String), target: { scope: { kind: 'local' }, folderId: null } }), [file])
    expect(api.listWorkbenchImports).toHaveBeenCalledTimes(1)
    expect(api.creative).toHaveBeenCalledWith({ type: 'inputReferences', projectId: 'project-a' })
  })

  it('does not attach or replay a local import if the draft scope changed during polling', async () => {
    vi.useFakeTimers()
    const api = fakeApi()
    let current = true
    const promise = importCreativeComposerFiles({ api, files: [file], projectId: 'project-a', isCurrent: () => current })
    const outcome = expect(promise).rejects.toThrow('creative_attachment_scope_changed')
    await vi.advanceTimersByTimeAsync(10)
    current = false
    await vi.advanceTimersByTimeAsync(800)
    await outcome
    expect(api.importWorkbenchFiles).toHaveBeenCalledTimes(1)
    expect(api.creative).not.toHaveBeenCalled()
  })
})

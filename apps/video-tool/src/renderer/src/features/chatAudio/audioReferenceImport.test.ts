import { describe, expect, it, vi } from 'vitest'
import type { LibraryImportBatch, LibraryPage } from '../../../../shared/workbench/libraryContracts'
import { importedAudioReferenceSelections, validateAudioReferenceSelections } from './audioReferenceImport'

const time = '2026-10-17T00:00:00.000Z'
const batch: LibraryImportBatch = { id: 'import-owned', scope: { kind: 'local' }, folderId: null, state: 'completed', items: [{ id: 'item', name: 'clip.mp4', state: 'succeeded', entryId: 'video-imported' }], createdAt: time, updatedAt: time, cancelRequested: false }
const row = (id = 'video-imported', revision = 5): LibraryPage['items'][number] => ({ entry: { id, contentKind: 'video', source: { kind: 'managed_file', fileId: `file:${id}` }, title: id, revision, createdAt: time, updatedAt: time, durationMs: 2500, availability: 'available' }, placement: { id: `placement:${id}`, entryId: id, scope: { kind: 'local' }, folderId: null, revision: 0 } })
const page = (items: LibraryPage['items'], nextCursor?: string): LibraryPage => ({ items, folders: [], total: items.length, revision: 9, scope: { kind: 'local' }, searchScope: 'known-library', ...(nextCursor ? { nextCursor } : {}) })

describe('Chat import receipt ownership', () => {
  it('checks the selected Main original before replacing an editor reference', async () => {
    const original = row(), selections = [{ entryId: original.entry.id, placementId: original.placement.id, expectedRevision: original.entry.revision }]
    const api = { previewWorkbenchLibrary: vi.fn(async () => ({ entry: original.entry, kind: 'video' as const })) }
    await expect(validateAudioReferenceSelections(api, selections, ['video'], () => true)).resolves.toBe(true)
    expect(api.previewWorkbenchLibrary).toHaveBeenCalledWith(original.entry.id, original.placement.id)
    api.previewWorkbenchLibrary.mockResolvedValueOnce({ entry: { ...original.entry, revision: 6 }, kind: 'video' })
    await expect(validateAudioReferenceSelections(api, selections, ['video'], () => true)).rejects.toThrow('reference_changed')
    api.previewWorkbenchLibrary.mockResolvedValueOnce({ entry: { ...original.entry, availability: 'missing' }, kind: 'video' })
    await expect(validateAudioReferenceSelections(api, selections, ['video'], () => true)).rejects.toThrow('reference_invalid')
    let live = true
    api.previewWorkbenchLibrary.mockImplementationOnce(async () => { live = false; return { entry: original.entry, kind: 'video' } })
    await expect(validateAudioReferenceSelections(api, selections, ['video'], () => live)).resolves.toBe(false)
  })
  it('resolves only this batch entry across pagination with its exact placement and revision', async () => {
    const api = { listWorkbenchLibrary: vi.fn().mockResolvedValueOnce(page([row('new-unrelated')], 'next')).mockResolvedValueOnce(page([row()])) }
    await expect(importedAudioReferenceSelections(api, batch, ['video'], () => true)).resolves.toEqual([{ entryId: 'video-imported', placementId: 'placement:video-imported', expectedRevision: 5 }])
    expect(api.listWorkbenchLibrary.mock.calls[1]![0].cursor).toBe('next')
  })
  it('drops a late receipt after its owner is invalidated', async () => {
    const api = { listWorkbenchLibrary: vi.fn(async () => page([row()])) }
    await expect(importedAudioReferenceSelections(api, batch, ['video'], () => false)).resolves.toEqual([])
  })
  it('preserves the placement and revision returned by Main instead of adopting a newer original', async () => {
    const exact = { ...batch, items: [{ ...batch.items[0]!, placementId: 'receipt-placement', entryRevision: 5 }] }
    const original = row()
    const api = { listWorkbenchLibrary: vi.fn(async () => page([original, { ...original, placement: { ...original.placement, id: 'receipt-placement' } }])) }
    await expect(importedAudioReferenceSelections(api, exact, ['video'], () => true)).resolves.toEqual([{ entryId: 'video-imported', placementId: 'receipt-placement', expectedRevision: 5 }])
    api.listWorkbenchLibrary.mockResolvedValue(page([{ ...original, entry: { ...original.entry, revision: 6 }, placement: { ...original.placement, id: 'receipt-placement' } }]))
    await expect(importedAudioReferenceSelections(api, exact, ['video'], () => true)).rejects.toThrow('reference_changed')
  })
  it.each(['audio', 'image'] as const)('rejects an imported %s original for a video draft', async (contentKind) => {
    const original = row()
    const api = { listWorkbenchLibrary: vi.fn(async () => page([{ ...original, entry: { ...original.entry, contentKind } }])) }
    await expect(importedAudioReferenceSelections(api, batch, ['video'], () => true)).rejects.toThrow('reference_invalid')
  })
  it('does not silently bind an unrelated placement, trashed entry or disappeared original', async () => {
    for (const item of [row('other'), { ...row(), placement: { ...row().placement, folderId: 'moved-away' } }, { ...row(), placement: { ...row().placement, deletedAt: time } }]) {
      const api = { listWorkbenchLibrary: vi.fn(async () => page([item])) }
      await expect(importedAudioReferenceSelections(api, batch, ['video'], () => true)).rejects.toThrow('reference_changed')
    }
    const api = { listWorkbenchLibrary: vi.fn(async () => page([{ ...row(), entry: { ...row().entry, availability: 'missing' } }])) }
    await expect(importedAudioReferenceSelections(api, batch, ['video'], () => true)).rejects.toThrow('reference_invalid')
  })
  it('leaves a failed import without a replacement selection', async () => {
    const api = { listWorkbenchLibrary: vi.fn() }
    await expect(importedAudioReferenceSelections(api, { ...batch, state: 'partial', items: [{ ...batch.items[0]!, state: 'failed' }] }, ['video'], () => true)).rejects.toThrow('reference_invalid')
    expect(api.listWorkbenchLibrary).not.toHaveBeenCalled()
  })
  it.each(['cancelled', 'interrupted', 'partial'] as const)('does not adopt a succeeded item from a %s batch', async (state) => {
    const api = { listWorkbenchLibrary: vi.fn() }
    await expect(importedAudioReferenceSelections(api, { ...batch, state }, ['video'], () => true)).rejects.toThrow('reference_invalid')
    expect(api.listWorkbenchLibrary).not.toHaveBeenCalled()
  })
  it('preserves the old selection when cancellation races the final successful acknowledgement', async () => {
    const api = { listWorkbenchLibrary: vi.fn() }
    await expect(importedAudioReferenceSelections(api, { ...batch, cancelRequested: true }, ['video'], () => true)).rejects.toThrow('reference_invalid')
    expect(api.listWorkbenchLibrary).not.toHaveBeenCalled()
  })
})

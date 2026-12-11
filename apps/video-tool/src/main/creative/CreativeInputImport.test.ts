import { describe, expect, it, vi } from 'vitest'
import type { CreativeInputReference } from '../../shared/creative/contracts'
import type { LibraryImportBatch } from '../../shared/workbench/libraryContracts'
import { createCreativeInputFileImporter } from './CreativeInputImport'

describe('CreativeInputImport', () => {
  it('keeps successful exact local references from a partial picker result without importing again', async () => {
    const batch: LibraryImportBatch = {
      id: 'pick-1', scope: { kind: 'local' }, folderId: null, state: 'partial',
      createdAt: '2026-11-21T00:00:00Z', updatedAt: '2026-11-21T00:00:00Z', cancelRequested: false,
      items: [
        { id: 'item-1', name: 'accepted.png', state: 'succeeded', entryId: 'entry', placementId: 'local' },
        { id: 'item-2', name: 'missing.png', state: 'failed' },
      ],
    }
    const placed: CreativeInputReference = { kind: 'library_entry', id: 'entry', revision: 3, placementId: 'local', placementRevision: 2, inputSupport: 'tool_reference' }
    const references = vi.fn(async () => [{ ...placed, placementId: 'other' }, placed] as const)
    const library = { importNative: vi.fn(async () => batch), batches: { get: vi.fn(async () => batch) } }
    const importFiles = createCreativeInputFileImporter(library, references)
    const first = importFiles('project', 'operation')
    const second = importFiles('project', 'operation')

    expect(second).toBe(first)
    await expect(first).resolves.toEqual({ batchId: 'pick-1', state: 'partial', refs: [placed], incomplete: true })
    expect(library.importNative).toHaveBeenCalledTimes(1)
    expect(references).toHaveBeenCalledExactlyOnceWith('project')
    expect(library.batches.get).not.toHaveBeenCalled()
  })
})

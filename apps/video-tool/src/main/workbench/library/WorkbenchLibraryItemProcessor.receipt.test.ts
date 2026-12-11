import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LibraryImportBatch } from '../../../shared/workbench/libraryContracts'
import { chatAudioFixture } from '../chatAudio/ChatAudioTestFixture'
import { CHAT_AUDIO_DRAFT_VIDEO_MP4 } from '../chatAudio/ChatAudioVideoDraftTestFixture'

const fixtures: Awaited<ReturnType<typeof chatAudioFixture>>[] = []
afterEach(async () => { for (const fixture of fixtures.splice(0).reverse()) await fixture.close() })

describe('library child receipt recovery before the parent acknowledgement', () => {
  it('replays the completed child after a cold restart without adopting the renamed entry revision or importing again', async () => {
    const fixture = await chatAudioFixture(); fixtures.push(fixture)
    const first = fixture.current()
    await first.library.initialize()
    const filePath = join(fixture.root, 'receipt-original.mp4')
    await writeFile(filePath, CHAT_AUDIO_DRAFT_VIDEO_MP4)
    const operationId = 'video-child-receipt-parent-failure'
    const target = { scope: { kind: 'local' as const }, folderId: null }
    const originalWorkbench = first.db.workbench.bind(first.db)
    let failedParentAcknowledgements = 0
    first.db.workbench = async (request) => {
      if (request.type === 'updateOperation' && 'id' in request.input && request.input.id === operationId &&
        'publicResult' in request.input && failedParentAcknowledgements === 0) {
        const result = request.input.publicResult as LibraryImportBatch | undefined
        if (result?.items?.some((item) => item.state === 'succeeded')) {
          failedParentAcknowledgements += 1
          // The real processor already committed its child receipt. Only this
          // parent acknowledgement fails, leaving an explicit retryable item.
          throw new Error('Injected parent acknowledgement loss after child completion')
        }
      }
      return originalWorkbench(request)
    }
    await first.library.batches.start(operationId, target, [{ name: 'receipt-original.mp4', filePath }])
    await vi.waitFor(async () => expect((await first.library.batches.get(operationId)).state).toBe('partial'))
    expect(failedParentAcknowledgements).toBe(1)
    expect((await first.library.batches.get(operationId)).items[0]).toMatchObject({ state: 'failed', retryable: true })
    const children = await first.db.workbench({ type: 'listOperations', input: { kinds: ['library_item'], limit: 10 } })
    expect(children).toHaveLength(1)
    const child = children[0]!
    expect(child.state).toBe('completed')
    const receipt = child.publicResult as { entryId: string; placementId: string; entryRevision: number }
    expect(receipt).toMatchObject({ entryId: expect.any(String), placementId: expect.any(String), entryRevision: expect.any(Number) })
    const imported = await first.library.sources.requireEntry(receipt.entryId)
    expect(imported.entry.revision).toBe(receipt.entryRevision)
    await first.library.mutate({ type: 'rename_entry', operationId: 'rename-before-receipt-recovery',
      entryId: receipt.entryId, expectedRevision: receipt.entryRevision, title: 'Renamed while parent reply was lost' })
    const renamed = await first.library.sources.requireEntry(receipt.entryId)
    expect(renamed.entry.revision).toBeGreaterThan(receipt.entryRevision)

    const reopened = await fixture.restart()
    await reopened.library.initialize()
    const importFile = vi.spyOn(reopened.library.managed, 'importFile')
    const resolveLocal = vi.spyOn(reopened.library.sources, 'resolveLocal')
    await reopened.library.batches.retry(operationId)
    await vi.waitFor(async () => expect((await reopened.library.batches.get(operationId)).state).toBe('completed'))
    const recovered = await reopened.library.batches.get(operationId)
    expect(recovered.items[0]).toMatchObject({ state: 'succeeded', entryId: receipt.entryId,
      placementId: receipt.placementId, entryRevision: receipt.entryRevision, reusedExisting: true })
    expect((await reopened.library.sources.requireEntry(receipt.entryId)).entry).toEqual(renamed.entry)
    expect((await reopened.db.workbench({ type: 'getOperation', input: { id: child.id } }))?.publicResult).toEqual(receipt)
    expect(importFile).not.toHaveBeenCalled()
    expect(resolveLocal).not.toHaveBeenCalled()
    expect(fixture.request).not.toHaveBeenCalled()
    expect(fixture.getWorkflow).not.toHaveBeenCalled()
  }, 30_000)
})

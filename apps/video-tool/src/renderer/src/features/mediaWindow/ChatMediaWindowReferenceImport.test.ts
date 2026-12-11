import type { AssetItem, LocalAssetImportResult } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { ChatMediaWindowSession } from '../../../../shared/ipc/chatMediaWindow'
import { createChatMediaWindowReferenceImporter, mergeChatMediaReferenceAssets } from './ChatMediaWindowReferenceImport'

const reference: AssetItem = {
  id: 'new-reference',
  name: 'Imported image',
  assetType: 'Image',
  status: 'Active',
  libraryKind: 'local',
  assetUrl: 'hoodmagic-image://artifact/new-reference',
}
const session = (): ChatMediaWindowSession => ({
  sessionId: 'window-session',
  draftRevision: 0,
  workspaceItemId: 'original-chat',
  source: { kind: 'video_task', taskId: 'original-video' },
  primarySource: { kind: 'video_task', taskId: 'original-video' },
  kind: 'video',
  mediaUrl: 'hoodmagic-media://artifact/original-video',
  title: 'Original video',
  mode: 'edit',
  theme: 'dark',
  language: 'en',
  models: [],
  availability: 'available',
})
const request = { assetType: 'Image' as const, allowMultiple: false }

describe('Chat window reference import completion', () => {
  it('merges newly Main-projected references into the host without saving or submitting', async () => {
    const current = session()
    const importAssets = vi.fn(async () => ({ cancelled: false, items: [reference] }))
    const mergeAssets = vi.fn()
    const importer = createChatMediaWindowReferenceImporter(importAssets, () => current, mergeAssets)
    expect(await importer(request)).toEqual({ cancelled: false, items: [reference] })
    expect(importAssets).toHaveBeenCalledExactlyOnceWith(request)
    expect(mergeAssets).toHaveBeenCalledExactlyOnceWith([reference])
  })

  it('deduplicates exact IDs while retaining the latest safe metadata and order', () => {
    const other = { ...reference, id: 'existing', name: 'Existing' }
    const updated = { ...reference, name: 'Updated imported name' }
    expect(mergeChatMediaReferenceAssets([other, reference], [updated, updated])).toEqual([other, updated])
  })

  it('does not merge a cancelled picker result', async () => {
    const mergeAssets = vi.fn()
    const importer = createChatMediaWindowReferenceImporter(
      async () => ({ cancelled: true, items: [] }),
      session,
      mergeAssets,
    )
    expect(await importer(request)).toEqual({ cancelled: true, items: [] })
    expect(mergeAssets).not.toHaveBeenCalled()
  })

  it.each(['close', 'session', 'project', 'source', 'mode'] as const)(
    'discards a delayed import when the captured %s changes',
    async (change) => {
      const captured = session()
      let current: ChatMediaWindowSession | undefined = captured
      let finish!: (result: LocalAssetImportResult) => void
      const mergeAssets = vi.fn()
      const importer = createChatMediaWindowReferenceImporter(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
        () => current,
        mergeAssets,
      )
      const pending = importer(request)
      if (change === 'close') current = undefined
      else if (change === 'session') current = { ...captured, sessionId: 'new-session' }
      else if (change === 'project') current = { ...captured, workspaceItemId: 'another-chat' }
      else if (change === 'source') current = { ...captured, source: { kind: 'video_task', taskId: 'another-video' } }
      else current = { ...captured, mode: 'preview' }
      finish({ cancelled: false, items: [reference] })
      expect(await pending).toEqual({ cancelled: true, items: [] })
      expect(mergeAssets).not.toHaveBeenCalled()
    },
  )

  it('rejects import without an active editing session before calling Main', async () => {
    const importAssets = vi.fn()
    const importer = createChatMediaWindowReferenceImporter(importAssets, () => undefined, vi.fn())
    await expect(importer(request)).rejects.toThrow('session is unavailable')
    expect(importAssets).not.toHaveBeenCalled()
  })
})

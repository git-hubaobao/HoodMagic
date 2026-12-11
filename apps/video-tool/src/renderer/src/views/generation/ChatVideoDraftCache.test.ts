import { describe, expect, it } from 'vitest'
import type { ChatVideoDraft } from '@hoodmagic/storage'
import { ChatVideoDraftCache } from './ChatVideoDraftCache'
import { runWorkspaceItemDeletion } from '../../app/AppOperations'

const draft = { seed: 'keep' } as ChatVideoDraft
describe('T03 / R02 deleted Chat cache ownership', () => {
  it('releases many deleted owners and refuses late callbacks even after identity reuse', () => {
    const cache = new ChatVideoDraftCache()
    for (let index = 0; index < 2000; index++) {
      const id = `chat-${index}`, owner = cache.acquire(id)
      owner.writeDraft(draft); owner.writeMedia([])
      cache.delete(id)
      owner.writeDraft(draft); owner.writeMedia([])
      expect(owner.active).toBe(false)
      expect(owner.draft).toBeUndefined()
    }
    expect(cache.size).toBe(0)
    const stale = cache.acquire('same'); cache.delete('same')
    const fresh = cache.acquire('same')
    fresh.writeDraft({ seed: 'new' } as ChatVideoDraft)
    stale.writeDraft(draft)
    expect(cache.read('same')?.seed).toBe('new')
  })
  it('keeps cache on rejected deletion and invalidates before session commit on confirmed deletion', async () => {
    const cache = new ChatVideoDraftCache(), owner = cache.acquire('chat')
    owner.writeDraft(draft)
    let fail = true
    const remove = () => runWorkspaceItemDeletion({
      itemId: 'chat', deleteItem: async () => { if (fail) throw new Error('rejected'); return {} },
      onConfirmedDeletion: (id) => cache.delete(id),
      commitSession: () => { owner.writeDraft(draft); expect(cache.read('chat')).toBeUndefined() },
      discardChat: async () => {}, refreshTasks: async () => {}, onReferenceCleanupError() {}, onTaskRefreshError() {}, onDeleted() {},
    })
    await expect(remove()).rejects.toThrow('rejected')
    expect(cache.read('chat')).toEqual(draft)
    fail = false; await remove()
    expect(cache.size).toBe(0)
  })
})

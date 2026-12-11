import { describe, expect, it } from 'vitest'
import { ChatTimelineService } from './ChatTimelineService'
import type { ChatTimelineEntry } from '../../../shared/workbench/chatAudio'
describe('one Chat keyset across all media', () => {
  it('reads 1206 mixed entries exactly once, including same-millisecond messages and late new rows', () => {
    const entries: ChatTimelineEntry[] = Array.from({ length: 1206 }, (_, i) => ({ kind: (['image', 'video', 'audio'] as const)[i % 3]!, id: `message-${String(i).padStart(5, '0')}`, createdAt: new Date(Date.UTC(2026, 9, 2, 12, 0, Math.floor(i / 6))).toISOString() }))
    let page = ChatTimelineService.page(entries, { workspaceItemId: 'A', limit: 37 })
    const ids: string[] = [], first = page.nextCursor!
    entries.push({ kind: 'audio', id: 'late-new-message', createdAt: '2026-10-03T00:00:00.000Z' })
    for (;;) {
      ids.push(...page.items.map(entry => `${entry.kind}:${entry.id}`))
      if (!page.hasMore) break
      page = ChatTimelineService.page(entries, { workspaceItemId: 'A', limit: 37, cursor: page.nextCursor! })
    }
    expect(ids).toHaveLength(1206); expect(new Set(ids).size).toBe(1206)
    expect(ids.some(id => id.includes('late-new'))).toBe(false)
    expect(() => ChatTimelineService.page(entries, { workspaceItemId: 'B', cursor: first })).toThrow()
  })
  it('deduplicates source identities while keeping distinct media with the same ID', () => {
    const entry: ChatTimelineEntry = { kind: 'audio', id: 'same', createdAt: '2026-10-02T12:00:00.000Z', legacyDeleted: true }
    expect(ChatTimelineService.page([entry, entry, { ...entry, kind: 'image' }], { workspaceItemId: 'A' }).items).toHaveLength(2)
  })
})

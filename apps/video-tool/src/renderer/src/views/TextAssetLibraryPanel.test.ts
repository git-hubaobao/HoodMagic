import { describe, expect, it } from 'vitest'

import { filterTextLibraryAssetItems } from './TextAssetLibraryPanel'

describe('TextAssetLibraryPanel', () => {
  it('keeps text as a standalone content category and filters by title or excerpt', () => {
    const items = [
      {
        id: 'text-1',
        title: 'Launch brief',
        format: 'text/markdown' as const,
        excerpt: 'A concise product launch.',
        contentHash: 'a'.repeat(64),
        characterCount: 25,
        byteCount: 25,
        createdAt: '2026-08-11T00:00:00.000Z',
        updatedAt: '2026-08-11T00:00:00.000Z',
      },
      {
        id: 'text-2',
        title: 'Notes',
        format: 'text/plain' as const,
        excerpt: 'Second record.',
        contentHash: 'b'.repeat(64),
        characterCount: 14,
        byteCount: 14,
        createdAt: '2026-08-10T00:00:00.000Z',
        updatedAt: '2026-08-10T00:00:00.000Z',
      },
    ]
    expect(filterTextLibraryAssetItems(items, 'product')).toEqual([items[0]])
    expect(filterTextLibraryAssetItems(items, 'notes')).toEqual([items[1]])
    expect(filterTextLibraryAssetItems(items, '')).toEqual(items)
  })
})

import { describe, expect, it } from 'vitest'

import { getTextLibraryItem, listTextLibraryItems, sanitizeTextLibraryItems, type TextLibraryItem } from './textLibrary'

const item = (overrides: Partial<TextLibraryItem> = {}): TextLibraryItem => ({
  id: 'text-1',
  title: 'Brief',
  format: 'text/markdown',
  content: 'Full body',
  contentHash: 'hash-1',
  characterCount: 9,
  byteCount: 9,
  excerpt: 'Full body',
  createdAt: '2026-08-06T00:00:00.000Z',
  updatedAt: '2026-08-06T01:00:00.000Z',
  ...overrides,
})

describe('text library storage helpers', () => {
  it('drops malformed, duplicate-id, and over-limit records while preserving bounded content', () => {
    const sanitized = sanitizeTextLibraryItems([
      item(),
      item({ title: 'Duplicate id' }),
      { ...item({ id: 'too-long' }), content: 'x'.repeat(200_001) },
      { id: 'incomplete', title: 'Missing content' },
    ])

    expect(sanitized).toEqual([item()])
  })

  it('returns bounded summaries in deterministic update order and full content only by id', () => {
    const values = [
      item({ id: 'older', title: 'Older', updatedAt: '2026-08-05T00:00:00.000Z' }),
      item({ id: 'newer', title: 'Newer', excerpt: 'Launch brief', updatedAt: '2026-08-06T00:00:00.000Z' }),
    ]

    expect(listTextLibraryItems(values, 'launch')).toEqual([expect.objectContaining({ id: 'newer', title: 'Newer' })])
    expect(listTextLibraryItems(values)).toEqual([
      expect.not.objectContaining({ content: expect.anything() }),
      expect.objectContaining({ id: 'older' }),
    ])
    expect(getTextLibraryItem(values, 'newer')).toEqual(values[1])
    expect(getTextLibraryItem(values, 'missing')).toBeUndefined()
  })
})

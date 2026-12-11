import { describe, expect, it } from 'vitest'
import { creativeProjectListWindow } from './CreativeListWindow'

describe('creative project display windows', () => {
  it('keeps captured project identity and order, exposes 100 rows at a time, and does not mutate the full metadata', () => {
    const records = Array.from({ length: 1105 }, (_, index) => Object.freeze({ id: index, projectId: index % 3 ? 'A' : 'B' }))
    const original = [...records], first = creativeProjectListWindow(records, 'A')
    expect(first.items).toEqual(records.filter(record => record.projectId === 'A').slice(0, 100)); expect(first.hasMore).toBe(true); expect(first.nextLimit).toBe(200)
    const second = creativeProjectListWindow(records, 'A', first.nextLimit)
    expect(second.items).toHaveLength(200); expect(second.items.slice(0, 100)).toEqual(first.items)
    const end = creativeProjectListWindow(records, 'A', 800)
    expect(end.items).toHaveLength(end.total); expect(end.hasMore).toBe(false); expect(end.nextLimit).toBe(end.total)
    expect(records).toEqual(original); expect(creativeProjectListWindow(records, 'missing').items).toEqual([])
  })
  it('handles the exact page boundary and rejects invalid display limits', () => {
    const records = Array.from({ length: 100 }, (_, id) => ({ id, projectId: 'A' }))
    expect(creativeProjectListWindow(records, 'A')).toMatchObject({ total: 100, hasMore: false, nextLimit: 100 })
    for (const limit of [0, -1, NaN, 1.5, Infinity]) expect(() => creativeProjectListWindow(records, 'A', limit)).toThrow('window')
    expect(() => creativeProjectListWindow(records, '')).toThrow('window')
  })
})

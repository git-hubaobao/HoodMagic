import { describe, expect, it } from 'vitest'
import { updateLocalDateTime } from './LocalDateTimeField'

describe('local date and time editing', () => {
  it('preserves wall-clock time, including seconds, when changing calendar date', () => {
    const value = updateLocalDateTime('2026-10-03T23:45:12', 'date', '2026-10-04')
    expect(value).toBe('2026-10-04T23:45:12')
    expect(new Date(value).toISOString()).toBe(new Date(2026, 9, 4, 23, 45, 12).toISOString())
  })
  it('keeps incomplete input invalid instead of inventing a date or time', () => {
    const partial = updateLocalDateTime('', 'time', '18:30')
    expect(Number.isNaN(Date.parse(partial))).toBe(true)
    expect(updateLocalDateTime(partial, 'date', '2026-10-03')).toBe('2026-10-03T18:30')
    expect(updateLocalDateTime('2026-10-03T', 'date', '')).toBe('')
  })
})

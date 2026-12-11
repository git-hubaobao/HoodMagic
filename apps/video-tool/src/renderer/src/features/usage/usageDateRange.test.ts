import { describe, expect, it } from 'vitest'
import { startOfZonedDate, usageCalendarRange } from './usageDateRange'

describe('usage calendar filters in the selected timezone', () => {
  it('produces half-open UTC instants rather than assuming every day is 24 hours', () => {
    const spring = usageCalendarRange('2026-03-08', '2026-03-08', 'America/Los_Angeles')
    const autumn = usageCalendarRange('2026-11-01', '2026-11-01', 'America/Los_Angeles')
    expect(Date.parse(spring.acceptedTo!) - Date.parse(spring.acceptedFrom!)).toBe(23 * 3_600_000)
    expect(Date.parse(autumn.acceptedTo!) - Date.parse(autumn.acceptedFrom!)).toBe(25 * 3_600_000)
    expect(startOfZonedDate('2026-09-30', 'Asia/Shanghai')).toBe('2026-09-29T16:00:00.000Z')
  })
  it('supports empty ranges and leap dates but rejects invalid calendar input', () => {
    expect(usageCalendarRange('', '', 'UTC')).toEqual({})
    expect(startOfZonedDate('2024-02-29', 'UTC')).toBe('2024-02-29T00:00:00.000Z')
    expect(() => usageCalendarRange('2026-02-30', '', 'UTC')).toThrow('date')
    expect(() => usageCalendarRange('2026-10-01', '2026-09-30', 'UTC')).toThrow('precedes')
  })
})

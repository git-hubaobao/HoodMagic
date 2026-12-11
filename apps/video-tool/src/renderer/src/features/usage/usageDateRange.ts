const validatedDate = (value: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) throw new Error('Invalid calendar date.')
  const parsed = new Date(`${value}T00:00:00.000Z`)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) throw new Error('Invalid calendar date.')
  return value
}
const nextDate = (value: string): string => {
  const date = new Date(`${validatedDate(value)}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

/** Find a local calendar boundary, including 23/25-hour days and zones which skip midnight. */
export function startOfZonedDate(date: string, timezone: string): string {
  const valid = validatedDate(date)
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', calendar: 'iso8601', numberingSystem: 'latn' })
  const localDate = (instant: number): string => {
    const parts = formatter.formatToParts(instant)
    return ['year', 'month', 'day'].map((type) => parts.find((part) => part.type === type)!.value).join('-')
  }
  const center = Date.parse(`${valid}T00:00:00.000Z`)
  let low = center - 172_800_000, high = center + 172_800_000
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2)
    if (localDate(middle) < valid) low = middle + 1
    else high = middle
  }
  return new Date(low).toISOString()
}

export function usageCalendarRange(from: string, through: string, timezone: string): { acceptedFrom?: string; acceptedTo?: string } {
  if (from) validatedDate(from)
  if (through) validatedDate(through)
  if (from && through && from > through) throw new Error('The end date precedes the start date.')
  return { ...(from ? { acceptedFrom: startOfZonedDate(from, timezone) } : {}), ...(through ? { acceptedTo: startOfZonedDate(nextDate(through), timezone) } : {}) }
}

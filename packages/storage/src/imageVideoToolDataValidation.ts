export type UnknownRecord = Record<string, unknown>

export const isRecord = (value: unknown): value is UnknownRecord =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const stringValue = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

export const nonEmptyString = (value: unknown): string | undefined => {
  const result = stringValue(value)
  return result && result.trim().length > 0 ? result : undefined
}

export const finiteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

export const uniqueStrings = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return []
  }
  return [...new Set(value.filter((item): item is string => typeof item === 'string'))]
}

export const deduplicateById = <T extends { id: string }>(items: T[]): T[] => {
  const seen = new Set<string>()
  return items.filter((item) => {
    if (seen.has(item.id)) {
      return false
    }
    seen.add(item.id)
    return true
  })
}

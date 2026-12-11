import { createHash } from 'node:crypto'
/** Export retains an opaque source hint, never a reusable local registration capability. */
export function portablePortraitReferences<T>(value: T): T {
  if (Array.isArray(value)) return value.map(portablePortraitReferences) as T
  if (!value || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  const result: Record<string, unknown> = {}
  for (const [key, child] of Object.entries(record)) {
    if (key === 'officialAssetReferences') continue
    if (key === 'registrationId' && record.kind === 'official_registration' && typeof child === 'string') {
      result[key] = child.startsWith('unbound:') ? child : `unbound:${createHash('sha256').update(child).digest('hex')}`
    } else result[key] = portablePortraitReferences(child)
  }
  return result as T
}

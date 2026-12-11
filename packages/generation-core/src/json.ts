import { GenerationDomainError } from './errors'

export type JsonPrimitive = boolean | number | string | null
export type JsonValue = JsonPrimitive | JsonObject | JsonArray
export type JsonObject = Readonly<{ [key: string]: JsonValue }>
export type JsonArray = readonly JsonValue[]

const normalizeKey = (key: string): string =>
  key
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .replaceAll('-', '_')
    .toLowerCase()

const forbiddenSnapshotKey = (key: string): boolean =>
  /^(?:access_?token|api_?key|authorization|client_secret|cookie|proxy_authorization|raw(?:_provider)?_?response|refresh_?token|secret|set_cookie)$/u.test(
    normalizeKey(key),
  )

const cloneJson = (value: unknown, path: string, seen: WeakSet<object>): JsonValue => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new GenerationDomainError('invalid_snapshot', `Snapshot number at ${path} must be finite.`)
    }
    return value
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) throw new GenerationDomainError('invalid_snapshot', `Snapshot cycle detected at ${path}.`)
    seen.add(value)
    const result = Object.freeze(value.map((item, index) => cloneJson(item, `${path}[${index}]`, seen)))
    seen.delete(value)
    return result
  }
  if (typeof value !== 'object') {
    throw new GenerationDomainError('invalid_snapshot', `Snapshot value at ${path} is not JSON-compatible.`)
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new GenerationDomainError('invalid_snapshot', `Snapshot value at ${path} must be a plain object.`)
  }
  if (seen.has(value)) throw new GenerationDomainError('invalid_snapshot', `Snapshot cycle detected at ${path}.`)
  seen.add(value)

  const clone: Record<string, JsonValue> = {}
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined) continue
    if (forbiddenSnapshotKey(key)) {
      throw new GenerationDomainError('forbidden_snapshot_field', `Snapshot field ${path}.${key} is forbidden.`, {
        field: key,
      })
    }
    clone[key] = cloneJson(child, `${path}.${key}`, seen)
  }
  seen.delete(value)
  return Object.freeze(clone)
}

export const immutableJsonSnapshot = (value: unknown): JsonObject => {
  const snapshot = cloneJson(value, '$', new WeakSet())
  if (snapshot === null || Array.isArray(snapshot) || typeof snapshot !== 'object') {
    throw new GenerationDomainError('invalid_snapshot', 'Generation snapshots must be JSON objects.')
  }
  return snapshot as JsonObject
}

const canonicalize = (value: JsonValue): string => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(',')}]`
  const object = value as JsonObject
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize(object[key] as JsonValue)}`)
    .join(',')}}`
}

export const canonicalJson = (value: JsonValue): string => canonicalize(value)

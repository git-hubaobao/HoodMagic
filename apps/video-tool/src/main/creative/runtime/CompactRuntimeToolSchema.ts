import { createHash } from 'node:crypto'

type Schema = Record<string, unknown>
type Location = { schema: Schema; path: string; parent?: Record<string, unknown> | unknown[]; key?: string | number }
const mapKeywords = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'])
const arrayKeywords = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems'])
const schemaKeywords = new Set(['items', 'additionalItems', 'additionalProperties', 'unevaluatedItems', 'unevaluatedProperties', 'propertyNames', 'contains', 'not', 'if', 'then', 'else', 'contentSchema'])
const scopeKeywords = new Set(['$anchor', '$dynamicAnchor', '$dynamicRef', '$recursiveAnchor', '$recursiveRef'])
const object = (value: unknown): value is Schema => !!value && typeof value === 'object' && !Array.isArray(value)
const pointerPart = (value: string) => value.replace(/~/gu, '~0').replace(/\//gu, '~1')
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value), 'utf8')

/** Visit schema positions only. Annotation/default/enum/const payloads are data,
 * including when their fields happen to have JSON Schema keyword names. */
function children(schema: Schema, path: string): Location[] {
  const result: Location[] = []
  for (const [keyword, value] of Object.entries(schema)) {
    const location = `${path}/${pointerPart(keyword)}`
    if (mapKeywords.has(keyword) && object(value)) {
      for (const [key, child] of Object.entries(value)) if (object(child)) result.push({ schema: child, path: `${location}/${pointerPart(key)}`, parent: value, key })
    } else if ((arrayKeywords.has(keyword) || keyword === 'items') && Array.isArray(value)) {
      value.forEach((child, key) => { if (object(child)) result.push({ schema: child, path: `${location}/${key}`, parent: value, key }) })
    } else if (schemaKeywords.has(keyword) && object(value)) result.push({ schema: value, path: location, parent: schema, key: keyword })
    else if (keyword === 'dependencies' && object(value)) {
      for (const [key, child] of Object.entries(value)) if (object(child)) result.push({ schema: child, path: `${location}/${pointerPart(key)}`, parent: value, key })
    }
  }
  return result
}

function pointerTarget(root: Schema, reference: string): { path: string; schema: Schema } | undefined {
  if (!reference.startsWith('#')) return
  let fragment: string
  try { fragment = decodeURIComponent(reference.slice(1)) } catch { return }
  if (fragment !== '' && !fragment.startsWith('/')) return
  const parts = fragment === '' ? [] : fragment.slice(1).split('/')
  if (parts.some(part => /~(?![01])/u.test(part))) return
  const decoded = parts.map(part => part.replace(/~1/gu, '/').replace(/~0/gu, '~'))
  let target: unknown = root
  for (const part of decoded) target = target && typeof target === 'object' && Object.hasOwn(target, part) ? (target as Schema)[part] : undefined
  return object(target) ? { schema: target, path: decoded.length ? `/${decoded.map(pointerPart).join('/')}` : '' } : undefined
}

function locations(root: Schema): Location[] {
  const result: Location[] = []
  const visit = (location: Location): void => { result.push(location); children(location.schema, location.path).forEach(visit) }
  visit({ schema: root, path: '' })
  return result
}

/** Strongly connected schema/reference components stay at their original
 * definition paths. Ordinary local recursion remains available to validators. */
function cyclicSchemas(root: Schema): WeakSet<Schema> {
  const cyclic = new WeakSet<Schema>(), indices = new WeakMap<Schema, number>(), low = new WeakMap<Schema, number>()
  const stack: Schema[] = [], active = new WeakSet<Schema>()
  let next = 0
  const visit = (node: Schema): void => {
    const index = next++
    indices.set(node, index); low.set(node, index); stack.push(node); active.add(node)
    const edges = children(node, '').map(child => child.schema)
    if (typeof node.$ref === 'string') { const target = pointerTarget(root, node.$ref); if (target) edges.push(target.schema) }
    for (const child of edges) {
      if (!indices.has(child)) { visit(child); low.set(node, Math.min(low.get(node)!, low.get(child)!)) }
      else if (active.has(child)) low.set(node, Math.min(low.get(node)!, indices.get(child)!))
    }
    if (low.get(node) !== index) return
    const component: Schema[] = []
    let member: Schema
    do { member = stack.pop()!; active.delete(member); component.push(member) } while (member !== node)
    if (component.length > 1 || edges.includes(node)) component.forEach(item => cyclic.add(item))
  }
  visit(root)
  return cyclic
}

function inlineSingleUseDefinitions(root: Schema): void {
  const cyclic = cyclicSchemas(root), protectedDefinitions = new Set<string>()
  for (const keyword of ['$defs', 'definitions']) {
    if (!object(root[keyword])) continue
    for (const [key, value] of Object.entries(root[keyword])) if (object(value) && cyclic.has(value)) protectedDefinitions.add(`/${keyword}/${pointerPart(key)}`)
  }
  for (;;) {
    const references = new Map<string, Location[]>()
    for (const location of locations(root)) if (typeof location.schema.$ref === 'string') {
      const target = pointerTarget(root, location.schema.$ref)
      if (target) { const entries = references.get(target.path) ?? []; entries.push(location); references.set(target.path, entries) }
    }
    let changed = false
    for (const keyword of ['$defs', 'definitions']) {
      const definitions = root[keyword]
      if (!object(definitions)) continue
      for (const key of Object.keys(definitions).sort()) {
        const path = `/${keyword}/${pointerPart(key)}`, uses = references.get(path), definition = definitions[key]
        if (!object(definition) || protectedDefinitions.has(path) || uses?.length !== 1) continue
        const use = uses[0]!
        if (!use.parent || use.path.startsWith(`${path}/`) || use.path === path || Object.keys(use.schema).length !== 1) continue
        if ([...references.keys()].some(target => target.startsWith(`${path}/`))) continue
        const replacement = structuredClone(definition)
        if (Array.isArray(use.parent)) use.parent[Number(use.key)] = replacement
        else use.parent[String(use.key)] = replacement
        delete definitions[key]
        changed = true
        break
      }
      if (changed) break
    }
    if (!changed) return
  }
}

function shortenDefinitionNames(root: Schema): void {
  const names = new Map<string, string>()
  for (const keyword of ['$defs', 'definitions']) {
    const definitions = root[keyword]
    if (!object(definitions)) continue
    Object.keys(definitions).sort().forEach((key, index) => names.set(`/${keyword}/${pointerPart(key)}`, `/${keyword}/${index.toString(36)}`))
  }
  // Resolve against the original dictionary before changing any of its keys.
  const replacements: { schema: Schema; reference: string }[] = []
  for (const { schema } of locations(root)) if (typeof schema.$ref === 'string') {
    const target = pointerTarget(root, schema.$ref)
    if (target) for (const [before, after] of names) if (target.path === before || target.path.startsWith(`${before}/`)) {
      const pointer = `${after}${target.path.slice(before.length)}`
      replacements.push({ schema, reference: `#${pointer.split('/').map(part => encodeURIComponent(part).replace(/%24/gu, '$')).join('/')}` }); break
    }
  }
  for (const keyword of ['$defs', 'definitions']) {
    const definitions = root[keyword]
    if (!object(definitions)) continue
    root[keyword] = Object.fromEntries(Object.keys(definitions).sort().map((key, index) => [index.toString(36), definitions[key]]))
  }
  for (const { schema, reference } of replacements) schema.$ref = reference
}

/** Keep the full shared/native contract intact and compact only its runtime
 * representation. Repeated schemas become root-local references; single-use
 * acyclic definition indirections are inlined and private definition names are
 * shortened. All fields, constraints, annotations and model parameters remain.
 *
 * Resource/anchor/dynamic-reference scopes and unresolved reference graphs are
 * left intact. Only reference-free schemas are extracted, preserving existing
 * recursive graphs. Pointer targets retain their original paths: their strict
 * ancestors cannot be moved into a generated definition. */
export function compactRuntimeToolSchema(schema: Schema): Schema {
  const protectedPaths = new Set<string>(), states = new WeakMap<Schema, 'visiting' | 'done'>()
  const inspect = (node: Schema, path: string): boolean => {
    if (states.get(node) === 'visiting') return false
    if (states.get(node) === 'done') return true
    if (path && Object.hasOwn(node, '$id') || Object.keys(node).some(key => scopeKeywords.has(key))) return false
    states.set(node, 'visiting')
    if (typeof node.$ref === 'string') {
      const target = pointerTarget(schema, node.$ref)
      if (!target) return false
      const parts = target.path.split('/').slice(1)
      for (let length = 0; length < parts.length; length++) protectedPaths.add(length ? `/${parts.slice(0, length).join('/')}` : '')
    }
    for (const child of children(node, path)) if (!inspect(child.schema, child.path)) return false
    states.set(node, 'done')
    return true
  }
  if (!inspect(schema, '')) return schema
  // Source schemas reuse constants as JavaScript object aliases. The wire is a
  // JSON tree: copying that tree prevents an edit at one path from changing a
  // different, protected pointer ancestor through a shared source object.
  const originalJson = JSON.stringify(schema), originalBytes = Buffer.byteLength(originalJson, 'utf8'), result = JSON.parse(originalJson) as Schema, generated = new Set<string>()
  if (Object.hasOwn(result, '$defs') && !object(result.$defs)) return schema
  const containsReference = (node: Schema): boolean => typeof node.$ref === 'string' || children(node, '').some(child => containsReference(child.schema))
  for (;;) {
    const groups = new Map<string, { locations: Location[]; size: number }>()
    const collect = (location: Location): void => {
      const { schema: node, path } = location
      if (path && !protectedPaths.has(path) && !generated.has(path) && !Object.hasOwn(node, '$defs') && !Object.hasOwn(node, 'definitions') && !containsReference(node)) {
        const serialized = JSON.stringify(node), size = Buffer.byteLength(serialized, 'utf8')
        if (size >= 64) {
          const group = groups.get(serialized)
          if (group) group.locations.push(location)
          else groups.set(serialized, { locations: [location], size })
        }
      }
      for (const child of children(node, path)) collect(child)
    }
    collect({ schema: result, path: '' })
    let best: { serialized: string; locations: Location[]; name: string; saving: number } | undefined
    for (const [serialized, group] of groups) {
      if (group.locations.length < 2) continue
      const definitions = (result.$defs ?? {}) as Schema
      const stem = `hmrt_${createHash('sha256').update(serialized).digest('hex').slice(0, 12)}`
      let name = stem, suffix = 0
      while (Object.hasOwn(definitions, name)) name = `${stem}_${++suffix}`
      const referenceBytes = bytes({ $ref: `#/$defs/${name}` })
      // Adapter wrapping adds 17 bytes to each local reference. Account for it
      // before extraction, so a source-level saving cannot inflate the wire.
      const saving = group.size * (group.locations.length - 1) - (referenceBytes + 17) * group.locations.length - bytes(name) - 12
      if (saving > 0 && (!best || saving > best.saving)) best = { serialized, locations: group.locations, name, saving }
    }
    if (!best) break
    const definitions = (result.$defs ??= {}) as Schema
    definitions[best.name] = JSON.parse(best.serialized)
    generated.add(`/$defs/${best.name}`)
    for (const location of best.locations) {
      if (Array.isArray(location.parent)) location.parent[Number(location.key)] = { $ref: `#/$defs/${best.name}` }
      else location.parent![String(location.key)] = { $ref: `#/$defs/${best.name}` }
    }
  }
  inlineSingleUseDefinitions(result)
  shortenDefinitionNames(result)
  return bytes(result) < originalBytes ? result : schema
}

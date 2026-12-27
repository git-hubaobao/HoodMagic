import { nativeChatCanvasSchemaData } from './NativeChatCanvasResultSchemaData'
import type { NativeDomainJsonSchema } from './CreativeDomainToolContract'

type Schema = NativeDomainJsonSchema
const schemas = nativeChatCanvasSchemaData.schemas as Readonly<Record<string, Schema>>
const definitions = nativeChatCanvasSchemaData.definitions as Readonly<Record<string, Schema>>
const cache = new Map<string, Schema>()
const refName = (value: unknown): string | undefined => typeof value === 'string' && value.startsWith('#/$defs/') ? value.slice(8) : undefined
const resolve = (schema: Schema): Schema => {
  const name = refName(schema.$ref)
  if (!name) return schema
  const value = definitions[name]
  if (!value) throw new Error(`native_result_schema_reference_missing:${name}`)
  return resolve(value)
}

/** The owner places $defs at the common receipt root and this $ref in result.
 * Only reachable definitions are included, so a Canvas read never carries
 * all Canvas, video, audio and archive contracts. */
export function schemaForNativeChatCanvasResult(name: string): Schema | undefined {
  const source = schemas[name]
  if (!source) return undefined
  const saved = cache.get(name); if (saved) return saved
  const selected: Record<string, Schema> = {}
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach(visit); return }
    const schema = value as Schema, reference = refName(schema.$ref)
    if (reference && !selected[reference]) { const target = definitions[reference]; if (!target) throw new Error('native_result_schema_reference_missing'); selected[reference] = target; visit(target) }
    Object.values(schema).forEach(visit)
  }
  visit(source)
  const result = { ...source, $defs: selected }; cache.set(name, result); return result
}

function shapeMatches(input: Schema, value: unknown, depth = 0): boolean {
  if (depth > 100) return false
  const schema = resolve(input)
  if (Array.isArray(schema.anyOf)) return (schema.anyOf as Schema[]).some(branch => shapeMatches(branch, value, depth + 1))
  if (Object.hasOwn(schema, 'const')) return value === schema.const
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) return false
  if (schema.type === 'null') return value === null || value === undefined
  if (schema.type === 'string') return typeof value === 'string'
  if (schema.type === 'boolean') return typeof value === 'boolean'
  if (schema.type === 'number' || schema.type === 'integer') return typeof value === 'number' && Number.isFinite(value) && (schema.type !== 'integer' || Number.isSafeInteger(value))
  if (schema.type === 'array') return Array.isArray(value) && value.every(item => shapeMatches(schema.items as Schema, item, depth + 1))
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false
    const record = value as Record<string, unknown>, properties = schema.properties as Record<string, Schema>
    return ((schema.required ?? []) as string[]).every(key => Object.hasOwn(record, key)) && Object.entries(properties).every(([key, field]) => !Object.hasOwn(record, key) || record[key] === undefined || shapeMatches(field, record[key], depth + 1))
  }
  return false
}
function project(input: Schema, value: unknown, path: string, depth = 0): unknown {
  if (depth > 100) throw new Error(`native_result_projection_depth:${path}`)
  const schema = resolve(input)
  if (Array.isArray(schema.anyOf)) {
    const branch = (schema.anyOf as Schema[]).find(item => shapeMatches(item, value))
    if (!branch) throw new Error(`native_result_projection_variant:${path}`)
    return project(branch, value, path, depth + 1)
  }
  if (schema.type === 'null') return null
  if (!shapeMatches(schema, value)) throw new Error(`native_result_projection_shape:${path}`)
  if (schema.type === 'array') return (value as unknown[]).map((item, index) => project(schema.items as Schema, item, `${path}[${index}]`, depth + 1))
  if (schema.type === 'object') {
    const record = value as Record<string, unknown>, fields = schema.properties as Record<string, Schema>, projected: Record<string, unknown> = {}
    for (const [key, field] of Object.entries(fields)) if (Object.hasOwn(record, key) && record[key] !== undefined) projected[key] = project(field, record[key], `${path}.${key}`, depth + 1)
    // Native archive payloads and schema-defined parameter maps are the only
    // dynamic structures. Every value still follows its declared JSON type.
    if (schema.additionalProperties && typeof schema.additionalProperties === 'object') for (const [key, field] of Object.entries(record)) if (!Object.hasOwn(fields, key)) projected[key] = project(schema.additionalProperties as Schema, field, `${path}.${key}`, depth + 1)
    return projected
  }
  return value
}

/** This is a transport projection, never a new store or execution authority.
 * Undefined native lookups become explicit null; unknown capability names
 * retain their owner's output and are not advertised by this module. */
export function projectNativeChatCanvasResult(name: string, value: unknown): unknown {
  const schema = schemas[name]
  if (name.startsWith('chat_')) throw new Error(`native_result_tool_schema_missing:${name}`)
  return schema ? project(schema, value, '$.result') : value
}
export const nativeChatCanvasResultSchemaNames: readonly string[] = Object.keys(schemas)

/** Pure validation for generated native result schemas, including references
 * and recursive JSON archive values. Extra fields are rejected after the
 * explicit transport projection rather than silently accepted. */
export function validateNativeChatCanvasResult(name: string, value: unknown): void {
  const schema = schemas[name]
  if (!schema) throw new Error(`native_result_tool_schema_missing:${name}`)
  const strict = (input: Schema, candidate: unknown, path: string, depth = 0): void => {
    if (depth > 100) throw new Error(`native_result_validation_depth:${path}`)
    const current = resolve(input)
    if (Array.isArray(current.anyOf)) {
      const variants = current.anyOf as Schema[]
      for (const variant of variants) { try { strict(variant, candidate, path, depth + 1); return } catch { /* try the declared variant */ } }
      throw new Error(`native_result_validation_variant:${path}`)
    }
    if (!shapeMatches(current, candidate)) throw new Error(`native_result_validation_shape:${path}`)
    if (current.type === 'array') (candidate as unknown[]).forEach((item, index) => strict(current.items as Schema, item, `${path}[${index}]`, depth + 1))
    if (current.type === 'object') {
      const properties = current.properties as Record<string, Schema>
      for (const [key, field] of Object.entries(candidate as Record<string, unknown>)) {
        if (Object.hasOwn(properties, key)) strict(properties[key]!, field, `${path}.${key}`, depth + 1)
        else if (current.additionalProperties && typeof current.additionalProperties === 'object') strict(current.additionalProperties as Schema, field, `${path}.${key}`, depth + 1)
        else throw new Error(`native_result_validation_extra:${path}.${key}`)
      }
    }
  }
  strict(schema, value, '$.result')
}

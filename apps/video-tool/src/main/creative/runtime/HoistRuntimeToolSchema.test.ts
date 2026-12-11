import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { describe, expect, it } from 'vitest'
import { hoistRuntimeToolSchema, hoistRuntimeWireTool } from './HoistRuntimeToolSchema'

type Schema = Record<string, unknown>
const validate = (schema: Schema) => new AjvJsonSchemaValidator().getValidator(schema)

describe('Main model wire definition hoisting', () => {
  it('retains complete recursive input semantics with shorter root-local references and no source mutation', () => {
    const schema = { type: 'object', properties: { input: { type: 'object', $defs: { node: { type: 'object', properties: { text: { type: 'string', minLength: 1 }, next: { $ref: '#/properties/input/$defs/node' } }, required: ['text'], additionalProperties: false } }, properties: { start: { $ref: '#/properties/input/$defs/node' } }, required: ['start'], additionalProperties: false } }, required: ['input'], additionalProperties: false }
    const before = structuredClone(schema), result = hoistRuntimeToolSchema(schema), originalValidator = validate(schema), resultValidator = validate(result)
    for (const input of [{ start: { text: 'A', next: { text: 'B' } } }, { start: { text: '' } }, { start: { text: 'A', next: {} } }, { start: { text: 'A', invented: true } }]) expect(resultValidator({ input }).valid).toBe(originalValidator({ input }).valid)
    expect(resultValidator({ input: { start: { text: 'A' } } }).valid).toBe(true)
    expect(result.properties).toMatchObject({ input: { properties: { start: { $ref: '#/$defs/node' } } } })
    expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(Buffer.byteLength(JSON.stringify(schema)))
    expect(schema).toEqual(before)
  })

  it('preserves root definitions, name collisions, encoded descendant targets and reference-shaped const data', () => {
    const payload = { $ref: '#/properties/input/$defs/value', properties: { $ref: '#' } }
    const schema = { type: 'object', $defs: { value: { type: 'string' } }, properties: { input: { type: 'object', $defs: { value: { type: 'object', properties: { 'rate%/#中': { type: 'integer', minimum: 2 } } } }, properties: { amount: { $ref: '#/properties/input/$defs/value/properties/rate%25~1%23%E4%B8%AD' }, duplicate: { $ref: '#/properties/input/$defs/value/properties/rate%25~1%23%E4%B8%AD' }, data: { const: payload } }, required: ['amount', 'duplicate', 'data'] } }, required: ['input'] }
    const result = hoistRuntimeToolSchema(schema), accepts = validate(result)
    expect(result.$defs).toMatchObject({ value: { type: 'string' } })
    expect(accepts({ input: { amount: 2, duplicate: 3, data: payload } }).valid).toBe(true)
    expect(accepts({ input: { amount: 1, duplicate: 3, data: payload } }).valid).toBe(false)
    expect((result.properties as Schema).input).toMatchObject({ properties: { data: { const: payload } } })
  })

  it('keeps scoped and external schemas intact and adapts both real protocol tool envelopes', () => {
    const schema = { type: 'object', properties: { input: { type: 'object', $defs: { value: { type: 'integer' } }, properties: { first: { $ref: '#/properties/input/$defs/value' }, second: { $ref: '#/properties/input/$defs/value' } } } } }
    for (const keyword of ['$id', '$anchor', '$dynamicRef']) {
      const scoped = { ...schema, [keyword]: 'https://hoodmagic.invalid/schema' }
      expect(hoistRuntimeToolSchema(scoped)).toBe(scoped)
    }
    const external = { ...schema, $ref: 'remote.json' }
    expect(hoistRuntimeToolSchema(external)).toBe(external)
    const result = hoistRuntimeToolSchema(schema)
    expect(hoistRuntimeWireTool({ type: 'function', function: { name: 'canvas_apply', parameters: schema } })).toEqual({ type: 'function', function: { name: 'canvas_apply', parameters: result } })
    expect(hoistRuntimeWireTool({ type: 'function', name: 'canvas_apply', parameters: schema })).toEqual({ type: 'function', name: 'canvas_apply', parameters: result })
    expect(hoistRuntimeWireTool({ type: 'image_generation' })).toEqual({ type: 'image_generation' })
  })
})

import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv'
import { describe, expect, it } from 'vitest'
import { creativeGoalProposalSchema } from '../../../shared/nativeTools/goalSchema'
import { wrapNativeRuntimeToolSchema } from './OpenCodeRuntimeAdapter'

type Schema = Record<string, unknown>
const wrapped = (schema: Schema) => ({ type: 'object', properties: wrapNativeRuntimeToolSchema(schema), required: ['input'], additionalProperties: false })
const validate = (schema: Schema) => new AjvJsonSchemaValidator().getValidator(schema)

describe('official runtime schema wrapper', () => {
  it('keeps the full goal contract valid after compaction and wrapper-local pointer rebasing', () => {
    const schema = wrapped(creativeGoalProposalSchema), accepts = validate(schema)
    const discussion = { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] }
    const native = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'body', kind: 'chat_message', source: 'created' }], requirements: [{ id: 'exact', kind: 'text_exact', targetSlot: 'body', text: 'Editable text' }] }
    expect(accepts({ input: discussion }).valid).toBe(true)
    expect(accepts({ input: native }).valid).toBe(true)
    expect(accepts({ input: { ...native, slots: [] } }).valid).toBe(false)
    expect(accepts({ input: { ...discussion, unsupported: true } }).valid).toBe(false)
    expect(accepts({ ...discussion }).valid).toBe(false)
    expect(Buffer.byteLength(JSON.stringify(schema))).toBeLessThan(22_000)
  })

  it('resolves existing escaped local references without rewriting reference-shaped business data', () => {
    const payload = { $ref: '#/$defs/reference-shaped-data', properties: { $ref: '#' } }
    const schema = { type: 'object', $defs: { 'value/~': { type: 'integer', minimum: 2 } }, properties: { number: { $ref: '#/$defs/value~1~0' }, data: { const: payload, default: payload, examples: [payload] } }, required: ['number', 'data'], additionalProperties: false }
    const before = structuredClone(schema), result = wrapped(schema), accepts = validate(result)
    expect(accepts({ input: { number: 2, data: payload } }).valid).toBe(true)
    expect(accepts({ input: { number: 1, data: payload } }).valid).toBe(false)
    expect(accepts({ input: { number: 2, data: { ...payload, $ref: '#/properties/input/$defs/reference-shaped-data' } } }).valid).toBe(false)
    expect((result.properties.input as Schema).properties).toMatchObject({ data: { const: payload, default: payload, examples: [payload] } })
    expect(schema).toEqual(before)
  })

  it('retains separate root and nested $id resource scopes', () => {
    const resource = { $id: 'https://hoodmagic.invalid/runtime-input', type: 'object', $defs: { value: { type: 'integer', minimum: 2 } }, properties: { value: { $ref: '#/$defs/value' } }, required: ['value'] }
    const root = wrapped(resource), rootValidator = validate(root)
    expect(rootValidator({ input: { value: 2 } }).valid).toBe(true)
    expect(rootValidator({ input: { value: 1 } }).valid).toBe(false)
    // A single bare reference may be losslessly inlined before wrapping.
    // Positive/negative validation above proves the resource still resolves.
    expect(resource.properties.value.$ref).toBe('#/$defs/value')
    const nested = wrapped({ type: 'object', properties: { child: resource }, required: ['child'] }), nestedValidator = validate(nested)
    expect(nestedValidator({ input: { child: { value: 2 } } }).valid).toBe(true)
    expect(nestedValidator({ input: { child: { value: 1 } } }).valid).toBe(false)
  })

  it('resolves URI-encoded local pointer fragments at the wrapped resource', () => {
    const schema = wrapped({ type: 'object', $defs: { value: { type: 'integer', minimum: 2 } }, properties: { value: { $ref: '#%2F$defs%2Fvalue' } }, required: ['value'] }), accepts = validate(schema)
    expect(accepts({ input: { value: 2 } }).valid).toBe(true)
    expect(accepts({ input: { value: 1 } }).valid).toBe(false)
  })

  it('rebases a recursive root pointer while preserving optional fields', () => {
    const schema = wrapped({ type: 'object', properties: { name: { type: 'string', minLength: 1 }, next: { $ref: '#' } }, required: ['name'], additionalProperties: false }), accepts = validate(schema)
    expect(accepts({ input: { name: 'first', next: { name: 'second' } } }).valid).toBe(true)
    expect(accepts({ input: { name: 'first' } }).valid).toBe(true)
    expect(accepts({ input: { name: 'first', next: {} } }).valid).toBe(false)
  })
})

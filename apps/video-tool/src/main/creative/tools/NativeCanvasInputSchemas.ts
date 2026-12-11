import { CreativeDomainInputError, type NativeDomainJsonSchema as Schema } from './CreativeDomainToolContract'
import { nativeCanvasInputSchemaData } from './NativeCanvasInputSchemaData'

const definitions = nativeCanvasInputSchemaData.definitions as Readonly<Record<string, Schema>>
const resolve = (schema: Schema): Schema => {
  if (typeof schema.$ref !== 'string') return schema
  const key = schema.$ref.startsWith('#/$defs/') ? schema.$ref.slice(8) : ''
  const target = definitions[key]
  if (!target) throw new Error(`native_canvas_input_reference_missing:${String(schema.$ref)}`)
  return resolve(target)
}

/** The registry hoists these definitions to the tool input root. Prefix c*
 * prevents collisions with the separately generated native result contract. */
export const nativeCanvasOperationsInputSchema: Schema = {
  ...resolve(nativeCanvasInputSchemaData.schemas.canvas_operations), minItems: 1, maxItems: 1000, $defs: definitions,
  description: 'Native semantic operation objects. Each node type has its complete native data fields. Main assigns permanent new-node identities. Use add_nodes with edit_sequence and empty picture/audio clip arrays for an AV timeline; concrete original clips use the dedicated sequence tools. Connect a separate_av recipe node to an edit_sequence with silentVideo → sequencePicture or separatedAudio → sequenceAudio, one edge per track input, order 0, without a binding. These edges edit topology only and do not run a recipe. Ordinary image references use image_generation/functionMode=generate; masked image editing requires a distinct image_editor source and mask. Prefer canvas_create_nodes for configured native defaults.',
}

const broadMatch = (source: Schema, candidate: unknown): boolean => {
  const schema = resolve(source)
  if (Object.hasOwn(schema, 'const')) return candidate === schema.const
  if (Array.isArray(schema.anyOf)) return (schema.anyOf as Schema[]).some(branch => broadMatch(branch, candidate))
  if (schema.type === 'null') return candidate === null
  if (schema.type === 'array') return Array.isArray(candidate)
  if (schema.type === 'object') return !!candidate && typeof candidate === 'object' && !Array.isArray(candidate)
  return typeof candidate === schema.type
}

/** Full generated structure is validated before the imported native sanitizers
 * or command journal. A schema mismatch is a known pre-effect rejection. */
export function validateNativeCanvasOperations(input: unknown): void {
  const validate = (source: Schema, value: unknown, path: string, depth = 0): void => {
    const fail = (message: string): never => { throw new CreativeDomainInputError(path, message) }
    if (depth > 100) fail('Native Canvas input exceeds its supported nesting depth.')
    const schema = resolve(source)
    if (Array.isArray(schema.anyOf)) {
      const branches = schema.anyOf as Schema[]
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const record = value as Record<string, unknown>
        const discriminated = branches.filter(branch => Object.entries((resolve(branch).properties ?? {}) as Record<string, Schema>).some(([key, field]) => Object.hasOwn(resolve(field), 'const') && resolve(field).const === record[key]))
        if (discriminated.length === 1) { validate(discriminated[0]!, value, path, depth + 1); return }
      }
      const matches = branches.filter(branch => broadMatch(branch, value))
      if (matches.length === 1) { validate(matches[0]!, value, path, depth + 1); return }
      const failures: CreativeDomainInputError[] = []
      for (const branch of matches) {
        try { validate(branch, value, path, depth + 1); return } catch (error) { if (!(error instanceof CreativeDomainInputError)) throw error; failures.push(error) }
      }
      if (failures.length) throw failures.sort((a, b) => b.path.length - a.path.length)[0]
      fail('Use a supported native Canvas variant and its required fields.')
    }
    if (Object.hasOwn(schema, 'const') && value !== schema.const) fail(`Expected ${String(schema.const)}.`)
    if (!schema.type && Object.hasOwn(schema, 'const')) return
    if (schema.type === 'string' && typeof value === 'string' || schema.type === 'boolean' && typeof value === 'boolean' || schema.type === 'null' && value === null) return
    if (schema.type === 'number' && typeof value === 'number' && Number.isFinite(value)) return
    if (schema.type === 'array' && Array.isArray(value)) {
      if (typeof schema.minItems === 'number' && value.length < schema.minItems || typeof schema.maxItems === 'number' && value.length > schema.maxItems) fail('The native operation list is outside its supported bounds.')
      value.forEach((item, index) => validate(schema.items as Schema, item, `${path}[${index}]`, depth + 1)); return
    }
    if (schema.type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
      const properties = schema.properties as Record<string, Schema>, record = value as Record<string, unknown>
      for (const field of schema.required as string[]) if (record[field] === undefined) throw new CreativeDomainInputError(`${path}.${field}`, 'This native field is required.')
      for (const [key, item] of Object.entries(record)) {
        if (Object.hasOwn(properties, key)) { if (item !== undefined) validate(properties[key]!, item, `${path}.${key}`, depth + 1) }
        else if (schema.additionalProperties && typeof schema.additionalProperties === 'object') validate(schema.additionalProperties as Schema, item, `${path}.${key}`, depth + 1)
        else throw new CreativeDomainInputError(`${path}.${key}`, 'This field is not supported by the native Canvas variant.')
      }
      return
    }
    fail(`Expected ${String(schema.type ?? 'a native value')}.`)
  }
  validate(nativeCanvasOperationsInputSchema, input, '$.operations')
}

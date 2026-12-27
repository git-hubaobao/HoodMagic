type Schema = Record<string, unknown>
const object = (value: unknown): value is Schema => !!value && typeof value === 'object' && !Array.isArray(value)
const maps = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies'])
const arrays = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems'])
const singles = new Set(['items', 'additionalItems', 'additionalProperties', 'unevaluatedItems', 'unevaluatedProperties', 'propertyNames', 'contains', 'not', 'if', 'then', 'else', 'contentSchema'])
const scoped = new Set(['$id', '$anchor', '$dynamicAnchor', '$dynamicRef', '$recursiveAnchor', '$recursiveRef'])
function visit(node: Schema, action: (schema: Schema) => void): void {
  action(node)
  for (const [key, value] of Object.entries(node)) {
    if (maps.has(key) && object(value)) Object.values(value).forEach(child => { if (object(child)) visit(child, action) })
    else if ((arrays.has(key) || key === 'items') && Array.isArray(value)) value.forEach(child => { if (object(child)) visit(child, action) })
    else if (singles.has(key) && object(value)) visit(value, action)
  }
}
const pointerPart = (value: string) => value.replace(/~/gu, '~0').replace(/\//gu, '~1')
const fragment = (parts: string[]) => `#${encodeURI(`/${parts.map(pointerPart).join('/')}`).replace(/#/gu, '%23')}`

/** The legacy embedded agent args bridge can only emit named arguments. Once its
 * actual parameters schema reaches Main, move input-local definitions to that
 * parameters root and shorten their references. No business fields or schema
 * constraints are removed. Resource scopes and nonlocal references stay intact. */
export function hoistRuntimeToolSchema(schema: Schema): Schema {
  const input = object(schema.properties) && object(schema.properties.input) ? schema.properties.input : undefined
  if (!input || !object(input.$defs) || Object.hasOwn(schema, '$defs') && !object(schema.$defs)) return schema
  let unsafe = false
  visit(schema, node => {
    if (Object.keys(node).some(key => scoped.has(key))) unsafe = true
    if (typeof node.$ref === 'string') {
      try {
        const pointer = decodeURIComponent(node.$ref.slice(1))
        if (!node.$ref.startsWith('#') || pointer !== '' && !pointer.startsWith('/') || /~(?![01])/u.test(pointer) || pointer === '/properties/input/$defs') unsafe = true
      } catch { unsafe = true }
    }
  })
  if (unsafe) return schema
  const result = structuredClone(schema), resultInput = (result.properties as Schema).input as Schema
  const originalDefinitions = resultInput.$defs as Schema, definitions = (result.$defs ??= {}) as Schema
  const names = new Map<string, string>()
  for (const [key, value] of Object.entries(originalDefinitions)) {
    let name = key, suffix = 0
    while (Object.hasOwn(definitions, name)) name = `hm_input_${++suffix}_${key}`
    names.set(key, name)
    Object.defineProperty(definitions, name, { value, writable: true, enumerable: true, configurable: true })
  }
  delete resultInput.$defs
  visit(result, node => {
    if (typeof node.$ref !== 'string') return
    const pointer = decodeURIComponent(node.$ref.slice(1))
    const parts = pointer.slice(1).split('/').map(part => part.replace(/~1/gu, '/').replace(/~0/gu, '~'))
    if (parts[0] === 'properties' && parts[1] === 'input' && parts[2] === '$defs' && names.has(parts[3]!)) {
      node.$ref = fragment(['$defs', names.get(parts[3]!)!, ...parts.slice(4)])
    }
  })
  return Buffer.byteLength(JSON.stringify(result)) < Buffer.byteLength(JSON.stringify(schema)) ? result : schema
}

/** Chat Completions and Responses have different function-tool envelopes. */
export function hoistRuntimeWireTool(tool: unknown): unknown {
  if (!object(tool)) return tool
  if (object(tool.function) && object(tool.function.parameters)) return { ...tool, function: { ...tool.function, parameters: hoistRuntimeToolSchema(tool.function.parameters) } }
  if (object(tool.parameters)) return { ...tool, parameters: hoistRuntimeToolSchema(tool.parameters) }
  return tool
}

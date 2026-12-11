import ts from 'typescript'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const configFile = ts.readConfigFile(path.join(root, 'apps/video-tool/tsconfig.json'), ts.sys.readFile)
const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, path.join(root, 'apps/video-tool'))
const sourcePath = path.join(root, 'apps/video-tool/src/main/creative/tools/NativeChatCanvasOutputTypes.ts')
const inputSourcePath = path.join(root, 'apps/video-tool/src/main/creative/tools/NativeCanvasInputTypes.ts')
const program = ts.createProgram([sourcePath, inputSourcePath], { ...parsed.options, noEmit: true, composite: false }), checker = program.getTypeChecker()
const generateMap = (sourcePath, typeName, prefix) => {
const source = program.getSourceFile(sourcePath)
const definition = source.statements.find(statement => ts.isTypeAliasDeclaration(statement) && statement.name.text === typeName)
const map = checker.getTypeAtLocation(definition), definitions = {}, known = new Map()
const filtered = type => type.isUnion() ? type.types.filter(part => !(part.flags & ts.TypeFlags.Undefined)) : [type]
const schemaFor = (type, location, trail) => {
  const f = ts.TypeFlags
  if (type.flags & (f.Any | f.Unknown)) throw new Error(`Unbounded native output at ${trail}: ${checker.typeToString(type)}`)
  if (type.flags & f.Never) return false
  if (type.flags & f.StringLiteral) return { const: type.value }
  if (type.flags & f.NumberLiteral) return { const: type.value }
  if (type.flags & f.BooleanLiteral) return { const: type.intrinsicName === 'true' }
  if (type.flags & f.Null) return { type: 'null' }
  if (type.flags & f.StringLike) return { type: 'string' }
  if (type.flags & f.NumberLike) return { type: 'number' }
  if (type.flags & f.Boolean) return { type: 'boolean' }
  const prior = known.get(type.id)
  if (prior) return { $ref: `#/$defs/${prior}` }
  const name = `${prefix}${known.size}_${(type.aliasSymbol?.name ?? type.getSymbol()?.name ?? 'object').replace(/[^a-zA-Z0-9_]/gu, '')}`
  known.set(type.id, name)
  if (type.isUnion()) {
    const variants = filtered(type), result = variants.length === 1 ? schemaFor(variants[0], location, trail) : { anyOf: variants.map(part => schemaFor(part, location, trail)) }
    definitions[name] = result
    return { $ref: `#/$defs/${name}` }
  }
  if (checker.isArrayType(type) || checker.isTupleType(type) || type.getSymbol()?.name === 'ReadonlyArray') {
    const [element] = checker.getTypeArguments(type)
    if (!element && checker.isTupleType(type)) {
      definitions[name] = { type: 'array', items: false, maxItems: 0 }
      return { $ref: `#/$defs/${name}` }
    }
    if (!element) throw new Error(`Missing array element at ${trail}`)
    definitions[name] = { type: 'array', items: schemaFor(element, location, `${trail}[]`) }
    return { $ref: `#/$defs/${name}` }
  }
  if (!(type.flags & f.Object || type.isIntersection())) throw new Error(`Unsupported output type at ${trail}: ${checker.typeToString(type)}`)
  const result = { type: 'object', properties: {}, required: [], additionalProperties: false }; definitions[name] = result
  for (const property of checker.getPropertiesOfType(type)) {
    if (['localFilePath', 'localFileUrl', 'providerBaseUrl', 'apiKey', 'credentials', 'endpointConfig', 'raw', 'acceptedRecipe'].includes(property.name)) continue
    const declaration = property.valueDeclaration ?? property.declarations?.[0] ?? location
    const propertyType = checker.getTypeOfSymbolAtLocation(property, declaration)
    result.properties[property.name] = schemaFor(propertyType, declaration, `${trail}.${property.name}`)
    if (!(property.flags & ts.SymbolFlags.Optional)) result.required.push(property.name)
  }
  const index = checker.getIndexTypeOfType(type, ts.IndexKind.String)
  if (index) result.additionalProperties = schemaFor(index, location, `${trail}.*`)
  return { $ref: `#/$defs/${name}` }
}
const schemas = {}
for (const property of checker.getPropertiesOfType(map)) {
  const declaration = property.valueDeclaration ?? property.declarations[0]
  schemas[property.name] = schemaFor(checker.getTypeOfSymbolAtLocation(property, declaration), declaration, property.name)
}
return { schemas, definitions }
}
const data = generateMap(sourcePath, 'NativeChatCanvasOutputTypes', 'n')
const output = path.join(root, 'apps/video-tool/src/main/creative/tools/NativeChatCanvasResultSchemaData.ts')
const text = `// Generated from NativeChatCanvasOutputTypes.ts. Run node scripts/generate-native-output-schemas.mjs.\nexport const nativeChatCanvasSchemaData = ${JSON.stringify(data, null, 2)} as const\n`
const inputs = generateMap(inputSourcePath, 'NativeCanvasInputTypes', 'c')
const inputOutput = path.join(root, 'apps/video-tool/src/main/creative/tools/NativeCanvasInputSchemaData.ts')
const inputText = `// Generated from NativeCanvasInputTypes.ts. Run node scripts/generate-native-output-schemas.mjs.\nexport const nativeCanvasInputSchemaData = ${JSON.stringify(inputs, null, 2)} as const\n`
if (process.argv.includes('--check')) {
  if (await fs.readFile(output, 'utf8') !== text) throw new Error('native_output_schema_data_stale')
  if (await fs.readFile(inputOutput, 'utf8') !== inputText) throw new Error('native_input_schema_data_stale')
} else { await fs.writeFile(output, text); await fs.writeFile(inputOutput, inputText) }
process.stdout.write(`${JSON.stringify({ tools: Object.keys(data.schemas).length, definitions: Object.keys(data.definitions).length, bytes: Buffer.byteLength(text), inputTools: Object.keys(inputs.schemas).length, inputDefinitions: Object.keys(inputs.definitions).length, inputBytes: Buffer.byteLength(inputText), mode: process.argv.includes('--check') ? 'check' : 'write' })}\n`)

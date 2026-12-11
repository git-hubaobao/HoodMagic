import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import type { CreativeToolDescriptor } from '../../../shared/creative/tools'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../../shared/nativeTools/contracts'
import { createMainCanvasLocalMedia } from '../../bootstrap/MainCanvasLocalMedia'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import type { CanvasAssetAdoptionService } from '../../features/generation/canvas/CanvasAssetAdoptionService'
import { AnimationService } from '../../animation/AnimationService'
import { createAnimationManagedAssets } from '../../animation/AnimationManagedAssets'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { CREATIVE_BUILTIN_SKILLS } from '../CreativeBuiltinSkills'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { CreativeDeliveryVerifier } from './CreativeDeliveryVerifier'
import { animationNativeDefinitions } from './NativeAnimationToolRegistry'
import type { RuntimeToolDefinition } from '../runtime/contracts'
import { LocalNativeMcpService } from '../../mcp/LocalNativeMcpService'
import type { NativeMcpClientCreated, NativeMcpStatus } from '../../../shared/nativeTools/mcp'

type Schema = Record<string, unknown>
type Finding = { tool: string; side: string; path: string; code: string }
function inspectSchema(tool: string, side: string, root: Schema | boolean): Finding[] {
  const findings: Finding[] = []
  const isRecord = (value: unknown): value is Schema => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
  const visit = (raw: unknown, location: string, inheritedObjectFields?: ReadonlySet<string>): void => {
    if (typeof raw === 'boolean') {
      // false forbids every value and is bounded; true accepts any value.
      if (raw) findings.push({ tool, side, path: location, code: 'unbounded_schema' })
      return
    }
    if (!isRecord(raw)) { findings.push({ tool, side, path: location, code: 'schema_not_object' }); return }
    const schema = raw
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    // Applicators constrain the same instance as their enclosing schema. Only
    // an explicitly closed object establishes that instance's field scope;
    // value schemas, $defs and property schemas never inherit their parent's.
    const ownObjectFields = types.includes('object') && schema.additionalProperties === false && isRecord(schema.properties) ? new Set(Object.keys(schema.properties)) : undefined
    const objectFields = schema.type === undefined ? inheritedObjectFields : ownObjectFields
    const objectConstraint = objectFields && ['properties', 'required', 'if', 'then', 'else'].some(key => Object.hasOwn(schema, key))
    if (!Object.keys(schema).some(key => ['$ref', 'type', 'const', 'enum', 'oneOf', 'anyOf', 'allOf', 'not'].includes(key)) && !objectConstraint) findings.push({ tool, side, path: location, code: 'unbounded_schema' })
    if (typeof schema.$ref === 'string') {
      const pointer = schema.$ref
      let target: unknown = root
      if (!pointer.startsWith('#/')) findings.push({ tool, side, path: location, code: 'nonlocal_ref' })
      else {
        for (const segment of pointer.slice(2).split('/').map(value => value.replace(/~1/gu, '/').replace(/~0/gu, '~'))) target = target && typeof target === 'object' ? (target as Schema)[segment] : undefined
        if (target === undefined) findings.push({ tool, side, path: location, code: `unresolved_ref:${pointer}` })
      }
    }
    if (types.includes('object')) {
      if (!schema.properties && !(schema.additionalProperties && typeof schema.additionalProperties === 'object')) findings.push({ tool, side, path: location, code: 'unbounded_object' })
      if (schema.additionalProperties === undefined || schema.additionalProperties === true) findings.push({ tool, side, path: location, code: 'open_object' })
      const properties = (schema.properties ?? {}) as Schema
      for (const required of schema.required as string[] ?? []) if (!Object.hasOwn(properties, required)) findings.push({ tool, side, path: location, code: `required_property_missing:${required}` })
    } else if (objectFields) {
      // A properties/required fragment may refine existing closed fields. It
      // cannot establish an independent value object or invent root fields.
      for (const key of Object.keys(isRecord(schema.properties) ? schema.properties : {})) if (!objectFields.has(key)) findings.push({ tool, side, path: location, code: `constraint_property_outside_scope:${key}` })
      for (const required of schema.required as string[] ?? []) if (!objectFields.has(required)) findings.push({ tool, side, path: location, code: `required_property_missing:${required}` })
    }
    if (types.includes('array') && schema.items === undefined && schema.prefixItems === undefined) findings.push({ tool, side, path: location, code: 'untyped_array' })
    for (const keyword of ['properties', '$defs', 'definitions', 'patternProperties']) if (isRecord(schema[keyword])) for (const [key, value] of Object.entries(schema[keyword])) visit(value, `${location}.${keyword}.${key}`)
    for (const keyword of ['oneOf', 'anyOf', 'allOf']) if (Array.isArray(schema[keyword])) (schema[keyword] as unknown[]).forEach((value, index) => visit(value, `${location}.${keyword}[${index}]`, objectFields))
    if (Array.isArray(schema.prefixItems)) schema.prefixItems.forEach((value, index) => visit(value, `${location}.prefixItems[${index}]`))
    for (const keyword of ['not', 'if', 'then', 'else']) if (schema[keyword] !== undefined) visit(schema[keyword], `${location}.${keyword}`, objectFields)
    for (const keyword of ['items', 'additionalProperties', 'contains']) if (schema[keyword] !== undefined) visit(schema[keyword], `${location}.${keyword}`)
  }
  visit(root, '$')
  return findings
}

describe('native catalog schema audit instance scope', () => {
  const closed = (properties: Schema): Schema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
  const boundedPayload = closed({ id: { type: 'string' } })
  const receipt = (): Schema => ({ ...closed({ execution: { enum: ['succeeded', 'rejected'] }, result: { anyOf: [{ $ref: '#/$defs/payload' }, { type: 'null' }] } }), $defs: { payload: boundedPayload } })
  it('accepts properties/required conditionals only within the same explicitly closed object instance', () => {
    const schema = { ...receipt(), allOf: [{ if: { properties: { execution: { const: 'succeeded' } }, required: ['execution'] }, then: { properties: { result: { $ref: '#/$defs/payload' } } } }] }
    expect(inspectSchema('fixture', 'output', schema)).toEqual([])
  })
  it('continues rejecting standalone constraint fragments and open or unbounded value schemas', () => {
    expect(inspectSchema('fixture', 'output', { properties: { id: { type: 'string' } }, required: ['id'] })).toContainEqual(expect.objectContaining({ path: '$', code: 'unbounded_schema' }))
    expect(inspectSchema('fixture', 'output', { if: { properties: { execution: { const: 'succeeded' } } }, then: { properties: { result: boundedPayload } } })).toContainEqual(expect.objectContaining({ path: '$', code: 'unbounded_schema' }))
    expect(inspectSchema('fixture', 'output', closed({ result: {} }))).toContainEqual(expect.objectContaining({ path: '$.properties.result', code: 'unbounded_schema' }))
    expect(inspectSchema('fixture', 'output', closed({ result: { properties: { id: { type: 'string' } } } }))).toContainEqual(expect.objectContaining({ path: '$.properties.result', code: 'unbounded_schema' }))
    expect(inspectSchema('fixture', 'output', closed({ result: { type: 'object', properties: { id: { type: 'string' } } } }))).toContainEqual(expect.objectContaining({ path: '$.properties.result', code: 'open_object' }))
    expect(inspectSchema('fixture', 'output', { ...receipt(), allOf: [{ then: { properties: { result: {} } } }] })).toContainEqual(expect.objectContaining({ path: '$.allOf[0].then.properties.result', code: 'unbounded_schema' }))
  })
  it('rejects boolean true as an unbounded schema while retaining valid false schemas at roots, values, branches and array items', () => {
    expect(inspectSchema('fixture', 'output', true)).toEqual([{ tool: 'fixture', side: 'output', path: '$', code: 'unbounded_schema' }])
    expect(inspectSchema('fixture', 'output', false)).toEqual([])
    expect(inspectSchema('fixture', 'output', closed({ result: true }))).toContainEqual(expect.objectContaining({ path: '$.properties.result', code: 'unbounded_schema' }))
    expect(inspectSchema('fixture', 'output', closed({ result: false }))).toEqual([])
    expect(inspectSchema('fixture', 'output', closed({ result: { anyOf: [boundedPayload, true] } }))).toContainEqual(expect.objectContaining({ path: '$.properties.result.anyOf[1]', code: 'unbounded_schema' }))
    expect(inspectSchema('fixture', 'output', closed({ result: { anyOf: [boundedPayload, false] } }))).toEqual([])
    expect(inspectSchema('fixture', 'output', { type: 'array', items: true })).toEqual([{ tool: 'fixture', side: 'output', path: '$.items', code: 'unbounded_schema' }])
    expect(inspectSchema('fixture', 'output', { type: 'array', items: false })).toEqual([])
  })
  it('resolves a false schema reference as a valid forbidden branch while rejecting a true schema reference that admits arbitrary values', () => {
    const forbiddenBranch = { ...closed({ result: { anyOf: [boundedPayload, { $ref: '#/$defs/notPermitted' }] } }), $defs: { notPermitted: false } }
    expect(inspectSchema('fixture', 'output', forbiddenBranch)).toEqual([])
    const unboundedBranch = { ...closed({ result: { anyOf: [boundedPayload, { $ref: '#/$defs/allowAny' }] } }), $defs: { allowAny: true } }
    expect(inspectSchema('fixture', 'output', unboundedBranch)).toEqual([{ tool: 'fixture', side: 'output', path: '$.$defs.allowAny', code: 'unbounded_schema' }])
  })
  it('still follows every conditional field and local reference and rejects fields outside the closed scope', () => {
    const schema = { ...receipt(), allOf: [{ if: { properties: { invented: { type: 'string' } }, required: ['absent'] }, then: { properties: { result: { $ref: '#/$defs/missing' } } } }] }
    expect(inspectSchema('fixture', 'output', schema)).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: '$.allOf[0].if', code: 'constraint_property_outside_scope:invented' }),
      expect.objectContaining({ path: '$.allOf[0].if', code: 'required_property_missing:absent' }),
      expect.objectContaining({ path: '$.allOf[0].then.properties.result', code: 'unresolved_ref:#/$defs/missing' }),
    ]))
  })
})

describe('A01 complete native catalog contract audit', () => {
  let f: Awaited<ReturnType<typeof templateServiceTestFixture>>, harness: CreativeHarnessService, animation: AnimationService
  let canvasLocalMedia: ReturnType<typeof createMainCanvasLocalMedia>
  let projects: CreativeProjectService
  let catalog: readonly CreativeToolDescriptor[] = [], builtin: readonly RuntimeToolDefinition[] = []
  let findings: Finding[] = []
  const notes: string[] = []
  let sdkTransport: Record<string, unknown> = { status: 'Unrun' }
  let builtinSkillCatalog: Record<string, unknown> = { status: 'Unrun' }
  beforeAll(async () => {
    f = await templateServiceTestFixture()
    projects = new CreativeProjectService(f.store, f.data)
    const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
    const core = { getVideoToolDataDir: () => f.dataDirectory, readVideoToolData: () => f.data.readStrict(), getVideoToolDataStore: () => f.data, getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => f.repository } as MainWorkflowRuntime
    const deliveryVerifier = new CreativeDeliveryVerifier({ projects, inspect: async () => [] })
    canvasLocalMedia = createMainCanvasLocalMedia(core, f.repository)
    const ports = createProductionBusinessPorts({ core, workflows, projects, chatText, deliveryVerifier, canvasLocalMedia,
      // Schema registration only. These optional lazy ports are never invoked;
      // domain execution belongs to the dedicated production integration tests.
      canvas: { application: {} as CanvasGenerationApplicationService, assetAdoption: {} as CanvasAssetAdoptionService },
      importGrantedFiles: async () => { throw new Error('Catalog audit cannot import files.') },
      getChatResultCanvasTransfer: () => { throw new Error('Catalog audit cannot transfer results.') },
    })
    animation = new AnimationService({ persistence: { execute: request => f.store.workbench({ type: 'animationCall', input: request }) }, assets: createAnimationManagedAssets({ library: f.library, store: f.store, dialog: f.dialog as never, dataDirectory: f.dataDirectory }), directory: path.join(f.root, 'animation') })
    const extensions = new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
    harness = new CreativeHarnessService({ projects, directory: path.join(f.root, 'creative'), ports, animation, extensions, resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
    catalog = harness.nativeCatalog()
    builtin = (harness as unknown as { definitions(): readonly RuntimeToolDefinition[] }).definitions()
    findings = catalog.flatMap(tool => [...inspectSchema(tool.name, 'input', tool.inputSchema as Schema), ...inspectSchema(tool.name, 'output', tool.outputSchema as Schema)])
    notes.push('Production Main port factory and real Harness/AnimationService registry were constructed over isolated SQLite and managed stores. This audit reads descriptors only; it does not prove every registered operation was executed.')
    notes.push('Optional Canvas/import/Chat-transfer services are lazy catalog bindings and never invoked here. Dedicated domain and packaged tests own execution evidence.')
  })
  afterAll(async () => {
    const directory = path.resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native')
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, 'complete-catalog-schema-audit.json'), JSON.stringify({ status: findings.length || sdkTransport.status === 'Failed' || builtinSkillCatalog.status === 'Failed' ? 'Failed' : 'Passed', evidenceClass: 'Descriptor structure / production binding registry and SDK transport only', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, count: catalog.length,
      supportedBusinessTools: harness.business.capabilities().filter(item => item.status === 'implemented').map(item => item.tool), unsupportedBusinessTools: harness.business.capabilities().filter(item => item.status === 'unsupported'),
      catalog: catalog.map(tool => ({ name: tool.name, module: tool.module, capabilityId: tool.capabilityId, contractVersion: tool.contractVersion, schemaHash: tool.schemaHash, nativeEntry: tool.nativeEntry, access: tool.access, idempotency: tool.idempotency, inputBytes: Buffer.byteLength(JSON.stringify(tool.inputSchema)), outputBytes: Buffer.byteLength(JSON.stringify(tool.outputSchema)) })), findings,
      builtinSharedNativeTools: builtin.filter(tool => catalog.some(native => native.name === tool.name)).map(tool => tool.name), builtinOnlyCoreTools: builtin.filter(tool => !catalog.some(native => native.name === tool.name)).map(tool => ({ name: tool.name, publishedNativeDescriptor: false, inputFindings: inspectSchema(tool.name, 'builtin-input', tool.parameters as Schema) })), sdkTransport, builtinSkillCatalog, notes }, null, 2))
    await harness.close(); await canvasLocalMedia.dispose(); await animation.dispose(); await f.close()
  })
  it('publishes explicit input/output structure with root-resolvable references for every supported native operation', () => {
    expect(catalog.length).toBeGreaterThan(100)
    expect(new Set(catalog.map(tool => tool.name)).size).toBe(catalog.length)
    expect(findings).toEqual([])
  })
  it('passes the official SDK schema and real paginated tools/list for the complete production-bound catalog', async () => {
    // Use the production port factory/Harness registry above. A transport-only
    // fixture cannot detect an incompatible schema in an actual domain tool.
    const project = await projects.createProject({ operationId: 'sdk-production-catalog-project', title: 'SDK complete native catalog', creationMode: 'mixed' }) as { projectId: string }
    const secrets = new Map<string, string>()
    const mcp = new LocalNativeMcpService({ projects, credentials: {
      get: async id => secrets.get(id), set: async (id, value) => { secrets.set(id, value) }, delete: async id => { secrets.delete(id) },
    }, port: {
      catalog: () => harness.nativeCatalog(), execute: (binding, input) => harness.executeExternalTool(binding, input), inspect: (binding, operationId) => harness.inspectExternalOperation(binding, operationId), context: binding => harness.externalContext(binding),
    } })
    const client = new Client({ name: 'Production complete-catalog SDK audit', version: '1' }, { capabilities: {} })
    try {
      // Independently exercise the SDK's published Zod root contract before
      // transport; a oneOf-only input schema must still say type: object.
      ListToolsResultSchema.parse({ tools: catalog })
      await mcp.initialize()
      expect((await mcp.status()).enabled).toBe(false)
      const enabled = await mcp.request({ type: 'localMcpConfigure', operationId: 'sdk-catalog-enable', enabled: true, expectedRevision: 0, port: 0 }) as NativeMcpStatus
      const grant = await mcp.request({ type: 'localMcpCreateClient', operationId: 'sdk-catalog-client', name: 'SDK complete catalog', projectId: project.projectId }) as NativeMcpClientCreated
      await client.connect(new StreamableHTTPClientTransport(new URL(enabled.endpoint!), { requestInit: { headers: { Authorization: `Bearer ${grant.token}` } } }))
      const observed = [], pageCounts: number[] = []
      let cursor: string | undefined
      do {
        const page = await client.listTools(cursor ? { cursor } : {})
        observed.push(...page.tools); pageCounts.push(page.tools.length); cursor = page.nextCursor
      } while (cursor)
      expect(observed.filter(tool => tool.name !== 'mcp_operation_read').map(tool => tool.name)).toEqual(catalog.map(tool => tool.name))
      for (const native of catalog) {
        const tool = observed.find(tool => tool.name === native.name)!
        expect(tool.inputSchema, native.name).toEqual(native.inputSchema)
        expect(tool.outputSchema, native.name).toEqual(native.outputSchema)
      }
      expect(client.getServerCapabilities()).toEqual({ tools: {}, resources: {}, prompts: {} })
      sdkTransport = { status: 'Passed', boundary: 'Official SDK Zod and loopback HTTP over the entire production-bound nativeCatalog; descriptor transport only, no model or media execution.', nativeTools: catalog.length, pageCounts, protocolVersion: enabled.protocolVersion, defaultDisabled: true, paidRequests: 0 }
    } catch (error) {
      sdkTransport = { status: 'Failed', error: String(error), nativeTools: catalog.length }
      throw error
    } finally {
      await client.close(); await mcp.close()
    }
  }, 20000)
  it('binds stable capability/version/hash/native entries and exact permission/idempotency metadata', () => {
    for (const tool of catalog) {
      expect(tool.capabilityId).toBe(`hoodmagic.${tool.capability}`); expect(tool.contractVersion).toBe(NATIVE_TOOL_CONTRACT_VERSION)
      expect(tool.schemaHash).toBe(createHash('sha256').update(JSON.stringify({ input: tool.inputSchema, output: tool.outputSchema })).digest('hex'))
      expect(tool.nativeEntry).toBeTruthy(); expect(tool.module).toBeTruthy(); expect(['read', 'write']).toContain(tool.access)
      expect(tool.idempotency).toBe(tool.access === 'read' ? 'read' : 'operation_receipt')
      expect(typeof tool.mayCharge).toBe('boolean'); expect(typeof tool.mayUpload).toBe('boolean'); expect(typeof tool.cancellable).toBe('boolean')
    }
    expect(harness.business.capabilities().filter(tool => tool.status === 'unsupported')).toEqual([])
    for (const definition of animationNativeDefinitions) expect(typeof animation[definition.action]).toBe('function')
    expect(catalog.find(tool => tool.name === 'canvas_render_sequence')).toMatchObject({ module: 'canvas', access: 'write', mayCharge: false, mayUpload: false, idempotency: 'operation_receipt' })
    expect(catalog.find(tool => tool.name === 'canvas_render_sequence_read')).toMatchObject({ module: 'canvas', access: 'read', mayCharge: false, mayUpload: false, idempotency: 'read' })
    const purge = catalog.find(tool => tool.name === 'animation_purge')!
    expect(purge).toBeDefined(); expect(purge.access).toBe('write'); expect(purge.nativeEntry).toBe('AnimationApi.purge')
    expect(purge.inputSchema.required).toEqual(['animationId', 'expectedRevision', 'impactFingerprint'])
    expect(Object.keys(purge.inputSchema.properties as Schema)).toEqual(['animationId', 'expectedRevision', 'impactFingerprint'])
    expect((purge.inputSchema.properties as Schema).impactFingerprint).toMatchObject({ pattern: '^[a-f0-9]{64}$' })
  })
  it('gives media observation, delivery collection, decisions and both animation transfers exact result schemas', () => {
    for (const name of ['native_observe', 'delivery_collect', 'request_decision', 'read_decision', 'animation_import_asset', 'animation_adopt']) {
      const descriptor = catalog.find(tool => tool.name === name)!
      expect(descriptor, name).toBeDefined()
      const properties = descriptor.outputSchema.properties as Schema
      expect(properties.result, name).toBeDefined(); expect(Object.keys(properties.result as Schema).length, name).toBeGreaterThan(0)
      expect(inspectSchema(name, 'output', descriptor.outputSchema as Schema), name).toEqual([])
    }
    const mediaResult = (catalog.find(tool => tool.name === 'native_observe')!.outputSchema.properties as Schema).result as { anyOf: Schema[] }
    expect(mediaResult.anyOf[0]).toHaveProperty('properties.media')
    expect(mediaResult.anyOf[1]).toEqual({ type: 'null' })
    const proofsResult = (catalog.find(tool => tool.name === 'delivery_collect')!.outputSchema.properties as Schema).result as { anyOf: Schema[] }
    expect(proofsResult.anyOf[0]).toHaveProperty('properties.proofs')
    expect(proofsResult.anyOf[1]).toEqual({ type: 'null' })
  })
  it('uses one native schema for shared builtin operations while keeping internal host controls outside MCP scope', () => {
    for (const internal of builtin.filter(tool => catalog.some(native => native.name === tool.name))) expect(internal.parameters).toEqual(catalog.find(tool => tool.name === internal.name)!.inputSchema)
    for (const name of ['harness_delegate', 'harness_work', 'project_document', 'project_context', 'project_files', 'native_continue_after']) {
      expect(builtin.some(tool => tool.name === name)).toBe(true); expect(catalog.some(tool => tool.name === name)).toBe(false)
    }
    expect(f.notCalled).not.toHaveBeenCalled()
  })
  it('keeps every current builtin Skill instruction bound to an actual registered tool and contract version', () => {
    const available = new Set([...catalog.map(tool => tool.name), ...builtin.map(tool => tool.name)])
    const skills = CREATIVE_BUILTIN_SKILLS.map(skill => ({ slug: skill.slug, version: skill.version, hash: skill.hash,
      toolNames: [...new Set(skill.text.match(/\b(?:project_|harness_|native_|storyboard_|director_|animation_|library_|template_)[a-z_]+\b/g) ?? [])],
      nativeContractVersion: /^native-contract: (.+)$/mu.exec(skill.text)?.[1],
    }))
    const missing = skills.flatMap(skill => skill.toolNames.filter(name => !available.has(name)).map(name => ({ skill: skill.slug, tool: name })))
    const versionMismatches = skills.filter(skill => skill.version !== '2026-11-12.1' || skill.nativeContractVersion !== NATIVE_TOOL_CONTRACT_VERSION)
    builtinSkillCatalog = { status: missing.length || versionMismatches.length || skills.length !== 6 ? 'Failed' : 'Passed', boundary: 'Current immutable builtin Skill instructions matched against the actual production native and builtin registries; legacy frozen text remains historical.', skills, missing, versionMismatches }
    expect(skills).toHaveLength(6)
    for (const skill of skills) {
      expect(skill.version, skill.slug).toBe('2026-11-12.1')
      expect(skill.nativeContractVersion, skill.slug).toBe(NATIVE_TOOL_CONTRACT_VERSION)
      expect(CREATIVE_BUILTIN_SKILLS.find(candidate => candidate.slug === skill.slug)!.text).toContain(`version: ${skill.version}\n`)
    }
    expect(missing).toEqual([])
  })
})

import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { CreativeToolDescriptor, CreativeToolReceipt } from '../../../shared/creative/tools'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../../shared/nativeTools/contracts'
import type { NativeMcpClientBinding, NativeMcpClientCreated, NativeMcpStatus } from '../../../shared/nativeTools/mcp'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { AnimationService } from '../../animation/AnimationService'
import { createAnimationManagedAssets } from '../../animation/AnimationManagedAssets'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { LocalNativeMcpService } from '../../mcp/LocalNativeMcpService'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { DirectorSceneService } from '../../workbench/director/DirectorSceneService'
import { StoryboardDocumentService } from '../../workbench/storyboard/StoryboardDocumentService'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { creativeFingerprint } from '../CreativeStore'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from '../runtime/contracts'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { NATIVE_TOOL_MODULES, nativeToolModule } from './NativeModuleCatalog'
import { projectNativeHostToolReceipt, validateNativeHostToolInput } from './NativeHostToolContract'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/blank-upgrade', `run-${process.pid}-${Date.now()}`)
const boundary = 'Actual Main Harness, host discovery, production business ports, native services, SQLite/disk and official loopback MCP SDK. Controlled schema-metadata evolution and native acknowledgement timing only. No autonomous model, media supplier, Electron Renderer, paid call, OAuth or cloud request.'
async function evidence(name: string, value: Record<string, unknown>) { await mkdir(output, { recursive: true }); await writeFile(join(output, `${name}.json`), JSON.stringify({ boundary, ...value }, null, 2)) }
const deferred = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve }); return { promise, release } }
async function until(check: () => Promise<boolean>) { for (let n = 0; n < 100; n++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 10)) } throw new Error('native_blank_upgrade_fixture_timeout') }

async function fixture() {
  let database!: SqliteGenerationRepository
  const facade = new Proxy({} as SqliteGenerationRepository, {
    has(_target, key) { return key in database },
    get(_target, key) { const value: unknown = Reflect.get(database, key); return typeof value === 'function' ? (...args: unknown[]) => (Reflect.get(database, key) as (...values: unknown[]) => unknown).apply(database, args) : value },
  })
  const f = await templateServiceTestFixture(path => { database = new SqliteGenerationRepository(path); return facade })
  cleanup.push(() => f.close({ preserveFiles: true }))
  const projects = new CreativeProjectService(f.store, f.data)
  const created = await projects.createProject({ operationId: 'blank-project', title: 'Empty native discovery', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const other = await projects.createProject({ operationId: 'other-project', title: 'Independent denied scope', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const storyboard = new StoryboardDocumentService(f.store, () => {})
  const director = new DirectorSceneService(f.store, () => {})
  const templateRead = vi.spyOn(f.service, 'getWorkbenchTemplate')
  const core = {
    readVideoToolData: () => f.data.readStrict(), getVideoToolDataStore: () => f.data,
    getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects,
    getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => ({ schemaVersion: 1, retiredModels: [], defaults: {}, models: [] }) }),
    getStoryboardRuntime: () => ({ api: { listStoryboardBooks: storyboard.list, getStoryboardBook: storyboard.get, createStoryboardBook: storyboard.create, applyStoryboardCommand: storyboard.apply } }),
    getDirectorRuntime: () => ({ scenes: director, api: { getDirectorScene: (id: string) => director.get(id), createDirectorScene: (input: Parameters<DirectorSceneService['create']>[0]) => director.create(input), saveDirectorScene: (input: Parameters<DirectorSceneService['save']>[0]) => director.save(input) } }),
  } as unknown as MainCoreRuntime
  const ports = createProductionBusinessPorts({ core, workflows: { getWorkflowRepository: () => f.repository } as MainWorkflowRuntime, projects, chatText })
  const nativeCreate = ports.createTask!
  const nativeCalls: { operationId: string; title: string }[] = []
  let hold: ReturnType<typeof deferred> | undefined, loseAck = false
  ports.createTask = async input => { nativeCalls.push({ operationId: input.operationId, title: input.title }); await hold?.promise; const result = await nativeCreate(input); if (loseAck) throw new Error('Controlled lost acknowledgement after actual native commit'); return result }
  const animation = new AnimationService({ persistence: { execute: request => f.store.workbench({ type: 'animationCall', input: request }) }, assets: createAnimationManagedAssets({ library: f.library, store: f.store, dialog: f.dialog as never, dataDirectory: f.dataDirectory }), directory: join(f.root, 'animation') })
  cleanup.push(() => animation.dispose())
  const makeHarness = () => { const h = new CreativeHarnessService({ projects, directory: join(f.root, 'creative'), ports, animation, extensions: new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled }); cleanup.push(() => h.close()); return h }
  let harness = makeHarness()
  const binding = async (identity = created): Promise<NativeMcpClientBinding> => {
    const clientId = `blank-client-${identity.sessionId}`
    await projects.commit(`grant-${clientId}`, {}, [{ kind: 'operation', id: clientId, projectId: identity.projectId, expectedRevision: 0, value: { kind: 'native_mcp_client', name: 'Explicit local fixture client', projectId: identity.projectId, sessionId: identity.sessionId, credentialId: 'fixture-unused', revoked: false } }], null)
    return { clientId, ...identity, revision: 1 }
  }
  const owner = await binding(), outsider = await binding(other)
  const call = (operationId: string, name: string, args: Record<string, unknown>, actor = owner) => harness.executeExternalTool(actor, { operationId, name, args })
  const runtimeSessionId = 'blank-primary-runtime'
  const session = await projects.session(created.sessionId)
  await projects.commit('bind-blank-runtime', {}, [{ kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId } }], null)
  const context = { projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey: 'blank-runtime', scheduler: { snapshot: () => ({ works: [], budgets: {}, paused: false }) }, runtime: { selectNativeModules: (_sessionId: string, modules: string[]) => harness.nativeCatalog().filter(tool => modules.includes(nativeToolModule(tool.name) ?? '')).map(tool => tool.name) } }
  const host = async (name: string, args: Record<string, unknown>) => {
    validateNativeHostToolInput(name, args)
    const internal = harness as unknown as { executeAdmitted(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }
    return projectNativeHostToolReceipt(name, await internal.executeAdmitted(created.projectId, context, { sessionId: runtimeSessionId, messageId: 'blank-message', callId: `${name}-${creativeFingerprint(args)}`, toolName: name, args }, new AbortController().signal))
  }
  return { f, projects, created, other, owner, outsider, animation, ports, nativeCalls, templateRead, call, host, get harness() { return harness },
    hold: () => { hold = deferred(); return hold }, loseAck: () => { loseAck = true },
    restart: async () => { await harness.close(); await database.close(); database = new SqliteGenerationRepository(f.databasePath); harness = makeHarness(); await harness.initialize() },
  }
}

describe('A07 empty native discovery and A09 original identity across schema evolution', () => {
  it('discovers exact six-module schemas from a blank Main profile and creates editable originals with real restricted scope', async () => {
    const f = await fixture(), receipts: Record<string, CreativeToolReceipt> = {}, schemas: Record<string, unknown>[] = []
    expect((await f.f.data.readStrict()).workspaceItems).toEqual([])
    expect((await f.projects.list('task', f.created.projectId))).toEqual([])
    const modules = await f.host('native_modules', {})
    expect((modules.result as { modules: { module: string; toolCount: number }[] }).modules.map(item => item.module)).toEqual(NATIVE_TOOL_MODULES)
    const loaded = await f.host('native_load_modules', { modules: [...NATIVE_TOOL_MODULES] })
    const discovery = loaded.result as { modules: string[]; guides: string[]; tools: { name: string; schemaHash: string }[] }
    expect(discovery.modules).toEqual(NATIVE_TOOL_MODULES); expect(discovery.guides).toHaveLength(6)
    for (const name of ['chat_text_write', 'canvas_create_nodes', 'storyboard_apply', 'director_edit', 'animation_save', 'library_text', 'template_save_prepare']) {
      const found = discovery.tools.find(tool => tool.name === name)!, descriptor = f.harness.nativeCatalog().find(tool => tool.name === name)!
      expect(found).toBeDefined()
      for (const schemaType of ['input', 'output'] as const) {
        let offset = 0, text = '', pages = 0
        while (true) {
          const page = (await f.host('native_schema_read', { toolName: name, schemaType, expectedSchemaHash: found.schemaHash, offset, limit: 317 })).result as { text: string; offset: number; hasMore: boolean; nextOffset?: number; schemaHash: string }
          expect(page.offset).toBe(offset); expect(page.schemaHash).toBe(found.schemaHash); text += page.text; pages++
          if (!page.hasMore) break
          expect(page.nextOffset).toBeGreaterThan(offset); offset = page.nextOffset!
        }
        expect(JSON.parse(text)).toEqual(schemaType === 'input' ? descriptor.inputSchema : descriptor.outputSchema)
        schemas.push({ name, module: nativeToolModule(name), schemaType, pages, bytes: Buffer.byteLength(text), schemaHash: found.schemaHash })
      }
      await expect(f.host('native_schema_read', { toolName: name, schemaType: 'input', expectedSchemaHash: '0'.repeat(64) })).rejects.toMatchObject({ code: 'native_schema_changed', outcome: 'not_executed' })
    }
    receipts.chat = await f.call('blank-chat', 'project_create_task', { kind: 'chat', title: 'Editable empty Chat' })
    const chat = receipts.chat.result as { workspaceItemId: string }
    receipts.text = await f.call('blank-chat-text', 'chat_text_write', { workspaceItemId: chat.workspaceItemId, expectedRevision: 0, text: 'Native editable text from public schema.' })
    const text = receipts.text.result as { id: string; revision: number }
    expect((await f.call('read-chat-text', 'chat_text_read', { workspaceItemId: chat.workspaceItemId, messageId: text.id })).result).toMatchObject({ id: text.id, revision: text.revision, text: 'Native editable text from public schema.' })
    receipts.canvas = await f.call('blank-canvas', 'project_create_task', { kind: 'canvas', title: 'Editable native Canvas' })
    const canvas = receipts.canvas.result as { workflowId: string; workflowRevision: number }
    receipts.nodes = await f.call('blank-canvas-nodes', 'canvas_create_nodes', { workflowId: canvas.workflowId, expectedGraphRevision: canvas.workflowRevision, nodes: [{ key: 'public-prompt', kind: 'prompt', position: { x: 10, y: 20 }, text: 'Persisted native prompt' }] })
    expect((await f.f.repository.getWorkflow(canvas.workflowId)).nodes).toEqual([expect.objectContaining({ type: 'prompt', data: expect.objectContaining({ text: 'Persisted native prompt' }) })])
    receipts.story = await f.call('blank-story', 'storyboard_create', { title: 'Editable native Storyboard' })
    const story = receipts.story.result as { book: { bookId: string; structureRevision: number } }
    receipts.storyEdit = await f.call('blank-story-rows', 'storyboard_apply', { bookId: story.book.bookId, guard: { structureRevision: story.book.structureRevision }, operation: { kind: 'insertRows', count: 2 } })
    expect(((await f.call('blank-story-read', 'storyboard_read', { bookId: story.book.bookId })).result as { rows: unknown[] }).rows.length).toBeGreaterThanOrEqual(2)
    receipts.director = await f.call('blank-director', 'director_create', { title: 'Editable native Director' })
    const scene = receipts.director.result as { id: string; revision: number }
    receipts.sceneEdit = await f.call('blank-director-edit', 'director_edit', { sceneId: scene.id, expectedRevision: scene.revision, edits: [{ type: 'add_object', kind: 'sphere', language: 'en' }] })
    expect(((await f.call('blank-director-read', 'director_read', { sceneId: scene.id })).result as { content: { objects: { kind: string }[] } }).content.objects.some(object => object.kind === 'sphere')).toBe(true)
    receipts.animation = await f.call('blank-animation', 'animation_create', { title: 'Editable native Animation', template: 'title', width: 320, height: 180, frameCount: 30 })
    const animation = receipts.animation.result as { id: string; revision: number }
    receipts.animationEdit = await f.call('blank-animation-rename', 'animation_rename', { animationId: animation.id, expectedRevision: animation.revision, title: 'Edited native Animation' })
    expect((await f.call('blank-animation-read', 'animation_get', { animationId: animation.id })).result).toMatchObject({ id: animation.id, content: { title: 'Edited native Animation' } })
    receipts.asset = await f.call('blank-library-text', 'library_text', { title: 'Native managed text', content: 'Actual managed original, no template dependency.', format: 'plain', folderId: null })
    const asset = receipts.asset.result as { id: string; revision: number }
    receipts.assetEdit = await f.call('blank-library-rename', 'library_mutate', { type: 'rename_entry', entryId: asset.id, expectedRevision: asset.revision, title: 'Edited managed original' })
    receipts.templates = await f.call('blank-template-search', 'template_search', { kind: 'canvas', limit: 20 })
    const denied = [
      ['chat_text_read', { workspaceItemId: chat.workspaceItemId, messageId: text.id }],
      ['canvas_create_nodes', { workflowId: canvas.workflowId, expectedGraphRevision: (await f.f.repository.getWorkflow(canvas.workflowId)).revision, nodes: [{ key: 'foreign', kind: 'prompt', position: { x: 0, y: 0 }, text: 'Must never persist' }] }],
      ['storyboard_read', { bookId: story.book.bookId }], ['director_read', { sceneId: scene.id }], ['animation_get', { animationId: animation.id }],
      ['library_mutate', { type: 'rename_entry', entryId: asset.id, expectedRevision: 2, title: 'Must never persist' }],
    ] as const
    for (const [name, args] of denied) await expect(f.call(`deny-${name}`, name, args, f.outsider)).rejects.toThrow(/outside the granted project/u)
    await expect(f.call('scope-injection', 'project_create_task', { kind: 'chat', title: 'Forbidden authority', projectId: f.other.projectId })).rejects.toMatchObject({ outcome: 'not_executed' })
    expect(f.templateRead).not.toHaveBeenCalled(); expect(f.f.notCalled).not.toHaveBeenCalled()
    expect(await f.harness.gates.list(f.created.projectId)).toEqual([])
    await evidence('a07-blank-six-module', { status: 'Passed', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, profile: f.f.dataDirectory, modules, loaded, schemas, receipts, sixScopeNegatives: denied.map(([tool]) => tool), templateReadCalls: f.templateRead.mock.calls.length, autonomousModel: 'Unrun', realSupplier: 'Unrun', note: 'Local native editing/discovery only. This does not prove autonomous planning, generated media, package UI or every catalog operation.' })
  }, 30000)

  it('preserves completed, executing and unknown original receipts across schema changes, reconnect and actual SQLite reopen without resubmission', async () => {
    const f = await fixture(), secrets = new Map<string, string>()
    let schemaGeneration = 1
    const catalog = (): readonly CreativeToolDescriptor[] => f.harness.nativeCatalog().map(tool => {
      if (schemaGeneration === 1 || tool.name !== 'project_create_task') return tool
      const inputSchema = { ...tool.inputSchema, description: 'Controlled second schema snapshot; native service remains the same.' }
      return { ...tool, inputSchema, schemaHash: createHash('sha256').update(JSON.stringify({ input: inputSchema, output: tool.outputSchema })).digest('hex') }
    })
    const mcp = new LocalNativeMcpService({ projects: f.projects, credentials: { get: async id => secrets.get(id), set: async (id, token) => { secrets.set(id, token) }, delete: async id => { secrets.delete(id) } }, port: { catalog, execute: (binding, input) => f.harness.executeExternalTool(binding, input), inspect: (binding, operationId) => f.harness.inspectExternalOperation(binding, operationId), context: binding => f.harness.externalContext(binding) } })
    cleanup.push(() => mcp.close())
    await mcp.initialize()
    const enabled = await mcp.request({ type: 'localMcpConfigure', operationId: 'upgrade-enable', enabled: true, expectedRevision: 0, port: 0 }) as NativeMcpStatus
    const granted = await mcp.request({ type: 'localMcpCreateClient', operationId: 'upgrade-client', name: 'Original compatibility client', projectId: f.created.projectId }) as NativeMcpClientCreated
    const connect = async () => { const client = new Client({ name: 'Native upgrade compatibility fixture', version: '1' }, { capabilities: {} }); cleanup.push(() => client.close()); await client.connect(new StreamableHTTPClientTransport(new URL(enabled.endpoint!), { requestInit: { headers: { Authorization: `Bearer ${granted.token}` } } })); return client }
    let client = await connect()
    const write = (token: string, title: string) => client.callTool({ name: 'project_create_task', arguments: { kind: 'chat', title }, _meta: { 'hoodmagic/operationToken': token } })
    const read = (token: string) => client.callTool({ name: 'mcp_operation_read', arguments: { operationToken: token } })
    const oldCatalog = catalog(), oldPage = await client.listTools()
    expect(oldPage.nextCursor).toBeTruthy()
    const completed = await write('completed-original-token-01', 'Original completed Chat')
    const completedReceipt = completed.structuredContent as CreativeToolReceipt
    const gate = f.hold(), pending = write('executing-original-token-01', 'Original in-flight Chat')
    await until(async () => f.nativeCalls.length === 2)
    const executing = await read('executing-original-token-01')
    expect(executing.structuredContent).toMatchObject({ state: 'executing', receipt: null })
    const originalExecutingId = (executing.structuredContent as { operationId: string }).operationId
    const frozenExecuting = await f.projects.get('operation', originalExecutingId)
    schemaGeneration = 2
    expect(catalog().find(tool => tool.name === 'project_create_task')!.schemaHash).not.toBe(oldCatalog.find(tool => tool.name === 'project_create_task')!.schemaHash)
    await expect(client.listTools({ cursor: oldPage.nextCursor! })).rejects.toThrow(/catalog changed/u)
    const newPage = await client.listTools()
    expect(newPage.tools.length).toBeGreaterThan(0)
    expect((await read('completed-original-token-01')).structuredContent).toMatchObject({ state: 'completed', receipt: completedReceipt })
    expect((await read('executing-original-token-01')).structuredContent).toEqual(executing.structuredContent)
    expect(await f.projects.get('operation', originalExecutingId)).toEqual(frozenExecuting)
    expect(f.nativeCalls).toHaveLength(2)
    gate.release()
    const settled = await pending
    expect(settled.structuredContent).toMatchObject({ operationId: originalExecutingId, execution: 'succeeded', effect: 'committed' })
    await client.close(); client = await connect()
    expect((await read('executing-original-token-01')).structuredContent).toMatchObject({ operationId: originalExecutingId, state: 'completed', receipt: settled.structuredContent })
    expect((await write('completed-original-token-01', 'Original completed Chat')).structuredContent).toEqual(completedReceipt)
    expect(f.nativeCalls).toHaveLength(2)
    const rejected = await client.callTool({ name: 'project_create_task', arguments: { kind: 'chat', title: 'Unsupported old shape', legacyWorkspace: true }, _meta: { 'hoodmagic/operationToken': 'unsupported-old-shape-01' } })
    expect(rejected).toMatchObject({ isError: true, structuredContent: { effect: 'none', execution: 'rejected' } })
    await expect(client.callTool({ name: 'animation_read', arguments: { animationId: 'obsolete-name' } })).rejects.toThrow(/unavailable/u)
    expect(f.nativeCalls).toHaveLength(2)
    f.loseAck()
    const unknown = await write('unknown-original-token-01', 'Native committed before lost response')
    expect(unknown).toMatchObject({ isError: true, structuredContent: { effect: 'unknown', execution: 'outcome_unknown' } })
    const originalUnknown = await read('unknown-original-token-01')
    expect(originalUnknown.structuredContent).toMatchObject({ state: 'reconciliation_required', receipt: null })
    const unknownId = (originalUnknown.structuredContent as { operationId: string }).operationId
    const unknownBefore = await f.projects.get('operation', unknownId), gatesBefore = await f.harness.gates.list(f.created.projectId)
    expect(gatesBefore).toHaveLength(1)
    expect((await f.projects.list('task', f.created.projectId))).toHaveLength(3)
    await client.close(); await f.restart(); client = await connect()
    expect((await read('completed-original-token-01')).structuredContent).toMatchObject({ state: 'completed', receipt: completedReceipt })
    expect((await read('unknown-original-token-01')).structuredContent).toEqual(originalUnknown.structuredContent)
    expect(await f.projects.get('operation', unknownId)).toEqual(unknownBefore)
    expect(await f.harness.gates.list(f.created.projectId)).toEqual(gatesBefore)
    const bypass = await write('different-identity-token-01', 'No bypass after restart')
    expect(bypass).toMatchObject({ isError: true, structuredContent: { effect: 'none', execution: 'rejected', diagnostics: [expect.objectContaining({ code: 'creative_effect_reconciliation_required' })] } })
    expect((await read('unknown-original-token-01')).structuredContent).toEqual(originalUnknown.structuredContent)
    expect(f.nativeCalls).toHaveLength(3); expect((await f.projects.list('task', f.created.projectId))).toHaveLength(3)
    expect(f.templateRead).not.toHaveBeenCalled(); expect(f.f.notCalled).not.toHaveBeenCalled()
    await evidence('a09-schema-original-identities', { status: 'Passed', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, profile: f.f.dataDirectory, schemaSnapshots: [oldCatalog.find(tool => tool.name === 'project_create_task'), catalog().find(tool => tool.name === 'project_create_task')], completedReceipt, executing, settled, unknown, originalUnknown, unknownBefore, gatesBefore, nativeCalls: f.nativeCalls, unsupportedShape: rejected, bypass, aliasBoundary: 'The actual catalog has no published tool rename/legacy alias table. The absent animation_read name is explicitly rejected; no alias compatibility or installed prior-release migration is claimed.', schemaBoundary: 'The schema metadata mutation is a controlled transport fixture. Both sides execute the current production Main service; this is not evidence for an unimplemented future contract or a historical packaged build.', originalReplayCount: 0, autonomousModel: 'Unrun', realSupplier: 'Unrun' })
  }, 30000)

  it('recovers the actual durable in-flight journal under its original identity after SQLite reopen without releasing the abandoned native boundary', async () => {
    const f = await fixture()
    f.hold()
    // A stopped process cannot return from its old native boundary. Keep only
    // this controlled local port unresolved; no active timer, model or supplier
    // is involved. Restart reconstructs the real SQLite-backed Main service.
    void f.call('interrupted-original', 'project_create_task', { kind: 'chat', title: 'Interrupted before native commit' }).catch(() => {})
    await until(async () => f.nativeCalls.length === 1)
    const executing = (await f.projects.get('operation', 'interrupted-original'))!
    expect(executing.value.phase).toBe('executing')
    expect(await f.projects.list('task', f.created.projectId)).toEqual([])
    await f.restart()
    const recovered = (await f.projects.get('operation', 'interrupted-original'))!
    expect(recovered.value).toMatchObject({ phase: 'reconciliation_required', fingerprint: executing.value.fingerprint, tool: executing.value.tool, scope: executing.value.scope })
    expect(recovered.value.receipt).toBeUndefined()
    expect(await f.harness.inspectExternalOperation(f.owner, 'interrupted-original')).toMatchObject({ operationId: executing.id, state: 'reconciliation_required', receipt: null })
    await expect(f.call('interrupted-original', 'project_create_task', { kind: 'chat', title: 'Interrupted before native commit' })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    await expect(f.call('new-id-after-interruption', 'project_create_task', { kind: 'chat', title: 'Must never replace original' })).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required', outcome: 'not_executed' })
    await expect(f.harness.inspectExternalOperation(f.outsider, 'interrupted-original')).rejects.toMatchObject({ code: 'mcp_operation_scope_invalid' })
    expect(await f.projects.get('operation', 'interrupted-original')).toEqual(recovered)
    expect(await f.projects.list('task', f.created.projectId)).toEqual([])
    expect(f.nativeCalls).toHaveLength(1); expect(f.f.notCalled).not.toHaveBeenCalled()
    await evidence('a09-inflight-reopen', { status: 'Passed', profile: f.f.dataDirectory, executing, recovered, gates: await f.harness.gates.list(f.created.projectId), nativeCalls: f.nativeCalls, nativeCommitCount: 0, automaticReplayCount: 0, restartBoundary: 'The actual SQLite connection is closed/reopened and Main service reconstructed in one test process. The abandoned deterministic native port is never released; no claim of OS process termination or a prior packaged build.', autonomousModel: 'Unrun', realSupplier: 'Unrun' })
  }, 30000)
})

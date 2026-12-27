import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { CanvasCommandEnvelope } from '@hoodmagic/video-core'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterEach, describe, expect, it } from 'vitest'
import type { AnimationContent, AnimationCreate, AnimationDocument, AnimationSave } from '../../shared/animation/contracts'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import type { NativeMcpClientCreated, NativeMcpStatus } from '../../shared/nativeTools/mcp'
import { STORYBOARD_COLUMN_CATEGORIES, storyboardColumnCategory } from '../../shared/workbench/storyboardColumnCategories'
import type { StoryboardCommandEnvelope, StoryboardDocument } from '../../shared/workbench/storyboardContracts'
import type { DirectorScene } from '../../shared/workbench/director'
import type { CanvasTemplateSaveInspection, CanvasTemplateSaveRequest, WorkbenchTemplateSummary } from '../../shared/workbench/templates'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationManagedAssets } from '../animation/AnimationManagedAssets'
import { LocalNativeMcpService } from '../mcp/LocalNativeMcpService'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { DirectorSceneService } from '../workbench/director/DirectorSceneService'
import { assemblePortableProject } from '../workbench/projects/PortableProjectAssembly'
import { StoryboardDocumentService } from '../workbench/storyboard/StoryboardDocumentService'
import { templateServiceTestFixture, templateTestMetadata } from '../workbench/templates/templateServiceTestFixture'
import { canvasCommandFingerprint } from '../workflows/canvasCommandFingerprint'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { DirectorSceneEditingService, type DirectorEditRequest } from './tools/DirectorSceneEditingService'

type Json = Record<string, unknown>
type Mode = 'human-native-service' | 'builtin-main-adapter' | 'mcp-sdk-loopback'
const modes: readonly Mode[] = ['human-native-service', 'builtin-main-adapter', 'mcp-sdk-loopback']
const disposers: (() => Promise<unknown>)[] = []
const output = path.resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/domain-parity', process.env.HOODMAGIC_PARITY_EVIDENCE_RUN ?? `run-${Date.now()}`)
afterEach(async () => { for (const close of disposers.splice(0).reverse()) await close() })
const object = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const clone = <T>(value: T): T => structuredClone(value)
const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Normalize only actual identity fields and clocks. Model IDs, versions,
 * parameters, source, text and all structural values remain exact. */
function normalize(value: unknown): unknown {
  const identities = new Map<string, string>()
  const identityFields = new Set(['id', 'packageId', 'bookId', 'rowId', 'columnId', 'cellId', 'versionId', 'currentValueVersionId', 'sceneId', 'objectId', 'targetObjectId', 'cameraId', 'activeShotId', 'animationId', 'templateId', 'workspaceItemId', 'workflowId', 'projectId', 'sessionId', 'operationId', 'commandId', 'sourceOperationId', 'lastOperationId', 'nodeId', 'sourceNodeId', 'targetNodeId'])
  const clockFields = new Set(['createdAt', 'updatedAt', 'savedAt', 'appliedAt', 'timestamp'])
  const register = (raw: unknown, field?: string) => {
    if (typeof raw === 'string' && field && identityFields.has(field) && !identities.has(raw)) identities.set(raw, `<native-identity-${identities.size}>`)
    else if (Array.isArray(raw)) raw.forEach(item => register(item))
    else if (raw && typeof raw === 'object') for (const [name, item] of Object.entries(raw)) register(item, name)
  }
  register(value)
  const project = (raw: unknown, field?: string): unknown => {
    if (typeof raw === 'string') return field && clockFields.has(field) ? '<clock>' : field && identityFields.has(field) ? identities.get(raw) ?? raw : raw
    if (Array.isArray(raw)) return raw.map(item => project(item))
    if (raw && typeof raw === 'object') return Object.fromEntries(Object.entries(raw).map(([name, item]) => [name, project(item, name)]))
    return raw
  }
  return project(value)
}

async function fixture(mode: Mode) {
  const f = await templateServiceTestFixture(); disposers.push(() => f.close({ preserveFiles: true }))
  const projects = new CreativeProjectService(f.store, f.data)
  const scenes = new DirectorSceneService(f.store, () => {})
  const directorEdits = new DirectorSceneEditingService(scenes)
  const storyboard = new StoryboardDocumentService(f.store, () => {})
  const animation = new AnimationService({ persistence: { execute: input => f.store.workbench({ type: 'animationCall', input }) }, assets: createAnimationManagedAssets({ library: f.library, store: f.store, dialog: f.dialog as never, dataDirectory: f.dataDirectory }), directory: path.join(f.root, 'animation') })
  disposers.push(() => animation.dispose())
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const core = { readVideoToolData: () => f.data.readStrict(), getVideoToolDataStore: () => f.data, getVideoToolDataDir: () => f.dataDirectory,
    getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service, getWorkbenchProjectRuntime: () => f.projects,
    getStoryboardRuntime: () => ({ api: { createStoryboardBook: storyboard.create, getStoryboardBook: storyboard.get, applyStoryboardCommand: storyboard.apply } }),
    getDirectorRuntime: () => ({ scenes, api: { createDirectorScene: scenes.create.bind(scenes), getDirectorScene: scenes.get.bind(scenes), saveDirectorScene: scenes.save.bind(scenes), listDirectorVersions: scenes.versions.bind(scenes) } }),
  } as unknown as MainCoreRuntime
  const ports = createProductionBusinessPorts({ core, workflows: { getWorkflowRepository: () => f.repository } as unknown as MainWorkflowRuntime, projects, chatText })
  const harness = new CreativeHarnessService({ projects, ports, animation, directory: path.join(f.root, 'creative'), extensions: new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  disposers.push(() => harness.close())
  const settings = await harness.settings()
  await harness.request({ type: 'saveSettings', operationId: 'A02-explicit-native-review-policy', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  const created = await projects.createProject({ operationId: 'parity-parent-project', title: 'A02 same initial native state', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  let sessionId: string, client: Client | undefined
  if (mode === 'mcp-sdk-loopback') {
    const credentials = new Map<string, string>()
    const mcp = new LocalNativeMcpService({ projects, credentials: { get: async id => credentials.get(id), set: async (id, value) => { credentials.set(id, value) }, delete: async id => { credentials.delete(id) } }, port: { catalog: () => harness.nativeCatalog(), execute: (binding, input) => harness.executeExternalTool(binding, input), inspect: (binding, operationId) => harness.inspectExternalOperation(binding, operationId), context: binding => harness.externalContext(binding) } })
    disposers.push(() => mcp.close()); await mcp.initialize()
    const status = await mcp.request({ type: 'localMcpConfigure', operationId: 'enable-native-parity', enabled: true, expectedRevision: 0, port: 0 }) as NativeMcpStatus
    const grant = await mcp.request({ type: 'localMcpCreateClient', operationId: 'grant-native-parity', name: 'A02 owning native session', projectId: created.projectId }) as NativeMcpClientCreated
    sessionId = grant.client.sessionId
    client = new Client({ name: 'A02 native domain semantic parity', version: '1' }, { capabilities: {} }); disposers.push(() => client!.close())
    await client.connect(new StreamableHTTPClientTransport(new URL(status.endpoint!), { requestInit: { headers: { Authorization: `Bearer ${grant.token}` } } }))
  } else sessionId = String(object(await projects.createSession({ operationId: 'parity-owning-session', projectId: created.projectId, title: 'A02 owning native session' })).sessionId)
  const scope = (operationId: string): CreativeToolScope => ({ projectId: created.projectId, sessionId, operationId })
  const runtimeSessionId = 'unstarted-A02-adapter-runtime'
  if (mode === 'builtin-main-adapter') {
    const owner = await projects.session(sessionId)
    await projects.commit('bind-A02-adapter-session', {}, [{ kind: 'session', id: sessionId, projectId: created.projectId, expectedRevision: owner.revision, value: { ...owner.value, runtimeSessionId } }], null)
  }
  // Only the transport/session shell is a fixture. Every native invocation
  // below enters the unchanged real execute/admission/schema/permission path.
  const context = { projectId: created.projectId, ownerSessionId: sessionId, runtimeKey: 'A02-unstarted', storeId: 'A02-unstarted-scheduler', extensionFingerprint: '', nativeLimits: {},
    runtime: {}, scheduler: { snapshot: () => ({ works: [] }) } }
  const internal = harness as unknown as { execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }
  const receipts: Json[] = [], failures: Json[] = []
  const native = async (name: string, args: Json, operationId: string): Promise<unknown> => {
    switch (name) {
      case 'storyboard_create': return storyboard.create({ commandId: operationId, title: String(args.title) })
      case 'storyboard_apply': return storyboard.apply({ ...args, commandId: operationId, clientId: `human:${sessionId}` } as StoryboardCommandEnvelope)
      case 'director_create': return scenes.create({ operationId, title: String(args.title) })
      case 'director_edit': return directorEdits.apply({ ...args, operationId } as DirectorEditRequest)
      case 'animation_create': return animation.create({ ...args, operationId } as AnimationCreate)
      case 'animation_save': return animation.save({ ...args, operationId } as AnimationSave)
      case 'template_save_prepare': return f.service.prepareCanvasTemplate({ ...args, operationId } as CanvasTemplateSaveRequest)
      case 'template_save_commit': return f.service.commitCanvasTemplateSave(String(args.preparedOperationId))
      default: throw new Error(`A02_unimplemented_human_use_case:${name}`)
    }
  }
  const call = async <T>(name: string, args: Json, token: string): Promise<{ result: T; operationId: string; receipt?: Json }> => {
    try {
      if (mode === 'human-native-service') {
        const result = await native(name, args, token) as T
        receipts.push({ name, args: clone(args), operationId: token, result: clone(result) })
        return { result, operationId: token }
      }
      let receipt: Json
      if (client) {
        const rpc = await client.callTool({ name, arguments: args, _meta: { 'hoodmagic/operationToken': token } })
        receipt = object(rpc.structuredContent)
        if (rpc.isError) { failures.push({ name, args: clone(args), token, receipt }); throw Object.assign(new Error('A02_actual_mcp_rejection'), { receipt }) }
      } else receipt = object(await internal.execute(created.projectId, context, { sessionId: runtimeSessionId, messageId: 'A02-actual-adapter-message', inputId: 'A02-unsubmitted-model-input', callId: token, toolName: name, args }, new AbortController().signal))
      receipts.push({ name, args: clone(args), receipt: clone(receipt) })
      expect(receipt.phase ?? receipt.state).toBe('completed')
      expect(receipt).toMatchObject({ tool: name, projectId: created.projectId, sessionId, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, effect: 'committed', execution: 'succeeded', diagnostics: [] })
      const durable = await projects.get('operation', String(receipt.operationId))
      expect(durable?.value).toMatchObject({ phase: 'completed', tool: name })
      expect(object(durable?.value.receipt).result).toEqual(receipt.result)
      return { result: receipt.result as T, operationId: String(receipt.operationId), receipt }
    } catch (error) {
      failures.push({ name, args: clone(args), token, error: error instanceof Error ? error.message : String(error), code: object(error).code, diagnostics: object(error).diagnostics }); throw error
    }
  }
  const reject = async (name: string, args: Json, token: string) => {
    if (mode === 'human-native-service') throw new Error('A02 schema diagnostics compare the two tool adapters, not a different native IPC DTO.')
    try { await call(name, args, token); throw new Error('A02_expected_rejection_missing') }
    catch (error) {
      const dto = object(object(error).receipt), raw = Object.keys(dto).length ? dto : object(error)
      const diagnostics = (Array.isArray(raw.diagnostics) ? raw.diagnostics : []).map(value => { const item = object(value); return { path: item.path, code: item.code, category: item.category, effect: item.effect } })
      expect(diagnostics.length).toBeGreaterThan(0)
      expect(diagnostics.every(item => item.effect === 'none')).toBe(true)
      expect(await harness.gates.list(created.projectId)).toEqual([])
      return { code: raw.code ?? object((raw.diagnostics as unknown[] | undefined)?.[0]).code, diagnostics }
    }
  }
  const initial = { nativeWorkspaceItems: (await f.data.readStrict()).workspaceItems, storyboards: await storyboard.list({}), directors: await scenes.list({}), animations: await animation.list(), templates: await f.service.queryWorkbenchTemplates({}), sessionRoles: (await projects.list('session', created.projectId)).map(row => row.value.role).sort() }
  const evidence = async (name: string, records: Json) => {
    expect(f.notCalled).not.toHaveBeenCalled()
    await mkdir(output, { recursive: true })
    await writeFile(path.join(output, `${name}-${mode}.json`), JSON.stringify({ status: 'Passed', mode, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, directory: f.root, database: f.databasePath, initial, records, receipts, failures,
      boundary: 'Actual native Main services / production Main builtin adapter execute / official SDK Streamable HTTP MCP with bound session, real SQLite and native immutable history. Builtin runtime transport shell is unstarted; no model output or native service result is mocked. Human branch calls the native service used by the UI, not Electron controls.', realModelAutonomousPlanning: 'Unrun', realSupplierDefaultsAndGeneration: 'Unrun', packagedUi: 'Unrun', cloudUpload: 'Unrun' }, null, 2))
  }
  disposers.push(async () => {
    await mkdir(output, { recursive: true })
    await writeFile(path.join(output, `raw-${path.basename(f.root)}-${mode}.json`), JSON.stringify({ kind: 'raw-native-attempt', mode, directory: f.root, database: f.databasePath, initial, receipts, failures }, null, 2))
  })
  return { mode, f, projects, created, sessionId, harness, storyboard, scenes, animation, call, reject, initial, evidence, receipts, failures, scope }
}

async function threeFixtures() {
  const result: Awaited<ReturnType<typeof fixture>>[] = []
  for (const mode of modes) result.push(await fixture(mode))
  expect(normalize(result[1]!.initial)).toEqual(normalize(result[0]!.initial)); expect(normalize(result[2]!.initial)).toEqual(normalize(result[0]!.initial))
  return result
}
async function compareEvidence(name: string, fixtures: Awaited<ReturnType<typeof fixture>>[], results: Json[], comparisonResults = results, comparisonBoundary?: string) {
  const normalized = comparisonResults.map(normalize)
  expect(normalized[1]).toEqual(normalized[0]); expect(normalized[2]).toEqual(normalized[0])
  for (const [index, f] of fixtures.entries()) await f.evidence(name, { result: results[index], normalized: normalized[index], normalizedSha256: sha(normalized[index]), equalAcrossAllThreeNativePaths: true, ...(comparisonBoundary ? { comparisonBoundary } : {}) })
}

describe('A02 equivalent fresh native state and requests across human/Main builtin/official MCP SDK', () => {
  it('keeps complete Storyboard native defaults, formal cells, model configuration and guarded draft parameters equal', async () => {
    const fixtures = await threeFixtures(), results: Json[] = [], rejected: unknown[] = []
    for (const f of fixtures) {
      const first = (await f.call<StoryboardDocument>('storyboard_create', { title: 'Identical editable Storyboard' }, 'storyboard-create-001')).result
      expect(first.columns.map(storyboardColumnCategory)).toEqual(STORYBOARD_COLUMN_CATEGORIES); expect(first.rows).toHaveLength(1)
      const defaults = { configuration: { aspectRatio: '16:9', resolution: '1080p', durationSeconds: 5 }, textModelConfigId: 'local-fixture-text-model', imageModelConfigId: 'local-fixture-image-model', audioModelConfigId: 'local-fixture-audio-model' }
      await f.call('storyboard_apply', { bookId: first.book.bookId, guard: { defaultsRevision: first.book.defaultsRevision }, operation: { kind: 'setDefaults', defaults, globalContext: 'Keep the same local model selections and every authored parameter.' } }, 'storyboard-defaults-001')
      let current = await f.storyboard.get(first.book.bookId)
      const textCell = current.cells.find(cell => current.columns.find(column => column.columnId === cell.columnId)?.binding.kind === 'prompt')!
      const draft = { prompt: 'A warm harbor at dawn.', modelConfigId: 'local-fixture-image-override', mode: 'text_to_image', parameters: { aspectRatio: '1:1', resolution: '2k', quality: 'high', outputFormat: 'webp', count: 2 }, contextSelections: [], mediaSelections: [] }
      await f.call('storyboard_apply', { bookId: current.book.bookId, guard: { cells: [{ cellId: textCell.cellId, expectedDraftRevision: textCell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: textCell.cellId, draft } }, 'storyboard-draft-001')
      await f.call('storyboard_apply', { bookId: current.book.bookId, guard: { cells: [{ cellId: textCell.cellId, expectedValueRevision: textCell.valueRevision }] }, operation: { kind: 'setCellValue', cellId: textCell.cellId, value: { kind: 'text', text: 'An actual adopted formal cell remains separately editable.' } } }, 'storyboard-formal-001')
      current = await f.storyboard.get(first.book.bookId)
      expect(current.book.defaults).toEqual(defaults)
      expect(current.cells.find(cell => cell.cellId === textCell.cellId)).toMatchObject({ draft, draftRevision: textCell.draftRevision + 1, valueRevision: textCell.valueRevision + 1 })
      const versions = await f.f.store.workbench({ type: 'listStoryboardCellVersions', input: { bookId: textCell.bookId, rowId: textCell.rowId, columnId: textCell.columnId, cellId: textCell.cellId } })
      expect(versions.length).toBeGreaterThan(0)
      results.push({ first, current, versions })
      if (f.mode !== 'human-native-service') rejected.push(await f.reject('storyboard_create', { title: 'Must not exist', unexpectedField: true }, 'storyboard-bad-field-001'))
      expect((await f.storyboard.list({})).items).toHaveLength(1)
    }
    expect(rejected[1]).toEqual(rejected[0]); await compareEvidence('a02-storyboard', fixtures, results)
  }, 60000)

  it('keeps complete Director defaults, native geometry, camera/keyframes and versions equal', async () => {
    const fixtures = await threeFixtures(), results: Json[] = [], rejected: unknown[] = []
    for (const f of fixtures) {
      const first = (await f.call<DirectorScene>('director_create', { title: 'Identical editable Director scene' }, 'director-create-001')).result
      expect(first.content.timeline).toEqual({ fps: 24, frameCount: 120 })
      const populated = (await f.call<DirectorScene>('director_edit', { sceneId: first.id, expectedRevision: first.revision, edits: [{ type: 'add_object', kind: 'sphere', language: 'en' }, { type: 'add_camera' }] }, 'director-add-001')).result
      const sphere = populated.content.objects.find(item => !first.content.objects.some(prior => prior.id === item.id))!, camera = populated.content.cameras[0]!
      const current = (await f.call<DirectorScene>('director_edit', { sceneId: first.id, expectedRevision: populated.revision, edits: [{ type: 'change_object', objectId: sphere.id, patch: { position: [2, 1, -3], scale: [1.5, 1.5, 1.5], visible: true } }, { type: 'set_position_keyframe', objectId: sphere.id, frame: 60, position: [3, 2, -2] }, { type: 'set_camera_keyframe', cameraId: camera.id, frame: 60, patch: { position: [4, 3, 6], target: [1, 1, 0], focalLengthMm: 50 } }] }, 'director-edit-001')).result
      expect(current.revision).toBe(first.revision + 2); expect(current.content.objects.find(item => item.id === sphere.id)).toMatchObject({ position: [2, 1, -3], scale: [1.5, 1.5, 1.5] })
      results.push({ first, populated, current, persisted: await f.scenes.get(first.id), versions: await f.scenes.versions(first.id) })
      if (f.mode !== 'human-native-service') rejected.push(await f.reject('director_edit', { sceneId: first.id, expectedRevision: current.revision, edits: [{ type: 'add_object', kind: 'sphere', unsupported: true }] }, 'director-bad-field-001'))
      expect((await f.scenes.list({})).items).toHaveLength(1)
    }
    expect(rejected[1]).toEqual(rejected[0]); await compareEvidence('a02-director', fixtures, results)
  }, 60000)

  it('keeps animation template defaults, explicit scaling, source/layers/keyframes/parameters and immutable versions equal', async () => {
    const fixtures = await threeFixtures(), results: Json[] = [], rejected: unknown[] = []
    for (const f of fixtures) {
      const first = (await f.call<AnimationDocument>('animation_create', { title: 'Identical editable animation', template: 'product', width: 960, height: 540, frameCount: 180 }, 'animation-create-001')).result
      expect(first.content).toMatchObject({ width: 960, height: 540, fps: 30, frameCount: 180, seed: 1, values: { accent: '#41b377' } })
      const content: AnimationContent = { ...clone(first.content), values: { ...first.content.values, accent: '#ff6b35' }, source: `${first.content.source}\n// Same source continues to be editable through every native entry.`, layers: first.content.layers.map(layer => layer.kind === 'text' ? { ...layer, text: 'Exact native animation body', transform: { ...layer.transform, x: 400, opacity: 0.9 }, keyframes: { ...layer.keyframes, x: [{ frame: 0, value: 100, easing: 'linear' }, { frame: 90, value: 400, easing: 'ease-out' }] } } : layer) }
      const current = (await f.call<AnimationDocument>('animation_save', { animationId: first.id, expectedRevision: first.revision, content }, 'animation-save-001')).result
      expect(current.revision).toBe(first.revision + 1); expect(current.content).toEqual(content)
      results.push({ first, current, persisted: await f.animation.get(first.id), versions: await f.animation.versions(first.id) })
      if (f.mode !== 'human-native-service') rejected.push({
        schema: await f.reject('animation_create', { title: 'Must not exist', template: 'product', width: 3 }, 'animation-bad-width-001'),
        nativePixels: await f.reject('animation_create', { title: 'Must not exist', template: 'product', width: 3840, height: 2162 }, 'animation-bad-pixels-001'),
      })
      expect(await f.animation.list()).toHaveLength(1)
    }
    expect(rejected[1]).toEqual(rejected[0]); await compareEvidence('a02-animation', fixtures, results)
  }, 60000)

  it('captures and commits the same populated Canvas template with exact defaults, metadata, model rebind hints and blueprint versions', async () => {
    const fixtures = await threeFixtures(), results: Json[] = [], comparisons: Json[] = [], rejected: unknown[] = []
    for (const f of fixtures) {
      // Equivalent source is authored by the same actual native repository in
      // each fresh profile, before the three template entry paths diverge.
      const task = await f.projects.createTask({ operationId: 'template-source-native-task', projectId: f.created.projectId, sessionId: f.sessionId, kind: 'canvas', title: 'Identical populated native source' }) as { workspaceItemId: string }
      const graph = await f.f.repository.getPrimaryWorkflow(task.workspaceItemId)
      const sourceCommand: CanvasCommandEnvelope = { commandId: 'template-source-native-graph', workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'source-prompt', type: 'prompt', position: { x: 80, y: 80 }, data: { label: 'Exact editable text', text: 'A warm harbor at dawn.' } }, { id: 'source-image', type: 'image_generation', position: { x: 480, y: 80 }, data: { label: 'Image', labelMode: 'default', providerProfileId: '', modelConfigId: '', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, prompt: '', functionMode: 'generate' } }] }, { type: 'connect_edges', edges: [{ id: 'source-edge', sourceNodeId: 'source-prompt', sourceHandle: 'text', targetNodeId: 'source-image', targetHandle: 'prompt', order: 0 }] }] }
      await f.f.repository.applyCanvasCommand(sourceCommand)
      const source = await f.f.repository.getWorkflow(graph.id)
      const prepared = await f.call<CanvasTemplateSaveInspection>('template_save_prepare', { workspaceItemId: task.workspaceItemId, expectedGraphRevision: source.revision, metadata: templateTestMetadata('Identical populated native template') }, 'template-prepare-001')
      expect(prepared.result).toMatchObject({ state: 'captured', includesExamples: true, nodeCount: source.nodes.length, edgeCount: source.edges.length })
      const saved = await f.call<WorkbenchTemplateSummary>('template_save_commit', { preparedOperationId: prepared.operationId }, 'template-commit-001')
      const version = await f.f.store.workbench({ type: 'templateVersion', input: { id: saved.result.id, version: saved.result.version } })
      expect(version?.bundle.canvas.nodes).toHaveLength(source.nodes.length); expect(saved.result).toMatchObject({ version: 1, title: 'Identical populated native template' })
      const blueprintImage = version!.bundle.canvas.nodes.find(node => node.type === 'image_generation')!
      expect(blueprintImage).toMatchObject({ type: 'image_generation', data: { size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1, functionMode: 'generate' } })
      expect(version!.bundle.manifest.runtimeBindingHints).toContainEqual({ nodeId: blueprintImage.id, mediaKind: 'image', requiredCapabilities: ['image-generation'] })
      expect(prepared.result.requiredSlots).toContainEqual(expect.objectContaining({ nodeId: blueprintImage.id, field: 'model', mediaKind: 'image', required: true, reason: 'rebind_model' }))
      expect(assemblePortableProject(version!.bundle, []).bundle.manifest.files).toEqual(version!.bundle.manifest.files)
      const persistedTemplate = await f.f.service.getWorkbenchTemplate(saved.result.id, saved.result.version)
      const sourceCommands = (source.appliedCanvasCommands ?? []).map(receipt => {
        expect(receipt.commandId).toBe(sourceCommand.commandId)
        expect(receipt.payloadFingerprint).toBe(canvasCommandFingerprint(sourceCommand))
        return { ...receipt, payloadFingerprint: canvasCommandFingerprint({ ...sourceCommand, workflowId: 'equivalent-native-workflow-identity' }) }
      })
      results.push({ source, sourceCommand, inspection: prepared.result, returnedTemplate: saved.result, persistedTemplate, version })
      comparisons.push({ source: { ...source, appliedCanvasCommands: sourceCommands }, sourceCommand, inspection: prepared.result, persistedTemplate, version })
      if (f.mode !== 'human-native-service') rejected.push(await f.reject('template_save_prepare', { workspaceItemId: task.workspaceItemId, expectedGraphRevision: source.revision, metadata: templateTestMetadata('Must not be captured'), includeExamples: 'yes' }, 'template-bad-field-001'))
      expect((await f.f.service.queryWorkbenchTemplates({})).items).toHaveLength(1)
    }
    expect(rejected[1]).toEqual(rejected[0]); await compareEvidence('a02-template', fixtures, results, comparisons, 'Compares complete persisted native template detail/preview/version/blueprint and complete source graph. Each raw source command fingerprint is first verified against its exact envelope; comparison replaces only workflow identity in that fingerprint. Actual returned summaries are retained separately because native human return includes preview and the documented builtin/MCP safe projection omits preview. No model IDs, parameters, source graph structure, template data, metadata file digests or versions are omitted.')
  }, 60000)
})

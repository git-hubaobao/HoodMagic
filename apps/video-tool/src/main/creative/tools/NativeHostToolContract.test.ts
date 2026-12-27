import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../../shared/nativeTools/contracts'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from '../runtime/contracts'
import { CreativeDirectoryGrants } from '../CreativeDirectoryGrants'
import { CreativeExtensions } from '../CreativeExtensions'
import { PhotoEditorService } from '../../photo-editor/PhotoEditorService'
import { PhotoEditorEngine } from '../../photo-editor/PhotoEditorEngine'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeNativeContextService } from '../CreativeNativeContextService'
import { CreativeNativeFocus } from '../CreativeNativeFocus'
import { NATIVE_DISCOVERY_TOOLS } from '../runtime/AgentModelGateway'
import { CreativeProjectService } from '../CreativeProjectService'
import { creativeFingerprint } from '../CreativeStore'
import { creativeContextPage } from '../CreativeModelContext'
import { HarnessScheduler, type HarnessSchedulerSnapshot } from '../runtime/HarnessScheduler'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { nativeHostToolDescriptor, nativeHostToolDescriptors, nativeHostToolNames, projectNativeHostToolReceipt, validateNativeHostToolInput } from './NativeHostToolContract'
import { NATIVE_TOOL_MODULES, nativeToolModule } from './NativeModuleCatalog'

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))
const out = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/host-tool-contract', `attempt-${Date.now()}`)
const evidence: Record<string, unknown>[] = []
afterEach(context => { if (context.task.result?.state === 'fail') evidence.push({ status: 'Failed', test: context.task.name, errors: context.task.result.errors?.map(error => error.message) }) })
afterAll(async () => { await mkdir(out, { recursive: true }); await writeFile(join(out, 'host-tool-contract-audit.json'), JSON.stringify({ status: evidence.some(item => item.status === 'Failed') ? 'Failed' : evidence.length ? 'Passed' : 'Unrun', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, descriptors: nativeHostToolDescriptors, evidence, boundary: 'Internal host schemas, strict transport receipts and actual Harness/SQLite context/document/module/continuation operations. Native model execution is a test runtime boundary; no model/media provider, packaged UI, OAuth or cloud calls. Internal tools remain outside public nativeCatalog and MCP.' }, null, 2)) })

function inspect(raw: unknown, path = '$'): string[] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [`${path}:not_schema`]
  const schema = raw as Record<string, unknown>, failures: string[] = []
  if (!['type', 'const', 'enum', 'oneOf'].some(key => Object.hasOwn(schema, key))) failures.push(`${path}:bare_schema`)
  if (schema.type === 'object' && (!schema.properties || schema.additionalProperties !== false)) failures.push(`${path}:open_object`)
  if (schema.type === 'array' && !schema.items) failures.push(`${path}:untyped_array`)
  for (const [name, child] of Object.entries(schema.properties as object ?? {})) failures.push(...inspect(child, `${path}.${name}`))
  if (schema.items) failures.push(...inspect(schema.items, `${path}[]`))
  if (Array.isArray(schema.oneOf)) schema.oneOf.forEach((child, index) => failures.push(...inspect(child, `${path}.oneOf[${index}]`)))
  return failures
}

async function fixture() {
  const f = await templateServiceTestFixture(), projects = new CreativeProjectService(f.store, f.data)
  const created = await projects.createProject({ operationId: 'host-create-project', title: 'Host exact DTOs', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const session = await projects.session(created.sessionId), runtimeSessionId = 'host-fixture-primary-runtime'
  await projects.commit('host-bind-primary', {}, [{ kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId, messages: [{ id: 'host-user-message', role: 'user', text: 'A long real history '.repeat(80), createdAt: '2026-11-13T00:00:00Z', refs: [] }] } }], null)
  const grants = new CreativeDirectoryGrants(projects), directory = join(f.root, 'host-granted-directory')
  await mkdir(directory, { recursive: true }); await writeFile(join(directory, 'native-fixture.txt'), 'Actual granted local file')
  const grant = await grants.grant({ operationId: 'host-grant', projectId: created.projectId, directory }) as { grantId: string }
  const extensions = new CreativeExtensions({ projects, root: join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
  const photoEditor = new PhotoEditorService({ projects, projectId: created.projectId, engine: new PhotoEditorEngine(), data: f.dataDirectory, dialog: f.dialog as never, publish: f.notCalled })
  const harness = new CreativeHarnessService({ projects, photoEditor, directory: join(f.root, 'creative'), ports: {getChatTextMessage:f.notCalled,getWorkflow:f.notCalled,createTask:f.notCalled}, animation: {} as never, extensions, grants, resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled })
  let saved: HarnessSchedulerSnapshot | undefined
  // No model transport is involved. This exact lifecycle test runtime returns
  // an empty response; native host reads/writes below remain production code.
  const runtime = { createSession: async () => 'host-fixture-worker-runtime', send: async () => [], stop: async () => {}, messages: async () => [] }
  const scheduler = new HarnessScheduler({ projectId: created.projectId, runtime: runtime as never, store: { load: async () => saved, save: async (snapshot, expectedRevision) => {
    expect(saved?.revision ?? 0).toBe(expectedRevision); saved = snapshot
    const prior = await projects.get('operation', `scheduler-${created.projectId}`)
    const workMutations = await Promise.all(snapshot.works.map(async work => ({ kind: 'work' as const, id: work.id, projectId: created.projectId, expectedRevision: (await projects.get('work', work.id))?.revision ?? 0, value: { ...work } })))
    await projects.commit(`host-scheduler-${snapshot.revision}`, snapshot, [{ kind: 'operation', id: `scheduler-${created.projectId}`, projectId: created.projectId, expectedRevision: prior?.revision ?? 0, value: { snapshot } }, ...workMutations], null)
  } }, verifyDelivery: async () => true })
  await scheduler.initialize()
  let selection: {operationId:string;toolNames:readonly string[]}|undefined
  const context = { projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey: 'host-fixture-runtime', storeId: `scheduler-${created.projectId}`, runtime: { selectNativeModules: (_sessionId: string, modules: string[], toolNames?:string[],operationId?:string) => {
    const names=toolNames?[...new Set([...NATIVE_DISCOVERY_TOOLS,...toolNames])]:harness.nativeCatalog().filter(tool=>modules.includes(nativeToolModule(tool.name)??'')).map(tool=>tool.name)
    selection=operationId?{operationId,toolNames:names}:undefined
    return names
  }, nativeToolSelection:()=>selection }, scheduler, extensionFingerprint: '' }
  const internal = harness as unknown as { executeAdmitted(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt>; turnsByRuntimeSession: Map<string, string> }
  const invoke = async (toolName: string, args: Record<string, unknown>) => {
    validateNativeHostToolInput(toolName, args)
    const receipt = await internal.executeAdmitted(created.projectId, context, { sessionId: runtimeSessionId, messageId: `host-message-${evidence.length}`, callId: `host-${toolName}-${creativeFingerprint(args)}`, toolName, args }, new AbortController().signal)
    const projected = projectNativeHostToolReceipt(toolName, receipt)
    expect(projected).toEqual(JSON.parse(JSON.stringify(receipt)))
    evidence.push({ tool: toolName, status: 'Passed', receipt: projected })
    return projected
  }
  return { f, projects, created, grants, grant, harness, context, scheduler, invoke, internal, runtimeSessionId, close: async () => { await scheduler.shutdown(); await harness.close(); await f.close() } }
}

describe('A01 internal host-only complete contracts', () => {
  it('declares exact closed input/output, version/hash/native entry and Main-only permission metadata for all sixteen tools', () => {
    expect(nativeHostToolDescriptors).toHaveLength(16)
    expect(new Set(nativeHostToolDescriptors.map(item => item.name)).size).toBe(16)
    for (const item of nativeHostToolDescriptors) {
      expect(item.inputSchema.type, item.name).toBe('object')
      expect(item.inputSchema.additionalProperties, item.name).toBe(false)
      expect(item.inputSchema.properties, item.name).toBeDefined()
      expect(inspect(item.inputSchema)).toEqual([]); expect(inspect(item.outputSchema)).toEqual([])
      expect(item).toMatchObject({ visibility: 'internal', module: 'host', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, mayCharge: false, mayUpload: false, permission: { caller: 'Main-runtime-session', recheckBeforeExecution: true } })
      expect(item.schemaHash).toBe(createHash('sha256').update(JSON.stringify({ input: item.inputSchema, output: item.outputSchema })).digest('hex'))
      expect(item.nativeEntry).not.toBe(''); expect(item.capabilityId).toBe(`hoodmagic.host.${item.name}`)
    }
  })
  it('publishes directly discoverable goal fields while preserving complete variant validation and the actual adapter input boundary', () => {
    const descriptor = nativeHostToolDescriptor('native_goal_propose')!
    expect(Object.keys(descriptor.inputSchema.properties as object)).toEqual(['purpose', 'intent', 'slots', 'requirements'])
    expect(descriptor.inputSchema.required).toEqual(['purpose', 'intent', 'slots', 'requirements'])
    const discussion = { purpose: 'goal_proposal', intent: 'discussion', slots: [], requirements: [] }
    const native = { purpose: 'goal_proposal', intent: 'native', slots: [{ id: 'text', kind: 'chat_message', source: 'existing', ref: { kind: 'chat_message', id: 'message', parentId: 'chat', revision: 1 } }], requirements: [{ id: 'exact', kind: 'text_exact', targetSlot: 'text', text: 'Complete exact body' }] }
    for (const input of [discussion, native]) expect(() => validateNativeHostToolInput(descriptor.name, input)).not.toThrow()
    for (const input of [{ ...native, slots: [] }, { ...native, requirements: [] }, { ...discussion, slots: native.slots }, { proposal: native }, { input: native }, { ...native, extra: true }]) expect(() => validateNativeHostToolInput(descriptor.name, input)).toThrow()
    for (const input of [{}, { sourceOperationId: 'source', offset: 0, limit: 50, expectedSourceRevision: 1 }]) expect(() => validateNativeHostToolInput('native_goal_read', input)).not.toThrow()
    for (const input of [{ offset: 1 }, { sourceOperationId: 'source', limit: 51 }, { sourceOperationId: 'source', confirmed: true }]) expect(() => validateNativeHostToolInput('native_goal_read', input)).toThrow()
    evidence.push({ status: 'Passed', boundary: 'Discoverable closed host object schemas and original complete proposal variants; the native adapter alone unwraps args.input before Main validation.' })
  })
  it('rejects non-object model arguments before any journal or unknown gate', async () => {
    const f = await fixture()
    try {
      const before = await f.projects.contextSnapshot(f.created.projectId)
      for (const args of [null, '', [], 3]) {
        await expect(f.internal.executeAdmitted(f.created.projectId, f.context, { sessionId: f.runtimeSessionId, messageId: 'invalid-args-message', callId: `invalid-${String(args)}`, toolName: 'native_goal_propose', args }, new AbortController().signal)).rejects.toMatchObject({ code: 'tool_arguments_invalid', outcome: 'not_executed', diagnostics: [{ category: 'parameter', effect: 'none', path: '$', recovery: 'after_correction' }] })
      }
      for (const field of ['projectId', 'actor', 'actorId', 'sessionId', 'workItemId', 'operationId', 'credential', 'apiKey']) {
        await expect(f.internal.executeAdmitted(f.created.projectId, f.context, { sessionId: f.runtimeSessionId, messageId: 'invalid-authority-message', callId: `invalid-${field}`, toolName: 'native_goal_propose', args: { [field]: 'model-supplied' } }, new AbortController().signal)).rejects.toMatchObject({ code: 'tool_authority_invalid', outcome: 'not_executed', diagnostics: [{ category: 'permission', effect: 'none', path: `$.${field}` }] })
      }
      expect((await f.projects.contextSnapshot(f.created.projectId)).documents).toEqual(before.documents)
      expect((await f.projects.list('operation', f.created.projectId)).filter(row => row.value.tool === 'native_goal_propose' || row.value.kind === 'unknown_effect')).toEqual([])
      expect(await f.harness.gates.list(f.created.projectId)).toHaveLength(0)
    } finally { await f.close() }
  })
  it('reassembles every character of actual long native text and refuses a page after its revision changes', async () => {
    const f = await fixture(), originalText = '完整原文：镜头与动作，保留每个字符。\n'.repeat(1100)
    try {
      const receipt = await f.invoke('project_document', { expectedRevision: 0, title: 'Paged original', text: originalText })
      const documentId = String((receipt.result as { documentId: string }).documentId)
      let offset = 0, recovered = '', pages = 0
      do {
        const page = (await f.invoke('project_context_read', { collection: 'documents', objectId: documentId, field: 'text', expectedRevision: 1, offset, limit: 4000 })).result as { text: string; totalChars: number; hasMore: boolean; nextOffset?: number }
        expect(page.totalChars).toBe(originalText.length); recovered += page.text; pages++
        if (!page.hasMore) break
        expect(page.nextOffset).toBe(offset + page.text.length); offset = page.nextOffset!
      } while (pages < 100)
      expect(pages).toBeGreaterThan(1); expect(recovered).toBe(originalText)
      const original = (await f.projects.get('document', documentId))!
      await f.projects.commit('actual-human-update-between-pages', {}, [{ kind: 'document', id: documentId, projectId: f.created.projectId, expectedRevision: original.revision, value: { ...original.value, text: '人工已修改的原文，旧页面不得混入。' } }], null)
      await expect(f.invoke('project_context_read', { collection: 'documents', objectId: documentId, field: 'text', expectedRevision: 1, offset: 4000, limit: 4000 })).rejects.toMatchObject({ code: 'context_revision_changed', outcome: 'not_executed' })
      expect((await f.projects.get('document', documentId))!.value.text).toBe('人工已修改的原文，旧页面不得混入。')
    } finally { await f.close() }
  })
  it('validates real production context pages, exact text/messages, local directory and formal document receipts over isolated SQLite', async () => {
    const f = await fixture()
    try {
      const document = await f.invoke('project_document', { expectedRevision: 0, title: 'Native formal body', text: 'Real editable formal text' })
      const documentId = String((document.result as { documentId: string }).documentId)
      await f.invoke('project_context', {})
      for (const collection of ['projects', 'sessions', 'tasks', 'documents', 'work', 'links']) await f.invoke('project_context_page', { collection, limit: 25 })
      await f.invoke('project_context_read', { collection: 'documents', objectId: documentId, field: 'text', expectedRevision: 1, offset: 0, limit: 8 })
      await f.invoke('project_context_read', { collection: 'sessions', objectId: f.created.sessionId, field: 'message', messageId: 'host-user-message' })
      await f.invoke('project_session_messages', { targetSessionId: f.created.sessionId, limit: 1 })
      await f.invoke('project_files', { grantId: f.grant.grantId })
      await f.invoke('harness_work', {})
      expect(f.harness.nativeCatalog().some(item => (nativeHostToolNames as readonly string[]).includes(item.name))).toBe(false)
      expect(f.f.notCalled).not.toHaveBeenCalled()
    } finally { await f.close() }
  })
  it('validates actual Main module selection/schema pages, continuation registration and real scheduler delegation receipts', async () => {
    const f = await fixture()
    try {
      const discovery=(await f.invoke('native_modules', {})).result as {catalogHash:string;items:{name:string;kind:string;module:string;schemaHash:string}[];total:number;hasMore:boolean;selectableHostTools:string[];modules:{module:string;toolCount:number;schemaHash:string}[]}
      expect(discovery.catalogHash).toMatch(/^[a-f0-9]{64}$/u)
      expect(discovery.items.length).toBeLessThanOrEqual(25)
      expect(discovery.total).toBeGreaterThan(discovery.items.length)
      expect(discovery.hasMore).toBe(true)
      expect(discovery.selectableHostTools).toEqual(expect.arrayContaining(['native_modules','native_goal_read']))
      expect(new Set(discovery.selectableHostTools).size).toBe(discovery.selectableHostTools.length)
      expect(discovery.modules.find(module=>module.module==='photocraft')).toMatchObject({toolCount:expect.any(Number),schemaHash:expect.stringMatching(/^[a-f0-9]{64}$/u)})
      // Native business tools and internal host names share the paged catalog.
      // Compact module identities no longer inject every tool name/schema.
      for(const [query,module] of [['project_create_task','host'],['photocraft_read','photocraft']]){
        const page=(await f.invoke('native_modules',{query,kind:'native',expectedCatalogHash:discovery.catalogHash})).result as {catalogHash:string;items:{name:string;kind:string;module:string}[]}
        expect(page.catalogHash).toBe(discovery.catalogHash)
        expect(page.items).toContainEqual(expect.objectContaining({name:query,kind:'native',module}))
      }
      await f.invoke('native_load_modules', { modules: ['photocraft'] })
      const native = f.harness.nativeCatalog()[0]!
      await f.invoke('native_schema_read', { toolName: native.name, schemaType: 'input', expectedSchemaHash: native.schemaHash, limit: 60 })
      const sourceScope = { ...f.created, operationId: 'host-source-operation' }
      await f.projects.commit('host-source', {}, [
        { kind: 'operation', id: 'host-source-operation', projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'completed', scope: sourceScope, receipt: { operationId: 'host-source-operation', phase: 'accepted', artifacts: [], targets: [] } } },
        { kind: 'operation', id: 'host-original-turn', projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'completed', sessionId: f.created.sessionId, text: 'Continue only the accepted original', frozenInput: { modelConfigId: '', configurationFingerprint: 'host-fixture', projectTitle: 'Host exact DTOs', settings: {}, permissions: {} } } },
      ], null)
      f.internal.turnsByRuntimeSession.set(f.runtimeSessionId, 'host-original-turn')
      await f.invoke('native_continue_after', { sourceOperationId: 'host-source-operation', stepId: 'finish-original', objective: 'Read and adopt only the retained original.' })
      f.internal.turnsByRuntimeSession.delete(f.runtimeSessionId)
      const delegated = await f.invoke('harness_delegate', { objective: 'Independent native worker contract', targetRefs: [], dependsOn: [] })
      expect(delegated.workItemId).toBeTruthy()
      await f.scheduler.waitForIdle()
      await f.invoke('harness_work', { workIds: [delegated.workItemId] })
      expect(f.f.notCalled).not.toHaveBeenCalled()
    } finally { await f.close() }
  })
  it('records exact subsets and reports only the live replacement selection, never historical loads after a gateway restart',async()=>{
    const f=await fixture()
    try{
      const service=new CreativeNativeContextService({projects:f.projects,focus:new CreativeNativeFocus(f.projects,async()=>[]),gates:f.harness.gates,catalog:()=>f.harness.nativeCatalog(),resolveWriteTarget:async()=>{throw new Error('unused_empty_permission')}})
      const permission=await service.permission(f.created.projectId,f.created.sessionId),project=await f.projects.requireProject(f.created.projectId)
      const model={binding:{providerId:'local-contract-fixture',modelId:'fixture',protocol:'chat_completions' as const,toolCallingVerified:true,supportsImages:true,contextTokens:65536,maxOutputTokens:16384},configurationFingerprint:'f'.repeat(64)}
      const capture={projectId:f.created.projectId,sessionId:f.created.sessionId,turnId:'selection-context-input',inputId:'selection-model-input',source:{kind:'primary' as const,inputOperationId:'selection-context-input',sourceSessionId:f.created.sessionId,sourceTurnId:'selection-context-input'},operationRevision:1,goalText:'Read the current selected native tools.',references:[],frozenInput:{admittedAt:new Date().toISOString(),modelConfigId:'fixture',configurationFingerprint:model.configurationFingerprint,projectTitle:project.value.title,projectRevision:project.revision},model,permission,executionObjective:{text:'Read the current selected native tools.',source:{kind:'input' as const,id:'selection-context-input',revision:1,field:'text' as const}}}
      const build=()=>service.build({...capture,dispatch:{runtimeKey:f.context.runtimeKey,runtimeSessionId:f.runtimeSessionId,selection:f.context.runtime.nativeToolSelection()}})
      const first=await f.invoke('native_load_modules',{modules:['photocraft'],toolNames:['photocraft_read']})
      expect((first.result as {selectedToolNames:string[]}).selectedToolNames).toEqual([...NATIVE_DISCOVERY_TOOLS,'photocraft_read'])
      expect((await build()).dispatch!.modules.loaded[0]!.modules).toMatchObject([{module:'photocraft',toolNames:['photocraft_read']}])
      const second=await f.invoke('native_load_modules',{modules:['canvas'],toolNames:['canvas_read']})
      const latest=await build()
      expect(latest.dispatch!.modules.loaded).toHaveLength(1)
      expect(latest.dispatch!.modules.loaded[0]).toMatchObject({operationId:second.operationId,modules:[{module:'canvas',toolNames:['canvas_read']}]})
      expect(latest.dispatch!.modules.available).toHaveLength(6)
      expect(latest.dispatch!.modules.loaded[0]!.modules[0]!.selectedSchemaHash).toMatch(/^[a-f0-9]{64}$/u)
      // A new gateway has no live selection, even if runtime labels repeat.
      const restarted=await service.build({...capture,dispatch:{runtimeKey:f.context.runtimeKey,runtimeSessionId:f.runtimeSessionId}})
      expect(restarted.dispatch!.modules.loaded).toEqual([])
      const wrong=await service.build({...capture,dispatch:{runtimeKey:f.context.runtimeKey,runtimeSessionId:f.runtimeSessionId,selection:{operationId:first.operationId,toolNames:['canvas_read']}}})
      expect(wrong.dispatch!.modules.loaded).toEqual([])
      evidence.push({status:'Passed',boundary:'Real Main host receipts and SQLite context records; test runtime controls only live selection provenance.',first,second,latest,restarted})
    }finally{await f.close()}
  })
  it('retains exact bounded work summary fields including delivery references without accepting hidden raw payloads', () => {
    const now = '2026-11-13T00:00:00Z'
    const page = creativeContextPage('work', [{ kind: 'work', id: 'work', projectId: 'project', revision: 1, createdAt: now, updatedAt: now, value: { id: 'work', sessionId: 'session', objective: 'Native delivery', state: 'succeeded', dependsOn: ['dependency'], targetRefs: ['target'], deliveries: [{ operationId: 'delivered', state: 'completed', targetRefs: [{ kind: 'document', id: 'doc', revision: 2 }], artifacts: [] }], readVersions: {} } }])
    const receipt = { operationId: 'read-work', state: 'read', targetRefs: [], result: page }
    expect(projectNativeHostToolReceipt('project_context_page', receipt)).toEqual(receipt)
    expect(() => projectNativeHostToolReceipt('project_context_page', { ...receipt, result: { ...page, items: [{ ...page.items[0], value: { ...page.items[0]!.value, raw: { credential: 'must-not-pass' } } }] } })).toThrow('native_host_output_invalid')
  })
  it.each([
    ['project_context', { sessionId: 'forged' }], ['native_load_modules', { modules: ['chat', 'chat'] }], ['native_schema_read', { toolName: 'canvas_apply', schemaType: 'input', expectedSchemaHash: 'not-a-hash' }],
    ['project_context_read', { collection: 'documents', objectId: 'doc', field: 'budgets' }], ['project_context_read', { collection: 'sessions', objectId: 'session' }], ['harness_delegate', { objective: '  ' }], ['harness_work', { workIds: [] }], ['project_files', { grantId: 'grant', limit: 101 }],
  ])('rejects invalid host input before execution: %s', (name, input) => { expect(() => validateNativeHostToolInput(String(name), input)).toThrow() })
  it('strictly rejects missing output, extra scope/credentials and non-JSON data as ordinary post-execution errors', () => {
    const good = { operationId: 'op', state: 'read', targetRefs: [], result: { contractVersion: NATIVE_TOOL_CONTRACT_VERSION, modules: NATIVE_TOOL_MODULES.map(module => ({ module, toolCount: 0, schemaHash: 'a'.repeat(64) })), catalogHash:'b'.repeat(64),items:[],total:0,hasMore:false } }
    expect(projectNativeHostToolReceipt('native_modules', { ...good, unused: undefined })).toEqual(good)
    for (const bad of [{ ...good, sessionId: 'forged' }, { ...good, apiKey: 'secret' }, { ...good, result: {} }, { ...good, result: { ...good.result, modules: [{ module: 'chat', toolCount: Number.NaN, schemaHash: 'a'.repeat(64) }] } }]) {
      let caught: unknown; try { projectNativeHostToolReceipt('native_modules', bad) } catch (error) { caught = error }
      expect(caught).toBeInstanceOf(Error); expect(caught).not.toBeInstanceOf(KnownToolRejectionError)
    }
    expect(nativeHostToolDescriptor('canvas_apply')).toBeUndefined()
  })
  it('keeps a committed malformed host receipt under its original ID, permits exact reads and gates all subsequent automatic writes without replay', async () => {
    const f = await fixture(), commit = f.projects.commit.bind(f.projects)
    let committedWrites = 0
    vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      const result = await commit(...args)
      if (args[2].some(mutation => mutation.kind === 'document')) {
        committedWrites++
        // Persist first through production SQLite, then corrupt only the
        // transport result. This is not a pre-execution parameter rejection.
        return { ...(result as object), undeclaredTransportField: 'malformed-after-commit' }
      }
      return result
    })
    const originalText = 'Persist exactly once before malformed receipt'
    const invocation: RuntimeToolInvocation = { sessionId: f.runtimeSessionId, messageId: 'postcommit-host-message', callId: 'original-call', toolName: 'project_document', args: { expectedRevision: 0, title: 'Committed original', text: originalText } }
    const execute = () => f.internal.executeAdmitted(f.created.projectId, f.context, invocation, new AbortController().signal)
    try {
      let error: unknown; try { await execute() } catch (caught) { error = caught }
      expect(error).toBeInstanceOf(Error); expect(error).not.toBeInstanceOf(KnownToolRejectionError)
      expect(String(error)).toContain('native_host_output_invalid:project_document')
      expect(committedWrites).toBe(1)
      const [saved] = (await f.projects.list('operation', f.created.projectId)).filter(operation => operation.value.tool === 'project_document')
      expect(saved!.value).toMatchObject({ phase: 'completed', receipt: { phase: 'completed', result: { undeclaredTransportField: 'malformed-after-commit' } } })
      const receipt = saved!.value.receipt as { result: { documentId: string; revision: number } }
      const document = (await f.projects.get('document', receipt.result.documentId))!
      expect(document).toMatchObject({ revision: 1, value: { text: originalText } })
      const gates = await f.harness.gates.list(f.created.projectId)
      expect(gates).toHaveLength(1)
      expect(gates[0]!.value).toMatchObject({ active: true, level: 'session', targetId: f.created.sessionId, unknownEffects: [{ operationId: saved!.id, tool: 'project_document', reason: 'response_lost' }] })
      const forbidden = vi.fn(async () => { throw new Error('A committed identity must never execute again.') })
      expect(await f.harness.journal.run({ operationId: saved!.id, fingerprint: String(saved!.value.fingerprint), tool: 'project_document', scope: { ...f.created, operationId: saved!.id } }, forbidden)).toEqual(saved!.value.receipt)
      expect(forbidden).not.toHaveBeenCalled()
      await expect(execute()).rejects.toThrow('native_host_output_invalid:project_document')
      await expect(f.internal.executeAdmitted(f.created.projectId, f.context, { ...invocation, callId: 'new-id-must-not-bypass' }, new AbortController().signal)).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
      const exact = await f.invoke('project_context_read', { collection: 'documents', objectId: document.id, field: 'text', expectedRevision: 1 })
      expect(exact.result).toMatchObject({ objectId: document.id, revision: 1, text: originalText })
      const context = await f.invoke('project_context', {})
      expect(context.reconciliation).toMatchObject({ automaticWritesBlocked: true, activeGateCount: 1 })
      expect(await f.projects.get('document', document.id)).toEqual(document)
      expect(await f.projects.get('operation', saved!.id)).toEqual(saved)
      expect(await f.harness.gates.list(f.created.projectId)).toEqual(gates)
      expect(committedWrites).toBe(1)
      evidence.push({ status: 'Passed', scenario: 'malformed-host-postcommit-original-identity-read-only-gate', operation: saved, document, gates, exact, committedWrites, replayed: false, newIdentityBlocked: true })
    } finally { await f.close() }
  })
})

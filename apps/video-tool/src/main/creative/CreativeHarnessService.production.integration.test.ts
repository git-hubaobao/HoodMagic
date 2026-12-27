import { afterEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createVideoFolder, createWorkspaceItem } from '@hoodmagic/storage'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { NativeContextEnvelopeV2 } from '../../shared/nativeTools/context'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import type { WorkbenchStorePort } from '../workbench/WorkbenchStoreContracts'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeDirectoryGrants } from './CreativeDirectoryGrants'
import type { HarnessSchedulerSnapshot, HarnessWork } from './runtime/HarnessScheduler'
// @ts-expect-error Reusable local model protocol fixture lives outside the application TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parse the actual official runtime output shape with the reusable local fixture parser.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type FixtureCall = { id: string; function: { name: string; arguments: string } }
type ModelRequest = { body: unknown; tools: { function?: { name: string }; name?: string }[]; userText: string; call(name:string,args:Record<string,unknown>):FixtureCall }
type Scenario = { steps: { match?: string; calls: { name: string; args: Record<string, unknown> }[] }[]; exclusiveMatches?: string[]; selectCalls?: (input: ModelRequest)=>FixtureCall[] | undefined }
function loadHostTools({ tools, call }: ModelRequest, toolNames: string[]) {
  const available = new Set(tools.map(tool => tool.function?.name ?? tool.name))
  if (toolNames.every(name => available.has(name))) return undefined
  const args = { modules: [], toolNames }
  const selected = call('native_load_modules', args)
  selected.function.arguments = JSON.stringify({ input: args })
  return [selected]
}
type ModelTransportDiagnostic = { requestIndex: number; origin: string; startedAt: string; finishedAt?: string; requestBytes: number; statusCode?: number; responseBody?: string; error?: { message: string; cause?: string } }
type ModelFixture = { origin: string; diagnostics?: unknown; transportDiagnostics?: ModelTransportDiagnostic[]; evidence: { requestIndex: number; contextKind: string; startedAt: string; finishedAt: string | null; emittedToolNames: string[] }[]; close(): Promise<void> }
const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose() })
const poll = async (check: () => Promise<boolean>, timeout = 30000) => { const start = Date.now(); while (!await check()) { if (Date.now() - start > timeout) throw new Error('production_harness_poll_timeout'); await new Promise(resolve => setTimeout(resolve, 30)) } }
const evidenceRoot = () => path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ?? path.resolve(process.cwd(), '../../output/creative-harness'))
const nativeDiagnosticsDirectory = (root: string) => path.join(evidenceRoot(), 'production-native', path.basename(root))
const describeError = (error: unknown): { message: string; cause?: string } => {
  const cause = error instanceof Error ? (error as Error & { cause?: unknown }).cause : undefined
  return { message: String(error instanceof Error ? error.message : error).slice(0, 4096), ...(cause ? { cause: String(cause instanceof Error ? cause.message : cause).slice(0, 1024) } : {}) }
}
async function waitNativeOperation(projects: CreativeProjectService, root: string, fixture: ModelFixture, operationId: string, timeout = 90000) {
  try {
    await poll(async () => {
      const operation = await projects.get('operation', operationId), phase = operation?.value.phase
      if (phase === 'completed') return true
      if (['reconciliation_required', 'rejected', 'failed', 'cancelled', 'submission_unknown', 'cancellation_unknown'].includes(String(phase))) throw new Error(`production_harness_operation_terminal:${phase}`)
      return false
    }, timeout)
  } catch (error) {
    const operation = await projects.get('operation', operationId), directory = nativeDiagnosticsDirectory(root), diagnosticFile = path.join(directory, `failure-${operationId}.json`)
    await mkdir(directory, { recursive: true })
    const firstTransportFailure = fixture.transportDiagnostics?.find(item => item.error || item.statusCode !== undefined && item.statusCode >= 400)
    await writeFile(diagnosticFile, JSON.stringify({ status: 'Failed', error: describeError(error), profileDirectory: root, databasePath: path.join(root, 'generation.sqlite'), runtimeDirectory: operation?.projectId ? path.join(root, 'creative', 'runtime', operation.projectId) : null, operation, fixtureOrigin: fixture.origin, fixtureDiagnostics: fixture.diagnostics, firstTransportFailure, transportDiagnostics: fixture.transportDiagnostics, requests: fixture.evidence, automaticResubmission: false }, null, 2))
    throw new Error(`${describeError(error).message}; profile=${root}; diagnostics=${diagnosticFile}; firstModelFailure=${JSON.stringify(firstTransportFailure ?? fixture.diagnostics)}`, { cause: error })
  }
}
async function setup() {
  const parent = path.resolve(process.cwd(), '../../tmp/creative-runtime/production'); await mkdir(parent, { recursive: true })
  const root = await mkdtemp(path.join(parent, 'profile-')), databasePath = path.join(root, 'generation.sqlite'), dataPath = path.join(root, 'data.json')
  const repository = new SqliteGenerationRepository(databasePath); cleanup.push(() => repository.close())
  const data = new VideoToolDataStore(dataPath); await data.read()
  const active = new Set<string>(), projects = new CreativeProjectService(repository, data, async id => active.has(id))
  return { root, repository, databasePath, dataPath, data, active, projects }
}
async function harness(root: string, projects: CreativeProjectService, fixture: ModelFixture) {
  const values = new Map<string, string>()
  const directory = nativeDiagnosticsDirectory(root); await mkdir(directory, { recursive: true })
  const transportDiagnostics: ModelTransportDiagnostic[] = fixture.transportDiagnostics ?? []; fixture.transportDiagnostics = transportDiagnostics
  let persistence = Promise.resolve(); cleanup.push(() => persistence)
  const modelTransport = async ({ body, signal }: { body: Record<string, unknown>; signal: AbortSignal }) => {
    const diagnostic: ModelTransportDiagnostic = { requestIndex: transportDiagnostics.length + 1, origin: fixture.origin, startedAt: new Date().toISOString(), requestBytes: Buffer.byteLength(JSON.stringify(body)) }; transportDiagnostics.push(diagnostic)
    try {
      const response = await fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      diagnostic.statusCode = response.status
      if (!response.ok) diagnostic.responseBody = (await response.clone().text()).slice(0, 4096)
      return response
    } catch (error) { diagnostic.error = describeError(error); throw error }
    finally {
      diagnostic.finishedAt = new Date().toISOString()
      persistence = persistence.then(() => writeFile(path.join(directory, 'transport-diagnostics.json'), JSON.stringify({ profileDirectory: root, fixtureOrigin: fixture.origin, requests: transportDiagnostics }, null, 2)))
      await persistence
    }
  }
  const extensions = new CreativeExtensions({ projects, root: path.join(root, 'extensions'), credentials: { get: async id => values.get(id), set: async (id, value) => { values.set(id, value) }, delete: async id => { values.delete(id) } } })
  const service = new CreativeHarnessService({ projects, directory: path.join(root, 'creative'), extensions, grants: new CreativeDirectoryGrants(projects), animation: {} as AnimationApi, ports: {},
    resolveModel: async settings => {
      requireFixtureAgentModel(settings.modelId)
      return { binding: { providerId: 'local-protocol-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: modelTransport }
    },
    runtimeCheck: async () => ({ installed: true, state:'ready', version:'1.19.5' }),
  })
  cleanup.push(() => service.close()); await service.initialize(); await selectFixtureAgentModel(service); return service
}
async function seedLargeModelContext(projects:CreativeProjectService,created:{projectId:string;sessionId:string}){
  const project=await projects.requireProject(created.projectId),session=await projects.session(created.sessionId),longText='长篇正式创作内容与版本边界。'.repeat(1500)
  await projects.updateProject({operationId:'large-context-brief',projectId:created.projectId,expectedRevision:project.revision,brief:longText})
  const messages=Array.from({length:31},(_,i)=>({id:`large-message-${String(i).padStart(2,'0')}`,role:'user' as const,text:`message-${i}:${longText}`,createdAt:new Date(1000+i).toISOString(),refs:[{kind:'document',id:'large-document-00',revision:1}]}))
  await projects.commit('seed-large-context',{},[
    {kind:'session',id:created.sessionId,projectId:created.projectId,expectedRevision:session.revision,value:{...session.value,messages}},
    ...Array.from({length:29},(_,i)=>({kind:'document' as const,id:`large-document-${String(i).padStart(2,'0')}`,projectId:created.projectId,expectedRevision:0,value:{title:`Document ${i}`,text:longText,sourceSessionId:created.sessionId,contextRevision:7}})),
    ...Array.from({length:14},(_,i)=>({kind:'work' as const,id:`large-work-${String(i).padStart(2,'0')}`,projectId:created.projectId,expectedRevision:0,value:{sessionId:created.sessionId,role:'copy',objective:longText,state:'succeeded',dependsOn:Array.from({length:12},(_,n)=>`dependency-${n}`),targetRefs:Array.from({length:12},(_,n)=>`target-${n}`),deliveries:[{operationId:`delivered-${i}`,state:'completed',targetRefs:[{id:'large-document-00',revision:1}],largeLog:longText}]}})),
    ...Array.from({length:43},(_,i)=>({kind:'link' as const,id:`large-link-${String(i).padStart(2,'0')}`,projectId:created.projectId,expectedRevision:0,value:{objectKind:'library_entry',objectId:`exact-asset-${String(i).padStart(2,'0')}`,relation:'owned',access:'write',revision:i+11}})),
  ],null)
  for(let i=0;i<12;i++){await projects.createSession({operationId:`large-session-${i}`,projectId:created.projectId,title:`Session ${i}`});await projects.createTask({operationId:`large-task-${i}`,projectId:created.projectId,kind:i%2?'chat':'canvas',title:`Task ${i}`})}
  for(let i=0;i<120;i++)await projects.commit(`large-event-${i}`,{},[],null,{projectId:created.projectId,type:'runtime_activity',data:{tool:'project_context',body:`UI_ACTIVITY_MUST_STAY_OUT_OF_MODEL_CONTEXT:${longText}`}})
  return {longText,messages,documentId:'large-document-00',workId:'large-work-00',assetId:'exact-asset-42'}
}
describe('production CreativeProjectService + SqliteGenerationRepository', () => {
  it('keeps large UI activity and full saved content while bounding identity summaries and explicitly paging every collection and long field', async()=>{
    const {projects}=await setup(),created=await projects.createProject({operationId:'large-project',title:'Large scoped project',creationMode:'mixed'}) as {projectId:string;sessionId:string},seed=await seedLargeModelContext(projects,created)
    const ui=await projects.snapshot(created.projectId),context=await projects.contextSnapshot(created.projectId)
    expect(Buffer.byteLength(JSON.stringify(ui.events))).toBeGreaterThan(1000000)
    expect(ui.documents.find(item=>item.id===seed.documentId)!.value.text).toBe(seed.longText)
    expect(ui.sessions.find(item=>item.id===created.sessionId)!.value.messages).toEqual(seed.messages)
    expect(context.events).toEqual([]);expect(JSON.stringify(context)).not.toContain('UI_ACTIVITY_MUST_STAY_OUT_OF_MODEL_CONTEXT')
    expect(Buffer.byteLength(JSON.stringify(context))).toBeLessThan(40000)
    for(const collection of ['projects','sessions','tasks','documents','work','links'] as const){
      const actual:string[]=[];let afterId:string|undefined
      do{const page=await projects.contextPage(created.projectId,{collection,...(afterId?{afterId}:{}),limit:25});expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(7000);actual.push(...page.items.map(item=>item.id));afterId=page.nextAfterId}while(afterId)
      expect(actual).toEqual(ui[collection].map(item=>item.id).sort((a,b)=>a.localeCompare(b)));expect(new Set(actual).size).toBe(actual.length)
    }
    expect(context.contextPages.documents).toMatchObject({hasMore:true,readPageTool:'project_context_page'})
    expect(context.work[0]!.value).toMatchObject({modelSummary:true,deliveryCount:1,abbreviatedFields:expect.arrayContaining(['objective','dependsOn','targetRefs','deliveries'])})
    async function readAll(input:Parameters<CreativeProjectService['contextRead']>[1]){let content='',offset=0;for(;;){const page=await projects.contextRead(created.projectId,{...input,offset,limit:3000});content+=page.text;if(!page.hasMore)return content;offset=page.nextOffset!}}
    expect(await readAll({collection:'projects',objectId:created.projectId,expectedRevision:2})).toBe(seed.longText)
    expect(await readAll({collection:'documents',objectId:seed.documentId,expectedRevision:1})).toBe(seed.longText)
    expect(await readAll({collection:'work',objectId:seed.workId,field:'deliveries',expectedRevision:1})).toBe(JSON.stringify((await projects.get('work',seed.workId))!.value.deliveries))
    const history:{id:string;text:string}[]=[];let beforeId:string|undefined
    do{const page=await projects.contextSessionMessages(created.projectId,{sessionId:created.sessionId,...(beforeId?{beforeId}:{}),limit:10});expect(page.revision).toBe(2);history.unshift(...page.items);beforeId=page.nextBeforeId}while(beforeId)
    expect(history.map(item=>item.id)).toEqual(seed.messages.map(item=>item.id));expect(history.every(item=>item.text.length===512)).toBe(true)
    expect(await readAll({collection:'sessions',objectId:created.sessionId,messageId:seed.messages[0]!.id,expectedRevision:2})).toBe(seed.messages[0]!.text)
    expect(await readAll({collection:'sessions',objectId:created.sessionId,messageId:seed.messages[0]!.id,field:'messageRefs',expectedRevision:2})).toBe(JSON.stringify(seed.messages[0]!.refs))
    const foreign=await projects.createProject({operationId:'large-foreign-project',title:'Foreign',creationMode:'mixed'}) as {projectId:string;sessionId:string}
    await expect(projects.contextRead(foreign.projectId,{collection:'documents',objectId:seed.documentId})).rejects.toThrow('outside')
    await expect(projects.contextRead(foreign.projectId,{collection:'sessions',objectId:created.sessionId,messageId:seed.messages[0]!.id})).rejects.toThrow('outside')
    await expect(projects.contextSessionMessages(foreign.projectId,{sessionId:created.sessionId})).rejects.toThrow('outside')
    await expect(projects.contextRead(created.projectId,{collection:'documents',objectId:seed.documentId,expectedRevision:2})).rejects.toThrow('revision changed')
    await expect(projects.contextRead(created.projectId,{collection:'__proto__' as never,objectId:seed.documentId})).rejects.toThrow('no text reader')
    await expect(projects.contextRead(created.projectId,{collection:'documents',objectId:seed.documentId,field:'sourceSessionId'})).rejects.toThrow('field is unavailable')
    await expect(projects.contextRead(created.projectId,{collection:'sessions',objectId:created.sessionId,messageId:'missing',field:'messageRefs'})).rejects.toThrow('message is unavailable')
    await expect(projects.contextPage(created.projectId,{collection:'links',limit:26})).rejects.toThrow('1–25')
    await expect(projects.contextRead(created.projectId,{collection:'documents',objectId:seed.documentId,offset:-1})).rejects.toThrow('character text page')
  })
  it('keeps foreign parent briefs and identities out of model context while preserving the human project tree', async () => {
    const {projects}=await setup()
    const one=await projects.createProject({operationId:'context-one',title:'Visible project',creationMode:'mixed'}) as {projectId:string}
    const two=await projects.createProject({operationId:'context-two',title:'Foreign secret project',creationMode:'mixed'}) as {projectId:string}
    const foreign=await projects.requireProject(two.projectId)
    await projects.updateProject({operationId:'context-secret',projectId:two.projectId,expectedRevision:foreign.revision,brief:'FOREIGN_BRIEF_MUST_NOT_ENTER_MODEL_CONTEXT'})
    await projects.createTask({operationId:'context-foreign-task',projectId:two.projectId,kind:'chat',title:'Foreign task'})
    const context=await projects.contextSnapshot(one.projectId)
    expect(context.projects.map(project=>project.id)).toEqual([one.projectId])
    expect(JSON.stringify(context)).not.toContain(two.projectId)
    expect(JSON.stringify(context)).not.toContain('FOREIGN_BRIEF_MUST_NOT_ENTER_MODEL_CONTEXT')
    expect((await projects.snapshot()).projects).toHaveLength(2)
  })
  it('bounds snapshot message payloads and pages earlier history without duplicates while retaining project order across reloads', async () => {
    const {projects}=await setup()
    const one=await projects.createProject({operationId:'paged-one',title:'First',creationMode:'mixed'}) as {projectId:string;sessionId:string}
    const two=await projects.createProject({operationId:'paged-two',title:'Second',creationMode:'mixed'}) as {projectId:string}
    const session=await projects.session(one.sessionId),messages=Array.from({length:230},(_,i)=>({id:`msg-${i}`,role:'user' as const,text:`Message ${i}`,createdAt:new Date(1000+i).toISOString()}))
    await projects.commit('long-history',{},[{kind:'session',id:session.id,projectId:one.projectId,expectedRevision:session.revision,value:{...session.value,messages}}],null)
    const snapshot=await projects.snapshot(),visible=snapshot.sessions.find(s=>s.id===one.sessionId)!
    expect(visible.value.messages).toHaveLength(100);expect(visible.value.messageCount).toBe(230)
    const middle=await projects.sessionMessages({sessionId:one.sessionId,beforeId:visible.value.messages[0]!.id,limit:100}),first=await projects.sessionMessages({sessionId:one.sessionId,beforeId:middle.items[0]!.id,limit:100})
    expect(middle.hasMore).toBe(true);expect(first.hasMore).toBe(false);expect([...first.items,...middle.items,...visible.value.messages]).toEqual(messages)
    await expect(projects.sessionMessages({sessionId:one.sessionId,beforeId:'missing'})).rejects.toThrow('cursor')
    const project=await projects.requireProject(two.projectId)
    await projects.updateProject({operationId:'reorder-second',projectId:two.projectId,expectedRevision:project.revision,sortOrder:0,title:'Second renamed'})
    expect((await projects.snapshot()).projects[0]!.id).toBe(two.projectId)
    expect((await projects.requireProject(two.projectId)).value.title).toBe('Second renamed')
  })
  it('restores a primary unknown-outcome gate after a crash between operation persistence and gate persistence without reactivating a human release', async () => {
    const { root, projects } = await setup()
    const parent = await projects.createProject({ operationId: 'gate-crash-project', title: 'Interrupted primary', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    await projects.commit('interrupted-operation', {}, [{ kind: 'operation', id: 'primary-unknown', projectId: parent.projectId, expectedRevision: 0, value: { phase: 'reconciliation_required', inputId: 'original-input', sessionId: parent.sessionId, runtimeSessionId: 'original-runtime' } }], null)
    const service = await harness(root, projects, { origin: 'http://127.0.0.1:1', evidence: [], close: async () => {} })
    const gates = await service.gates.list(parent.projectId)
    expect(gates).toHaveLength(1)
    expect(gates[0]!.value.unknownEffects[0]!.operationId).toBe('primary-unknown')
    await service.gates.releaseFromHuman({ operationId: 'human-verified-original', projectId: parent.projectId, gateId: gates[0]!.id, expectedRevision: gates[0]!.revision, reason: 'Original submission checked; explicit new work may continue.' })
    await service.initialize()
    expect(await service.gates.list(parent.projectId)).toHaveLength(0)
    expect((await projects.get('operation', 'primary-unknown'))!.value.phase).toBe('reconciliation_required')
  })
  it('recovers the durable Canvas/Chat creation saga, retains legacy identities, moves ownership with CAS and respects active work/manual leases', async () => {
    const { repository, data, projects, active } = await setup()
    await data.transact(value => { const grouped = createVideoFolder(value, 'Legacy folder'); return createWorkspaceItem(grouped.data, { kind: 'canvas', title: 'Legacy Canvas', folderId: grouped.folder.id }).data })
    const before = await data.read(), legacy = before.workspaceItems.at(-1)!, originalFolders = before.folders
    const one = await projects.createProject({ operationId: 'project-one', title: '项目一', creationMode: 'mixed' }) as { projectId: string; workspaceId: string; sessionId: string }
    const two = await projects.createProject({ operationId: 'project-two', title: '项目二', creationMode: 'chat' }) as { projectId: string }
    expect(new Set([one.projectId, one.workspaceId, one.sessionId, legacy.id, legacy.folderId])).toHaveLength(5)
    const failing = new CreativeProjectService({ workbench: async request => { if (request.type === 'creativeCommit' && 'operationId' in request.input && request.input.operationId === 'saga-task') throw new Error('fixture stop between JSON write and final SQLite commit'); return repository.workbench(request as never) } } as WorkbenchStorePort, data)
    await expect(failing.createTask({ operationId: 'saga-task', projectId: one.projectId, kind: 'canvas', title: 'Recovered Canvas' })).rejects.toThrow('between JSON')
    expect((await projects.list('task', one.projectId))[0]!.value.phase).toBe('prepared')
    const identitiesBefore = (await data.read()).workspaceItems.map(item => item.id)
    await projects.recoverPreparedTasks(); await projects.recoverPreparedTasks()
    expect((await data.read()).workspaceItems.map(item => item.id)).toEqual(identitiesBefore)
    expect((await projects.snapshot(one.projectId)).tasks).toHaveLength(1)
    const chat = await projects.createTask({ operationId: 'chat-task', projectId: one.projectId, kind: 'chat', title: 'Native Chat' }) as { workspaceItemId: string; taskId: string }
    expect((await data.read()).workspaceItems.find(item => item.id === chat.workspaceItemId)!.kind).toBe('chat')
    expect((await data.read()).workspaceItems.filter(item => item.kind === 'canvas')).toHaveLength(2)
    await projects.moveTask({ operationId: 'adopt-legacy', workspaceItemId: legacy.id, projectId: one.projectId, expectedRevision: 0 })
    const owned = (await projects.list('task')).find(task => task.value.workspaceItemId === legacy.id)!
    active.add(legacy.id); await expect(projects.moveTask({ operationId: 'active-move', workspaceItemId: legacy.id, projectId: two.projectId, expectedRevision: owned.revision })).rejects.toThrow('active generation'); active.delete(legacy.id)
    await projects.commit('manual-lease', {}, [{ kind: 'lease', id: 'manual-legacy', projectId: one.projectId, expectedRevision: 0, value: { active: true, targetId: legacy.id } }], null)
    await expect(projects.moveTask({ operationId: 'leased-move', workspaceItemId: legacy.id, projectId: two.projectId, expectedRevision: owned.revision })).rejects.toThrow('manual takeover')
    await projects.commit('manual-release', {}, [{ kind: 'lease', id: 'manual-legacy', projectId: one.projectId, expectedRevision: 1, value: { active: false, targetId: legacy.id } }], null)
    await projects.moveTask({ operationId: 'move-legacy', workspaceItemId: legacy.id, projectId: two.projectId, expectedRevision: owned.revision })
    await expect(projects.moveTask({ operationId: 'stale-move', workspaceItemId: legacy.id, projectId: one.projectId, expectedRevision: owned.revision })).rejects.toThrow('changed')
    expect((await data.read()).workspaceItems.find(item => item.id === legacy.id)).toEqual(legacy)
    expect((await data.read()).folders).toEqual(originalFolders)
    await expect(projects.assertTask(one.projectId, legacy.id)).rejects.toThrow('outside'); await projects.assertTask(two.projectId, legacy.id)
  })
  it('stores project-local directory grants and rejects cross-project, traversal, absolute and revoked access', async () => {
    const { projects, root } = await setup()
    const one = await projects.createProject({ operationId: 'grant-project-one', title: 'Project One', creationMode: 'mixed' }) as { projectId: string }
    const two = await projects.createProject({ operationId: 'grant-project-two', title: 'Project Two', creationMode: 'mixed' }) as { projectId: string }
    const directory = path.join(root, 'originals'); await mkdir(directory); await writeFile(path.join(directory, 'product.txt'), 'Local original'); await writeFile(path.join(root, 'outside.txt'), 'Outside the grant')
    const grants = new CreativeDirectoryGrants(projects), grant = await grants.grant({ operationId: 'directory-grant', projectId: one.projectId, directory }) as { grantId: string }
    expect(await grants.resolve(one.projectId, grant.grantId, 'product.txt')).toBe(path.join(directory, 'product.txt'))
    expect((await grants.entries({ projectId: one.projectId, grantId: grant.grantId })).entries.map(entry => entry.name)).toEqual(['product.txt'])
    await expect(grants.resolve(two.projectId, grant.grantId, 'product.txt')).rejects.toThrow('unavailable')
    await expect(grants.resolve(one.projectId, grant.grantId, '../outside.txt')).rejects.toThrow('outside')
    await expect(grants.resolve(one.projectId, grant.grantId, path.join(directory, 'product.txt'))).rejects.toThrow('relative paths')
    await grants.revoke({ operationId: 'revoke-directory', projectId: one.projectId, grantId: grant.grantId, expectedRevision: 1 })
    await expect(grants.resolve(one.projectId, grant.grantId, 'product.txt')).rejects.toThrow('unavailable')
  })
})
describe('production Main Harness service + embedded agent + local model fixture', () => {
  it('gives an existing runtime fresh Main reconciliation authority after human release while preserving the historical unknown tool outcome', async () => {
    const { root, projects } = await setup(), created = await projects.createProject({ operationId: 'native-reconciliation-project', title: 'Human reconciliation context', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    let pending: { id: string; name: string } | undefined, stage: 'initial' | 'initial_done' | 'context' | 'save' | 'done' = 'initial', originalOperationId = '', oldUnknownObserved = false, freshPromptObserved = false, freshContextObserved = false
    const emittedTools: string[] = [], scenario: Scenario = { steps: [], selectCalls: request => {
      const load = loadHostTools(request, ['project_document'])
      if (load) return load
      const { body, call } = request
      const messages = (body as { messages?: { role: string; content: string | { text?: string }[] }[] }).messages ?? [], latest = [...messages].reverse().find(message => message.role === 'user')?.content
      const prompt = typeof latest === 'string' ? latest : (latest ?? []).map(part => part.text ?? '').join('\n'), continuing = prompt.includes('CONTINUE_AFTER_HUMAN_RECONCILIATION')
      if (continuing && !freshPromptObserved) {
        const line = prompt.split('\n').find(line => line.startsWith('{"fullManifest":'))
        expect(line).toBeDefined()
        const envelope = (JSON.parse(line!) as { context: NativeContextEnvelopeV2 }).context
        expect(envelope).toMatchObject({ version: 2, phase: 'dispatch', authority: 'Main', identity: { projectId: created.projectId, sessionId: created.sessionId, turnId: 'native-after-human-reconciliation' }, admission: { source: { inputOperationId: 'native-after-human-reconciliation' } } })
        expect(envelope.dispatch).toBeDefined()
        const state = envelope.dispatch!.reconciliation
        expect(state).toMatchObject({ automaticWritesBlocked: false, gates: { omittedCount: 0 }, humanReleasedOperationIds: { items: expect.arrayContaining([originalOperationId]), omittedCount: 0 } })
        expect(state.gates.items.filter(gate => gate.active)).toHaveLength(0)
        freshPromptObserved = true; stage = 'context'
      }
      if (pending) {
        const receipt = (creativeScenarioReplies(body) as Map<string, Record<string, unknown>>).get(pending.id)
        expect(receipt).toBeDefined()
        if (stage === 'initial') { expect(receipt).toMatchObject({code:'tool_outcome_unknown',effect:'unknown',recovery:'inspect_original'}); oldUnknownObserved = true; stage = 'initial_done' }
        else if (stage === 'context') { expect(receipt).toMatchObject({ state: 'read', reconciliation: { automaticWritesBlocked: false, activeGateCount: 0, humanReleasedOperationIds: expect.arrayContaining([originalOperationId]) } }); freshContextObserved = true; stage = 'save' }
        else if (stage === 'save') { expect(receipt).toMatchObject({ state: 'completed' }); stage = 'done' }
        pending = undefined
      }
      if (stage === 'initial_done' || stage === 'done') return []
      const name = stage === 'context' ? 'project_context' : 'project_document', args = stage === 'context' ? {} : { title: stage === 'initial' ? 'Original uncertain document' : 'New permitted document', expectedRevision: 0, text: stage === 'initial' ? 'Original native save exists; do not replay it.' : 'A fresh permitted edit after explicit human reconciliation.' }
      const selected = call(name, args); pending = { id: selected.id, name }; emittedTools.push(name); return [selected]
    } }
    const fixture = await startCreativeHarnessFixture({ scenario, delayMs: 20, outputDirectory: path.join(nativeDiagnosticsDirectory(root), 'model-fixture') }) as ModelFixture; cleanup.push(() => fixture.close())
    const service = await harness(root, projects, fixture), commit = projects.commit.bind(projects); let loseAcknowledgement = true
    projects.commit = async (...args) => { const result = await commit(...args); if (loseAcknowledgement && args[4]?.type === 'document_saved') { loseAcknowledgement = false; throw new Error('lost durable acknowledgement after native document commit') } return result }
    await service.request({ type: 'send', operationId: 'native-original-uncertain-input', sessionId: created.sessionId, text: 'Create the original document once.' })
    await poll(async () => ['completed', 'reconciliation_required'].includes(String((await projects.get('operation', 'native-original-uncertain-input'))?.value.phase)), 90000)
    expect(oldUnknownObserved).toBe(true)
    const [gate] = await service.gates.list(created.projectId); expect(gate).toBeDefined()
    originalOperationId = gate!.value.unknownEffects.find(effect => effect.tool === 'project_document')!.operationId
    const original = await projects.get('operation', originalOperationId); expect(original?.value.phase).toBe('reconciliation_required')
    await service.request({ type: 'resolveEffectGate', operationId: 'native-human-reconciliation', projectId: created.projectId, gateId: gate!.id, expectedRevision: gate!.revision, reason: 'Inspected the saved original; permit only future edits.' })
    await service.request({ type: 'send', operationId: 'native-after-human-reconciliation', sessionId: created.sessionId, text: 'CONTINUE_AFTER_HUMAN_RECONCILIATION: read current state and create a new document.' })
    await waitNativeOperation(projects, root, fixture, 'native-after-human-reconciliation')
    expect(stage).toBe('done'); expect(freshPromptObserved).toBe(true); expect(freshContextObserved).toBe(true)
    expect(await projects.get('operation', originalOperationId)).toEqual(original)
    expect(await service.gates.list(created.projectId)).toEqual([])
    expect((await projects.list('document', created.projectId)).map(record => record.value.title).sort()).toEqual(['New permitted document', 'Original uncertain document'])
    expect(emittedTools).toEqual(['project_document', 'project_context', 'project_document'])
    const out = evidenceRoot(); await mkdir(out, { recursive: true }); await writeFile(path.join(out, 'reconciliation-context-native-proof.json'), JSON.stringify({ status: 'Passed', originalOperationId, originalOutcomePreserved: true, oldUnknownObserved, freshPromptObserved, freshContextObserved, emittedTools, noOriginalReplay: true, requests: fixture.evidence, scope: 'embedded agent + production Main/SQLite + local deterministic model protocol fixture. Durable native document acknowledgement deliberately lost. No Electron UI or paid provider.' }, null, 2))
  }, 150000)
  it('keeps harness_work structured and bounded for legal completed multi-work history while preserving the polling identity/state/delivery contract',async()=>{
    const {root,projects}=await setup(),created=await projects.createProject({operationId:'native-large-work-project',title:'Large work polling',creationMode:'mixed'}) as {projectId:string;sessionId:string},objective='完整创作目标与验收说明。'.repeat(1500)
    const works:HarnessWork[]=Array.from({length:27},(_,i)=>({id:`historical-work-${String(i).padStart(2,'0')}`,projectId:created.projectId,sessionId:created.sessionId,role:'copy',objective,dependsOn:[],targetRefs:[`historical-document-${i}`],readVersions:{[`historical-document-${i}`]:1},state:'succeeded',attempt:1,runtimeSessionId:`historical-native-${i}`,inputId:`historical-input-${i}`,deliveries:[{operationId:`historical-delivery-${i}`,state:'committed',targetRefs:[{kind:'document',id:`historical-document-${i}`,revision:1}],result:{documentId:`historical-document-${i}`,revision:1}}]}))
    const saved:HarnessSchedulerSnapshot={projectId:created.projectId,revision:1,paused:false,works,takenOverTargets:works.map(work=>work.targetRefs[0]!),maxAgents:2,mediaConcurrency:2,budgets:{media:{limit:20,reservations:[],completed:Array.from({length:20},(_,i)=>`historical-generation-${i}`)},render:{limit:10,reservations:[],completed:[]}}}
    await projects.commit('seed-native-large-work',{},[{kind:'operation',id:`scheduler-${created.projectId}`,projectId:created.projectId,expectedRevision:0,value:{snapshot:saved}},...works.map(work=>({kind:'work' as const,id:work.id,projectId:created.projectId,expectedRevision:0,value:{...work}})),...works.map((work,i)=>({kind:'document' as const,id:`historical-document-${i}`,projectId:created.projectId,expectedRevision:0,value:{title:`Historical delivery ${i}`,text:objective,sourceWorkItemId:work.id,sourceSessionId:created.sessionId}}))],null)
    const returnedIds:string[]=[],tools:{name:string;bytes:number}[]=[];let pending:{id:string;name:string}|undefined,observed:Record<string,unknown>|undefined,cursor:string|undefined,schedulerRevision=0,workRevision=0,stage:'page'|'poll'|'objective'|'deliveries'|'scheduler'|'done'='page'
    const selectedIds=works.slice(-2).map(work=>work.id)
    const scenario:Scenario={steps:[],selectCalls:request=>{
      const load = loadHostTools(request, ['harness_work', 'project_context_read'])
      if (load) return load
      const { body, call } = request
      if(pending){
        observed=(creativeScenarioReplies(body) as Map<string,Record<string,unknown>>).get(pending.id);expect(observed?.state).toBe('read');const bytes=Buffer.byteLength(JSON.stringify(observed));tools.push({name:pending.name,bytes});expect(bytes).toBeLessThan(40000)
        if(pending.name==='harness_work'){
          const snapshot=observed!.snapshot as {revision:number;works:{id:string;state:string;revision:number;deliveries:{operationId:string;targetRefs:{id:string;revision:number}[]}[];abbreviatedFields:string[]}[];workPage:{hasMore:boolean;nextAfterId?:string;total:number};budgets:unknown;schedulerObjectId:string}
          expect(snapshot.works.length).toBeGreaterThan(0);expect(snapshot.works.every(work=>work.state==='succeeded'&&work.deliveries.length>0&&work.deliveries[0]!.targetRefs.length>0)).toBe(true);schedulerRevision=snapshot.revision
          if(stage==='page'){returnedIds.push(...snapshot.works.map(work=>work.id));cursor=snapshot.workPage.nextAfterId;expect(snapshot.workPage.total).toBe(27);if(!snapshot.workPage.hasMore)stage='poll'}
          else{expect(snapshot.works.map(work=>work.id)).toEqual(selectedIds);expect(snapshot.works[1]!.deliveries[0]!.targetRefs[0]).toMatchObject({id:'historical-document-26',revision:1});expect(snapshot.works[0]!.abbreviatedFields).toEqual(expect.arrayContaining(['objective','deliveries','readVersions']));workRevision=snapshot.works[0]!.revision;stage='objective'}
        }else{
          const result=observed!.result as Awaited<ReturnType<CreativeProjectService['contextRead']>>
          if(stage==='objective'){expect(result.text).toBe(objective.slice(0,4000));expect(result.hasMore).toBe(true);stage='deliveries'}
          else if(stage==='deliveries'){expect(JSON.parse(result.text)).toEqual(works[25]!.deliveries);expect(result.contentType).toBe('application/json');stage='scheduler'}
          else{expect(JSON.parse(result.text)).toEqual(saved.budgets);expect(result.revision).toBe(schedulerRevision);stage='done'}
        }
        pending=undefined
      }
      if(stage==='done')return[]
      const name=stage==='page'||stage==='poll'?'harness_work':'project_context_read',args:Record<string,unknown>=stage==='page'?{...(cursor?{afterId:cursor}:{})}:stage==='poll'?{workIds:selectedIds}:stage==='scheduler'?{collection:'scheduler',objectId:`scheduler-${created.projectId}`,field:'budgets',expectedRevision:schedulerRevision,limit:8000}:{collection:'work',objectId:selectedIds[0],field:stage==='objective'?'objective':'deliveries',expectedRevision:workRevision,limit:stage==='objective'?4000:8000}
      const selected=call(name,args);pending={id:selected.id,name};return[selected]
    }}
    const fixture=await startCreativeHarnessFixture({scenario,delayMs:20,outputDirectory:path.join(nativeDiagnosticsDirectory(root),'model-fixture')}) as ModelFixture;cleanup.push(()=>fixture.close());const service=await harness(root,projects,fixture)
    await service.request({type:'send',operationId:'native-large-work-request',sessionId:created.sessionId,text:'Read the existing worker state through harness_work.'})
    await waitNativeOperation(projects,root,fixture,'native-large-work-request')
    expect(stage).toBe('done');expect(returnedIds).toEqual(works.map(work=>work.id));expect(new Set(returnedIds).size).toBe(27)
    const ui=await projects.snapshot(created.projectId);expect(ui.work.every(work=>work.value.objective===objective)).toBe(true);expect(ui.work.find(work=>work.id===selectedIds[0])!.value.deliveries).toEqual(works[25]!.deliveries)
    const foreign=await projects.createProject({operationId:'foreign-scheduler-project',title:'Foreign scheduler scope',creationMode:'mixed'}) as {projectId:string}
    await expect(projects.contextRead(foreign.projectId,{collection:'scheduler',objectId:`scheduler-${created.projectId}`,field:'budgets'})).rejects.toThrow('outside')
    await expect(projects.contextRead(created.projectId,{collection:'scheduler',objectId:'native-large-work-request',field:'budgets'})).rejects.toThrow('scheduler context is unavailable')
    await expect(projects.contextRead(created.projectId,{collection:'scheduler',objectId:`scheduler-${created.projectId}`,field:'works'})).rejects.toThrow('field is unavailable')
    const out=evidenceRoot();await mkdir(out,{recursive:true});await writeFile(path.join(out,'harness-work-large-history-proof.json'),JSON.stringify({status:'Passed',sourceBytes:Buffer.byteLength(JSON.stringify(saved)),legalWorkCount:works.length,objectiveCharacters:objective.length,allWorkIdsRead:returnedIds,specificPollIds:selectedIds,deliveryReferencesPreserved:true,fullObjectiveAndDeliveryAndSchedulerRead:true,uiWorkContentUnchanged:true,modelTools:tools,fixtureDiagnostics:fixture.diagnostics,transportDiagnostics:fixture.transportDiagnostics,scope:'Actual embedded agent + production Main/SQLite + local model protocol fixture; restored legally bounded completed work objectives and standard document receipts. No Electron or paid supplier.'},null,2))
  },150000)
  it('returns intact bounded project context to the real native model loop after megabytes of UI activity and reads exact identities and long saved text through Main pages',async()=>{
    const {root,projects}=await setup(),created=await projects.createProject({operationId:'native-large-project',title:'Native context without truncation',creationMode:'mixed'}) as {projectId:string;sessionId:string},seed=await seedLargeModelContext(projects,created)
    const seen:{tool:string;bytes:number;state:unknown}[]=[],linkIds:string[]=[];let pending:{id:string;name:string}|undefined,contextRead=false,docText='',nextOffset=0,linkCursor:string|undefined,messageRevision=0,messagePageRead=false,stage:'context'|'links'|'text'|'history'|'message'|'deliver'|'done'='context'
    const scenario:Scenario={steps:[],selectCalls:request=>{
      const load = loadHostTools(request, ['project_context_page', 'project_context_read', 'project_session_messages', 'project_document'])
      if (load) return load
      const { body, call } = request
      if(pending){const replies=creativeScenarioReplies(body) as Map<string,Record<string,unknown>>,receipt=replies.get(pending.id);if(!receipt)throw new Error(`native_context_missing_receipt:${pending.name}`);seen.push({tool:pending.name,bytes:Buffer.byteLength(JSON.stringify(receipt)),state:receipt.state});expect(receipt.state).toBe('read')
        if(pending.name==='project_context'){const snapshot=receipt.snapshot as Awaited<ReturnType<CreativeProjectService['contextSnapshot']>>;expect(snapshot.events).toEqual([]);expect(snapshot.modelSummary).toBe(true);expect(JSON.stringify(receipt)).not.toContain('bytes truncated');expect(Buffer.byteLength(JSON.stringify(receipt))).toBeLessThan(40000);linkIds.push(...snapshot.links.map(link=>String(link.value.objectId)));linkCursor=(snapshot.contextPages.links as {nextAfterId?:string}).nextAfterId;stage=linkCursor?'links':'text';contextRead=true}
        else if(pending.name==='project_context_page'){const result=receipt.result as Awaited<ReturnType<CreativeProjectService['contextPage']>>;linkIds.push(...result.items.map(link=>String(link.value.objectId)));linkCursor=result.nextAfterId;stage=linkCursor?'links':'text'}
        else if(pending.name==='project_session_messages'){const result=receipt.result as Awaited<ReturnType<CreativeProjectService['contextSessionMessages']>>;expect(result.items[0]).toMatchObject({id:seed.messages[0]!.id,hasMoreText:true,totalChars:seed.messages[0]!.text.length});messageRevision=result.revision;stage='message'}
        else if(pending.name==='project_context_read'){const result=receipt.result as Awaited<ReturnType<CreativeProjectService['contextRead']>>;if(result.collection==='sessions'){expect(result.text).toBe(seed.messages[0]!.text.slice(512,912));expect(result.hasMore).toBe(true);messagePageRead=true;stage='deliver'}else{docText+=result.text;nextOffset=result.nextOffset??0;if(!result.hasMore)stage='history'}}
        pending=undefined
      }
      if(stage==='done')return []
      let name:string,args:Record<string,unknown>
      if(stage==='context'){name='project_context';args={}}
      else if(stage==='links'){name='project_context_page';args={collection:'links',afterId:linkCursor,limit:25}}
      else if(stage==='text'){name='project_context_read';args={collection:'documents',objectId:seed.documentId,expectedRevision:1,offset:nextOffset,limit:8000}}
      else if(stage==='history'){name='project_session_messages';args={targetSessionId:created.sessionId,beforeId:seed.messages[1]!.id,limit:1}}
      else if(stage==='message'){name='project_context_read';args={collection:'sessions',objectId:created.sessionId,messageId:seed.messages[0]!.id,expectedRevision:messageRevision,offset:512,limit:400}}
      else{expect(linkIds).toContain(seed.assetId);expect(docText).toBe(seed.longText);name='project_document';args={title:'Native context identity proof',expectedRevision:0,text:`Read exact project asset ${seed.assetId}, saved document ${seed.documentId} revision 1, and ${docText.length} original characters through production Main.`};stage='done'}
      const selected=call(name,args);if(name!=='project_document')pending={id:selected.id,name};return[selected]
    }}
    const fixture=await startCreativeHarnessFixture({scenario,delayMs:20,outputDirectory:path.join(nativeDiagnosticsDirectory(root),'model-fixture')}) as ModelFixture;cleanup.push(()=>fixture.close());const service=await harness(root,projects,fixture)
    await service.request({type:'send',operationId:'native-large-context-request',sessionId:created.sessionId,text:'Read the bounded context and all explicit pages, then save the verified exact identities.'})
    await waitNativeOperation(projects,root,fixture,'native-large-context-request')
    expect(contextRead).toBe(true);expect(stage).toBe('done');expect(new Set(linkIds).size).toBe(43);expect(linkIds).toContain(seed.assetId);expect(docText).toBe(seed.longText);expect(messagePageRead).toBe(true)
    const delivered=(await projects.list('document',created.projectId)).find(document=>document.value.title==='Native context identity proof');expect(delivered?.value.text).toContain(seed.assetId)
    const ui=await projects.snapshot(created.projectId);expect(Buffer.byteLength(JSON.stringify(ui.events))).toBeGreaterThan(1000000)
    const out=evidenceRoot();await mkdir(out,{recursive:true});await writeFile(path.join(out,'model-context-native-large-event-proof.json'),JSON.stringify({status:'Passed',evidenceBoundary:'Actual production Main Harness/SQLite + embedded agent runtime/SDK 1.19.5 + local model protocol fixture. No Electron UI or paid model/media provider.',projectId:created.projectId,uiEventBytes:Buffer.byteLength(JSON.stringify(ui.events)),modelTools:seen,exactAssetIdentitiesRead:linkIds,fullDocumentCharactersRead:docText.length,nativeSessionMessagePageRead:messagePageRead,savedDelivery:delivered,requests:fixture.evidence,fixtureDiagnostics:fixture.diagnostics,transportDiagnostics:fixture.transportDiagnostics},null,2))
  },150000)
  it('runs two independently scoped workers concurrently, saves actual editable documents, protects human changes, and resumes after SQLite/runtime reconstruction without new model submission', async () => {
    const { root, repository, databasePath, dataPath, projects } = await setup()
    const scenario: Scenario = { steps: [], selectCalls: request => loadHostTools(request,
      /Role:\s*(copy|assets)|FIXTURE_(MANUAL_LOCK|STALE_DOCUMENT)/u.test(request.userText) ? ['project_document'] : ['harness_delegate'],
    ) }, fixture = await startCreativeHarnessFixture({ scenario, delayMs: 120, outputDirectory: path.join(nativeDiagnosticsDirectory(root), 'model-fixture') }) as ModelFixture; cleanup.push(() => fixture.close())
    const service = await harness(root, projects, fixture)
    const created = (await service.request({ type: 'createProject', operationId: 'native-project', title: '产品创作完整本地案例', creationMode: 'mixed' })).result as { projectId: string; workspaceId: string; sessionId: string }
    const second = (await service.request({ type: 'createSession', operationId: 'native-second-session', projectId: created.projectId, title: '独立主会话' })).result as { sessionId: string }
    const input = { type: 'send' as const, operationId: 'native-request', sessionId: created.sessionId, text: '为产品制作创意文案和素材整理，请两个工作 Agent 分别交付真实可编辑的文档。' }
    await service.request(input)
    await poll(async () => { const snapshot = await projects.snapshot(created.projectId); return snapshot.documents.length === 2 && snapshot.work.length === 2 && snapshot.work.every(work => work.value.state === 'succeeded') && (await projects.get('operation', input.operationId))?.value.phase === 'completed' }, 90000)
    const delivered = await projects.snapshot(created.projectId), [workOne, workTwo] = delivered.work
    expect(new Set(delivered.work.map(work => work.value.runtimeSessionId)).size).toBe(2)
    expect(new Set([created.projectId, created.workspaceId, created.sessionId, second.sessionId, ...delivered.work.map(work => work.id), ...delivered.work.map(work => work.value.runtimeSessionId)]).size).toBe(8)
    expect(Date.parse(String(workOne!.value.startedAt))).toBeLessThan(Date.parse(String(workTwo!.value.finishedAt)))
    expect(Date.parse(String(workTwo!.value.startedAt))).toBeLessThan(Date.parse(String(workOne!.value.finishedAt)))
    for (const role of ['copy', 'assets']) expect(fixture.evidence.some(record => record.contextKind === role && record.emittedToolNames.includes('project_document'))).toBe(true)
    const workerRequests = fixture.evidence.filter(record => ['copy', 'assets'].includes(record.contextKind)), overlaps = workerRequests.some(a => workerRequests.some(b => a.contextKind !== b.contextKind && Date.parse(a.startedAt) < Date.parse(b.finishedAt!) && Date.parse(b.startedAt) < Date.parse(a.finishedAt!)))
    expect(overlaps).toBe(true)
    expect(delivered.documents.every(document => document.revision === 1 && String(document.value.text).length > 30 && document.value.sourceWorkItemId)).toBe(true)
    const document = delivered.documents[0]!
    await service.request({ type: 'control', operationId: 'takeover-document', projectId: created.projectId, targetId: document.id, action: 'takeover' })
    await projects.commit('human-document-edit', {}, [{ kind: 'document', id: document.id, projectId: created.projectId, expectedRevision: 1, value: { ...document.value, text: 'HUMAN_EDIT_PRESERVED：用户修改后的真实创作内容。' } }], null)
    scenario.steps.push({ match: 'FIXTURE_MANUAL_LOCK', calls: [{ name: 'project_document', args: { documentId: document.id, expectedRevision: 2, title: 'Should be blocked', text: 'UNAUTHORIZED_OVERWRITE' } }] }, { match: 'FIXTURE_STALE_DOCUMENT', calls: [{ name: 'project_document', args: { documentId: document.id, expectedRevision: 1, title: 'Should conflict', text: 'STALE_OVERWRITE' } }] }); scenario.exclusiveMatches = ['FIXTURE_MANUAL_LOCK', 'FIXTURE_STALE_DOCUMENT']
    await service.request({ type: 'send', operationId: 'locked-write-request', sessionId: second.sessionId, text: 'FIXTURE_MANUAL_LOCK' })
    await poll(async () => (await projects.get('operation', 'locked-write-request'))?.value.phase === 'completed')
    expect((await projects.get('document', document.id))!.revision).toBe(2)
    await service.request({ type: 'control', operationId: 'release-document', projectId: created.projectId, targetId: document.id, action: 'release' })
    await service.request({ type: 'send', operationId: 'stale-write-request', sessionId: second.sessionId, text: 'FIXTURE_STALE_DOCUMENT' })
    await poll(async () => (await projects.get('operation', 'stale-write-request'))?.value.phase === 'completed')
    expect((await projects.get('document', document.id))!.value.text).toContain('HUMAN_EDIT_PRESERVED')
    const beforeRestart = fixture.evidence.length
    await service.close(); await repository.close()
    const reopenedRepository = new SqliteGenerationRepository(databasePath); cleanup.push(() => reopenedRepository.close())
    const reopenedProjects = new CreativeProjectService(reopenedRepository, new VideoToolDataStore(dataPath)), reopened = await harness(root, reopenedProjects, fixture)
    await reopened.request({ type: 'control', operationId: 'explicit-restart-resume', projectId: created.projectId, action: 'resume' })
    await reopened.request(input)
    await new Promise(resolve => setTimeout(resolve, 250))
    expect(fixture.evidence).toHaveLength(beforeRestart)
    const recovered = await reopenedProjects.snapshot(created.projectId)
    expect(recovered.documents).toHaveLength(2); expect(recovered.work).toHaveLength(2); expect(recovered.work.every(work => work.value.state === 'succeeded')).toBe(true)
    expect(recovered.documents.find(item => item.id === document.id)!.value.text).toContain('HUMAN_EDIT_PRESERVED')
    const out = evidenceRoot(); await mkdir(out, { recursive: true })
    await writeFile(path.join(out, 'production-harness-proof.json'), JSON.stringify({ evidenceBoundary: 'Actual production Main services and SQLite + embedded agent runtime/SDK + local protocol model fixture. No Electron UI or paid provider.', projectId: created.projectId, workspaceId: created.workspaceId, primarySessions: [created.sessionId, second.sessionId], workers: recovered.work, documents: recovered.documents, simultaneousWorkerRequests: overlaps, humanEditPreserved: true, lockedAndStaleWritesRejected: true, modelRequestsBeforeRestart: beforeRestart, modelRequestsAfterResumeAndInputReplay: fixture.evidence.length, requests: fixture.evidence, fixtureDiagnostics: fixture.diagnostics, transportDiagnostics: fixture.transportDiagnostics }, null, 2))
  }, 150000)
})

function requireFixtureAgentModel(modelConfigId: string): void {
  if (modelConfigId !== 'fixture-agent') throw new Error('Select the explicit local fixture Agent model configuration.')
}

async function selectFixtureAgentModel(service: CreativeHarnessService): Promise<void> {
  const current = await service.settings()
  if (current.settings.modelId === 'fixture-agent') return
  if (current.settings.modelId) throw new Error('Unexpected persisted fixture Agent model configuration.')
  await service.request({
    type: 'saveSettings', operationId: 'fixture-agent-model-selection', expectedRevision: current.revision,
    settings: { ...current.settings, modelId: 'fixture-agent' },
  })
  const selected = await service.settings()
  expect(selected.settings).toMatchObject({ modelId: 'fixture-agent', reviewPolicy: current.settings.reviewPolicy })
  expect(selected.revision).toBe(current.revision + 1)
}

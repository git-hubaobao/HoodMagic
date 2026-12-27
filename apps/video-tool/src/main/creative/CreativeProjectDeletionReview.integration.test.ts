/** Actual Main/SQLite race checks. Local observation context; no model or provider calls. */
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolApproval } from '../../shared/creative/contracts'
import type { CreativeProjectDeletionRequest } from '../../shared/creative/projectDeletion'
import type { CreativeToolScope } from '../../shared/creative/tools'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeConversationProjection } from './CreativeConversationProjection'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { createCreativeProjectAdmissionBarrier } from './CreativeProjectAdmissionBarrier'
import { CreativeProjectDeletionService } from './CreativeProjectDeletionService'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeToolApprovals } from './CreativeToolApprovals'
import { creativeFingerprint } from './CreativeStore'
import { HarnessScheduler, type HarnessSchedulerSnapshot } from './runtime/HarnessScheduler'
import { CreativeDeliveryVerifier } from './tools/CreativeDeliveryVerifier'
import type { CreativeRuntimeAdapter, RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
const wait = async (condition: () => Promise<boolean> | boolean) => {
  for (let n = 0; n < 200; n++) { if (await condition()) return; await new Promise(resolve => setTimeout(resolve, 5)) }
  throw new Error('deletion_review_fixture_timeout')
}
const latch = () => { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve }); return { promise, release } }
type Outcome = { receipt?: RuntimeToolReceipt; error?: unknown }
const observe = (promise: Promise<RuntimeToolReceipt>): Promise<Outcome> => promise.then(receipt => ({ receipt }), error => ({ error }))
type NativeTaskRequest = { scope: CreativeToolScope; operationId: string; kind: 'canvas' | 'chat'; title: string }

async function fixture() {
  const parent = path.resolve('../../tmp/creative-assistant-feedback-2026-11-10/deletion-review-tests')
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, 'profile-')), databasePath = path.join(directory, 'generation.sqlite')
  const repo = new SqliteGenerationRepository(databasePath); cleanup.push(() => repo.close())
  const data = new VideoToolDataStore(path.join(directory, 'data.json')); await data.read()
  const projects = new CreativeProjectService(repo, data)
  const created = await projects.createProject({ operationId: 'parent', title: 'Reviewed deletion', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const chat = await projects.createTask({ operationId: 'retain-chat', projectId: created.projectId, sessionId: created.sessionId, kind: 'chat', title: 'Human Chat original' }) as { taskId: string; workspaceItemId: string }
  const canvas = await projects.createTask({ operationId: 'retain-canvas', projectId: created.projectId, sessionId: created.sessionId, kind: 'canvas', title: 'Human Canvas original' }) as { taskId: string; workspaceItemId: string }
  const nativeText = await repo.workbench({ type: 'chatTextWrite', input: { operationId: 'human-text', workspaceItemId: chat.workspaceItemId, messageId: 'human-message', expectedRevision: 0, role: 'assistant', text: 'Human text stays editable' } })
  const textVersions = await repo.workbench({ type: 'chatTextVersions', input: { workspaceItemId: chat.workspaceItemId, messageId: nativeText.id } })
  const workflows = new WorkflowRepository({ dataDirectory: directory, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const workflow = await workflows.getPrimaryWorkflow(canvas.workspaceItemId, (owner, at) => ({ ...createCanvasPrimaryWorkflow(owner, at), name: 'Human editable Canvas' }))
  const original = path.join(directory, 'native-original.bin'), originalBytes = Buffer.from([0, 12, 255, 48, 72, 1]); await writeFile(original, originalBytes)
  const originalTasks = (await data.read()).workspaceItems.filter(task => [chat.workspaceItemId, canvas.workspaceItemId].includes(task.id))
  const admission = createCreativeProjectAdmissionBarrier({ resolveGenerationProjects: async () => [] })
  const deletion = new CreativeProjectDeletionService({ store: repo })
  const control: { task?: (request: NativeTaskRequest, actual: () => Promise<unknown>) => Promise<unknown> } = {}
  let taskCalls = 0
  const createTask = async (request: NativeTaskRequest) => {
    taskCalls++
    const actual = () => projects.createTask({ operationId: request.operationId, projectId: request.scope.projectId, sessionId: request.scope.sessionId, kind: request.kind, title: request.title })
    return control.task ? control.task(request, actual) : actual()
  }
  const service = new CreativeHarnessService({ projects, directory, admission, ports: { createTask }, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: path.join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeExecutable: async () => 'unused-local-observation-context.exe', runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
    resolveModel: async () => ({ binding: { providerId: 'fixture', modelId: 'local-model', protocol: 'chat_completions', toolCallingVerified: true, contextTokens: 32000, maxOutputTokens: 4096 }, transport: async () => { throw new Error('Provider calls prohibited in deletion fixture') } }),
  }); cleanup.push(() => service.close())
  const runtimeSessionId = `runtime-${created.sessionId}`, session = (await projects.get('session', created.sessionId))!
  await projects.commit('runtime-map', {}, [{ kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId, runtimeBinding: created.sessionId } }], null)
  const context = { projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey: created.sessionId, storeId: `scheduler-${created.sessionId}`, extensionFingerprint: '',
    runtime: { stop: async () => {}, close: async () => {} }, scheduler: { snapshot: () => ({ works: [], budgets: {}, paused: false }), cancel: async () => {}, pause: async () => {}, shutdown: async () => {}, waitForIdle: async () => {} } }
  ;(service as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes.set(context.runtimeKey, Promise.resolve(context))
  await service.request({ type: 'saveSettings', operationId: 'manual-review-settings', expectedRevision: 0, settings: { ...(await service.settings()).settings, reviewPolicy: 'manual' } })
  const invoke = (toolName: string, args: Record<string, unknown>, callId: string) => {
    const invocation: RuntimeToolInvocation = { sessionId: runtimeSessionId, messageId: 'local-observation-message', callId, toolName, args }
    return (service as unknown as { execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }).execute(created.projectId, context, invocation, new AbortController().signal)
  }
  const pending = async () => (await service.request({ type: 'toolApprovals', projectId: created.projectId, sessionId: created.sessionId })).result as CreativeToolApproval[]
  const nextReview = async () => { await wait(async () => (await pending()).length === 1); return (await pending())[0]! }
  const answer = (review: CreativeToolApproval, decision: 'approve' | 'reject', operationId = `${decision}-${review.id}`) => service.request({ type: 'resolveToolApproval', operationId, projectId: created.projectId, sessionId: created.sessionId, approvalId: review.id, expectedRevision: review.revision, decision })
  const lifecycle = async (value: 'active' | 'trashed') => { const project = await projects.requireProject(created.projectId, false); return service.request({ type: 'updateProject', operationId: `${value}-${project.revision}`, projectId: created.projectId, expectedRevision: project.revision, lifecycle: value }) }
  const request = async (operationId = 'permanent-delete'): Promise<CreativeProjectDeletionRequest> => { const impact = await deletion.impact(created.projectId); return { operationId, projectId: created.projectId, expectedProjectRevision: impact.projectRevision, impactFingerprint: impact.impactFingerprint, confirmation: 'PERMANENTLY_DELETE_PROJECT' } }
  // Exact production Main routing: both native preflight and the final real
  // SQLite deletion execute under the exclusive admission barrier.
  const remove = async (operationId = 'permanent-delete') => { const input = await request(operationId); return admission.runDeletion(created.projectId, () => deletion.delete(input)) }
  const nativePreserved = async () => {
    const current = await data.read()
    for (const task of originalTasks) expect(current.workspaceItems.find(row => row.id === task.id)).toEqual(task)
    expect(await workflows.getWorkflow(workflow.id)).toEqual(workflow)
    expect(await repo.workbench({ type: 'chatTextVersions', input: { workspaceItemId: chat.workspaceItemId, messageId: nativeText.id } })).toEqual(textVersions)
    expect(await readFile(original)).toEqual(originalBytes)
  }
  const assertDeleted = async () => {
    expect(await projects.get('project', created.projectId)).toBeUndefined()
    for (const kind of ['session', 'document', 'work', 'link', 'operation', 'lease'] as const) expect(await projects.list(kind, created.projectId)).toEqual([])
    expect(await repo.workbench({ type: 'creativeEvents', input: { projectId: created.projectId } })).toEqual([])
    for (const task of [chat, canvas]) expect(await projects.get('task', task.taskId)).toMatchObject({ id: task.taskId, value: { workspaceItemId: task.workspaceItemId, phase: 'committed' } })
    await nativePreserved()
  }
  return { directory, databasePath, repo, data, projects, created, chat, canvas, admission, deletion, service, control, runtimeSessionId, context, invoke, pending, nextReview, answer, lifecycle, request, remove, nativePreserved, assertDeleted, taskCalls: () => taskCalls }
}

async function attachDurableScheduler(f:Awaited<ReturnType<typeof fixture>>){
  const storeId=`scheduler-${f.created.projectId}`
  const runtime={...f.context.runtime,createSession:async()=>{throw new Error('Worker model execution prohibited in this local admission fixture')}} as unknown as CreativeRuntimeAdapter
  const scheduler=new HarnessScheduler({projectId:f.created.projectId,runtime,verifyDelivery:async()=>false,store:{
    load:async()=> (await f.projects.get('operation',storeId))?.value.snapshot as HarnessSchedulerSnapshot|undefined,
    save:async(snapshot,expectedRevision)=>{
      const changes=[{kind:'operation' as const,id:storeId,projectId:f.created.projectId,expectedRevision,value:{snapshot}}]
      const works=await Promise.all(snapshot.works.map(async work=>({kind:'work' as const,id:work.id,projectId:f.created.projectId,expectedRevision:(await f.projects.get('work',work.id))?.revision??0,value:{...work}})))
      await f.projects.commit(`${storeId}:${snapshot.revision}`,snapshot,[...changes,...works],null)
    },
  }})
  await scheduler.initialize();await scheduler.takeoverTargets([f.canvas.workspaceItemId])
  Object.assign(f.context,{scheduler})
  const verifier=new CreativeDeliveryVerifier({projects:f.projects,inspect:async()=>{throw new Error('Delegate has no media read')}})
  const deletion=new CreativeProjectDeletionService({store:f.repo,inspectNativeAdmissions:id=>verifier.inspectForDeletion(id)})
  return {scheduler,storeId,deletion}
}

describe('real Main review closure, execution admission and permanent deletion', () => {
  it.each(['reject', 'trash'] as const)('releases only a legitimate %s review, deletes for real, and refuses the old approval', async action => {
    const f = await fixture(), execution = observe(f.invoke('project_document', { title: 'Unexecuted', text: 'must never persist', expectedRevision: 0 }, `pending-${action}`))
    const review = await f.nextReview(), source = (await f.projects.get('operation', review.id))!, scope = source.value.scope as CreativeToolScope
    expect((await f.deletion.impact(f.created.projectId)).blockers).toContainEqual(expect.objectContaining({ code: 'operation_unreviewed', id: review.id }))
    expect(await f.projects.list('document', f.created.projectId)).toEqual([])
    if (action === 'reject') await f.answer(review, 'reject')
    await f.lifecycle('trashed')
    expect((await execution).error).toMatchObject({ outcome: 'not_executed', code: action === 'reject' ? 'tool_approval_rejected' : 'tool_approval_interrupted' })
    expect((await f.projects.get('operation', review.id))?.value.status).toBe(action === 'reject' ? 'rejected' : 'interrupted')
    expect((await f.deletion.impact(f.created.projectId)).canDelete).toBe(true)
    expect((await f.remove()).deleted).toBe(true); await f.assertDeleted()
    await expect(f.answer(review, 'approve', 'old-review-after-delete')).rejects.toThrow()
    await expect(f.invoke('project_document', { title: 'Unexecuted', text: 'must never persist', expectedRevision: 0 }, `pending-${action}`)).rejects.toThrow()
    expect(await f.projects.get('operation', scope.operationId)).toBeUndefined()
    expect(await f.repo.workbench({ type: 'creativeReceipt', input: { operationId: 'old-review-after-delete' } })).toBeUndefined()
    await f.assertDeleted()
  })

  it('restores trash for a new explicit input, settles the exact atomic document commit and never replays after restart', async () => {
    const f = await fixture(), old = observe(f.invoke('project_document', { title: 'Old', text: 'old request', expectedRevision: 0 }, 'old-input')), interrupted = await f.nextReview()
    await f.lifecycle('trashed'); expect((await old).error).toMatchObject({ code: 'tool_approval_interrupted' })
    await f.lifecycle('active')
    await expect(f.answer(interrupted, 'approve', 'old-review-after-restore')).rejects.toMatchObject({ code: 'tool_approval_interrupted' })
    const current = observe(f.invoke('project_document', { title: 'New explicit input', text: 'editable saved work', expectedRevision: 0 }, 'new-explicit-input')), review = await f.nextReview()
    await f.answer(review, 'approve'); const result = await current
    expect(result.error).toBeUndefined(); expect(result.receipt).toMatchObject({ state: 'completed', targetRefs: [expect.objectContaining({ kind: 'document', revision: 1 })] })
    const saved = (await f.projects.get('operation', review.id))!, scope = saved.value.scope as CreativeToolScope
    expect(saved.value).toMatchObject({ status: 'approved' })
    expect((await f.projects.get('operation', scope.operationId))?.value).toMatchObject({phase:'completed',tool:'project_document'})
    expect(await f.repo.workbench({ type: 'creativeReceipt', input: { operationId: scope.operationId } })).toEqual({ result: result.receipt!.result })
    await f.lifecycle('trashed'); expect((await f.deletion.impact(f.created.projectId)).canDelete).toBe(true)
    await f.remove(); await f.assertDeleted()
    await f.service.close(); await f.repo.close()
    const restarted = new SqliteGenerationRepository(f.databasePath); cleanup.push(() => restarted.close())
    const reopened = new CreativeProjectService(restarted, new VideoToolDataStore(path.join(f.directory, 'data.json'))), approvals = new CreativeToolApprovals(reopened); cleanup.push(() => approvals.close())
    await approvals.interrupt(); await reopened.recoverPreparedTasks()
    expect(await reopened.get('project', f.created.projectId)).toBeUndefined()
    expect(await reopened.list('document', f.created.projectId)).toEqual([])
    await expect(approvals.wait({ scope, toolName: 'project_document', args: { title: 'New explicit input', text: 'editable saved work', expectedRevision: 0 }, summary: { zh: '旧请求', en: 'Old request' } }, new AbortController().signal)).rejects.toThrow()
    expect(await reopened.list('operation', f.created.projectId)).toEqual([])
    expect(f.taskCalls()).toBe(0)
  })

  it('deletes in the approval-to-admission gap and refuses the stale invocation without recreating context', async () => {
    const f=await fixture(),actualWait=f.service.toolApprovals.wait.bind(f.service.toolApprovals),hold=latch();let entered=false
    vi.spyOn(f.service.toolApprovals,'wait').mockImplementation(async(...args)=>{await actualWait(...args);entered=true;await hold.promise})
    const execution=observe(f.invoke('project_create_task',{kind:'canvas',title:'Must not resurrect'},'approval-gap')),review=await f.nextReview()
    await f.answer(review,'approve');await wait(()=>entered)
    await f.admission.runDeletion(f.created.projectId,async()=>{
      const project=await f.projects.requireProject(f.created.projectId,false)
      await f.projects.updateProject({operationId:'exclusive-trash',projectId:project.id,expectedRevision:project.revision,lifecycle:'trashed'})
      expect((await f.deletion.impact(project.id)).canDelete).toBe(true)
      await f.deletion.delete(await f.request('gap-delete'))
    })
    hold.release()
    expect((await execution).error).toBeInstanceOf(Error);expect(f.taskCalls()).toBe(0)
    await f.assertDeleted()
  })

  it('waits for actual native task completion and durable journal settlement, then deletes while preserving the created task', async () => {
    const f = await fixture(), hold = latch(); let inPort = false
    f.control.task = async (_request, actual) => { inPort = true; await hold.promise; return actual() }
    const execution = observe(f.invoke('project_create_task', { kind: 'canvas', title: 'Actual newly created task' }, 'in-flight-task')), review = await f.nextReview()
    await f.answer(review, 'approve'); await wait(() => inPort)
    const scope = (await f.projects.get('operation', review.id))!.value.scope as CreativeToolScope
    expect((await f.projects.get('operation', scope.operationId))?.value.phase).toBe('executing')
    expect((await f.deletion.impact(f.created.projectId)).blockers).toContainEqual(expect.objectContaining({ id: scope.operationId }))
    let exclusive = false; const deletionLane = f.admission.runDeletion(f.created.projectId, async () => { exclusive = true })
    await Promise.resolve(); expect(exclusive).toBe(false)
    hold.release(); const result = await execution; await deletionLane
    expect(result.error).toBeUndefined(); expect(exclusive).toBe(true); expect(f.taskCalls()).toBe(1)
    expect((await f.projects.get('operation', scope.operationId))?.value.phase).toBe('completed')
    const native = result.receipt!.result as { workspaceItemId: string }
    expect((await f.data.read()).workspaceItems.find(task => task.id === native.workspaceItemId)?.title).toBe('Actual newly created task')
    await f.lifecycle('trashed'); expect((await f.deletion.impact(f.created.projectId)).canDelete).toBe(true)
    await f.remove(); await f.assertDeleted()
    expect((await f.data.read()).workspaceItems.some(task => task.id === native.workspaceItemId)).toBe(true)
  })

  it('settles only a trusted before-submit rejection with no journal and permits actual deletion', async () => {
    const f = await fixture(), execution = observe(f.invoke('project_create_task', { kind: 'invalid-kind', title: 'Rejected before dispatch' }, 'invalid-tool-args')), review = await f.nextReview()
    await f.answer(review, 'approve'); expect((await execution).error).toMatchObject({ outcome: 'not_executed' })
    expect(f.taskCalls()).toBe(0)
    expect((await f.projects.get('operation', review.id))?.value.status).toBe('approved')
    await f.lifecycle('trashed'); expect((await f.deletion.impact(f.created.projectId)).canDelete).toBe(true)
    await f.remove(); await f.assertDeleted()
  })

  it('retains an actual native side effect and unknown gate after the port loses its completion acknowledgement', async () => {
    const f = await fixture(); let nativeId = ''
    f.control.task = async (_request, actual) => { const result = await actual() as { workspaceItemId: string }; nativeId = result.workspaceItemId; throw new Error('local acknowledgement lost after native task persisted') }
    const execution = observe(f.invoke('project_create_task', { kind: 'canvas', title: 'Persisted before lost acknowledgement' }, 'unknown-native-task')), review = await f.nextReview()
    await f.answer(review, 'approve'); expect((await execution).error).toBeInstanceOf(Error)
    expect(f.taskCalls()).toBe(1); expect((await f.data.read()).workspaceItems.some(task => task.id === nativeId)).toBe(true)
    const scope = (await f.projects.get('operation', review.id))!.value.scope as CreativeToolScope
    expect((await f.projects.get('operation', scope.operationId))?.value.phase).toBe('reconciliation_required')
    expect(await f.service.gates.list(f.created.projectId)).not.toEqual([])
    await f.lifecycle('trashed')
    const impact = await f.deletion.impact(f.created.projectId)
    expect(impact.blockers).toContainEqual(expect.objectContaining({ code: 'operation_unreviewed', id: scope.operationId }))
    expect(impact.blockers).toContainEqual(expect.objectContaining({ code: 'effect_gate_unreviewed' }))
    await expect(f.remove()).rejects.toMatchObject({ code: 'project_deletion_blocked' }); await f.nativePreserved()
    await f.service.close(); await f.repo.close()
    const restarted = new SqliteGenerationRepository(f.databasePath); cleanup.push(() => restarted.close())
    const reopened = new CreativeProjectService(restarted, new VideoToolDataStore(path.join(f.directory, 'data.json'))), approvals = new CreativeToolApprovals(reopened); cleanup.push(() => approvals.close())
    await approvals.interrupt(); await expect(approvals.wait({ scope, toolName: 'project_create_task', args: { kind: 'canvas', title: 'Persisted before lost acknowledgement' }, summary: { zh: '旧请求', en: 'Old request' } }, new AbortController().signal)).rejects.toThrow()
    expect((await reopened.get('operation', scope.operationId))?.value.phase).toBe('reconciliation_required')
    expect(f.taskCalls()).toBe(1)
  })

  it('gates an actual atomic document write when its local acknowledgement is lost', async()=>{
    const f=await fixture(),actualCommit=f.projects.commit.bind(f.projects)
    vi.spyOn(f.projects,'commit').mockImplementation(async(...args)=>{const result=await actualCommit(...args);if(args[4]?.type==='document_saved')throw new Error('lost document acknowledgement');return result})
    const execution=observe(f.invoke('project_document',{title:'Persisted document',text:'real atomic bytes',expectedRevision:0},'lost-document')),review=await f.nextReview()
    await f.answer(review,'approve');expect((await execution).error).toBeInstanceOf(Error)
    const scope=(await f.projects.get('operation',review.id))!.value.scope as CreativeToolScope
    expect(await f.projects.get('document',`document-${scope.operationId}`)).toBeDefined()
    expect((await f.projects.get('operation',scope.operationId))?.value.phase).toBe('reconciliation_required')
    await f.lifecycle('trashed')
    expect((await f.deletion.impact(f.created.projectId)).blockers).toContainEqual(expect.objectContaining({code:'effect_gate_unreviewed'}))
    await expect(f.remove()).rejects.toMatchObject({code:'project_deletion_blocked'})
    await f.nativePreserved()
  })

  it.each(['artifact', 'summary'] as const)('holds deletion through the awaited real %s write before settling the review', async heldWrite => {
    const f = await fixture(), turnId = `turn-${heldWrite}`, actualCommit = f.projects.commit.bind(f.projects), hold = latch(); let entered = false, artifactOperationId = ''
    await f.projects.commit(`seed-${turnId}`, { turnId }, [{ kind: 'operation', id: turnId, projectId: f.created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: f.created.sessionId, inputId: `input-${heldWrite}` } }], null)
    ;(f.service as unknown as { turnsByRuntimeSession: Map<string, string> }).turnsByRuntimeSession.set(f.runtimeSessionId, turnId)
    vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => {
      const event = args[4], data = event?.data as Record<string, unknown> | undefined
      if (heldWrite === 'artifact' ? args[0] === artifactOperationId : event?.type === 'conversation_projection' && data?.type === 'tool_summary' && data.final === true && data.state === 'completed') { entered = true; await hold.promise }
      return actualCommit(...args)
    })
    const execution = observe(f.invoke('project_document', { title: 'Real projected result', text: 'saved before callbacks complete', expectedRevision: 0 }, `projected-${heldWrite}`)), review = await f.nextReview()
    const scope = (await f.projects.get('operation', review.id))!.value.scope as CreativeToolScope
    artifactOperationId = `${scope.operationId}:conversation-artifacts:${creativeFingerprint(turnId)}`
    await f.answer(review, 'approve'); await wait(() => entered)
    let exclusive = false; const deletionLane = f.admission.runDeletion(f.created.projectId, async () => { exclusive = true })
    await Promise.resolve(); expect(exclusive).toBe(false)
    hold.release(); const result = await execution; await deletionLane
    expect(result.error).toBeUndefined(); expect(exclusive).toBe(true)
    expect((await f.projects.get('operation', review.id))?.value.status).toBe('approved')
    expect((await f.projects.get('operation', turnId))?.value.artifactRefs).toEqual(result.receipt!.targetRefs)
    const turn = (await f.projects.get('operation', turnId))!
    await f.projects.commit(`finish-${turnId}`, { turnId }, [{ kind: 'operation', id: turnId, projectId: f.created.projectId, expectedRevision: turn.revision, value: { ...turn.value, phase: 'completed' } }], null)
    await f.lifecycle('trashed'); await f.remove(); await f.assertDeleted()
  })

  it('rejects a real delayed projection after the project is permanently deleted and never recreates history or receipts', async () => {
    const f = await fixture(), actualCommit = f.projects.commit.bind(f.projects), hold = latch(); let entered = false, delayedOperation = ''
    vi.spyOn(f.projects, 'commit').mockImplementation(async (...args) => { if (args[4]?.type === 'conversation_projection') { delayedOperation = args[0]; entered = true; await hold.promise } return actualCommit(...args) })
    const projection = new CreativeConversationProjection(async visible => {
      if (visible.kind !== 'text') return
      await (f.service as unknown as { publishConversation(sessionId: string, turnId: string, event: Record<string, unknown>): Promise<void> }).publishConversation(f.created.sessionId, 'completed-old-turn', { type: 'assistant_text', messageId: visible.messageId, text: visible.text, final: visible.final })
    })
    const publication = projection.final(f.runtimeSessionId, { id: 'old-public-message', role: 'assistant', parts: [{ type: 'text', text: 'A buffered public answer' }], completed: true }).then(() => undefined, error => error)
    await wait(() => entered) // production publishConversation has read the real session
    await f.lifecycle('trashed'); await f.remove(); await f.assertDeleted()
    hold.release(); expect(await publication).toMatchObject({ code: 'conversation_scope_missing' })
    expect(await f.repo.workbench({ type: 'creativeReceipt', input: { operationId: delayedOperation } })).toBeUndefined()
    await f.assertDeleted()
    await projection.final(f.runtimeSessionId, { id: 'another-old-public-message', role: 'assistant', parts: [{ type: 'text', text: 'Another stale answer' }], completed: true }) // missing-session path returns without a commit
    await f.assertDeleted()
  })

  it('requires a new explicit invocation after an approved admission refusal and restore',async()=>{
    const f=await fixture(),actualCommit=f.projects.commit.bind(f.projects),hold=latch();let entered=false
    vi.spyOn(f.projects,'commit').mockImplementation(async(...args)=>{const result=await actualCommit(...args);if(args[4]?.type==='tool_approval_resolved'){entered=true;await hold.promise}return result})
    const args={title:'New explicit work',text:'saved content',expectedRevision:0}
    const old=observe(f.invoke('project_document',args,'old-approved')),review=await f.nextReview(),resolution=f.answer(review,'approve')
    await wait(()=>entered);await f.lifecycle('trashed');hold.release();await resolution
    expect((await old).error).toBeInstanceOf(Error)
    await f.lifecycle('active')
    await expect(f.invoke('project_document',args,'old-approved')).rejects.toMatchObject({code:'tool_approval_interrupted'})
    vi.restoreAllMocks()
    const fresh=observe(f.invoke('project_document',args,'fresh-input')),freshReview=await f.nextReview()
    await f.answer(freshReview,'approve');expect((await fresh).receipt?.state).toBe('completed')
    expect(await f.projects.list('document',f.created.projectId)).toHaveLength(1)
  })
  it.each(['terminal','missing-work','missing-snapshot'] as const)('checks actual accepted delegation and exact durable terminal identity: %s',async state=>{
    const f=await fixture(),{scheduler,storeId,deletion}=await attachDurableScheduler(f)
    const execution=observe(f.invoke('harness_delegate',{objective:'Locally queued real work',targetRefs:[f.canvas.workspaceItemId]},`delegate-${state}`)),review=await f.nextReview()
    await f.answer(review,'approve');const result=await execution
    expect(result.error).toBeUndefined();expect(result.receipt?.state).toBe('queued')
    const workId=result.receipt!.workItemId
    if(typeof workId!=='string')throw new Error('Main did not return the exact delegated work identity')
    expect((await f.projects.get('operation',workId))?.value).toMatchObject({tool:'harness_delegate',phase:'completed',receipt:{phase:'accepted',result:{workItemId:workId}}})
    expect((await f.projects.get('work',workId))?.value).toMatchObject({targetRefs:[f.canvas.workspaceItemId],state:'queued',attempt:0})
    await scheduler.cancel(workId);await scheduler.takeoverTargets([],{replace:true})
    expect((await f.projects.get('work',workId))?.value.state).toBe('cancelled')
    await f.lifecycle('trashed')
    const db=new DatabaseSync(f.databasePath)
    const table=state==='missing-work'?'creative_work':'creative_operation',id=state==='missing-work'?workId:storeId
    const original=state==='terminal'?undefined:db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(id)
    if(original)db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id)
    try{
      const impact=await deletion.impact(f.created.projectId)
      const request={operationId:`delete-${state}`,projectId:f.created.projectId,expectedProjectRevision:impact.projectRevision,impactFingerprint:impact.impactFingerprint,confirmation:'PERMANENTLY_DELETE_PROJECT' as const}
      if(state==='terminal'){
        expect(impact.canDelete).toBe(true)
        expect((await f.admission.runDeletion(f.created.projectId,()=>deletion.delete(request))).deleted).toBe(true)
        await f.assertDeleted()
      }else{
        expect(impact.blockers).toContainEqual(expect.objectContaining({code:'native_delivery_unreviewed',id:workId}))
        await expect(f.admission.runDeletion(f.created.projectId,()=>deletion.delete(request))).rejects.toMatchObject({code:'project_deletion_active_native_task'})
      }
    }finally{
      if(original)db.prepare(`INSERT INTO ${table}(id,project_id,revision,value_json,created_at,updated_at) VALUES(?,?,?,?,?,?)`).run(String(original.id),String(original.project_id),Number(original.revision),String(original.value_json),String(original.created_at),String(original.updated_at))
      db.close()
    }
  })

})

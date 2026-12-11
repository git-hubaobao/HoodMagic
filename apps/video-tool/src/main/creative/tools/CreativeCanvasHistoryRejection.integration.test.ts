import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import type { CanvasCommandResult, CanvasOperation } from '@hoodmagic/video-core'
import type { AnimationApi } from '../../../shared/animation/contracts'
import type { CreativeToolScope } from '../../../shared/creative/tools'
import type { CanvasCommandRejection } from '../../../shared/ipc/canvasCommands'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { createMainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { CanvasCommandRejectedError } from '../../workflows/canvasCommandOutcome'
import { getWorkflowFilePath } from '../../workflows/workflowRepositorySupport'
import { CreativeExtensions } from '../CreativeExtensions'
import { CreativeHarnessService } from '../CreativeHarnessService'
import { CreativeProjectService } from '../CreativeProjectService'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { creativeFingerprint } from '../CreativeStore'
import { CreativeCanvasHistoryService } from './CreativeCanvasHistoryService'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'

const cleanup: (() => Promise<unknown>)[] = []
const proofs: Record<string, unknown>[] = []
const expectedProofs = 16

afterEach(async () => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).reverse()) await close()
})
afterAll(async () => {
  const directory = resolve('../../output/creative-assistant-ux-2026-11-09/feedback-2026-11-10/continuation-2026-11-11')
  await mkdir(directory, { recursive: true })
  await writeFile(resolve(directory, 'canvas-history-rejection-integration.json'), JSON.stringify({
    status: proofs.length === expectedProofs ? 'Passed' : 'Failed', expectedProofs,
    boundary: 'Production Harness journal and effect gates, production Main business ports and WorkflowRepository composition, real SQLite and isolated workflow files. Native failures and acknowledgement loss are injected at the repository boundary. No Electron, model runtime, network or paid provider calls.',
    proofs,
  }, null, 2))
})

const operations = (): CanvasOperation[] => [{ type: 'add_nodes', nodes: [
  { id: 'draft-prompt', type: 'prompt', position: { x: 10, y: 20 }, data: { label: '可继续编辑', text: '保留真实原稿' } },
] }]
const rejection = (patch: Partial<CanvasCommandRejection> = {}) => new CanvasCommandRejectedError({
  code: 'canvas_reference_invalid', stage: 'reference_validation', committed: false, retryable: false, ...patch,
})

async function fixture() {
  const f = await templateServiceTestFixture(); cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data)
  const created = await projects.createProject({ operationId: 'history-rejection-project', title: '已知拒绝与未知回执', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const core = {
    readVideoToolData: () => f.data.read(), getVideoToolDataDir: () => f.dataDirectory,
    getVideoToolDataStore: () => f.data,
    getGenerationStorageRuntime: () => ({ mode: 'sqlite', store: f.database, readModel: f.database }),
    getWorkbenchProjectRuntime: () => ({ publishedReferences: async () => [] }),
    getMediaConfigurationV5Service: () => ({ listRuntimeCatalog: async () => ({ mediaModelConfigs: [] }) }),
    cleanupAudioWorkflowReceipts: async () => {},
  } as unknown as MainCoreRuntime
  const workflows = createMainWorkflowRuntime(() => core)
  f.repository = workflows.getWorkflowRepository()
  const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.kind === 'chat' && item.id === id) })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText })
  const harness = new CreativeHarnessService({
    projects, ports, directory: resolve(f.root, 'creative'), animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: resolve(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    resolveModel: f.notCalled, runtimeExecutable: f.notCalled, runtimeCheck: f.notCalled,
  }); cleanup.push(() => harness.close())
  const scope = (operationId: string): CreativeToolScope => ({ ...created, operationId })
  const execute = (input: unknown, operationId: string) => harness.business.execute('canvas_apply', input, scope(operationId))
  const canvas = (await harness.business.execute('project_create_task', { kind: 'canvas', title: '原生画板' }, scope('new-canvas'))).result as { workspaceItemId: string; workflowId: string }
  const historyId = (operationId: string) => `canvas-history-${creativeFingerprint(operationId)}`
  const history = (operationId: string) => projects.get('operation', historyId(operationId))
  const request = () => ({ workflowId: canvas.workflowId, expectedGraphRevision: 0, operations: operations() })
  const unknown = async (operationId: string) => {
    expect((await projects.get('operation', operationId))?.value.phase).toBe('reconciliation_required')
    expect(await history(operationId)).toMatchObject({revision:2,value:{phase:'canvas_prepared',dispatchState:'dispatch_started',payloadFingerprint:expect.stringMatching(/^[a-f0-9]{64}$/u)}})
    expect(await harness.gates.list(created.projectId)).toHaveLength(1)
    await expect(harness.gates.assertAllowed(scope('next-write'), 'write')).rejects.toThrow()
    await expect(execute(request(), operationId)).rejects.toThrow('no_resubmission')
    expect(f.notCalled).not.toHaveBeenCalled()
  }
  return { f, projects, harness, scope, execute, canvas, historyId, history, request, unknown }
}

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }))

describe('Canvas history refuses only authoritative uncommitted unchanged graphs', () => {
  it.each([
    ['reference_validation', 'canvas_reference_invalid'],
    ['frame_validation', 'canvas_frame_dependency_invalid'],
  ] as const)('persists %s as a known refusal and never replays native after reconstruction', async (stage, code) => {
    const a = await fixture(), before = await a.f.repository.getWorkflow(a.canvas.workflowId)
    const native = vi.spyOn(a.f.repository, 'applyCanvasCommand').mockRejectedValueOnce(rejection({ stage, code }))
    const input = a.request(), operationId = `known-${stage}`
    await expect(a.execute(input, operationId)).rejects.toMatchObject({ name: 'KnownToolRejectionError', code, outcome: 'not_executed' })
    expect(await a.f.repository.getWorkflow(a.canvas.workflowId)).toEqual(before)
    expect(await a.history(operationId)).toMatchObject({ revision: 3, value: { phase: 'canvas_rejected', dispatchState:'dispatch_started', rejectionCode: code } })
    expect(await a.projects.get('operation', operationId)).toMatchObject({ value: { phase: 'rejected', rejectionCode: code, outcome: 'not_executed' } })
    expect(await a.harness.gates.list(a.scope('check').projectId)).toEqual([])
    await expect(a.execute(input, operationId)).rejects.toBeInstanceOf(KnownToolRejectionError)
    const restarted = new CreativeCanvasHistoryService({ projects: a.projects, repository: a.f.repository })
    await expect(restarted.apply({ ...input, commandId: operationId, scope: a.scope(operationId) })).rejects.toMatchObject({ code, outcome: 'not_executed' })
    await expect(restarted.apply({ ...input, operations: [], commandId: operationId, scope: a.scope(operationId) })).rejects.toMatchObject({ code: 'canvas_history_identity_conflict' })
    expect(native).toHaveBeenCalledOnce(); expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: `known-${stage}`, status: 'Passed', nativeInvocations: native.mock.calls.length, durablePhase: 'canvas_rejected', reconstructedReplayRejected: true, noEffectGate: true })
  })

  it('does not dispatch a prepared command after a crash before acquisition', async () => {
    const a=await fixture(), commandId='prepared-before-acquisition', before=await a.f.repository.getWorkflow(a.canvas.workflowId)
    const commit=a.projects.commit.bind(a.projects)
    const write=vi.spyOn(a.projects,'commit').mockImplementation(async (...args)=>{
      if(args[0].startsWith(a.historyId(commandId)+':dispatch:')) throw new Error('Injected crash before dispatch acquisition')
      return commit(...args)
    })
    const native=vi.spyOn(a.f.repository,'applyCanvasCommand')
    const service=new CreativeCanvasHistoryService({projects:a.projects,repository:a.f.repository})
    const input={...a.request(),commandId,scope:a.scope(commandId)}
    await expect(service.apply(input)).rejects.toThrow('crash before dispatch acquisition')
    expect(await a.history(commandId)).toMatchObject({revision:1,value:{phase:'canvas_prepared',dispatchState:'prepared'}})
    write.mockRestore()
    const restarted=new CreativeCanvasHistoryService({projects:a.projects,repository:a.f.repository})
    await expect(restarted.apply(input)).rejects.toMatchObject({code:'canvas_command_not_dispatched',outcome:'not_executed'})
    expect(await a.f.repository.getWorkflow(a.canvas.workflowId)).toEqual(before)
    expect(native).not.toHaveBeenCalled()
    proofs.push({id:'prepared-before-dispatch',status:'Passed',nativeInvocations:0})
  })
  it('keeps conflicting native evidence unknown even before a history dispatch marker', async () => {
    const a=await fixture(), commandId='contradictory-prepared', before=await a.f.repository.getWorkflow(a.canvas.workflowId)
    const commit=a.projects.commit.bind(a.projects)
    const write=vi.spyOn(a.projects,'commit').mockImplementation(async (...args)=>{
      if(args[0].startsWith(a.historyId(commandId)+':dispatch:')) throw new Error('Injected crash before dispatch acquisition')
      return commit(...args)
    })
    const native=vi.spyOn(a.f.repository,'applyCanvasCommand')
    const service=new CreativeCanvasHistoryService({projects:a.projects,repository:a.f.repository})
    const input={...a.request(),commandId,scope:a.scope(commandId)}
    await expect(service.apply(input)).rejects.toThrow('crash before dispatch acquisition')
    write.mockRestore()
    const snapshot={...before,appliedCanvasCommands:[{commandId,payloadFingerprint:'f'.repeat(64),graphRevision:1,changedNodeIds:[],changedEdgeIds:[],appliedAt:before.updatedAt}]}
    const read=vi.spyOn(a.f.repository,'getWorkflow').mockResolvedValueOnce(snapshot)
    const observed=vi.spyOn(a.projects,'commit')
    await expect(service.apply(input)).rejects.toThrow('outcome is unknown')
    expect(observed).not.toHaveBeenCalled()
    expect(native).not.toHaveBeenCalled()
    read.mockRestore()
    expect(await a.f.repository.getWorkflow(a.canvas.workflowId)).toEqual(before)
    proofs.push({id:'contradictory-native-receipt',status:'Passed',historyWrites:0,nativeInvocations:0})
  })
  it('exposes a proven unstarted builtin original and retries it once through Main', async () => {
    const a=await fixture(), commandId='human-original-canvas', {projectId,sessionId}=a.scope(commandId), turnId='human-original-turn'
    const scope:CreativeToolScope={projectId,sessionId,operationId:commandId}
    const before=await a.f.repository.getWorkflow(a.canvas.workflowId)
    await a.projects.commit(turnId,{turnId},[{kind:'operation',id:turnId,projectId:scope.projectId,expectedRevision:0,value:{sessionId:scope.sessionId,inputId:'fixture-input',phase:'failed_before_submit'}}],null)
    await a.projects.commit('tool-turn:'+commandId,{scope,turnId},[{kind:'operation',id:'tool-turn:'+commandId,projectId:scope.projectId,expectedRevision:0,value:{kind:'tool_turn',phase:'completed',sessionId:scope.sessionId,operationId:commandId,turnId}}],null)
    const commit=a.projects.commit.bind(a.projects)
    const write=vi.spyOn(a.projects,'commit').mockImplementation(async (...args)=>{
      if(args[0].startsWith(a.historyId(commandId)+':dispatch:')) throw new Error('Injected before Canvas dispatch')
      return commit(...args)
    })
    const native=vi.spyOn(a.f.repository,'applyCanvasCommand')
    const input=a.request()
    await expect(a.harness.business.execute('canvas_apply',input,scope,{turnId})).rejects.toMatchObject({code:'canvas_prepared_retry_available',outcome:'not_executed'})
    expect(await a.harness.gates.list(scope.projectId)).toEqual([])
    write.mockRestore()
    const probe=vi.spyOn(a.projects,'commit')
    const read={type:'inspectCanvasOriginal' as const,projectId:scope.projectId,sessionId:scope.sessionId}
    const operations=(await a.harness.request(read)).result as readonly {originalOperationId:string;operationRevision:number}[]
    expect(operations).toEqual([{originalOperationId:commandId,operationRevision:2,turnId,workflowId:a.canvas.workflowId,graphRevision:0}])
    expect(probe).not.toHaveBeenCalled()
    expect(native).not.toHaveBeenCalled()
    const retry={...read,type:'retryCanvasOriginal' as const,originalOperationId:commandId,expectedOperationRevision:operations[0]!.operationRevision}
    const updatePolicy=async(reviewPolicy:'automatic'|'manual')=>{
      const settings=await a.harness.settings()
      await a.projects.commit('fixture-canvas-review-'+reviewPolicy,{reviewPolicy},[{kind:'settings',id:'creative-settings',expectedRevision:settings.revision,value:{...settings.settings,reviewPolicy}}],null)
    }
    await updatePolicy('manual')
    expect((await a.harness.request(read)).result).toEqual([])
    await expect(a.harness.request(retry)).rejects.toMatchObject({code:'canvas_retry_not_proven'})
    expect(native).not.toHaveBeenCalled()
    await updatePolicy('automatic')
    const first=await a.harness.request(retry)
    expect(first.result).toMatchObject({operationId:commandId,tool:'canvas_apply',phase:'completed'})
    expect(await a.harness.request(retry)).toEqual(first)
    expect(native).toHaveBeenCalledOnce()
    expect((await a.f.repository.getWorkflow(a.canvas.workflowId)).revision).toBe(before.revision+1)
    expect((await a.harness.request(read)).result).toEqual([])
    proofs.push({id:'dedicated-human-original-retry',status:'Passed',nativeInvocations:1,readWrites:0,duplicateRetryReusedReceipt:true})
  })
  it('does not offer human retry after dispatch starts or if the Canvas draft was changed', async () => {
    for(const staged of [true,false]){
      const a=await fixture(), commandId=staged?'stale-prepared-original':'dispatched-original', {projectId,sessionId}=a.scope(commandId), turnId=commandId+'-turn'
      const scope:CreativeToolScope={projectId,sessionId,operationId:commandId}
      await a.projects.commit(turnId,{turnId},[{kind:'operation',id:turnId,projectId:scope.projectId,expectedRevision:0,value:{sessionId:scope.sessionId,inputId:'fixture-input',phase:'failed_before_submit'}}],null)
      await a.projects.commit('tool-turn:'+commandId,{scope,turnId},[{kind:'operation',id:'tool-turn:'+commandId,projectId:scope.projectId,expectedRevision:0,value:{kind:'tool_turn',phase:'completed',sessionId:scope.sessionId,operationId:commandId,turnId}}],null)
      const real=a.f.repository.applyCanvasCommand.bind(a.f.repository),native=vi.spyOn(a.f.repository,'applyCanvasCommand')
      if(!staged) native.mockRejectedValueOnce(new Error('Unknown after durable graph dispatch claim'))
      const commit=a.projects.commit.bind(a.projects)
      const write=vi.spyOn(a.projects,'commit').mockImplementation(async (...args)=>{
        if(staged && args[0].startsWith(a.historyId(commandId)+':dispatch:')) throw new Error('Before native acquisition')
        return commit(...args)
      })
      await expect(a.harness.business.execute('canvas_apply',a.request(),scope,{turnId})).rejects.toThrow()
      write.mockRestore()
      if(staged) await real({...a.request(),commandId:'human-change'})
      const read={type:'inspectCanvasOriginal' as const,projectId:scope.projectId,sessionId:scope.sessionId,originalOperationId:commandId}
      expect((await a.harness.request(read)).result).toEqual([])
      await expect(a.harness.request({...read,type:'retryCanvasOriginal',expectedOperationRevision:2})).rejects.toMatchObject({code:'canvas_retry_not_proven'})
      expect(native.mock.calls).toHaveLength(staged?0:1)
    }
    proofs.push({id:'dedicated-retry-fails-closed',status:'Passed',unknownResends:0,staleResends:0})
  })
  it('retains unknown when a graph was really committed even if the thrown error claims precommit rejection', async () => {
    const a = await fixture(), apply = a.f.repository.applyCanvasCommand.bind(a.f.repository), error = rejection()
    const native = vi.spyOn(a.f.repository, 'applyCanvasCommand').mockImplementationOnce(async command => { await apply(command); throw error })
    await expect(a.execute(a.request(), 'typed-after-commit')).rejects.toBe(error)
    const saved = await a.f.repository.getWorkflow(a.canvas.workflowId)
    expect(saved.revision).toBe(1); expect(saved.nodes).toHaveLength(1)
    await a.unknown('typed-after-commit')
    const restarted=new CreativeCanvasHistoryService({projects:a.projects,repository:a.f.repository})
    const recovered=await restarted.apply({...a.request(),commandId:'typed-after-commit',scope:a.scope('typed-after-commit')})
    expect(recovered).toMatchObject({graphRevision:saved.revision,duplicate:true})
    expect(await a.history('typed-after-commit')).toMatchObject({revision:3,value:{phase:'canvas_applied',dispatchState:'dispatch_started'}})
    expect(await a.f.repository.getWorkflow(a.canvas.workflowId)).toEqual(saved)
    expect(native).toHaveBeenCalledOnce()
    proofs.push({ id: 'typed-postcommit-stays-unknown', status: 'Passed', durableRevision: saved.revision, durableNodes: saved.nodes.length, nativeInvocations: native.mock.calls.length })
  })

  it('retains generic lost acknowledgement as unknown without a second native submission', async () => {
    const a = await fixture(), apply = a.f.repository.applyCanvasCommand.bind(a.f.repository)
    const native = vi.spyOn(a.f.repository, 'applyCanvasCommand').mockImplementationOnce(async command => { await apply(command); throw new Error('Injected graph saved; acknowledgement lost') })
    await expect(a.execute(a.request(), 'generic-lost-ack')).rejects.toThrow('acknowledgement lost')
    expect((await a.f.repository.getWorkflow(a.canvas.workflowId)).nodes).toHaveLength(1)
    await a.unknown('generic-lost-ack'); expect(native).toHaveBeenCalledOnce()
    proofs.push({ id: 'generic-postcommit-stays-unknown', status: 'Passed', nativeInvocations: native.mock.calls.length, noResubmission: true })
  })

  it.each([
    ['persistence-stage', () => rejection({ stage: 'persistence', code: 'canvas_persistence_failed', retryable: true })],
    ['missing-commit-proof', () => new CanvasCommandRejectedError({ code: 'canvas_reference_invalid', stage: 'reference_validation', retryable: false })],
    ['untrusted-shape', () => Object.assign(new Error('canvas_reference_invalid'), { name: 'CanvasCommandRejectedError', rejection: { code: 'canvas_reference_invalid', stage: 'reference_validation', committed: false, retryable: false } })],
  ] as const)('keeps an unchanged graph unknown for %s rather than trusting error text or incomplete proof', async (id, createError) => {
    const a = await fixture(), before = await a.f.repository.getWorkflow(a.canvas.workflowId), error = createError()
    const native = vi.spyOn(a.f.repository, 'applyCanvasCommand').mockRejectedValueOnce(error)
    await expect(a.execute(a.request(), id)).rejects.toBe(error)
    expect(await a.f.repository.getWorkflow(a.canvas.workflowId)).toEqual(before)
    await a.unknown(id); expect(native).toHaveBeenCalledOnce()
    proofs.push({ id, status: 'Passed', nativeInvocations: native.mock.calls.length, unchangedGraphStillUnknown: true })
  })

  it('compares the full durable document instead of classifying a matching revision alone as unchanged', async () => {
    const a = await fixture(), before = await a.f.repository.getWorkflow(a.canvas.workflowId), error = rejection()
    const native = vi.spyOn(a.f.repository, 'applyCanvasCommand').mockImplementationOnce(async () => {
      // Fault injection deliberately changes durable content without advancing
      // the revision, so this protects the full-document check itself.
      await writeFile(getWorkflowFilePath(resolve(a.f.dataDirectory, 'workflows'), a.canvas.workflowId), JSON.stringify({ ...before, updatedAt: '2099-01-01T00:00:00.000Z' }))
      throw error
    })
    await expect(a.execute(a.request(), 'same-revision-drift')).rejects.toBe(error)
    const observed = await a.f.repository.getWorkflow(a.canvas.workflowId)
    expect(observed.revision).toBe(before.revision); expect(observed.updatedAt).not.toBe(before.updatedAt)
    await a.unknown('same-revision-drift'); expect(native).toHaveBeenCalledOnce()
    proofs.push({ id: 'full-document-comparison', status: 'Passed', sameRevision: true, changedDurableContentRetained: true, nativeInvocations: native.mock.calls.length })
  })

  it('keeps a lost rejection-history acknowledgement unknown even when the rejection record was saved', async () => {
    const a = await fixture(), commit = a.projects.commit.bind(a.projects)
    const native = vi.spyOn(a.f.repository, 'applyCanvasCommand').mockRejectedValueOnce(rejection())
    vi.spyOn(a.projects, 'commit').mockImplementation(async (...args) => {
      const result = await commit(...args)
      if (args[0] === `${a.historyId('rejection-ack-lost')}:reject`) throw new Error('Injected rejection receipt acknowledgement lost')
      return result
    })
    await expect(a.execute(a.request(), 'rejection-ack-lost')).rejects.toThrow('rejection receipt acknowledgement lost')
    expect((await a.history('rejection-ack-lost'))?.value.phase).toBe('canvas_rejected')
    expect((await a.projects.get('operation', 'rejection-ack-lost'))?.value.phase).toBe('reconciliation_required')
    expect(await a.harness.gates.list(a.scope('check').projectId)).toHaveLength(1)
    await expect(a.execute(a.request(), 'rejection-ack-lost')).rejects.toThrow('no_resubmission')
    expect(native).toHaveBeenCalledOnce(); expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'rejection-history-ack-lost', status: 'Passed', durablePhase: 'canvas_rejected', harnessPhase: 'reconciliation_required', nativeInvocations: native.mock.calls.length })
  })

  it('reuses each exact undo and redo receipt after graph advancement without another write', async () => {
    const a=await fixture(), native=vi.spyOn(a.f.repository,'applyCanvasCommand')
    const service=new CreativeCanvasHistoryService({projects:a.projects,repository:a.f.repository})
    const applied=await service.apply({...a.request(),commandId:'replay-apply',scope:a.scope('replay-apply')})
    const undo={workflowId:a.canvas.workflowId,expectedGraphRevision:applied.graphRevision,sourceOperationId:'replay-apply',commandId:'replay-undo',scope:a.scope('replay-undo')}
    const undone=await service.reverse(undo,'undo')
    const redo={...undo,expectedGraphRevision:undone.graphRevision,sourceOperationId:undo.commandId,commandId:'replay-redo',scope:a.scope('replay-redo')}
    const redone=await service.reverse(redo,'redo')
    const restarted=new CreativeCanvasHistoryService({projects:a.projects,repository:a.f.repository})
    expect(await restarted.reverse(undo,'undo')).toEqual(undone)
    expect(await restarted.reverse(redo,'redo')).toEqual(redone)
    await expect(restarted.reverse({...redo,expectedGraphRevision:redone.graphRevision},'redo')).rejects.toMatchObject({code:'canvas_history_identity_conflict'})
    const taskAccess=vi.spyOn(a.projects,'assertTask').mockRejectedValueOnce(new Error('Task no longer in project'))
    await expect(restarted.reverse(redo,'redo')).rejects.toThrow('Task no longer in project')
    expect(taskAccess).toHaveBeenCalledOnce()
    expect(native).toHaveBeenCalledTimes(3)
    expect(await a.f.repository.getWorkflow(a.canvas.workflowId)).toEqual(redone.workflow)
    proofs.push({id:'reverse-exact-repeat',status:'Passed',undoReceiptReused:true,redoReceiptReused:true,taskAccessRechecked:true,nativeInvocations:3})
  })

  it('recovers an exact committed undo after its native acknowledgement was lost', async () => {
    const a=await fixture(), service=new CreativeCanvasHistoryService({projects:a.projects,repository:a.f.repository})
    const applied=await service.apply({...a.request(),commandId:'reverse-before-loss',scope:a.scope('reverse-before-loss')})
    const undo={workflowId:a.canvas.workflowId,expectedGraphRevision:applied.graphRevision,sourceOperationId:'reverse-before-loss',commandId:'reverse-ack-lost',scope:a.scope('reverse-ack-lost')}
    const real=a.f.repository.applyCanvasCommand.bind(a.f.repository)
    const native=vi.spyOn(a.f.repository,'applyCanvasCommand').mockImplementationOnce(async command=>{
      await real(command)
      throw new Error('Undo graph saved; native acknowledgement lost')
    })
    await expect(service.reverse(undo,'undo')).rejects.toThrow('native acknowledgement lost')
    const durable=await a.f.repository.getWorkflow(a.canvas.workflowId)
    expect(durable.revision).toBe(applied.graphRevision+1)
    expect(await a.history(undo.commandId)).toMatchObject({value:{phase:'canvas_prepared',dispatchState:'dispatch_started'}})
    const restarted=new CreativeCanvasHistoryService({projects:a.projects,repository:a.f.repository})
    const receipt=await restarted.reverse(undo,'undo')
    expect(receipt).toMatchObject({commandId:undo.commandId,graphRevision:durable.revision,duplicate:true})
    expect(await a.history(undo.commandId)).toMatchObject({value:{phase:'canvas_applied'}})
    expect(await a.f.repository.getWorkflow(a.canvas.workflowId)).toEqual(durable)
    expect(native).toHaveBeenCalledOnce()
    proofs.push({id:'reverse-native-ack-lost',status:'Passed',nativeInvocations:1,graphReceiptRecovered:true})
  })

  it('preserves human changes and rejects stale Agent CAS before preparing history or calling native', async () => {
    const a = await fixture()
    const human = await a.f.repository.applyCanvasCommand({ ...a.request(), commandId: 'human-first' })
    const native = vi.spyOn(a.f.repository, 'applyCanvasCommand')
    await expect(a.execute(a.request(), 'stale-agent')).rejects.toMatchObject({ name: 'KnownToolRejectionError', code: 'canvas_history_revision_conflict', outcome: 'not_executed' })
    expect(await a.history('stale-agent')).toBeUndefined()
    expect((await a.projects.get('operation', 'stale-agent'))?.value.phase).toBe('rejected')
    expect(await a.harness.gates.list(a.scope('check').projectId)).toEqual([])
    const persisted = await a.f.repository.getWorkflow(a.canvas.workflowId)
    expect(persisted).toEqual((human as CanvasCommandResult).workflow)
    expect(native).not.toHaveBeenCalled(); expect(a.f.notCalled).not.toHaveBeenCalled()
    proofs.push({ id: 'human-cas-preserved', status: 'Passed', durableRevision: persisted.revision, nativeInvocations: 0, noHistoryPrepared: true, noEffectGate: true })
  })
})

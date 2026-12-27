import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import { createCanvasPrimaryWorkflow, validateWorkflowConnection, workflowExecutionInputEdges, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import { creativeFingerprint } from '../creative/CreativeStore'
import { authoritativeCasProof } from '../persistence/AuthoritativeCasRefusal'
import { KnownToolRejectionError } from '../creative/CreativeToolRejection'
import { productionOutputs } from './CanvasProductionOutputs'
import type { CreativeObjectRef, CreativeToolScope } from '../../shared/creative/tools'
import type { HarnessWork } from '../creative/runtime/HarnessScheduler'
import type { RuntimeToolDefinition } from '../creative/runtime/contracts'
import type { ProductionRole } from '../creative/ProductionAgent'
import type { CreativeProjectService } from '../creative/CreativeProjectService'

export type CanvasProductionScope = CreativeToolScope & { workItemId: string }
export type CanvasProductionPort = 'image' | 'video' | 'audio' | 'text' | 'document' | 'preview' | 'approval'
export type CanvasProductionOutput = {
  nodeId: string; port: CanvasProductionPort; operationId: string; ref: CreativeObjectRef
  artifactId?: string; contentHash?: string; workId?: string; previewId?: string; placementRevision?: number
}
export type CanvasProductionJob = CanvasProductionScope & {
  workflowId: string; boardId: string; expectedGraphRevision: number; nodeId: string; goal: string
  role: Exclude<ProductionRole, 'canvas_production'>; action: CanvasProductionAction
  /** Main must enqueue using this stable id. A lost enqueue reply is resolved by lookup only. */
  workId: string; target: CreativeObjectRef; inputs: readonly CanvasProductionOutput[]; mediaKind?: CanvasProductionPort
}
export type CanvasProductionAction = 'generate' | 'edit' | 'render' | 'preview' | 'review' | 'deliver'
export type CanvasProductionDependencies = {
  projects: CreativeProjectService
  getWorkflow(id: string): Promise<WorkflowDocument>
  enqueue(job: CanvasProductionJob): string | Promise<string>
  readWork(workId: string): Pick<HarnessWork,'id'|'projectId'|'sessionId'|'parentWorkItemId'|'role'|'state'|'deliveries'> | undefined
  authorize?(job: CanvasProductionJob): Promise<'ready' | 'waiting_user' | 'disabled'>
}
export type CanvasProductionNode = {
  nodeId: string; action: CanvasProductionAction; goal: string
  inputs?: readonly {nodeId: string; port: CanvasProductionPort}[]
}
export type CanvasProductionRequest = {
  boardId: string; workflowId: string; expectedGraphRevision: number
  targets: readonly string[]; nodes: readonly CanvasProductionNode[]
  /** Existing plan, explicitly superseded. Independent verified branches may be reused. */
  previousExecutionId?: string; repairNodeIds?: readonly string[]; continueAfter?: 'storyboard'
}
export type CanvasProductionStep = CanvasProductionNode & {
  target: CreativeObjectRef; role: CanvasProductionJob['role']; fingerprint: string
  state: 'waiting_dependency' | 'queued' | 'running' | 'waiting_user' | 'failed' | 'succeeded' | 'unknown' | 'cancelled' | 'stale'
  workId?: string; outputs: readonly CanvasProductionOutput[]; mediaKind?: CanvasProductionPort
  stage?: 'preview' | 'review' | 'deliver'
  inputFingerprint?: string
}
export type CanvasProductionPlan = CanvasProductionScope & {
  kind: 'canvas_production'; boardId: string; workflowId: string; expectedGraphRevision: number
  continueAfter?: 'storyboard'
  requestHash: string; targets: readonly string[]; steps: CanvasProductionStep[]
  state: 'running' | 'waiting_user' | 'succeeded' | 'failed' | 'unknown' | 'cancelled' | 'stale'
}

const id = z.string().min(1).max(256).regex(/^[^\\/\p{Cc}\s]+$/u)
const requestSchema = z.strictObject({
  boardId: id, workflowId: id, expectedGraphRevision: z.int().nonnegative(),
  targets: z.array(id).min(1).max(64),
  nodes: z.array(z.strictObject({
    nodeId: id, goal: z.string().min(1).max(4000),
    action: z.enum(['generate', 'edit', 'render', 'preview', 'review', 'deliver']),
    inputs: z.array(z.strictObject({nodeId: id, port: z.enum(['image','video','audio','text','document','preview','approval'])})).max(64).optional()
  })).min(1).max(64),
  continueAfter:z.literal('storyboard').optional(),
  previousExecutionId: id.optional(), repairNodeIds: z.array(id).min(1).max(64).optional()
})
export const canvasProductionTool: RuntimeToolDefinition = {
  name: 'canvas_production_plan',
  description: 'Canvas production only. After saving a graph, give its real board/workflow/revision, terminal node IDs as targets, and explicit node goals. generate on generation nodes, edit on bound native works or a declarative plugin prompt node, render for original media, preview/review/deliver on an editing node (deliver includes preview and independent review). Link plugin inputs by upstream nodeId and output port. Active native wires follow declared producers. Pinned inputs do not run. For a new storyboard set continueAfter to storyboard on the first storyboard edit plan to resume planning after its rows are saved. Return to the scheduler after submitting. To extend a completed plan or repair a branch, echo previousExecutionId and the complete revised plan with optional repairNodeIds.',
  parameters: z.toJSONSchema(requestSchema, {target:'draft-7'}), access:'write'
}
function reject(detail: string): never {
  throw new KnownToolRejectionError('canvas_production_invalid', detail)
}
function targetOf(graph: WorkflowDocument, node: WorkflowNode, action: CanvasProductionAction):
  Pick<CanvasProductionStep, 'role' | 'target' | 'mediaKind'> {
  const target = (kind: CreativeObjectRef['kind'], id: string, revision?: number) => ({
    kind, id, ...(revision !== undefined ? {revision} : {})
  })
  switch (node.type) {
    case 'text_generation': case 'video_generation': case 'image_generation': case 'audio_generation':
      if (action === 'generate') return { role:'generation', mediaKind:node.type.split('_')[0] as CanvasProductionPort,
        target:{kind:'canvas_node',id:node.id,parentId:graph.id,revision:graph.revision} }
      break
    case 'prompt':
      if(action==='edit'&&node.data.plugin)return {role:'plugin',target:{kind:'canvas_node',id:node.id,parentId:graph.id,revision:graph.revision}}
      break
    case 'storyboard_source':
      if (action === 'edit') return {role:'storyboard',target:target('storyboard', node.data.bookId)}
      break
    case 'director_scene': case 'director_stage':
      if (action === 'edit' || action === 'render') return {role:'director',target:target('director_scene', node.data.documentId, node.data.sourceRevision)}
      break
    case 'animation_source': case 'photocraft_source': {
      const role = node.type === 'animation_source' ? 'animation' : 'photocraft'
      if (action === 'edit' || action === 'render') return {role,target:target(role,node.data.documentId,node.data.sourceRevision)}
      break
    }
    case 'edit_sequence':
      if (node.data.editProjectId && ['edit','preview','review','deliver'].includes(action))
        return {role:action === 'review' ? 'review' : 'editing',target:target('edit_project',node.data.editProjectId,node.data.sequence.revision)}
      break
  }
  return reject('This action requires a supported, bound Canvas node.')
}

function provides(step: CanvasProductionStep, port: CanvasProductionPort) {
  if (step.role === 'generation') return step.mediaKind === port
  if (port === 'document') return step.role !== 'review'
  switch (step.action) {
    case 'render': return port === 'image' || (step.role !== 'photocraft' && port === 'video')
    case 'preview': return port === 'preview'
    case 'review': return port === 'approval'
    case 'deliver': return port === 'video'
    default: return false
  }
}
function accepts(step: CanvasProductionStep, port: CanvasProductionPort) {
  switch (step.role) {
    case 'photocraft': return ['document','image','text'].includes(port)
    case 'director': return ['document','text','image'].includes(port)
    case 'review': return port === 'preview'
    case 'editing': return ['document','video','audio','image','text'].includes(port)
    default: return port !== 'approval' && port !== 'preview'
  }
}
function parseRequest(raw: unknown): CanvasProductionRequest {
  const parsed = requestSchema.safeParse(raw)
  if (!parsed.success) return reject('Use a saved graph, scoped node actions, real ports and target node IDs.')
  const {nodes,targets,repairNodeIds,previousExecutionId} = parsed.data
  if (new Set(nodes.map(n=>n.nodeId)).size !== nodes.length || new Set(targets).size !== targets.length ||
      nodes.some(node=>!node.goal.trim()) || (repairNodeIds && !previousExecutionId)) reject('Ambiguous node, repair or empty goal.')
  return parsed.data as CanvasProductionRequest
}

/** Execution is opt-in. An undeclared source, pinned output, or existing native
 * document is never promoted to a new paid request by walking an input wire. */
export function createCanvasProductionPlan(graph: WorkflowDocument, scope: CanvasProductionScope, raw: unknown,
  previous?: CanvasProductionPlan): CanvasProductionPlan {
  const input = parseRequest(raw)
  const {boardId,workflowId,expectedGraphRevision,targets} = input
  if (workflowId !== graph.id || expectedGraphRevision !== graph.revision ||
      previous?.operationId !== input.previousExecutionId || previous && (
        previous.projectId !== scope.projectId || previous.sessionId !== scope.sessionId ||
        previous.workflowId !== workflowId || previous.boardId !== boardId ||
        previous.state === 'running' || previous.state === 'unknown' || previous.state === 'waiting_user' ||
        previous.steps.some(s=>s.workId && ['unknown','running','queued','waiting_user'].includes(s.state))))
    reject('The graph or previous execution is stale or still in progress.')
  const byId = new Map(graph.nodes.map(n=>[n.id,n]))
  const requested = new Map(input.nodes.map(n=>[n.nodeId,n]))
  const visiting = new Set<string>(), emitted = new Map<string,CanvasProductionStep>()
  const owners = new Set<string>(), repaired = new Set(input.repairNodeIds ?? [])
  if ([...repaired].some(id=>!requested.has(id))) reject('Repair only nodes in this plan.')
  function visit(nodeId: string): CanvasProductionStep {
    const found = emitted.get(nodeId)
    if (found) return found
    const action = requested.get(nodeId), node = byId.get(nodeId)
    if (!node || !action || visiting.has(nodeId)) return reject('Missing, undeclared or cyclic production dependency.')
    visiting.add(nodeId)
    const binding = targetOf(graph,node,action.action)
    const owner = binding.target.kind + ':' + binding.target.id
    if (owners.has(owner)) reject('Two steps cannot concurrently update one native work.')
    owners.add(owner)
    const step: CanvasProductionStep = {...action, ...binding, state:'waiting_dependency', outputs:[], fingerprint:'',
      ...(['preview','review','deliver'].includes(action.action) ? {stage:'preview' as const} : {})}
    const wires = workflowExecutionInputEdges(graph,nodeId)
    const inputs = [...action.inputs ?? []]
    for (const edge of wires) {
      if (!byId.has(edge.sourceNodeId) || !validateWorkflowConnection({...graph,edges:wires},edge).ok ||
          edge.binding && edge.binding.sourceNodeId !== edge.sourceNodeId) reject('Invalid native wire.')
      if (!requested.has(edge.sourceNodeId) || ['pinned','imported','asset'].includes(edge.binding?.mode ?? '')) continue
      const source = visit(edge.sourceNodeId)
      const port = source.mediaKind ?? 'document'
      if (!inputs.some(i=>i.nodeId===source.nodeId && i.port===port)) inputs.push({nodeId:source.nodeId,port})
    }
    if (new Set(inputs.map(i=>i.nodeId + ':' + i.port)).size !== inputs.length) reject('Duplicate production port.')
    for (const input of inputs) {
      const source = visit(input.nodeId)
      if (!provides(source,input.port) || !accepts(step,input.port)) reject('Incompatible production port.')
      if (step.role==='generation' && source.role==='generation' &&
          !wires.some(w=>w.sourceNodeId===input.nodeId && (!w.binding || w.binding.mode==='follow_active')))
        reject('Generation dependencies require a live native connection.')
    }
    step.inputs = inputs
    // A changed upstream output invalidates only its actual consumers.
    step.fingerprint = creativeFingerprint({node:node.data, type:node.type, action:step.action, goal:step.goal, wires,
      sources:wires.map(w=>byId.get(w.sourceNodeId)?.data),
      inputs:inputs.map(i=>[i, emitted.get(i.nodeId)!.fingerprint])})
    const old = previous?.steps.find(s=>s.nodeId===nodeId)
    if (old?.state==='succeeded' && old.fingerprint===step.fingerprint && !repaired.has(nodeId) &&
        inputs.every(i=>emitted.get(i.nodeId)?.state==='succeeded')) {
      step.state='succeeded'
      step.outputs=old.outputs
    }
    visiting.delete(nodeId)
    emitted.set(nodeId,step)
    return step
  }
  for (const target of targets) visit(target)
  if (emitted.size!==requested.size) reject('Remove actions outside the requested target branches.')
  if(input.continueAfter&&(previous||emitted.size!==1||targets.length!==1||emitted.get(targets[0]!)?.role!=='storyboard'))reject('Only a single new storyboard step can request follow-up planning.')
  return {...scope,kind:'canvas_production',boardId,workflowId,expectedGraphRevision,targets,...(input.continueAfter?{continueAfter:input.continueAfter}:{}),
    requestHash:creativeFingerprint(input),steps:[...emitted.values()],state:'running'}
}

type Row = { revision: number; plan: CanvasProductionPlan }
const journalId = (id:string) => 'canvas-production-' + creativeFingerprint(id)
function jobFor(plan: CanvasProductionPlan, step: CanvasProductionStep): CanvasProductionJob | undefined {
  const inputs: CanvasProductionOutput[] = []
  for (const input of step.inputs ?? []) {
    const source = plan.steps.find(s=>s.nodeId===input.nodeId)
    if (!source || source.state!=='succeeded') return
    const output = source.outputs.filter(o=>o.port===input.port)
    if (!output.length) { step.state='failed'; return }
    inputs.push(...output)
  }
  const action = step.stage ?? step.action
  if (step.stage==='review' || step.stage==='deliver') {
    inputs.splice(0,inputs.length,...step.outputs.filter(o=>o.port==='preview' || o.port==='approval'))
  }
  const latest = step.outputs.find(o=>o.port==='document')?.ref
  const target = latest ?? step.target
  const {workflowId, boardId, expectedGraphRevision, projectId, sessionId, operationId,workItemId} = plan
  const {nodeId, goal} = step
  const role = step.stage ? step.stage==='review' ? 'review' : 'editing' : step.role
  const workId = 'canvas-node-' + creativeFingerprint({projectId,sessionId,operationId,nodeId,action})
  return {projectId,sessionId,operationId,workItemId,workflowId,boardId,expectedGraphRevision,
    nodeId,goal,role,action,workId,target,inputs,...(step.mediaKind ? {mediaKind:step.mediaKind} : {})}
}

function summarize(plan: CanvasProductionPlan): CanvasProductionPlan['state'] {
  const some = (...states: CanvasProductionStep['state'][]) => plan.steps.some(s=>states.includes(s.state))
  if (some('running','queued')) return 'running'
  if (some('unknown')) return 'unknown'
  if (some('waiting_user')) return 'waiting_user'
  if (some('stale')) return 'stale'
  if (some('failed')) return 'failed'
  if (some('cancelled')) return 'cancelled'
  return plan.steps.every(s=>s.state==='succeeded') ? 'succeeded' : 'running'
}

/** All scheduling happens on durable parent-scoped records. No worker can
 * supply its own project, role, target identity, child ID or terminal status. */
export class CanvasProductionService {
  private pending: Promise<void> = Promise.resolve()
  constructor(private readonly d: CanvasProductionDependencies) {}
  private serial<T>(action:()=>Promise<T>) {
    const result = this.pending.then(action)
    this.pending = result.then(()=>{},()=>{})
    return result
  }
  private async graph(scope: CanvasProductionScope, request: Pick<CanvasProductionRequest,'workflowId'|'boardId'|'expectedGraphRevision'>) {
    const {projectId, sessionId} = scope
    const {projects} = this.d
    await projects.requireProject(projectId)
    const session = await projects.get('session',sessionId)
    const tasks = (await projects.list('task',projectId)).filter(t=>t.value.workspaceItemId===request.boardId &&
      t.value.taskKind==='canvas' && t.value.phase==='committed')
    if (!session || session.projectId!==projectId || session.value.lifecycle==='archived' || tasks.length!==1) reject('Canvas is outside the current project.')
    const owner = await projects.canvasWorkflowOwnerId(request.boardId)
    if (createCanvasPrimaryWorkflow(owner).id!==request.workflowId || await projects.canvasWorkspaceItemId(owner)!==request.boardId)
      reject('The Canvas does not own this workflow.')
    const graph = await this.d.getWorkflow(request.workflowId)
    if (graph.id!==request.workflowId || graph.projectId!==owner || graph.revision!==request.expectedGraphRevision) reject('The saved graph changed. Read it again.')
    return graph
  }
  private async read(scope:CanvasProductionScope, operationId:string) {
    const record = await this.d.projects.get<CanvasProductionPlan>('operation',journalId(operationId))
    if (!record) return
    const plan = record.value
    if (record.projectId!==scope.projectId || plan.kind!=='canvas_production' || plan.projectId!==scope.projectId ||
        plan.sessionId!==scope.sessionId || plan.operationId!==operationId) reject('The execution belongs to a different scope.')
    return {plan,revision:record.revision}
  }
  private async save(row:Row, claiming?:CanvasProductionStep, attempt=0):Promise<void> {
    const {projects} = this.d, {plan} = row
    const {projectId,operationId} = plan
    const checks = claiming ? await projects.readChecks(projectId,['operation']) : undefined
    if (claiming) {
      for (const record of await projects.list('operation', projectId)) {
        if (record.value.kind!=='canvas_production' || record.id===journalId(operationId)) continue
        const other = record.value as CanvasProductionPlan
        if (other.steps.some(s=>s.workId && ['running','queued','unknown','waiting_user'].includes(s.state) &&
            s.target.kind===claiming.target.kind && s.target.id===claiming.target.id && s.target.parentId===claiming.target.parentId))
          reject('Another plan already owns this node. Reconcile the original work.')
      }
      await this.graph(plan,plan)
    }
    try {
      await projects.commit('canvas-execution-'+randomUUID(),plan,[{kind:'operation',id:journalId(operationId),
        projectId,expectedRevision:row.revision,value:plan}],null,undefined,checks)
    } catch (error) {
      // A sibling worker can advance the operation collection during admission.
      // Recheck ownership and the graph only for a proven uncommitted claim.
      if (!claiming || attempt >= 6 || authoritativeCasProof(error)?.source !== 'creative') throw error
      await delay(20 * 2 ** attempt)
      const saved = await this.read(plan, operationId)
      if (saved?.revision !== row.revision) throw error
      return this.save(row, claiming, attempt + 1)
    }
    row.revision++
  }
  execute(scope:CanvasProductionScope, raw:unknown) {
    return this.serial(async()=>{
      const request = parseRequest(raw)
      const parent = this.parent(scope)
      if (!parent || !['running','waiting_generation'].includes(parent.state)) reject('Only an active Canvas production worker can submit a plan.')
      const prior = await this.read(scope,scope.operationId)
      if (prior) {
        if (prior.plan.workItemId!==scope.workItemId || prior.plan.requestHash!==creativeFingerprint(request)) reject('The execution ID already identifies another plan.')
        return prior.plan
      }
      const graph = await this.graph(scope,request)
      const previous = request.previousExecutionId ? await this.read(scope,request.previousExecutionId) : undefined
      const plan = createCanvasProductionPlan(graph,scope,request,previous?.plan)
      const row = {revision:0,plan}
      await this.save(row)
      await this.advance(row)
      return plan
    })
  }
  private parent(scope:CanvasProductionScope) {
    const parent = this.d.readWork(scope.workItemId)
    return parent && parent.id===scope.workItemId && parent.sessionId===scope.sessionId &&
      parent.projectId===scope.projectId && parent.role==='canvas_production' ? parent : undefined
  }
  /** Called after a scheduler transition and after recovery. The scheduler's
   * own snapshot proves parent membership; no global resume across windows. */
  wake(projectId:string, sessionId:string) {
    return this.serial(async()=>{
      const changed:CanvasProductionPlan[]=[]
      for (const record of await this.d.projects.list('operation',projectId)) {
        if (record.value.kind!=='canvas_production' || record.value.sessionId!==sessionId) continue
        const plan = record.value as CanvasProductionPlan
        if (plan.projectId!==projectId || record.id!==journalId(plan.operationId) || !this.parent(plan) ||
            !['running','waiting_user','unknown'].includes(plan.state)) continue
        const row = {plan,revision:record.revision}
        await this.advance(row)
        if (record.revision!==row.revision) changed.push(plan)
      }
      return changed
    })
  }
  private observe(plan:CanvasProductionPlan, step:CanvasProductionStep) {
    if (!step.workId || !['running','queued','unknown','waiting_user'].includes(step.state)) return
    const child = this.d.readWork(step.workId)
    const job = jobFor(plan,step)
    if (!child || !job || child.id!==step.workId || child.id!==job.workId || child.role!==job.role ||
        child.parentWorkItemId!==plan.workItemId || child.sessionId!==plan.sessionId || child.projectId!==plan.projectId ||
        step.inputFingerprint!==creativeFingerprint(job)) {step.state='unknown';return}
    switch (child.state) {
      case 'succeeded': {
        const outputs = productionOutputs(job,child.deliveries)
        if (!outputs.length) {step.state='failed';return}
        step.outputs=[...step.outputs,...outputs]
        if (step.stage && step.stage!==step.action) {
          step.stage=step.stage==='preview'?'review':'deliver'
          step.state='waiting_dependency'
          delete step.workId
          delete step.inputFingerprint
        } else step.state='succeeded'
        return
      }
      case 'cancelled': case 'failed': step.state=child.state; return
      case 'paused': case 'waiting_user': step.state='waiting_user'; return
      case 'reconciliation_required': step.state='unknown'; return
      default: step.state='running'
    }
  }
  private async advance(row:Row) {
    const {plan} = row
    let before=creativeFingerprint(plan)
    const runningPlugin=plan.steps.find(s=>s.role==='plugin'&&s.workId&&['running','queued','waiting_user','unknown'].includes(s.state))
    for (const step of plan.steps) this.observe(plan,step)
    if(runningPlugin&&['running','queued','waiting_user','unknown'].includes(runningPlugin.state)){
      plan.state=summarize(plan)
      if(creativeFingerprint(plan)!==before)await this.save(row)
      return
    }
    let valid=true
    // A plugin text edit advances the graph revision. Only the exact approved
    // command and matching node hash may advance this plan's saved revision.
    try {
      const published=plan.steps.find(s=>s.role==='plugin'&&s.state==='succeeded'&&s.outputs.some(o=>o.ref.revision===plan.expectedGraphRevision+1))
      if(published){
        const output=published.outputs.find(o=>o.ref.revision===plan.expectedGraphRevision+1)!
        const doc=await this.graph(plan,{...plan,expectedGraphRevision:plan.expectedGraphRevision+1})
        const node=doc.nodes.find(n=>n.id===published.nodeId)
        const commandId='plugin-agent-'+creativeFingerprint({projectId:plan.projectId,sessionId:plan.sessionId,operationId:output.operationId,workItemId:output.workId})
        if(node?.type!=='prompt'||creativeFingerprint(node.data.text)!==output.contentHash||
           !doc.appliedCanvasCommands?.some(c=>c.commandId===commandId&&c.graphRevision===doc.revision)) reject('Unverified plugin publication.')
        plan.expectedGraphRevision=doc.revision
        for(const pending of plan.steps)if(!pending.workId&&pending.target.kind==='canvas_node')pending.target={...pending.target,revision:doc.revision}
      }
      await this.graph(plan,plan)
    } catch { valid=false }
    const parent=this.parent(plan)
    if (!valid || !parent || ['failed','cancelled','succeeded'].includes(parent.state)) {
      for (const step of plan.steps) if (!step.workId && step.state!=='succeeded') step.state=valid?'cancelled':'stale'
      plan.state=valid?'cancelled':'stale'
    } else {
      for (const step of plan.steps) {
        if (step.workId || !['waiting_dependency','waiting_user'].includes(step.state)) continue
        const job = jobFor(plan,step)
        if (!job) continue
        if(plan.steps.some(s=>s.workId&&['running','queued','unknown','waiting_user'].includes(s.state)&&(s.role==='plugin'||step.role==='plugin'))) continue
        if (!['running','waiting_generation','waiting_dependency'].includes(this.parent(plan)?.state ?? '')) {step.state='waiting_user';continue}
        const admission = await this.d.authorize?.(job)
        if (admission==='disabled') { step.state='failed';continue }
        if (admission==='waiting_user') { step.state='waiting_user';continue }
        step.inputFingerprint=creativeFingerprint(job)
        step.workId=job.workId
        step.state='queued'
        plan.state='running'
        await this.save(row,step)
        before=creativeFingerprint(plan)
        try {
          if (await this.d.enqueue(job)!==job.workId) step.state='unknown'
          else step.state='running'
        } catch (error) {
          step.state=error instanceof KnownToolRejectionError && error.outcome==='not_executed' ? 'failed' : 'unknown'
        }
      }
      plan.state=summarize(plan)
    }
    if (creativeFingerprint(plan)!==before) await this.save(row)
  }
}

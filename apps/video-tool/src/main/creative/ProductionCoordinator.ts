import type { CreativeObjectRef, CreativeToolReceipt, CreativeToolScope } from '../../shared/creative/tools'
import type { CreativeInputReference } from '../../shared/creative/contracts'
import { productionTargetOutputs } from '../workflows/CanvasProductionOutputs'
import { CanvasProductionService, type CanvasProductionJob, type CanvasProductionPlan } from '../workflows/CanvasProductionPlan'
import type { CreativeProjectService } from './CreativeProjectService'
import type { HarnessScheduler } from './runtime/HarnessScheduler'
import type { ProductionPorts } from './ProductionTools'
import { targetPlugins } from './ProductionAgent'
import { runtimeDeliveryReceipt } from './CreativeInputDeliveryAssessment'
import { creativeWorkerContext } from './CreativeWorkerContext'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'

type Dependencies = ProductionPorts & {
  projectId:string; sessionId:string; projects:CreativeProjectService; scheduler:HarnessScheduler
  getWorkflow:ConstructorParameters<typeof CanvasProductionService>[0]['getWorkflow']
  link(scope:CreativeToolScope,refs:readonly CreativeObjectRef[]):Promise<void>
  notify(plan:CanvasProductionPlan,turnId:string,delivered?:CreativeToolReceipt):Promise<void>
  collect(scope:CreativeToolScope,sourceId:string):Promise<CreativeToolReceipt|undefined>
  stopped():boolean
}
export class ProductionCoordinator {
  readonly service:CanvasProductionService
  private busy=false
  private dirty=false
  private poll?:ReturnType<typeof setTimeout>
  constructor(private readonly d:Dependencies){
    this.service=new CanvasProductionService({projects:d.projects,getWorkflow:d.getWorkflow,
      enqueue:job=>this.enqueue(job),readWork:id=>d.scheduler.snapshot().works.find(w=>w.id===id),
      authorize:async job=>{
        if(d.stopped()||d.scheduler.snapshot().paused||(await d.projects.session(job.sessionId)).value.paused)return 'waiting_user'
        if((job.role==='review'||job.role==='editing')&&!d.editingAgent)return 'disabled'
        if((await d.projects.list('lease',job.projectId)).some(l=>l.value.active&&[job.boardId,job.workflowId,job.target.id].includes(String(l.value.targetId))))return 'waiting_user'
        return 'ready'
      }})
  }
  private async enqueue(job:CanvasProductionJob){
    const {projects,scheduler,projectId,sessionId}=this.d
    const owner=await projects.get('operation','delegate-turn:'+job.workItemId)
    const parent=owner&&await projects.get('operation',String(owner.value.turnId))
    const frozen=parent?.value.frozenInput as Record<string,unknown>|undefined
    if(!owner||owner.projectId!==projectId||owner.value.sessionId!==sessionId||parent?.projectId!==projectId||parent.value.sessionId!==sessionId||frozen?.productionMode!=='generation')throw new KnownToolRejectionError('production_parent_missing','The admitted production context is unavailable.')
    const targets=job.target.kind==='canvas_node'?[job.workflowId]:[job.target.id]
    if(job.target.kind!=='canvas_node'){
      const pluginId=targetPlugins[job.target.kind as keyof typeof targetPlugins]
      const doc=pluginId&&await this.d.toolbox?.execute({type:'canvasPlugin',action:'read',pluginId,id:job.target.id},projectId)
      if(!doc||!('id' in doc)||doc.id!==job.target.id||doc.nodeId!==job.nodeId||doc.boardId!==job.boardId)throw new KnownToolRejectionError('production_binding_missing','The node no longer owns this work.')
      await this.d.link({projectId,sessionId,operationId:job.workId},[{...job.target,revision:doc.revision}])
    }
    job=await this.d.prepareProductionMedia?.(job)??job
    for(const input of job.inputs)if(input.ref.kind==='library_entry')await this.d.link({projectId,sessionId,operationId:job.workId},[input.ref])
    const session=await projects.session(sessionId)
    const inheritedContext=creativeWorkerContext({goal:String(parent.value.text),frozenInput:frozen,references:(parent.value.context??[]) as CreativeInputReference[],messages:session.value.messages,turnId:parent.id,targets})
    await projects.commit(job.workId+':turn-owner',job,[{kind:'operation',id:'delegate-turn:'+job.workId,projectId,expectedRevision:0,value:{phase:'completed',sessionId,turnId:parent.id,workItemId:job.workId,inheritedContext,productionJob:job}}],null)
    if(this.d.stopped()||!scheduler.snapshot().works.some(w=>w.id===job.workItemId&&['running','waiting_generation'].includes(w.state)))throw new KnownToolRejectionError('production_stopped','Parent stopped before scheduling.')
    return (await scheduler.enqueue({id:job.workId,sessionId,parentWorkItemId:job.workItemId,objective:job.goal,role:job.role,targetRefs:targets})).id
  }
  wake(){
    if(this.d.stopped()||!this.d.scheduler.snapshot().works.some(w=>w.role==='canvas_production'&&['running','waiting_generation'].includes(w.state)))return
    this.dirty=true
    if(this.busy)return
    this.busy=true
    void this.drain().catch(error=>console.warn('Canvas production reconciliation deferred',error instanceof Error?error.name:'unknown')).finally(()=>{this.busy=false;if(this.dirty)this.wake()})
  }
  private async drain(){
    const {projects,projectId,sessionId,scheduler}=this.d
    while(this.dirty&&!this.d.stopped()){
      this.dirty=false
      const snapshot=scheduler.snapshot()
      if(snapshot.paused)return
      for(const work of snapshot.works){
        if(!work.parentWorkItemId||work.state!=='waiting_generation'||work.error!=='native_result_pending'||work.reviewRequired||
          !snapshot.works.some(w=>w.role==='canvas_production'&&w.id===work.parentWorkItemId&&['running','waiting_generation'].includes(w.state)))continue
        const source=work.deliveries.find(d=>['canvas_generate','director_render','animation_render'].includes(String(d.tool))&&['accepted','waiting'].includes(d.state))
        if(!source)continue
        const scope={projectId,sessionId,workItemId:work.id,operationId:'auto-collect-'+creativeFingerprint(source.operationId)}
        const receipt=await this.d.collect(scope,source.operationId)
        if(receipt)await scheduler.finishNodeCollection(work.id,source.operationId,runtimeDeliveryReceipt(receipt))
        else if(!this.poll){
          this.poll=setTimeout(()=>{delete this.poll;this.wake()},1000)
          this.poll.unref?.()
        }
      }
      await this.service.wake(projectId,sessionId)
      for(const work of scheduler.snapshot().works){
        if(work.role!=='canvas_production'||work.state!=='waiting_generation'||work.reviewRequired)continue
        const source=work.deliveries.find(d=>d.tool==='canvas_production_plan'&&d.state==='accepted')
        if(!source)continue
        const row=await projects.get<CanvasProductionPlan>('operation','canvas-production-'+creativeFingerprint(source.operationId))
        const plan=row?.value
        if(row?.projectId!==projectId||!plan||plan.sessionId!==sessionId||plan.workItemId!==work.id||plan.operationId!==source.operationId||['running','waiting_user','unknown'].includes(plan.state))continue
        const owner=await projects.get('operation','delegate-turn:'+work.id)
        const operation=await projects.get('operation',plan.operationId)
        const saved=operation?.value.receipt as CreativeToolReceipt|undefined
        if(!owner||!operation||!saved||saved.tool!=='canvas_production_plan'||saved.workItemId!==work.id||saved.sessionId!==sessionId||saved.projectId!==projectId)continue
        let completed:CreativeToolReceipt|undefined
        const outputs = plan.state === 'succeeded' ? productionTargetOutputs(plan) : []
        if (outputs.length) {
          completed={...saved,phase:'completed',artifacts:outputs.map(o=>o.ref),result:{executionId:plan.operationId,state:plan.state,outputs}}
          if(saved.phase==='accepted')await projects.commit(plan.operationId+':settled',completed,[{kind:'operation',id:operation.id,projectId,expectedRevision:operation.revision,value:{...operation.value,receipt:completed}}],null)
        }
        const followUp=completed&&plan.continueAfter==='storyboard'?
          'The first storyboard stage is verified. Read these saved rows and the current graph, use canvas_storyboard_expand, then schedule the remaining requested nodes with canvas_production_plan. Do not repeat the storyboard edit. Previous execution and verified documents: '+JSON.stringify(completed.result):undefined
        await scheduler.finishProduction(work.id,plan.operationId,completed?runtimeDeliveryReceipt(completed):undefined,plan.state === 'succeeded' && !outputs.length ? 'delivery_check_failed' : 'canvas_production_'+plan.state,followUp)
        const state=scheduler.snapshot().works.find(w=>w.id===work.id)?.state
        if(state==='failed'||state==='succeeded')await this.d.notify(plan,String(owner.value.turnId),state==='succeeded'?completed:undefined)
      }
    }
  }
}

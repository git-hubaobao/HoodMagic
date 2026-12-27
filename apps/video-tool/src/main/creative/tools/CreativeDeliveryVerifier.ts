import { productionTargetOutputs } from '../../workflows/CanvasProductionOutputs'
import type { CanvasProductionPlan } from '../../workflows/CanvasProductionPlan'
import { effectiveCreativeDeliveries } from '../CreativeEffectiveDeliveries'
import type { CreativeProjectDeletionBlocker } from '../../../shared/creative/projectDeletion'
import type { CreativeObjectRef, CreativeToolReceipt, CreativeToolScope } from '../../../shared/creative/tools'
import { libraryIdentity, libraryRecord, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { creativeFingerprint } from '../CreativeStore'
import type { CreativeProjectService } from '../CreativeProjectService'
import type { HarnessWork } from '../runtime/HarnessScheduler'
import type { RuntimeToolReceipt } from '../runtime/contracts'

export type CreativeDeliveryProof = Readonly<{
  ref: CreativeObjectRef
  state: 'completed' | 'accepted' | 'outcome_unknown' | 'cancelled' | 'unavailable'
  originals?: readonly Readonly<{ id: string; sha256: string; sizeBytes: number }>[]
  reason?: string
  /** Set only after reading an exact authoritative failed or partially failed native record. */
  terminalFailure?: boolean
}>
export type CreativeDeliveryWork = Pick<HarnessWork, 'projectId' | 'sessionId'> & Readonly<{ id?: string }>
/** Main-only final assessment. A valid container receipt remains valid even
 * when it is not itself substantive creative content. This does not prove a
 * natural-language objective or an unstated adoption destination. */
export type CreativeAggregateDelivery = Readonly<{
  verified: boolean
  delivery: 'not_required' | 'ready' | 'blocked'
  reason?: 'invalid_receipt' | 'no_substantive_content'
}>
export type CreativeDeliveryVerifierPort = Readonly<{
  verify(work: CreativeDeliveryWork, receipt: RuntimeToolReceipt): Promise<boolean>
  aggregate(work: CreativeDeliveryWork, receipts: readonly RuntimeToolReceipt[]): Promise<CreativeAggregateDelivery>
  collect(input: { sourceOperationId: string; scope: CreativeToolScope }): Promise<CreativeToolReceipt>
}>

const same = (a: unknown, b: unknown) => creativeFingerprint(a) === creativeFingerprint(b)
const nonDeliveries = /(?:_cancel|_draft|_preflight|_prepare|_inspect|_read|_list|_search|_preview|_compile|_configuration|_versions|_imports|_available)$/u

/** Main-only: durable tool acknowledgements and actual business objects are both required. */
export class CreativeDeliveryVerifier implements CreativeDeliveryVerifierPort {
  constructor(private readonly d: {
    projects: CreativeProjectService
    inspect(source: CreativeToolReceipt, scope: CreativeToolScope): Promise<readonly CreativeDeliveryProof[]>
    substantive?(source: CreativeToolReceipt, scope: CreativeToolScope): Promise<boolean>
  }) {}

  private async source(operationId: string, scope: CreativeToolScope, allowInactive = false): Promise<CreativeToolReceipt> {
    libraryIdentity(operationId)
    await this.d.projects.requireProject(scope.projectId, !allowInactive)
    if ((await this.d.projects.get('session', scope.sessionId))?.projectId !== scope.projectId) throw new WorkbenchInputError('creative_delivery_scope_invalid', 'The assistant session belongs to another project.')
    const operation = await this.d.projects.get('operation', operationId)
    if (!operation || operation.projectId !== scope.projectId || operation.value.phase !== 'completed' || !libraryRecord(operation.value.scope) || !libraryRecord(operation.value.receipt)) throw new WorkbenchInputError('creative_delivery_receipt_missing', 'The original operation has no durable Main receipt; reconcile that operation without resubmitting.')
    const savedScope = operation.value.scope, saved = operation.value.receipt
    if (savedScope.projectId !== scope.projectId || savedScope.sessionId !== scope.sessionId || savedScope.workItemId !== scope.workItemId || savedScope.operationId !== operationId || saved.operationId !== operationId || saved.projectId !== scope.projectId || saved.sessionId !== scope.sessionId || saved.workItemId !== scope.workItemId || saved.tool !== operation.value.tool || !Array.isArray(saved.artifacts)) throw new WorkbenchInputError('creative_delivery_scope_invalid', 'This receipt was not submitted by the current project, assistant session and work item.')
    return saved as CreativeToolReceipt
  }

  /** Main-only deletion preflight: a received acknowledgement does not prove a
   * terminal task or readable original. No submission or lifecycle mutation occurs. */
  async inspectForDeletion(projectId: string, sessionId?: string): Promise<readonly CreativeProjectDeletionBlocker[]> {
    await this.d.projects.requireProject(projectId, false)
    const blockers: CreativeProjectDeletionBlocker[]=[]
    const producers=new Set(['canvas_generate','chat_text_generate','chat_audio_generate','chat_image_generate','chat_video_generate','storyboard_generate','director_render','animation_render','library_import','library_upload'])
    const operations=await this.d.projects.list('operation',projectId)
    for(const operation of operations){
      const saved=operation.value.receipt, owner=operation.value.scope
      if (sessionId && operation.value.sessionId !== sessionId && (!libraryRecord(owner) || owner.sessionId !== sessionId) && (!libraryRecord(saved) || saved.sessionId !== sessionId)) continue
      if(operation.value.phase!=='completed'||!libraryRecord(saved)||(!producers.has(String(operation.value.tool))&&operation.value.tool!=='harness_delegate')||!['accepted','waiting'].includes(String(saved.phase)))continue
      try{
        const scope=operation.value.scope
        if(!libraryRecord(scope)||typeof scope.projectId!=='string'||typeof scope.sessionId!=='string'||typeof scope.operationId!=='string'||scope.workItemId!==undefined&&typeof scope.workItemId!=='string')throw new Error('Invalid original native operation scope.')
        const source=await this.source(operation.id,scope as CreativeToolScope,true)
        if(source.tool==='harness_delegate'){
          const result=source.result
          if(!libraryRecord(result)||result.workItemId!==operation.id)throw new Error('The accepted delegation has no exact work identity.')
          const work=await this.d.projects.get('work',operation.id)
          const matches=(value:unknown)=>libraryRecord(value)&&value.id===operation.id&&value.projectId===projectId&&value.sessionId===scope.sessionId&&['succeeded','failed','cancelled'].includes(String(value.state))&&value.reviewRequired!==true
          const snapshots=operations.filter(record=>libraryRecord(record.value.snapshot)).map(record=>record.value.snapshot as Record<string,unknown>)
          if(work?.projectId!==projectId||!matches({...work.value,id:work.id,projectId:work.projectId})||!snapshots.some(snapshot=>snapshot.projectId===projectId&&Array.isArray(snapshot.works)&&snapshot.works.some(matches)))throw new Error('The delegated work or its exact terminal scheduler record is unavailable.')
          continue
        }
        const proofs=await this.d.inspect(source,scope as CreativeToolScope)
        if(!proofs.length||proofs.some(proof=>proof.state!=='completed'&&proof.state!=='cancelled'&&proof.terminalFailure!==true))throw new Error('The exact native execution or its original remains unreadable or nonterminal.')
      }catch{
        blockers.push({code:'native_delivery_unreviewed',kind:String(operation.value.tool),id:operation.id,detail:'The accepted native operation needs its exact terminal record and readable completed originals before deletion.'})
      }
    }
    return blockers
  }

  async collect(input: { sourceOperationId: string; scope: CreativeToolScope }): Promise<CreativeToolReceipt> {
    const { scope } = input, source = await this.source(input.sourceOperationId, scope)
    if (source.tool === 'delivery_collect' || nonDeliveries.test(source.tool)) throw new WorkbenchInputError('creative_delivery_source_invalid', 'Collect the original content-producing operation, not a read, cancellation, draft or previous collection.')
    const proofs = await this.d.inspect(source, scope)
    const complete = proofs.length > 0 && proofs.every(proof => proof.state === 'completed' && !proof.terminalFailure)
    const failed=proofs.some(proof=>proof.terminalFailure),available=proofs.filter(proof=>proof.state==='completed'),unknown=proofs.some(proof=>proof.state==='outcome_unknown')
    const phase = complete || failed && !unknown ? 'completed' : unknown ? 'outcome_unknown' : proofs.some(proof => proof.state === 'cancelled') ? 'cancelled' : 'waiting'
    return {
      operationId: scope.operationId, tool: 'delivery_collect', projectId: scope.projectId, sessionId: scope.sessionId,
      ...(scope.workItemId ? { workItemId: scope.workItemId } : {}), phase,
      targets: source.artifacts, artifacts: complete || failed ? available.map(proof => proof.ref) : [], readVersions: [],
      effect:'none',execution:unknown?'outcome_unknown':failed?'failed':complete?'succeeded':phase==='cancelled'?'cancelled':'running',delivery:complete?'ready':failed&&available.length?'partial':failed||unknown||phase==='cancelled'?'blocked':'pending',
      warnings: complete ? [] : ['The original operation has not produced a verified readable delivery. Keep its identity; this collection never resubmits it.'],
      nextActions: complete ? [] : failed ? ['Inspect the known failure and retained successful originals. Any new generation requires an explicit corrected request; polling cannot complete a failed job.'] : ['Inspect the original execution and collect it again using a new read operation after its state changes.'],
      result: { sourceOperationId: source.operationId, sourceTool: source.tool, proofs, terminalFailure:failed },
    }
  }

  async verify(work: CreativeDeliveryWork, receipt: RuntimeToolReceipt): Promise<boolean> {
    try {
      if (receipt.state !== 'completed' || !Array.isArray(receipt.targetRefs) || !receipt.targetRefs.length || typeof receipt.operationId !== 'string') return false
      const scope: CreativeToolScope = { projectId: work.projectId, sessionId: work.sessionId, ...(work.id ? { workItemId: work.id } : {}), operationId: receipt.operationId }
      const operation = await this.d.projects.get('operation', receipt.operationId)
      // The built-in document operation is an atomic creative commit rather than a business journal entry.
      if (!operation) return this.verifyDocument(work, receipt)
      const durable = await this.source(receipt.operationId, scope)
      if(durable.tool==='project_document')return durable.phase==='completed'&&this.verifyDocument(work,receipt)
      if (durable.phase !== 'completed' || !same(durable.artifacts, receipt.targetRefs) || (receipt.tool !== undefined && receipt.tool !== durable.tool)) return false
      if(durable.tool==='canvas_production_plan')return this.verifyProduction(durable)
      let source = durable
      if (durable.tool === 'delivery_collect') {
        if (!libraryRecord(durable.result) || typeof durable.result.sourceOperationId !== 'string') return false
        source = await this.source(durable.result.sourceOperationId, scope)
        if (source.tool === 'delivery_collect' || nonDeliveries.test(source.tool)) return false
      } else if (source.tool!=='editing_preview' && nonDeliveries.test(source.tool)) return false
      const proofs = await this.d.inspect(source, scope)
      return proofs.length > 0 && proofs.every(proof => proof.state === 'completed' && !proof.terminalFailure) && same(proofs.map(proof => proof.ref), durable.artifacts)
    } catch { return false }
  }

  private async verifyProduction(receipt:CreativeToolReceipt){
    const row=await this.d.projects.get<CanvasProductionPlan>('operation','canvas-production-'+creativeFingerprint(receipt.operationId))
    const plan=row?.value
    if(!plan||row?.projectId!==receipt.projectId||plan.kind!=='canvas_production'||plan.state!=='succeeded'||plan.operationId!==receipt.operationId||plan.workItemId!==receipt.workItemId||plan.sessionId!==receipt.sessionId)return false
    const outputs=productionTargetOutputs(plan)
    if(!outputs.length||!same(receipt.artifacts,outputs.map(o=>o.ref)))return false
    for(const workId of new Set(outputs.map(o=>o.workId))){
      if(!workId)return false
      const child=await this.d.projects.get<HarnessWork>('work',workId)
      if(child?.projectId!==receipt.projectId||child.value.sessionId!==receipt.sessionId||child.value.state!=='succeeded'||child.value.reviewRequired||child.value.role==='canvas_production')return false
      const deliveries=effectiveCreativeDeliveries(child.value.deliveries)
      if(deliveries.some(d=>d.tool==='canvas_production_plan')||outputs.some(o=>o.workId===workId&&!deliveries.some(d=>d.operationId===o.operationId)))return false
      if(!(await this.aggregate(child.value,deliveries)).verified)return false
    }
    return true
  }

  async aggregate(work: CreativeDeliveryWork, receipts: readonly RuntimeToolReceipt[]): Promise<CreativeAggregateDelivery> {
    // The caller determines whether this is a discussion or a creation task;
    // objective text is never parsed to infer permission or postconditions.
    if (!receipts.length) return { verified: true, delivery: 'not_required' }
    if (!(await Promise.all(receipts.map(receipt => this.verify(work, receipt)))).every(Boolean)) return { verified: false, delivery: 'blocked', reason: 'invalid_receipt' }
    try {
      for (const receipt of receipts) {
        const scope: CreativeToolScope = { projectId: work.projectId, sessionId: work.sessionId, ...(work.id ? { workItemId: work.id } : {}), operationId: receipt.operationId }
        const operation = await this.d.projects.get('operation', receipt.operationId)
        if (!operation || operation.value.tool === 'project_document') {
          const ref = receipt.targetRefs.find(item => libraryRecord(item) && item.kind === 'document')
          const document = libraryRecord(ref) && typeof ref.id === 'string' ? await this.d.projects.get('document', ref.id) : undefined
          if (document?.projectId === work.projectId && typeof document.value.text === 'string' && document.value.text.trim()) return { verified: true, delivery: 'ready' }
          continue
        }
        let source = await this.source(receipt.operationId, scope)
        if (source.tool === 'canvas_production_plan') return {verified:true,delivery:'ready'}
        if (source.tool === 'delivery_collect') source = await this.source((source.result as { sourceOperationId: string }).sourceOperationId, scope)
        const substantive = this.d.substantive ? await this.d.substantive(source, scope) : (await this.d.inspect(source, scope)).some(proof => proof.state === 'completed' && !proof.terminalFailure && !!proof.originals?.length)
        if (substantive) return { verified: true, delivery: 'ready' }
      }
    } catch { return { verified: false, delivery: 'blocked', reason: 'invalid_receipt' } }
    return { verified: false, delivery: 'blocked', reason: 'no_substantive_content' }
  }

  private async verifyDocument(work: CreativeDeliveryWork, receipt: RuntimeToolReceipt): Promise<boolean> {
    if (receipt.targetRefs.length !== 1 || !libraryRecord(receipt.targetRefs[0])) return false
    const ref = receipt.targetRefs[0]
    if (ref.kind !== 'document' || typeof ref.id !== 'string' || !Number.isSafeInteger(ref.revision)) return false
    const [document, committed] = await Promise.all([
      this.d.projects.get('document', ref.id),
      this.d.projects.store.workbench({ type: 'creativeReceipt', input: { operationId: receipt.operationId } }),
    ])
    return !!document && document.projectId === work.projectId && document.revision === ref.revision && document.value.sourceSessionId === work.sessionId && document.value.sourceWorkItemId === work.id && typeof document.value.text === 'string' && document.value.text.trim().length > 0 && !!committed && libraryRecord(committed.result) && committed.result.documentId === ref.id && committed.result.revision === ref.revision
  }
}

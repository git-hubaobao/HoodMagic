import { z } from 'zod'
import type { RuntimeToolReceipt } from '../creative/runtime/contracts'
import { effectiveCreativeDeliveries } from '../creative/CreativeEffectiveDeliveries'
import type { CanvasProductionJob, CanvasProductionOutput, CanvasProductionPlan } from './CanvasProductionPlan'

const id = z.string().min(1).max(256)
const revision = z.int().nonnegative()
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const ref = z.object({
  kind:z.enum(['storyboard','photocraft','director_scene','director_export','edit_project','animation','library_entry','generation_run','canvas_node']),
  id, revision:revision.optional(), parentId:id.optional()
})
const collection = z.object({
  sourceOperationId:id, sourceTool:z.enum(['canvas_generate','animation_render','director_render']),
  terminalFailure:z.literal(false).optional(),
  proofs:z.array(z.object({
    state:z.literal('completed'), ref, terminalFailure:z.literal(false).optional(),
    originals:z.array(z.object({id,sha256:sha,sizeBytes:z.int().positive()})).min(1)
  })).min(1)
})
const published = z.object({
  entryId:id,placementId:id,placementRevision:revision.optional(),contentId:id,sha256:sha,
  previewId:id.optional(),phase:z.enum(['preview','final']).optional()
})
const dict = (v:unknown): Record<string,unknown> => v && typeof v==='object' ? v as Record<string,unknown> : {}

/** The scheduler has already verified these Main receipts against its native
 * journal. Narrow the proof to this exact work and the requested output port.
 * Never forward arbitrary result fields, user text, byte locations or tokens. */
export function productionOutputs(job:CanvasProductionJob, deliveries:readonly RuntimeToolReceipt[]): CanvasProductionOutput[] {
  const owns = (r:RuntimeToolReceipt) => r.projectId===job.projectId && r.sessionId===job.sessionId && r.workItemId===job.workId
  if (deliveries.some(r=>!owns(r))) return []
  const outputs:CanvasProductionOutput[]=[]
  let document:CanvasProductionOutput | undefined
  for (const receipt of effectiveCreativeDeliveries(deliveries)) {
    if (receipt.state!=='completed' || receipt.execution==='failed' || receipt.delivery==='partial') return []
    const header = {nodeId:job.nodeId,operationId:receipt.operationId,workId:job.workId}
    const refs = receipt.targetRefs.flatMap(v=>{
      const parsed=ref.safeParse(v)
      if (!parsed.success) return []
      const {kind,id,parentId,revision}=parsed.data
      return [{kind,id,...(parentId?{parentId}:{}),...(revision===undefined?{}:{revision})}]
    })
    const owner = refs.find(r=>r.kind===job.target.kind && r.id===job.target.id && r.revision!==undefined &&
      r.revision>=(job.target.revision ?? 0))
    if(job.role==='plugin'){
      const data=dict(receipt.result)
      if(receipt.tool==='plugin_agent_apply'&&owner&&owner.parentId===job.workflowId&&owner.revision===job.expectedGraphRevision+1&&
         data.nodeId===job.nodeId&&data.workflowId===job.workflowId&&data.revision===owner.revision&&typeof data.textHash==='string'){
        document={...header,port:'document',ref:owner,contentHash:data.textHash}
      }
      continue
    }
    if (owner && (!document || owner.revision!>=document.ref.revision!)) document={...header,port:'document',ref:owner}

    if (receipt.tool==='delivery_collect') {
      const parsed=collection.safeParse(receipt.result)
      if (!parsed.success) continue
      const {sourceOperationId,sourceTool,proofs}=parsed.data
      const source=deliveries.find(r=>r.operationId===sourceOperationId && r.tool===sourceTool)
      if (!source) return []
      const result = dict(source.result)
      for (const proof of proofs) {
        const artifact = refs.find(r=>r.kind===proof.ref.kind && r.id===proof.ref.id && r.revision===proof.ref.revision)
        if (!artifact) return []
        let port:CanvasProductionOutput['port'] | undefined
        if (job.action==='generate' && sourceTool==='canvas_generate' && artifact.kind==='generation_run') {
          const run = result.run ? dict(result.run) : result
          if (run.nodeId!==job.nodeId || run.workflowId!==job.workflowId || run.id!==artifact.id ||
              run.mediaKind!==job.mediaKind || (run.expectedNodeRevision!==undefined && run.expectedNodeRevision!==job.expectedGraphRevision)) return []
          port=job.mediaKind
        } else if (job.action==='render') {
          if (sourceTool==='director_render' && job.role==='director' && artifact.kind==='director_export' &&
              result.sceneId===job.target.id && result.id===artifact.id && Number.isSafeInteger(result.sceneRevision)) {
            const sceneRevision=Number(result.sceneRevision)
            if (sceneRevision<(job.target.revision??0)) return []
            document={...header,port:'document',ref:{...job.target,revision:sceneRevision}}
            port=dict(result.snapshot).kind==='video' || result.kind==='video' ? 'video' : 'image'
          } else if (sourceTool==='animation_render' && job.role==='animation' && owner &&
              artifact.id===job.target.id && result.animationId===job.target.id) {
            port=result.format==='png' || dict(result.spec).format==='png' || result.kind==='image' || dict(result.spec).kind==='image' ? 'image' : 'video'
          }
        }
        if (!port) return []
        for (const original of proof.originals) outputs.push({...header,port,ref:artifact,artifactId:original.id,contentHash:original.sha256})
      }
    }
    if (!owner) continue
    const preview = job.inputs.find(i=>i.port==='preview')
    if (job.action==='review' && receipt.tool==='editing_review' && preview?.previewId &&
        dict(receipt.result).approved===true && dict(receipt.result).previewId===preview.previewId &&
        owner.revision===job.target.revision)
      outputs.push({...header,port:'approval',ref:owner,previewId:preview.previewId})
    if (job.action==='preview' && receipt.tool==='editing_preview' ||
        job.action==='deliver' && receipt.tool==='editing_render' ||
        job.action==='render' && job.role==='photocraft' && receipt.tool==='photocraft_publish') {
      const parsed=published.safeParse(receipt.result)
      if (!parsed.success) return []
      const {entryId,placementId,placementRevision,contentId,sha256,previewId,phase}=parsed.data
      const library = refs.find(r=>r.kind==='library_entry' && r.id===entryId && r.parentId===placementId && r.revision!==undefined)
      if (!library) return []
      if (job.action==='preview' && (!previewId || phase!=='preview')) return []
      if (job.action==='deliver' && (!previewId || phase!=='final' || owner.revision!==job.target.revision ||
          preview?.previewId!==previewId || !job.inputs.some(i=>i.port==='approval' && i.previewId===previewId))) return []
      outputs.push({...header,port:job.action==='preview'?'preview':job.action==='deliver'?'video':'image',ref:library,
        artifactId:contentId,contentHash:sha256,...(previewId?{previewId}:{}),...(placementRevision===undefined?{}:{placementRevision})})
    }
  }
  if (job.action==='edit') return document ? [document] : []
  if (!outputs.length || job.action!=='generate' && !document) return []
  if (document && job.action!=='review' && job.action!=='deliver') outputs.push(document)
  return outputs
}

/** Preserve plan order for durable receipts. Each requested target must deliver
 * its own result. Copies of an original cannot satisfy independent image jobs. */
export function productionTargetOutputs(plan: Pick<CanvasProductionPlan, 'targets' | 'steps'>): CanvasProductionOutput[] {
  const remaining = new Set(plan.targets)
  const outputs: CanvasProductionOutput[] = []
  const imageHashes = new Set<string>()
  for (const step of plan.steps) {
    if (!plan.targets.includes(step.nodeId)) continue
    if (!remaining.delete(step.nodeId) || step.state !== 'succeeded') return []
    const delivered = step.outputs.filter(o => o.port !== 'approval' && (step.action !== 'deliver' || o.port === 'video'))
    if (!delivered.length || delivered.some(o => o.nodeId !== step.nodeId)) return []
    if (step.action === 'generate' && step.mediaKind === 'image') {
      const images = delivered.filter(o => o.port === 'image')
      if (!images.length) return []
      for (const image of images) {
        if (!image.contentHash || !sha.safeParse(image.contentHash).success || imageHashes.has(image.contentHash)) return []
        imageHashes.add(image.contentHash)
      }
    }
    outputs.push(...delivered)
  }
  return remaining.size ? [] : outputs
}

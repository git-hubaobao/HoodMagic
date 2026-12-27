import type { GenerationQueryService } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { CanvasPlanScope, CanvasPlanStepState } from '../../shared/creative/canvasPlan'
import { reconcilePlan, type CanvasPlanJournal } from '../workflows/CanvasPlanReceipts'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'

export type WorkerDeliveryReader = { queries: GenerationQueryService; directory: string }
// Inspect only selected, attempted nodes in this selection epoch. Never call
// PlanService.list (which can mutate journals), nor give the worker run IDs,
// prompts, model bindings, upload grants, operation IDs or artifact locators.
export async function workerDeliveries(projects: CreativeProjectService, graph: WorkflowDocument,
  grant: CanvasPlanScope & {writable: readonly string[]}, reader: WorkerDeliveryReader) {
  const selected = new Map(graph.nodes.filter(n => grant.writable.includes(n.id) && n.type.endsWith('_generation')).map(n=>[n.id,n.type]))
  const result = new Map<string,{state:CanvasPlanStepState;verifiedOutputs:number}>()
  if (!selected.size) return result
  const rows = await projects.list('operation',grant.projectId)
  for (const row of rows.filter(r=>r.value.kind==='canvas_plan').sort((a,b)=>b.createdAt.localeCompare(a.createdAt))) {
    const journal = row.value as CanvasPlanJournal, p = journal.receipt
    if (row.projectId!==grant.projectId || p.projectId!==grant.projectId || p.sessionId!==grant.sessionId || p.boardId!==grant.boardId ||
        p.selectionRevision!==grant.selectionRevision || p.workflowId!==graph.id || p.workflowRevision!==graph.revision || p.historical ||
        row.id!==`canvas-plan-${creativeFingerprint(p.operationId)}`) continue
    const steps = p.steps.filter(s => !result.has(s.nodeId) && selected.get(s.nodeId)===`${s.kind}_generation` && s.attempt>0 &&
      journal.attempts.some(a=>a.nodeId===s.nodeId && a.attempt===s.attempt && !a.refused))
    if (!steps.length) continue
    const copy = structuredClone({...journal,receipt:{...p,steps}})
    await reconcilePlan(copy, reader.queries, reader.directory)
    for (const step of copy.receipt.steps) result.set(step.nodeId,{
      state:step.state,verifiedOutputs:step.state==='succeeded'?step.outputRefs.length:0,
    })
    if(result.size===selected.size) break
  }
  return result
}

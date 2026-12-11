import type { CreativeProjectService } from './CreativeProjectService'
import type { CreativeToolApprovals } from './CreativeToolApprovals'
import type { CreativeEffectGateService } from './CreativeEffectGate'

import type { CreativeReviewLocation, CreativeReviewToolLocation } from '../../shared/creative/reviewLocations'
import { creativeConversationEventView } from './CreativeConversationEventView'

/** Read-only provenance. No text/title/time heuristics and no business release. */
export async function creativeReviewLocations(d:{projects:CreativeProjectService;toolApprovals:CreativeToolApprovals;gates:CreativeEffectGateService},projectId:string,sessionId:string):Promise<{items:CreativeReviewLocation[]}> {
  const session=await d.projects.session(sessionId)
  if(session.projectId!==projectId)throw new Error('review_location_scope_invalid')
  const [operations,documents,approvals,gates]=await Promise.all([d.projects.list('operation',projectId),d.projects.list('document',projectId),d.toolApprovals.list(projectId,sessionId,true),d.gates.publicList({projectId,sessionId,includeResolved:true})])
  const turns=new Map<string,string>()
  const approvalIds = new Set(approvals.map(item => item.id))
  const approvalOperations = new Map<string, string>()
  for(const record of operations){
    if (record.projectId === projectId && record.value.kind === 'tool_approval' && approvalIds.has(record.id)) {
      const scope = record.value.scope as { projectId?: unknown; sessionId?: unknown; operationId?: unknown } | undefined
      if (scope?.projectId === projectId && scope.sessionId === sessionId && typeof scope.operationId === 'string') {
        approvalOperations.set(record.id, scope.operationId)
      }
    }
    if(record.value.sessionId===sessionId&&record.value.inputId){turns.set(record.id,record.id);for(const id of Array.isArray(record.value.toolOperationIds)?record.value.toolOperationIds:[])if(typeof id==='string')turns.set(id,record.id)}
    if(record.value.kind==='tool_turn'&&record.value.sessionId===sessionId&&typeof record.value.operationId==='string'&&typeof record.value.turnId==='string')turns.set(record.value.operationId,record.value.turnId)
  }
  // Exact historic event identities remain useful for old records lacking a
  // dedicated tool-turn record. Their payload is never forwarded to Renderer.
  let afterSequence=0
  const positions = new Map<string, CreativeReviewToolLocation | null>()
  for(;;){const page=await d.projects.store.workbench({type:'creativeEvents',input:{projectId,sessionId,eventType:'conversation_projection',afterSequence,limit:1000}})
    for (const event of page) {
      if (event.projectId !== projectId || event.sessionId !== sessionId || event.type !== 'conversation_projection') continue
      const value = creativeConversationEventView(event.data, { projectId, sessionId, sequence: event.sequence })
      if (!value?.partId || value.turnId !== event.operationId) continue
      if (value.type === 'tool_summary') turns.set(value.partId, value.turnId)
      if (value.type !== 'tool_position' || !value.messageId) continue
      const key = JSON.stringify([value.turnId, value.partId, value.tool])
      const previous = positions.get(key)
      if (previous === undefined) positions.set(key, { messageId: value.messageId, partId: value.partId })
      else if (previous?.messageId !== value.messageId) positions.set(key, null)
    }
    if(page.length<1000)break;afterSequence=page.at(-1)!.sequence
  }
  const locate=(id:unknown,fallback:string)=>typeof id==='string'?turns.get(id)??`unlocated:${fallback}`:`unlocated:${fallback}`
  const items: CreativeReviewLocation[] = approvals.map(item => {
    const operationId = approvalOperations.get(item.id)
    const toolLocation = item.turnId && operationId && positions.get(JSON.stringify([item.turnId, operationId, item.toolName]))
    return {
      id: item.id, kind: 'approval', turnId: item.turnId ?? `unlocated:${item.id}`, pending: item.status === 'pending',
      ...(toolLocation ? { toolLocation } : {}),
    }
  })
  for(const gate of gates)items.push({id:gate.id,kind:'gate',turnId:gate.value.unknownEffects.map(effect=>turns.get(effect.operationId)).find(Boolean)??`unlocated:${gate.id}`,pending:gate.value.active})
  for(const document of documents)if(document.value.kind==='decision'&&document.value.sessionId===sessionId)items.push({id:document.id,kind:'decision',turnId:typeof document.value.rootTurnId==='string'?locate(document.value.rootTurnId,document.id):locate(document.value.requestedByOperationId,document.id),pending:document.value.status==='pending'||document.value.reviewRequired===true})
  return {items}
}

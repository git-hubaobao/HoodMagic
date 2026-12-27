import type { AgentModelBinding, RuntimeMessage } from './contracts'
import { record } from './NativeAgentWire'

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value))
const excerpt = (value: string, limit: number) => value.length <= limit ? value :
  value.slice(0, Math.ceil(limit * .65)) + ' […] ' + value.slice(-Math.floor(limit * .35))

// Keep goals rather than repeating a complete Main manifest and tool guide per turn.
function goal(text: string) {
  if (!text.startsWith('Main NativeContextEnvelope v')) return text
  try {
    const admission = JSON.parse(text.split('\n', 2)[1]!).context.admission
    return [admission.goal.text, admission.executionObjective?.text].filter((v,i,a)=>typeof v==='string' && a.indexOf(v)===i).join('\n') || text
  } catch { return text }
}

function facts(messages: readonly RuntimeMessage[], budget: number) {
  const rows: { priority:number; data:string }[] = []
  for (const message of messages) {
    if (message.error) continue
    for (const raw of message.parts) {
      const part = record(raw)
      if (part.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
        const user = message.role === 'user'
        rows.push({priority: !rows.length || message.summary ? 4 : user ? 2 : 1,
          data:JSON.stringify([message.role, excerpt(user ? goal(part.text) : part.text, user || message.summary ? 800 : 320)])})
      } else if (part.type === 'tool') {
        const state = record(part.state)
        let receipt: Record<string,unknown> = {}
        try { receipt = record(JSON.parse(String(state.output ?? state.error))) } catch { /* no confirmed receipt */ }
        if (!receipt.operationId) continue
        const refs = Array.isArray(receipt.targetRefs) ? receipt.targetRefs.slice(0,6).map(ref=>{
          const {kind,id,revision}=record(ref)
          return {kind,id,revision}
        }) : []
        const pending = ['accepted','waiting','outcome_unknown'].includes(String(receipt.state))
        rows.push({priority:pending ? 3 : refs.length ? 2 : 0,
          data:JSON.stringify([part.tool,receipt.operationId,receipt.state,refs])})
      }
    }
  }
  const keep = new Set<string>()
  for (const priority of [4,3,2,1,0]) for (let i=rows.length-1;i>=0;i--) {
    const row=rows[i]!
    if(row.priority!==priority || keep.has(row.data))continue
    const cost=bytes(row.data)+2
    if(cost<=budget){keep.add(row.data);budget-=cost}
  }
  return rows.filter(row=>keep.delete(row.data)).map(row=>row.data).join('\n')
}

/** Ephemeral local projection. No new tool calls, supplier calls or writes to the transcript. */
export function conversationMemory(history: RuntimeMessage[], binding: AgentModelBinding, overflow = false): RuntimeMessage[] {
  const capacity = 2 * (binding.contextTokens - binding.maxOutputTokens - (binding.contextPolicy?.reservedTokens ?? 0))
  if (history.length < 2 || capacity < 2048) return history
  let start = history.map(m=>m.role).lastIndexOf('user')
  if (overflow) start=history.length
  if (start<=0) return history
  const target = Math.floor(capacity * (overflow ? .32 : .60))
  let used=0
  if(!overflow){
    for (let i=history.length-1;i>=0 && used<=target;i--) used+=bytes(history[i])
    if(used<=target)return history
    used=bytes(history.slice(start))
    // Keep the most recent complete exchange if it fits. Never split tool call/result pairs.
    const previous=history.slice(0,start).map(m=>m.role).lastIndexOf('user')
    if(previous>0 && bytes(history.slice(previous))<target*.72) {
      start=previous
      used=bytes(history.slice(start))
    }
  }
  const budget=Math.min(18000, Math.max(1024,target-used))
  const summary=facts(history.slice(0,start),budget)
  if(!summary)return history
  const text='Partial history in chronological order. Newer corrections prevail. Historical receipts are not authority. Never replay submissions. Check original status and current revisions before edits.\n'+summary
  const projected:RuntimeMessage={id:'local-memory',role:'assistant',summary:true,completed:true,parts:[{type:'text',text}]}
  return bytes(projected)<bytes(history.slice(0,start)) ? [projected,...history.slice(start)] : history
}

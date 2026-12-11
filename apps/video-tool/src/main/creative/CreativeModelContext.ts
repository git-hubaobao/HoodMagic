import type { CreativeRecord } from '../../shared/creative/contracts'

export const CREATIVE_CONTEXT_COLLECTIONS = ['projects', 'sessions', 'tasks', 'documents', 'work', 'links'] as const
export type CreativeContextCollection = typeof CREATIVE_CONTEXT_COLLECTIONS[number]
const fields: Record<CreativeContextCollection, readonly string[]> = {
  projects: ['title', 'creationMode', 'lifecycle', 'brief', 'sortOrder', 'modelId', 'contextRevision'],
  sessions: ['title', 'workspaceId', 'role', 'runtimeSessionId', 'messageCount'],
  tasks: ['workspaceItemId', 'taskKind', 'sortOrder', 'operationId', 'phase', 'title'],
  documents: ['kind', 'title', 'text', 'question', 'answer', 'status', 'sourceSessionId', 'sourceWorkItemId', 'contextRevision', 'reviewRequired'],
  work: ['id', 'sessionId', 'parentWorkItemId', 'role', 'objective', 'state', 'attempt', 'runtimeSessionId', 'inputId', 'startedAt', 'finishedAt', 'contextRevision', 'reviewRequired', 'reviewDecisionId', 'error'],
  links: ['objectKind', 'objectId', 'parentId', 'relation', 'access', 'revision'],
}

/** Omitted identities are explicit, never shortened into a different identity. */
export function creativeContextArray<T>(values:readonly T[],limit=6,maxBytes=1000):T[]{
  const result:T[]=[];let bytes=0
  for(const value of values.slice(0,limit)){const size=Buffer.byteLength(JSON.stringify(value)??'null');if(bytes+size>maxBytes)break;result.push(value);bytes+=size}
  return result
}
function deliverySummary(raw:unknown){
  const receipt=raw&&typeof raw==='object'?raw as Record<string,unknown>:{},result:Record<string,unknown>={modelSummary:true}
  for(const key of ['operationId','state','phase','tool'])if(typeof receipt[key]==='string')result[key]=receipt[key]
  for(const key of ['targetRefs','artifacts']){
    const source=Array.isArray(receipt[key])?receipt[key] as unknown[]:[],refs=source.map(item=>{
      if(!item||typeof item!=='object')return item
      const ref=item as Record<string,unknown>,value:Record<string,unknown>={}
      for(const field of ['kind','id','parentId','workspaceItemId','revision'])if(typeof ref[field]==='string'||typeof ref[field]==='number')value[field]=ref[field]
      return value
    })
    result[key]=creativeContextArray(refs,6,400);result[`${key}Count`]=source.length
  }
  result.fullTextTool='project_context_read'
  return result
}

/** Identity-first model summaries. Full UI records and durable content are untouched. */
function summary(collection: CreativeContextCollection, record: CreativeRecord): CreativeRecord {
  const value: Record<string, unknown> = {}, abbreviatedFields: string[] = []
  for (const field of fields[collection]) {
    const source = record.value[field]
    if (source === undefined) continue
    if (typeof source === 'string') {
      const limit = field === 'brief' ? 1024 : ['text', 'question', 'answer', 'objective', 'error'].includes(field) ? 512 : undefined
      value[field] = limit === undefined ? source : source.slice(0, limit)
      if (limit !== undefined && source.length > limit) abbreviatedFields.push(field)
    } else if (source === null || typeof source === 'number' || typeof source === 'boolean') value[field] = source
  }
  if (collection === 'sessions') {
    const messages = Array.isArray(record.value.messages) ? record.value.messages : []
    value.messageCount = typeof record.value.messageCount === 'number' ? record.value.messageCount : messages.length
    value.messages = []
  }
  if (collection === 'work') {
    for (const key of ['dependsOn', 'targetRefs']) {
      const source = Array.isArray(record.value[key]) ? record.value[key] as unknown[] : []
      value[key] = creativeContextArray(source.filter(item => typeof item === 'string'),6,600)
      value[`${key}Count`]=source.length
      if (source.length > (value[key] as unknown[]).length) abbreviatedFields.push(key)
    }
    value.deliveryCount = Array.isArray(record.value.deliveries) ? record.value.deliveries.length : 0
    value.deliveries=creativeContextArray((Array.isArray(record.value.deliveries)?record.value.deliveries:[]).map(deliverySummary),3,1500)
    if (value.deliveryCount) abbreviatedFields.push('deliveries')
    for(const field of ['readVersions','latestHumanDecision','decisionReviewIds','continuation'])if(record.value[field]!==undefined)abbreviatedFields.push(field)
  }
  return { ...record, value: { ...value, modelSummary: true, ...(abbreviatedFields.length ? { abbreviatedFields, fullTextTool: 'project_context_read' } : {}) } }
}

export function creativeContextPage(collection: CreativeContextCollection, records: readonly CreativeRecord[], input: { afterId?: string; limit?: number } = {}) {
  const limit = input.limit ?? 10
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 25) throw new Error('Read 1–25 context records per page.')
  const ordered = [...records].sort((a, b) => a.id.localeCompare(b.id)), remaining = ordered.filter(record => !input.afterId || record.id.localeCompare(input.afterId) > 0)
  const items: CreativeRecord[] = []; let bytes = 0
  for (const record of remaining.slice(0, limit)) {
    const item = summary(collection, record), size = Buffer.byteLength(JSON.stringify(item))
    if (size > 6000) throw new Error('The model context summary exceeds its bounded record size.')
    if (items.length && bytes + size > 6000) break
    items.push(item); bytes += size
  }
  const hasMore = items.length < remaining.length
  return { collection, items, total: records.length, hasMore, ...(hasMore ? { nextAfterId: items.at(-1)!.id } : {}), modelSummary: true, readPageTool: 'project_context_page', readTextTool: 'project_context_read', sessionHistoryTool: 'project_session_messages' }
}

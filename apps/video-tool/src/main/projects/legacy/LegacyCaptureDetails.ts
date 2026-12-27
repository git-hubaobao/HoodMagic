import type { DatabaseSync } from 'node:sqlite'
import type { CreativeRecord, CreativeSession } from '../../../shared/creative/contracts'
import { SqliteCreativeStore } from '../../creative/CreativeStore'
import { legacyProse } from './LegacyHistory'

export const legacyReadable = new Set(['brief','text','note','decision','legacy_project_history'])
type Issue = { id: string; reason: string }
type Reference = { kind: string; id: string; parentId?: string; objectKind?: string; revision?: number; workflowId?: string; nodeId?: string; projectId?: string; sessionId?: string; label?: string }
type Inventory = { roots: Map<string,string>; workflows: Map<string,string>; nodes: Map<string, Set<string>>; books: Set<string> }
const safeId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_][a-zA-Z0-9_.:-]{0,255}$/u.test(id) && legacyProse(id) === id

// Store prose and verified relationships only. None of the original runtime
// scopes, execution receipts, workspace grants or queued actions are installed.
export function legacyCaptureDetails(db: DatabaseSync, projectId: string, inventory: Inventory, issues: Issue[]) {
  const { roots, workflows, nodes, books } = inventory
  const store = new SqliteCreativeStore(db, () => { throw new Error('Read-only legacy project.') })
  const list = (kind: CreativeRecord['kind']) => {
    const rows = store.list({ kind, projectId, limit: 1000 })
    if (rows.length === 1000) issues.push({ id: projectId, reason: 'unresolved-project-' + kind })
    return rows
  }
  const notes: { id: string; title: string; text: string }[] = []
  const documents = list('document'), sessions = list('session') as readonly CreativeSession[]
  const belongs = (kind: string, id: string, parent?: string) => {
    if (!safeId(id)) return false
    switch (kind) {
      case 'task': return roots.has(id)
      case 'document': return documents.some(d => d.id === id)
      case 'workflow': return workflows.has(id)
      case 'canvas_node': return safeId(parent) && !!nodes.get(parent)?.has(id)
      case 'storyboard': case 'storyboard_book': return books.has(id)
      default: return false
    }
  }
  for (const d of documents) {
    const kind = String(d.value.documentKind)
    const history = kind === 'imported_chat_history' || kind === 'chat_media_history'
    if (history ? roots.get(String(d.value.workspaceItemId)) !== 'chat' :
      !legacyReadable.has(kind) || typeof d.value.text !== 'string' || Object.keys(d.value).some(k => !['documentKind','text','title'].includes(k))) {
      issues.push({ id: d.id, reason: 'unresolved-project-document' })
    }
  }
  for (const session of sessions) {
    const lines: string[] = []
    const describe = (message: string, ref: Reference) => {
      const selection = ref.kind === 'canvas_selection'
      const kind = selection ? 'canvas_node' : ref.kind === 'object' ? ref.objectKind ?? '' : ref.kind
      const id = selection ? ref.nodeId ?? '' : ref.id, parent = selection ? ref.workflowId : ref.parentId
      if (!belongs(kind, id, parent) || (selection && (ref.projectId !== projectId || ref.sessionId !== session.id))) {
        issues.push({ id: session.id, reason: 'unresolved-session-reference' })
        return
      }
      lines.push([legacyProse(message), kind, parent ? legacyProse(parent) : '', id, ref.label ? legacyProse(ref.label) : '',
        Number.isSafeInteger(ref.revision) ? 'r' + ref.revision : ''].filter(Boolean).join(' · '))
    }
    if (session.value.role !== 'primary') issues.push({ id: session.id, reason: 'unresolved-session-reference' })
    for (const ref of session.value.draftContext ?? []) describe('草稿',ref)
    for (const message of session.value.messages) {
      if (['running','queued','reconciliation_required'].includes(message.status ?? '')) issues.push({ id: message.id, reason: 'unresolved-project-operation' })
      for (const ref of [...message.refs ?? [], ...message.inputReferences ?? []]) describe(message.id, ref)
      const parts = message.parts?.map(p => p.text).join('')
      if (parts && parts !== message.text) lines.push(legacyProse(message.id) + ' · ' + legacyProse(parts))
      if (message.editOfMessageId) lines.push(legacyProse(message.id) + ' · 编辑自 ' + legacyProse(message.editOfMessageId))
    }
    if (lines.length) notes.push({ id: 'session:' + session.id, title: '会话历史引用', text: [legacyProse(session.value.title), ...lines].join('\n') })
  }
  const links = []
  for (const link of list('link')) {
    const { objectKind, objectId, parentId, access, relation, unlinkedAt } = link.value
    if (unlinkedAt) continue
    if (typeof objectKind !== 'string' || !['storyboard','storyboard_book','workflow','canvas_node'].includes(objectKind) ||
        typeof objectId !== 'string' || (parentId !== undefined && typeof parentId !== 'string') || !belongs(objectKind,objectId,parentId) ||
        (access !== 'write' && access !== 'read') || (relation !== 'owned' && relation !== 'linked')) {
      issues.push({ id: link.id, reason: 'unresolved-project-link' })
      continue
    }
    links.push({ id: link.id, objectKind, objectId, parentId, access, relation, createdAt: link.createdAt, updatedAt: link.updatedAt })
  }
  for (const kind of ['work','operation','continuation'] as const) for (const row of list(kind)) {
    const value = row.value, status = String(value.state ?? value.phase)
    const terminal = ['completed','succeeded','failed','cancelled'].includes(status)
    const simple = kind === 'work' ? typeof value.objective === 'string' && Array.isArray(value.deliveries) && !value.deliveries.length &&
      !value.continuation && !value.latestHumanDecision && Array.isArray(value.targetRefs) && !value.targetRefs.length :
      kind === 'operation' && ['canvas_parent_request','tool_turn','native_module_load','shot_child_claim'].includes(String(value.kind)) &&
      (value.kind !== 'canvas_parent_request' || (roots.get(String(value.boardId)) === 'canvas' && typeof value.text === 'string'))
    if (!terminal || !simple || !safeId(row.id) || (value.sessionId && !sessions.some(s => s.id === value.sessionId))) {
      issues.push({ id: row.id, reason: 'unresolved-project-' + kind })
      continue
    }
    const lines = [row.id, status, value.sessionId, value.boardId, value.workItemId, value.objective, value.text]
    notes.push({ id: kind + ':' + row.id, title: kind === 'work' ? '历史工作' : '历史操作', text: lines.filter((v): v is string => typeof v === 'string').map(legacyProse).join('\n') })
  }
  return { notes, links }
}

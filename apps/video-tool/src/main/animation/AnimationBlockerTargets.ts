import type { DatabaseSync } from 'node:sqlite'
import type { AnimationBlockerTarget } from '../../shared/animation/contracts'

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const json = (value: unknown): Record<string, unknown> => record(JSON.parse(String(value)))

/** Safe navigation facts only. No operation is resumed, reconciled or replayed. */
export function animationAssistantBlockerTarget(db: DatabaseSync, projectId: unknown, value: Record<string, unknown>, documentId?: string): AnimationBlockerTarget | undefined {
  if (typeof projectId !== 'string' || !db.prepare('SELECT id FROM creative_project WHERE id=?').get(projectId)) return undefined
  const scope = record(value.scope)
  let sessionId = value.sessionId ?? value.sourceSessionId ?? scope.sessionId ?? (value.level === 'session' ? value.targetId : undefined)
  const workId = value.workItemId ?? value.sourceWorkItemId ?? scope.workItemId ?? (value.level === 'work' ? value.targetId : undefined)
  if (typeof sessionId !== 'string' && typeof workId === 'string') {
    const work = db.prepare('SELECT value_json FROM creative_work WHERE id=? AND project_id=?').get(workId, projectId)
    if (work) sessionId = json(work.value_json).sessionId
  }
  const session = typeof sessionId === 'string' ? db.prepare('SELECT id FROM creative_session WHERE id=? AND project_id=?').get(sessionId, projectId) : undefined
  return { kind: 'assistant', projectId, ...(session ? { sessionId: String(session.id) } : {}), ...(documentId ? { documentId } : {}) }
}

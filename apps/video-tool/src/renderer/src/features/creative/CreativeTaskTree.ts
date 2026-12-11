import type { CreativeSession, CreativeTask } from '../../../../shared/creative/contracts'

/** Only a persisted, exact primary-session identity establishes a tree parent.
 * Historical or unresolved records remain accessible at project scope. */
export function creativeTaskTree(tasks: readonly CreativeTask[], sessions: readonly CreativeSession[], projectId: string) {
  const known = new Set(sessions.filter(session => session.projectId === projectId && session.value.role === 'primary').map(session => session.id))
  const bySession = new Map<string, CreativeTask[]>(), projectTasks: CreativeTask[] = []
  for (const task of tasks) {
    if (task.projectId !== projectId) continue
    const sessionId = task.value.sessionId
    if (typeof sessionId === 'string' && known.has(sessionId)) bySession.set(sessionId, [...bySession.get(sessionId) ?? [], task])
    else projectTasks.push(task)
  }
  return { bySession, projectTasks }
}

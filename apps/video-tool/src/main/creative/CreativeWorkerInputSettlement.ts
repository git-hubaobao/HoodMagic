import type { CreativeProjectService } from './CreativeProjectService'
import type { HarnessWork } from './runtime/HarnessScheduler'
import type { RuntimeMessage } from './runtime/contracts'
import { authoritativeCasProof } from '../persistence/AuthoritativeCasRefusal'

/** A completed model input and a waiting media work item are separate facts.
 * Persist only the exact input's known final reply; never settle its tools,
 * media continuation, human review, or unknown-effect gate here. */
export async function settleCreativeWorkerInput(projects: CreativeProjectService, input: {
  projectId: string; runtimeKey: string; work: HarnessWork; messages: readonly RuntimeMessage[]
}): Promise<void> {
  const { projectId, runtimeKey, work, messages } = input
  const index = messages.findIndex(message => message.id === work.inputId && message.role === 'user')
  const following = index < 0 ? [] : messages.slice(index + 1)
  const nextInput = following.findIndex(message => message.role === 'user')
  const turn = nextInput < 0 ? following : following.slice(0, nextInput)
  const final = turn.filter(message => message.role === 'assistant').at(-1)
  if (!final?.completed || final.parentId !== undefined && final.parentId !== work.inputId
    || turn.some(message => message.error) || !work.runtimeSessionId) return
  for (let attempt = 0; ; attempt++) {
    const owner = await projects.get('operation', `delegate-turn:${work.id}`)
    const id = typeof owner?.value.runtimeContinuationTurnId === 'string' ? owner.value.runtimeContinuationTurnId : owner?.id
    if (!id) return
    const [record, currentWork, session] = await Promise.all([
      projects.get('operation', id), projects.get('work', work.id), projects.get('session', work.sessionId),
    ])
    if (!record || record.projectId !== projectId || record.value.phase !== 'running' || record.value.stopRequested
      || record.value.sessionId !== work.sessionId || record.value.workItemId !== work.id || record.value.inputId !== work.inputId
      || record.value.runtimeKey !== runtimeKey || record.value.runtimeSessionId !== work.runtimeSessionId
      || !currentWork || currentWork.projectId !== projectId || currentWork.value.sessionId !== work.sessionId || currentWork.value.inputId !== work.inputId
      || currentWork.value.runtimeSessionId !== work.runtimeSessionId || !['running', 'waiting_generation'].includes(String(currentWork.value.state))
      || !session || session.projectId !== projectId || session.value.paused || session.value.lifecycle === 'archived') return
    try {
      await projects.commit(`${id}:input-settled:${work.inputId}`, { id, inputId: work.inputId, runtimeKey }, [{
        kind: 'operation', id, projectId, expectedRevision: record.revision,
        value: { ...record.value, phase: 'completed', inputCompletedAt: new Date().toISOString() },
      }], null, undefined, [
        { kind: 'work', id: currentWork.id, projectId, expectedRevision: currentWork.revision },
        { kind: 'session', id: session.id, projectId, expectedRevision: session.revision },
      ])
      return
    } catch (error) { if (attempt >= 7 || authoritativeCasProof(error)?.source !== 'creative') throw error }
  }
}

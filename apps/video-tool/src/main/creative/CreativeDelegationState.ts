import type { CreativeAssistantError, CreativeRecord, CreativeRunState } from '../../shared/creative/contracts'
import type { GoalEvaluation } from './CreativeGoalTypes'
import type { CreativeInputDeliveryAssessment } from './CreativeInputDeliveryAssessment'

export function creativeDelegationCompletion(delivery: CreativeInputDeliveryAssessment, goal: GoalEvaluation | undefined): CreativeRunState {
  if (delivery.reason === 'outcome_unknown' || goal?.conditions.some(condition => condition.code === 'native_outcome_unknown')) return 'reconciliation_required'
  if (delivery.delivery === 'pending') return 'waiting_media'
  if (!delivery.verified || (goal && !goal.complete)) return 'waiting_user'
  return 'completed'
}

// A top-level delegation and its scheduler work share the Main operation ID.
// Worker inputs and generation grandchildren are not primary conversation turns.
export function creativeDelegationState(turn: CreativeRecord | undefined, works: readonly CreativeRecord[]): CreativeRunState | 'workers_succeeded' | undefined {
  if (!turn || turn.value.workItemId || !Array.isArray(turn.value.toolOperationIds)) return
  const ids = new Set(turn.value.toolOperationIds)
  const owned = works.filter(work => ids.has(work.id) && work.projectId === turn.projectId &&
    work.value.sessionId === turn.value.sessionId && !work.value.parentWorkItemId)
  if (!owned.length) return
  const states = new Set(owned.map(work => work.value.state))
  if (states.has('reconciliation_required')) return 'reconciliation_required'
  if (states.has('waiting_generation')) return 'waiting_media'
  if (states.has('running') || states.has('ready') || states.has('queued')) return 'running'
  if (states.has('failed')) return 'failed'
  if (states.has('cancelled') || states.has('paused')) return 'paused'
  if (states.has('waiting_user') || owned.some(work => work.value.reviewRequired)) return 'waiting_user'
  if (states.has('waiting_dependency')) return 'running'
  return states.size === 1 && states.has('succeeded') ? 'workers_succeeded' : 'waiting_user'
}

export const creativeDelegationFailure: CreativeAssistantError = {
  code: 'creative_delegation_failed', scope: 'session', retryable: false,
  messageZh: '有子任务未通过交付检查。已保存的成果仍可使用，请在任务面板查看失败原因。',
  messageEn: 'A subtask failed its delivery check. Saved work is still available. Check the task panel for details.',
}

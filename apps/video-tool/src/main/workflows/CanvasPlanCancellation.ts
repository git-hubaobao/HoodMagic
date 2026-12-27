import { isTerminalGenerationRun } from '@hoodmagic/generation-core'
import type { CanvasPlanReceipt, CanvasPlanStep } from '../../shared/creative/canvasPlan'
import { creativeFingerprint } from '../creative/CreativeStore'
import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { active, matchesRun, summarize, uncertain, type CanvasPlanAttempt, type CanvasPlanJournal } from './CanvasPlanReceipts'

export const commandFor = (operationId: string, nodeId: string, attempt: number) =>
  `generate-plan-${creativeFingerprint([operationId, nodeId, attempt])}`

const unsubmitted = (s: CanvasPlanStep) => s.state === 'ready' || s.state === 'blocked'
export const hasPendingApproval = (plan: CanvasPlanReceipt) => !!plan.fingerprint || plan.steps.some(unsubmitted)
export function withdraw(plan: CanvasPlanReceipt) {
  const { fingerprint: _discard, ...rest } = plan
  const budget = plan.fingerprint ? { maxCalls: 0, uploadNodeIds: [] } : plan.budget
  return summarize({ ...rest, budget, cancelRequested: true, steps: plan.steps.map(step => unsubmitted(step)
    ? { ...step, state: 'cancelled', diagnostics: ['已撤回，未提交。 / Withdrawn before submission.'] } : step) })
}

/** Never infer ownership from a node's latest run or from a caller-supplied ID. */
export function cancellationClaim(journal: CanvasPlanJournal, step: CanvasPlanStep) {
  if (!active(step) || !step.runId) return
  const claim = journal.attempts.find(a => a.nodeId === step.nodeId && a.attempt === step.attempt)
  if (!claim || claim.refused || claim.cancelClaimed || claim.runId !== step.runId ||
      claim.commandId !== commandFor(journal.receipt.operationId, step.nodeId, step.attempt) ||
      !journal.approvals.some(a => a.fingerprint === claim.fingerprint && a.nodeIds.includes(step.nodeId))) return
  return claim
}

export async function cancellableRun(host: GenerationRuntimeHost, plan: CanvasPlanReceipt, step: CanvasPlanStep, claim: CanvasPlanAttempt) {
  try {
    const run = await host.queries.getCommandRun(plan.workflowId, claim.commandId)
    if (!run || run.id !== step.runId || run.id !== claim.runId || !matchesRun(run, plan, step, claim) ||
        uncertain(run) || isTerminalGenerationRun(run)) return
    // Native image/video cancellation requires a bound provider task. Text and
    // audio executors also support stopping local work without a remote task.
    if ((run.mediaKind === 'image' || run.mediaKind === 'video') &&
        (!run.providerBinding?.providerTaskId || !['queued', 'running'].includes(run.status))) return
    if (run.mediaKind === 'audio' && run.providerBinding && run.status !== 'finalizing') return
    if ((await host.executionActionsFor(run)).canCancel) return run
  } catch { /* No verifiable native capability. Do not guess or affect siblings. */ }
}

export async function canCancelPlan(host: GenerationRuntimeHost, journal: CanvasPlanJournal) {
  if (hasPendingApproval(journal.receipt)) return true
  for (const step of journal.receipt.steps) {
    const claim = cancellationClaim(journal, step)
    if (claim && await cancellableRun(host, journal.receipt, step, claim)) return true
  }
  return false
}

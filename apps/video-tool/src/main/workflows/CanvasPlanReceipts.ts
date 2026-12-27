import { generationArtifactOrigin, type GenerationQueryService, type GenerationRun } from '@hoodmagic/generation-core'
import type { CreativeRecord } from '../../shared/creative/contracts'
import type { CanvasPlanBudget, CanvasPlanOutput, CanvasPlanReceipt, CanvasPlanStep } from '../../shared/creative/canvasPlan'
import { createControlledGenerationArtifactPathResolver, readControlledGenerationTextArtifact } from '../features/generation/sqlite/ControlledGenerationArtifactPathResolver'

export type CanvasPlanAttempt = {
  nodeId: string; attempt: number; commandId: string; fingerprint: string; inputFingerprint: string
  runId?: string; refused?: true; cancelClaimed?: true
}
export type CanvasPlanJournal = {
  kind: 'canvas_plan'; requestHash: string; receipt: CanvasPlanReceipt
  attempts: CanvasPlanAttempt[]; approvals: { fingerprint: string; budget: CanvasPlanBudget; nodeIds: string[] }[]
}
export const uncertain = (run: GenerationRun) => run.status === 'submission_unknown' || run.status === 'interrupted' ||
  /unknown|uncertain|indeterminate/i.test(run.error?.code ?? '') ||
  (run.status === 'failed' && (run.artifactIds.length > 0 || run.error?.recoveryAvailable === true))
export const busy = (run: GenerationRun) => uncertain(run) || !['failed', 'cancelled', 'succeeded'].includes(run.status)
export const active = (s: CanvasPlanStep) => ['accepted', 'running', 'retrieving'].includes(s.state)
export function otherPendingNodes(plan: CanvasPlanReceipt, records: readonly CreativeRecord[]) {
  const ids = new Set<string>()
  for (const record of records) {
    if (record.projectId !== plan.projectId || record.value.kind !== 'canvas_plan') continue
    const p = record.value.receipt as CanvasPlanReceipt
    if (p.workflowId !== plan.workflowId || p.operationId === plan.operationId) continue
    for (const step of p.steps) if (active(step) || step.state === 'unknown') ids.add(step.nodeId)
  }
  return ids
}
export const canPrepare = (s: CanvasPlanStep, steps: readonly CanvasPlanStep[]) =>
  ['failed', 'ready', 'blocked', 'rejected'].includes(s.state) && s.dependsOn.every(id => steps.some(t => t.nodeId === id && t.state === 'succeeded'))

export function summarize(plan: CanvasPlanReceipt): CanvasPlanReceipt {
  const { steps, fingerprint } = plan
  const some = (state: CanvasPlanStep['state']) => steps.some(s => s.state === state)
  const state = fingerprint ? 'ready' : some('unknown') ? 'unknown' : steps.some(active) ? 'running'
    : steps.every(s => s.state === 'succeeded') ? 'succeeded' : some('succeeded') ? 'partial'
    : some('failed') ? 'failed' : some('cancelled') ? 'cancelled' : 'rejected'
  return { ...plan, state, canResume: !plan.cancelRequested && !fingerprint && steps.some(s => canPrepare(s, steps)) }
}
export function matchesRun(run: GenerationRun, plan: CanvasPlanReceipt, step: CanvasPlanStep, claim: CanvasPlanAttempt) {
  return claim.nodeId === step.nodeId && !!run.id && (!step.runId || step.runId === run.id) && (!claim.runId || run.id === claim.runId) &&
    run.commandId === claim.commandId && run.workflowId === plan.workflowId &&
    run.nodeId === step.nodeId && run.expectedNodeRevision === plan.workflowRevision && run.mediaKind === step.kind &&
    (!run.purpose || run.purpose === 'generation') && run.owner?.kind === 'canvas' && run.owner.workspaceItemId === plan.boardId &&
    run.owner.workflowId === plan.workflowId && run.owner.nodeId === step.nodeId
}

/** A successful transport is not a delivery. Verify the owned originals and never expose locators. */
async function originals(queries: GenerationQueryService, directory: string, run: GenerationRun) {
  const refs: CanvasPlanOutput[] = []
  const resolve = createControlledGenerationArtifactPathResolver(directory)
  for (const artifact of await queries.getArtifacts(run.id)) {
    if (generationArtifactOrigin(artifact) !== 'provider_generation' || !run.artifactIds.includes(artifact.id) || artifact.runId !== run.id || artifact.workflowId !== run.workflowId ||
        artifact.nodeId !== run.nodeId || artifact.mediaKind !== run.mediaKind || artifact.availability !== 'available') continue
    const valid = artifact.mediaKind === 'text' ? await readControlledGenerationTextArtifact(directory, artifact)
      : artifact.locator.kind === 'controlled_local' && await resolve(artifact)
    if (valid) refs.push({ runId: run.id, artifactId: artifact.id, outputIndex: artifact.outputIndex })
  }
  return refs.length === run.artifactIds.length && new Set(refs.map(r => r.artifactId)).size === refs.length &&
    !run.outputSummary?.failedOutputCount ? refs : []
}
export async function reconcilePlan(journal: CanvasPlanJournal, queries: GenerationQueryService, directory: string) {
  const { receipt, attempts } = journal
  const steps: CanvasPlanStep[] = []
  for (const step of receipt.steps) {
    const claim = attempts.find(a => a.nodeId === step.nodeId && a.attempt === step.attempt)
    if (step.attempt === 0 || claim?.refused) { steps.push(step); continue }
    const unknown: CanvasPlanStep = { ...step, state: 'unknown', outputRefs: [], diagnostics: [claim?.cancelClaimed
      ? '取消结果待核对，不会重发。 / Cancellation unconfirmed; no resubmission.'
      : '待核对原回执，不会重发。 / Check the original run; no resubmission.'] }
    try {
      if (!claim) { steps.push(unknown); continue }
      const run = await queries.getCommandRun(receipt.workflowId, claim.commandId)
      if (!run || !matchesRun(run, receipt, step, claim)) { steps.push(unknown); continue }
      claim.runId = run.id
      const current = { ...step, runId: run.id, outputRefs: [], diagnostics: [] }
      if (claim.cancelClaimed ? busy(run) : uncertain(run)) steps.push({ ...unknown, runId: run.id })
      // A retry draft is valid only while its prior command remains a proven
      // failure. Reconcile a late original instead of buying a replacement.
      else if (run.status === 'failed' && (step.state === 'ready' || step.state === 'rejected')) steps.push(step)
      else if (run.status === 'succeeded') {
        const outputRefs = await originals(queries, directory, run)
        steps.push(outputRefs.length ? { ...current, state: 'succeeded', outputRefs } :
          { ...unknown, runId: run.id, diagnostics: ['原件缺失或校验失败。 / Original unavailable or invalid.'] })
      } else if (run.status === 'failed' || run.status === 'cancelled') {
        steps.push({ ...current, state: run.status, diagnostics: [run.status === 'cancelled' ? '已取消 / Cancelled' : '原生任务失败 / Native generation failed'] })
      } else steps.push({ ...current, state: run.status === 'finalizing' ? 'retrieving' : run.status === 'accepted' ? 'accepted' : 'running' })
    } catch { steps.push(unknown) }
  }
  journal.receipt = summarize({ ...receipt, steps })
}

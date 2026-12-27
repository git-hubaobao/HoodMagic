import { generationArtifactOrigin, type GenerationRun } from '@hoodmagic/generation-core'
import type { CanvasPlanReceipt, CanvasPlanResult, CanvasPlanStep } from '../../../shared/creative/canvasPlan'
import type { CreativeRecord } from '../../../shared/creative/contracts'
import type { PortableProjectBundle } from '../../../shared/workbench/portableProject'
import type { CreativeArchivePayload } from '../../creative/CreativeArchiveModel'
import { creativeFingerprint } from '../../creative/CreativeStore'
import type { AtomicGenerationRuntimeProjection } from '../../features/generation/GenerationRuntimeReadModel'
import { matchesRun, summarize, uncertain, type CanvasPlanJournal } from '../../workflows/CanvasPlanReceipts'

export const planHistory = 'canvas_plan_history'
type Step = Pick<CanvasPlanStep, 'nodeId' | 'kind' | 'label' | 'modelLabel' | 'attempt' | 'sourceNodeIds' | 'dependsOn'> & {
  workflowId: string; state: 'succeeded' | 'failed' | 'cancelled' | 'rejected' | 'unknown' | 'blocked'; submissionSequence?: number
}
type History = { documentKind: typeof planHistory; workflowId: string; sessionId: string; workspaceItemId: string;
  workflowRevision: number; targetNodeIds: readonly string[]; steps: Step[]; replayable: false }
const invalid = () => new Error('Incomplete or inconsistent plan history.')

// A run status or an available file by itself is insufficient. Require the whole
// set of owned originals; never substitute the active selection or a later version.
function outputs(projection: AtomicGenerationRuntimeProjection, run: GenerationRun, origin: 'provider_generation' | 'transferred_generation') {
  if (run.status !== 'succeeded' || uncertain(run) || run.outputSummary?.failedOutputCount || !run.artifactIds.length) return []
  const ids = new Set(run.artifactIds)
  const artifacts = projection.artifacts.filter(a => a.runId === run.id)
  if (ids.size !== run.artifactIds.length || artifacts.length !== ids.size || artifacts.some(a => !ids.delete(a.id) ||
      a.workflowId !== run.workflowId || a.nodeId !== run.nodeId || a.mediaKind !== run.mediaKind ||
      generationArtifactOrigin(a) !== origin || a.availability !== 'available' ||
      (a.locator.kind !== 'controlled_local' && !(origin === 'provider_generation' && a.mediaKind === 'text' &&
        a.locator.kind === 'inline_text' && a.locator.text)))) return []
  return artifacts.map(a => ({ artifactId: a.id, runId: run.id, outputIndex: a.outputIndex }))
}

/** Archive results by the original submission sequence, never by a transferable
 * approval, command ID, local runtime handle, frozen input or vendor receipt. */
export function capturePlans(records: readonly CreativeRecord[], projections: Map<string, AtomicGenerationRuntimeProjection>): CreativeRecord[] {
  return records.filter(r => r.value.kind === 'canvas_plan').map(record => {
    const journal = record.value as CanvasPlanJournal, p = journal.receipt, projection = projections.get(p.workflowId)
    if (record.kind !== 'operation' || record.projectId !== p.projectId || !projection || p.historical) throw invalid()
    const steps = p.steps.map((step): Step => {
      const { nodeId, kind, label, modelLabel, attempt, sourceNodeIds, dependsOn } = step
      const claim = journal.attempts.find(a => a.nodeId === nodeId && a.attempt === attempt)
      const runs = claim ? projection.runs.filter(r => r.commandId === claim.commandId) : []
      const run = runs[0]
      if ((attempt > 0 && !claim) || runs.length > 1 || (run && (!claim || !matchesRun(run, p, step, claim) || claim.refused))) throw invalid()
      let state: Step['state'] = 'unknown'
      if (!claim || claim.refused) state = step.state === 'cancelled' || step.state === 'blocked' ? step.state : 'rejected'
      else if (run && !uncertain(run)) {
        if (run.status === 'failed' || run.status === 'cancelled') state = run.status
        // The live plan can know that an apparently available original failed
        // verification. A snapshot must not upgrade this uncertainty to success.
        else if (step.state !== 'unknown' && outputs(projection, run, 'provider_generation').length) state = 'succeeded'
      }
      return { workflowId: p.workflowId, nodeId, kind, label, modelLabel, attempt, sourceNodeIds, dependsOn, state,
        ...(run ? { submissionSequence: run.submissionSequence } : {}) }
    })
    const value: History = { documentKind: planHistory, replayable: false, workflowId: p.workflowId, sessionId: p.sessionId,
      workspaceItemId: p.boardId, workflowRevision: p.workflowRevision, targetNodeIds: p.targetNodeIds, steps }
    return { ...record, id: `plan-history-${creativeFingerprint(record.id)}`, kind: 'document', value }
  })
}

function validateShape(h: History) {
  if (Object.keys(h).length !== 8 || h.documentKind !== planHistory || h.replayable !== false ||
      !Number.isSafeInteger(h.workflowRevision) || h.workflowRevision < 0 || !Array.isArray(h.steps) || !h.steps.length ||
      h.steps.length > 256 || new Set(h.steps.map(s => s.nodeId)).size !== h.steps.length ||
      !Array.isArray(h.targetNodeIds) || !h.targetNodeIds.length || h.targetNodeIds.length > 32 ||
      new Set(h.targetNodeIds).size !== h.targetNodeIds.length || h.targetNodeIds.some(id => !h.steps.some(s => s.nodeId === id))) throw invalid()
  const visited = new Set<string>()
  for (const step of h.steps) {
    const { nodeId, workflowId, kind, label, modelLabel, attempt, sourceNodeIds, dependsOn, submissionSequence, state } = step
    if (workflowId !== h.workflowId || typeof nodeId !== 'string' || typeof label !== 'string' || typeof modelLabel !== 'string' ||
        !Number.isSafeInteger(attempt) || attempt < 0 || !['image', 'video', 'text', 'audio'].includes(kind) ||
        !['succeeded', 'failed', 'cancelled', 'rejected', 'unknown', 'blocked'].includes(state) ||
        !Array.isArray(sourceNodeIds) || new Set(sourceNodeIds).size !== sourceNodeIds.length ||
        !Array.isArray(dependsOn) || new Set(dependsOn).size !== dependsOn.length ||
        dependsOn.some(id => !visited.has(id) || !sourceNodeIds.includes(id)) ||
        (submissionSequence !== undefined && (!Number.isSafeInteger(submissionSequence) || submissionSequence < 0 || !attempt)) ||
        (submissionSequence === undefined && (state === 'succeeded' || state === 'failed')) ||
        creativeFingerprint(step) !== creativeFingerprint({ nodeId, workflowId, kind, label, modelLabel, attempt, sourceNodeIds, dependsOn, submissionSequence, state })) throw invalid()
    visited.add(nodeId)
  }
  // Every non-target must be an actual prerequisite, not an unrelated branch.
  const needed = new Set(h.targetNodeIds)
  for (const s of [...h.steps].reverse()) {
    if (!needed.has(s.nodeId)) throw invalid()
    for (const id of s.dependsOn) needed.add(id)
  }
}

export function validatePlanHistory(d: CreativeRecord, p: CreativeArchivePayload, boards: Map<string, PortableProjectBundle>) {
  const h = d.value as History, board = boards.get(h.workspaceItemId)
  validateShape(h)
  if (d.kind !== 'document' || d.projectId !== p.project.sourceId || !board ||
      !p.tasks.some(t => t.kind === 'canvas' && t.workspaceItemId === h.workspaceItemId && t.sourceWorkflowId === h.workflowId) ||
      !p.sessions.some(s => s.id === h.sessionId && s.value.role === 'primary')) throw invalid()
  for (const { nodeId, kind, sourceNodeIds, submissionSequence, state } of h.steps) {
    if (!board.canvas.nodes.some(n => n.id === nodeId && n.type === `${kind}_generation`) ||
        sourceNodeIds.some(id => !board.canvas.nodes.some(n => n.id === id))) throw invalid()
    const history = board.transferredHistories?.find(item => item.nodeId === nodeId)
    if (state === 'succeeded') {
      const version = history?.versions.find(v => v.submissionSequence === submissionSequence)
      if (version?.originalPurpose !== 'generation' || !board.results.some(r => r.id === version.snapshotId &&
          r.sourceNodeId === nodeId && r.mediaKind === kind && r.outputs.length)) throw invalid()
    } else if (submissionSequence !== undefined && (state === 'failed' || state === 'cancelled') &&
        !history?.archivedAttempts?.some(a => a.submissionSequence === submissionSequence && a.originalStatus === state)) throw invalid()
  }
}

function projectStep(s: Step, result: CanvasPlanResult, projection: AtomicGenerationRuntimeProjection): CanvasPlanStep {
  const base = { nodeId: s.nodeId, kind: s.kind, label: s.label, modelLabel: s.modelLabel, sourceNodeIds: s.sourceNodeIds,
    attempt: s.attempt, dependsOn: s.dependsOn, diagnostics: [], outputRefs: [] }
  if (s.state !== 'succeeded') return { ...base, state: s.state }
  const candidates = projection.runs.filter(r => r.workflowId === result.workflowId && r.nodeId === s.nodeId &&
    r.submissionSequence === s.submissionSequence)
  const run = candidates[0], source = run?.transferSource?.sourceIdentity
  if (candidates.length === 1 && run && run.purpose === 'result_transfer' && run.mediaKind === s.kind &&
      source?.kind === 'portable_canvas_import' && source.originalPurpose === 'generation' &&
      run.owner?.kind === 'canvas' && run.owner.workspaceItemId === result.boardId &&
      run.owner.workflowId === result.workflowId && run.owner.nodeId === s.nodeId) {
    const outputRefs = outputs(projection, run, 'transferred_generation')
    if (outputRefs.length) return { ...base, state: 'succeeded', runId: run.id, outputRefs }
  }
  return { ...base, state: 'unknown' }
}

export function withPlanHistory(result: CanvasPlanResult, docs: readonly CreativeRecord[], projection: AtomicGenerationRuntimeProjection): CanvasPlanResult {
  const historical: CanvasPlanReceipt[] = []
  for (const row of docs) {
    const h = row.value as History
    if (row.kind !== 'document' || h.documentKind !== planHistory || row.projectId !== result.projectId || h.sessionId !== result.sessionId ||
        h.workspaceItemId !== result.boardId || h.workflowId !== result.workflowId || h.replayable !== false) continue
    validateShape(h)
    const steps = h.steps.map(s => projectStep(s, result, projection))
    const receipt = summarize({ projectId: result.projectId, sessionId: h.sessionId, boardId: h.workspaceItemId, selectionRevision: result.selectionRevision,
      workflowId: h.workflowId, workflowRevision: h.workflowRevision, operationId: row.id, steps, state: 'rejected', canResume: false,
      budget: { maxCalls: 0, uploadNodeIds: [] }, targetNodeIds: h.targetNodeIds, diagnostics: [] })
    historical.push({ ...receipt, historical: true, canResume: false })
  }
  return { ...result, plans: [...historical, ...result.plans] }
}

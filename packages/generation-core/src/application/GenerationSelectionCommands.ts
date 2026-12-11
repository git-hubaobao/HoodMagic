import {
  artifactBelongsToRun,
  assertArtifactInvariant,
  type ClearGenerationSelectionCommand,
  createGenerationRunEvent,
  createGenerationSelection,
  GenerationDomainError,
  type GenerationRun,
  type GenerationRunEventType,
  type GenerationSelection,
  generationArtifactOrigin,
  generationCommandFingerprint,
  generationRunPurpose,
  type JsonObject,
  type PinGenerationArtifactCommand,
  type ResumeAutoGenerationSelectionCommand,
  selectionCandidateFrom,
  validateGenerationCommand,
} from '../domain'
import type { GenerationUnitOfWork, NodeRunCursor } from '../repositories'
import type { GenerationApplicationServiceDependencies } from './GenerationApplicationContracts'
import { GenerationRunNotFoundError } from './GenerationQueryService'

const event = (
  dependencies: GenerationApplicationServiceDependencies,
  run: GenerationRun,
  type: GenerationRunEventType,
  payload: JsonObject,
) =>
  createGenerationRunEvent(
    { workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id, type, revision: run.revision, payload },
    dependencies,
  )

const selectionEvent = (
  dependencies: GenerationApplicationServiceDependencies,
  run: GenerationRun,
  selection: GenerationSelection,
) =>
  event(dependencies, run, 'selection.updated', {
    artifactId: selection.artifactId ?? '',
    policy: selection.policy,
    runId: selection.runId ?? '',
  })

const listNodeRuns = async (
  unitOfWork: GenerationUnitOfWork,
  workflowId: string,
  nodeId: string,
): Promise<readonly GenerationRun[]> => {
  let cursor: NodeRunCursor | undefined
  const runs: GenerationRun[] = []
  const observed = new Set<string>()
  do {
    const page = await unitOfWork.listNodeRuns(workflowId, nodeId, cursor)
    runs.push(...page.items)
    cursor = page.nextCursor
    if (cursor) {
      const key = `${cursor.submissionSequence}\u0000${cursor.runId}`
      if (observed.has(key)) {
        throw new GenerationDomainError('revision_conflict', 'Node run pagination repeated a cursor.')
      }
      observed.add(key)
    }
  } while (cursor)
  return runs
}

export const pinGenerationArtifact = (
  dependencies: GenerationApplicationServiceDependencies,
  command: PinGenerationArtifactCommand,
): Promise<GenerationSelection> => {
  validateGenerationCommand(command)
  return dependencies.unitOfWork.transact(command.workflowId, async (unitOfWork) => {
    const run = await unitOfWork.getRun(command.runId)
    if (!run) throw new GenerationRunNotFoundError(command.runId)
    if (run.workflowId !== command.workflowId || run.nodeId !== command.nodeId) {
      throw new GenerationDomainError(
        'selection_invariant',
        `Run ${run.id} does not belong to generation node ${command.workflowId}/${command.nodeId}.`,
      )
    }
    const artifact = await unitOfWork.getArtifact(command.artifactId)
    if (artifact) assertArtifactInvariant(artifact)
    if (!artifact || !artifactBelongsToRun(artifact, run)) {
      throw new GenerationDomainError(
        'artifact_invariant',
        `Artifact ${command.artifactId} does not belong to run ${run.id}.`,
      )
    }
    const decision = await unitOfWork.claimCommand({
      commandId: command.commandId,
      fingerprint: generationCommandFingerprint(command),
      runId: run.id,
      claimedAt: dependencies.clock.now(),
    })
    if (decision.kind === 'conflict') throw decision.error
    let selection = await unitOfWork.getSelection(command.workflowId, command.nodeId)
    if (decision.kind === 'replay') {
      if (!selection) {
        throw new GenerationDomainError(
          'selection_invariant',
          `Replayed pin command ${command.commandId} has no durable selection.`,
        )
      }
      return selection
    }
    if (!selection) {
      selection = createGenerationSelection(command.workflowId, command.nodeId, dependencies)
      await unitOfWork.insertSelection(selection)
    }
    const selected = await unitOfWork.updateSelection(selection.id, command.expectedSelectionRevision, {
      type: 'pin_output',
      candidate: selectionCandidateFrom(run, artifact),
      at: dependencies.clock.now(),
    })
    const events = [event(dependencies, run, 'command.claimed', { commandId: command.commandId })]
    if (selected.revision !== selection.revision) {
      events.push(selectionEvent(dependencies, run, selected))
    }
    await unitOfWork.appendEvents(events)
    return selected
  })
}

export const resumeAutoGenerationSelection = (
  dependencies: GenerationApplicationServiceDependencies,
  command: ResumeAutoGenerationSelectionCommand,
): Promise<GenerationSelection> => {
  validateGenerationCommand(command)
  return dependencies.unitOfWork.transact(command.workflowId, async (unitOfWork) => {
    const current = await unitOfWork.getSelection(command.workflowId, command.nodeId)
    if (!current?.runId) {
      throw new GenerationDomainError(
        'selection_invariant',
        `Generation node ${command.workflowId}/${command.nodeId} has no selected run.`,
      )
    }
    const anchor = await unitOfWork.getRun(current.runId)
    if (!anchor || anchor.workflowId !== command.workflowId || anchor.nodeId !== command.nodeId) {
      throw new GenerationDomainError(
        'selection_invariant',
        `Selected run ${current.runId} does not belong to the requested generation node.`,
      )
    }
    const decision = await unitOfWork.claimCommand({
      commandId: command.commandId,
      fingerprint: generationCommandFingerprint(command),
      runId: anchor.id,
      claimedAt: dependencies.clock.now(),
    })
    if (decision.kind === 'conflict') throw decision.error
    if (decision.kind === 'replay') return current

    let selected = await unitOfWork.updateSelection(current.id, command.expectedSelectionRevision, {
      type: 'resume_auto',
      at: dependencies.clock.now(),
    })
    const runs = (await listNodeRuns(unitOfWork, command.workflowId, command.nodeId)).filter(
      (run) => run.mediaKind === anchor.mediaKind,
    )
    const candidates = []
    const effectiveSequence = (run: GenerationRun): number =>
      run.mediaKind === 'audio' && run.submittedBy === 'recovery' && run.retrySourceRunId
        ? (runs.find((source) => source.id === run.retrySourceRunId)?.submissionSequence ?? run.submissionSequence)
        : run.submissionSequence
    const latestAudioSequence =
      anchor.mediaKind === 'audio'
        ? Math.max(-1, ...runs.filter((run) => run.status === 'succeeded').map(effectiveSequence))
        : undefined
    for (const run of runs) {
      if (latestAudioSequence !== undefined && effectiveSequence(run) < latestAudioSequence) continue
      for (const artifact of await unitOfWork.getArtifacts(run.id)) {
        assertArtifactInvariant(artifact)
        if (!artifactBelongsToRun(artifact, run)) {
          throw new GenerationDomainError(
            'artifact_invariant',
            `Artifact ${artifact.id} does not belong to run ${run.id}.`,
          )
        }
        candidates.push(selectionCandidateFrom(run, artifact))
      }
    }
    selected = await unitOfWork.updateSelection(selected.id, selected.revision, {
      type: 'successful_outputs_observed',
      candidates,
      at: dependencies.clock.now(),
    })
    const selectedRun = runs.find((run) => run.id === selected.runId) ?? anchor
    const events = [event(dependencies, anchor, 'command.claimed', { commandId: command.commandId })]
    if (selected.revision !== current.revision) {
      events.push(selectionEvent(dependencies, selectedRun, selected))
    }
    await unitOfWork.appendEvents(events)
    return selected
  })
}

/**
 * Clears exactly one selected Main-adopted uploaded asset. The command stays
 * in Generation Core so the provenance check, Selection CAS, claim, and
 * journal events share the SQLite transaction.
 */
export const clearGenerationSelection = (
  dependencies: GenerationApplicationServiceDependencies,
  command: ClearGenerationSelectionCommand,
): Promise<GenerationSelection> => {
  validateGenerationCommand(command)
  return dependencies.unitOfWork.transact(command.workflowId, async (unitOfWork) => {
    const run = await unitOfWork.getRun(command.expectedRunId)
    if (!run) throw new GenerationRunNotFoundError(command.expectedRunId)
    if (run.workflowId !== command.workflowId || run.nodeId !== command.nodeId) {
      throw new GenerationDomainError(
        'selection_invariant',
        `Run ${run.id} does not belong to generation node ${command.workflowId}/${command.nodeId}.`,
      )
    }
    const textDocumentEdit = command.reason === 'text_document_edit'
    if (
      textDocumentEdit
        ? run.mediaKind !== 'text' || generationRunPurpose(run) !== 'generation'
        : generationRunPurpose(run) !== 'asset_adoption'
    ) {
      throw new GenerationDomainError('selection_invariant', `Run ${run.id} is not an asset-adoption run.`)
    }
    const artifact = await unitOfWork.getArtifact(command.expectedArtifactId)
    if (artifact) assertArtifactInvariant(artifact)
    if (
      !artifact ||
      !artifactBelongsToRun(artifact, run) ||
      (textDocumentEdit
        ? artifact.mediaKind !== 'text' || generationArtifactOrigin(artifact) !== 'provider_generation'
        : generationArtifactOrigin(artifact) !== 'uploaded_asset' || artifact.role !== 'uploaded_asset')
    ) {
      throw new GenerationDomainError(
        'artifact_invariant',
        `Artifact ${command.expectedArtifactId} is not an uploaded asset from run ${run.id}.`,
      )
    }
    const decision = await unitOfWork.claimCommand({
      commandId: command.commandId,
      fingerprint: generationCommandFingerprint(command),
      runId: run.id,
      claimedAt: dependencies.clock.now(),
    })
    if (decision.kind === 'conflict') throw decision.error
    const selection = await unitOfWork.getSelection(command.workflowId, command.nodeId)
    if (!selection) {
      throw new GenerationDomainError(
        'selection_invariant',
        `Generation node ${command.workflowId}/${command.nodeId} has no durable selection.`,
      )
    }
    if (decision.kind === 'replay') return selection
    if (selection.runId !== run.id || selection.artifactId !== artifact.id || selection.availability !== 'available') {
      throw new GenerationDomainError(
        'selection_invariant',
        `Selection for ${command.workflowId}/${command.nodeId} no longer references the uploaded asset.`,
      )
    }
    const cleared = await unitOfWork.updateSelection(selection.id, command.expectedSelectionRevision, {
      type: 'clear_output',
      at: dependencies.clock.now(),
    })
    const events = [event(dependencies, run, 'command.claimed', { commandId: command.commandId })]
    if (cleared.revision !== selection.revision) events.push(selectionEvent(dependencies, run, cleared))
    await unitOfWork.appendEvents(events)
    return cleared
  })
}

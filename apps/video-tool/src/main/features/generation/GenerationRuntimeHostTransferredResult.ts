import { createHash } from 'node:crypto'
import {
  canonicalJson,
  createGenerationArtifact,
  createGenerationRunEvent,
  createGenerationSelection,
  type GenerationArtifact,
  type GenerationRun,
  type GenerationSelection,
  immutableGenerationTransferSource,
  immutableJsonSnapshot,
  type JsonObject,
  type MediaKind,
  parseGenerationOwner,
  selectionCandidateFrom,
} from '@hoodmagic/generation-core'
import { managedContentPreviewUrl, parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import type { CanvasAssetAdoptionDependencies } from './GenerationRuntimeHostAssetAdoption'

export type RegisterTransferredResultInput = Readonly<{
  commandId: string
  /** Main-validated visible Canvas task; standalone legacy callers may omit it. */
  workspaceItemId?: string
  workflowId: string
  nodeId: string
  mediaKind: Exclude<MediaKind, 'text'>
  inputSnapshot: JsonObject
  configurationSnapshot: JsonObject
  sourceCreatedAt: string
  sourceIdentity: JsonObject
  artifact: Readonly<
    Pick<GenerationArtifact, 'role' | 'contentIdentity' | 'metadata'> & {
      locator: Extract<GenerationArtifact['locator'], { kind: 'controlled_local' }>
    }
  >
  expectedWorkflowRevision?: number
}>

export type RegisterTransferredResultResult = Readonly<{
  runId: string
  artifactId: string
  run: GenerationRun
  artifact: GenerationArtifact
  selection: GenerationSelection
}>

const conflict = (): Error => new Error('Transferred result command conflicts with existing state.')
const resultFor = (
  run: GenerationRun,
  artifact: GenerationArtifact,
  selection: GenerationSelection,
): RegisterTransferredResultResult =>
  Object.freeze({ runId: run.id, artifactId: artifact.id, run, artifact, selection })

/**
 * Main-only registration of an already verified and retained controlled original.
 * The caller owns resource adoption and graph publication/recovery; this transaction
 * owns only target Run/Artifact/Selection, provenance, command claim and events.
 */
export const registerTransferredResult = async (
  input: RegisterTransferredResultInput,
  dependencies: CanvasAssetAdoptionDependencies,
): Promise<RegisterTransferredResultResult> => {
  dependencies.assertAccepting()
  for (const value of [
    input.commandId,
    ...(input.workspaceItemId === undefined ? [] : [input.workspaceItemId]),
    input.workflowId,
    input.nodeId,
    input.artifact.role,
    input.artifact.contentIdentity,
  ]) {
    if (typeof value !== 'string' || !value.trim()) throw new Error('Transferred result identity is invalid.')
  }
  if (!['image', 'video', 'audio'].includes(input.mediaKind))
    throw new Error('Transferred result media kind is invalid.')
  if (input.artifact.locator.kind !== 'controlled_local')
    throw new Error('Transferred result requires a controlled original.')
  // A kind tag alone must not turn an arbitrary filesystem/HTTPS URL into controlled content.
  const locator = parseManagedContentLocator(input.artifact.locator.url)
  if (
    !locator ||
    managedContentPreviewUrl(locator.id) !== input.artifact.locator.url ||
    locator.presentation !== (input.mediaKind === 'image' ? 'image' : 'media') ||
    input.artifact.metadata.contentId !== locator.id ||
    input.artifact.metadata.sha256 !== locator.id.slice(0, 64) ||
    input.artifact.contentIdentity !== `sha256:${locator.id.slice(0, 64)}` ||
    typeof input.artifact.metadata.mimeType !== 'string' ||
    !input.artifact.metadata.mimeType.startsWith(`${input.mediaKind}/`) ||
    !Number.isSafeInteger(input.artifact.metadata.sizeBytes) ||
    (input.artifact.metadata.sizeBytes as number) <= 0
  ) {
    throw new Error('Transferred result requires a controlled original.')
  }
  if (
    input.expectedWorkflowRevision !== undefined &&
    (!Number.isSafeInteger(input.expectedWorkflowRevision) || input.expectedWorkflowRevision < 0)
  ) {
    throw new Error('Transferred result workflow revision is invalid.')
  }
  // Freeze before the first await so the operation cannot capture a later draft or mutation.
  const transferSource = immutableGenerationTransferSource({
    sourceCreatedAt: input.sourceCreatedAt,
    sourceIdentity: input.sourceIdentity,
  })
  const inputSnapshot = immutableJsonSnapshot(input.inputSnapshot)
  const configurationSnapshot = immutableJsonSnapshot(input.configurationSnapshot)
  const artifactInput = {
    role: input.artifact.role,
    locator: Object.freeze({ ...input.artifact.locator }),
    contentIdentity: input.artifact.contentIdentity,
    metadata: immutableJsonSnapshot(input.artifact.metadata),
  }
  input = Object.freeze({
    ...input,
    inputSnapshot,
    configurationSnapshot,
    sourceIdentity: transferSource.sourceIdentity,
    artifact: artifactInput,
  })
  // Preserve existing claim fingerprints when Main starts supplying task identity;
  // replay separately checks that identity against the immutable persisted owner.
  const fingerprint = `result-transfer:${createHash('sha256')
    .update(
      canonicalJson({
        workflowId: input.workflowId,
        nodeId: input.nodeId,
        mediaKind: input.mediaKind,
        inputSnapshot,
        configurationSnapshot,
        transferSource,
        artifact: artifactInput,
      }),
    )
    .digest('hex')}`
  const domain = { clock: dependencies.clock, ids: dependencies.ids }
  const result = await dependencies.store.transact(input.workflowId, async (unitOfWork) => {
    dependencies.assertAccepting()
    const existingClaim = await unitOfWork.getCommandClaim(input.commandId)
    if (existingClaim) {
      const run = await unitOfWork.getRun(existingClaim.runId)
      const artifact = run
        ? (await unitOfWork.getArtifacts(run.id)).find((item) => run.artifactIds.includes(item.id))
        : undefined
      const selection = await unitOfWork.getSelection(input.workflowId, input.nodeId)
      if (
        existingClaim.fingerprint !== fingerprint ||
        !run ||
        run.commandFingerprint !== fingerprint ||
        run.purpose !== 'result_transfer' ||
        run.status !== 'succeeded' ||
        (input.workspaceItemId !== undefined &&
          (run.owner?.kind !== 'canvas' || run.owner.workspaceItemId !== input.workspaceItemId)) ||
        !artifact ||
        !selection
      )
        throw conflict()
      // In particular, replay after V2 or a manual pin must not reset the current Selection.
      return resultFor(run, artifact, selection)
    }
    const workflow = await dependencies.getWorkflow(input.workflowId)
    if (workflow.id !== input.workflowId) throw new Error('Transferred result target workflow does not match.')
    if (input.expectedWorkflowRevision !== undefined && workflow.revision !== input.expectedWorkflowRevision) {
      throw new Error('Transferred result target workflow revision is stale.')
    }
    if (workflow.nodes.find((node) => node.id === input.nodeId)?.type !== `${input.mediaKind}_generation`) {
      throw new Error('Transferred result target generation node is missing.')
    }
    // This API creates V1; it must not silently append a transfer to an existing node history.
    const existingRuns = await unitOfWork.listNodeRuns(input.workflowId, input.nodeId)
    if (existingRuns.items.length || (await unitOfWork.getSelection(input.workflowId, input.nodeId))) {
      throw new Error('Transferred result requires an empty target generation history.')
    }
    const acceptedAt = dependencies.clock.now()
    const baseline: GenerationRun = {
      id: dependencies.ids.nextId('run'),
      commandId: input.commandId,
      commandFingerprint: fingerprint,
      workflowId: input.workflowId,
      nodeId: input.nodeId,
      mediaKind: input.mediaKind,
      purpose: 'result_transfer',
      owner: parseGenerationOwner({
        kind: 'canvas',
        workspaceItemId: input.workspaceItemId ?? workflow.projectId,
        workflowId: input.workflowId,
        nodeId: input.nodeId,
      }),
      transferSource,
      status: 'succeeded',
      revision: 0,
      submissionSequence: 0,
      inputSnapshot,
      configurationSnapshot,
      submittedBy: 'user',
      expectedNodeRevision: workflow.revision,
      artifactIds: [],
      acceptedAt,
      updatedAt: acceptedAt,
      completedAt: acceptedAt,
    }
    const artifact = createGenerationArtifact(
      {
        ...artifactInput,
        run: baseline,
        origin: 'transferred_generation',
        outputIndex: 0,
        isPrimary: true,
      },
      { ...domain, clock: { now: () => acceptedAt } },
    )
    const run = Object.freeze({ ...baseline, artifactIds: Object.freeze([artifact.id]) })
    // SQLite's deferred artifact FK permits this order in a single transaction.
    await unitOfWork.insertRun(run)
    const claim = await unitOfWork.claimCommand({
      commandId: input.commandId,
      fingerprint,
      runId: run.id,
      claimedAt: acceptedAt,
    })
    if (claim.kind !== 'claim') throw conflict()
    await unitOfWork.putArtifacts([artifact])
    const initialSelection = createGenerationSelection(input.workflowId, input.nodeId, domain)
    await unitOfWork.insertSelection(initialSelection)
    const selection = await unitOfWork.updateSelection(initialSelection.id, initialSelection.revision, {
      type: 'successful_outputs_observed',
      candidates: [selectionCandidateFrom(run, artifact)],
      at: acceptedAt,
    })
    await unitOfWork.appendEvents([
      createGenerationRunEvent(
        {
          workflowId: run.workflowId,
          nodeId: run.nodeId,
          runId: run.id,
          type: 'command.claimed',
          revision: 0,
          payload: { commandId: input.commandId },
        },
        domain,
      ),
      createGenerationRunEvent(
        {
          workflowId: run.workflowId,
          nodeId: run.nodeId,
          runId: run.id,
          type: 'run.accepted',
          revision: 0,
          payload: { purpose: 'result_transfer' },
        },
        domain,
      ),
      createGenerationRunEvent(
        {
          workflowId: run.workflowId,
          nodeId: run.nodeId,
          runId: run.id,
          type: 'artifact.materialized',
          revision: 0,
          payload: { artifactId: artifact.id },
        },
        domain,
      ),
      createGenerationRunEvent(
        {
          workflowId: run.workflowId,
          nodeId: run.nodeId,
          runId: run.id,
          type: 'run.succeeded',
          revision: 0,
          payload: { artifactCount: 1, purpose: 'result_transfer' },
        },
        domain,
      ),
      createGenerationRunEvent(
        {
          workflowId: run.workflowId,
          nodeId: run.nodeId,
          runId: run.id,
          type: 'selection.updated',
          revision: 0,
          payload: { artifactId: artifact.id, runId: run.id, policy: selection.policy },
        },
        domain,
      ),
    ])
    return resultFor(run, artifact, selection)
  })
  dependencies.notifyRunUpdated(result.run)
  return result
}

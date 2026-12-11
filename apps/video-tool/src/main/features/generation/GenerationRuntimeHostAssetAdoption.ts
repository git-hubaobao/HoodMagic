import {
  createGenerationArtifact,
  createGenerationRunEvent,
  createGenerationSelection,
  type GenerationArtifact,
  type GenerationRun,
  type GenerationSelection,
  type JsonObject,
  lifecycleGenerationRunProgress,
  type MediaKind,
  selectionCandidateFrom,
} from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'

import type { GenerationStore } from './GenerationStore'
import { assertUploadedAssetArtifactMetadata } from './canvas/CanvasUploadedAssetArtifactMetadata'

type GenerationIdScope = 'artifact' | 'event' | 'run' | 'selection'

const nodeTypeForAssetMediaKind = Object.freeze({
  audio: 'audio_generation',
  image: 'image_generation',
  video: 'video_generation',
} as const)

export type CanvasAssetAdoptionInput = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedWorkflowRevision: number
  assetId: string
  mediaKind: Exclude<MediaKind, 'text'>
  contentIdentity: string
  locator: Extract<GenerationArtifact['locator'], { kind: 'controlled_local' | 'remote_reference' }>
  metadata: JsonObject
}>

export type CanvasAssetAdoptionResult = Readonly<{
  artifact: GenerationArtifact
  run: GenerationRun
  selection: GenerationSelection
}>

export type CanvasAssetAdoptionDependencies = Readonly<{
  assertAccepting: () => void
  clock: Readonly<{ now: () => string }>
  getWorkflow: (workflowId: string) => Promise<WorkflowDocument>
  resolveCanvasWorkspaceItemId?: (workflowOwnerId: string) => Promise<string | undefined>
  ids: Readonly<{ nextId: (scope: GenerationIdScope) => string }>
  notifyRunUpdated: (run: GenerationRun) => void
  store: GenerationStore
}>

const assertAdoptionInputMatchesWorkflow = (input: CanvasAssetAdoptionInput, workflow: WorkflowDocument): void => {
  if (workflow.revision !== input.expectedWorkflowRevision) {
    throw new Error(
      `Workflow revision is stale: expected ${input.expectedWorkflowRevision}, current ${workflow.revision}.`,
    )
  }
  const node = workflow.nodes.find((candidate) => candidate.id === input.nodeId)
  if (node?.type !== nodeTypeForAssetMediaKind[input.mediaKind]) {
    throw new Error(`${input.mediaKind} generation node not found: ${input.nodeId}`)
  }
  const sourceAssetId = node.data.sourceAsset?.assetId
  if (sourceAssetId !== input.assetId) throw new Error('Canvas asset adoption source binding is not current.')
  if (!input.commandId.trim() || !input.assetId.trim() || !input.contentIdentity.trim()) {
    throw new Error('Canvas asset adoption identity is invalid.')
  }
  assertUploadedAssetArtifactMetadata(input)
}

/**
 * Creates a durable Main-owned baseline output from an already-persisted
 * Canvas source binding. It never receives a Renderer URL or preview fallback.
 */
export const adoptCanvasAssetOutput = async (
  input: CanvasAssetAdoptionInput,
  dependencies: CanvasAssetAdoptionDependencies,
): Promise<CanvasAssetAdoptionResult> => {
  dependencies.assertAccepting()
  assertAdoptionInputMatchesWorkflow(input, await dependencies.getWorkflow(input.workflowId))
  const domainDependencies = Object.freeze({ clock: dependencies.clock, ids: dependencies.ids })

  let persistenceStage = 'command_claim_read'
  let result: CanvasAssetAdoptionResult
  try {
    result = await dependencies.store.transact(input.workflowId, async (unitOfWork) => {
      const fingerprint = `canvas-asset-adoption:${input.workflowId}:${input.nodeId}:${input.assetId}:${input.expectedWorkflowRevision}`
      const existingClaim = await unitOfWork.getCommandClaim(input.commandId)
      if (existingClaim) {
        const run = await unitOfWork.getRun(existingClaim.runId)
        const artifact = run ? (await unitOfWork.getArtifacts(run.id))[0] : undefined
        const selection = await unitOfWork.getSelection(input.workflowId, input.nodeId)
        if (!run || !artifact || !selection || run.commandFingerprint !== fingerprint) {
          throw new Error('Canvas asset adoption command conflicts with existing state.')
        }
        return Object.freeze({ artifact, run, selection })
      }

      persistenceStage = 'node_run_sequence_scan'
      let cursor: { runId: string; submissionSequence: number } | undefined
      let submissionSequence = 0
      do {
        const page = await unitOfWork.listNodeRuns(input.workflowId, input.nodeId, cursor)
        for (const candidate of page.items)
          submissionSequence = Math.max(submissionSequence, candidate.submissionSequence + 1)
        cursor = page.nextCursor
      } while (cursor)

      const acceptedAt = dependencies.clock.now()
      const initial: GenerationRun = Object.freeze({
        id: dependencies.ids.nextId('run'),
        commandId: input.commandId,
        commandFingerprint: fingerprint,
        workflowId: input.workflowId,
        nodeId: input.nodeId,
        mediaKind: input.mediaKind,
        purpose: 'asset_adoption',
        status: 'accepted',
        revision: 0,
        submissionSequence,
        inputSnapshot: Object.freeze({ assetId: input.assetId, contentIdentity: input.contentIdentity }),
        configurationSnapshot: Object.freeze({ purpose: 'asset_adoption' }),
        submittedBy: 'user',
        expectedNodeRevision: input.expectedWorkflowRevision,
        artifactIds: Object.freeze([]),
        progress: lifecycleGenerationRunProgress('accepted', acceptedAt),
        acceptedAt,
        updatedAt: acceptedAt,
      })
      persistenceStage = 'run_insert'
      await unitOfWork.insertRun(initial)
      persistenceStage = 'command_claim'
      const claim = await unitOfWork.claimCommand({
        commandId: input.commandId,
        fingerprint,
        runId: initial.id,
        claimedAt: acceptedAt,
      })
      if (claim.kind !== 'claim') throw new Error('Canvas asset adoption command conflicts with existing state.')

      persistenceStage = 'lifecycle_transition'
      let run = initial
      for (const status of ['preparing', 'prepared', 'submitting', 'finalizing'] as const) {
        run = await unitOfWork.transitionRun(run.id, run.revision, {
          type: 'advance',
          status,
          at: dependencies.clock.now(),
        })
      }
      persistenceStage = 'artifact_create'
      const artifact = createGenerationArtifact(
        {
          run,
          role: 'uploaded_asset',
          outputIndex: 0,
          isPrimary: true,
          locator: input.locator,
          contentIdentity: input.contentIdentity,
          metadata: input.metadata,
          origin: 'uploaded_asset',
        },
        domainDependencies,
      )
      persistenceStage = 'artifact_persist'
      await unitOfWork.putArtifacts([artifact])
      run = await unitOfWork.transitionRun(run.id, run.revision, {
        type: 'artifact_materialized',
        artifactId: artifact.id,
        at: dependencies.clock.now(),
      })
      run = await unitOfWork.transitionRun(run.id, run.revision, { type: 'succeed', at: dependencies.clock.now() })

      persistenceStage = 'selection_read'
      let selection = await unitOfWork.getSelection(input.workflowId, input.nodeId)
      if (!selection) {
        persistenceStage = 'selection_insert'
        selection = createGenerationSelection(input.workflowId, input.nodeId, domainDependencies)
        await unitOfWork.insertSelection(selection)
      }
      persistenceStage = 'selection_update'
      selection = await unitOfWork.updateSelection(selection.id, selection.revision, {
        type: 'successful_outputs_observed',
        candidates: [selectionCandidateFrom(run, artifact)],
        at: dependencies.clock.now(),
      })
      persistenceStage = 'event_append'
      await unitOfWork.appendEvents([
        createGenerationRunEvent(
          {
            workflowId: run.workflowId,
            nodeId: run.nodeId,
            runId: run.id,
            type: 'run.accepted',
            revision: 0,
            payload: {},
          },
          domainDependencies,
        ),
        createGenerationRunEvent(
          {
            workflowId: run.workflowId,
            nodeId: run.nodeId,
            runId: run.id,
            type: 'artifact.materialized',
            revision: run.revision - 1,
            payload: { artifactId: artifact.id },
          },
          domainDependencies,
        ),
        createGenerationRunEvent(
          {
            workflowId: run.workflowId,
            nodeId: run.nodeId,
            runId: run.id,
            type: 'run.succeeded',
            revision: run.revision,
            payload: { artifactCount: 1 },
          },
          domainDependencies,
        ),
        createGenerationRunEvent(
          {
            workflowId: run.workflowId,
            nodeId: run.nodeId,
            runId: run.id,
            type: 'selection.updated',
            revision: run.revision,
            payload: { artifactId: artifact.id, policy: selection.policy, runId: run.id },
          },
          domainDependencies,
        ),
      ])
      return Object.freeze({ artifact, run, selection })
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Canvas asset adoption command conflicts with existing state.') {
      throw error
    }
    throw new Error(`Canvas asset adoption persistence failed at ${persistenceStage}.`)
  }
  dependencies.notifyRunUpdated(result.run)
  return result
}

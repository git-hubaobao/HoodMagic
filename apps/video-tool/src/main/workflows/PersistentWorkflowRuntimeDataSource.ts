import type { GenerationArtifact, GenerationRun, GenerationSelection, JsonObject } from '@hoodmagic/generation-core'
import type { WorkflowDocument, WorkflowPersistedOutputSelection } from '@hoodmagic/video-core'

import { parseWorkflowRuntimeSnapshot, type WorkflowRuntimeSnapshotDto } from '../../shared/ipc/workflowRuntime'
import type {
  AtomicGenerationRuntimeProjection,
  GenerationRuntimeReadModel,
} from '../features/generation/GenerationRuntimeReadModel'
import { subscribePersistedGenerationEvents } from '../features/generation/GenerationStoreEvents'
import type { GenerationCompatibilityShadow } from '../features/generation/generationCompatibilityShadow'
import type { WorkflowRuntimeDataSource, WorkflowRuntimeEventSlice } from './WorkflowRuntimeSubscriptionHub'
import type { WorkflowRepository } from './workflowRepository'

export const WORKFLOW_RUNTIME_LEGACY_EVENT_CAPABILITY = Object.freeze({
  mode: 'snapshot_only' as const,
  eventScope: 'v2_generation_only' as const,
  reason:
    'Legacy image/video records are compatibility projections; their writes are not represented in the durable generation event stream.',
  defaultWritePolicy: 'read_only_when_v2_enabled' as const,
  minimumFollowUp:
    'Keep legacy records read-only by default; if rollback writes are re-enabled, do not claim event replay until run, artifact, selection and document transitions share one durable unit of work.',
})

type WorkflowRuntimeRepository = Pick<
  WorkflowRepository,
  'getGenerationCompatibilityShadow' | 'getWorkflow' | 'listRuns'
> &
  Readonly<{
    /** SQLite has already imported compatible image/video snapshots. */
    legacyWorkflowRunReadEnabled?: boolean
  }>

export type PersistentWorkflowRuntimeDataSourceOptions = Readonly<{
  workflowRepository: WorkflowRuntimeRepository
  generationReadModel: GenerationRuntimeReadModel
}>

const mergeLegacyProjection = (
  shadow: GenerationCompatibilityShadow,
  v2: AtomicGenerationRuntimeProjection,
): Readonly<{
  runs: readonly GenerationRun[]
  artifacts: readonly GenerationArtifact[]
}> => {
  const supersededLegacyRunIds = new Set(
    v2.runs.flatMap((run) => (run.legacySource ? [run.legacySource.legacyRunId] : [run.id])),
  )
  const visibleLegacyRuns = shadow.view.runs.filter((run) => !supersededLegacyRunIds.has(run.id))
  const visibleLegacyRunIds = new Set(visibleLegacyRuns.map((run) => run.id))
  const runs = Object.freeze([...v2.runs, ...visibleLegacyRuns])
  const v2ArtifactIds = new Set(v2.artifacts.map((artifact) => artifact.id))
  const artifacts = Object.freeze([
    ...v2.artifacts,
    ...shadow.view.artifacts.filter(
      (artifact) => visibleLegacyRunIds.has(artifact.runId) && !v2ArtifactIds.has(artifact.id),
    ),
  ])
  return Object.freeze({ runs, artifacts })
}

const legacySelectionId = (workflowId: string, nodeId: string): string =>
  `legacy-selection:${encodeURIComponent(workflowId)}:${encodeURIComponent(nodeId)}`

const projectDocumentSelection = (
  workflow: WorkflowDocument,
  nodeId: string,
  selection: WorkflowPersistedOutputSelection,
  runById: ReadonlyMap<string, GenerationRun>,
  artifactById: ReadonlyMap<string, GenerationArtifact>,
): GenerationSelection | undefined => {
  const run = selection.runId ? runById.get(selection.runId) : undefined
  const exactArtifact = selection.artifactId && run ? artifactById.get(selection.artifactId) : undefined
  const legacyVideoArtifact =
    selection.artifactId === `video:${run?.id}` && run?.legacySource?.kind === 'video' && run.artifactIds.length === 1
      ? artifactById.get(run.artifactIds[0] as string)
      : undefined
  const artifact =
    exactArtifact && exactArtifact.runId === run?.id && exactArtifact.nodeId === nodeId
      ? exactArtifact
      : legacyVideoArtifact && legacyVideoArtifact.runId === run?.id && legacyVideoArtifact.nodeId === nodeId
        ? legacyVideoArtifact
        : undefined
  if (selection.policy === 'pinned' && (!run || !artifact || !selection.runId || !selection.artifactId)) {
    return undefined
  }
  const availability =
    selection.availability === 'available' && (!run || !artifact) ? 'missing' : selection.availability
  return Object.freeze({
    id: legacySelectionId(workflow.id, nodeId),
    workflowId: workflow.id,
    nodeId,
    policy: selection.policy,
    availability,
    revision: workflow.revision,
    hasNewerVersion: selection.hasNewerVersion,
    ...(run ? { runId: run.id } : {}),
    ...(artifact ? { artifactId: artifact.id } : {}),
    ...(selection.submissionSequence !== undefined
      ? { submissionSequence: selection.submissionSequence }
      : run
        ? { submissionSequence: run.submissionSequence }
        : {}),
    ...(selection.acceptedAt ? { acceptedAt: selection.acceptedAt } : run ? { acceptedAt: run.acceptedAt } : {}),
    updatedAt: workflow.updatedAt,
  })
}

const mergeSelections = (
  workflow: WorkflowDocument,
  v2Selections: readonly GenerationSelection[],
  runs: readonly GenerationRun[],
  artifacts: readonly GenerationArtifact[],
): readonly GenerationSelection[] => {
  const selectionsByNode = new Map(v2Selections.map((selection) => [selection.nodeId, selection]))
  const runById = new Map(runs.map((run) => [run.id, run]))
  const artifactById = new Map(artifacts.map((artifact) => [artifact.id, artifact]))
  for (const node of workflow.nodes) {
    if (
      selectionsByNode.has(node.id) ||
      (node.type !== 'video_generation' && node.type !== 'image_generation') ||
      !node.data.selection
    ) {
      continue
    }
    const projected = projectDocumentSelection(workflow, node.id, node.data.selection, runById, artifactById)
    if (projected) selectionsByNode.set(node.id, projected)
  }
  return Object.freeze([...selectionsByNode.values()])
}

const documentProjection = (workflow: WorkflowDocument): JsonObject =>
  structuredClone(workflow) as unknown as JsonObject

export class PersistentWorkflowRuntimeDataSource implements WorkflowRuntimeDataSource {
  readonly legacyEventCapability = WORKFLOW_RUNTIME_LEGACY_EVENT_CAPABILITY

  private readonly workflowRepository: WorkflowRuntimeRepository
  private readonly generationReadModel: GenerationRuntimeReadModel

  constructor(options: PersistentWorkflowRuntimeDataSourceOptions) {
    this.workflowRepository = options.workflowRepository
    this.generationReadModel = options.generationReadModel
  }

  async readAtomicSnapshot(workflowId: string): Promise<WorkflowRuntimeSnapshotDto> {
    const [workflow, v2] = await Promise.all([
      this.workflowRepository.getWorkflow(workflowId),
      this.generationReadModel.readAtomicProjection(workflowId),
    ])
    if (this.workflowRepository.legacyWorkflowRunReadEnabled === false) {
      return parseWorkflowRuntimeSnapshot(
        {
          workflowId,
          documentProjection: documentProjection(workflow),
          runs: v2.runs,
          artifacts: v2.artifacts,
          selections: mergeSelections(workflow, v2.selections, v2.runs, v2.artifacts),
          lastSequence: v2.watermark,
        },
        { workflowId },
      )
    }
    const legacyRuns = await this.workflowRepository.listRuns(workflowId)
    const shadow = this.workflowRepository.getGenerationCompatibilityShadow(workflowId)
    if (!shadow || shadow.legacyRunCount !== legacyRuns.length) {
      throw new Error('Legacy generation compatibility projection is unavailable.')
    }
    const merged = mergeLegacyProjection(shadow, v2)
    return parseWorkflowRuntimeSnapshot(
      {
        workflowId,
        documentProjection: documentProjection(workflow),
        runs: merged.runs,
        artifacts: merged.artifacts,
        selections: mergeSelections(workflow, v2.selections, merged.runs, merged.artifacts),
        lastSequence: v2.watermark,
      },
      { workflowId },
    )
  }

  readEventSlice(workflowId: string, afterSequence: number, limit: number): Promise<WorkflowRuntimeEventSlice> {
    return this.generationReadModel.readAtomicEventSlice(workflowId, afterSequence, limit)
  }

  subscribePersistedEvents(listener: Parameters<typeof subscribePersistedGenerationEvents>[0]): () => void {
    return subscribePersistedGenerationEvents(listener)
  }
}

export const createPersistentWorkflowRuntimeDataSource = (
  workflowRepository: WorkflowRuntimeRepository,
  generationReadModel: GenerationRuntimeReadModel,
): PersistentWorkflowRuntimeDataSource =>
  new PersistentWorkflowRuntimeDataSource({
    workflowRepository,
    generationReadModel,
  })

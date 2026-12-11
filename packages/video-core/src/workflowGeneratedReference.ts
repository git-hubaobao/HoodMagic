import type {
  WorkflowAssetInputReferenceSnapshot,
  WorkflowAudioGenerationNode,
  WorkflowAudioResultNode,
  WorkflowDocument,
  WorkflowGeneratedImageInputReferenceSnapshot,
  WorkflowImageNodeRun,
  WorkflowImageNodeRunArtifactSource,
  WorkflowInputReferenceSnapshot,
  WorkflowNodeRun,
  WorkflowRunInputReferenceSnapshot,
  WorkflowVideoNodeRun,
} from './shared/types/workflow'
import {
  choosePrimaryWorkflowOutput,
  resolveWorkflowEdgeBinding,
  type WorkflowEdgeBinding,
  type WorkflowOutputCandidate,
  type WorkflowOutputSelection,
} from './workflowSelection'

export type WorkflowGeneratedReferenceErrorCode =
  | 'source_node_missing'
  | 'selected_run_missing'
  | 'selected_output_missing'
  | 'generated_image_run_source_required'
  | 'upstream_image_run_required'
  | 'upstream_image_run_not_succeeded'
  | 'upstream_image_output_unavailable'
  | 'upstream_image_identity_mismatch'
  | 'upstream_run_required'
  | 'upstream_run_not_succeeded'
  | 'upstream_output_unavailable'

export class WorkflowGeneratedReferenceError extends Error {
  constructor(readonly code: WorkflowGeneratedReferenceErrorCode) {
    super(code)
    this.name = 'WorkflowGeneratedReferenceError'
  }
}

export type ResolvedWorkflowGeneratedVideoReference = Readonly<{
  sourceNodeId: string
  workflowId: string
  runId: string
  contentIdentity: string
  resolvedUrl: string
}>

export type ResolvedWorkflowGeneratedImageReference = Readonly<{
  sourceNodeId: string
  source: WorkflowImageNodeRunArtifactSource
  contentHash: string
}>

export type ResolvedWorkflowGeneratedAudioReference = Readonly<{
  sourceNodeId: string
  workflowId: string
  runId: string
  artifactId: string
  contentIdentity: string
  resolvedUrl: string
}>

export const resolveCompiledWorkflowGeneratedAudioReference = (
  input: Readonly<{
    sourceNode: WorkflowAudioGenerationNode | WorkflowAudioResultNode
    workflowId: string
    edgeId: string
    references?: ReadonlyMap<string, ResolvedWorkflowGeneratedAudioReference>
  }>,
): ResolvedWorkflowGeneratedAudioReference | undefined => {
  const generated = input.references?.get(input.edgeId) ?? input.references?.get(input.sourceNode.id)
  if (!generated) {
    if (input.sourceNode.type === 'audio_result') {
      throw new WorkflowGeneratedReferenceError('upstream_run_required')
    }
    return undefined
  }
  if (generated.sourceNodeId !== input.sourceNode.id || generated.workflowId !== input.workflowId) {
    throw new WorkflowGeneratedReferenceError('upstream_run_required')
  }
  if (
    input.sourceNode.type === 'audio_result' &&
    (input.sourceNode.data.binding.runId !== generated.runId ||
      input.sourceNode.data.binding.artifactId !== generated.artifactId)
  ) {
    throw new WorkflowGeneratedReferenceError('upstream_run_required')
  }
  return generated
}

export const isWorkflowGeneratedImageInputReference = (
  reference: WorkflowInputReferenceSnapshot,
): reference is WorkflowGeneratedImageInputReferenceSnapshot =>
  reference.mediaType === 'Image' && reference.source?.kind === 'image_node_run'

export const isWorkflowRunInputReference = (
  reference: WorkflowInputReferenceSnapshot,
): reference is WorkflowRunInputReferenceSnapshot => reference.source?.kind === 'node_run'

export const isWorkflowAssetInputReference = (
  reference: WorkflowInputReferenceSnapshot,
): reference is WorkflowAssetInputReferenceSnapshot =>
  !isWorkflowRunInputReference(reference) && !isWorkflowGeneratedImageInputReference(reference)

const exactImageOutput = (run: WorkflowImageNodeRun, source: WorkflowImageNodeRunArtifactSource) =>
  run.output?.artifacts.find(
    (output) =>
      output.source.kind === 'image_node_run' &&
      output.source.workflowId === source.workflowId &&
      output.source.runId === source.runId &&
      output.source.outputId === source.outputId &&
      output.source.artifactId === source.artifactId,
  )

const assertBindingSource = (binding: WorkflowEdgeBinding, sourceNodeId: string): void => {
  if (binding.sourceNodeId !== sourceNodeId) {
    throw new WorkflowGeneratedReferenceError('upstream_image_identity_mismatch')
  }
}

const imageOutputCandidates = (
  workflow: WorkflowDocument,
  sourceNodeId: string,
  runs: readonly WorkflowNodeRun[],
): readonly WorkflowOutputCandidate[] =>
  runs.flatMap((candidate) => {
    if (candidate.mediaKind !== 'image' || candidate.workflowId !== workflow.id || candidate.nodeId !== sourceNodeId) {
      return []
    }
    return (candidate.output?.artifacts ?? []).map((output) => ({
      runId: candidate.id,
      artifactId: output.source.artifactId,
      status: candidate.status,
      acceptedAt: candidate.createdAt,
      ...(candidate.submissionSequence === undefined ? {} : { submissionSequence: candidate.submissionSequence }),
      outputIndex: output.outputIndex,
      resolvable:
        output.source.workflowId === workflow.id &&
        output.source.runId === candidate.id &&
        output.snapshot.id === output.source.artifactId &&
        output.snapshot.outputId === output.source.outputId &&
        output.snapshot.contentHash === output.contentHash,
    }))
  })

const legacyImageSelection = (
  sourceNode: Extract<WorkflowDocument['nodes'][number], { type: 'image_generation' }>,
  candidates: readonly WorkflowOutputCandidate[],
  runs: readonly WorkflowNodeRun[],
): WorkflowOutputSelection | undefined => {
  if (sourceNode.data.selection) return sourceNode.data.selection
  if (sourceNode.data.selectedRunId && !sourceNode.data.selectedOutputId) return undefined
  const legacyArtifactId =
    sourceNode.data.selectedRunId && sourceNode.data.selectedOutputId
      ? runs
          .find(
            (run): run is WorkflowImageNodeRun => run.mediaKind === 'image' && run.id === sourceNode.data.selectedRunId,
          )
          ?.output?.artifacts.find(
            (output) =>
              output.source.outputId === sourceNode.data.selectedOutputId ||
              output.source.artifactId === sourceNode.data.selectedOutputId,
          )?.source.artifactId
      : undefined
  const candidate = sourceNode.data.selectedRunId
    ? candidates.find((item) => item.runId === sourceNode.data.selectedRunId && item.artifactId === legacyArtifactId)
    : choosePrimaryWorkflowOutput(candidates)
  return candidate
    ? {
        policy: 'pinned',
        runId: candidate.runId,
        artifactId: candidate.artifactId,
        acceptedAt: candidate.acceptedAt,
        ...(candidate.submissionSequence === undefined ? {} : { submissionSequence: candidate.submissionSequence }),
        availability: 'available',
        hasNewerVersion: false,
      }
    : undefined
}

export const resolveWorkflowGeneratedImageReference = (
  workflow: WorkflowDocument,
  sourceNodeId: string,
  runs: readonly WorkflowNodeRun[],
  edgeBinding?: WorkflowEdgeBinding,
): ResolvedWorkflowGeneratedImageReference => {
  const sourceNode = workflow.nodes.find((node) => node.id === sourceNodeId)
  if (sourceNode?.type !== 'image_generation' && sourceNode?.type !== 'image_result') {
    throw new WorkflowGeneratedReferenceError('source_node_missing')
  }

  let source: WorkflowImageNodeRunArtifactSource
  if (sourceNode.type === 'image_generation') {
    const binding = edgeBinding ?? { mode: 'follow_active', sourceNodeId }
    assertBindingSource(binding, sourceNodeId)
    const candidates = imageOutputCandidates(workflow, sourceNodeId, runs)
    const activeSelection = legacyImageSelection(sourceNode, candidates, runs)
    if (binding.mode === 'follow_active' && !activeSelection?.runId) {
      throw new WorkflowGeneratedReferenceError('selected_run_missing')
    }
    if (binding.mode === 'follow_active' && !activeSelection?.artifactId) {
      throw new WorkflowGeneratedReferenceError('selected_output_missing')
    }
    const selected = resolveWorkflowEdgeBinding(binding, activeSelection, candidates)
    const identity =
      binding.mode === 'pinned'
        ? { runId: binding.runId, artifactId: binding.artifactId }
        : activeSelection?.runId && activeSelection.artifactId
          ? { runId: activeSelection.runId, artifactId: activeSelection.artifactId }
          : undefined
    if (!selected && activeSelection?.availability === 'missing') {
      throw new WorkflowGeneratedReferenceError('upstream_image_output_unavailable')
    }
    const selectedIdentity =
      selected ??
      (identity
        ? candidates.find(
            (candidate) => candidate.runId === identity.runId && candidate.artifactId === identity.artifactId,
          )
        : undefined)
    if (!selectedIdentity) throw new WorkflowGeneratedReferenceError('upstream_image_output_unavailable')
    const run = runs.find(
      (candidate): candidate is WorkflowImageNodeRun =>
        candidate.mediaKind === 'image' &&
        candidate.workflowId === workflow.id &&
        candidate.nodeId === sourceNodeId &&
        candidate.id === selectedIdentity.runId,
    )
    if (!run) throw new WorkflowGeneratedReferenceError('upstream_image_run_required')
    if (run.status !== 'succeeded') throw new WorkflowGeneratedReferenceError('upstream_image_run_not_succeeded')
    const output = run.output?.artifacts.find(
      (candidate) => candidate.source.artifactId === selectedIdentity.artifactId,
    )
    if (!output) throw new WorkflowGeneratedReferenceError('upstream_image_output_unavailable')
    source = output.source
    if (
      source.workflowId !== workflow.id ||
      source.runId !== run.id ||
      source.artifactId !== selectedIdentity.artifactId
    ) {
      throw new WorkflowGeneratedReferenceError('upstream_image_identity_mismatch')
    }
  } else {
    if (!('source' in sourceNode.data) || sourceNode.data.source.kind !== 'image_node_run') {
      throw new WorkflowGeneratedReferenceError('generated_image_run_source_required')
    }
    source = sourceNode.data.source
    const run = runs.find(
      (candidate): candidate is WorkflowImageNodeRun =>
        candidate.mediaKind === 'image' && candidate.workflowId === workflow.id && candidate.id === source.runId,
    )
    if (!run) throw new WorkflowGeneratedReferenceError('upstream_image_run_required')
    if (workflow.nodes.find((candidate) => candidate.id === run.nodeId)?.type !== 'image_generation') {
      throw new WorkflowGeneratedReferenceError('upstream_image_identity_mismatch')
    }
    if (run.status !== 'succeeded') throw new WorkflowGeneratedReferenceError('upstream_image_run_not_succeeded')
    const output = exactImageOutput(run, source)
    if (!output) throw new WorkflowGeneratedReferenceError('upstream_image_output_unavailable')
    if (
      sourceNode.data.snapshot.id !== source.artifactId ||
      sourceNode.data.snapshot.outputId !== source.outputId ||
      sourceNode.data.snapshot.contentHash !== output.contentHash
    ) {
      throw new WorkflowGeneratedReferenceError('upstream_image_identity_mismatch')
    }
  }

  const run = runs.find(
    (candidate): candidate is WorkflowImageNodeRun =>
      candidate.mediaKind === 'image' && candidate.id === source.runId && candidate.workflowId === workflow.id,
  )
  const output = run && exactImageOutput(run, source)
  if (!output) throw new WorkflowGeneratedReferenceError('upstream_image_output_unavailable')
  const outputContentHash = output.contentHash
  if (!outputContentHash || !/^[a-f0-9]{64}$/.test(outputContentHash))
    throw new WorkflowGeneratedReferenceError('upstream_image_identity_mismatch')
  return { sourceNodeId, source: { ...source }, contentHash: outputContentHash }
}

export const selectWorkflowNodeRunVersion = (
  workflow: WorkflowDocument,
  sourceNodeId: string,
  runs: readonly WorkflowNodeRun[],
  edgeBinding?: WorkflowEdgeBinding,
): WorkflowVideoNodeRun => {
  const sourceNode = workflow.nodes.find((node) => node.id === sourceNodeId)
  if (sourceNode?.type !== 'video_generation') {
    throw new WorkflowGeneratedReferenceError('source_node_missing')
  }

  const sourceRuns = runs.filter(
    (run): run is WorkflowVideoNodeRun =>
      run.mediaKind !== 'image' && run.workflowId === workflow.id && run.nodeId === sourceNodeId,
  )
  if (edgeBinding) {
    assertBindingSource(edgeBinding, sourceNodeId)
    const candidates: readonly WorkflowOutputCandidate[] = sourceRuns.map((run) => ({
      runId: run.id,
      artifactId: `video:${run.id}`,
      status: run.status,
      acceptedAt: run.createdAt,
      ...(run.submissionSequence === undefined ? {} : { submissionSequence: run.submissionSequence }),
      outputIndex: 0,
      role: 'reference_video',
      resolvable: run.output?.availability === 'available' && remoteVideoUrl(run.output.videoUrl) !== undefined,
    }))
    const legacyLatest = [...candidates].sort(
      (left, right) =>
        (right.submissionSequence ?? Number.NEGATIVE_INFINITY) -
          (left.submissionSequence ?? Number.NEGATIVE_INFINITY) ||
        right.acceptedAt.localeCompare(left.acceptedAt) ||
        right.runId.localeCompare(left.runId),
    )[0]
    const activeSelection =
      sourceNode.data.selection ??
      (sourceNode.data.selectedRunId
        ? (() => {
            const acceptedAt = sourceRuns.find((run) => run.id === sourceNode.data.selectedRunId)?.createdAt
            return {
              policy: 'pinned' as const,
              runId: sourceNode.data.selectedRunId,
              artifactId: `video:${sourceNode.data.selectedRunId}`,
              ...(acceptedAt === undefined ? {} : { acceptedAt }),
              availability: 'available' as const,
              hasNewerVersion: false,
            }
          })()
        : legacyLatest
          ? {
              policy: 'auto_latest_success' as const,
              runId: legacyLatest.runId,
              artifactId: legacyLatest.artifactId,
              acceptedAt: legacyLatest.acceptedAt,
              ...(legacyLatest.submissionSequence === undefined
                ? {}
                : { submissionSequence: legacyLatest.submissionSequence }),
              availability: 'available' as const,
              hasNewerVersion: false,
            }
          : undefined)
    const selected = resolveWorkflowEdgeBinding(edgeBinding, activeSelection, candidates)
    if (!selected && activeSelection?.availability === 'missing') {
      throw new WorkflowGeneratedReferenceError('upstream_output_unavailable')
    }
    const identity =
      edgeBinding.mode === 'pinned'
        ? { runId: edgeBinding.runId, artifactId: edgeBinding.artifactId }
        : activeSelection?.runId && activeSelection.artifactId
          ? { runId: activeSelection.runId, artifactId: activeSelection.artifactId }
          : undefined
    if (!identity) throw new WorkflowGeneratedReferenceError('upstream_run_required')
    if (identity.artifactId !== `video:${identity.runId}`) {
      throw new WorkflowGeneratedReferenceError('upstream_output_unavailable')
    }
    const run = sourceRuns.find((candidate) => candidate.id === identity.runId)
    if (!run) throw new WorkflowGeneratedReferenceError('selected_run_missing')
    return run
  }
  if (sourceNode.data.selectedRunId !== undefined) {
    const selected = sourceRuns.find((run) => run.id === sourceNode.data.selectedRunId)
    if (!selected) {
      throw new WorkflowGeneratedReferenceError('selected_run_missing')
    }
    return selected
  }

  const latest = [...sourceRuns].sort(
    (left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id),
  )[0]
  if (!latest) {
    throw new WorkflowGeneratedReferenceError('upstream_run_required')
  }
  return latest
}

const remoteVideoUrl = (value: string | undefined): string | undefined => {
  const normalized = value?.trim()
  if (!normalized) {
    return undefined
  }
  try {
    const parsed = new URL(normalized)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? normalized : undefined
  } catch {
    return undefined
  }
}

export const resolveWorkflowGeneratedVideoReference = (
  workflow: WorkflowDocument,
  sourceNodeId: string,
  runs: readonly WorkflowNodeRun[],
  edgeBinding?: WorkflowEdgeBinding,
): ResolvedWorkflowGeneratedVideoReference => {
  const run = selectWorkflowNodeRunVersion(workflow, sourceNodeId, runs, edgeBinding)
  if (run.status !== 'succeeded') {
    throw new WorkflowGeneratedReferenceError('upstream_run_not_succeeded')
  }

  const resolvedUrl = run.output?.availability === 'available' ? remoteVideoUrl(run.output.videoUrl) : undefined
  if (!resolvedUrl) {
    throw new WorkflowGeneratedReferenceError('upstream_output_unavailable')
  }

  return {
    sourceNodeId,
    workflowId: workflow.id,
    runId: run.id,
    contentIdentity: `workflow-run:${workflow.id}:${run.id}`,
    resolvedUrl,
  }
}

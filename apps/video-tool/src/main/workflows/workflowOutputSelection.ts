import {
  applySuccessfulWorkflowOutputs,
  createAutoWorkflowSelection,
  pinWorkflowOutput,
  type WorkflowDocument,
  type WorkflowNodeRun,
  type WorkflowOutputCandidate,
  type WorkflowOutputSelection,
} from '@hoodmagic/video-core'

export type WorkflowOutputSelectionRequest = Readonly<{
  workflowId: string
  nodeId: string
  runId: string
  outputId?: string
}>

export const outputCandidatesForRun = (run: WorkflowNodeRun): WorkflowOutputCandidate[] => {
  if (run.status !== 'succeeded' || !run.output) return []
  if (run.mediaKind === 'image') {
    return run.output.artifacts.map((artifact) => ({
      runId: run.id,
      artifactId: artifact.source.artifactId,
      status: run.status,
      acceptedAt: run.createdAt,
      ...(run.submissionSequence === undefined ? {} : { submissionSequence: run.submissionSequence }),
      outputIndex: artifact.outputIndex,
      resolvable: Boolean(artifact.snapshot.fileUrl),
    }))
  }
  const resolvable =
    Boolean(run.output.localFileUrl) || (run.output.availability === 'available' && Boolean(run.output.videoUrl))
  return [
    {
      runId: run.id,
      artifactId: `video:${run.id}`,
      status: run.status,
      acceptedAt: run.createdAt,
      ...(run.submissionSequence === undefined ? {} : { submissionSequence: run.submissionSequence }),
      outputIndex: 0,
      resolvable,
    },
  ]
}

const selectionForLegacyNode = (
  node: Extract<WorkflowDocument['nodes'][number], { type: 'image_generation' | 'video_generation' }>,
  candidates: readonly WorkflowOutputCandidate[],
  nodeRuns: readonly WorkflowNodeRun[],
): WorkflowOutputSelection | undefined => {
  if (!node.data.selectedRunId) return createAutoWorkflowSelection()
  const selectedLegacyRun = nodeRuns.find((run) => run.id === node.data.selectedRunId)
  const legacyArtifactId =
    node.type === 'image_generation' && node.data.selectedOutputId && selectedLegacyRun?.mediaKind === 'image'
      ? selectedLegacyRun.output?.artifacts.find((artifact) => artifact.source.outputId === node.data.selectedOutputId)
          ?.source.artifactId
      : undefined
  const candidate = candidates.find((item) => {
    if (item.runId !== node.data.selectedRunId) return false
    if (node.type !== 'image_generation' || !node.data.selectedOutputId) return true
    return item.artifactId === legacyArtifactId
  })
  if (!candidate) return undefined
  return (
    pinWorkflowOutput(candidate) ?? {
      policy: 'pinned',
      runId: candidate.runId,
      artifactId: candidate.artifactId,
      acceptedAt: candidate.acceptedAt,
      ...(candidate.submissionSequence === undefined ? {} : { submissionSequence: candidate.submissionSequence }),
      availability: 'missing',
      hasNewerVersion: false,
    }
  )
}

export const markDirectDownstreamStale = (
  workflow: WorkflowDocument,
  nodes: WorkflowDocument['nodes'],
  sourceNodeId: string,
): WorkflowDocument['nodes'] => {
  const targetIds = new Set(
    workflow.edges.filter((edge) => edge.sourceNodeId === sourceNodeId).map((edge) => edge.targetNodeId),
  )
  return nodes.map((node) => {
    if (!targetIds.has(node.id)) return node
    if (node.type === 'image_generation') {
      return { ...node, data: { ...node.data, stale: true } }
    }
    if (node.type === 'video_generation') {
      return { ...node, data: { ...node.data, stale: true } }
    }
    return node
  })
}

export const applyAutomaticOutputSelection = (
  workflow: WorkflowDocument,
  completedRun: WorkflowNodeRun,
  nodeRuns: readonly WorkflowNodeRun[],
): Readonly<{
  changed: boolean
  activeChanged: boolean
  nodes: WorkflowDocument['nodes']
}> => {
  const completedCandidates = outputCandidatesForRun(completedRun)
  if (!completedCandidates.some((candidate) => candidate.resolvable)) {
    return { changed: false, activeChanged: false, nodes: workflow.nodes }
  }
  const candidates = nodeRuns.flatMap(outputCandidatesForRun)
  let changed = false
  let activeChanged = false
  const nodes = workflow.nodes.map((node) => {
    if (node.id !== completedRun.nodeId || (node.type !== 'image_generation' && node.type !== 'video_generation')) {
      return node
    }
    const current = node.data.selection ?? selectionForLegacyNode(node, candidates, nodeRuns)
    if (!current) return node
    const selection = applySuccessfulWorkflowOutputs(current, candidates)
    if (JSON.stringify(selection) === JSON.stringify(node.data.selection)) return node
    changed = true
    activeChanged = current.runId !== selection.runId || current.artifactId !== selection.artifactId
    if (node.type === 'image_generation') {
      const selectedRun = nodeRuns.find((run) => run.mediaKind === 'image' && run.id === selection.runId)
      const artifact =
        selectedRun?.mediaKind === 'image'
          ? selectedRun.output?.artifacts.find((output) => output.source.artifactId === selection.artifactId)
          : undefined
      return {
        ...node,
        data: {
          ...node.data,
          selection,
          stale: false,
          ...(artifact && selectedRun
            ? { selectedRunId: selectedRun.id, selectedOutputId: artifact.source.outputId }
            : {}),
        },
      }
    }
    return {
      ...node,
      data: {
        ...node.data,
        selection,
        stale: false,
        ...(selection.runId ? { selectedRunId: selection.runId } : {}),
      },
    }
  })
  return { changed, activeChanged, nodes }
}

export const pinWorkflowRunOutput = (
  workflow: WorkflowDocument,
  run: WorkflowNodeRun,
  request: WorkflowOutputSelectionRequest,
): WorkflowDocument['nodes'] => {
  let foundNode = false
  const nodes = workflow.nodes.map((node) => {
    if (node.id !== request.nodeId) return node
    if (node.type === 'video_generation') {
      const candidate = outputCandidatesForRun(run)[0]
      const selection = candidate && !Object.hasOwn(request, 'outputId') ? pinWorkflowOutput(candidate) : undefined
      if (run.mediaKind === 'image' || !selection) {
        throw new Error('Workflow video selection requires one succeeded run with a resolvable output.')
      }
      foundNode = true
      return {
        ...node,
        data: { ...node.data, selectedRunId: request.runId, selection, stale: false },
      }
    }
    if (node.type === 'image_generation') {
      if (
        run.mediaKind !== 'image' ||
        run.status !== 'succeeded' ||
        typeof request.outputId !== 'string' ||
        request.outputId.length === 0 ||
        !run.taskId ||
        !run.output
      ) {
        throw new Error('Workflow image selection requires one succeeded owned image output.')
      }
      const matches = run.output.artifacts.filter((candidate) => candidate.source.outputId === request.outputId)
      if (matches.length !== 1) {
        throw new Error('Workflow image output was not found on the selected run.')
      }
      const output = matches[0]
      if (!output) {
        throw new Error('Workflow image output was not found on the selected run.')
      }
      if (
        output.source.kind !== 'image_node_run' ||
        output.source.workflowId !== request.workflowId ||
        output.source.runId !== request.runId ||
        output.source.artifactId !== output.snapshot.id ||
        output.snapshot.taskId !== run.taskId ||
        output.snapshot.outputId !== request.outputId ||
        output.snapshot.outputIndex !== output.outputIndex ||
        output.snapshot.contentHash !== output.contentHash
      ) {
        throw new Error('Workflow image output ownership is invalid.')
      }
      const selection = pinWorkflowOutput({
        runId: run.id,
        artifactId: output.source.artifactId,
        status: run.status,
        acceptedAt: run.createdAt,
        ...(run.submissionSequence === undefined ? {} : { submissionSequence: run.submissionSequence }),
        outputIndex: output.outputIndex,
        resolvable: Boolean(output.snapshot.fileUrl),
      })
      if (!selection) throw new Error('Workflow image output cannot be pinned.')
      foundNode = true
      return {
        ...node,
        data: {
          ...node.data,
          selectedRunId: request.runId,
          selectedOutputId: request.outputId,
          selection,
          stale: false,
        },
      }
    }
    return node
  })
  if (!foundNode) throw new Error(`Workflow generation node not found: ${request.nodeId}`)
  return nodes
}

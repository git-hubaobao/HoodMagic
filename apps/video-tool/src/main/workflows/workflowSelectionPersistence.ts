import {
  markWorkflowSelectionMissing,
  type WorkflowDocument,
  type WorkflowEvent,
  type WorkflowNodeRun,
} from '@hoodmagic/video-core'

import {
  applyAutomaticOutputSelection,
  markDirectDownstreamStale,
  outputCandidatesForRun,
} from './workflowOutputSelection'

export type WorkflowSelectionUpdate = Readonly<{
  workflow: WorkflowDocument
  event: Extract<WorkflowEvent, { type: 'selection_updated' }>
}>

export const hasAutomaticSelectionCandidate = (run: WorkflowNodeRun): boolean => outputCandidatesForRun(run).length > 0

export const preserveServerOwnedSelectionState = (
  current: WorkflowDocument,
  requested: WorkflowDocument,
): WorkflowDocument => ({
  ...requested,
  nodes: requested.nodes.map((node) => {
    const currentNode = current.nodes.find((candidate) => candidate.id === node.id)
    if (node.type === 'video_generation') {
      const {
        selectedRunId: _requestedRunId,
        selection: _requestedSelection,
        stale: _requestedStale,
        ...data
      } = node.data
      return {
        ...node,
        data: {
          ...data,
          ...(currentNode?.type !== 'video_generation' || currentNode.data.selectedRunId === undefined
            ? {}
            : { selectedRunId: currentNode.data.selectedRunId }),
          ...(currentNode?.type !== 'video_generation' || currentNode.data.selection === undefined
            ? {}
            : { selection: currentNode.data.selection }),
          ...(currentNode?.type !== 'video_generation' || currentNode.data.stale === undefined
            ? {}
            : { stale: currentNode.data.stale }),
        },
      }
    }
    if (node.type === 'image_generation') {
      const {
        selectedRunId: _requestedRunId,
        selectedOutputId: _requestedOutputId,
        selection: _requestedSelection,
        stale: _requestedStale,
        ...data
      } = node.data
      return {
        ...node,
        data: {
          ...data,
          ...(currentNode?.type !== 'image_generation' || currentNode.data.selectedRunId === undefined
            ? {}
            : { selectedRunId: currentNode.data.selectedRunId }),
          ...(currentNode?.type !== 'image_generation' || currentNode.data.selectedOutputId === undefined
            ? {}
            : { selectedOutputId: currentNode.data.selectedOutputId }),
          ...(currentNode?.type !== 'image_generation' || currentNode.data.selection === undefined
            ? {}
            : { selection: currentNode.data.selection }),
          ...(currentNode?.type !== 'image_generation' || currentNode.data.stale === undefined
            ? {}
            : { stale: currentNode.data.stale }),
        },
      }
    }
    return node
  }),
})

export const createAutomaticSelectionUpdate = (
  workflow: WorkflowDocument,
  run: WorkflowNodeRun,
  nodeRuns: readonly WorkflowNodeRun[],
  occurredAt: string,
): WorkflowSelectionUpdate | undefined => {
  const { changed, activeChanged, nodes } = applyAutomaticOutputSelection(workflow, run, nodeRuns)
  if (!changed) return undefined
  const selected: WorkflowDocument = {
    ...workflow,
    nodes: activeChanged ? markDirectDownstreamStale(workflow, nodes, run.nodeId) : nodes,
    revision: workflow.revision + 1,
    updatedAt: occurredAt,
  }
  const selectedNode = selected.nodes.find((node) => node.id === run.nodeId)
  if (
    (selectedNode?.type !== 'video_generation' && selectedNode?.type !== 'image_generation') ||
    !selectedNode.data.selection
  ) {
    return undefined
  }
  return {
    workflow: selected,
    event: {
      type: 'selection_updated',
      workflowId: selected.id,
      nodeId: selectedNode.id,
      revision: selected.revision,
      selection: selectedNode.data.selection,
      occurredAt: selected.updatedAt,
      source: 'auto',
      ...(selectedNode.data.selectedRunId === undefined ? {} : { selectedRunId: selectedNode.data.selectedRunId }),
      ...(selectedNode.type !== 'image_generation' || selectedNode.data.selectedOutputId === undefined
        ? {}
        : { selectedOutputId: selectedNode.data.selectedOutputId }),
    },
  }
}

export const createMissingSelectionUpdate = (
  workflow: WorkflowDocument,
  nodeId: string,
  artifactId: string,
  occurredAt: string,
): WorkflowSelectionUpdate | undefined => {
  const selectedNode = workflow.nodes.find((node) => node.id === nodeId)
  if (
    (selectedNode?.type !== 'video_generation' && selectedNode?.type !== 'image_generation') ||
    !selectedNode.data.selection ||
    selectedNode.data.selection.artifactId !== artifactId ||
    selectedNode.data.selection.availability === 'missing'
  ) {
    return undefined
  }

  const selection = markWorkflowSelectionMissing(selectedNode.data.selection, artifactId)
  const selectedNodes: WorkflowDocument['nodes'] = workflow.nodes.map((node) => {
    if (node.id !== selectedNode.id) return node
    if (node.type === 'video_generation' && selectedNode.type === 'video_generation') {
      return { ...node, data: { ...node.data, selection } }
    }
    if (node.type === 'image_generation' && selectedNode.type === 'image_generation') {
      return { ...node, data: { ...node.data, selection } }
    }
    return node
  })
  const missing: WorkflowDocument = {
    ...workflow,
    nodes: markDirectDownstreamStale(workflow, selectedNodes, selectedNode.id),
    revision: workflow.revision + 1,
    updatedAt: occurredAt,
  }
  return {
    workflow: missing,
    event: {
      type: 'selection_updated',
      workflowId: missing.id,
      nodeId: selectedNode.id,
      revision: missing.revision,
      selection,
      occurredAt: missing.updatedAt,
      source: 'auto',
      ...(selectedNode.data.selectedRunId === undefined ? {} : { selectedRunId: selectedNode.data.selectedRunId }),
      ...(selectedNode.type !== 'image_generation' || selectedNode.data.selectedOutputId === undefined
        ? {}
        : { selectedOutputId: selectedNode.data.selectedOutputId }),
    },
  }
}

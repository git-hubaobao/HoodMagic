import { createHash } from 'node:crypto'

import { type GenerationSelection, generationArtifactOrigin, generationRunPurpose } from '@hoodmagic/generation-core'
import type { CanvasCommandEnvelope, WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'

import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'

export type DetachCanvasAssetCommand = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedWorkflowRevision: number
  expectedAssetId: string
}>

export type CanvasAssetDetachmentResult = Readonly<{
  workflow: WorkflowDocument
  selection?: GenerationSelection
}>

type CanvasAssetDetachmentErrorCode =
  | 'workflow_revision_conflict'
  | 'selection_revision_conflict'
  | 'node_not_found'
  | 'asset_binding_conflict'
  | 'asset_not_bound'
  | 'asset_detach_failed'

type CanvasAssetDetachmentDependencies = Readonly<{
  generationHost: GenerationRuntimeHost
  workflows: Readonly<{
    getWorkflow: (workflowId: string) => Promise<WorkflowDocument>
    applyCanvasCommand: (
      command: CanvasCommandEnvelope,
    ) => Promise<Readonly<{ workflow: WorkflowDocument; duplicate: boolean }>>
  }>
}>

type DetachmentErrorFactory = (code: CanvasAssetDetachmentErrorCode) => Error

const sourceAssetId = (node: WorkflowNode | undefined): string | undefined => {
  if (node?.type === 'image_generation' || node?.type === 'video_generation' || node?.type === 'audio_generation') {
    return node.data.sourceAsset?.assetId
  }
  return undefined
}

const isDetached = (workflow: WorkflowDocument, command: DetachCanvasAssetCommand): boolean => {
  const node = workflow.nodes.find((candidate) => candidate.id === command.nodeId)
  return Boolean(
    node &&
      (node.type === 'image_generation' || node.type === 'video_generation' || node.type === 'audio_generation') &&
      !sourceAssetId(node),
  )
}

const clearSourceAsset = (node: WorkflowNode): WorkflowNode => {
  if (node.type === 'image_generation') {
    const { sourceAsset: _sourceAsset, ...data } = node.data
    return { ...node, data }
  }
  if (node.type === 'video_generation') {
    const { sourceAsset: _sourceAsset, ...data } = node.data
    return { ...node, data }
  }
  if (node.type === 'audio_generation') {
    const { sourceAsset: _sourceAsset, ...data } = node.data
    return { ...node, data }
  }
  return node
}

const hasOtherVideoMediaInput = (workflow: WorkflowDocument, nodeId: string): boolean =>
  workflow.edges.some((edge) => {
    if (edge.targetNodeId !== nodeId) return false
    const source = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
    return Boolean(
      source &&
        (source.type === 'image_generation' ||
          source.type === 'image_asset' ||
          source.type === 'image_result' ||
          source.type === 'video_generation' ||
          source.type === 'video_asset' ||
          source.type === 'video_result' ||
          source.type === 'audio_generation' ||
          source.type === 'audio_asset' ||
          source.type === 'audio_result'),
    )
  })

const detachedNodeFor = (workflow: WorkflowDocument, node: WorkflowNode): WorkflowNode => {
  if (
    node.type === 'video_generation' &&
    node.data.generationMode === 'reference' &&
    !hasOtherVideoMediaInput(workflow, node.id)
  ) {
    const { sourceAsset: _sourceAsset, ...data } = node.data
    return { ...node, data: { ...data, generationMode: 'text_only' } }
  }
  return clearSourceAsset(node)
}

const derivedCommandId = (commandId: string, purpose: string): string =>
  createHash('sha256').update(`${commandId}\u0000${purpose}`).digest('hex')

const isUploadedAssetSelectionFor = async (
  generationHost: GenerationRuntimeHost,
  selection: GenerationSelection | undefined,
  command: DetachCanvasAssetCommand,
): Promise<boolean> => {
  if (
    selection?.availability !== 'available' ||
    !selection.runId ||
    !selection.artifactId ||
    selection.workflowId !== command.workflowId ||
    selection.nodeId !== command.nodeId
  ) {
    return false
  }
  const [run, artifacts] = await Promise.all([
    generationHost.queries.getRun(selection.runId),
    generationHost.queries.getArtifacts(selection.runId),
  ])
  const artifact = artifacts.find((candidate) => candidate.id === selection.artifactId)
  return Boolean(
    run &&
      run.workflowId === command.workflowId &&
      run.nodeId === command.nodeId &&
      generationRunPurpose(run) === 'asset_adoption' &&
      artifact &&
      artifact.workflowId === command.workflowId &&
      artifact.nodeId === command.nodeId &&
      artifact.runId === run.id &&
      generationArtifactOrigin(artifact) === 'uploaded_asset' &&
      artifact.role === 'uploaded_asset' &&
      artifact.metadata.assetId === command.expectedAssetId,
  )
}

const isProviderGenerationSelection = async (
  generationHost: GenerationRuntimeHost,
  selection: GenerationSelection | undefined,
  command: DetachCanvasAssetCommand,
): Promise<boolean> => {
  if (
    selection?.availability !== 'available' ||
    !selection.runId ||
    !selection.artifactId ||
    selection.workflowId !== command.workflowId ||
    selection.nodeId !== command.nodeId
  ) {
    return false
  }
  const [run, artifacts] = await Promise.all([
    generationHost.queries.getRun(selection.runId),
    generationHost.queries.getArtifacts(selection.runId),
  ])
  const artifact = artifacts.find((candidate) => candidate.id === selection.artifactId)
  return Boolean(
    run &&
      run.workflowId === command.workflowId &&
      run.nodeId === command.nodeId &&
      generationRunPurpose(run) === 'generation' &&
      artifact &&
      artifact.workflowId === command.workflowId &&
      artifact.nodeId === command.nodeId &&
      artifact.runId === run.id &&
      generationArtifactOrigin(artifact) === 'provider_generation',
  )
}

const compensateDetachment = async (
  dependencies: CanvasAssetDetachmentDependencies,
  command: DetachCanvasAssetCommand,
  detachedWorkflow: WorkflowDocument,
  previousNode: WorkflowNode,
): Promise<void> => {
  const current = await dependencies.workflows.getWorkflow(command.workflowId).catch(() => undefined)
  if (!current || current.revision !== detachedWorkflow.revision || !isDetached(current, command)) return
  await dependencies.workflows
    .applyCanvasCommand({
      commandId: derivedCommandId(command.commandId, 'canvas-detach-compensate'),
      workflowId: command.workflowId,
      expectedGraphRevision: current.revision,
      operations: [{ type: 'replace_nodes', nodes: [previousNode] }],
    })
    .catch(() => undefined)
}

/**
 * Coordinates the two persistent stores from Main. A failed Selection clear
 * restores the Workflow only when its revision still proves that safe.
 */
export const detachCanvasAsset = async (
  dependencies: CanvasAssetDetachmentDependencies,
  command: DetachCanvasAssetCommand,
  typed: DetachmentErrorFactory,
): Promise<CanvasAssetDetachmentResult> => {
  let workflow: WorkflowDocument
  try {
    workflow = await dependencies.workflows.getWorkflow(command.workflowId)
  } catch {
    throw typed('node_not_found')
  }
  if (workflow.revision !== command.expectedWorkflowRevision) throw typed('workflow_revision_conflict')
  const currentNode = workflow.nodes.find((candidate) => candidate.id === command.nodeId)
  if (
    !currentNode ||
    (currentNode.type !== 'image_generation' &&
      currentNode.type !== 'video_generation' &&
      currentNode.type !== 'audio_generation')
  ) {
    throw typed('node_not_found')
  }
  if (sourceAssetId(currentNode) !== command.expectedAssetId) throw typed('asset_not_bound')

  const originalSelection = await dependencies.generationHost.queries.getSelection(command.workflowId, command.nodeId)
  const clearUploadedSelection = await isUploadedAssetSelectionFor(
    dependencies.generationHost,
    originalSelection,
    command,
  )
  const replacement = detachedNodeFor(workflow, currentNode)
  let detachedWorkflow: WorkflowDocument
  try {
    const persisted = await dependencies.workflows.applyCanvasCommand({
      commandId: command.commandId,
      workflowId: command.workflowId,
      expectedGraphRevision: command.expectedWorkflowRevision,
      operations: [{ type: 'replace_nodes', nodes: [replacement] }],
    })
    detachedWorkflow = persisted.workflow
    if (!isDetached(detachedWorkflow, command)) throw typed('asset_binding_conflict')
  } catch (error) {
    if (error instanceof Error && error.message === 'asset_binding_conflict') throw error
    if (error instanceof Error && /stale|revision/i.test(error.message)) throw typed('workflow_revision_conflict')
    throw typed('asset_detach_failed')
  }

  if (clearUploadedSelection && originalSelection?.runId && originalSelection.artifactId) {
    try {
      await dependencies.generationHost.clearSelection({
        type: 'clear_generation_selection',
        commandId: derivedCommandId(command.commandId, 'canvas-detach-selection'),
        workflowId: command.workflowId,
        nodeId: command.nodeId,
        expectedSelectionRevision: originalSelection.revision,
        expectedRunId: originalSelection.runId,
        expectedArtifactId: originalSelection.artifactId,
      })
    } catch {
      const latest = await dependencies.generationHost.queries
        .getSelection(command.workflowId, command.nodeId)
        .catch(() => undefined)
      if (!(await isProviderGenerationSelection(dependencies.generationHost, latest, command))) {
        await compensateDetachment(dependencies, command, detachedWorkflow, currentNode)
        throw typed('selection_revision_conflict')
      }
    }
  }

  const confirmedWorkflow = await dependencies.workflows.getWorkflow(command.workflowId).catch(() => undefined)
  if (!confirmedWorkflow || !isDetached(confirmedWorkflow, command)) throw typed('asset_detach_failed')
  const confirmedSelection = await dependencies.generationHost.queries
    .getSelection(command.workflowId, command.nodeId)
    .catch(() => undefined)
  if (await isUploadedAssetSelectionFor(dependencies.generationHost, confirmedSelection, command)) {
    await compensateDetachment(dependencies, command, confirmedWorkflow, currentNode)
    throw typed('selection_revision_conflict')
  }
  return Object.freeze({
    workflow: confirmedWorkflow,
    ...(confirmedSelection ? { selection: confirmedSelection } : {}),
  })
}

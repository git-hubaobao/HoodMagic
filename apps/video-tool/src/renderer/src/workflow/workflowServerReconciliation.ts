import { migrateWorkflowEdgeBindings, type WorkflowDocument } from '@hoodmagic/video-core'

import { rendererError } from '../i18n'

const clone = <Value>(value: Value): Value => structuredClone(value)

const editableContent = (workflow: WorkflowDocument): unknown => {
  const canonical = migrateWorkflowEdgeBindings(workflow)
  const {
    viewport: _viewport,
    revision: _revision,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    appliedCanvasCommands: _appliedCanvasCommands,
    ...content
  } = workflow
  return {
    ...content,
    edges: canonical.edges,
    nodes: workflow.nodes.map((node) => {
      if (node.type === 'video_generation') {
        const { selectedRunId: _selectedRunId, selection: _selection, stale: _stale, ...data } = node.data
        return { ...node, data }
      }
      if (node.type === 'image_generation') {
        const {
          selectedRunId: _selectedRunId,
          selectedOutputId: _selectedOutputId,
          selection: _selection,
          stale: _stale,
          ...data
        } = node.data
        return { ...node, data }
      }
      return node
    }),
  }
}

const hasEditableContentChange = (base: WorkflowDocument, candidate: WorkflowDocument): boolean =>
  JSON.stringify(editableContent(base)) !== JSON.stringify(editableContent(candidate))

const hasSameEditableContent = (left: WorkflowDocument, right: WorkflowDocument): boolean =>
  JSON.stringify(editableContent(left)) === JSON.stringify(editableContent(right))

export const mergeWorkflowServerState = (
  localWorkflow: WorkflowDocument,
  selectionResponse: WorkflowDocument,
): WorkflowDocument => ({
  ...localWorkflow,
  revision: selectionResponse.revision,
  createdAt: selectionResponse.createdAt,
  updatedAt: selectionResponse.updatedAt,
  nodes: localWorkflow.nodes.map((node) => {
    const authoritativeNode = selectionResponse.nodes.find((candidate) => candidate.id === node.id)
    if (node.type === 'video_generation' && authoritativeNode?.type === 'video_generation') {
      const { selectedRunId: _selectedRunId, selection: _selection, stale: _stale, ...localData } = node.data
      return {
        ...node,
        data: {
          ...localData,
          ...(authoritativeNode.data.selectedRunId !== undefined
            ? { selectedRunId: authoritativeNode.data.selectedRunId }
            : {}),
          ...(authoritativeNode.data.selection !== undefined ? { selection: authoritativeNode.data.selection } : {}),
          ...(authoritativeNode.data.stale !== undefined ? { stale: authoritativeNode.data.stale } : {}),
        },
      }
    }
    if (node.type !== 'image_generation' || authoritativeNode?.type !== 'image_generation') {
      return node
    }
    const {
      selectedRunId: _selectedRunId,
      selectedOutputId: _selectedOutputId,
      selection: _selection,
      stale: _stale,
      ...localData
    } = node.data
    return {
      ...node,
      data: {
        ...localData,
        ...(authoritativeNode.data.selectedRunId !== undefined
          ? { selectedRunId: authoritativeNode.data.selectedRunId }
          : {}),
        ...(authoritativeNode.data.selectedOutputId !== undefined
          ? { selectedOutputId: authoritativeNode.data.selectedOutputId }
          : {}),
        ...(authoritativeNode.data.selection !== undefined ? { selection: authoritativeNode.data.selection } : {}),
        ...(authoritativeNode.data.stale !== undefined ? { stale: authoritativeNode.data.stale } : {}),
      },
    }
  }),
})

export type WorkflowSelectionReconciliation =
  | Readonly<{ kind: 'conflict'; workflow: WorkflowDocument }>
  | Readonly<{ kind: 'resolved'; workflow: WorkflowDocument; shouldSave: boolean }>

export const reconcileWorkflowSelectionResponse = (
  baseWorkflow: WorkflowDocument,
  localWorkflow: WorkflowDocument,
  selectionResponse: WorkflowDocument,
  nodeId: string,
): WorkflowSelectionReconciliation => {
  if (baseWorkflow.id !== localWorkflow.id || baseWorkflow.id !== selectionResponse.id) {
    throw rendererError('selectionIdentity')
  }
  const responseNode = selectionResponse.nodes.find((node) => node.id === nodeId)
  const localNode = localWorkflow.nodes.find((node) => node.id === nodeId)
  if (
    !responseNode ||
    !localNode ||
    (responseNode.type !== 'video_generation' && responseNode.type !== 'image_generation') ||
    responseNode.type !== localNode.type
  ) {
    throw rendererError('selectionMissingNode', { nodeId })
  }

  const serverChanged = hasEditableContentChange(baseWorkflow, selectionResponse)
  const localChanged = hasEditableContentChange(baseWorkflow, localWorkflow)
  if (serverChanged && localChanged && hasSameEditableContent(localWorkflow, selectionResponse)) {
    return { kind: 'resolved', workflow: clone(selectionResponse), shouldSave: false }
  }
  const authoritativeSelectionWorkflow =
    localWorkflow.revision > selectionResponse.revision ? localWorkflow : selectionResponse
  if (serverChanged && localChanged) {
    return { kind: 'conflict', workflow: clone(localWorkflow) }
  }
  if (serverChanged) {
    return { kind: 'resolved', workflow: clone(authoritativeSelectionWorkflow), shouldSave: false }
  }
  if (localChanged) {
    return {
      kind: 'resolved',
      workflow: mergeWorkflowServerState(localWorkflow, authoritativeSelectionWorkflow),
      shouldSave: true,
    }
  }
  return { kind: 'resolved', workflow: clone(authoritativeSelectionWorkflow), shouldSave: false }
}

export const reconcileWorkflowDocumentEvent = (
  baseWorkflow: WorkflowDocument,
  localWorkflow: WorkflowDocument,
  serverWorkflow: WorkflowDocument,
): WorkflowSelectionReconciliation => {
  if (baseWorkflow.id !== localWorkflow.id || baseWorkflow.id !== serverWorkflow.id) {
    throw rendererError('selectionIdentity')
  }
  if (serverWorkflow.revision <= baseWorkflow.revision) {
    return { kind: 'resolved', workflow: clone(localWorkflow), shouldSave: false }
  }
  const serverChanged = hasEditableContentChange(baseWorkflow, serverWorkflow)
  const localChanged = hasEditableContentChange(baseWorkflow, localWorkflow)
  if (serverChanged && localChanged && hasSameEditableContent(localWorkflow, serverWorkflow)) {
    return { kind: 'resolved', workflow: clone(serverWorkflow), shouldSave: false }
  }
  if (serverChanged && localChanged) {
    return { kind: 'conflict', workflow: clone(localWorkflow) }
  }
  if (serverChanged) {
    return { kind: 'resolved', workflow: clone(serverWorkflow), shouldSave: false }
  }
  if (localChanged) {
    return {
      kind: 'resolved',
      workflow: mergeWorkflowServerState(localWorkflow, serverWorkflow),
      shouldSave: true,
    }
  }
  return { kind: 'resolved', workflow: clone(serverWorkflow), shouldSave: false }
}

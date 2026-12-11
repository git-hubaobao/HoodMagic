import {
  type AssetItem,
  type AssetType,
  getReferenceMediaLimit,
  isWorkflowFrameMode,
  parseWorkflowPromptMentions,
  retainDeletedStoryboardSourceHints,
  clearDisconnectedStoryboardInputs,
  textGenerationInputLimits,
  validateWorkflowConnection,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowNode,
  type WorkflowPosition,
  type WorkflowSourceHandle,
  type WorkflowTargetHandle,
} from '@hoodmagic/video-core'

import { rendererError } from '../i18n'
import {
  activeReferenceNodeForAsset,
  canonicalReferenceNodeForAsset,
  isReferenceTargetHandle,
  nextEdgeIdFrom,
  REFERENCE_CONNECTION_BY_MEDIA,
  REFERENCE_MEDIA_BY_TARGET_HANDLE,
  referenceAssetIdForEdge,
  referenceAssetNodeData,
  referenceLimitError,
  referenceMediaTypeForIssue,
  referenceMediaTypeForNode,
} from './canvasAssetBindings'
import { assertCanAppendWorkflowEdges as assertCanAppendEdges } from './canvasCapacityModel'
import { isCanvasAvTrack } from './canvasAvRoutes'
import { addAssetNode } from './canvasModelFactories'
import { createCanvasSequentialId as createSequentialId } from './canvasModelInternals'

export {
  assertWorkflowCapacityFor,
  hasWorkflowCapacityFor,
  type WorkflowCapacityMutation,
} from './canvasCapacityModel'

export type WorkflowConnectionInput = Readonly<{
  inputRole?: 'first_frame' | 'last_frame'
  sourceNodeId: string
  sourceHandle: WorkflowSourceHandle
  targetNodeId: string
  targetHandle: WorkflowTargetHandle
}>

const normalizeReferenceOrders = (edges: readonly WorkflowEdge[], nodes: readonly WorkflowNode[]): WorkflowEdge[] => {
  const textTargets = new Set(nodes.filter(node => node.type === 'text_generation').map(node => node.id))
  const referenceGroups = new Map<string, WorkflowEdge[]>()
  for (const edge of edges) {
    if (!isReferenceTargetHandle(edge.targetHandle)) {
      continue
    }
    const groupKey = `${edge.targetNodeId}\u0000${textTargets.has(edge.targetNodeId) ? 'media' : edge.targetHandle}`
    const references = referenceGroups.get(groupKey) ?? []
    references.push(edge)
    referenceGroups.set(groupKey, references)
  }

  const orderByEdgeId = new Map<string, number>()
  for (const references of referenceGroups.values()) {
    references
      .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
      .forEach((edge, index) => {
        orderByEdgeId.set(edge.id, index)
      })
  }

  return edges.map((edge) => {
    const order = orderByEdgeId.get(edge.id)
    return order === undefined || order === edge.order ? edge : { ...edge, order }
  })
}

export const cleanupWorkflowGroupIds = (nodes: readonly WorkflowNode[]): WorkflowNode[] => {
  const counts = new Map<string, number>()
  for (const node of nodes) {
    if (node.groupId) counts.set(node.groupId, (counts.get(node.groupId) ?? 0) + 1)
  }
  return nodes.map((node) => {
    if (!node.groupId || (counts.get(node.groupId) ?? 0) > 1) return node
    const { groupId: _groupId, ...ungrouped } = node
    return ungrouped
  })
}

export const removeWorkflowNode = (workflow: WorkflowDocument, nodeId: string): WorkflowDocument => ({
  ...workflow,
  nodes: cleanupWorkflowGroupIds(
    retainDeletedStoryboardSourceHints(workflow.nodes, workflow.edges, new Set([nodeId])).filter((node) => node.id !== nodeId),
  ),
  ...(workflow.archivedEdges ? { archivedEdges: workflow.archivedEdges.filter(edge => edge.sourceNodeId !== nodeId && edge.targetNodeId !== nodeId) } : {}),
  edges: normalizeReferenceOrders(
    workflow.edges.filter((edge) => edge.sourceNodeId !== nodeId && edge.targetNodeId !== nodeId),
    workflow.nodes,
  ),
})

export const removeWorkflowEdges = (workflow: WorkflowDocument, edgeIds: readonly string[]): WorkflowDocument => {
  const removedIds = new Set(edgeIds)
  return {
    ...workflow,
    nodes: clearDisconnectedStoryboardInputs(workflow.nodes, workflow.edges.filter(edge => removedIds.has(edge.id))),
    edges: normalizeReferenceOrders(workflow.edges.filter((edge) => !removedIds.has(edge.id)), workflow.nodes),
  }
}

const toCandidateEdge = (
  workflow: WorkflowDocument,
  connection: WorkflowConnectionInput,
  id = createSequentialId(workflow, 'edge', 'edge'),
): WorkflowEdge => {
  const source = workflow.nodes.find((node) => node.id === connection.sourceNodeId)
  const textTarget = workflow.nodes.some(node => node.id === connection.targetNodeId && node.type === 'text_generation')
  if (isCanvasAvTrack(connection.targetHandle)) {
    // Symbolic routes name recipe outputs, not present-day material bindings.
    return { id, sourceNodeId: connection.sourceNodeId, sourceHandle: connection.sourceHandle,
      targetNodeId: connection.targetNodeId, targetHandle: connection.targetHandle, order: 0 }
  }
  return {
    id,
    sourceNodeId: connection.sourceNodeId,
    sourceHandle: connection.sourceHandle,
    targetNodeId: connection.targetNodeId,
    targetHandle: connection.targetHandle,
    ...(connection.inputRole ? { inputRole: connection.inputRole } : {}),
    binding:
      source?.type === 'imported_result'
        ? { mode: 'imported', sourceNodeId: source.id, ...source.data.reference }
        : textTarget && (source?.type === 'image_asset' || source?.type === 'video_asset' || source?.type === 'audio_asset')
          ? { mode: 'asset', sourceNodeId: source.id, assetId: source.data.assetId }
          : { mode: 'follow_active', sourceNodeId: connection.sourceNodeId },
    order: isReferenceTargetHandle(connection.targetHandle)
      ? workflow.edges.filter(
          (edge) => edge.targetNodeId === connection.targetNodeId &&
            (textTarget ? isReferenceTargetHandle(edge.targetHandle) : edge.targetHandle === connection.targetHandle),
        ).length
      : connection.targetHandle === 'prompt'
        ? Math.max(-1, ...workflow.edges.filter(edge => edge.targetNodeId === connection.targetNodeId && edge.targetHandle === 'prompt').map(edge => edge.order)) + 1
        : 0,
  }
}

export const canConnectWorkflowNodes = (workflow: WorkflowDocument, connection: WorkflowConnectionInput): boolean => {
  try {
    buildConnectedWorkflow(workflow, connection)
    return true
  } catch {
    return false
  }
}

const hasExactConnection = (workflow: WorkflowDocument, connection: WorkflowConnectionInput): boolean =>
  workflow.edges.some(
    (edge) =>
      edge.sourceNodeId === connection.sourceNodeId &&
      edge.sourceHandle === connection.sourceHandle &&
      edge.targetNodeId === connection.targetNodeId &&
      edge.targetHandle === connection.targetHandle &&
      !(connection.inputRole && edge.inputRole && connection.inputRole !== edge.inputRole),
  )

const assertImageEditorBaseline = (workflow: WorkflowDocument, connection: WorkflowConnectionInput): void => {
  const target = workflow.nodes.find((node) => node.id === connection.targetNodeId)
  if (
    target?.type === 'image_generation' &&
    target.data.functionMode === 'image_editor' &&
    connection.targetHandle === 'referenceImages' &&
    workflow.edges.some((edge) => edge.targetNodeId === target.id && edge.targetHandle === 'referenceImages')
  ) {
    throw rendererError('canvasOperationFailed')
  }
}

const assertValidCandidateEdge = (workflow: WorkflowDocument, edge: WorkflowEdge): void => {
  const validation = validateWorkflowConnection(workflow, edge)
  if (!validation.ok) {
    const code = validation.issues[0]?.code
    const mediaType = referenceMediaTypeForIssue(code)
    if (mediaType) {
      throw referenceLimitError(mediaType)
    }
    if (
      code === 'missing_edge_endpoint' ||
      code === 'cycle' ||
      code === 'incompatible_handles' ||
      code === 'prompt_already_connected'
    ) {
      throw rendererError(code)
    }
    throw rendererError('canvasOperationFailed')
  }
}

const buildConnectedWorkflow = (workflow: WorkflowDocument, connection: WorkflowConnectionInput): WorkflowDocument => {
  assertCanAppendEdges(workflow)
  if (hasExactConnection(workflow, connection)) {
    throw rendererError('connectionExists')
  }
  assertImageEditorBaseline(workflow, connection)

  const edge = toCandidateEdge(workflow, connection)
  assertValidCandidateEdge(workflow, edge)

  if (isReferenceTargetHandle(connection.targetHandle)) {
    const references = workflow.edges.filter(
      (current) => current.targetNodeId === connection.targetNodeId && current.targetHandle === connection.targetHandle,
    )
    const mediaType = REFERENCE_MEDIA_BY_TARGET_HANDLE[connection.targetHandle]
    const target = workflow.nodes.find((node) => node.id === connection.targetNodeId)
    const referenceLimit = target?.type === 'text_generation' ? textGenerationInputLimits.maxAttachments : getReferenceMediaLimit(
      mediaType,
      target?.type === 'video_generation' ? target.data.model : undefined,
    )
    // Fixed frame slots are the actual inputs; their connected image candidates
    // can outlive a replacement without consuming the reference-mode quota.
    const fixedFrameCandidate =
      connection.targetHandle === 'referenceImages' &&
      target?.type === 'video_generation' &&
      isWorkflowFrameMode(target.data.generationMode) &&
      target.data.frameInputs?.version === 1
    if (!fixedFrameCandidate && target?.type !== 'image_generation' && references.length >= referenceLimit) {
      throw referenceLimitError(mediaType)
    }
    const source = workflow.nodes.find((node) => node.id === connection.sourceNodeId)
    if (
      (source?.type === 'image_asset' || source?.type === 'video_asset' || source?.type === 'audio_asset') &&
      source.data.assetId &&
      workflow.edges.some(
        (current) =>
          current.targetNodeId === connection.targetNodeId &&
          isReferenceTargetHandle(current.targetHandle) &&
          referenceAssetIdForEdge(workflow, current) === source.data.assetId &&
          !(
            target?.type === 'video_generation' &&
            target.data.generationMode === 'first_last_frame' &&
            connection.inputRole &&
            current.inputRole &&
            connection.inputRole !== current.inputRole
          ),
      )
    ) {
      throw rendererError('duplicateAssetReference', {
        assetId: source.data.assetId,
      })
    }
    const edges = [...workflow.edges, edge]
    return { ...workflow, edges: target?.type === 'text_generation' ? normalizeReferenceOrders(edges, workflow.nodes) : edges }
  }

  const prompt = workflow.nodes.find((node) => node.id === connection.sourceNodeId)
  if (prompt?.type !== 'prompt') {
    return { ...workflow, edges: [...workflow.edges, edge] }
  }

  const mentionedAssetIds: string[] = []
  const seenAssetIds = new Set<string>()
  for (const segment of parseWorkflowPromptMentions(prompt.data.text)) {
    if (segment.type === 'asset' && !seenAssetIds.has(segment.assetId)) {
      seenAssetIds.add(segment.assetId)
      mentionedAssetIds.push(segment.assetId)
    }
  }

  const references = workflow.edges.filter(
    (current) => current.targetNodeId === connection.targetNodeId && isReferenceTargetHandle(current.targetHandle),
  )
  const usedEdgeIds = new Set(workflow.edges.map((current) => current.id))
  usedEdgeIds.add(edge.id)
  const hydratedEdges: WorkflowEdge[] = []
  const hydratedCounts: Record<AssetType, number> = {
    Image: 0,
    Video: 0,
    Audio: 0,
  }

  for (const assetId of mentionedAssetIds) {
    const source = activeReferenceNodeForAsset(workflow, assetId)
    if (!source) {
      throw rendererError('missingMentionAsset', { assetId })
    }
    const mediaType = referenceMediaTypeForNode(source)
    const mediaConnection = REFERENCE_CONNECTION_BY_MEDIA[mediaType]
    const existing = references.filter((current) => referenceAssetIdForEdge(workflow, current) === assetId)
    if (existing.length > 1) {
      throw rendererError('duplicateVideoAssetReference', {
        videoNodeId: connection.targetNodeId,
        assetId,
      })
    }
    if (existing.length === 1) {
      const existingReference = existing[0]
      if (
        existingReference?.sourceHandle !== mediaConnection.sourceHandle ||
        existingReference.targetHandle !== mediaConnection.targetHandle
      ) {
        throw rendererError('canvasOperationFailed')
      }
      continue
    }

    const mediaReferenceCount = references.filter(
      (current) => current.targetHandle === mediaConnection.targetHandle,
    ).length
    hydratedEdges.push({
      id: nextEdgeIdFrom(usedEdgeIds),
      sourceNodeId: source.id,
      sourceHandle: mediaConnection.sourceHandle,
      targetNodeId: connection.targetNodeId,
      targetHandle: mediaConnection.targetHandle,
      binding: { mode: 'follow_active', sourceNodeId: source.id },
      order: mediaReferenceCount + hydratedCounts[mediaType],
    })
    hydratedCounts[mediaType] += 1
  }

  for (const mediaType of ['Image', 'Video', 'Audio'] as const) {
    const { targetHandle } = REFERENCE_CONNECTION_BY_MEDIA[mediaType]
    const existingCount = references.filter((current) => current.targetHandle === targetHandle).length
    if (
      existingCount + hydratedCounts[mediaType] >
      getReferenceMediaLimit(
        mediaType,
        (() => {
          const target = workflow.nodes.find((node) => node.id === connection.targetNodeId)
          return target?.type === 'video_generation' ? target.data.model : undefined
        })(),
      )
    ) {
      throw referenceLimitError(mediaType)
    }
  }
  assertCanAppendEdges(workflow, 1 + hydratedEdges.length)

  let preflightWorkflow: WorkflowDocument = {
    ...workflow,
    edges: [...workflow.edges, edge],
  }
  for (const hydratedEdge of hydratedEdges) {
    assertValidCandidateEdge(preflightWorkflow, hydratedEdge)
    preflightWorkflow = {
      ...preflightWorkflow,
      edges: [...preflightWorkflow.edges, hydratedEdge],
    }
  }
  return preflightWorkflow
}

export const connectWorkflowNodes = (
  workflow: WorkflowDocument,
  connection: WorkflowConnectionInput,
): WorkflowDocument => buildConnectedWorkflow(workflow, connection)

export type InsertReferenceTarget = Readonly<{
  inputRole?: 'first_frame' | 'last_frame'
  targetNodeId: string
  targetHandle: keyof typeof REFERENCE_MEDIA_BY_TARGET_HANDLE
}>

export const insertAndConnectReferenceAsset = (
  workflow: WorkflowDocument,
  asset: AssetItem,
  position: WorkflowPosition,
  target: InsertReferenceTarget,
): WorkflowDocument => {
  if (
    asset.status !== 'Active' ||
    (asset.assetType !== 'Image' && asset.assetType !== 'Video' && asset.assetType !== 'Audio')
  ) {
    throw rendererError('activeAssetOnly')
  }

  const connection = REFERENCE_CONNECTION_BY_MEDIA[asset.assetType]
  if (target.targetHandle !== connection.targetHandle) {
    throw rendererError('incompatible_handles')
  }

  const existing = canonicalReferenceNodeForAsset(workflow, asset.id)
  if (existing) {
    if (referenceMediaTypeForNode(existing) !== asset.assetType) {
      throw rendererError('canvasOperationFailed')
    }
    const reconciledWorkflow: WorkflowDocument = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === existing.id ? { ...existing, data: referenceAssetNodeData(asset) } : node,
      ),
    }
    return connectWorkflowNodes(reconciledWorkflow, {
      sourceNodeId: existing.id,
      sourceHandle: connection.sourceHandle,
      targetNodeId: target.targetNodeId,
      targetHandle: target.targetHandle,
      ...(target.inputRole ? { inputRole: target.inputRole } : {}),
    })
  }

  const withNode = addAssetNode(workflow, asset, position)
  const source = withNode.nodes.at(-1)
  if (!source) {
    throw rendererError('canvasOperationFailed')
  }
  return connectWorkflowNodes(withNode, {
    sourceNodeId: source.id,
    sourceHandle: connection.sourceHandle,
    targetNodeId: target.targetNodeId,
    targetHandle: target.targetHandle,
    ...(target.inputRole ? { inputRole: target.inputRole } : {}),
  })
}

export * from './canvasModelBranchOperations'

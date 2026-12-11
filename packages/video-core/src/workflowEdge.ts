import type {
  WorkflowDocument,
  WorkflowEdge,
  WorkflowSequenceTrackEdge,
  WorkflowSequenceTrackSourceHandle,
  WorkflowSequenceTrackTargetHandle,
} from './shared/types/workflow'
import { storyboardRowIdFromHandle } from './workflowStoryboard'
import { sanitizeImportedResultRef } from './workflowImportedResult'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const hasOwn = (value: Record<string, unknown>, key: string): boolean => Object.hasOwn(value, key)

const hasExactKeys = (
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean => {
  const allowed = new Set([...required, ...optional])
  return required.every((key) => hasOwn(value, key)) && Object.keys(value).every((key) => allowed.has(key))
}

const isNonBlankString = (value: unknown, maximum: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= maximum && value.trim().length > 0

const sanitizeBinding = (value: unknown, sourceNodeId: string): NonNullable<WorkflowEdge['binding']> | undefined => {
  if (value === undefined) return { mode: 'follow_active', sourceNodeId }
  if (
    !isRecord(value) ||
    !isNonBlankString(value.sourceNodeId, 256) ||
    value.sourceNodeId !== sourceNodeId ||
    (hasOwn(value, 'outputRole') && !isNonBlankString(value.outputRole, 128))
  ) {
    return undefined
  }
  if (value.mode === 'storyboard_row' && hasExactKeys(value, ['mode', 'sourceNodeId', 'bookId', 'rowId', 'policy']) &&
    isNonBlankString(value.bookId, 256) && isNonBlankString(value.rowId, 256) && value.policy === 'follow_latest') {
    return { mode: 'storyboard_row', sourceNodeId, bookId: value.bookId, rowId: value.rowId, policy: 'follow_latest' }
  }
  if (value.mode === 'follow_active' && hasExactKeys(value, ['mode', 'sourceNodeId'], ['outputRole'])) {
    return {
      mode: 'follow_active',
      sourceNodeId,
      ...(typeof value.outputRole === 'string' ? { outputRole: value.outputRole } : {}),
    }
  }
  if (value.mode === 'asset' && hasExactKeys(value, ['mode', 'sourceNodeId', 'assetId'], ['outputRole']) && isNonBlankString(value.assetId, 256)) {
    return { mode: 'asset', sourceNodeId, assetId: value.assetId, ...(typeof value.outputRole === 'string' ? { outputRole: value.outputRole } : {}) }
  }
  if (value.mode === 'imported' && hasExactKeys(value, ['mode', 'sourceNodeId', 'snapshotId', 'outputId'], ['outputRole'])) {
    const reference = sanitizeImportedResultRef({ snapshotId: value.snapshotId, outputId: value.outputId })
    return reference ? { mode: 'imported', sourceNodeId, ...reference, ...(typeof value.outputRole === 'string' ? { outputRole: value.outputRole } : {}) } : undefined
  }
  if (
    value.mode === 'pinned' &&
    hasExactKeys(value, ['mode', 'sourceNodeId', 'runId', 'artifactId'], ['contentIdentity', 'outputRole']) &&
    isNonBlankString(value.runId, 256) &&
    isNonBlankString(value.artifactId, 256) &&
    (!hasOwn(value, 'contentIdentity') || isNonBlankString(value.contentIdentity, 20_000))
  ) {
    return {
      mode: 'pinned',
      sourceNodeId,
      runId: value.runId,
      artifactId: value.artifactId,
      ...(typeof value.contentIdentity === 'string' ? { contentIdentity: value.contentIdentity } : {}),
      ...(typeof value.outputRole === 'string' ? { outputRole: value.outputRole } : {}),
    }
  }
  return undefined
}

export const isWorkflowSequenceTrackSourceHandle = (handle: unknown): handle is WorkflowSequenceTrackSourceHandle =>
  handle === 'silentVideo' || handle === 'separatedAudio'

export const isWorkflowSequenceTrackTargetHandle = (handle: unknown): handle is WorkflowSequenceTrackTargetHandle =>
  handle === 'sequencePicture' || handle === 'sequenceAudio'

type TrackEdgeCandidate = { sourceHandle?: unknown; targetHandle?: unknown; order?: unknown }

/** Shared by edge parsing and graph validation, which also checks the actual endpoint nodes. */
const hasSymbolicTrackShape = <T extends TrackEdgeCandidate>(
  edge: T,
): edge is T & Pick<WorkflowSequenceTrackEdge, 'sourceHandle' | 'targetHandle' | 'order'> =>
  edge.order === 0 && !Object.hasOwn(edge, 'binding') && !Object.hasOwn(edge, 'inputRole') && (
    (edge.sourceHandle === 'silentVideo' && edge.targetHandle === 'sequencePicture') ||
    (edge.sourceHandle === 'separatedAudio' && edge.targetHandle === 'sequenceAudio')
  )

export const isWorkflowSequenceTrackEdge = (edge: WorkflowEdge): edge is WorkflowSequenceTrackEdge =>
  hasSymbolicTrackShape(edge)

export const sanitizeWorkflowEdge = (value: unknown): WorkflowEdge | undefined => {
  if (
    !isRecord(value) ||
    !hasExactKeys(
      value,
      ['id', 'sourceNodeId', 'sourceHandle', 'targetNodeId', 'targetHandle', 'order'],
      ['binding', 'inputRole'],
    ) ||
    !isNonBlankString(value.id, 256) ||
    !isNonBlankString(value.sourceNodeId, 256) ||
    (!['image', 'video', 'audio', 'text', 'sequence'].includes(value.sourceHandle as string) &&
      !isWorkflowSequenceTrackSourceHandle(value.sourceHandle) && !storyboardRowIdFromHandle(value.sourceHandle)) ||
    !isNonBlankString(value.targetNodeId, 256) ||
    (!['prompt', 'referenceImages', 'referenceVideos', 'referenceAudios', 'shotInput', 'sequenceMedia', 'localMedia'].includes(value.targetHandle as string) &&
      !isWorkflowSequenceTrackTargetHandle(value.targetHandle)) ||
    !Number.isSafeInteger(value.order) ||
    (value.order as number) < 0
  ) {
    return undefined
  }
  if (isWorkflowSequenceTrackSourceHandle(value.sourceHandle) || isWorkflowSequenceTrackTargetHandle(value.targetHandle)) {
    // Unlike legacy media edges, reading a symbolic track edge must not synthesize a follow_active binding.
    return hasSymbolicTrackShape(value) ? {
      id: value.id,
      sourceNodeId: value.sourceNodeId,
      sourceHandle: value.sourceHandle,
      targetNodeId: value.targetNodeId,
      targetHandle: value.targetHandle,
      order: value.order,
    } : undefined
  }
  const binding = sanitizeBinding(value.binding, value.sourceNodeId)
  if (!binding) return undefined
  const rowId = storyboardRowIdFromHandle(value.sourceHandle)
  if (rowId || value.targetHandle === 'shotInput' || binding.mode === 'storyboard_row') {
    if (!rowId || value.targetHandle !== 'shotInput' || binding.mode !== 'storyboard_row' || binding.rowId !== rowId || value.order !== 0 || value.inputRole !== undefined) return undefined
  }
  if (value.inputRole !== undefined &&
      (!['first_frame', 'last_frame'].includes(value.inputRole as string) || value.sourceHandle !== 'image' || value.targetHandle !== 'referenceImages')) return undefined
  return {
    id: value.id,
    sourceNodeId: value.sourceNodeId,
    sourceHandle: value.sourceHandle as WorkflowEdge['sourceHandle'],
    targetNodeId: value.targetNodeId,
    targetHandle: value.targetHandle as WorkflowEdge['targetHandle'],
    order: value.order as number,
    binding,
    ...(value.inputRole ? { inputRole: value.inputRole as 'first_frame' | 'last_frame' } : {}),
  }
}

export const migrateWorkflowEdgeBindings = (workflow: WorkflowDocument): WorkflowDocument => {
  if (workflow.edges.every((edge) => edge.binding !== undefined || isWorkflowSequenceTrackEdge(edge))) return workflow
  return {
    ...workflow,
    edges: workflow.edges.map((edge) =>
      edge.binding || isWorkflowSequenceTrackEdge(edge)
        ? edge
        : {
            ...edge,
            binding: { mode: 'follow_active' as const, sourceNodeId: edge.sourceNodeId },
          },
    ),
  }
}

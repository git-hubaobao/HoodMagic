import type { WorkflowImportedResultRef, WorkflowImportedSelection, WorkflowImportedResultNode } from './shared/types/workflowImportedResults'
import { hasExactKeys, isRecord, isNonBlankString, sanitizePosition } from './workflowSanitizerPrimitives'

const identity = (value: unknown): value is string => isNonBlankString(value, 240) && !/[\u0000-\u001f\u007f]/u.test(value)
export function sanitizeImportedResultRef(value: unknown): WorkflowImportedResultRef | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['snapshotId', 'outputId']) || !identity(value.snapshotId) || !identity(value.outputId)) return undefined
  return { snapshotId: value.snapshotId, outputId: value.outputId }
}
export function sanitizeImportedSelection(value: unknown): WorkflowImportedSelection | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['snapshotId', 'outputId', 'mode']) || !['fallback', 'pinned'].includes(String(value.mode))) return undefined
  const reference = sanitizeImportedResultRef({ snapshotId: value.snapshotId, outputId: value.outputId })
  return reference ? { ...reference, mode: value.mode as 'fallback' | 'pinned' } : undefined
}
export function sanitizeImportedResultNode(value: unknown): WorkflowImportedResultNode | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['id', 'type', 'position', 'data'], ['groupId']) || value.type !== 'imported_result' || !identity(value.id) || (value.groupId !== undefined && !identity(value.groupId)) || !isRecord(value.data)) return undefined
  const data = value.data, position = sanitizePosition(value.position)
  if (!position || !hasExactKeys(data, ['name', 'mediaKind', 'reference']) || !isNonBlankString(data.name, 500) || !['text', 'image', 'video', 'audio'].includes(String(data.mediaKind))) return undefined
  const reference = sanitizeImportedResultRef(data.reference)
  return reference ? { id: value.id, type: 'imported_result', position, ...(typeof value.groupId === 'string' ? { groupId: value.groupId } : {}), data: { name: data.name, mediaKind: data.mediaKind as WorkflowImportedResultNode['data']['mediaKind'], reference } } : undefined
}

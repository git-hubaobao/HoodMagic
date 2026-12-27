import type { WorkflowAnimationSourceNode, WorkflowDirectorSceneNode, WorkflowDirectorStageNode, WorkflowPhotoEditorSourceNode, WorkflowNode } from './shared/types/workflow'
import { hasExactKeys, isNonBlankString, isSafeIntegerAtLeast } from './workflowSanitizerPrimitives'

type DocumentSource = WorkflowDirectorSceneNode | WorkflowDirectorStageNode | WorkflowAnimationSourceNode | WorkflowPhotoEditorSourceNode

export const isDocumentSourceType = (type: unknown): type is DocumentSource['type'] =>
  type === 'director_stage' || type === 'director_scene' || type === 'animation_source' || type === 'photocraft_source'

export const isDocumentSourceNode = (node: WorkflowNode): node is DocumentSource => isDocumentSourceType(node.type)

/** Native stores start at revision one. Only Main can resolve the original and check ownership. */
export function sanitizeDocumentSourceData(
  type: DocumentSource['type'],
  data: Record<string, unknown>,
): DocumentSource['data'] | undefined {
  const { documentId, label, sourceRevision } = data
  const identity = type === 'director_stage' || type === 'director_scene' ? /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/u : /^[\w:.-]{1,180}$/u
  if (!hasExactKeys(data, ['documentId', 'label', 'sourceRevision']) ||
      typeof documentId !== 'string' || !identity.test(documentId) || documentId === '.' || documentId === '..' ||
      !isNonBlankString(label, 500) || /[\p{Cc}\p{Cs}]/u.test(label) || !isSafeIntegerAtLeast(sourceRevision, 1)) return undefined
  return { documentId, label, sourceRevision }
}

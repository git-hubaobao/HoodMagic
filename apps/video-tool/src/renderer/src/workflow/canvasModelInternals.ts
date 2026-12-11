import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { WorkflowDocument, WorkflowImageArtifactPublicSnapshot } from '@hoodmagic/video-core'

import { rendererError } from '../i18n'

export const cloneCanvasModelValue = <Value>(value: Value): Value => structuredClone(value)

export { hasSameWorkflowPersistedContent } from '@hoodmagic/video-core'

export const createCanvasSequentialId = (
  workflow: WorkflowDocument,
  prefix: string,
  kind: 'node' | 'edge' = 'node',
  reservedIds: ReadonlySet<string> = new Set(),
): string => {
  const ids = new Set(kind === 'node' ? workflow.nodes.map((node) => node.id) : workflow.edges.map((edge) => edge.id))
  let index = 1
  while (ids.has(`${prefix}-${index}`) || (kind === 'node' && reservedIds.has(`${prefix}-${index}`))) {
    index += 1
  }
  return `${prefix}-${index}`
}

export const safeCanvasImageSnapshot = (
  artifact: ImageArtifactPublicDto | WorkflowImageArtifactPublicSnapshot,
): WorkflowImageArtifactPublicSnapshot => {
  const expectedUrl = `hoodmagic-image://artifact/${encodeURIComponent(artifact.id)}`
  if (!artifact.id.trim() || !artifact.taskId.trim() || !artifact.outputId.trim() || artifact.fileUrl !== expectedUrl) {
    throw rendererError('canvasOperationFailed')
  }
  return cloneCanvasModelValue(artifact) as WorkflowImageArtifactPublicSnapshot
}

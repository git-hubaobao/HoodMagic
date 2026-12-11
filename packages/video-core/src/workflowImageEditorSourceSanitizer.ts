import type { WorkflowImageGenerationNode } from './shared/types/workflow'
import { hasExactKeys, hasOwn, isRecord, isSafeImageStableValue } from './workflowSanitizerPrimitives'

/** Accept only graph identities persisted by the image-editor submit command. */
export const sanitizeImageEditorSource = (value: unknown): WorkflowImageGenerationNode['data']['imageEditorSource'] => {
  if (!isRecord(value) || !hasExactKeys(value, ['sourceNodeId'], ['edgeId', 'runId', 'artifactId', 'assetId']))
    return undefined
  if (!isSafeImageStableValue(value.sourceNodeId, 256)) return undefined
  if (
    (hasOwn(value, 'edgeId') && !isSafeImageStableValue(value.edgeId, 256)) ||
    (hasOwn(value, 'runId') && !isSafeImageStableValue(value.runId, 256)) ||
    (hasOwn(value, 'artifactId') && !isSafeImageStableValue(value.artifactId, 256)) ||
    (hasOwn(value, 'assetId') && !isSafeImageStableValue(value.assetId, 256)) ||
    hasOwn(value, 'runId') !== hasOwn(value, 'artifactId') ||
    (hasOwn(value, 'assetId') && hasOwn(value, 'artifactId'))
  )
    return undefined
  return Object.freeze({
    sourceNodeId: value.sourceNodeId as string,
    ...(hasOwn(value, 'edgeId') ? { edgeId: value.edgeId as string } : {}),
    ...(hasOwn(value, 'runId') ? { runId: value.runId as string } : {}),
    ...(hasOwn(value, 'artifactId') ? { artifactId: value.artifactId as string } : {}),
    ...(hasOwn(value, 'assetId') ? { assetId: value.assetId as string } : {}),
  })
}

import type { WorkflowEmbeddedAsset } from './shared/types/workflow'
import type { VideoContentRole } from './shared/types/videoGenerationPrimitives'
import { sanitizeEmbeddedAsset } from './workflowSanitizerPrimitives'

export type WorkflowRecipeReferenceAsset = WorkflowEmbeddedAsset & Readonly<{
  mediaType: 'Image' | 'Video' | 'Audio'
  /** Legacy operation references omit these; transferred recipes always record them. */
  role?: VideoContentRole
  order?: number
}>

export const sanitizeWorkflowRecipeReferenceAssets = (value: unknown, audioOnly = false): readonly WorkflowRecipeReferenceAsset[] | undefined => {
  if (!Array.isArray(value) || value.length > 32) return undefined
  const result: WorkflowRecipeReferenceAsset[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return undefined
    const { mediaType, role, order, ...data } = entry as Record<string, unknown>
    const asset = sanitizeEmbeddedAsset(data)
    if (!asset || !(audioOnly ? ['Image', 'Audio'] : ['Image', 'Video', 'Audio']).includes(String(mediaType)) ||
      (order !== undefined && (!Number.isSafeInteger(order) || (order as number) < 0)) ||
      (role !== undefined && !(mediaType === 'Image' ? ['first_frame', 'last_frame', 'reference_image'] :
        mediaType === 'Audio' ? ['reference_audio'] : ['reference_video']).includes(String(role)))) return undefined
    result.push({ ...asset, mediaType: mediaType as WorkflowRecipeReferenceAsset['mediaType'],
      ...(role === undefined ? {} : { role: role as VideoContentRole }), ...(order === undefined ? {} : { order: order as number }) })
  }
  return result
}

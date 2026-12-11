import type { AssetType, WorkflowNode } from '@hoodmagic/video-core'

import {
  REFERENCE_PICKER_MEDIA,
  type ReferencePickerIntent,
  type ReferencePickerTargetHandle,
} from '../../../workflow/canvasReferencePickerModel'
import { REFERENCE_ASSET_OFFSET_X } from '../../../workflow/canvasWorkflowLoader'

export type ReferencePickerSource = 'context' | 'inspector'

type ReferencePickerIntentOptions = Readonly<{
  mediaType: AssetType
  openerBounds: Pick<DOMRect, 'height' | 'left' | 'top' | 'width'>
  source: ReferencePickerSource
  targetHandle: ReferencePickerTargetHandle
  targetNode: WorkflowNode
  token: number
}>

export const referencePickerIntentForNode = ({
  mediaType,
  openerBounds,
  source,
  targetHandle,
  targetNode,
  token,
}: ReferencePickerIntentOptions): ReferencePickerIntent | undefined => {
  if (REFERENCE_PICKER_MEDIA[targetHandle] !== mediaType) return undefined
  if (targetNode.type !== 'video_generation' && !(source === 'context' && targetNode.type === 'image_generation')) {
    return undefined
  }
  return {
    token,
    targetNodeId: targetNode.id,
    targetHandle,
    mediaType,
    clientPoint: {
      x: openerBounds.left + openerBounds.width / 2,
      y: openerBounds.top + openerBounds.height / 2,
    },
    flowPosition: {
      x: targetNode.position.x - REFERENCE_ASSET_OFFSET_X,
      y: targetNode.position.y,
    },
  }
}

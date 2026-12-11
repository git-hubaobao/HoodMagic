import type { AssetType } from '@hoodmagic/video-core'
import { Link2 } from 'lucide-react'
import type { JSX } from 'react'

import { assetTypeLabel, formatMessage, getCopy } from '../../i18n'
import { useWorkflowNodeActions } from './workflowNodeActions'

type ReferenceMediaType = Extract<AssetType, 'Image' | 'Video' | 'Audio'>

const referenceTargetForMediaType = (
  mediaType: ReferenceMediaType,
): 'referenceImages' | 'referenceVideos' | 'referenceAudios' =>
  mediaType === 'Image' ? 'referenceImages' : mediaType === 'Video' ? 'referenceVideos' : 'referenceAudios'

export const WorkflowNodeReferenceControls = ({
  mediaTypes,
  nodeId,
}: Readonly<{
  mediaTypes: readonly ReferenceMediaType[]
  nodeId: string
}>): JSX.Element | null => {
  const actions = useWorkflowNodeActions(nodeId)
  const copy = getCopy(actions.language)
  const t = copy.canvas
  if (!actions.onOpenContextPicker || mediaTypes.length === 0) return null

  return (
    <fieldset aria-label={copy.inspector.references} className="nodrag workflow-node-reference-controls">
      {mediaTypes.map((mediaType) => {
        const targetHandle = referenceTargetForMediaType(mediaType)
        const referenceCount = actions.workflow.edges.filter(
          (edge) => edge.targetNodeId === nodeId && edge.targetHandle === targetHandle,
        ).length
        const label = formatMessage(t.referencePickerTitle, { type: assetTypeLabel(mediaType, actions.language) })
        return (
          <button
            aria-label={label}
            className="workflow-node-reference-controls__trigger"
            disabled={actions.mutationsDisabled}
            key={mediaType}
            onClick={(event) => actions.onOpenContextPicker?.(nodeId, targetHandle, mediaType, event.currentTarget)}
            onPointerDown={(event) => event.stopPropagation()}
            type="button"
          >
            <Link2 aria-hidden="true" size={13} />
            <span>{label}</span>
            <small>{referenceCount}</small>
          </button>
        )
      })}
    </fieldset>
  )
}

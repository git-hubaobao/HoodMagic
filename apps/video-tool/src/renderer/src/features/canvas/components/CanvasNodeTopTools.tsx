import type { WorkflowDocument } from '@hoodmagic/video-core'
import { LoaderCircle, Unlink } from 'lucide-react'
import type { CSSProperties, JSX, RefObject, SyntheticEvent } from 'react'
import { useWorkflowNodeActions } from '../../../components/workflow/workflowNodeActions'
import { getCopy } from '../../../i18n'
import { TextGenerationAttachmentControls } from '../../../components/workflow/TextGenerationAttachmentControls'
import { NodeUploadControl } from './CanvasNodeComposerControls'
import type { CanvasNodeComposerScreenPosition, CanvasNodeComposerScreenSize } from './canvasNodeComposerPosition'

type UploadNode = Extract<
  WorkflowDocument['nodes'][number],
  { type: 'image_generation' | 'video_generation' | 'audio_generation' | 'text_generation' }
>

const stopOverlayEvent = (event: SyntheticEvent): void => event.stopPropagation()

export const CanvasNodeTopTools = ({
  node,
  position,
  repositionToken,
  stageSize,
  topToolsRef,
}: Readonly<{
  node: UploadNode
  position: CanvasNodeComposerScreenPosition
  repositionToken: string
  stageSize: CanvasNodeComposerScreenSize
  topToolsRef: RefObject<HTMLFieldSetElement | null>
}>): JSX.Element => {
  const actions = useWorkflowNodeActions(node.id)
  const t = getCopy(actions.language).canvas
  const detaching = actions.detachingAssetNodeIds?.has(node.id) ?? false
  const canDetach = Boolean(node.type!=='text_generation'&&node.data.sourceAsset && actions.onDetachAsset)
  const detachDisabled = actions.mutationsDisabled || actions.runningNodeIds.has(node.id) || detaching
  const stageWidth = stageSize.width > 0 ? `${stageSize.width}px` : '100%'
  const style: CSSProperties & Record<'--canvas-node-overlay-stage-width', string> = {
    '--canvas-node-overlay-stage-width': stageWidth,
    left: position.left,
    top: position.top,
  }
  return (
    <fieldset
      aria-label={'Node tools'}
      className={'canvas-node-top-tools nodrag nopan nowheel'}
      data-node-id={node.id}
      data-placement={position.placement}
      onClick={stopOverlayEvent}
      onDoubleClick={stopOverlayEvent}
      onKeyDown={stopOverlayEvent}
      onPointerDown={stopOverlayEvent}
      onPointerUp={stopOverlayEvent}
      onWheel={stopOverlayEvent}
      ref={topToolsRef}
      style={style}
    >
      {node.type==='text_generation'?<TextGenerationAttachmentControls uploadOnly disabled={actions.mutationsDisabled || actions.runningNodeIds.has(node.id)} node={node}/>:<NodeUploadControl
        mediaType={node.type === 'image_generation' ? 'Image' : node.type === 'video_generation' ? 'Video' : 'Audio'}
        menuPlacement={'viewport'}
        nodeId={node.id}
        repositionToken={repositionToken}
      />}
      {canDetach ? (
        <button
          aria-busy={detaching || undefined}
          aria-label={detaching ? t.removingCurrentAsset : t.removeCurrentAsset}
          className="canvas-node-top-tools__detach"
          disabled={detachDisabled}
          onClick={() => void actions.onDetachAsset?.(node.id)}
          title={detaching ? t.removingCurrentAsset : t.removeCurrentAsset}
          type="button"
        >
          {detaching ? (
            <LoaderCircle aria-hidden="true" className="is-spinning" size={14} />
          ) : (
            <Unlink aria-hidden="true" size={14} />
          )}
        </button>
      ) : null}
    </fieldset>
  )
}

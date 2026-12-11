import { useWorkflowMaterialReplacement } from '../../../components/workflow/useWorkflowMaterialReplacement'
import type { LocalMediaRecipe, WorkflowDocument } from '@hoodmagic/video-core'
import type { JSX, RefObject } from 'react'
import { getVideoToolApi } from '../../../api'
import { useWorkflowNodeActions } from '../../../components/workflow/workflowNodeActions'
import { CanvasAssetLocalMediaTools } from './CanvasAssetLocalMediaTools'
import { isLocalMediaAsset, localMediaBinding, type LocalMediaAsset } from './canvasAssetLocalMedia'
import { CanvasNodeTopTools } from './CanvasNodeTopTools'
import type { CanvasNodeComposerStageRef } from './canvasNodeComposerInteraction'
import type { CanvasNodeComposerScreenPosition } from './canvasNodeComposerPosition'
import { useCanvasNodeTopToolsPlacement } from './useCanvasNodeTopToolsPlacement'

type UploadNode = Extract<
  WorkflowDocument['nodes'][number],
  { type: 'image_generation' | 'video_generation' | 'audio_generation' | 'text_generation' }
>

export type CanvasNodeTopToolsComposerPlacement = Readonly<{
  nodeId: string
  position: CanvasNodeComposerScreenPosition
}>

const isUploadNode = (node: WorkflowDocument['nodes'][number] | undefined): node is UploadNode =>
  node?.type === 'image_generation' ||
  node?.type === 'video_generation' ||
  node?.type === 'audio_generation' ||
  node?.type === 'text_generation'

const PositionedCanvasNodeTopTools = ({
  hasComposer,
  measuredComposerPosition,
  node,
  stageRef,
  topToolsRef,
}: Readonly<{
  hasComposer: boolean
  measuredComposerPosition?: CanvasNodeComposerScreenPosition | undefined
  node: UploadNode
  stageRef: CanvasNodeComposerStageRef
  topToolsRef: RefObject<HTMLFieldSetElement | null>
}>): JSX.Element => {
  const { position, repositionToken, stageSize } = useCanvasNodeTopToolsPlacement({
    hasComposer,
    measuredComposerPosition,
    node,
    stageRef,
    topToolsRef,
  })
  return (
    <CanvasNodeTopTools
      node={node}
      position={position}
      repositionToken={repositionToken}
      stageSize={stageSize}
      topToolsRef={topToolsRef}
    />
  )
}

const SelectedAssetLocalMediaTools = ({ node, workflow, stageRef, topToolsRef, onSaveRecipe }: {
  node: LocalMediaAsset
  onSaveRecipe?: ((nodeId: string, recipe: LocalMediaRecipe) => boolean) | undefined
  workflow: WorkflowDocument
  stageRef: CanvasNodeComposerStageRef
  topToolsRef: RefObject<HTMLFieldSetElement | null>
}) => {
  const actions = useWorkflowNodeActions(node.id)
  const api = typeof window === 'undefined' ? undefined : getVideoToolApi()
  if (!api?.getWorkflowForCanvasItem || !api.startCanvasLocalMedia || !api.getCanvasLocalMedia || !api.cancelCanvasLocalMedia) return null
  return <CanvasAssetLocalMediaTools key={JSON.stringify([workflow.id, localMediaBinding(node)])}
    api={api} workflow={workflow} node={node} onSaveRecipe={onSaveRecipe} stageRef={stageRef} topToolsRef={topToolsRef} language={actions.language}
    disabled={actions.mutationsDisabled || actions.runningNodeIds.has(node.id) || actions.uploadingAssetNodeIds?.has(node.id) === true} />
}

export const CanvasNodeTopToolsLayer = ({
  activeComposerNodeId,
  composerPlacement,
  editingImageNodeId,
  onSaveRecipe,
  selectedNodeCount,
  selectedNodeId,
  selectionGestureActive,
  stageRef,
  topToolsRef,
  workflow,
}: Readonly<{
  activeComposerNodeId?: string | undefined
  composerPlacement?: CanvasNodeTopToolsComposerPlacement | undefined
  editingImageNodeId?: string | undefined
  onSaveRecipe?: ((nodeId: string, recipe: LocalMediaRecipe) => boolean) | undefined
  selectedNodeCount: number
  selectedNodeId?: string | undefined
  selectionGestureActive: boolean
  stageRef: CanvasNodeComposerStageRef
  topToolsRef: RefObject<HTMLFieldSetElement | null>
  workflow: WorkflowDocument
}>): JSX.Element | null => {
  const canReplaceMaterial = useWorkflowMaterialReplacement(selectedNodeId ?? '')
  if (editingImageNodeId || selectedNodeCount !== 1 || !selectedNodeId || selectionGestureActive) return null
  const node = workflow.nodes.find((candidate) => candidate.id === selectedNodeId)
  if (isLocalMediaAsset(node)) return <SelectedAssetLocalMediaTools node={node} workflow={workflow} onSaveRecipe={onSaveRecipe}
    stageRef={stageRef} topToolsRef={topToolsRef} />
  if (!isUploadNode(node) || (node.type !== 'text_generation' && !canReplaceMaterial)) return null
  return (
    <PositionedCanvasNodeTopTools
      hasComposer={activeComposerNodeId === node.id}
      measuredComposerPosition={composerPlacement?.nodeId === node.id ? composerPlacement.position : undefined}
      node={node}
      stageRef={stageRef}
      topToolsRef={topToolsRef}
    />
  )
}

import { ConnectionLineType, ConnectionMode, SelectionMode } from '@xyflow/react'
import { CANVAS_VIEWPORT_LIMITS } from '../../../../../shared/canvasViewport'

import { CANVAS_DELETE_OWNERSHIP } from '../../../workflow/canvasCommandModel'
import type { CanvasFlowStageProps } from '../components/CanvasFlowStage'
import { type CanvasFlowStageEventOptions, createCanvasFlowStageEventProps } from './createCanvasFlowStageEventProps'

type UseCanvasFlowStagePropsOptions = CanvasFlowStageEventOptions &
  Readonly<{
    wheel?: 'zoom'|'pan' | undefined
    flowEdges: NonNullable<CanvasFlowStageProps['edges']>
    flowNodes: NonNullable<CanvasFlowStageProps['nodes']>
    graphAriaLabel: string
    handleConnect: NonNullable<CanvasFlowStageProps['onConnect']>
    handleConnectEnd: NonNullable<CanvasFlowStageProps['onConnectEnd']>
    handleConnectStart: NonNullable<CanvasFlowStageProps['onConnectStart']>
    handleDragOver: NonNullable<CanvasFlowStageProps['onDragOver']>
    handleDrop: NonNullable<CanvasFlowStageProps['onDrop']>
    handleEdgesChange: NonNullable<CanvasFlowStageProps['onEdgesChange']>
    handleMoveEnd: NonNullable<CanvasFlowStageProps['onMoveEnd']>
    handleNodesChange: NonNullable<CanvasFlowStageProps['onNodesChange']>
    initialViewport: NonNullable<CanvasFlowStageProps['defaultViewport']>
    nodeTypes: NonNullable<CanvasFlowStageProps['nodeTypes']>
    spacePanActive: boolean
    stageAriaLabel: string
    stageOnKeyDown: CanvasFlowStageProps['stageOnKeyDown']
    theme: NonNullable<CanvasFlowStageProps['colorMode']>
  }>

export const useCanvasFlowStageProps = ({
  wheel = 'zoom',
  flowEdges,
  flowNodes,
  graphAriaLabel,
  handleConnect,
  handleConnectEnd,
  handleConnectStart,
  handleDragOver,
  handleDrop,
  handleEdgesChange,
  handleMoveEnd,
  handleNodesChange,
  initialViewport,
  nodeTypes,
  spacePanActive,
  stageAriaLabel,
  stageOnKeyDown,
  theme,
  ...eventOptions
}: UseCanvasFlowStagePropsOptions): CanvasFlowStageProps => ({
  ...createCanvasFlowStageEventProps(eventOptions),
  'aria-label': graphAriaLabel,
  colorMode: theme,
  connectionLineType: ConnectionLineType.Bezier,
  connectionMode: ConnectionMode.Strict,
  defaultEdgeOptions: { type: 'default' },
  defaultViewport: initialViewport,
  deleteKeyCode: CANVAS_DELETE_OWNERSHIP.reactFlowDeleteKeyCode,
  edges: flowEdges,
  maxZoom: CANVAS_VIEWPORT_LIMITS.maximumZoom,
  minZoom: CANVAS_VIEWPORT_LIMITS.minimumZoom,
  multiSelectionKeyCode: ['Control', 'Meta', 'Shift'],
  nodeTypes,
  nodes: flowNodes,
  nodesConnectable: !eventOptions.mutationsDisabled,
  nodesDraggable: !eventOptions.mutationsDisabled,
  onlyRenderVisibleElements: true,
  onConnect: handleConnect,
  onConnectEnd: handleConnectEnd,
  onConnectStart: handleConnectStart,
  onDragOver: handleDragOver,
  onDrop: handleDrop,
  onEdgesChange: handleEdgesChange,
  onMoveEnd: handleMoveEnd,
  onNodesChange: handleNodesChange,
  panOnDrag: spacePanActive ? [0, 1] : [1],
  panOnScroll: wheel==='pan',
  proOptions: { hideAttribution: true },
  selectionKeyCode: 'Shift',
  selectionMode: SelectionMode.Partial,
  selectionOnDrag: !spacePanActive,
  spacePanActive,
  stageAriaLabel,
  stageOnKeyDown,
  stageRef: eventOptions.canvasElementRef,
  zoomOnDoubleClick: false,
  zoomOnScroll: wheel==='zoom',
})

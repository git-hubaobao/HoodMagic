import { Background, BackgroundVariant, Controls, ReactFlow, type ReactFlowProps, ViewportPortal } from '@xyflow/react'
import { type KeyboardEventHandler, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react'

import { CanvasMotionContext, createCanvasMotion } from '../../../components/workflow/MovingNodePreview'
import { PopoverBoundaryProvider } from '../../../components/PopoverBoundaryContext'
import { NodeInternalsBatcherProvider } from '../../../components/workflow/nodeInternalsBatcher'
import type { WorkflowFlowEdge, WorkflowFlowNode } from '../../../workflow/workflowAdapter'
import { type CanvasAlignmentGuide, canvasAlignmentGuides } from './canvasAlignmentGuides'

export type CanvasFlowStageProps = Readonly<{
  children?: ReactNode
  spacePanActive: boolean
  stageAriaLabel: string
  stageOnKeyDown: KeyboardEventHandler<HTMLDivElement>
  stageRef: RefObject<HTMLDivElement | null>
}> &
  ReactFlowProps<WorkflowFlowNode, WorkflowFlowEdge>

export const CanvasFlowStage = ({
  children,
  spacePanActive,
  stageAriaLabel,
  stageOnKeyDown,
  stageRef,
  ...reactFlowProps
}: CanvasFlowStageProps) => {
  const [motion] = useState(createCanvasMotion)
  const zoom = useRef(reactFlowProps.defaultViewport?.zoom ?? 1)
  const frame = useRef<number | undefined>(undefined)
  const pending = useRef<Readonly<{ moving: WorkflowFlowNode[]; nodes: WorkflowFlowNode[] }> | undefined>(undefined)
  const [guideFrame, setGuideFrame] = useState<Readonly<{ lines: CanvasAlignmentGuide[]; zoom: number }>>()
  const clearGuides = useCallback(() => {
    pending.current = undefined
    if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    frame.current = undefined
    setGuideFrame(undefined)
  }, [])
  useEffect(() => {
    window.addEventListener('blur', clearGuides)
    return () => {
      window.removeEventListener('blur', clearGuides)
      if (frame.current !== undefined) cancelAnimationFrame(frame.current)
    }
  }, [clearGuides])
  const updateGuides = (moving: WorkflowFlowNode[]) => {
    if (!reactFlowProps.nodes || reactFlowProps.nodesDraggable === false) return
    pending.current = { moving, nodes: reactFlowProps.nodes }
    if (frame.current !== undefined) return
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined
      const next = pending.current
      pending.current = undefined
      if (!next) return
      const lines = canvasAlignmentGuides(next.moving, next.nodes, zoom.current)
      setGuideFrame(lines.length ? { lines, zoom: zoom.current } : undefined)
    })
  }

  return <PopoverBoundaryProvider boundaryRef={stageRef}>
    <div
      aria-label={stageAriaLabel}
      className="canvas-stage"
      data-space-pan={spacePanActive ? 'true' : 'false'}
      onClickCapture={(event) => {
        const target = event.target
        if (!(target instanceof Element) || target.closest(
          'button, input, textarea, select, a, label, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"], .nokey, dialog, [role="dialog"]',
        )) return
        // Rich node bodies can stop click bubbling to React Flow. Establish the
        // same keyboard owner without interfering with child editors or modals.
        target.closest<HTMLElement>('.react-flow__node[data-id]')?.focus({ preventScroll: true })
      }}
      onKeyDown={stageOnKeyDown}
      onPointerCancelCapture={clearGuides}
      ref={stageRef}
      role="application"
      // The composite canvas owns keyboard commands and needs a stable focus target.
      // biome-ignore lint/a11y/noNoninteractiveTabindex: See comment above.
      tabIndex={0}
    >
      <CanvasMotionContext.Provider value={motion}>
      <NodeInternalsBatcherProvider>
        <ReactFlow<WorkflowFlowNode, WorkflowFlowEdge>
          {...reactFlowProps}
          onMove={(event, viewport) => {
            motion.moving(viewport.zoom)
            zoom.current = viewport.zoom
            reactFlowProps.onMove?.(event, viewport)
          }}
          onMoveEnd={(event, viewport) => {
            motion.settle()
            reactFlowProps.onMoveEnd?.(event, viewport)
          }}
          onNodeDrag={(event, node, moving) => {
            reactFlowProps.onNodeDrag?.(event, node, moving)
            updateGuides(moving.length ? moving : [node])
          }}
          onNodeDragStop={(event, node, moving) => {
            clearGuides()
            reactFlowProps.onNodeDragStop?.(event, node, moving)
          }}
          onSelectionDrag={(event, moving) => {
            reactFlowProps.onSelectionDrag?.(event, moving)
            updateGuides(moving)
          }}
          onSelectionDragStop={(event, moving) => {
            clearGuides()
            reactFlowProps.onSelectionDragStop?.(event, moving)
          }}
        >
          <Background color="var(--canvas-grid-dot)" gap={22} size={1.15} variant={BackgroundVariant.Dots} />
          <Controls position="bottom-right" showInteractive={false} />
          {children}
          {guideFrame ? <ViewportPortal>
            {guideFrame.lines.map(line => {
              const thickness = 1 / guideFrame.zoom
              return <div
                aria-hidden="true"
                data-canvas-alignment-guide={line.axis}
                key={line.axis}
                style={{
                  position: 'absolute', pointerEvents: 'none', backgroundColor: 'var(--handle-interactive)', opacity: 0.72,
                  left: line.axis === 'x' ? line.at : line.from,
                  top: line.axis === 'y' ? line.at : line.from,
                  width: line.axis === 'x' ? thickness : line.to - line.from,
                  height: line.axis === 'y' ? thickness : line.to - line.from,
                }}
              />
            })}
          </ViewportPortal> : null}
        </ReactFlow>
      </NodeInternalsBatcherProvider>
      </CanvasMotionContext.Provider>
    </div>
  </PopoverBoundaryProvider>
}

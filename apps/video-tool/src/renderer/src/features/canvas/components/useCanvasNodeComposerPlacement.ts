import type { WorkflowDocument } from '@hoodmagic/video-core'
import { type RefObject, useLayoutEffect, useMemo, useState } from 'react'
import type { CanvasNodeComposerStageRef } from './canvasNodeComposerInteraction'
import {
  type CanvasNodeComposerScreenPosition,
  type CanvasNodeComposerScreenSize,
  defaultCanvasNodeComposerScreenSize,
  resolveCanvasNodeComposerScreenPosition,
} from './canvasNodeComposerPosition'
import {
  observeCanvasResize,
  useCanvasNodeOverlayGeometry,
  useObservedCanvasOverlaySize,
} from './useCanvasNodeOverlayGeometry'

type GeneratorNode = Extract<WorkflowDocument['nodes'][number], { type: `${string}_generation` }>

export type CanvasNodeComposerPlacement = Readonly<{
  composerContentConstrained: boolean
  composerPosition: CanvasNodeComposerScreenPosition
  stageSize: CanvasNodeComposerScreenSize
}>

const useComposerContentConstrained = (composerRef: RefObject<HTMLElement | null>): boolean => {
  const [constrained, setConstrained] = useState(false)
  useLayoutEffect(() => {
    const composer = composerRef.current
    const update = (): void => {
      const next = Boolean(composer && composer.scrollHeight > composer.clientHeight)
      setConstrained((current) => (current === next ? current : next))
    }
    return observeCanvasResize(composer, update)
  }, [composerRef])
  return constrained
}

export const useCanvasNodeComposerPlacement = ({
  composerRef,
  node,
  stageRef,
}: Readonly<{
  composerRef: RefObject<HTMLElement | null>
  node: GeneratorNode
  stageRef: CanvasNodeComposerStageRef
}>): CanvasNodeComposerPlacement => {
  const composerFallback = useMemo(() => defaultCanvasNodeComposerScreenSize(node), [node])
  const composerSize = useObservedCanvasOverlaySize(composerRef, composerFallback)
  const composerContentConstrained = useComposerContentConstrained(composerRef)
  const { screenNode, stageSize } = useCanvasNodeOverlayGeometry({ node, stageRef })
  const composerPosition = resolveCanvasNodeComposerScreenPosition({
    node: screenNode,
    panel: composerSize,
    stage: stageSize,
  })
  return {
    composerContentConstrained,
    composerPosition,
    stageSize,
  }
}

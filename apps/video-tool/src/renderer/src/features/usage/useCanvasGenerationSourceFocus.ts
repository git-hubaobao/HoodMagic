import { useNodesInitialized } from '@xyflow/react'
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { CanvasSurfaceProps } from '../canvas/canvasSurfaceTypes'
import type { useCanvasSurfaceFoundation } from '../canvas/hooks/useCanvasSurfaceFoundation'
import { generationSourceFocus } from './GenerationSourceFocus'

/** Wait for measured nodes before framing the captured owner, not the currently selected node. */
export function useCanvasGenerationSourceFocus(props: CanvasSurfaceProps, foundation: ReturnType<typeof useCanvasSurfaceFoundation>): void {
  const request = useSyncExternalStore(generationSourceFocus.subscribe, generationSourceFocus.snapshot, generationSourceFocus.snapshot)
  const initialized = useNodesInitialized()
  const processing = useRef<number | undefined>(undefined)
  const { reactFlow, selectCanvasNodes } = foundation
  const workflow = foundation.history.present
  useEffect(() => {
    if (!request || request.owner.kind !== 'canvas' || !generationSourceFocus.matches(props.itemId, 'canvas', workflow.id) || !initialized || processing.current === request.sequence) return
    const nodeId = request.owner.nodeId
    if (!workflow.nodes.some((node) => node.id === nodeId)) {
      generationSourceFocus.consume(request.sequence)
      props.onError(props.settings.interfaceLanguage === 'zh' ? '原节点已删除，未切换到其他节点。' : 'The original node was deleted. No other node was selected.')
      return
    }
    processing.current = request.sequence
    selectCanvasNodes([nodeId], nodeId)
    let live = true
    void reactFlow.fitView({ nodes: [{ id: nodeId }], padding: 0.4, maxZoom: 1.25, duration: 0 }).then((focused) => {
      if (live && focused) generationSourceFocus.consume(request.sequence)
    }).catch(() => {
      if (live) props.onError(props.settings.interfaceLanguage === 'zh' ? '节点已选中，但未能调整视口。' : 'The node is selected, but the viewport could not be adjusted.')
    }).finally(() => { if (processing.current === request.sequence) processing.current = undefined })
    return () => { live = false }
  }, [initialized, props.itemId, props.onError, props.settings.interfaceLanguage, reactFlow, request, selectCanvasNodes, workflow.id, workflow.nodes])
}

import { useStore } from '@xyflow/react'
import { useEffect } from 'react'
import { matchesCanvasEditProject } from '../../videoEditing/VideoEditingNavigation'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import type { CanvasSurfaceFoundation } from './useCanvasSurfaceFoundation'

/** Select and frame the remounted node, then restore keyboard focus after navigation releases inert. */
export function useCanvasEditProjectReturn(
  { itemId, editProjectReturn: target, onEditProjectReturn: finish }: CanvasSurfaceProps,
  { history, reactFlow, selectCanvasNodes, canvasElementRef }: CanvasSurfaceFoundation,
): void {
  const measured = useStore(state => {
    const node = target && state.nodeLookup.get(target.nodeId)
    return Boolean(node?.measured.width && node.measured.height)
  })
  const workflow = history.present
  useEffect(() => {
    if (!target || !finish || itemId !== target.workspaceItemId) return
    if (!matchesCanvasEditProject(workflow, target)) { finish(false); return }
    if (!measured || !reactFlow.viewportInitialized) return
    const { nodeId } = target
    let live = true
    let frame: number
    const focus = () => {
      if (!live) return
      const canvas = canvasElementRef.current
      if (canvas?.closest('[inert]')) { frame = requestAnimationFrame(focus); return }
      const node = canvas?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`)
      const opener = node?.querySelector<HTMLButtonElement>('[data-canvas-edit-project-opener]')
      if (opener && !opener.disabled) opener.focus({ preventScroll: true })
      else (node ?? canvas)?.focus({ preventScroll: true })
      finish(true)
    }
    const reveal = () => {
      if (canvasElementRef.current?.closest('[inert]')) { frame = requestAnimationFrame(reveal); return }
      selectCanvasNodes([nodeId], nodeId)
      void reactFlow.fitView({ nodes: [{ id: nodeId }], padding: 0.4, maxZoom: 1.25, duration: 0 })
        .catch(() => false).then(() => { if (live) frame = requestAnimationFrame(focus) })
    }
    frame = requestAnimationFrame(reveal)
    return () => { live = false; cancelAnimationFrame(frame) }
  }, [target, finish, itemId, workflow, measured, reactFlow, selectCanvasNodes, canvasElementRef])
}

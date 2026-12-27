import { useUpdateNodeInternals } from '@xyflow/react'
import { createContext, createElement, type JSX, type ReactNode, useContext, useEffect, useMemo, useRef } from 'react'

type NodeInternalsUpdater = (nodeIds: string | string[]) => void
type MicrotaskScheduler = (callback: () => void) => void

export type NodeInternalsBatcher = Readonly<{
  cancel: (nodeId: string) => void
  request: (nodeId: string, updateNodeInternals: NodeInternalsUpdater) => void
}>

export type BatchedNodeInternals = Readonly<{
  cancel: (nodeId: string) => void
  request: (nodeId: string) => void
}>

/**
 * Coalesces same-commit media-geometry refreshes before React Flow schedules
 * its own animation-frame update. This preserves every node's measured DOM
 * geometry while avoiding one frame callback per mounted generator card.
 */
export const createNodeInternalsBatcher = (
  scheduleMicrotask: MicrotaskScheduler = globalThis.queueMicrotask,
): NodeInternalsBatcher => {
  const nodeIds = new Set<string>()
  let scheduled = false
  let updateNodeInternals: NodeInternalsUpdater | undefined
  const flush = (): void => {
    scheduled = false
    const pendingNodeIds = [...nodeIds]
    nodeIds.clear()
    const pendingUpdate = updateNodeInternals
    updateNodeInternals = undefined
    if (pendingNodeIds.length > 0 && pendingUpdate) pendingUpdate(pendingNodeIds)
  }

  return {
    cancel: (nodeId): void => {
      nodeIds.delete(nodeId)
    },
    request: (nodeId, nextUpdateNodeInternals): void => {
      nodeIds.add(nodeId)
      updateNodeInternals = nextUpdateNodeInternals
      if (scheduled) return
      scheduled = true
      scheduleMicrotask(flush)
    },
  }
}

const fallbackNodeInternalsBatcher = createNodeInternalsBatcher()
const NodeInternalsBatcherContext = createContext<NodeInternalsBatcher>(fallbackNodeInternalsBatcher)

export const NodeInternalsBatcherProvider = ({ children }: Readonly<{ children?: ReactNode }>): JSX.Element => {
  const batcher = useMemo(() => createNodeInternalsBatcher(), [])
  return createElement(NodeInternalsBatcherContext.Provider, { value: batcher }, children)
}

export const useBatchedNodeInternals = (): BatchedNodeInternals => {
  const updateNodeInternals = useUpdateNodeInternals()
  const batcher = useContext(NodeInternalsBatcherContext)

  return useMemo(
    () => ({
      cancel: batcher.cancel,
      request: (nodeId: string): void => batcher.request(nodeId, updateNodeInternals),
    }),
    [batcher, updateNodeInternals],
  )
}


/** React Flow observes every newly mounted node with one shared ResizeObserver.
 * Do not schedule a second forced DOM query/measurement per card on zoom-in or
 * zoom-out. Explicitly refresh subsequent changes (including restored ratios)
 * and keep the fallback for hosts without layout observation. */
export function useMediaNodeInternals(id: string, width: number, height: number) {
  const internals = useBatchedNodeInternals()
  const previous = useRef<{ id: string; width: number; height: number } | undefined>(undefined)
  useEffect(() => {
    const prior = previous.current
    previous.current = { id, width, height }
    if (width <= 0 || height <= 0) return
    if (typeof ResizeObserver !== 'undefined' && (!prior || prior.id !== id || (prior.width === width && prior.height === height))) return
    internals.request(id)
    return () => internals.cancel(id)
  }, [id, width, height, internals])
}

import type { RefObject } from 'react'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { WorkflowHistory } from '../../../workflow/history'
import { canvasMaterialContext } from '../application/canvasMaterialBinding'

type PendingUpload = { token: symbol; workflowId: string; projectId: string; context: string }
export function useCanvasUploadLifecycle(
  historyRef: RefObject<WorkflowHistory>,
  release: (nodeId: string) => void,
  activeNodeIdRef?: RefObject<string | undefined>,
) {
  const alive = useRef(true)
  const pending = useRef(new Map<string, PendingUpload>())
  const releaseRef = useRef(release)
  releaseRef.current = release
  const valid = useCallback(
    (nodeId: string, upload: PendingUpload): boolean => {
      const current = historyRef.current.present
      return (
        alive.current &&
        pending.current.get(nodeId) === upload &&
        current.id === upload.workflowId &&
        current.projectId === upload.projectId &&
        (!activeNodeIdRef || activeNodeIdRef.current === nodeId) &&
        current.nodes.some((node) => node.id === nodeId && canvasMaterialContext(node) === upload.context)
      )
    },
    [historyRef, activeNodeIdRef],
  )
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      pending.current.clear()
    }
  }, [])
  useEffect(() => {
    for (const [nodeId, upload] of pending.current) {
      if (!valid(nodeId, upload)) {
        pending.current.delete(nodeId)
        releaseRef.current(nodeId)
      }
    }
  })
  const begin = useCallback(
    (nodeId: string) => {
      const current = historyRef.current.present
      const node = current.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return undefined
      const old = pending.current.get(nodeId)
      if (old && valid(nodeId, old)) return undefined
      const upload = {
        token: Symbol(nodeId),
        workflowId: current.id,
        projectId: current.projectId,
        context: canvasMaterialContext(node),
      }
      pending.current.set(nodeId, upload)
      return {
        isCurrent: () => valid(nodeId, upload),
        finish: () => {
          if (pending.current.get(nodeId) === upload) {
            pending.current.delete(nodeId)
            releaseRef.current(nodeId)
          }
        },
      }
    },
    [historyRef, valid],
  )
  return useMemo(() => ({ begin }), [begin])
}

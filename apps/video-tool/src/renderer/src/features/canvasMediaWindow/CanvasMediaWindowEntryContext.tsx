import type { WorkflowDocument } from '@hoodmagic/video-core'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import type {
  CanvasMediaEditTarget,
  CanvasMediaSource,
  CanvasMediaWindowMainApi,
} from '../../../../shared/ipc/canvasMediaWindow'
import { acknowledgedCanvasMediaEntry } from './canvasMediaWindowAcknowledgement'
import { type MediaWorkspacePresentation, registerMediaWorkspaceOpener } from '../mediaWorkspace/MediaWorkspaceCoordinator'

export type CanvasMediaWindowEntry = {
  nodeId: string
  source: CanvasMediaSource
  target?: CanvasMediaEditTarget
  initialFrameId?: string
}
type EntryContext = {
  available: boolean
  open(entry: CanvasMediaWindowEntry, initialMode: 'preview' | 'edit', presentation?: MediaWorkspacePresentation): Promise<void>
}
const Context = createContext<EntryContext | undefined>(undefined)

/**
 * A main-Canvas entry bridge only. Removing this provider on navigation retires
 * pending opens, but never closes or rebinds already-created native sessions.
 */
export function CanvasMediaWindowEntryProvider({
  api,
  workflow,
  readWorkflow,
  flushWorkflow,
  language,
  onError,
  children,
}: {
  api: Partial<CanvasMediaWindowMainApi>
  workflow: WorkflowDocument
  readWorkflow(): WorkflowDocument
  flushWorkflow(): Promise<WorkflowDocument>
  language: 'zh' | 'en'
  onError?(message: string): void
  children: ReactNode
}) {
  const alive = useRef(true)
  const current = useRef({ workflow, readWorkflow, flushWorkflow, language, onError })
  current.current = { workflow, readWorkflow, flushWorkflow, language, onError }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const open = useCallback(
    async (entry: CanvasMediaWindowEntry, initialMode: 'preview' | 'edit', presentation: MediaWorkspacePresentation = {}) => {
      const opener = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement : null
      const snapshot = current.current
      const previewEditAllowed = initialMode !== 'preview' || presentation.previewEditAllowed !== false
      const clickedEntry = !previewEditAllowed ? { ...entry, target: { kind: 'derived' as const } } : entry
      const request = {
        workspaceItemId: snapshot.workflow.projectId,
        workflowId: snapshot.workflow.id,
        nodeId: clickedEntry.nodeId,
        source: structuredClone(clickedEntry.source),
        target: structuredClone(clickedEntry.target ?? { kind: 'derived' as const }),
        initialMode,
        ...(entry.initialFrameId ? { initialFrameId: entry.initialFrameId } : {}),
      }
      try {
        if (!api.openCanvasMediaWindow) throw Error('Canvas media bridge unavailable')
        const saved = await snapshot.flushWorkflow()
        if (!alive.current) return
        const live = current.current.readWorkflow()
        if (
          live.id !== request.workflowId ||
          saved.id !== request.workflowId ||
          saved.projectId !== request.workspaceItemId
        )
          throw Error('Canvas changed before opening')
        // Pass the clicked identity, not the current node selection after flush.
        const acknowledged = acknowledgedCanvasMediaEntry(clickedEntry, snapshot.workflow.revision, saved, live)
        // Acknowledgement retains entry properties; only explicit public
        // identity fields may cross Preload, never presentation metadata.
        const intent = {
          ...request,
          nodeId: acknowledged.nodeId,
          source: acknowledged.source,
          target: acknowledged.target ?? request.target,
          ...(acknowledged.initialFrameId ? { initialFrameId: acknowledged.initialFrameId } : {}),
        }
        const releaseOpener = registerMediaWorkspaceOpener(intent, opener, { previewEditAllowed })
        try { await api.openCanvasMediaWindow(intent) }
        finally { releaseOpener() }
      } catch (failure) {
        if (alive.current && current.current.workflow.id === request.workflowId)
          current.current.onError?.(
            current.current.language === 'zh'
              ? '无法打开画板媒体窗口。请确认原件和节点仍可用后重试。'
              : 'Could not open the Canvas media window. Check the original and node, then retry.',
          )
        throw failure
      }
    },
    [api],
  )
  const value = useMemo(() => ({ available: typeof api.openCanvasMediaWindow === 'function', open }), [api, open])
  return <Context.Provider value={value}>{children}</Context.Provider>
}

export const useCanvasMediaWindowEntry = () => useContext(Context)

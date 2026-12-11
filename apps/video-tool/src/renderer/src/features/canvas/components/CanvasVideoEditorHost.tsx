import type { AssetItem, WorkflowDocument } from '@hoodmagic/video-core'
import { createContext, type ReactNode, useCallback, useContext, useRef } from 'react'
import type { VideoToolApi } from '../../../../../shared/video'
import type { WorkflowHistory } from '../../../workflow/history'
import { useCanvasMediaWindowEntry } from '../../canvasMediaWindow/CanvasMediaWindowEntryContext'
import { canvasVideoEditorEntry } from '../../canvasMediaWindow/canvasMediaWindowEntries'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'

const CanvasVideoEditorContext = createContext<((nodeId: string, initialFrameId?: string) => void) | undefined>(
  undefined,
)
export const useCanvasVideoEditor = () => useContext(CanvasVideoEditorContext)

/** Entry adapter only. Native sessions have no selected-node or React-view lifetime. */
export function CanvasVideoEditorHost({
  children,
  workflow,
}: {
  children: ReactNode
  workflow: WorkflowDocument
  assets: readonly AssetItem[]
  api: Pick<VideoToolApi, 'listAssets'>
  commitDocument: CommitCanvasDocument
  flushWorkflow(): Promise<WorkflowDocument>
  readHistory(): WorkflowHistory
  selectedNodeId?: string
}) {
  const nativeWindow = useCanvasMediaWindowEntry()
  const current = useRef(workflow)
  current.current = workflow
  const open = useCallback(
    (nodeId: string, initialFrameId?: string) => {
      const node = current.current.nodes.find((candidate) => candidate.id === nodeId)
      if (node?.type !== 'video_generation' || node.data.functionMode !== 'video_editor' || !nativeWindow?.available)
        return
      const entry = canvasVideoEditorEntry(node)
      if (entry)
        void nativeWindow.open({ ...entry, ...(initialFrameId ? { initialFrameId } : {}) }, 'edit').catch(() => {})
    },
    [nativeWindow],
  )
  return (
    <CanvasVideoEditorContext.Provider value={nativeWindow?.available ? open : undefined}>
      {children}
    </CanvasVideoEditorContext.Provider>
  )
}

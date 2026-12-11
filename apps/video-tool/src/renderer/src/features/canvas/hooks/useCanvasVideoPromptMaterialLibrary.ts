import type { WorkflowDocument } from '@hoodmagic/video-core'
import { useCallback } from 'react'
import { adoptCanvasAuthoritativeWorkflow } from '../application/canvasAuthoritativeWorkflowMutation'

export const useCanvasAuthoritativeWorkflowAdoption = <THistory extends Readonly<{ present: WorkflowDocument }>>({
  read,
  reconcile,
  replace,
  synchronize,
}: Readonly<{
  read: () => THistory
  reconcile: (history: THistory) => void
  replace: (history: THistory) => void
  synchronize?: (workflow: WorkflowDocument) => void
}>) =>
  useCallback(
    (nextWorkflow: WorkflowDocument): void => {
      adoptCanvasAuthoritativeWorkflow(nextWorkflow, {
        read,
        reconcile,
        replace,
        ...(synchronize ? { synchronize } : {}),
      })
    },
    [read, reconcile, replace, synchronize],
  )

export const useCanvasVideoPromptMaterialLibrary = ({
  openDrawer,
  resetFilter,
  resetSearch,
  setTarget,
}: Readonly<{
  openDrawer: (open: boolean) => void
  resetFilter: (value: 'All') => void
  resetSearch: (value: string) => void
  setTarget: (
    target: Readonly<{ kind: 'video_prompt_material'; nodeId: string; serializedPromptWithPlaceholder: string }>,
  ) => void
}>) =>
  useCallback(
    (nodeId: string, serializedPromptWithPlaceholder: string): void => {
      setTarget({ kind: 'video_prompt_material', nodeId, serializedPromptWithPlaceholder })
      resetFilter('All')
      resetSearch('')
      openDrawer(true)
    },
    [openDrawer, resetFilter, resetSearch, setTarget],
  )

export const useCanvasAudioPromptMaterialLibrary = ({
  openDrawer,
  resetFilter,
  resetSearch,
  setTarget,
}: Readonly<{
  openDrawer: (open: boolean) => void
  resetFilter: (value: 'Audio') => void
  resetSearch: (value: string) => void
  setTarget: (
    target: Readonly<{ kind: 'audio_prompt_material'; nodeId: string; serializedPromptWithPlaceholder: string }>,
  ) => void
}>) =>
  useCallback(
    (nodeId: string, serializedPromptWithPlaceholder: string): void => {
      setTarget({ kind: 'audio_prompt_material', nodeId, serializedPromptWithPlaceholder })
      resetFilter('Audio')
      resetSearch('')
      openDrawer(true)
    },
    [openDrawer, resetFilter, resetSearch, setTarget],
  )

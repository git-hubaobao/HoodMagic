import type { WorkflowDocument } from '@hoodmagic/video-core'
import { useCallback } from 'react'

import type { CanvasPoint } from '../../../workflow/canvasCommandModel'

type TextLibraryInsertionResult = Readonly<{ base: WorkflowDocument; workflow: WorkflowDocument; nodeId: string }>

export const useCanvasTextLibraryInsertion = ({
  canInsert,
  create,
  onFailure,
  onSuccess,
}: Readonly<{
  canInsert: () => boolean
  create: (itemId: string, position: CanvasPoint | undefined) => Promise<TextLibraryInsertionResult>
  onFailure: (error: unknown) => void
  onSuccess: (result: TextLibraryInsertionResult) => void
}>) =>
  useCallback(
    async (itemId: string, position?: CanvasPoint): Promise<void> => {
      if (!canInsert()) return
      try {
        onSuccess(await create(itemId, position))
      } catch (error) {
        onFailure(error)
      }
    },
    [canInsert, create, onFailure, onSuccess],
  )

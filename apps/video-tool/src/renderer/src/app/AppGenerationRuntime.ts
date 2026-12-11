import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { type RefObject, useCallback, useState } from 'react'

import type { VideoToolApi, VideoToolSessionState } from '../../../shared/video'
import { loadVideoGenerationHistory } from '../generation/videoGenerationHistoryLoader'
import type { AppImageStateCoordinator } from './AppImageState'

export { createCanvasRunCommandId } from '../workflow/canvasWorkflowLoader'

export const useAppGenerationHistoryState = ({
  api,
  bridgeReady,
}: Readonly<{ api: VideoToolApi | undefined; bridgeReady: boolean }>) => {
  const [generationRuns, setGenerationRuns] = useState<GenerationRun[]>([])
  const [generationArtifacts, setGenerationArtifacts] = useState<GenerationArtifact[]>([])
  const loadGenerationHistory = useCallback(
    async (session: VideoToolSessionState, isCurrent: () => boolean = () => true): Promise<boolean> => {
      if (!bridgeReady || !api) return false
      const snapshot = await loadVideoGenerationHistory(api, session)
      if (!isCurrent()) return false
      setGenerationRuns([...snapshot.runs])
      setGenerationArtifacts([...snapshot.artifacts])
      return true
    },
    [api, bridgeReady],
  )

  return {
    generationRuns,
    setGenerationRuns,
    generationArtifacts,
    setGenerationArtifacts,
    loadGenerationHistory,
  }
}

export const useAppHistoryRefreshActions = ({
  api,
  bridgeReady,
  imageCoordinatorRef,
  loadAssets,
  loadGenerationHistory,
  loadTasks,
  sessionRef,
}: Readonly<{
  api: VideoToolApi | undefined
  bridgeReady: boolean
  imageCoordinatorRef: RefObject<AppImageStateCoordinator | null>
  loadAssets: () => Promise<void>
  loadGenerationHistory: ReturnType<typeof useAppGenerationHistoryState>['loadGenerationHistory']
  loadTasks: () => Promise<void>
  sessionRef: RefObject<VideoToolSessionState>
}>) => {
  const refreshGlobalImages = useCallback(async (): Promise<void> => {
    if (!bridgeReady || !api) return
    const coordinator = imageCoordinatorRef.current
    if (!coordinator) return
    await coordinator.refreshGlobal(async () => {
      const [tasks, artifacts] = await Promise.all([api.listImageTasks(), api.listImageArtifacts({})])
      return { tasks, artifacts }
    })
  }, [api, bridgeReady, imageCoordinatorRef])
  const refreshHistory = useCallback(
    async (): Promise<void> =>
      void (await Promise.all([
        loadTasks(),
        refreshGlobalImages(),
        loadGenerationHistory(sessionRef.current),
      ])),
    [loadGenerationHistory, loadTasks, refreshGlobalImages, sessionRef],
  )
  const refreshAssets = useCallback(
    async (): Promise<void> => void (await Promise.all([loadAssets(), refreshGlobalImages()])),
    [loadAssets, refreshGlobalImages],
  )
  return { refreshGlobalImages, refreshHistory, refreshAssets }
}

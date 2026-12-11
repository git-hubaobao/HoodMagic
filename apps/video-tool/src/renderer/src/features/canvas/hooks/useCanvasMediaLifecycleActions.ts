import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { RefObject } from 'react'

import type {
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
  VideoToolApi,
} from '../../../../../shared/video'
import { useAudioGenerationActions } from '../../../components/workflow/audioGenerationController'
import { useVideoGenerationActions } from '../../../components/workflow/videoGenerationController'
import { useCanvasImageLifecycleActions } from './useCanvasImageLifecycleActions'
import { useCanvasTextLifecycleActions } from './useCanvasTextLifecycleActions'

type UseCanvasMediaLifecycleActionsOptions = Readonly<{
  api: VideoToolApi
  audioViews: Parameters<typeof useAudioGenerationActions>[0]['views']
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto>
  language: InterfaceLanguage
  languageRef: RefObject<InterfaceLanguage>
  loadRuns: () => Promise<void>
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  textGenerationViews: ReadonlyMap<string, TextGenerationNodeViewDto>
  videoGenerationViews: ReadonlyMap<string, VideoGenerationNodeViewDto>
  workflowId: string
}>

export const useCanvasMediaLifecycleActions = ({
  api,
  audioViews,
  imageGenerationViews,
  language,
  languageRef,
  loadRuns,
  onError,
  onToast,
  textGenerationViews,
  videoGenerationViews,
  workflowId,
}: UseCanvasMediaLifecycleActionsOptions) => {
  const imageActions = useCanvasImageLifecycleActions({
    api,
    imageGenerationViews,
    languageRef,
    loadRuns,
    onError,
    workflowId,
  })
  const textActions = useCanvasTextLifecycleActions({
    api,
    languageRef,
    loadRuns,
    onError,
    onToast,
    textGenerationViews,
    workflowId,
  })
  const audioActions = useAudioGenerationActions({
    api,
    views: audioViews,
    workflowId,
    refresh: loadRuns,
    language,
    onError,
  })
  const videoActions = useVideoGenerationActions({
    api,
    views: videoGenerationViews,
    workflowId,
    refresh: loadRuns,
    language,
    onError,
  })

  return { audioActions, videoActions, ...imageActions, ...textActions }
}

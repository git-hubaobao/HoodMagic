import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { WorkflowNode, WorkflowNodeRun } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type {
  ImageGenerationNodeViewDto,
  ProviderRuntimeCatalogPublicDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
  VideoToolApi,
} from '../../../../../shared/video'
import { projectReadyRuntimeImageProfiles, type RuntimeImageProfile } from '../../../app/AppImageState'
import { useAudioGenerationState } from '../../../components/workflow/WorkflowNodeComponents'
import { useCanvasWorkflowRuntimeViews } from '../../../workflow/canvasWorkflowLoader'
import { CanvasQueryClient } from '../application/CanvasQueryClient'
import { useCanvasVideoGenerationNotifications } from './useCanvasVideoGenerationNotifications'

export const useCanvasWorkbenchRuntimeState = ({
  api,
  providerRuntimeCatalog,
  languageRef,
  mountedRef,
  nodes,
  onToast,
  onError,
  workflowId,
}: Readonly<{
  api: VideoToolApi
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  languageRef: Readonly<{ current: InterfaceLanguage }>
  mountedRef: RefObject<boolean>
  nodes: readonly WorkflowNode[]
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  onError: (message: string) => void
  workflowId: string
}>) => {
  const [runs, setRuns] = useState<WorkflowNodeRun[]>([])
  const runsRef = useRef(runs)
  const [textGenerationViews, setTextGenerationViews] = useState<ReadonlyMap<string, TextGenerationNodeViewDto>>(
    () => new Map(),
  )
  const [imageGenerationViews, setImageGenerationViews] = useState<ReadonlyMap<string, ImageGenerationNodeViewDto>>(
    () => new Map(),
  )
  const [videoGenerationViews, setVideoGenerationViews] = useState<ReadonlyMap<string, VideoGenerationNodeViewDto>>(
    () => new Map(),
  )
  const { runtimeState, projectLoadedTextViews, projectLoadedImageViews, projectLoadedVideoViews } =
    useCanvasWorkflowRuntimeViews({
      workflowId,
      nodes,
      setTextViews: setTextGenerationViews,
      setImageViews: setImageGenerationViews,
      setVideoViews: setVideoGenerationViews,
    })
  useCanvasVideoGenerationNotifications({ languageRef, onToast, onError, runtimeState })
  const audioQueryClient = useMemo(() => new CanvasQueryClient(api), [api])
  const audioGenerationState = useAudioGenerationState(
    audioQueryClient,
    providerRuntimeCatalog,
    workflowId,
    runtimeState,
  )
  useEffect(() => () => audioQueryClient.cancelAll(), [audioQueryClient])
  const [imageProfiles, setImageProfiles] = useState<readonly RuntimeImageProfile[]>([])
  const imageProfilesRef = useRef<readonly RuntimeImageProfile[]>([])
  const [imageProfilesLoaded, setImageProfilesLoaded] = useState(false)
  const imageProfilesLoadedRef = useRef(false)
  const [imageProfileLoadError, setImageProfileLoadError] = useState<string | undefined>()
  imageProfilesRef.current = imageProfiles
  imageProfilesLoadedRef.current = imageProfilesLoaded

  const replaceRuns = useCallback(
    (nextRuns: WorkflowNodeRun[]): void => {
      runsRef.current = nextRuns
      if (mountedRef.current) setRuns(nextRuns)
    },
    [mountedRef],
  )

  useEffect(() => {
    const profiles = projectReadyRuntimeImageProfiles(providerRuntimeCatalog)
    imageProfilesRef.current = profiles
    imageProfilesLoadedRef.current = true
    setImageProfiles([...profiles])
    setImageProfilesLoaded(true)
    setImageProfileLoadError(undefined)
  }, [providerRuntimeCatalog])

  return {
    audioGenerationState,
    imageGenerationViews,
    imageProfileLoadError,
    imageProfiles,
    imageProfilesLoaded,
    imageProfilesLoadedRef,
    imageProfilesRef,
    projectLoadedImageViews,
    projectLoadedTextViews,
    projectLoadedVideoViews,
    replaceRuns,
    runtimeState,
    runs,
    runsRef,
    setImageGenerationViews,
    setTextGenerationViews,
    setVideoGenerationViews,
    textGenerationViews,
    videoGenerationViews,
  }
}

import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { RefObject } from 'react'
import { useCallback } from 'react'

import type {
  AudioGenerationNodeViewDto,
  ImageGenerationNodeViewDto,
  TextGenerationNodeViewDto,
  VideoGenerationNodeViewDto,
} from '../../../../../shared/video'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import { type CanvasRunEligibilityCopy, canvasRunDisabledReason } from './canvasRunEligibility'
import type { WorkflowTextModelOption, WorkflowVideoModelOption } from '../../../components/workflow/workflowNodeModels'

type UseCanvasRunEligibilityOptions = Readonly<{
  audioGenerationViews: ReadonlyMap<string, AudioGenerationNodeViewDto>
  copy: CanvasRunEligibilityCopy
  currentWorkflowWithAssetStatuses: () => WorkflowDocument
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto>
  preflightDiagnostics: ReadonlyMap<string, string | undefined>
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  runningNodeIds: ReadonlySet<string>
  textGenerationViews: ReadonlyMap<string, TextGenerationNodeViewDto>
  videoGenerationViews: ReadonlyMap<string, VideoGenerationNodeViewDto>
  textModelOptions?: readonly WorkflowTextModelOption[]
  videoModelOptions?: readonly WorkflowVideoModelOption[]
  language?: 'zh' | 'en'
}>

export const useCanvasRunEligibility = ({
  audioGenerationViews,
  copy,
  currentWorkflowWithAssetStatuses,
  imageGenerationViews,
  preflightDiagnostics,
  persistenceRef,
  runningNodeIds,
  textGenerationViews,
  videoGenerationViews,
  textModelOptions,
  videoModelOptions,
  language,
}: UseCanvasRunEligibilityOptions) =>
  useCallback(
    (nodeId: string): string | undefined =>
      canvasRunDisabledReason(
        {
          audioGenerationViews,
          copy,
          imageGenerationViews,
          persistence: persistenceRef.current,
          preflightDiagnostics,
          runningNodeIds,
          textGenerationViews,
          videoGenerationViews,
          workflow: currentWorkflowWithAssetStatuses(),
          ...(textModelOptions ? { textModelOptions } : {}),
          ...(videoModelOptions ? { videoModelOptions } : {}),
          ...(language ? { language } : {}),
        },
        nodeId,
      ),
    [
      audioGenerationViews,
      copy,
      currentWorkflowWithAssetStatuses,
      imageGenerationViews,
      preflightDiagnostics,
      persistenceRef,
      runningNodeIds,
      textGenerationViews,
      videoGenerationViews,
      textModelOptions,
      videoModelOptions,
      language,
    ],
  )

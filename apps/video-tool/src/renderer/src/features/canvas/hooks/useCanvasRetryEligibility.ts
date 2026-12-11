import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { useCallback } from 'react'

import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import { findReadyRuntimeImageModel, type RuntimeImageProfile } from '../../../app/AppImageState'
import { getCopy } from '../../../i18n'
import { findReadyRuntimeCatalogModel } from '../../../media/mediaCatalogModel'
import { getRetryRunDisabledReason, type WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import { isTerminalCanvasRun } from '../../../workflow/canvasWorkflowLoader'

export type CanvasRetryEligibilityContext = Readonly<{
  imageProfileLoadError: string | undefined
  imageProfiles: readonly RuntimeImageProfile[]
  imageProfilesLoaded: boolean
  imageValidationReason: (code?: string) => string
  language: 'en' | 'zh'
  providerRuntimeCatalog: ProviderRuntimeCatalogPublicDto
  persistence: WorkflowAutosaveSnapshot
  runs: readonly WorkflowNodeRun[]
  selectionInFlight: boolean
}>

type UseCanvasRetryEligibilityOptions = CanvasRetryEligibilityContext &
  Readonly<{ runningNodeIds: ReadonlySet<string> }>

export const canvasRetryDisabledReason = (
  context: CanvasRetryEligibilityContext,
  sourceRun: WorkflowNodeRun,
  locallySubmitting: boolean,
): string | undefined => {
  if (sourceRun.mediaKind === 'image') {
    const reasons = getCopy(context.language).canvas.reasons
    if (context.persistence.status === 'conflict') return reasons.retryConflict
    if (context.selectionInFlight) return reasons.retrySelection
    if (locallySubmitting) return reasons.retrySubmitting
    if (!isTerminalCanvasRun(sourceRun)) return reasons.retryTerminal
    if (
      context.runs.some(
        (run) => run.id !== sourceRun.id && run.nodeId === sourceRun.nodeId && !isTerminalCanvasRun(run),
      )
    ) {
      return reasons.activeVersion
    }
    if (!context.imageProfilesLoaded || context.imageProfileLoadError) {
      return context.imageProfileLoadError ?? context.imageValidationReason()
    }
    const model = findReadyRuntimeImageModel(
      context.imageProfiles,
      sourceRun.inputSnapshot.providerProfileId ?? '',
      sourceRun.inputSnapshot.modelConfigId ?? '',
    )
    return model ? undefined : context.imageValidationReason('model_unavailable')
  }
  return getRetryRunDisabledReason({
    sourceRun,
    runs: context.runs,
    persistence: context.persistence,
    providerReady:
      sourceRun.inputSnapshot.modelConfigId !== undefined &&
      findReadyRuntimeCatalogModel(
        context.providerRuntimeCatalog,
        sourceRun.inputSnapshot.modelConfigId,
        'video',
        'canvas',
      ) !== undefined,
    selectionInFlight: context.selectionInFlight,
    locallySubmitting,
    language: context.language,
  })
}

export const useCanvasRetryEligibility = ({
  imageProfileLoadError,
  imageProfiles,
  imageProfilesLoaded,
  imageValidationReason,
  language,
  providerRuntimeCatalog,
  persistence,
  runningNodeIds,
  runs,
  selectionInFlight,
}: UseCanvasRetryEligibilityOptions) =>
  useCallback(
    (sourceRun: WorkflowNodeRun): string | undefined =>
      canvasRetryDisabledReason(
        {
          imageProfileLoadError,
          imageProfiles,
          imageProfilesLoaded,
          imageValidationReason,
          language,
          providerRuntimeCatalog,
          persistence,
          runs,
          selectionInFlight,
        },
        sourceRun,
        runningNodeIds.has(sourceRun.nodeId),
      ),
    [
      imageProfileLoadError,
      imageProfiles,
      imageProfilesLoaded,
      imageValidationReason,
      language,
      providerRuntimeCatalog,
      persistence,
      runningNodeIds,
      runs,
      selectionInFlight,
    ],
  )

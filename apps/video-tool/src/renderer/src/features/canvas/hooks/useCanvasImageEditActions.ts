import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback, useRef } from 'react'

import type { ImageGenerationNodeViewDto, VideoToolApi } from '../../../../../shared/video'
import type { RuntimeImageProfile } from '../../../app/AppImageState'
import { createMaskedImageEditTask } from '../../../image/maskedImageEditAction'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'
import type {
  ImageEditorSourceBinding,
  ImageMaskEditorSubmission,
  MaskedImageEditApi,
} from './CanvasImageEditContracts'
import { submitCanvasMaskedImageEditV2 } from './canvasMaskedImageEditV2Submission'
import { type PendingMaskedEditTask, useCanvasLegacyImageEditEvents } from './useCanvasLegacyImageEditEvents'

type ImageGenerationNode = Extract<WorkflowHistory['present']['nodes'][number], { type: 'image_generation' }>

type ImageEditApi = MaskedImageEditApi &
  Pick<
    VideoToolApi,
    | 'deleteImageTask'
    | 'listImageArtifacts'
    | 'onImageTaskEvent'
    | 'persistImageGenerationInput'
    | 'preflightCanvasNodeGeneration'
    | 'startCanvasNodeGeneration'
  >

type ImageEditCopy = Readonly<
  Record<'maskedEditCompleted' | 'maskedEditFailed' | 'maskedEditUnsupported' | 'runStarted', string>
>

type UseCanvasImageEditActionsOptions = Readonly<{
  api: ImageEditApi
  commitDocument: CommitCanvasDocument
  copy: ImageEditCopy
  flushCanvasWorkflow: () => Promise<import('@hoodmagic/video-core').WorkflowDocument>
  historyRef: RefObject<WorkflowHistory>
  imageArtifacts: readonly ImageArtifactPublicDto[]
  imageGenerationViews: ReadonlyMap<string, ImageGenerationNodeViewDto>
  imageProfilesRef: RefObject<readonly RuntimeImageProfile[]>
  languageRef: RefObject<InterfaceLanguage>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  selectCanvasNodes: (nodeIds: readonly string[], primarySelectedNodeId?: string) => void
  setEditingImageNodeId: Dispatch<SetStateAction<string | undefined>>
  setImageGenerationViews: Dispatch<SetStateAction<ReadonlyMap<string, ImageGenerationNodeViewDto>>>
}>

export const useCanvasImageEditActions = ({
  api,
  commitDocument,
  copy,
  flushCanvasWorkflow,
  historyRef,
  imageArtifacts,
  imageGenerationViews,
  imageProfilesRef,
  languageRef,
  onToast,
  selectCanvasNodes,
  setEditingImageNodeId,
  setImageGenerationViews,
}: UseCanvasImageEditActionsOptions) => {
  const pendingMaskedEditTasksRef = useRef(new Map<string, PendingMaskedEditTask>())

  const submitImageMaskEdit = useCallback(
    async (
      nodeId: string,
      sourceBinding: ImageEditorSourceBinding,
      submission: ImageMaskEditorSubmission,
    ): Promise<void> => {
      const node = historyRef.current.present.nodes.find(
        (candidate): candidate is ImageGenerationNode =>
          candidate.id === nodeId && candidate.type === 'image_generation',
      )
      if (!node) throw new Error(copy.maskedEditFailed)

      const imageView = imageGenerationViews.get(nodeId)
      if (!imageView) throw new Error(copy.maskedEditFailed)
      if (imageView.runtimeV2Enabled === true) {
        const run = await submitCanvasMaskedImageEditV2({
          api,
          commitDocument,
          flushCanvasWorkflow,
          maskedEditFailed: copy.maskedEditFailed,
          nodeId,
          readWorkflow: () => historyRef.current.present,
          sourceBinding,
          submission,
        })
        setImageGenerationViews((current) => {
          const next = new Map(current)
          const previous = next.get(nodeId)
          next.set(nodeId, {
            runtimeV2Enabled: true,
            runs: [run, ...(previous?.runs.filter((candidate) => candidate.id !== run.id) ?? [])],
            artifacts: previous?.artifacts ?? [],
            ...(previous?.selection ? { selection: previous.selection } : {}),
            ...(previous?.activeArtifact ? { activeArtifact: previous.activeArtifact } : {}),
            ...(previous?.stale ? { stale: true } : {}),
          })
          return next
        })
        setEditingImageNodeId(undefined)
        onToast(copy.runStarted, undefined, 'success')
        return
      }
      // The compatibility adapter remains isolated for non-V2 node views.
      const workflow = historyRef.current.present
      const origin = { kind: 'workflow', workflowId: workflow.id, nodeId, runId: createCanvasRunCommandId() } as const
      const profile = imageProfilesRef.current.find(
        (candidate) => candidate.id === node.data.providerProfileId && candidate.enabled,
      )
      const model = profile?.models.find((candidate) => candidate.id === node.data.modelConfigId)
      if (model?.capabilities.maskedEdit !== true) {
        throw new Error(copy.maskedEditUnsupported)
      }
      const legacyArtifactId =
        sourceBinding.maskSource.kind === 'binding' && sourceBinding.maskSource.binding.kind === 'legacy_artifact'
          ? sourceBinding.maskSource.binding.legacyArtifactId
          : undefined
      if (
        sourceBinding.maskSource.kind === 'binding' &&
        (!legacyArtifactId || !imageArtifacts.some((artifact) => artifact.id === legacyArtifactId))
      ) {
        throw new Error(copy.maskedEditFailed)
      }
      const task = await createMaskedImageEditTask({
        api,
        ...(sourceBinding.maskSource.kind === 'local_asset' ? { sourceAssetId: sourceBinding.maskSource.assetId } : {}),
        request: {
          providerProfileId: node.data.providerProfileId,
          modelConfigId: node.data.modelConfigId,
          size: node.data.size,
          ...(submission.sizeOverride ? { editSizeOverride: submission.sizeOverride } : {}),
          quality: node.data.quality,
          outputFormat: node.data.outputFormat,
          origin,
        },
        origin,
        draft: {
          ...(legacyArtifactId ? { artifactId: legacyArtifactId } : {}),
          prompt: submission.prompt,
          maskBytes: submission.maskBytes,
          width: submission.width,
          height: submission.height,
        },
      })

      await new Promise<void>((resolve, reject) => {
        pendingMaskedEditTasksRef.current.set(task.id, {
          nodeId,
          resolve,
          reject,
        })
      })
    },
    [
      api,
      commitDocument,
      copy.maskedEditFailed,
      copy.maskedEditUnsupported,
      copy.runStarted,
      flushCanvasWorkflow,
      historyRef,
      imageArtifacts,
      imageGenerationViews,
      imageProfilesRef,
      onToast,
      setEditingImageNodeId,
      setImageGenerationViews,
    ],
  )

  useCanvasLegacyImageEditEvents({
    api,
    commitDocument,
    copy,
    historyRef,
    languageRef,
    onToast,
    pendingMaskedEditTasksRef,
    selectCanvasNodes,
    setEditingImageNodeId,
  })

  return { submitImageMaskEdit }
}

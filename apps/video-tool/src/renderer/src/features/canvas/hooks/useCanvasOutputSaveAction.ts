import { classifyCanvasPortraitAsset } from './canvasPortraitClassification'
import type { CanvasAssetSaveTarget } from '../../../workflow/canvasAssetSaveTarget'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import {
  type AssetGroup,
  type WorkflowNodeRun,
} from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'

import type { VideoToolApi } from '../../../../../shared/video'
import { canvasNodeDisplayLabel, getCopy, rendererErrorMessage } from '../../../i18n'
import type { WorkflowHistory } from '../../../workflow/history'
import { audioOutputPromotion, imageOutputPromotion } from './canvasOutputPromotion'

type GenerationViews = ReadonlyMap<string, Readonly<{ activeArtifact?: GenerationArtifact }>>
type UseCanvasOutputSaveActionOptions = Readonly<{
  api: VideoToolApi
  audioGenerationViews: GenerationViews
  groupsRef: RefObject<readonly AssetGroup[]>
  historyRef: RefObject<WorkflowHistory>
  imageGenerationViews: GenerationViews
  initialWorkflowId: string
  languageRef: RefObject<InterfaceLanguage>
  onError: (message: string) => void
  onRefreshAssets: () => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  runsByNodeId: ReadonlyMap<string, readonly WorkflowNodeRun[]>
  setSavingOutputNodeIds: Dispatch<SetStateAction<Set<string>>>
}>

export const useCanvasOutputSaveAction = ({
  api,
  audioGenerationViews,
  historyRef,
  imageGenerationViews,
  initialWorkflowId,
  languageRef,
  onError,
  onRefreshAssets,
  onToast,
  runsByNodeId,
  setSavingOutputNodeIds,
}: UseCanvasOutputSaveActionOptions) =>
  useCallback(
    async (nodeId: string, targetLibrary: CanvasAssetSaveTarget): Promise<void> => {
      const node = historyRef.current.present.nodes.find((candidate) => candidate.id === nodeId)
      const displayLabel = node
        ? canvasNodeDisplayLabel(node, languageRef.current)
        : getCopy(languageRef.current).canvas.defaultImageNodeLabel
      const restoredImageArtifact =
        node === undefined
          ? (imageGenerationViews.get(nodeId)?.activeArtifact ??
            (await api.getImageGenerationNodeView({ workflowId: initialWorkflowId, nodeId })).activeArtifact)
          : undefined
      if (
        (node !== undefined &&
          node.type !== 'image_generation' &&
          node.type !== 'video_generation' &&
          node.type !== 'audio_generation') ||
        (node === undefined && restoredImageArtifact === undefined)
      ) {
        return
      }
      setSavingOutputNodeIds((current) => new Set(current).add(nodeId))
      try {
        let source: Awaited<ReturnType<VideoToolApi['resolveGenerationArtifactPromotionSource']>>
        let name: string
        if (node === undefined) {
          if (!restoredImageArtifact) return
          if (
            restoredImageArtifact.mediaKind !== 'image' ||
            restoredImageArtifact.availability !== 'available' ||
            restoredImageArtifact.locator.kind !== 'controlled_local'
          ) {
            throw new Error(
              languageRef.current === 'zh'
                ? '当前图片节点没有可保存的成功结果。'
                : 'This image node has no successful output to save.',
            )
          }
          const promotion = imageOutputPromotion(restoredImageArtifact, displayLabel)
          source = promotion.source
          name = promotion.name
        } else if (node.type === 'audio_generation') {
          const artifact = audioGenerationViews.get(nodeId)?.activeArtifact
          if (
            !artifact ||
            artifact.mediaKind !== 'audio' ||
            artifact.availability !== 'available' ||
            artifact.locator.kind !== 'controlled_local'
          ) {
            throw new Error(
              languageRef.current === 'zh'
                ? '当前音频节点没有可保存的成功结果。'
                : 'This audio node has no successful output to save.',
            )
          }
          const promotion = audioOutputPromotion(artifact, displayLabel)
          source = promotion.source
          name = promotion.name
        } else if (node.type === 'image_generation') {
          const artifact =
            imageGenerationViews.get(nodeId)?.activeArtifact ??
            (await api.getImageGenerationNodeView({ workflowId: initialWorkflowId, nodeId })).activeArtifact
          if (
            !artifact ||
            artifact.mediaKind !== 'image' ||
            artifact.availability !== 'available' ||
            artifact.locator.kind !== 'controlled_local'
          ) {
            throw new Error(
              languageRef.current === 'zh'
                ? '当前图片节点没有可保存的成功结果。'
                : 'This image node has no successful output to save.',
            )
          }
          const promotion = imageOutputPromotion(artifact, displayLabel)
          source = promotion.source
          name = promotion.name
        } else {
          const nodeRuns = runsByNodeId.get(nodeId) ?? []
          const selectedRun =
            (node.data.selectedRunId ? nodeRuns.find((run) => run.id === node.data.selectedRunId) : undefined) ??
            [...nodeRuns]
              .reverse()
              .find((run) => run.mediaKind !== 'image' && run.status === 'succeeded' && Boolean(run.output))
          if (
            !selectedRun ||
            selectedRun.mediaKind === 'image' ||
            selectedRun.status !== 'succeeded' ||
            !selectedRun.output
          ) {
            throw new Error(
              languageRef.current === 'zh'
                ? '当前视频节点没有可保存的成功结果。'
                : 'This video node has no successful output to save.',
            )
          }
          source = await api.resolveGenerationArtifactPromotionSource({
            workflowId: initialWorkflowId,
            runId: selectedRun.id,
            nodeId,
            mediaKind: 'video',
          })
          name = `${displayLabel}.mp4`
        }

        const result = await api.promoteGenerationArtifact({
          ...source,
          targetLibrary: targetLibrary === 'portrait' ? 'local' : targetLibrary,
          name,
        })
        if (targetLibrary === 'portrait') {
          if (!result.asset) throw new Error('本地素材保存结果缺失，无法加入人像分类。')
          await classifyCanvasPortraitAsset(api, result.asset)
        }
        await onRefreshAssets()
        onToast(
          languageRef.current === 'zh'
            ? targetLibrary === 'portrait' ? '当前结果已保存到本地人像分类。' : '当前结果已保存到素材库。'
            : targetLibrary === 'portrait' ? 'The current output was saved to local portraits.' : 'The current output was saved to the asset library.', undefined, 'success',
        )
      } catch (error) {
        onError(rendererErrorMessage(error, languageRef.current, 'assets.operation'))
      } finally {
        setSavingOutputNodeIds((current) => {
          const next = new Set(current)
          next.delete(nodeId)
          return next
        })
      }
    },
    [
      api,
      audioGenerationViews,
      historyRef,
      imageGenerationViews,
      initialWorkflowId,
      languageRef,
      onError,
      onRefreshAssets,
      onToast,
      runsByNodeId,
      setSavingOutputNodeIds,
    ],
  )

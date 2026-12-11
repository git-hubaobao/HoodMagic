import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback, useRef } from 'react'
import type { VideoToolApi } from '../../../../../shared/video'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'

type CanvasAssetDetachFailureCode =
  | 'asset_not_bound'
  | 'workflow_revision_conflict'
  | 'selection_revision_conflict'
  | 'node_not_found'
  | 'asset_binding_conflict'
  | 'asset_detach_failed'

export type CanvasAssetDetachApi = Readonly<{
  detachCanvasAsset?: VideoToolApi['detachCanvasAsset']
}>

type UseCanvasAssetDetachmentActionOptions = Readonly<{
  api: CanvasAssetDetachApi
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<InterfaceLanguage>
  onError: (message: string) => void
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  selectCanvasNodes: (nodeIds: readonly string[], primarySelectedNodeId?: string) => void
  setDetachingAssetNodeIds?: Dispatch<SetStateAction<Set<string>>> | undefined
  scheduleCanvasNodeFocus: (nodeId: string) => void
  assetDetachedLabel: string
}>

const assetDetachFailureMessage = (code: CanvasAssetDetachFailureCode, language: InterfaceLanguage): string => {
  const messages =
    language === 'zh'
      ? {
          asset_not_bound: '当前节点没有可移除的素材。',
          workflow_revision_conflict: '画板已更新，请刷新后重新尝试移除素材。',
          selection_revision_conflict: '当前生成版本已更新，请刷新后重新尝试移除素材。',
          node_not_found: '当前节点已不存在，请刷新画板后重试。',
          asset_binding_conflict: '节点素材已变更，请重新选择。',
          asset_detach_failed: '移除当前素材失败，请重试。',
        }
      : {
          asset_not_bound: 'This node has no removable asset.',
          workflow_revision_conflict: 'The canvas changed. Refresh it and try removing the asset again.',
          selection_revision_conflict: 'The current generation version changed. Refresh it and try again.',
          node_not_found: 'This node no longer exists. Refresh the canvas and try again.',
          asset_binding_conflict: 'The node asset changed. Choose the asset again.',
          asset_detach_failed: 'Unable to remove the current asset. Try again.',
        }
  return messages[code]
}

export const useCanvasAssetDetachmentAction = ({
  api,
  assetDetachedLabel,
  historyRef,
  languageRef,
  onError,
  onToast,
  scheduleCanvasNodeFocus,
  selectCanvasNodes,
  setDetachingAssetNodeIds,
}: UseCanvasAssetDetachmentActionOptions) => {
  const detachingNodeIdsRef = useRef(new Set<string>())

  return useCallback(
    async (nodeId: string): Promise<boolean> => {
      if (detachingNodeIdsRef.current.has(nodeId)) return false
      const current = historyRef.current.present
      const node = current.nodes.find((candidate) => candidate.id === nodeId)
      const expectedAssetId =
        node?.type === 'image_generation' || node?.type === 'video_generation'
          ? node.data.sourceAsset?.assetId
          : undefined
      if (!expectedAssetId) {
        onError(assetDetachFailureMessage('asset_not_bound', languageRef.current))
        return false
      }
      if (!api.detachCanvasAsset) {
        onError(assetDetachFailureMessage('asset_detach_failed', languageRef.current))
        return false
      }

      detachingNodeIdsRef.current.add(nodeId)
      setDetachingAssetNodeIds?.((currentIds) => new Set([...currentIds, nodeId]))
      try {
        const result = await api.detachCanvasAsset({
          commandId: createCanvasRunCommandId(),
          workflowId: current.id,
          nodeId,
          expectedWorkflowRevision: current.revision,
          expectedAssetId,
        })
        if (!result.ok) {
          onError(assetDetachFailureMessage(result.code, languageRef.current))
          return false
        }
        selectCanvasNodes([nodeId], nodeId)
        scheduleCanvasNodeFocus(nodeId)
        onToast(assetDetachedLabel)
        return true
      } catch {
        onError(assetDetachFailureMessage('asset_detach_failed', languageRef.current))
        return false
      } finally {
        detachingNodeIdsRef.current.delete(nodeId)
        setDetachingAssetNodeIds?.((currentIds) => {
          const next = new Set(currentIds)
          next.delete(nodeId)
          return next
        })
      }
    },
    [
      api,
      assetDetachedLabel,
      historyRef,
      languageRef,
      onError,
      onToast,
      scheduleCanvasNodeFocus,
      selectCanvasNodes,
      setDetachingAssetNodeIds,
    ],
  )
}

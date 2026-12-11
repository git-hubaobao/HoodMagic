import { classifyCanvasPortraitAsset } from './canvasPortraitClassification'
import type { CanvasAssetSaveTarget } from '../../../workflow/canvasAssetSaveTarget'
import { canReplaceWorkflowNodeMaterial } from '@hoodmagic/video-core'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import {
  type AssetGroup,
  type AssetItem,
  type AssetType,
} from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'

import type { VideoToolApi } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import { canvasAssetTypeFromFile } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'
import { useCanvasUploadLifecycle } from './useCanvasUploadLifecycle'
import { canvasUploadSuccessLabel } from './canvasUploadLabels'

type UseCanvasAssetUploadActionsOptions = Readonly<{
  api: VideoToolApi
  bindAssetItem: (nodeId: string, asset: AssetItem, canApply?: () => boolean, successLabel?: string) => Promise<boolean>
  historyRef: RefObject<WorkflowHistory>
  canReplaceMaterial?: (nodeId: string) => boolean
  activeNodeIdRef?: RefObject<string | undefined>
  groupsRef: RefObject<readonly AssetGroup[]>
  languageRef: RefObject<InterfaceLanguage>
  onError: (message: string) => void
  onRefreshAssets: () => Promise<void>
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  setUploadingAssetNodeIds: Dispatch<SetStateAction<Set<string>>>
  labels: Readonly<{
    assetTypeMismatch: string
  }>
}>

export const useCanvasAssetUploadActions = ({
  api,
  bindAssetItem,
  historyRef,
  canReplaceMaterial,
  activeNodeIdRef,
  labels,
  languageRef,
  onError,
  onRefreshAssets,
  persistenceRef,
  setUploadingAssetNodeIds,
}: UseCanvasAssetUploadActionsOptions) => {
  const lifecycle = useCanvasUploadLifecycle(
    historyRef,
    (nodeId) =>
      setUploadingAssetNodeIds((current) => {
        const next = new Set(current)
        next.delete(nodeId)
        return next
      }),
    activeNodeIdRef,
  )
  const uploadAssetFiles = useCallback(
    async (
      nodeId: string,
      mediaType: AssetType,
      files: readonly File[],
      targetLibrary: CanvasAssetSaveTarget,
    ): Promise<void> => {
      const canReplace = () => canReplaceWorkflowNodeMaterial(historyRef.current.present.nodes.find(node => node.id === nodeId)) && (canReplaceMaterial?.(nodeId) ?? true)
      if (persistenceRef.current.status === 'conflict' || !canReplace()) return
      const file = files[0]
      if (files.length !== 1 || !file || canvasAssetTypeFromFile(file) !== mediaType) {
        onError(labels.assetTypeMismatch)
        return
      }
      const pending = lifecycle.begin(nodeId)
      if (!pending) return
      const isCurrent = () => pending.isCurrent() && persistenceRef.current.status !== 'conflict' && canReplace()
      setUploadingAssetNodeIds((current) => new Set(current).add(nodeId))
      try {
        const bytes = await file.arrayBuffer()
        if (!isCurrent()) return
        const result = await api.uploadLocalAssetFile({
          targetLibrary: targetLibrary === 'portrait' ? 'local' : targetLibrary,
          assetType: mediaType,
          name: file.name,
          fileName: file.name,
          mimeType: file.type || undefined,
          bytes,
        })
        if (!isCurrent() || result.cancelled) return
        if (!result.asset) {
          throw new Error(result.errorMessage || labels.assetTypeMismatch)
        }
        if (targetLibrary === 'portrait') await classifyCanvasPortraitAsset(api, result.asset)
        if (!isCurrent()) return
        // Publish the imported catalogue item before the authoritative conversion
        // event changes the node type and invalidates this upload intent.
        await onRefreshAssets()
        if (!isCurrent()) return
        await bindAssetItem(
          nodeId,
          result.asset,
          isCurrent,
          canvasUploadSuccessLabel(targetLibrary, languageRef.current),
        )

      } catch (error) {
        if (isCurrent()) onError(rendererErrorMessage(error, languageRef.current, 'assets.operation'))
      } finally {
        pending.finish()
      }
    },
    [
      api,
      bindAssetItem,
      canReplaceMaterial,
      labels.assetTypeMismatch,
      languageRef,
      onError,
      onRefreshAssets,
      persistenceRef,
      lifecycle,
      setUploadingAssetNodeIds,
    ],
  )

  return { uploadAssetFiles }
}

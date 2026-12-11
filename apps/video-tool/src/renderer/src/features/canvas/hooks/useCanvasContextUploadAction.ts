import { classifyCanvasPortraitAsset } from './canvasPortraitClassification'
import type { CanvasAssetSaveTarget } from '../../../workflow/canvasAssetSaveTarget'
import type { InterfaceLanguage } from '@hoodmagic/storage'
import { type AssetGroup } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'
import { useCanvasUploadLifecycle } from './useCanvasUploadLifecycle'
import { canvasUploadSuccessLabel } from './canvasUploadLabels'

import type { VideoToolApi } from '../../../../../shared/video'
import { rendererErrorMessage } from '../../../i18n'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import { canvasAssetTypeFromFile } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'
import {
  acceptsCanvasMaterial,
  bindCanvasMaterials,
  type CanvasMaterialTarget,
} from '../application/canvasMaterialBinding'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'

type UseCanvasContextUploadActionOptions = Readonly<{
  api: VideoToolApi
  commitDocument: CommitCanvasDocument
  groupsRef: RefObject<readonly AssetGroup[]>
  historyRef: RefObject<WorkflowHistory>
  activeNodeIdRef?: RefObject<string | undefined>
  languageRef: RefObject<InterfaceLanguage>
  onError: (message: string) => void
  onRefreshAssets: () => Promise<void>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  setUploadingAssetNodeIds: Dispatch<SetStateAction<Set<string>>>
  labels: Readonly<{
    assetBound: string
    assetTypeMismatch: string
  }>
}>

export const useCanvasContextUploadAction = ({
  api,
  commitDocument,
  historyRef,
  activeNodeIdRef,
  labels,
  languageRef,
  onError,
  onRefreshAssets,
  onToast,
  persistenceRef,
  setUploadingAssetNodeIds,
}: UseCanvasContextUploadActionOptions) => {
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
  return useCallback(
    async (
      nodeId: string,
      files: readonly File[],
      targetLibrary: CanvasAssetSaveTarget,
      target: CanvasMaterialTarget = 'reference',
    ): Promise<void> => {
      if (persistenceRef.current.status === 'conflict' || files.length === 0) return
      const origin = historyRef.current.present
      const targetNode = origin.nodes.find((node) => node.id === nodeId)
      if (
        !targetNode ||
        files.some((file) => !acceptsCanvasMaterial(targetNode, target, canvasAssetTypeFromFile(file) ?? '')) ||
        (target !== 'reference' && files.length !== 1)
      ) {
        onError(labels.assetTypeMismatch)
        return
      }
      const pending = lifecycle.begin(nodeId)
      if (!pending) return
      const isCurrent = () => pending.isCurrent() && persistenceRef.current.status !== 'conflict'
      setUploadingAssetNodeIds((current) => new Set(current).add(nodeId))
      try {
        const imported = []
        for (const file of files) {
          if (!isCurrent()) return
          const bytes = await file.arrayBuffer()
          if (!isCurrent()) return
          const result = await api.uploadLocalAssetFile({
            targetLibrary: targetLibrary === 'portrait' ? 'local' : targetLibrary,
              assetType: canvasAssetTypeFromFile(file)!,
            name: file.name,
            fileName: file.name,
            mimeType: file.type || undefined,
            bytes,
          })
          if (!isCurrent() || result.cancelled) return
          if (!result.asset) throw Error(result.errorMessage || labels.assetTypeMismatch)
          if (targetLibrary === 'portrait') await classifyCanvasPortraitAsset(api, result.asset)
          if (!isCurrent()) return
          imported.push(result.asset)
        }
        if (!isCurrent()) return
        const { next, operations } = bindCanvasMaterials(historyRef.current.present, nodeId, imported, target)
        if (commitDocument(next, operations)) {
          if (isCurrent()) onToast(canvasUploadSuccessLabel(targetLibrary, languageRef.current), undefined, 'success')
          try {
            await onRefreshAssets()
          } catch (error) {
            if (isCurrent()) onError(rendererErrorMessage(error, languageRef.current, 'assets.load'))
          }
        }
      } catch (error) {
        if (isCurrent()) onError(rendererErrorMessage(error, languageRef.current, 'assets.operation'))
      } finally {
        pending.finish()
      }
    },
    [
      api,
      commitDocument,
      historyRef,
      labels.assetTypeMismatch,
      languageRef,
      onError,
      onRefreshAssets,
      onToast,
      persistenceRef,
      setUploadingAssetNodeIds,
      lifecycle,
    ],
  )
}

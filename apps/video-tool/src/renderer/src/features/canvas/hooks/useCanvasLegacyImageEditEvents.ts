import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useEffect } from 'react'

import type { VideoToolApi } from '../../../../../shared/video'
import { rendererTaskFailureDetail } from '../../../i18n'
import type { WorkflowHistory } from '../../../workflow/history'
import { type CommitCanvasDocument, replaceCanvasNodeBatch } from '../application/canvasSemanticOperations'

export type PendingMaskedEditTask = Readonly<{
  nodeId: string
  resolve: () => void
  reject: (error: Error) => void
}>

type LegacyImageEditEventApi = Pick<VideoToolApi, 'deleteImageTask' | 'listImageArtifacts' | 'onImageTaskEvent'>

type UseCanvasLegacyImageEditEventsOptions = Readonly<{
  api: LegacyImageEditEventApi
  commitDocument: CommitCanvasDocument
  copy: Readonly<{
    maskedEditCompleted: string
    maskedEditFailed: string
  }>
  historyRef: RefObject<WorkflowHistory>
  languageRef: RefObject<InterfaceLanguage>
  onToast: (message: string, eventId?: string, kind?: 'info' | 'success') => void
  pendingMaskedEditTasksRef: RefObject<Map<string, PendingMaskedEditTask>>
  selectCanvasNodes: (nodeIds: readonly string[], primarySelectedNodeId?: string) => void
  setEditingImageNodeId: Dispatch<SetStateAction<string | undefined>>
}>

export const useCanvasLegacyImageEditEvents = ({
  api,
  commitDocument,
  copy,
  historyRef,
  languageRef,
  onToast,
  pendingMaskedEditTasksRef,
  selectCanvasNodes,
  setEditingImageNodeId,
}: UseCanvasLegacyImageEditEventsOptions): void => {
  useEffect(
    () =>
      api.onImageTaskEvent((event) => {
        const pending = pendingMaskedEditTasksRef.current.get(event.task.id)
        if (!pending) return
        if (event.type === 'failed' || event.type === 'cancelled' || event.type === 'deleted') {
          pendingMaskedEditTasksRef.current.delete(event.task.id)
          const taskError = rendererTaskFailureDetail(event.task.error, languageRef.current)
          const reject = (): void => pending.reject(new Error(taskError || copy.maskedEditFailed))
          if (event.type === 'deleted') {
            reject()
          } else {
            void api
              .deleteImageTask(event.task.id)
              .catch(() => undefined)
              .finally(reject)
          }
          return
        }
        if (event.type !== 'succeeded') return
        void api
          .listImageArtifacts({ taskId: event.task.id })
          .then(async (artifacts) => {
            const artifact = artifacts[0]
            if (!artifact) throw new Error(copy.maskedEditFailed)
            const current = historyRef.current.present
            const source = current.nodes.find((node) => node.id === pending.nodeId)
            if (source?.type !== 'image_generation') throw new Error(copy.maskedEditFailed)
            const next: WorkflowDocument = {
              ...current,
              nodes: current.nodes.map((node) =>
                node.id === pending.nodeId && node.type === 'image_generation'
                  ? (() => {
                      const { selectedRunId: _selectedRunId, selectedOutputId: _selectedOutputId, ...data } = node.data
                      return {
                        ...node,
                        data: {
                          ...data,
                          sourceAsset: {
                            assetId: artifact.id,
                            assetUrl: artifact.fileUrl,
                            previewUrl: artifact.fileUrl,
                            name: artifact.outputId || artifact.id,
                            status: 'Active',
                            namespace: 'hoodmagic',
                          },
                        },
                      }
                    })()
                  : node,
              ),
            }
            if (!commitDocument(next, replaceCanvasNodeBatch(current, next, [pending.nodeId]))) {
              throw new Error(copy.maskedEditFailed)
            }
            pendingMaskedEditTasksRef.current.delete(event.task.id)
            await api.deleteImageTask(event.task.id).catch(() => undefined)
            selectCanvasNodes([pending.nodeId], pending.nodeId)
            setEditingImageNodeId(undefined)
            onToast(copy.maskedEditCompleted, undefined, 'success')
            pending.resolve()
          })
          .catch(() => {
            pendingMaskedEditTasksRef.current.delete(event.task.id)
            pending.reject(new Error(copy.maskedEditFailed))
          })
      }),
    [
      api,
      commitDocument,
      copy.maskedEditCompleted,
      copy.maskedEditFailed,
      historyRef,
      languageRef,
      onToast,
      pendingMaskedEditTasksRef,
      selectCanvasNodes,
      setEditingImageNodeId,
    ],
  )
}

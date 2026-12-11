import { useCallback } from 'react'
import type { WorkflowNodeActions } from '../../../components/workflow/WorkflowNodeComponents'
import type { UseCanvasWorkflowNodeActionsOptions } from './canvasWorkflowNodeActionTypes'

type CallbackOptions = Pick<
  UseCanvasWorkflowNodeActionsOptions,
  'runNode' | 'saveNodeOutput' | 'setEditingImageNodeId' | 'updatePrompt' | 'uploadAssetFiles' | 'uploadContextFiles'
>

export type CanvasWorkflowNodeActionCallbacks = Readonly<{
  onCancelImageMaskEditor: NonNullable<WorkflowNodeActions['onCancelImageMaskEditor']>
  onPromptChange: NonNullable<WorkflowNodeActions['onPromptChange']>
  onRunNode: NonNullable<WorkflowNodeActions['onRunNode']>
  onSaveNodeOutput: NonNullable<WorkflowNodeActions['onSaveNodeOutput']>
  onUploadAssetFiles: NonNullable<WorkflowNodeActions['onUploadAssetFiles']>
  onUploadContextFiles: NonNullable<WorkflowNodeActions['onUploadContextFiles']>
}>

export const useCanvasWorkflowNodeActionCallbacks = ({
  runNode,
  saveNodeOutput,
  setEditingImageNodeId,
  updatePrompt,
  uploadAssetFiles,
  uploadContextFiles,
}: CallbackOptions): CanvasWorkflowNodeActionCallbacks => {
  const onPromptChange = useCallback(
    (nodeId: string, text: string): void => updatePrompt(nodeId, { text }),
    [updatePrompt],
  )
  const onUploadAssetFiles = useCallback(
    (...args: Parameters<NonNullable<WorkflowNodeActions['onUploadAssetFiles']>>): void => {
      void uploadAssetFiles(...args)
    },
    [uploadAssetFiles],
  )
  const onUploadContextFiles = useCallback(
    (...args: Parameters<NonNullable<WorkflowNodeActions['onUploadContextFiles']>>): void => {
      void uploadContextFiles(...args)
    },
    [uploadContextFiles],
  )
  const onSaveNodeOutput = useCallback(
    (...args: Parameters<NonNullable<WorkflowNodeActions['onSaveNodeOutput']>>): void => {
      void saveNodeOutput(...args)
    },
    [saveNodeOutput],
  )
  const onCancelImageMaskEditor = useCallback((): void => setEditingImageNodeId(undefined), [setEditingImageNodeId])
  const onRunNode = useCallback((nodeId: string): void => void runNode(nodeId), [runNode])

  return {
    onCancelImageMaskEditor,
    onPromptChange,
    onRunNode,
    onSaveNodeOutput,
    onUploadAssetFiles,
    onUploadContextFiles,
  }
}

import type { CanvasAssetSaveTarget } from '../../../workflow/canvasAssetSaveTarget'
import type { AssetType } from '@hoodmagic/video-core'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import { useCallback } from 'react'

import {
  type CanvasCommand,
  type CanvasPoint,
  isCanvasCommandCapacityDisabled,
  nodePositionForAnchor,
} from '../../../workflow/canvasCommandModel'
import type { WorkflowAutosaveSnapshot } from '../../../workflow/canvasModel'
import type { CanvasNodeController } from '../../../workflow/canvasNodeController'
import { type CanvasAssetBindingTarget, getExpandedCanvasSelectionIds } from '../../../workflow/canvasWorkflowLoader'
import type { WorkflowHistory } from '../../../workflow/history'
import type { CommitCanvasDocument } from '../application/canvasSemanticOperations'
import { executeCanvasSemanticDelete } from '../application/executeCanvasSemanticDelete'

type UseCanvasCommandDispatcherOptions = Readonly<{
  addEmptyAsset: (mediaType: AssetType, position: CanvasPoint) => void
  addAudio: (position: CanvasPoint) => void
  addImage: (position: CanvasPoint) => void
  addText: (position: CanvasPoint) => void
  addVideo: (position: CanvasPoint) => void
  addSequence?: (position: CanvasPoint) => void
  addStoryboard?: (position: CanvasPoint) => void
  addDirector?: (position: CanvasPoint) => void
  addPhotoEditor?: (position: CanvasPoint) => void
  assetBindingTargetRef: RefObject<CanvasAssetBindingTarget | undefined>
  assetInsertionCoordinatorRef: RefObject<Readonly<{ setAnchor: (anchor: CanvasPoint) => void }>>
  closeMultiSelectionToolbar: () => void
  commitDocument: CommitCanvasDocument
  confirmNodeRemoval?: (nodeIds: ReadonlySet<string>) => boolean
  createEditBranch: (nodeId: string) => void
  duplicateBranch: (nodeId: string) => void
  ensureCompactSelectionVisible: () => Promise<boolean>
  executeCanvasClipboardCommand: (
    command: Extract<CanvasCommand, { type: 'copy-selection' | 'paste-selection' }>,
  ) => void
  fitView: (options: Readonly<{ padding: number; duration: number }>) => Promise<boolean>
  historyRef: RefObject<WorkflowHistory>
  nodeControllerRef: RefObject<CanvasNodeController>
  openAssetDrawer: () => void
  persistenceRef: RefObject<WorkflowAutosaveSnapshot>
  redo: () => void
  runNode: (nodeId: string) => Promise<boolean>
  saveNodeOutput: (nodeId: string, targetLibrary: CanvasAssetSaveTarget) => Promise<void>
  selectedEdgeIdsRef: RefObject<Set<string>>
  selectedNodeIdRef: RefObject<string | undefined>
  setAssetBindingTarget: Dispatch<SetStateAction<CanvasAssetBindingTarget | undefined>>
  setSelectedEdgeIds: Dispatch<SetStateAction<Set<string>>>
  undo: () => void
}>

export const useCanvasCommandDispatcher = ({
  addEmptyAsset,
  addAudio,
  addImage,
  addText,
  addVideo,
  addStoryboard,
  addDirector,
  addPhotoEditor,
  addSequence,
  assetBindingTargetRef,
  assetInsertionCoordinatorRef,
  closeMultiSelectionToolbar,
  commitDocument,
  confirmNodeRemoval,
  createEditBranch,
  duplicateBranch,
  ensureCompactSelectionVisible,
  executeCanvasClipboardCommand,
  fitView,
  historyRef,
  nodeControllerRef,
  openAssetDrawer,
  persistenceRef,
  redo,
  runNode,
  saveNodeOutput,
  selectedEdgeIdsRef,
  setAssetBindingTarget,
  setSelectedEdgeIds,
  undo,
}: UseCanvasCommandDispatcherOptions): ((command: CanvasCommand) => void) =>
  useCallback(
    (command) => {
      if (command.type === 'fit-view') {
        void fitView({ padding: 0.18, duration: 220 }).then(() => ensureCompactSelectionVisible())
        return
      }
      if (command.type === 'save-output') {
        void saveNodeOutput(command.nodeId, command.targetLibrary)
        return
      }
      if (
        (persistenceRef.current.status === 'conflict' && command.type !== 'copy-selection') ||
        isCanvasCommandCapacityDisabled(historyRef.current.present, command)
      ) {
        return
      }

      switch (command.type) {
        case 'create-text':
          addText(command.position)
          return
        case 'create-empty-asset':
          addEmptyAsset(command.mediaType, command.position)
          return
        case 'create-video':
          addVideo(command.position)
          return
        case 'create-image':
          addImage(command.position)
          return
        case 'create-audio':
          addAudio(command.position)
          return
        case 'create-sequence':
          addSequence?.(command.position)
          return
        case 'create-storyboard':
          addStoryboard?.(command.position)
          return
        case 'create-director':
          addDirector?.(command.position)
          return
        case 'create-photocraft':
          addPhotoEditor?.(command.position)
          return
        case 'open-assets':
          assetBindingTargetRef.current = undefined
          setAssetBindingTarget(undefined)
          assetInsertionCoordinatorRef.current.setAnchor(nodePositionForAnchor('image', command.position))
          openAssetDrawer()
          return
        case 'run-node':
          void runNode(command.nodeId)
          return
        case 'create-edit-branch':
          createEditBranch(command.nodeId)
          return
        case 'duplicate-branch':
          duplicateBranch(command.nodeId)
          return
        case 'delete-node':
        case 'delete-edge':
        case 'delete-selection': {
          const current = historyRef.current.present
          const selectedNodeIds =
            command.type === 'delete-selection'
              ? getExpandedCanvasSelectionIds(nodeControllerRef.current, current)
              : new Set<string>()
          const committed = executeCanvasSemanticDelete({
            command,
            commitDocument,
            ...(confirmNodeRemoval ? { confirmNodeRemoval } : {}),
            selectedEdgeIds: selectedEdgeIdsRef.current,
            selectedNodeIds,
            workflow: current,
          })
          if (!committed || command.type !== 'delete-selection' || selectedNodeIds.size === 0) return
          selectedEdgeIdsRef.current = new Set()
          setSelectedEdgeIds(new Set())
          closeMultiSelectionToolbar()
          return
        }
        case 'copy-selection':
        case 'paste-selection':
          executeCanvasClipboardCommand(command)
          return
        case 'undo':
          undo()
          return
        case 'redo':
          redo()
      }
    },
    [
      addEmptyAsset,
      addAudio,
      addImage,
      addText,
      addVideo,
      addStoryboard,
      addDirector,
      addPhotoEditor,
      addSequence,
      assetBindingTargetRef,
      assetInsertionCoordinatorRef,
      closeMultiSelectionToolbar,
      commitDocument,
      confirmNodeRemoval,
      createEditBranch,
      duplicateBranch,
      ensureCompactSelectionVisible,
      executeCanvasClipboardCommand,
      fitView,
      historyRef,
      nodeControllerRef,
      openAssetDrawer,
      persistenceRef,
      redo,
      runNode,
      saveNodeOutput,
      selectedEdgeIdsRef,
      setAssetBindingTarget,
      setSelectedEdgeIds,
      undo,
    ],
  )

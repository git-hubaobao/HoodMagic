import { useCallback } from 'react'
import type { WorkflowNodeActions } from '../../../components/workflow/workflowNodeActionTypes'
import { createCanvasRunCommandId } from '../../../workflow/canvasWorkflowLoader'
import { captureCanvasVideoContext } from '../application/captureCanvasVideoContext'
import { saveCanvasTextDocument } from '../application/saveCanvasTextDocument'
import type { CanvasSurfaceRunActionsOptions } from '../canvasSurfaceRunTypes'
import { useCanvasMediaLifecycleActions } from './canvasWorkbenchHooks'
import { useCanvasWorkflowNodeActions } from './canvasWorkbenchInteractionHooks'
import { useCanvasSurfaceRunCommands } from './useCanvasSurfaceRunCommands'

export const useCanvasSurfaceRunActions = (options: CanvasSurfaceRunActionsOptions) => {
  const {
    assetActions,
    props: { api, initialWorkflow, onError, onToast },
    scopes: { foundation, runtimeModel },
  } = options
  const {
    delivery: { imageArtifacts },
    detachingAssetNodeIds,
    editingImageNodeId,
    language,
    languageRef,
    modelOptions: { imageModelOptions, textModelOptions, videoModelOptions },
    runtime: { audioGenerationState, imageGenerationViews, textGenerationViews, videoGenerationViews },
    panels: { openGenerationVersionsForNode: openGenerationVersions, openInspectorForNode: openNodeDetails },
    runningNodeIds,
    savingOutputNodeIds,
    selection: { selectedFlowNodeCount },
    overlay: { closeNodeComposer, openNodeComposer },
    setEditingImageNodeId,
    uploadingAssetNodeIds,
  } = foundation
  const {
    derived: { modifiedNodeIds, runsByNodeId },
    loadRuns,
    mutationsDisabled,
    submitImageMaskEdit,
    workflow,
  } = runtimeModel
  const commands = useCanvasSurfaceRunCommands(options)
  const lifecycle = useCanvasMediaLifecycleActions({
    api,
    audioViews: audioGenerationState.views,
    imageGenerationViews,
    language,
    languageRef,
    loadRuns,
    onError,
    onToast,
    textGenerationViews,
    videoGenerationViews,
    workflowId: initialWorkflow.id,
  })
  const {
    audioActions: audioGenerationActions,
    cancelImageGeneration,
    cancelTextGeneration,
    copyTextGeneration,
    pinImageGenerationArtifact,
    resumeImageAutoSelection,
    retryImageGeneration,
    videoActions,
  } = lifecycle
  // The node composer regenerates from the current persisted Canvas document.
  // Only an explicit history-run retry may reuse the old immutable snapshot.
  const regenerateTextNode = useCallback(
    async (nodeId: string): Promise<void> => {
      await commands.runNode(nodeId)
    },
    [commands.runNode],
  )
  const updateText = useCallback<NonNullable<WorkflowNodeActions['onUpdateText']>>(
    async (nodeId, patch, selection, visibleDocument, importedSelection) => {
      if (typeof patch.documentText !== 'string' || Object.keys(patch).length !== 1) {
        assetActions.updateText(nodeId, patch, selection)
        return
      }
      if (foundation.persistenceRef.current.status === 'conflict') throw new Error('Document revision conflict')
      const documentText = patch.documentText
      await foundation.trackDocumentOperation(async () => {
        foundation.persistenceActions.clearSaveTimer()
        await saveCanvasTextDocument({
          nodeId,
          documentText,
          ...(selection ? { selection } : {}),
          ...(visibleDocument === undefined ? {} : { visibleDocument }),
          ...(importedSelection === undefined ? {} : { importedSelection }),
          createCommandId: createCanvasRunCommandId,
          flush: () => foundation.persistenceActions.autosave.flush(foundation.historyRef.current.present),
          apply: (command) => api.applyCanvasCommand(command),
          readHistory: () => foundation.historyRef.current,
          accept: (workflow, committed) => {
            foundation.persistenceActions.autosave.acceptRemote(workflow)
            foundation.persistenceActions.canvasCommandClient.reset(workflow)
            foundation.replaceHistory(committed)
            foundation.reconcileNodeController(committed)
          },
        })
      })
    },
    [
      api,
      assetActions.updateText,
      foundation.persistenceRef,
      foundation.historyRef,
      foundation.persistenceActions,
      foundation.replaceHistory,
      foundation.reconcileNodeController,
      foundation.trackDocumentOperation,
    ],
  )
  const captureVideoContext = useCallback<NonNullable<WorkflowNodeActions['onCaptureVideoContext']>>(async (nodeId) => {
    let captured: Awaited<ReturnType<NonNullable<WorkflowNodeActions['onCaptureVideoContext']>>> | undefined
    await foundation.trackDocumentOperation(async () => {
      foundation.persistenceActions.clearSaveTimer()
      captured = await captureCanvasVideoContext({
        nodeId,
        read: () => foundation.historyRef.current.present,
        flush: document => foundation.persistenceActions.autosave.flush(document),
        assertAvailable: () => {
          if (mutationsDisabled || foundation.persistenceRef.current.status === 'conflict') throw new Error('The Canvas document is not editable.')
        },
      })
    })
    if (!captured) throw new Error('Context capture was interrupted.')
    return captured
  }, [foundation.historyRef, foundation.persistenceRef, foundation.persistenceActions, foundation.trackDocumentOperation, mutationsDisabled])
  const nodeActions = useCanvasWorkflowNodeActions({
    captureVideoContext,
    bindAsset: assetActions.bindAsset,
    bindCanvasAudioVideoReference: assetActions.bindCanvasAudioVideoReference,
    cancelImageGeneration,
    cancelTextGeneration,
    cancelVideoGeneration: videoActions.cancelVideoGeneration,
    closeNodeComposer,
    copyTextGeneration,
    detachAsset: assetActions.detachAsset,
    detachingAssetNodeIds,
    editingImageNodeId,
    getRunDisabledReason: commands.disabledReasonFor,
    hasMentionConsumers: assetActions.hasMentionConsumers,
    imageArtifacts,
    imageGenerationViews,
    videoGenerationViews,
    imageModelOptions,
    language,
    mentionCandidatesFor: assetActions.mentionCandidatesFor,
    modifiedNodeIds,
    mutationsDisabled,
    openNodeComposer,
    openGenerationVersions,
    openNodeDetails,
    openAssetPickerForNode: assetActions.openAssetPickerForNode,
    openContextPickerForNode: assetActions.openContextPickerForNode,
    pinImageGenerationArtifact,
    pinVideoArtifact: videoActions.pinVideoArtifact,
    providers: [],
    resumeImageAutoSelection,
    resumeVideoAutoSelection: videoActions.resumeVideoAutoSelection,
    retryImageGeneration,
    retryTextGeneration: regenerateTextNode,
    retryVideoGeneration: videoActions.retryVideoGeneration,
    runNode: commands.runNode,
    runningNodeIds,
    runsByNodeId,
    saveNodeOutput: assetActions.saveNodeOutput,
    savingOutputNodeIds,
    selectPromptMention: assetActions.selectPromptMention,
    selectedNodeCount: selectedFlowNodeCount,
    selectionGestureActive: foundation.overlay.selectionGestureActive,
    setEditingImageNodeId,
    submitImageMaskEdit,
    textGenerationViews,
    textModelOptions,
    updateImage: assetActions.updateImage,
    updateAudio: assetActions.updateAudio,
    updatePrompt: assetActions.updatePrompt,
    renameNode: assetActions.renameNode,
    updateText,
    updateVideo: assetActions.updateVideo,
    uploadingAssetNodeIds,
    uploadAssetFiles: assetActions.uploadAssetFiles,
    uploadContextFiles: assetActions.uploadContextFiles,
    videoModelOptions,
    workflow,
  })

  return { ...commands, ...lifecycle, audioGenerationActions, nodeActions }
}

export type CanvasSurfaceRunActions = ReturnType<typeof useCanvasSurfaceRunActions>

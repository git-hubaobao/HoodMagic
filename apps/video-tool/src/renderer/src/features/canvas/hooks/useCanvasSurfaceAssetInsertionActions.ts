import { useCallback, useEffect, useRef } from 'react'
import type { WorkflowDocument } from '@hoodmagic/video-core'

import { getCopy, rendererErrorMessage } from '../../../i18n'
import { type CanvasPoint, nodePositionForAnchor } from '../../../workflow/canvasCommandModel'
import { hasWorkflowCapacityFor } from '../../../workflow/canvasModel'
import {
  createCanvasRunCommandId,
  isAudioPromptMaterialLibraryTarget,
  isVideoPromptMaterialLibraryTarget,
} from '../../../workflow/canvasWorkflowLoader'
import type { CanvasSurfaceScopes } from '../canvasSurfaceScopes'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import { useCanvasNodeUpdateActions, useCanvasPromptMentionActions } from './canvasWorkbenchActionHooks'
import { useCanvasAssetDropActions, useCanvasReferencePickerActions } from './canvasWorkbenchInteractionHooks'
import type { useCanvasAssetBindingActions } from './useCanvasAssetBindingActions'
import type { useCanvasMenuActions } from './useCanvasMenuActions'
import { useCanvasTextLibraryInsertion } from './useCanvasTextLibraryInsertion'
import { useLibraryAssetPreparation } from '../../library/useLibraryAssetPreparation'
import type { LibrarySelectionItem } from '../../library/librarySelectionCatalog'
import type { useCanvasBasicNodeCreationActions } from './useCanvasBasicNodeCreationActions'

function canApplyMaterial(current: WorkflowDocument, base: WorkflowDocument, received: WorkflowDocument) {
  const sameVersion = (other: WorkflowDocument) =>
    current === other || (current.revision === other.revision && JSON.stringify(current) === JSON.stringify(other))
  return current.id === base.id && current.projectId === base.projectId &&
    received.id === base.id && received.projectId === base.projectId && (sameVersion(base) || sameVersion(received))
}

type CanvasSurfaceAssetInsertionOptions = Readonly<{
  addTextDocument: ReturnType<typeof useCanvasBasicNodeCreationActions>['addTextDocument']
  bindAsset: ReturnType<typeof useCanvasAssetBindingActions>['bindAsset']
  closeCanvasMenu: ReturnType<typeof useCanvasMenuActions>['closeCanvasMenu']
  props: CanvasSurfaceProps
  scopes: CanvasSurfaceScopes
  centerPosition: ReturnType<typeof useCanvasMenuActions>['centerPosition']
}>

export const useCanvasSurfaceAssetInsertionActions = ({
  addTextDocument,
  bindAsset,
  centerPosition,
  closeCanvasMenu,
  props: { api, onError, onRefreshAssets, onToast },
  scopes: { documentView, foundation, runtimeModel },
}: CanvasSurfaceAssetInsertionOptions) => {
  const { commitDocument } = documentView
  const {
    assetInsertionCoordinatorRef,
    assetsRef,
    canvasElementRef,
    historyRef,
    languageRef,
    modelOptions: { imageModelOptions, videoModelOptions },
    persistenceRef,
    reactFlow: { screenToFlowPosition },
    reconcileNodeController,
    replaceHistory,
    selectCanvasNodes,
    selection: { selectedEdgeIdsRef, setSelectedEdgeIds },
  } = foundation
  const { currentWorkflowWithAssetStatuses, mutationsDisabled, nodeCapacityAvailable, workflow } = runtimeModel
  const addAsset = useCallback(
    async (assetId: string, position?: CanvasPoint, stillOwned: () => boolean = () => true): Promise<void> => {
      if (persistenceRef.current.status === 'conflict' || !stillOwned()) return
      const canApply = (base: WorkflowDocument, received: WorkflowDocument) =>
        stillOwned() && persistenceRef.current.status !== 'conflict' && canApplyMaterial(historyRef.current.present, base, received)
      const bindingTarget = foundation.panels.assetBindingTargetRef.current
      if (bindingTarget) {
        if (isAudioPromptMaterialLibraryTarget(bindingTarget)) {
          // The drawer is a projection only. Main verifies the asset, model,
          // revision, reference count, and stable binding before persisting.
          try {
            const base = await runtimeModel.flushCanvasWorkflow()
            if (!stillOwned()) return
            const insertion = assetInsertionCoordinatorRef.current.resolve(
              assetId,
              nodePositionForAnchor('image', centerPosition()),
              position,
            )
            const result = await api.chooseCanvasAudioPromptMaterialMention({
              commandId: createCanvasRunCommandId(),
              workflowId: base.id,
              expectedWorkflowRevision: base.revision,
              targetAudioNodeId: bindingTarget.nodeId,
              source: { kind: 'library_asset', assetId, position: insertion.position },
              serializedPromptWithPlaceholder: bindingTarget.serializedPromptWithPlaceholder,
            })
            if (!stillOwned() || result.ok && !canApply(base, result.workflow)) return
            if (!result.ok) {
              onError(
                rendererErrorMessage(
                  Object.assign(new Error(result.code), { code: result.code }),
                  languageRef.current,
                  'canvas.operation',
                ),
              )
              return
            }
            const nextHistory = { ...historyRef.current, present: result.workflow }
            replaceHistory(nextHistory)
            reconcileNodeController(nextHistory)
            runtimeModel.synchronizeAuthoritativeWorkflow?.(result.workflow)
            foundation.panels.assetBindingTargetRef.current = undefined
            foundation.panels.setAssetBindingTarget(undefined)
            foundation.panels.setAssetDrawerVisibility(false)
            selectCanvasNodes([bindingTarget.nodeId], bindingTarget.nodeId)
            selectedEdgeIdsRef.current = new Set()
            setSelectedEdgeIds(new Set())
          } catch (error) {
            if (stillOwned()) onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
          }
          return
        }
        if (isVideoPromptMaterialLibraryTarget(bindingTarget)) {
          const insertion = assetInsertionCoordinatorRef.current.resolve(
            assetId,
            nodePositionForAnchor('image', centerPosition()),
            position,
          )
          try {
            const current = historyRef.current.present
            const result = await api.chooseCanvasVideoPromptMaterialMention({
              commandId: createCanvasRunCommandId(),
              expectedWorkflowRevision: current.revision,
              serializedPromptWithPlaceholder: bindingTarget.serializedPromptWithPlaceholder,
              source: { kind: 'library_asset', assetId, position: insertion.position },
              targetVideoNodeId: bindingTarget.nodeId,
              workflowId: current.id,
            })
            if (!stillOwned() || result.ok && !canApply(current, result.workflow)) return
            if (!result.ok) {
              const error = Object.assign(new Error(result.code), { code: result.code })
              onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
              return
            }
            const nextHistory = { ...historyRef.current, present: result.workflow }
            replaceHistory(nextHistory)
            reconcileNodeController(nextHistory)
            foundation.panels.assetBindingTargetRef.current = undefined
            foundation.panels.setAssetBindingTarget(undefined)
            foundation.panels.setAssetDrawerVisibility(false)
            selectCanvasNodes([bindingTarget.nodeId], bindingTarget.nodeId)
            selectedEdgeIdsRef.current = new Set()
            setSelectedEdgeIds(new Set())
            return
          } catch (error) {
            if (stillOwned()) onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
            return
          }
        }
        bindAsset(bindingTarget.nodeId, assetId, stillOwned)
        return
      }
      if (!hasWorkflowCapacityFor(historyRef.current.present, { type: 'add-node' })) return
      const insertion = assetInsertionCoordinatorRef.current.resolve(
        assetId,
        nodePositionForAnchor('image', centerPosition()),
        position,
      )
      try {
        const current = historyRef.current.present
        const result = await api.createCanvasGenerationNodeFromMaterial({
          commandId: createCanvasRunCommandId(),
          workflowId: current.id,
          expectedWorkflowRevision: current.revision,
          position: insertion.position,
          material: { kind: 'asset', assetId },
        })
        if (!canApply(current, result.workflow)) return
        const nextHistory = { ...historyRef.current, present: result.workflow }
        replaceHistory(nextHistory)
        reconcileNodeController(historyRef.current)
        selectCanvasNodes([result.nodeId], result.nodeId)
        selectedEdgeIdsRef.current = new Set()
        setSelectedEdgeIds(new Set())
        onToast(getCopy(languageRef.current).canvas.addedAsset, undefined, 'success')
      } catch (error) {
        if (stillOwned()) onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
      }
    },
    [
      assetInsertionCoordinatorRef,
      bindAsset,
      centerPosition,
      api,
      replaceHistory,
      foundation.panels.assetBindingTargetRef,
      foundation.panels.setAssetBindingTarget,
      foundation.panels.setAssetDrawerVisibility,
      historyRef,
      languageRef,
      onError,
      onToast,
      persistenceRef,
      reconcileNodeController,
      runtimeModel,
      selectCanvasNodes,
      selectedEdgeIdsRef,
      setSelectedEdgeIds,
    ],
  )
  const addTextLibraryItem = useCanvasTextLibraryInsertion({
    canInsert: () =>
      !mutationsDisabled && !foundation.panels.assetBindingTargetRef.current &&
      persistenceRef.current.status !== 'conflict' &&
      hasWorkflowCapacityFor(historyRef.current.present, { type: 'add-node' }),
    create: async (itemId, position) => {
      const current = historyRef.current.present
      const result = await api.createCanvasGenerationNodeFromMaterial({
        commandId: createCanvasRunCommandId(),
        workflowId: current.id,
        expectedWorkflowRevision: current.revision,
        position: position ?? centerPosition(),
        material: { kind: 'text_library', textItemId: itemId },
      })
      return { ...result, base: current }
    },
    onFailure: (error) => onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation')),
    onSuccess: (result) => {
      if (persistenceRef.current.status === 'conflict' ||
        !canApplyMaterial(historyRef.current.present, result.base, result.workflow)) return
      const nextHistory = { ...historyRef.current, present: result.workflow }
      replaceHistory(nextHistory)
      reconcileNodeController(historyRef.current)
      selectCanvasNodes([result.nodeId], result.nodeId)
      onToast(languageRef.current === 'zh' ? '已添加文案节点' : 'Text node added', undefined, 'success')
    },
  })
  const drop = useCanvasAssetDropActions({
    addAsset,
    addTextLibraryItem,
    closeCanvasMenu,
    historyRef,
    mutationsDisabled,
    nodeCapacityAvailable,
    persistenceRef,
    screenToFlowPosition,
  })
  const referencePicker = useCanvasReferencePickerActions({
    api,
    refreshAssets: onRefreshAssets,
    audioModelOptions: foundation.runtime.audioGenerationState.modelOptions,
    textModelOptions: foundation.modelOptions.textModelOptions,
    publishHistory: (next) => {
      replaceHistory(next)
      reconcileNodeController(next)
    },
    synchronizeAuthoritativeWorkflow: runtimeModel.synchronizeAuthoritativeWorkflow,
    imageModelOptions,
    flushWorkflow: runtimeModel.flushCanvasWorkflow,
    runningNodeIds: foundation.runningNodeIds,
    getSelection: (nodeId) =>
      foundation.runtime.imageGenerationViews.get(nodeId)?.selection ??
      foundation.runtime.videoGenerationViews.get(nodeId)?.selection ??
      foundation.runtime.audioGenerationState.views.get(nodeId)?.selection,
    assetsRef,
    canvasElementRef,
    closeCanvasMenu,
    commitDocument,
    historyRef,
    languageRef,
    mutationsDisabled,
    onError,
    persistenceRef,
    workflow,
    videoModelOptions,
  })
  const updates = useCanvasNodeUpdateActions({
    commitDocument,
    historyRef,
    imageModelOptions,
    persistenceRef,
    videoModelOptions,
  })
  const promptMentions = useCanvasPromptMentionActions({
    commitDocument,
    currentWorkflowWithAssetStatuses,
    historyRef,
    languageRef,
    onError,
    persistenceRef,
    selectedEdgeIdsRef,
    setSelectedEdgeIds,
  })

  const choice = useRef(0)
  useEffect(() => () => { choice.current++ }, [workflow.id, workflow.projectId, mutationsDisabled])
  const captureLibraryChoice = () => {
    if (mutationsDisabled || !foundation.panels.assetDrawerOpenRef.current) return undefined
    const origin = historyRef.current.present, target = foundation.panels.assetBindingTargetRef.current
    const session = foundation.panels.assetDrawerSessionRef.current, request = ++choice.current
    const ownsResult = () => request === choice.current && persistenceRef.current.status !== 'conflict' &&
      foundation.panels.assetDrawerOpenRef.current && foundation.panels.assetDrawerSessionRef.current === session &&
      historyRef.current.present.projectId === origin.projectId && historyRef.current.present.id === origin.id &&
      foundation.panels.assetBindingTargetRef.current === target
    return { ownsResult, canSubmit: () => ownsResult() && (historyRef.current.present === origin || JSON.stringify(historyRef.current.present) === JSON.stringify(origin)) }
  }
  const addLibraryMedia = useLibraryAssetPreparation({
    api,
    capture: captureLibraryChoice,
    onPrepared: async (asset, stillOwned) => {
      assetsRef.current = [...assetsRef.current.filter(candidate => candidate.id !== asset.id), asset]
      await addAsset(asset.id, undefined, stillOwned)
      await onRefreshAssets()
    },
    onError: error => onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation')),
  })

  const addLibraryItem = async (item: LibrarySelectionItem): Promise<void> => {
    const { entry, placement } = item
    if (entry.contentKind !== 'text') return addLibraryMedia(item)
    if (foundation.panels.assetBindingTargetRef.current || !nodeCapacityAvailable || placement.scope.kind !== 'local' ||
      placement.deletedAt || placement.entryId !== entry.id || entry.availability !== 'available') return
    const ownership = captureLibraryChoice()
    if (!ownership) return
    const position = centerPosition()
    const zh = languageRef.current === 'zh'
    try {
      // For local text Main returns the complete decoded original, including Markdown and whitespace.
      const original = await api.previewWorkbenchLibrary(entry.id, placement.id)
      if (!ownership.canSubmit()) return
      if (original.kind !== 'text' || original.entry.id !== entry.id || original.entry.revision !== entry.revision ||
        original.warning || original.previewError || typeof original.text !== 'string') {
        onError(zh ? '原文已变化或不可用，请刷新素材库后重试。' : 'The original text changed or is unavailable. Refresh the library and retry.')
        return
      }
      if (original.text.length > 200_000) {
        onError(zh ? '正文超过文本节点的 20 万字限制，请分段后再添加。' : 'Text nodes support up to 200,000 characters. Split the text before adding it.')
        return
      }
      addTextDocument(original.entry.title, original.text, position)
    } catch (error) {
      if (ownership.ownsResult()) onError(rendererErrorMessage(error, languageRef.current, 'canvas.operation'))
    }
  }
  return { ...drop, ...promptMentions, ...referencePicker, ...updates, addAsset, addLibraryItem, addTextLibraryItem }
}

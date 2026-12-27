import { DirectorStageContext } from '../../toolbox/DirectorStageOutput'
import { defaultCanvasNodeSize } from '../../../workflow/canvasNodeGeometry'
import { CanvasPluginSurface, CanvasPluginPicker } from '../plugins/CanvasPluginSurface'
import { CanvasStartActions } from './CanvasStartActions'
import { applyCanvasWorkflowDocumentEvent } from '../hooks/useCanvasWorkflowEvents'
import { CanvasReferenceRemovalContext } from './CanvasReferenceRemovalContext'
import { CanvasNodePickingLayer } from './CanvasNodePickingLayer'
import { reduceCanvasOperations, resolveWorkflowGroups, type CanvasOperation, type LocalMediaRecipe, type WorkflowEdge, type WorkflowLocalMediaRecipeNode } from '@hoodmagic/video-core'
import { useCanvasGroupNameActions } from '../hooks/useCanvasGroupNameActions'
import { PluginNavigation } from '../../toolbox/PluginSourceNode'
import { useContext, type JSX, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CreativeInputReference, CreativeInputReferencePreview } from '../../../../../shared/creative/contracts'
import { assertCanvasSelectionRevision, CanvasAssistantSelectionContext, type CanvasSelectionIntent, resolveAcknowledgedSelectionNode, sameCanvasSelectionIds, selectionScopeKey } from '../hooks/canvasAssistantSelection'
import { PopoverBoundaryProvider } from '../../../components/PopoverBoundaryContext'
import { CanvasVideoEditorHost } from './CanvasVideoEditorHost'
import { CanvasAssistantMediaRange } from './CanvasAssistantMediaRange'
import { CanvasMediaWindowEntryProvider } from '../../canvasMediaWindow/CanvasMediaWindowEntryContext'
import { CanvasTemplateTextProvider } from '../../templates/CanvasTemplateTextContext'
import { CanvasTemplateSaveButton } from '../../templates/CanvasTemplateSaveButton'
import { WorkflowInstanceControls } from './WorkflowInstanceControls'
import { ProjectTransferManager } from '../../projects/ProjectTransferManager'
import { CanvasProjectExportButton } from '../../projects/CanvasProjectExportButton'
import { ImportedCanvasResultsProvider } from '../../projects/ImportedCanvasResultsContext'

import { CanvasFlowStage, CanvasStageOverlays, CanvasToolbar } from '../../../components/workflow/CanvasOverlays'
import {
  CanvasWorkflowNodeActionsProvider,
  createAudioWorkflowNodeActions,
} from '../../../components/workflow/WorkflowNodeComponents'
import { getCopy } from '../../../i18n'
import type { CanvasSurfaceProps } from '../canvasSurfaceTypes'
import type { CanvasSurfaceViewController } from '../canvasSurfaceViewTypes'
import {
  createCanvasMenuCommandDisabled,
  hasCanvasImageGenerationNode,
  isVideoPromptMaterialLibraryTarget,
} from '../canvasSurfaceWorkflowHelpers'
import { isAudioPromptMaterialLibraryTarget } from '../../../workflow/canvasWorkflowLoader'
import { useCanvasTextDocumentAction, useCanvasVideoNodeCardActions } from '../hooks/canvasSurfaceViewActions'
import {
  useCanvasAudioPromptMaterialLibrary,
  useCanvasAuthoritativeWorkflowAdoption,
  useCanvasVideoPromptMaterialLibrary,
} from '../hooks/useCanvasVideoPromptMaterialLibrary'
import { CanvasImageProfileErrorBanner } from './CanvasImageProfileErrorBanner'
import { CanvasArchiveNotice } from './CanvasArchiveNotice'
import { CanvasSurfaceConflictBanner } from './CanvasSurfaceConflictBanner'
import { CanvasSurfaceInspector } from './CanvasSurfaceInspector'
import { LocalMediaRecipeContext, localMediaRecipeName } from './LocalMediaRecipeNode'
import { resolveSequenceTemplateSelection } from '../../templates/resolveSequenceTemplateSelection'
import { CanvasSequenceHost } from './CanvasSequenceHost'
const CANVAS_SELECTION_BATCH_LIMIT = 20
export const CanvasSurfaceView = ({
  controller: { assetActions, documentView, foundation, graphActions, presentation, runActions, runtimeModel },
  props: { api, assets, itemId, onError, onOpenTaskHistory, onOpenTextInputSettings, onOpenPromptTemplates, onToast, onProjectPublished, onOpenCanvas, assistantAction, assistantSelectionScope, onAttachAssistantSelection, onAttachAssistantSelections, onAssistantSelectionBarrierChange },
}: Readonly<{ controller: CanvasSurfaceViewController; props: CanvasSurfaceProps }>): JSX.Element => {
  const groupColorActions = useCanvasGroupNameActions({ commitDocument: documentView.commitDocument, historyRef: foundation.historyRef, language: foundation.language, mutationsDisabled: runtimeModel.mutationsDisabled })
  const {
    canvasElementRef,
    editingImageNodeId,
    history,
    historyRef,
    language,
    overlay: {
      closeNodeComposer,
      closeMultiSelectionToolbar,
      menuState,
      multiSelectionToolbar,
      nodeComposer,
      portCreateMenu,
      selectionGestureActive,
      setPortCreateMenu,
    },
    panels: {
      assetBindingTarget,
      assetDrawerOpen,
      assetDrawerRef,
      assetFilter,
      assetSearch,
      refreshingAssets,
      assetQueryError,
      setAssetBindingTarget,
      setAssetDrawerVisibility,
      setAssetFilter,
      setAssetSearch,
    },
    panelWidthsState: { assetResizeHandle, resizingPanel, style: canvasPanelStyle },
    persistence,
    reloadPhase,
    reloadGeneration,
    reloadImportedSummaries,
    reconcileNodeController,
    replaceHistory,
    runtime: { audioGenerationState, imageProfileLoadError },
    selection: { selectedFlowNodeCount, selectedNodeId },
  } = foundation
  const {
    derived: { activeRunsLabel },
    mutationsDisabled,
    nodeCapacityAvailable,
    workflow,
  } = runtimeModel
  const navigation = useContext(PluginNavigation)
  useEffect(()=>{
    const target = navigation?.focus
    if (!navigation || !target || target.boardId !== itemId) return
    const source = workflow.nodes.find(node => node.id === target.nodeId)
    if (!source) return
    const frame = requestAnimationFrame(()=>{
      foundation.selectCanvasNodes([target.nodeId],target.nodeId)
      if (source.type === 'photocraft_source') {
        // The loading placeholder is shorter than the loaded image and can push the editor button offscreen.
        const bounds = { ...source.position, ...defaultCanvasNodeSize(source) }
        void foundation.reactFlow.fitBounds(bounds, { padding: 0.24, duration: 150 })
      } else void foundation.reactFlow.fitView({nodes:[{id:target.nodeId}],duration:150})
      navigation.clearFocus()
    })
    return ()=>cancelAnimationFrame(frame)
  },[navigation?.focus,itemId,workflow.id,workflow.revision])
  const { audioGenerationActions, disabledReasonFor, nodeActions } = runActions
  const {
    arrangeCanvasNodes,
    deleteSelectedCanvasNodes,
    emptyAssetsLabel,
    flowStageProps,
    groupFrames,
    libraryCounts,
    persistenceLabel,
    refreshCanvasAssets,
    refreshTextLibraryItems,
    reloadCanvas,
    setSelectedNodesGrouped,
    visibleLibraryItems,
  } = presentation
  const t = getCopy(language).canvas
  const videoNodeCardActions = useCanvasVideoNodeCardActions({
    getRetryDisabledReason: runActions.retryDisabledReasonFor,
    nodeRunActions: presentation.nodeRunActions,
    onError,
  })
  const onTextDocumentAction = useCanvasTextDocumentAction({
    api,
    language,
    onError,
    onToast,
    refreshTextLibraryItems,
  })
  const adoptAuthoritativeWorkflow = useCanvasAuthoritativeWorkflowAdoption({
    read: () => historyRef.current,
    reconcile: reconcileNodeController,
    replace: replaceHistory,
    synchronize: runtimeModel.synchronizeAuthoritativeWorkflow,
  })
  const openVideoPromptMaterialLibrary = useCanvasVideoPromptMaterialLibrary({
    openDrawer: setAssetDrawerVisibility,
    resetFilter: setAssetFilter,
    resetSearch: setAssetSearch,
    setTarget: setAssetBindingTarget,
  })
  const openAudioPromptMaterialLibrary = useCanvasAudioPromptMaterialLibrary({
    openDrawer: setAssetDrawerVisibility,
    resetFilter: setAssetFilter,
    resetSearch: setAssetSearch,
    setTarget: setAssetBindingTarget,
  })
  const addLocalMediaRecipe = useCallback((nodeId: string, recipe: LocalMediaRecipe) => {
    if (mutationsDisabled) return false
    const current = historyRef.current.present
    const source = current.nodes.find(node => node.id === nodeId)
    if (source?.type !== 'edit_sequence' && source?.type !== 'video_asset' && source?.type !== 'image_asset') return false
    const offset = current.edges.filter(edge => edge.targetHandle === 'localMedia' && edge.sourceNodeId === source.id).length * 104
    const node: WorkflowLocalMediaRecipeNode = {
      id: `draft-recipe-${crypto.randomUUID()}`, type: 'local_media_recipe',
      position: { x: source.position.x + 360, y: source.position.y + offset },
      data: { name: localMediaRecipeName(recipe, language), recipe },
    }
    const edge: WorkflowEdge = { id: `draft-edge-${crypto.randomUUID()}`, sourceNodeId: nodeId, targetNodeId: node.id,
      sourceHandle: source.type === 'edit_sequence' ? 'sequence' : source.type === 'video_asset' ? 'video' : 'image', targetHandle: 'localMedia', order: 0 }
    const operations: CanvasOperation[] = [{ type: 'add_nodes', nodes: [node] }, { type: 'connect_edges', edges: [edge] }]
    try { return documentView.commitDocument(reduceCanvasOperations(current, operations).workflow, operations) }
    catch { return false }
  }, [documentView, historyRef, language, mutationsDisabled])
  const updateLocalMediaRecipe = useCallback((nodeId: string, revision: number, recipe: LocalMediaRecipe) => {
    const current = historyRef.current.present
    const node = current.nodes.find(candidate => candidate.id === nodeId)
    if (mutationsDisabled || current.revision !== revision || node?.type !== 'local_media_recipe' || node.data.recipe.kind !== recipe.kind) return false
    if (JSON.stringify(node.data.recipe) === JSON.stringify(recipe)) return true
    const nodes = [{ ...node, data: { ...node.data, recipe } }]
    const operations: CanvasOperation[] = [{ type: 'replace_nodes', nodes }]
    try { return documentView.commitDocument(reduceCanvasOperations(current, operations).workflow, operations) }
    catch { return false }
  }, [documentView, historyRef, mutationsDisabled])
  const { autosave, prepareAssistantSelection, readAssistantSelectionEpoch } = foundation.persistenceActions
  const { selectedNodeIdRef } = foundation.selection
  const scopeKey = selectionScopeKey(assistantSelectionScope, workflow.id)
  const scopeStamp = useRef({ key: scopeKey, epoch: 0 })
  const selectionEpoch = useRef(0)
  const attachBusy = useRef(false)
  const [attachingSelection, setAttachingSelection] = useState(false)
  useLayoutEffect(() => {
    if (scopeStamp.current.key !== scopeKey) {
      scopeStamp.current = { key: scopeKey, epoch: scopeStamp.current.epoch + 1 }
    }
  }, [scopeKey])
  const selectedNodeIds = useRef<readonly string[]>([])
  useLayoutEffect(() => {
    const selected = assistantSelectionScope ? (flowStageProps.nodes ?? []).filter(node => node.selected).map(node => node.id) : []
    if (!sameCanvasSelectionIds(selectedNodeIds.current, selected)) {
      selectedNodeIds.current = selected
      selectionEpoch.current++
    }
  }, [assistantSelectionScope, flowStageProps.nodes])

  const validateAssistantSelection = useCallback(async (references: readonly CreativeInputReference[]) => {
    const own = references.filter(reference => reference.kind === 'canvas_selection' && reference.workItemId === itemId && reference.workflowId === workflow.id)
    if (own.length === 0) return
    if (!assistantSelectionScope || scopeStamp.current.key !== scopeKey) throw new Error('canvas_selection_changed')
    const stamp = scopeStamp.current
    const selected = selectionEpoch.current
    const saved = await prepareAssistantSelection()
    if (!foundation.mountedRef.current || stamp !== scopeStamp.current || selected !== selectionEpoch.current || saved.editEpoch !== readAssistantSelectionEpoch() ||
      autosave.getSnapshot().acknowledgedRevision !== saved.workflow.revision) {
      throw new Error('canvas_selection_changed')
    }
    for (const reference of own) {
      if (reference.kind === 'canvas_selection') assertCanvasSelectionRevision(reference, assistantSelectionScope, saved.workflow)
    }
  }, [assistantSelectionScope, autosave, foundation.mountedRef, itemId, prepareAssistantSelection, readAssistantSelectionEpoch, scopeKey, workflow.id])

  useEffect(() => {
    if (!onAssistantSelectionBarrierChange) return
    onAssistantSelectionBarrierChange(validateAssistantSelection)
    return () => onAssistantSelectionBarrierChange(undefined)
  }, [onAssistantSelectionBarrierChange, validateAssistantSelection])

  const attachAssistantSelectionBatch = async (intents: readonly CanvasSelectionIntent[], expectedSelection?: readonly string[]): Promise<boolean> => {
    if (attachBusy.current || !assistantSelectionScope || !onAttachAssistantSelection || !intents.length ||
      intents.length > CANVAS_SELECTION_BATCH_LIMIT || (intents.length > 1 && !onAttachAssistantSelections)) return false
    const stamp = scopeStamp.current
    const selectionAtStart = selectionEpoch.current
    if (stamp.key !== scopeKey || intents.some(intent => intent.canContinue?.(intent.nodeId) === false)) return false
    attachBusy.current = true
    setAttachingSelection(true)
    try {
      for (const intent of intents) await intent.commitEditor?.()
      if (!foundation.mountedRef.current || stamp !== scopeStamp.current) throw new Error('canvas_selection_changed')
      const saved = await prepareAssistantSelection()
      const resolved = intents.map(intent => ({ intent, node: resolveAcknowledgedSelectionNode(saved.workflow, intent.nodeId, saved.assignments) }))
      const confirmedIds = resolved.flatMap(({ node }) => node ? [node.id] : [])
      const isCurrent = () => foundation.mountedRef.current && stamp === scopeStamp.current &&
        saved.editEpoch === readAssistantSelectionEpoch() &&
        autosave.getSnapshot().acknowledgedRevision === saved.workflow.revision &&
        (!expectedSelection || selectionEpoch.current === selectionAtStart && sameCanvasSelectionIds(selectedNodeIds.current, expectedSelection) ||
          !sameCanvasSelectionIds(expectedSelection, confirmedIds) && sameCanvasSelectionIds(selectedNodeIds.current, confirmedIds)) &&
        resolved.every(({ intent, node }) => !!node && intent.canContinue?.(node.id) !== false)
      if (!isCurrent() || new Set(confirmedIds).size !== intents.length) throw new Error('canvas_selection_changed')
      const references: CreativeInputReference[] = []
      for (const { intent, node } of resolved) {
        if (!node || !isCurrent()) throw new Error('canvas_selection_changed')
        const response = await api.creative({
          type: 'inputReferencePreview', projectId: assistantSelectionScope.projectId, sessionId: assistantSelectionScope.sessionId,
          reference: {
            kind: 'canvas_selection', schemaVersion: 1, id: '', ...assistantSelectionScope,
            workflowId: saved.workflow.id, nodeId: node.id, sourceGraphRevision: saved.workflow.revision, target: intent.target,
          },
        }).catch(() => { throw new Error('canvas_selection_changed') })
        const preview = response.result as CreativeInputReferencePreview | undefined
        if (!isCurrent() || preview?.state !== 'available' || preview.reference.kind !== 'canvas_selection' || !preview.reference.id)
          throw new Error('canvas_selection_changed')
        assertCanvasSelectionRevision(preview.reference, assistantSelectionScope, saved.workflow)
        if (preview.reference.nodeId !== node.id || JSON.stringify(preview.reference.target) !== JSON.stringify(intent.target))
          throw new Error('canvas_selection_changed')
        references.push(preview.reference)
      }
      if (!isCurrent()) throw new Error('canvas_selection_changed')
      if (references.length > 1) return onAttachAssistantSelections?.(references) ?? false
      return references[0] ? onAttachAssistantSelection(references[0]) : false
    } catch (error) {
      if (foundation.mountedRef.current && stamp === scopeStamp.current) {
        const changed = error instanceof Error && error.message === 'canvas_selection_changed'
        onError(language === 'zh'
          ? changed ? '选区、原件或会话已变化，请核对后重新附加。' : '画板保存尚未确认。草稿已保留，请核对或重试保存后再附加。'
          : changed ? 'The selection, original, or conversation changed. Review it and attach again.' : 'Canvas save is not confirmed. Your draft was kept; check or retry the save before attaching.')
      }
      return false
    } finally {
      attachBusy.current = false
      if (foundation.mountedRef.current) setAttachingSelection(false)
    }
  }
  const attachAssistantSelection = (intent: CanvasSelectionIntent) => attachAssistantSelectionBatch([intent])
  const rangeNode = selectedFlowNodeCount === 1 ? workflow.nodes.find(node => node.id === selectedNodeId &&
    (node.type === 'video_asset' || node.type === 'audio_asset')) : undefined
  const rangeAsset = rangeNode?.type === 'video_asset' || rangeNode?.type === 'audio_asset'
    ? assets.find(asset => asset.id === rangeNode.data.assetId && asset.assetUrl === rangeNode.data.assetUrl && asset.libraryKind === 'local' &&
      asset.sourceType === 'local_file' && asset.librarySelection?.origin !== 'cloud') : undefined
  const rangeDurationMs = Math.floor((rangeAsset?.videoInputMediaFacts?.durationSeconds ?? 0) * 1000)
  const rangeHash = rangeAsset?.contentHash
  const showMediaRange = !!rangeNode && !!rangeAsset && typeof rangeHash === 'string' && /^[a-f0-9]{64}$/u.test(rangeHash) &&
    rangeAsset.assetUrl === `hoodmagic-media://artifact/${rangeAsset.id}` && Number.isSafeInteger(rangeDurationMs) && rangeDurationMs > 0
  const showImageProfileError = Boolean(imageProfileLoadError) && hasCanvasImageGenerationNode(workflow)
  return (
    <CanvasAssistantSelectionContext.Provider value={assistantSelectionScope && onAttachAssistantSelection ? attachAssistantSelection : undefined}>
    <CanvasReferenceRemovalContext.Provider value={assetActions.removeCanvasReference}>
    <CanvasMediaWindowEntryProvider key={`media:${workflow.id}`} api={api} workflow={workflow} language={language}
      readWorkflow={() => historyRef.current.present} flushWorkflow={runtimeModel.flushCanvasWorkflow} onError={onError}>
    <ImportedCanvasResultsProvider key={workflow.id} api={api} workflow={workflow} language={language} reloadGeneration={reloadGeneration} reloadedSummaries={reloadImportedSummaries}
      readWorkflow={() => historyRef.current.present} flushWorkflow={runtimeModel.flushCanvasWorkflow} adoptWorkflow={adoptAuthoritativeWorkflow}
      trackDocumentOperation={foundation.trackDocumentOperation}>
    <CanvasTemplateTextProvider value={{ readWorkflow: () => historyRef.current.present, open: onOpenPromptTemplates }}>
    <CanvasWorkflowNodeActionsProvider
      value={{
        audio: createAudioWorkflowNodeActions(audioGenerationState, assetActions.updateAudio, {
          onCancel: audioGenerationActions.cancelNode,
          onRetry: audioGenerationActions.retryNode,
          onRecover: audioGenerationActions.recoverNode,
        }),
        workflow: { ...nodeActions, ...videoNodeCardActions, onTextDocumentAction, ...(onOpenTextInputSettings ? { onOpenTextInputSettings } : {}) },
      }}
    >
      <CanvasVideoEditorHost workflow={workflow} assets={assets} api={api} commitDocument={documentView.commitDocument}
        flushWorkflow={runtimeModel.flushCanvasWorkflow} readHistory={() => historyRef.current}
        {...(selectedNodeId ? { selectedNodeId } : {})}>
      <section
        aria-label={t.title}
        className="canvas-workbench"
        data-workspace-id={itemId}
        data-workflow-id={workflow.id}
        data-workflow-revision={workflow.revision}
        data-drawer-open={assetDrawerOpen ? 'true' : 'false'}
        data-panel-resizing={resizingPanel ?? 'false'}
        style={canvasPanelStyle}
      >
        <CanvasPluginSurface key={workflow.id} api={api} language={language} disabled={mutationsDisabled}
          read={()=>historyRef.current.present} commit={documentView.commitDocument} flush={runtimeModel.flushCanvasWorkflow} error={onError} notify={onToast}>
        <CanvasToolbar
          activeRunsLabel={activeRunsLabel}
          assistantAction={assistantAction}
          projectActions={<><CanvasPluginPicker/>{assistantSelectionScope && onAttachAssistantSelection && <button
            className="secondary-button"
            type="button"
            disabled={attachingSelection || selectedFlowNodeCount < 1 || selectedFlowNodeCount > CANVAS_SELECTION_BATCH_LIMIT ||
              (selectedFlowNodeCount > 1 && !onAttachAssistantSelections) || mutationsDisabled}
            onClick={() => {
              if (selectedFlowNodeCount > 1) {
                const ids = [...selectedNodeIds.current]
                if (ids.length !== selectedFlowNodeCount) return
                void attachAssistantSelectionBatch(ids.map(nodeId => ({ nodeId, target: { type: 'node' } })), ids)
                return
              }
              const nodeId = selectedNodeIdRef.current
              if (!nodeId) return
              const epoch = selectionEpoch.current
              void attachAssistantSelection({
                nodeId,
                target: { type: 'node' },
                canContinue: confirmedId => selectedNodeIdRef.current === confirmedId &&
                  (confirmedId !== nodeId || selectionEpoch.current === epoch),
              })
            }}
          >{attachingSelection ? (language === 'zh' ? '正在确认保存…' : 'Confirming save…') : selectedFlowNodeCount > 1
              ? (language === 'zh' ? `附加选中节点（${selectedFlowNodeCount}）` : `Attach selected nodes (${selectedFlowNodeCount})`)
              : (language === 'zh' ? '附加选中节点' : 'Attach selected node')}</button>}
          {assistantSelectionScope && onAttachAssistantSelection && showMediaRange && rangeNode && rangeHash ? <CanvasAssistantMediaRange
            key={JSON.stringify([rangeNode.id, rangeHash, rangeDurationMs])} language={language}
            disabled={attachingSelection || mutationsDisabled} durationMs={rangeDurationMs} sourceHash={rangeHash}
            mediaKind={rangeNode.type === 'video_asset' ? 'video' : 'audio'}
            attach={target => attachAssistantSelectionBatch([{ nodeId: rangeNode.id, target }], [rangeNode.id])}
          /> : null}<CanvasTemplateSaveButton key={`template:${workflow.id}`} api={api} language={language} workspaceItemId={itemId} title={workflow.name} graphRevision={workflow.revision} workflowId={workflow.id}
            captureSequenceSelection={() => {
              const ids = (flowStageProps.nodes ?? []).filter(node => node.selected).map(node => node.id)
              return resolveSequenceTemplateSelection(historyRef.current.present, ids)
            }} flushWorkflow={runtimeModel.flushCanvasWorkflow} retainCanvasDraft={foundation.persistenceActions.retainCanvasDraft} onTemplateResolved={foundation.persistenceActions.clearRetainedTemplateDraft} />
          <WorkflowInstanceControls key={`run:${itemId}:${workflow.id}`} api={api} itemId={itemId} title={workflow.name} language={language}
            disabled={mutationsDisabled} flushWorkflow={runtimeModel.flushCanvasWorkflow} />
          <ProjectTransferManager key={`project:${workflow.id}`} currentCanvas={{ workspaceItemId: itemId, workflowId: workflow.id, title: workflow.name, flushWorkflow: runtimeModel.flushCanvasWorkflow }} onImported={(result) => {
            if (result.workflow.id !== foundation.historyRef.current.present.id) return
            applyCanvasWorkflowDocumentEvent(result.workflow, { ...foundation.persistenceActions, historyRef: foundation.historyRef, languageRef: foundation.languageRef, onError, reconcileSelection: foundation.selection.reconcileSelection, replaceHistory: foundation.replaceHistory })
          }} api={api} language={language} onPublished={onProjectPublished ?? (async () => {})} onOpenCanvas={onOpenCanvas ?? (async () => { throw new Error('Canvas navigation unavailable') })} exportAction={<CanvasProjectExportButton key={workflow.id} api={api} language={language} workspaceItemId={itemId} flushWorkflow={runtimeModel.flushCanvasWorkflow} />} /></>}
          execute={graphActions.executeCanvasCommand}
          futureCount={history.future.length}
          labels={t}
          language={language}
          mutationsDisabled={mutationsDisabled}
          onReload={reloadCanvas}
          reloadPhase={reloadPhase}
          reloadDisabled={foundation.selectionInFlight || foundation.uploadingAssetNodeIds.size > 0 || foundation.detachingAssetNodeIds.size > 0}
          pastCount={history.past.length}
          persistenceLabel={persistenceLabel}
          persistenceStatus={persistence.status}
          saveFailure={{ ...(persistence.errorMessage ? { errorCode: persistence.errorMessage } : {}), retry: runtimeModel.flushCanvasWorkflow, ...(persistence.rejection?.nodeId || persistence.rejection?.edgeId ? { locate: () => {
            const current = historyRef.current.present
            const nodeId = current.edges.find(edge => edge.id === persistence.rejection?.edgeId)?.targetNodeId ?? persistence.rejection?.nodeId
            if (nodeId && current.nodes.some(node => node.id === nodeId)) {
              foundation.selectCanvasNodes([nodeId], nodeId)
              void foundation.reactFlow.fitView({ nodes: [{ id: nodeId }], duration: 150 })
            }
          } } : {}) }}
          {...(onOpenTaskHistory ? { onOpenTaskHistory } : {})}
        />
        <div className="canvas-notices">
        <CanvasSurfaceConflictBanner
          language={language}
          onReload={reloadCanvas}
          busy={reloadPhase === 'preparing' || reloadPhase === 'loading'}
          visible={persistence.status === 'conflict'}
        />
        <CanvasImageProfileErrorBanner message={imageProfileLoadError} visible={showImageProfileError} />
        <CanvasArchiveNotice workflow={workflow} language={language} onLocate={nodeId => {
          foundation.selectCanvasNodes([nodeId], nodeId)
          void foundation.reactFlow.fitView({ nodes: [{ id: nodeId }], duration: 150 })
        }} />
        </div>
        <PopoverBoundaryProvider boundaryRef={canvasElementRef}>
        <LocalMediaRecipeContext.Provider value={typeof api.getWorkflowForCanvasItem === 'function' && typeof api.startCanvasLocalMedia === 'function' &&
          typeof api.getCanvasLocalMedia === 'function' && typeof api.cancelCanvasLocalMedia === 'function'
          ? { api, workflow, itemId, language, disabled: mutationsDisabled || Boolean(assetActions.referencePickerIntent), updateRecipe: updateLocalMediaRecipe } : null}>
        <CanvasSequenceHost workspaceItemId={itemId} onSaveRecipe={addLocalMediaRecipe} workflow={workflow} history={history} foundation={foundation} documentView={documentView} mediaApi={api}
          disabled={mutationsDisabled || Boolean(assetActions.referencePickerIntent)}>
        <DirectorStageContext.Provider value={{
          api, workspaceItemId:itemId, disabled:mutationsDisabled,
          capture: async () => {
            const stamp = scopeStamp.current
            const saved = await prepareAssistantSelection()
            if (mutationsDisabled || !foundation.mountedRef.current || stamp!==scopeStamp.current ||
                saved.workflow.id!==workflow.id || saved.editEpoch!==readAssistantSelectionEpoch()) throw new Error('canvas_changed')
            return saved.workflow.revision
          },
          refresh: async (stageId, assetId) => {
            const fresh = await api.getWorkflowForCanvasItem(itemId)
            if (!foundation.mountedRef.current || fresh.id!==workflow.id || fresh.id!==historyRef.current.present.id) return
            applyCanvasWorkflowDocumentEvent(fresh, { ...foundation.persistenceActions, historyRef, languageRef: foundation.languageRef, onError, reconcileSelection: foundation.selection.reconcileSelection, replaceHistory: foundation.replaceHistory })
            // Offscreen assets are virtualized and have no DOM measurements yet.
            const stage = fresh.nodes.find(n => n.id === stageId)
            const asset = fresh.nodes.find(n => n.id === assetId)
            if (stage?.type !== 'director_stage' || (asset?.type !== 'image_asset' && asset?.type !== 'video_asset')) return
            const measured = foundation.reactFlow.getNode(stageId)?.measured
            const size = defaultCanvasNodeSize(asset)
            const x = Math.min(stage.position.x, asset.position.x)
            const y = Math.min(stage.position.y, asset.position.y)
            void foundation.reactFlow.fitBounds({ x, y,
              width: Math.max(stage.position.x + (measured?.width ?? 320), asset.position.x + size.width) - x,
              height: Math.max(stage.position.y + (measured?.height ?? 320), asset.position.y + size.height) - y,
            }, { padding: 0.22, duration: 220 })
          }
        }}>
        <CanvasFlowStage {...flowStageProps} {...(assetActions.referencePickerIntent ? { nodesDraggable: false, nodesConnectable: false, elementsSelectable: false, selectionOnDrag: false, onPaneClick: () => {}, onNodeClick: () => {} } : {})}>
          {!workflow.nodes.length && !assetDrawerOpen && !assetActions.referencePickerIntent && <CanvasStartActions
            key={workflow.id} language={language} api={api} disabled={mutationsDisabled || !nodeCapacityAvailable}
            onAdd={button => assetActions.showCanvasMenu({ kind: 'pane' }, assetActions.stageCenterClientPoint(), button)}
            onImport={() => graphActions.executeCanvasCommand({ type: 'open-assets', position: assetActions.centerPosition() })}
            onPublished={onProjectPublished} onOpenCanvas={onOpenCanvas}
          />}
          <CanvasNodePickingLayer actions={assetActions} stageRef={canvasElementRef} workflow={workflow} />
          <CanvasStageOverlays
            assetDrawer={
              assetDrawerOpen
                ? {
                    counts: libraryCounts,
                    drawerRef: assetDrawerRef,
                    emptyLabel: emptyAssetsLabel,
                    filter: assetFilter,
                    labels: t,
                    language,
                    mutationsDisabled,
                    nodeCapacityAvailable,
                    onAddAsset: assetActions.addAsset,
                    onAddText: assetActions.addTextLibraryItem,
                    onAddLibrary: assetActions.addLibraryItem,
                    libraryApi: api,
                    onClose: assetBindingTarget
                      ? assetActions.cancelAssetPicker
                      : () => setAssetDrawerVisibility(false),
                    onFilterChange: setAssetFilter,
                    onRefresh: refreshCanvasAssets,
                    onSearchChange: setAssetSearch,
                    refreshing: refreshingAssets,
                    queryError: assetQueryError,
                    resizeHandle: assetResizeHandle,
                    search: assetSearch,
                    items: visibleLibraryItems,
                    selectedAssetIds: workflow.nodes.flatMap(node =>
                      node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset'
                        ? [node.data.assetId]
                        : (node.type === 'image_generation' || node.type === 'video_generation' || node.type === 'audio_generation') && node.data.sourceAsset?.assetId
                          ? [node.data.sourceAsset.assetId] : []),
                    ...(assetBindingTarget
                      ? {
                          bindingMode: isVideoPromptMaterialLibraryTarget(assetBindingTarget)
                            ? 'video_prompt_material'
                            : isAudioPromptMaterialLibraryTarget(assetBindingTarget)
                              ? 'audio_prompt_material'
                            : 'source_asset',
                          ...(assetBindingTarget.kind === 'video_prompt_material' ||
                          assetBindingTarget.kind === 'audio_prompt_material'
                            ? {}
                            : { bindingMediaType: assetBindingTarget.mediaType }),
                        }
                      : {}),
                  }
                : undefined
            }
            contextMenu={
              menuState
                ? {
                    language,
                    mutationsDisabled,
                    isCommandDisabled: createCanvasMenuCommandDisabled(runtimeModel, disabledReasonFor),
                    onClose: assetActions.closeCanvasMenu,
                    onCommand: graphActions.executeCanvasCommand,
                    stageElement: canvasElementRef.current,
                    state: menuState,
                  }
                : undefined
            }
            groupFrames={groupFrames}
            multiSelection={
              multiSelectionToolbar
                ? {
                    disabled: mutationsDisabled,
                    language,
                    onArrange: arrangeCanvasNodes,
                    onClose: closeMultiSelectionToolbar,
                    onCopy: () => graphActions.executeCanvasCommand({ type: 'copy-selection' }),
                    onDelete: deleteSelectedCanvasNodes,
                    onGroup: () => setSelectedNodesGrouped(true),
                    onUngroup: () => setSelectedNodesGrouped(false),
                    groupColor: resolveWorkflowGroups(workflow).find(group => group.id === multiSelectionToolbar.selectionGroupId)?.color ?? 'neutral',
                    onGroupColorChange: color => { if (multiSelectionToolbar.selectionGroupId) groupColorActions.setGroupColor(multiSelectionToolbar.selectionGroupId, color) },
                    stageElement: canvasElementRef.current,
                    state: multiSelectionToolbar,
                  }
                : undefined
            }
            nodeComposer={
              nodeComposer
                ? {
                    activeComposer: nodeComposer,
                    api,
                    flushWorkflow: runtimeModel.flushCanvasWorkflow,
                    onError,
                    onAuthoritativeWorkflow: adoptAuthoritativeWorkflow,
                    onOpenMaterialLibrary: openVideoPromptMaterialLibrary,
                    onOpenAudioMaterialLibrary: openAudioPromptMaterialLibrary,
                    onClose: closeNodeComposer,
                    onTextLibraryChanged: refreshTextLibraryItems,
                    onToast,
                    stageRef: canvasElementRef,
                    workflow,
                  }
                : undefined
            }
            nodeTopTools={{
              activeComposerNodeId: nodeComposer?.nodeId,
              editingImageNodeId,
              onSaveRecipe: addLocalMediaRecipe,
              selectedNodeCount: selectedFlowNodeCount,
              selectedNodeId,
              selectionGestureActive,
              stageRef: canvasElementRef,
              workflow,
            }}
            portCreate={
              portCreateMenu && graphActions.portCreateOptions.length > 0
                ? {
                    language,
                    onClose: () => setPortCreateMenu(undefined),
                    onSelect: graphActions.createNodeFromPort,
                    options: graphActions.portCreateOptions,
                    disabledReasons: { ...graphActions.portCreateDisabledReasons, ...(workflow.nodes.some(
                      (node) => node.id === portCreateMenu.originNodeId && node.type === 'video_result' && node.data.source.kind === 'video_task',
                    ) ? {
                      video_editor: language === 'zh' ? '旧版视频结果暂未接入画布编辑，请先导入为视频素材' : 'Legacy video results are not integrated with Canvas editing. Import as a video asset first.',
                      video_extender: language === 'zh' ? '旧版视频结果暂未接入画布延长，请先导入为视频素材' : 'Legacy video results are not integrated with Canvas extension. Import as a video asset first.',
                    } : {}) },
                    stageElement: canvasElementRef.current,
                    state: portCreateMenu,
                  }
                : undefined
            }

          />
        </CanvasFlowStage>
        </DirectorStageContext.Provider>
        </CanvasSequenceHost>
        </LocalMediaRecipeContext.Provider>
        <CanvasSurfaceInspector
          controller={{ assetActions, documentView, foundation, graphActions, presentation, runActions, runtimeModel }}
        />
        </PopoverBoundaryProvider>
        </CanvasPluginSurface>
      </section>
      </CanvasVideoEditorHost>
    </CanvasWorkflowNodeActionsProvider>
    </CanvasTemplateTextProvider>
    </ImportedCanvasResultsProvider>
    </CanvasMediaWindowEntryProvider>
    </CanvasReferenceRemovalContext.Provider>
    </CanvasAssistantSelectionContext.Provider>
  )
}



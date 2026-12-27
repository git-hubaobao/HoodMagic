import { readFileSync } from 'node:fs'
import { createPrimaryWorkflow, type WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { ReactFlowProvider } from '@xyflow/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { canvasNodeTypes } from '../components/workflow/CanvasNodeTypes'
import { CanvasMotionContext, createCanvasMotion } from '../components/workflow/MovingNodePreview'
import { ImageResultWorkflowNode, WorkflowNodeActionsProvider } from '../components/workflow/WorkflowNodes'
import { hasSameWorkflowPersistedContent } from '../workflow/canvasModelInternals'

const foundationSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfaceFoundation.ts', import.meta.url),
  'utf8',
)
const assetActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfaceAssetActions.ts', import.meta.url),
  'utf8',
)
const runActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfaceRunActions.ts', import.meta.url),
  'utf8',
)
const graphExtensionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfaceGraphExtensions.ts', import.meta.url),
  'utf8',
)
const presentationSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfacePresentation.ts', import.meta.url),
  'utf8',
)
const reloadSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfaceReload.ts', import.meta.url),
  'utf8',
)
const surfaceViewSource = readFileSync(
  new URL('../features/canvas/components/CanvasSurfaceView.tsx', import.meta.url),
  'utf8',
)
const surfaceInspectorSource = readFileSync(
  new URL('../features/canvas/components/CanvasSurfaceInspector.tsx', import.meta.url),
  'utf8',
)
const workbenchRuntimeStateSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasWorkbenchRuntimeState.ts', import.meta.url),
  'utf8',
)
const workbenchRuntimeSynchronizationSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasWorkbenchRuntimeSynchronization.ts', import.meta.url),
  'utf8',
)
const workbenchDerivedStateSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasWorkbenchDerivedState.ts', import.meta.url),
  'utf8',
)
const flowStagePropsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasFlowStageProps.ts', import.meta.url),
  'utf8',
)
const inspectorSource = readFileSync(
  new URL('../features/canvas/components/CanvasWorkbenchInspector.tsx', import.meta.url),
  'utf8',
)
const commandDispatcherSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasCommandDispatcher.ts', import.meta.url),
  'utf8',
)
const queryClientSource = readFileSync(
  new URL('../features/canvas/application/CanvasQueryClient.ts', import.meta.url),
  'utf8',
)
const pendingDeliverySource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasPendingDelivery.ts', import.meta.url),
  'utf8',
)
const imageEditActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasImageEditActions.ts', import.meta.url),
  'utf8',
)
const generatorCreationSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasGeneratorCreationActions.ts', import.meta.url),
  'utf8',
)
const legacyImageEditEventsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasLegacyImageEditEvents.ts', import.meta.url),
  'utf8',
)
const nodeUpdateActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasNodeUpdateActions.ts', import.meta.url),
  'utf8',
)
const nodeActionsProjectionSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasWorkflowNodeActions.ts', import.meta.url),
  'utf8',
)
const runEligibilitySource = readFileSync(
  new URL('../features/canvas/hooks/canvasRunEligibility.ts', import.meta.url),
  'utf8',
)
const retryEligibilitySource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasRetryEligibility.ts', import.meta.url),
  'utf8',
)
const retryRunCommandSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasRetryRunCommand.ts', import.meta.url),
  'utf8',
)
const runCommandSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasRunCommand.ts', import.meta.url),
  'utf8',
)
const runSelectionActionSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasRunSelectionAction.ts', import.meta.url),
  'utf8',
)
const imageRunCommandSource = readFileSync(
  new URL('../features/canvas/hooks/canvasImageRunCommand.ts', import.meta.url),
  'utf8',
)
const maskedImageEditV2SubmissionSource = readFileSync(
  new URL('../features/canvas/hooks/canvasMaskedImageEditV2Submission.ts', import.meta.url),
  'utf8',
)
const modelOptionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasModelOptions.ts', import.meta.url),
  'utf8',
)
const viewportStateSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasViewportState.ts', import.meta.url),
  'utf8',
)
const panelWidthStateSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasPanelWidths.ts', import.meta.url),
  'utf8',
)
const canvasModelInternalsSource = readFileSync(new URL('../workflow/canvasModelInternals.ts', import.meta.url), 'utf8')
const reconciliationSource = readFileSync(
  new URL('../workflow/workflowServerReconciliation.ts', import.meta.url),
  'utf8',
)
const runtimeSource = readFileSync(new URL('../workflow/canvasWorkflowRuntime.ts', import.meta.url), 'utf8')
const canvasVideoDefaultsSource = readFileSync(
  new URL('../features/canvas/CanvasVideoDefaults.ts', import.meta.url),
  'utf8',
)
const canvasCss = readFileSync(new URL('../canvas.css', import.meta.url), 'utf8')
const workflowNodesSource = readFileSync(new URL('../components/workflow/WorkflowNodes.tsx', import.meta.url), 'utf8')

describe('CanvasWorkbench image MVP wiring', () => {
  it('keeps viewport persistence in local view state without changing graph revision', () => {
    const moveStart = viewportStateSource.indexOf('const handleMoveEnd = useCallback(')
    const moveEnd = viewportStateSource.indexOf('return { ensureCompactSelectionVisible, handleMoveEnd }', moveStart)
    const moveHandler = viewportStateSource.slice(moveStart, moveEnd)

    expect(moveStart).toBeGreaterThan(-1)
    expect(moveEnd).toBeGreaterThan(moveStart)
    expect(moveHandler).toContain('writeCanvasViewState({')
    expect(moveHandler).not.toContain('commitHistory(')
    expect(moveHandler).not.toContain('scheduleAutosave(')
    expect(foundationSource).toContain('readCanvasViewState(initialWorkflow.id, initialWorkflow.viewport)')
    expect(presentationSource).toContain('initialViewport: initialCanvasViewState.viewport')
    expect(flowStagePropsSource).toContain('defaultViewport: initialViewport')
    const commitStart = reloadSource.indexOf('commit: (')
    const commitEnd = reloadSource.indexOf('succeeded:', commitStart)
    expect(commitStart).toBeGreaterThanOrEqual(0)
    expect(commitEnd).toBeGreaterThan(commitStart)
    const reloadCommit = reloadSource.slice(commitStart, commitEnd)
    expect(reloadCommit).toContain('const viewport = getViewport()')
    expect(reloadCommit).toContain('canvasViewStateRef.current = { ...canvasViewStateRef.current, viewport }')
    expect(reloadCommit).not.toContain('readCanvasViewState(')
    expect(reloadCommit).not.toContain('setViewport(')
    expect(reloadCommit).not.toContain('commitHistory(')
    expect(reloadCommit).not.toContain('scheduleAutosave(')
  })

  it('persists panel widths locally with debounce and excludes legacy viewport from graph save semantics', () => {
    expect(foundationSource).toContain('useCanvasPanelWidths({')
    expect(surfaceViewSource).toContain('style={canvasPanelStyle}')
    expect(surfaceViewSource).toContain('resizeHandle: assetResizeHandle')
    expect(surfaceInspectorSource).toContain('canvas-node-details-backdrop')
    expect(surfaceInspectorSource).toContain('canvas-node-details-dialog')
    expect(surfaceInspectorSource).toContain('showConfiguration={false}')
    expect(surfaceInspectorSource).not.toContain('inspectorResizeHandle')
    expect(panelWidthStateSource).toContain('window.setTimeout(flushPersistence, PANEL_WIDTH_PERSIST_DELAY_MS)')
    expect(panelWidthStateSource).toContain('writeCanvasViewState({')
    expect(panelWidthStateSource).not.toContain('scheduleAutosave')
    expect(panelWidthStateSource).not.toContain('commitHistory')
    expect(canvasModelInternalsSource).toContain("export { hasSameWorkflowPersistedContent } from '@hoodmagic/video-core'")
    const original = createPrimaryWorkflow('viewport-separation', '2026-10-06T00:00:00.000Z')
    const moved = { ...original, viewport: { x: 200, y: -300, zoom: 1.5 } }
    expect(hasSameWorkflowPersistedContent(original, moved)).toBe(true)
    expect(hasSameWorkflowPersistedContent(original, moved, { includeViewport: true })).toBe(false)
    expect(hasSameWorkflowPersistedContent(original, { ...moved, name: 'Changed graph intent' })).toBe(false)
    expect(reconciliationSource).toMatch(/viewport:\s*_viewport,/u)
  })

  it('keeps the registered image editor available for selection and after an overview gesture', () => {
    expect(canvasNodeTypes.image_result).toBe(ImageResultWorkflowNode)
    const ImageNode = canvasNodeTypes.image_generation
    const node: WorkflowImageGenerationNode = {
      id: 'image', type: 'image_generation', position: { x: 0, y: 0 },
      data: {
        label: 'Image', prompt: 'Draft portrait', providerProfileId: 'provider', modelConfigId: 'model',
        size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1,
      },
    }
    const motion = createCanvasMotion()
    const renderImage = (selected: boolean) => renderToStaticMarkup(
      <ReactFlowProvider>
        <WorkflowNodeActionsProvider value={{
          language: 'en', mutationsDisabled: false,
          workflow: { ...createPrimaryWorkflow('image-registration'), nodes: [node], edges: [] },
          runsByNodeId: new Map(), runningNodeIds: new Set(), modifiedNodeIds: new Set(),
          getMentionCandidates: () => [], hasMentionConsumers: () => false,
          onPromptChange: () => undefined, onPromptMentionSelect: () => false,
          getRunDisabledReason: () => undefined, onRunNode: () => undefined,
        }}>
          <CanvasMotionContext.Provider value={motion}>
            <ImageNode id={node.id} type="image_generation" data={node.data} selected={selected}
              width={256} height={256} positionAbsoluteX={0} positionAbsoluteY={0}
              dragging={false} zIndex={0} draggable selectable deletable isConnectable />
          </CanvasMotionContext.Provider>
        </WorkflowNodeActionsProvider>
      </ReactFlowProvider>,
    )

    motion.moving(0.4)
    const preview = renderImage(false)
    expect(preview).toContain('workflow-motion-preview')
    expect(preview).toContain('Draft portrait')
    expect(renderImage(true)).toContain('workflow-node-image-generator')
    motion.settle()
    const settled = renderImage(false)
    expect(settled).toContain('workflow-node-image-generator')
    expect(settled).toContain('workflow-node-keyboard-activation')
  })

  it('projects V5 runtime image profiles and keeps image previews non-draggable', () => {
    expect(workbenchRuntimeStateSource).toContain('projectReadyRuntimeImageProfiles(providerRuntimeCatalog)')
    expect(workbenchRuntimeStateSource).toContain('setImageProfileLoadError')
    expect(surfaceViewSource).toContain('CanvasImageProfileErrorBanner')
    expect(canvasCss).toContain('.workflow-generator-preview img')
    expect(canvasCss).toMatch(
      /\.workflow-node-unified \.workflow-generator-preview img\s*\{[^}]*pointer-events:\s*none;[^}]*-webkit-user-drag:\s*none;/u,
    )
    expect(canvasCss).toContain('.workflow-result-preview img')
    expect(canvasCss).toContain('.workflow-result-media')
    expect(canvasCss).toContain('.workflow-version-card')
    expect(canvasCss).toContain('.canvas-image-profile-error')
  })

  it('creates image generation nodes through the reviewed Canvas command and model helper', () => {
    expect(commandDispatcherSource).toContain("case 'create-image'")
    expect(generatorCreationSource).toContain('addImageGenerationNode(')
    expect(commandDispatcherSource).toContain('addImage(command.position)')
  })

  it('reserves every historical run node identity for image and video creation paths', () => {
    expect(workbenchDerivedStateSource).toContain('const historicalRunNodeIds = useMemo(')
    expect(generatorCreationSource.match(/historicalRunNodeIds,/gu)?.length ?? 0).toBeGreaterThanOrEqual(2)
    expect(assetActionsSource).toContain('historicalRunNodeIds,')
  })

  it('flushes and starts image Runs through the unified Canvas identity contract', () => {
    expect(retryEligibilitySource).toContain('findReadyRuntimeImageModel(')
    expect(runCommandSource).toContain('const acknowledged = await autosave.flush(')
    expect(runCommandSource).toContain('workflow: acknowledged')
    expect(runCommandSource).toContain('api.preflightCanvasNodeGeneration(identity)')
    expect(imageRunCommandSource).toContain('api.startCanvasNodeGeneration({')
    expect(imageRunCommandSource).toContain('expectedWorkflowRevision: workflow.revision')
    expect(imageRunCommandSource).not.toContain('api.startImageGeneration(')
    expect(runEligibilitySource).toContain('runs.some((run) => !terminalStatuses.has(run.status))')
  })

  it('keeps image run failures out of the video workflow error boundary', () => {
    expect(runCommandSource).toContain("requestedNode?.type === 'image_generation'")
    expect(runCommandSource).toMatch(/runMediaKind === 'image'\s*\?\s*'image\.submit'\s*:\s*'workflow\.run'/u)
  })

  it('projects image runtime state while routing every Canvas image run through the unified start', () => {
    expect(workbenchRuntimeSynchronizationSource).toContain('queryClient.loadRuntime(')
    expect(queryClientSource).toContain('this.api.getImageGenerationNodeView(')
    expect(workbenchRuntimeStateSource).toContain('useCanvasWorkflowRuntimeViews({')
    expect(workbenchRuntimeSynchronizationSource).toContain(
      'projectLoadedImageViews(imageNodeIds, outcome.value.imageViews)',
    )
    expect(runtimeSource).toContain('projectImageGenerationView(runtimeState, nodeId, current.get(nodeId))')
    expect(runEligibilitySource).toContain('context.imageGenerationViews')
    expect(runEligibilitySource).toContain('hasActiveRun(views.get(nodeId)?.runs ?? [])')
    expect(imageRunCommandSource).toContain('api.startCanvasNodeGeneration({')
    expect(imageRunCommandSource).not.toContain('api.startImageGeneration(')
    expect(imageRunCommandSource).not.toContain('submitCanvasLegacyRun(')
  })

  it('exposes V2 image preview, lifecycle, selection, and Inspector history actions', () => {
    expect(runActionsSource).toContain('imageGenerationViews,')
    expect(nodeActionsProjectionSource).toContain('onCancelImageGeneration: cancelImageGeneration')
    expect(nodeActionsProjectionSource).toContain('onRetryImageGeneration: retryImageGeneration')
    expect(nodeActionsProjectionSource).toContain('onPinImageArtifact: pinImageGenerationArtifact')
    expect(nodeActionsProjectionSource).toContain('onResumeImageAutoSelection: resumeImageAutoSelection')
    expect(inspectorSource).toContain('imageGeneration: {')
    expect(workflowNodesSource).toContain('resolveGenerationImageArtifactPreview(imageView?.activeArtifact)')
    expect(workflowNodesSource).toContain('selectableArtifacts.length > 1')
  })

  it('selects image output atomically and exposes image state through inline node actions', () => {
    expect(runSelectionActionSource).toContain('outputId,')
    expect(runSelectionActionSource).toContain('selectImageNodeRunOutput(')
    expect(runActionsSource).toContain('imageArtifacts,')
    expect(nodeActionsProjectionSource).toContain('onUpdateImage: updateImage')
  })

  it('persists masked edit invocation identities before the unified Canvas start while preserving the rollback adapter', () => {
    const editStart = imageEditActionsSource.indexOf('const submitImageMaskEdit = useCallback(')
    const editEnd = imageEditActionsSource.indexOf('useCanvasLegacyImageEditEvents(', editStart)
    const editSource = imageEditActionsSource.slice(editStart, editEnd)

    expect(editStart).toBeGreaterThan(-1)
    expect(editEnd).toBeGreaterThan(editStart)
    expect(editSource).toContain('if (!imageView) throw new Error(copy.maskedEditFailed)')
    expect(editSource).toContain('imageView.runtimeV2Enabled === true')
    expect(editSource).toContain('submitCanvasMaskedImageEditV2({')
    const v2Source = maskedImageEditV2SubmissionSource
    expect(v2Source).toContain("source.kind === 'binding'")
    expect(v2Source).toContain("api.persistImageGenerationInput({ kind: 'asset', assetId: source.assetId })")
    expect(v2Source).toContain("kind: 'bytes'")
    expect(v2Source).toContain("expectedMimeType: 'image/png'")
    expect(v2Source).toContain("canvasInvocationInput(imageBinding, 'image', 0)")
    expect(v2Source).toContain("canvasInvocationInput(maskBinding, 'mask', 1)")
    expect(v2Source).toContain("functionMode: 'image_editor'")
    expect(v2Source).toContain('count: 1')
    expect(v2Source).toContain('replaceCanvasNodeBatch(current, next, [nodeId])')
    expect(v2Source).toContain('await flushCanvasWorkflow()')
    expect(v2Source).toContain('api.preflightCanvasNodeGeneration(identity)')
    expect(v2Source).toContain('api.startCanvasNodeGeneration({')
    expect(v2Source).not.toContain('api.startImageGeneration(')
    expect(v2Source).not.toContain("mode: { type: 'edit'")
    expect(v2Source).toContain('const submittedParameters = submission.parameters')
    expect(v2Source).toContain('providerProfileId: submittedParameters.providerProfileId')
    expect(v2Source).toContain('modelConfigId: submittedParameters.modelConfigId')
    expect(v2Source).toContain('quality: submittedParameters.quality')
    expect(v2Source).toContain('outputFormat: submittedParameters.outputFormat')
    expect(editSource).toContain("sourceBinding.maskSource.kind === 'local_asset'")
    expect(editSource).toContain('{ sourceAssetId: sourceBinding.maskSource.assetId }')
    expect(editSource).toContain('legacyArtifactId')
    expect(editSource).toContain('model?.capabilities.maskedEdit !== true')
    expect(editSource).toContain('await new Promise<void>((resolve, reject)')
    expect(editSource).toContain('pendingMaskedEditTasksRef.current.set(task.id')
    expect(editSource).toContain('setEditingImageNodeId(undefined)')
    expect(editSource).not.toContain('maskedEditTaskCreated')
    expect(editSource).not.toContain('sourceTask.request')
  })

  it('waits for the edits endpoint result before closing the editor and removes the transient task', () => {
    const eventStart = legacyImageEditEventsSource.indexOf('useEffect(')
    const eventSource = legacyImageEditEventsSource.slice(eventStart)

    expect(eventStart).toBeGreaterThan(-1)
    expect(eventSource).toContain("event.type !== 'succeeded'")
    expect(eventSource).toMatch(/api\s*\.listImageArtifacts\(\{ taskId: event\.task\.id \}\)/u)
    expect(eventSource).toContain('await api.deleteImageTask(event.task.id)')
    expect(eventSource).toContain('setEditingImageNodeId(undefined)')
    expect(eventSource).toContain('pending.resolve()')
    expect(eventSource).toContain('pending.reject(new Error(copy.maskedEditFailed))')
  })

  it('recognizes a completed edit artifact as an artifact for a second edit', () => {
    expect(legacyImageEditEventsSource).toMatch(
      /sourceAsset:\s*\{[\s\S]*?assetId:\s*artifact\.id,[\s\S]*?assetUrl:\s*artifact\.fileUrl,[\s\S]*?previewUrl:\s*artifact\.fileUrl,/u,
    )
    expect(workflowNodesSource).toContain('(actions.imageArtifacts ?? []).find(')
    expect(workflowNodesSource).toContain('legacyImageArtifactEditSource(sourceArtifact)')
  })

  it('consumes one targeted Chat artifact delivery through the reviewed insertion helper', () => {
    expect(foundationSource).toContain('useCanvasCommandDelivery()')
    expect(graphExtensionsSource).toContain('useCanvasPendingDelivery({')
    expect(pendingDeliverySource).toContain('applyInsertImageArtifactCommand(')
    expect(pendingDeliverySource).toContain("status: 'applied'")
    expect(pendingDeliverySource).toContain("status: 'rejected'")
    // Persistence, retry and concurrent-edit recovery are exercised by
    // useCanvasPendingDelivery.test.ts against the real Main repository.
  })

  it('uses the V5 runtime catalog without a legacy image profile fallback', () => {
    expect(canvasVideoDefaultsSource).toContain("ratio: 'adaptive'")
    expect(canvasVideoDefaultsSource).toContain("resolution: '720p'")
    expect(workbenchRuntimeStateSource).toContain('setImageProfiles([...profiles])')
    expect(workbenchRuntimeStateSource).not.toContain('api.listImageProviderProfiles()')
    expect(workbenchRuntimeStateSource).not.toContain('mediaCatalog === undefined')
    expect(workbenchRuntimeStateSource).not.toContain('mediaCatalog !== undefined')
    expect(runActionsSource).not.toContain('providerRuntimeCatalog,')
    expect(modelOptionsSource).toContain('const imageModelOptions = useMemo')
    expect(modelOptionsSource).toContain('const videoModelOptions = useMemo')
    expect(modelOptionsSource).not.toContain('VideoProviderConfig')
    expect(modelOptionsSource).not.toContain('baseUrl')
    expect(modelOptionsSource).not.toContain('apiKey')
    expect(runActionsSource).toContain('imageModelOptions,')
    expect(runActionsSource).toContain('videoModelOptions,')
    expect(nodeUpdateActionsSource).toContain('normalizeVideoNodeParameters(option, merged)')
    expect(retryRunCommandSource).toContain('canvasRetryDisabledReason(')
    expect(retryRunCommandSource).toContain('providerRuntimeCatalog,')
    expect(retryRunCommandSource).not.toContain('videoProviderConfigs')
  })

  it('projects only enabled ready V5 models into every Canvas generator and leaves acceptance to Main', () => {
    for (const mediaKind of ['text', 'image', 'video']) {
      expect(modelOptionsSource).toContain(
        `flattenReadyRuntimeCatalogModels(providerRuntimeCatalog, '${mediaKind}', 'canvas')`,
      )
    }
    expect(runEligibilitySource).toContain('Renderer eligibility intentionally covers only local UI state.')
    expect(runEligibilitySource).toContain('preflight owns graph validity, version bindings, model capability, prompt,')
    expect(runEligibilitySource).toContain("if (context.persistence.status === 'conflict')")
    expect(runEligibilitySource).toContain("const textView = node?.type === 'text_generation' ? context.textGenerationViews.get(nodeId) : undefined")
    expect(runEligibilitySource).toMatch(
      /if \(node\?\.type === 'text_generation'\s+\? textNodeRunPresentation\(textView\?\.runs \?\? \[\], context\.runningNodeIds\.has\(nodeId\)\)\.active\s+: context\.runningNodeIds\.has\(nodeId\)\) return context\.copy\.submittingNode/u,
    )
    expect(runEligibilitySource).toContain("if (views && node?.type !== 'text_generation' && hasActiveRun(views.get(nodeId)?.runs ?? [])) return context.copy.submittingNode")
  })
})

import { ImageStreamingPreview } from '../image/ImageStreamingPreview'
import { WorkflowNodeName } from './WorkflowNodeName'
import type { WorkflowImageGenerationNode } from '@hoodmagic/video-core'
import { useImportedGenerationResult } from '../../features/projects/ImportedCanvasResultsContext'
import { ImportedHistoryControl } from '../../features/projects/ImportedResultControls'
import type { Node, NodeProps } from '@xyflow/react'
import { Brush, Image as ImageIcon } from 'lucide-react'
import { type JSX, useEffect, useState } from 'react'
import { canvasNodeDisplayLabel, formatMessage, getCopy } from '../../i18n'
import { imageFailureMessage } from '../../image/imageFailurePresentation'
import { resolveGenerationImageArtifactPreview } from './ImageGenerationRuntimeControls'
import { resolveImageEditorSourceBinding } from './imageEditorSourceBinding'
import { type CanvasMediaWindowEntry, useCanvasMediaWindowEntry } from '../../features/canvasMediaWindow/CanvasMediaWindowEntryContext'
import { canvasLinkedImageEditorEntry, canvasImageEditorPreview } from '../../features/canvasMediaWindow/canvasMediaWindowEntries'
import {
  ArtifactPreview,
  findWorkflowImageArtifact,
  isWorkflowNodeGenerationActive,
  reportWorkflowArtifactPreviewError,
  resolveCanvasMediaNodePresentation,
  resolveWorkflowImagePreview,
  useBatchedNodeInternals,
} from './nodeParts'
import { WorkflowNodeKeyboardActivator } from './WorkflowNodeKeyboardActivator'
import {
  CanvasMediaViewerPreview,
  GenerationVersionControl,

  UnifiedNodeHandles,
  UnifiedNodePreview,
  useWorkflowNodeActions,
  WorkflowNodeGenerationStatus,
} from './WorkflowNodeMediaControls'

export type ImageGenerationFlowNode = Node<WorkflowImageGenerationNode['data'], 'image_generation'>

export function ImageGenerationWorkflowNode({ id, data, selected }: NodeProps<ImageGenerationFlowNode>): JSX.Element {
  const actions = useWorkflowNodeActions(id)
  const nodeInternals = useBatchedNodeInternals()
  const nativeWindow = useCanvasMediaWindowEntry()
  const copy = getCopy(actions.language)
  const t = copy.canvas
  const displayLabel = canvasNodeDisplayLabel({ id, type: 'image_generation', data }, actions.language)
  const previewContext = {
    workflow: actions.workflow,
    runsByNodeId: actions.runsByNodeId,
    imageArtifacts: actions.imageArtifacts ?? [],
  }
  const imageView = actions.imageGenerationViews?.get(id)
  const hasV2Truth = Boolean(imageView && (imageView.runs.length > 0 || imageView.selection))
  const editing = data.functionMode === 'image_editor'
  const [entryError, setEntryError] = useState<string>()
  const legacyImageArtifact = hasV2Truth ? undefined : findWorkflowImageArtifact(previewContext, id)
  const imported = useImportedGenerationResult(id, Boolean(imageView?.selection?.artifactId || legacyImageArtifact))
  const sourceBinding = editing
    ? resolveImageEditorSourceBinding(
        {
          workflow: actions.workflow,
          imageArtifacts: actions.imageArtifacts ?? [],
          imageGenerationViews: actions.imageGenerationViews,
          runsByNodeId: actions.runsByNodeId,
        },
        id,
      )
    : undefined
  const nativePreviewLocator = hasV2Truth
    ? resolveGenerationImageArtifactPreview(imageView?.activeArtifact)
    : legacyImageArtifact
      ? resolveWorkflowImagePreview(previewContext, id)
      : editing
    ? canvasImageEditorPreview(
        { id, type: 'image_generation', data, position: { x: 0, y: 0 } },
        [...(actions.imageGenerationViews?.values() ?? [])].flatMap((view) => view.artifacts),
        sourceBinding?.ok ? sourceBinding.binding : undefined,
      )
    : resolveWorkflowImagePreview(previewContext, id)
  const previewLocator = imported.locator ?? nativePreviewLocator
  const editorEntry = editing ? canvasLinkedImageEditorEntry(
    actions.workflow,
    { id, type: 'image_generation', data, position: { x: 0, y: 0 } },
    sourceBinding?.ok ? sourceBinding.binding : undefined,
  ) : undefined
  const previewEntry: CanvasMediaWindowEntry | undefined = imported.active && imported.selection
    ? { nodeId: id, source: { kind: 'imported_result' as const, snapshotId: imported.selection.snapshotId, outputId: imported.selection.outputId } }
    : imageView?.activeArtifact
        ? { nodeId: id, source: { kind: 'generation_artifact' as const, runId: imageView.activeArtifact.runId, artifactId: imageView.activeArtifact.id } }
        : legacyImageArtifact
          ? { nodeId: id, source: { kind: 'image_artifact' as const, artifactId: legacyImageArtifact.id } }
          : editorEntry
  const legacyRunning = isWorkflowNodeGenerationActive(id, actions.runningNodeIds, actions.runsByNodeId)
  const activeImageRun = imageView?.runs.find(
    (run) => !['cancelled', 'failed', 'interrupted', 'submission_unknown', 'succeeded'].includes(run.status),
  )
  const previewRunId = activeImageRun?.id ?? actions.runsByNodeId.get(id)?.find(run => run.status === 'running' || run.status === 'queued')?.id
  const loading = legacyRunning || Boolean(activeImageRun)
  const latestImageRun = imageView?.runs[0]
  const failedImageError = latestImageRun?.status === 'failed' ? latestImageRun.error : undefined
  const mediaPresentation = resolveCanvasMediaNodePresentation({
    mediaType: 'image',
    locator: previewLocator,
    artifactMetadata: imported.active ? imported.preview : hasV2Truth ? imageView?.activeArtifact?.metadata : legacyImageArtifact,
    requestedRatio: data.size,
    hasAttemptedRun: hasV2Truth ? (imageView?.runs.length ?? 0) > 0 : (actions.runsByNodeId.get(id) ?? []).length > 0,
    hasSelectedOutput: imported.active || (hasV2Truth
      ? Boolean(imageView?.selection)
      : Boolean(data.selectedRunId && data.selectedOutputId)),
    loading,
    missing: imported.active ? imported.preview?.availability === 'missing' : imageView?.selection?.availability === 'missing',
  })
  const modified = actions.modifiedNodeIds.has(id)
  const maskCopy = getCopy(actions.language).generate.messageStream.mediaViewer.maskedEdit
  const mediaViewerCopy = getCopy(actions.language).generate.messageStream.mediaViewer
  const mediaGeometry = mediaPresentation.geometry
  useEffect(() => {
    if (mediaGeometry.width <= 0 || mediaGeometry.height <= 0) return
    nodeInternals.request(id)
    return () => nodeInternals.cancel(id)
  }, [id, mediaGeometry.height, mediaGeometry.width, nodeInternals])
  return (
    <article
      aria-label={formatMessage(t.imageNodeAria, { name: displayLabel })}
      className="workflow-node workflow-node-generator workflow-node-image-generator workflow-node-unified workflow-node-restored-card"
      data-canvas-node-interaction-region="content"
      data-function-mode={editing ? 'image_editor' : 'generate'}
      data-imported-result={imported.active ? 'true' : undefined}
      data-modified={modified ? 'true' : 'false'}
      data-selected={selected ? 'true' : 'false'}
      style={mediaPresentation.style}
      onClick={(event) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey) return
        event.stopPropagation()
        actions.onOpenNodeComposer?.(id, event.currentTarget)
      }}
      onKeyDown={(event) => {
        if (
          event.nativeEvent.isComposing ||
          event.target !== event.currentTarget ||
          (event.key !== 'Enter' && event.key !== 'F2')
        )
          return
        event.preventDefault()
        actions.onOpenNodeComposer?.(id, event.currentTarget, { focusPrimaryControl: true })
      }}
    >
      <WorkflowNodeKeyboardActivator
        label={formatMessage(t.imageNodeAria, { name: displayLabel })}
        onActivate={(opener) => { actions.onOpenNodeComposer?.(id, opener, { focusPrimaryControl: true }) }}
      />
      <UnifiedNodeHandles
        inputClassName="workflow-handle-prompt"
        inputHandleLabel={t.prompt}
        inputLabel={t.referenceInput}
        nodeId={id}
        outputClassName="workflow-handle-generator-output"
        outputHandleLabel={t.imageOutput}
        outputLabel={t.imageOutput}
      />
      <header className="workflow-node-header workflow-node-title">
        <ImageIcon aria-hidden="true" size={15} />
        <WorkflowNodeName nodeId={id} label={displayLabel} />
        <ImportedHistoryControl nodeId={id} active={imported.active} />
        {!imported.active ? <GenerationVersionControl
          artifacts={imageView?.artifacts ?? []}
          mediaKind="image"
          nodeId={id}
          runs={imageView?.runs ?? []}
        /> : null}
        {editing ? <span className="workflow-node-kind-label">{t.imageEditor}</span> : null}
      </header>
      <UnifiedNodePreview loading={loading} mediaType="Image" nodeId={id} variant="legacy">
        <CanvasMediaViewerPreview
          actionLabel={formatMessage(mediaViewerCopy.openImage, { index: 1 })}
          artifactId={imported.active ? undefined : imageView?.activeArtifact?.id}
          nodeId={previewEntry?.nodeId}
          source={previewEntry?.source}
          target={previewEntry?.target}
          label={t.imageGeneratorPreview}
          language={actions.language}
          locator={previewLocator}
          mediaType="image"
        >
          <ArtifactPreview
            label={t.imageGeneratorPreview}
            locator={previewLocator}
            mediaType="image"
            presentation="canvas"
            loading={loading}
            {...(mediaPresentation.previewState ? { canvasState: mediaPresentation.previewState } : {})}
            {...((imported.active ? imported.preview?.availability === 'missing' : imageView?.selection?.availability === 'missing') ? { state: 'missing' as const } : {})}
            onMediaError={(error) =>
              reportWorkflowArtifactPreviewError(
                actions.onArtifactPreviewError,
                id,
                imported.active ? undefined : imageView?.activeArtifact?.runId,
                error,
              )
            }
            unavailableLabel={actions.language === 'zh' ? '结果媒体不可用' : 'Result media unavailable'}
          />
          {editing ? (
            <button
              aria-label={maskCopy.open}
              className="nodrag workflow-image-editor-trigger"
              disabled={!editorEntry || !nativeWindow?.available || actions.mutationsDisabled}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (!editorEntry || !nativeWindow?.available) return
                setEntryError(undefined)
                void nativeWindow.open(editorEntry, 'edit').catch(() => setEntryError(actions.language === 'zh' ? '无法打开图片编辑。请确认原件仍可用后重试。' : 'Could not open image editing. Check the original, then retry.'))
              }}
              onDoubleClick={(event) => event.stopPropagation()}
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              title={sourceBinding?.ok ? maskCopy.open : t.maskedEditGeneratedOutputHint}
              type="button"
            >
              <Brush aria-hidden="true" size={16} />
            </button>
          ) : null}
        </CanvasMediaViewerPreview>
        {loading && previewRunId ? <ImageStreamingPreview selector={{ workflowId: actions.workflow.id, nodeId: id, runId: previewRunId }} chinese={actions.language === 'zh'} compact /> : null}
        <WorkflowNodeGenerationStatus
          active={legacyRunning || Boolean(activeImageRun)}
          label={t.generating}
          placement={editing ? 'image-editor-corner' : 'center'}
          {...(activeImageRun?.progress ? { progress: activeImageRun.progress } : {})}
        />
      </UnifiedNodePreview>
      {editing && (entryError || !editorEntry || !nativeWindow?.available) ? (
        <p className="error-line" role="status">{entryError ?? (actions.language === 'zh' ? '编辑原件不可用。请重新连接一张可用图片。' : 'Editing source unavailable. Reconnect an available image.')}</p>
      ) : null}
      {failedImageError ? (
        <p className="error-line" role="alert">
          {imageFailureMessage(failedImageError, actions.language)}
        </p>
      ) : null}
    </article>
  )
}

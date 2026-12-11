import { WorkflowNodeName } from './WorkflowNodeName'
import { useCanvasVideoEditor } from '../../features/canvas/components/CanvasVideoEditorHost'
import { useImportedGenerationResult } from '../../features/projects/ImportedCanvasResultsContext'
import { ImportedHistoryControl } from '../../features/projects/ImportedResultControls'
import { composerInputsForNode, primaryVideoComposerInput } from '../../features/canvas/components/canvasNodeComposerInputs'
import type { WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { type Node, type NodeProps } from '@xyflow/react'
import { Brush, Film } from 'lucide-react'
import { type JSX, useEffect, useState } from 'react'
import { resolveCanvasArtifactAspectRatio } from '../../workflow/canvasNodeGeometry'
import { canvasNodeDisplayLabel, formatMessage, getCopy, rendererVideoFailureDetail } from '../../i18n'
import { resolveGenerationVideoArtifactPreview } from '../../workflow/videoGenerationState'
import {
  ArtifactPreview,
  isWorkflowNodeGenerationActive,
  reportWorkflowArtifactPreviewError,
  resolveCanvasMediaNodePresentation,
  resolveEditorSourcePreview,
  resolveWorkflowVideoPreview,
  selectVideoRunForPreview,
  useBatchedNodeInternals,
} from './nodeParts'
import { resolveVideoGenerationNodeRuntime } from './VideoGenerationNodeRuntime'
import { WorkflowNodeGenerationStatus } from './WorkflowNodeControls'
import { WorkflowNodeKeyboardActivator } from './WorkflowNodeKeyboardActivator'
import {
  CanvasMediaViewerPreview,
  GenerationVersionControl,
  UnifiedNodeHandles,
  UnifiedNodePreview,
} from './WorkflowNodeMediaControls'
import { useWorkflowNodeActions } from './workflowNodeActions'
import { canvasVideoEditorEntry } from '../../features/canvasMediaWindow/canvasMediaWindowEntries'
import type { CanvasMediaWindowEntry } from '../../features/canvasMediaWindow/CanvasMediaWindowEntryContext'

type VideoGenerationFlowNode = Node<WorkflowVideoGenerationNode['data'], 'video_generation'>

export const VideoGenerationWorkflowNode = ({
  id,
  data,
  selected,
}: NodeProps<VideoGenerationFlowNode>): JSX.Element => {
  const actions = useWorkflowNodeActions(id)
  const openAdvanced = useCanvasVideoEditor()
  const nodeInternals = useBatchedNodeInternals()
  const runs = actions.runsByNodeId.get(id) ?? []
  const videoView = actions.videoGenerationViews?.get(id)
  const runtime = resolveVideoGenerationNodeRuntime(runs, videoView)
  const { hasV2Truth } = runtime
  const generatedPreview = resolveWorkflowVideoPreview(actions.workflow, id, runs)
  const selectedVideoRun = selectVideoRunForPreview(actions.workflow, id, runs)
  const latestV2Run = videoView?.runs[0]
  const selectedVideoOutput = selectedVideoRun?.status === 'succeeded' ? selectedVideoRun.output : undefined
  const imported = useImportedGenerationResult(id, Boolean(videoView?.selection?.artifactId || (!hasV2Truth && selectedVideoOutput)))
  const legacyRunning =
    Boolean(runtime.activeLegacyRun) ||
    (isWorkflowNodeGenerationActive(id, actions.runningNodeIds, actions.runsByNodeId) && !runtime.retryableLegacyRun)
  const v2RunBlocksSubmission = Boolean(runtime.activeV2Run || runtime.retryableV2Run?.status === 'submission_unknown')
  const running = actions.runningNodeIds.has(id) || (hasV2Truth ? v2RunBlocksSubmission : legacyRunning)
  const modified = actions.modifiedNodeIds.has(id)
  const t = getCopy(actions.language).canvas
  const displayLabel = data.functionMode === 'video_extender' || data.generationMode === 'extend' ? (actions.language === 'zh' ? '视频延长' : 'Video extension') : canvasNodeDisplayLabel({ id, type: 'video_generation', data }, actions.language)
  const mediaViewerCopy = getCopy(actions.language).generate.messageStream.mediaViewer
  const editing = data.functionMode === 'video_editor'
  const extending = data.functionMode === 'video_extender' || data.generationMode === 'extend'
  const directEditorEntry = canvasVideoEditorEntry({ id, type: 'video_generation', position: { x: 0, y: 0 }, data })
  const primary = editing || extending
    ? primaryVideoComposerInput(composerInputsForNode(actions.workflow, id, actions.language, actions), {id,type:'video_generation',position:{x:0,y:0},data})
    : undefined
  const sourcePreview = primary?.previewUrl
  const v2PreviewLocator = resolveGenerationVideoArtifactPreview(videoView?.activeArtifact)
  const generatedPreviewLocator = hasV2Truth ? v2PreviewLocator : generatedPreview
  const resolvedPreviewLocator = resolveEditorSourcePreview(
    generatedPreviewLocator,
    sourcePreview,
  )
  const nativePreviewLocator =
    !hasV2Truth &&
    selectedVideoOutput?.availability === 'remote_expired' &&
    resolvedPreviewLocator.kind === 'unavailable'
      ? ({ kind: 'unavailable', reason: 'output_not_available' } as const)
      : resolvedPreviewLocator
  const previewLocator = imported.locator ?? nativePreviewLocator
  const showingSourcePreview = !imported.active && previewLocator.kind === 'url' &&
    generatedPreviewLocator.kind === 'unavailable' && Boolean(sourcePreview)
  const previewEntry: CanvasMediaWindowEntry | undefined = imported.active && imported.selection
    ? { nodeId: id, source: { kind: 'imported_result' as const, snapshotId: imported.selection.snapshotId, outputId: imported.selection.outputId } }
    : showingSourcePreview
      ? canvasVideoEditorEntry({ id, type: 'video_generation', position: { x: 0, y: 0 }, data })
      : videoView?.activeArtifact
        ? { nodeId: id, source: { kind: 'generation_artifact' as const, runId: videoView.activeArtifact.runId, artifactId: videoView.activeArtifact.id } }
        : selectedVideoRun?.taskId
          ? { nodeId: id, source: { kind: 'video_task' as const, taskId: selectedVideoRun.taskId } }
          : undefined
  const savingLocalCopy =
    !imported.active && !hasV2Truth &&
    selectedVideoRun?.status === 'succeeded' &&
    selectedVideoOutput?.availability === 'available' &&
    Boolean(selectedVideoOutput.videoUrl) &&
    !selectedVideoOutput.localFileUrl &&
    previewLocator.kind === 'url' &&
    previewLocator.source === 'remote'
  const missing = (imported.active ? imported.preview?.availability : hasV2Truth ? videoView?.selection?.availability : data.selection?.availability) === 'missing'
  const previewIdentity = JSON.stringify([
    actions.workflow.projectId,
    actions.workflow.id,
    id,
    previewEntry?.source,
    imported.selection?.snapshotId,
    imported.selection?.outputId,
    videoView?.activeArtifact?.runId,
    videoView?.activeArtifact?.id ?? selectedVideoRun?.id ?? 'source',
    previewLocator.kind === 'url' ? previewLocator.url : '',
  ])
  const [measured, setMeasured] = useState<Readonly<{ identity: string; width: number; height: number }>>()
  // Source dimensions apply only while that source is actually displayed, never to a generated result.
  const metadata = imported.active ? imported.preview : showingSourcePreview
    ? primary?.metadata
    : videoView?.activeArtifact?.metadata
  const displayMetadata = resolveCanvasArtifactAspectRatio(metadata) !== undefined
    ? metadata
    : measured?.identity === previewIdentity ? measured : undefined
  const mediaPresentation = resolveCanvasMediaNodePresentation({
    mediaType: 'video',
    locator: previewLocator,
    artifactMetadata: displayMetadata,
    requestedRatio: data.ratio,
    hasAttemptedRun: hasV2Truth ? (videoView?.runs.length ?? 0) > 0 : runs.length > 0,
    hasSelectedOutput: imported.active || (hasV2Truth ? Boolean(videoView?.selection) : Boolean(data.selection ?? data.selectedRunId)),
    loading: running,
    missing,
  })
  const mediaGeometry = mediaPresentation.geometry
  useEffect(() => {
    if (mediaGeometry.width <= 0 || mediaGeometry.height <= 0) return
    nodeInternals.request(id)
    return () => nodeInternals.cancel(id)
  }, [id, mediaGeometry.height, mediaGeometry.width, nodeInternals])
  return (
    <article
      aria-label={formatMessage(t.videoNodeAria, { name: displayLabel })}
      className="workflow-node workflow-node-generator workflow-node-video-generator workflow-node-unified workflow-node-restored-card"
      data-canvas-node-interaction-region="content"
      data-function-mode={extending ? 'video_extender' : editing ? 'video_editor' : 'generate'}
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
        label={formatMessage(t.videoNodeAria, { name: displayLabel })}
        onActivate={(opener) => actions.onOpenNodeComposer?.(id, opener, { focusPrimaryControl: true })}
      />
      <UnifiedNodeHandles
        inputClassName="workflow-handle-prompt"
        inputHandleLabel={t.prompt}
        inputLabel={t.referenceInput}
        nodeId={id}
        outputClassName="workflow-handle-generator-output"
        outputHandleLabel={t.videoOutput}
        outputLabel={t.videoOutput}
      />
      <header className="workflow-node-header workflow-node-title">
        <Film aria-hidden="true" size={15} />
        <WorkflowNodeName nodeId={id} label={data.labelMode === 'custom' ? data.label : editing
          ? data.generationMode === 'extend' ? actions.language === 'zh' ? '视频延长' : 'Video extend' : t.videoEditor
          : displayLabel} />
        <ImportedHistoryControl nodeId={id} active={imported.active} />
        {!imported.active ? <GenerationVersionControl
          artifacts={videoView?.artifacts ?? []}
          mediaKind="video"
          nodeId={id}
          runs={videoView?.runs ?? []}
        /> : null}
        {editing && !extending ? <span className="workflow-node-kind-label">{t.videoEditor}</span> : null}
      </header>
      <UnifiedNodePreview loading={running} mediaType="Video" nodeId={id} variant="legacy">
        <CanvasMediaViewerPreview
          actionLabel={mediaViewerCopy.openVideo}
          artifactId={imported.active ? undefined : videoView?.activeArtifact?.id}
          nodeId={previewEntry?.source.kind === 'asset' && extending ? id : previewEntry?.nodeId}
          projectId={actions.workflow.projectId}
          workflowId={actions.workflow.id}
          playbackIdentity={previewIdentity}
          source={previewEntry?.source}
          target={previewEntry?.target}
          previewEditAllowed={!extending}
          label={t.generatorPreview}
          language={actions.language}
          locator={previewLocator}
          mediaType="video"
        >
          <ArtifactPreview
            key={previewIdentity}
            onVideoDimensions={(dimensions) => setMeasured({ identity: previewIdentity, ...dimensions })}
            label={t.generatorPreview}
            language={actions.language}
            locator={previewLocator}
            {...(mediaPresentation.previewState ? { canvasState: mediaPresentation.previewState } : {})}
            {...(missing
              ? { state: 'missing' as const }
              : {})}
            onMediaError={(error) =>
              reportWorkflowArtifactPreviewError(
                actions.onArtifactPreviewError,
                id,
                imported.active ? undefined : videoView?.activeArtifact?.runId ?? selectedVideoRun?.id,
                error,
              )
            }
            reasonLabels={{
              no_output_locator: t.videoNoPlayableResult,
              output_not_available: t.videoRemoteExpired,
              unsupported_scheme: t.videoNoPlayableResult,
              invalid_locator: t.videoNoPlayableResult,
              media_load_failed: t.videoPreviewLoadFailed,
            }}
            mediaType="video"
            presentation="canvas"
            loading={running}
            unavailableLabel={
              actions.language === 'zh'
                ? '结果媒体不可用'
                : 'Result media unavailable'
            }
          />
        </CanvasMediaViewerPreview>
        {editing && !extending && !running ? (
          <button
            type="button"
            className="nodrag workflow-image-editor-trigger"
            aria-label={actions.language === 'zh' ? '高级编辑' : 'Advanced edit'}
            disabled={!directEditorEntry || !openAdvanced || actions.mutationsDisabled}
            onClick={(event) => {
              event.preventDefault()
              event.stopPropagation()
              openAdvanced?.(id)
            }}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <Brush aria-hidden="true" size={16} />
          </button>
        ) : null}
        {savingLocalCopy ? (
          <output className="nodrag workflow-node-generation-status" data-local-copy-status="saving">
            {t.videoSavingLocalCopy}
          </output>
        ) : null}
        <WorkflowNodeGenerationStatus
          active={running}
          label={t.generating}
          {...(runtime.activeV2Run?.progress ? { progress: runtime.activeV2Run.progress } : {})}
        />
        {hasV2Truth && latestV2Run?.error ? (
          <output className="nodrag workflow-node-generation-error" role="alert">
            {rendererVideoFailureDetail(latestV2Run.error, actions.language)}
          </output>
        ) : null}
      </UnifiedNodePreview>
    </article>
  )
}

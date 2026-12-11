import { WorkflowNodeName } from '../../components/workflow/WorkflowNodeName'
import type { WorkflowNode } from '@hoodmagic/video-core'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { History } from 'lucide-react'
import { type CSSProperties, useLayoutEffect, useState } from 'react'
import { ArtifactPreview, useBatchedNodeInternals } from '../../components/workflow/nodeParts'
import { useWorkflowNodeActions } from '../../components/workflow/workflowNodeActions'
import { ImportedHistoryControl } from './ImportedResultControls'
import { useImportedResultPreview } from './ImportedCanvasResultsContext'
import { projectCopy } from './projectUi'
import { LegacyChatResultConversionFeedback, LegacyChatResultConversionMenu } from '../canvasTransfer/LegacyChatResultConversionControls'
import { useLegacyChatResultConversion } from '../canvasTransfer/useLegacyChatResultConversion'
import { CanvasMediaViewerPreview } from '../../components/workflow/CanvasMediaViewerPreview'
import { resolveCanvasPreviewGeometry } from '../../workflow/canvasNodeGeometry'

type ImportedFlowNode = Node<Extract<WorkflowNode, { type: 'imported_result' }>['data'], 'imported_result'>
export function ImportedResultWorkflowNode({ id, data, selected }: NodeProps<ImportedFlowNode>) {
  const actions = useWorkflowNodeActions(id), c = projectCopy(actions.language)
  const state = useImportedResultPreview(data.reference)
  const conversion = useLegacyChatResultConversion(id, actions.mutationsDisabled)
  const internals = useBatchedNodeInternals()
  const preview = state.preview
  const locator = preview?.availability === 'available' && preview.mediaUrl ? { kind: 'url' as const, url: preview.mediaUrl, source: 'local' as const } : { kind: 'unavailable' as const, reason: 'output_not_available' as const }
  const mediaIdentity = JSON.stringify([data.reference.snapshotId, data.reference.outputId, data.mediaKind, locator.kind === 'url' ? locator.url : null])
  const [measured, setMeasured] = useState<{ identity: string; width: number; height: number }>()
  const geometry = data.mediaKind === 'image' || data.mediaKind === 'video'
    ? resolveCanvasPreviewGeometry({ mediaType: data.mediaKind, artifactMetadata: measured?.identity === mediaIdentity ? measured : preview })
    : undefined
  const rememberDimensions = ({ width, height }: Readonly<{ width: number; height: number }>) => {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return
    setMeasured(previous => previous?.identity === mediaIdentity && previous.width === width && previous.height === height
      ? previous : { identity: mediaIdentity, width, height })
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: Preview dimensions/loading and local feedback change layout and must remeasure React Flow handles.
  useLayoutEffect(() => { internals.request(id); return () => internals.cancel(id) }, [id, preview?.mediaKind, geometry?.width, geometry?.height, state.loading, conversion.current.status, conversion.current.error?.code, actions.language, internals])
  return <article className="workflow-node workflow-node-unified workflow-node-imported-result" data-canvas-node-interaction-region="content" data-selected={selected ? 'true' : 'false'} aria-label={`${c.importedResult}: ${data.name}`}
    style={geometry ? { '--canvas-media-node-width': `${geometry.width}px`, '--canvas-media-node-height': `${geometry.height}px` } as CSSProperties : undefined}>
    <header className="workflow-node-header workflow-node-title"><History size={15} aria-hidden="true" /><WorkflowNodeName nodeId={id} label={data.name} /><ImportedHistoryControl nodeId={id} active /><LegacyChatResultConversionMenu nodeId={id} disabled={actions.mutationsDisabled} /></header>
    <div className="workflow-imported-result-media unified-node-preview">
    {/* Anchor to the media, independently of retry/conversion feedback. Keep the port outside the clipped preview. */}
    {/* biome-ignore lint/correctness/useUniqueElementIds: React Flow handle IDs are stable port identifiers, not DOM-global IDs. */}
    <Handle className="workflow-handle workflow-handle-generator-output" id="reference-out" type="source" position={Position.Right} aria-label={data.mediaKind} tabIndex={-1} />
    <div className="workflow-imported-result-preview" onLoadCapture={event => {
      const image = event.target
      if (image instanceof HTMLImageElement && image.isConnected && locator.kind === 'url' && image.currentSrc === locator.url)
        rememberDimensions({ width: image.naturalWidth, height: image.naturalHeight })
    }}>
      {data.mediaKind === 'text' ? <pre className="nodrag nowheel">{state.loading ? c.preparing : preview?.text?.slice(0, 4000) ?? c.missingResult}</pre>
        : data.mediaKind === 'image' || data.mediaKind === 'video' ? (
          <CanvasMediaViewerPreview actionLabel={actions.language === 'zh' ? '打开原件预览' : 'Open original preview'}
            nodeId={id} source={{ kind: 'imported_result', snapshotId: data.reference.snapshotId, outputId: data.reference.outputId }}
            label={data.name} language={actions.language} locator={locator} mediaType={data.mediaKind} isolatePreviewInteractions previewEditAllowed={false}>
            <ArtifactPreview mediaType={data.mediaKind} locator={locator} language={actions.language} label={data.name} loading={state.loading} unavailableLabel={c.missingResult} onVideoDimensions={rememberDimensions} />
          </CanvasMediaViewerPreview>
        ) : <ArtifactPreview mediaType="audio" locator={locator} language={actions.language} label={data.name} loading={state.loading} unavailableLabel={c.missingResult} />}
    </div>
    </div>
    <LegacyChatResultConversionFeedback nodeId={id} disabled={actions.mutationsDisabled} />
    {state.error ? <button type="button" className="nodrag secondary-button" onClick={(event) => { event.stopPropagation(); state.retry() }}>{c.retry}</button> : null}
  </article>
}

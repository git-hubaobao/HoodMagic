import { WorkflowNodeName } from './WorkflowNodeName'
import type { WorkflowImageResultNode } from '@hoodmagic/video-core'
import type { Node, NodeProps } from '@xyflow/react'
import { Image as ImageIcon } from 'lucide-react'
import { type JSX, useEffect } from 'react'
import { formatDate, formatMessage, getCopy } from '../../i18n'
import { resolveCanvasImageResultGeometry } from '../../workflow/canvasNodeGeometry'
import { resolveGenerationImageArtifactPreview } from './ImageGenerationRuntimeControls'
import { ArtifactPreview, controlledImageUrl, useBatchedNodeInternals } from './nodeParts'
import { UnifiedNodeHandles } from './WorkflowNodeMediaControls'
import { useWorkflowNodeActions } from './workflowNodeActions'
import {
  LegacyChatResultConversionFeedback,
  LegacyChatResultConversionMenu,
} from '../../features/canvasTransfer/LegacyChatResultConversionControls'
import { useLegacyChatResultConversion } from '../../features/canvasTransfer/useLegacyChatResultConversion'
import { CanvasMediaViewerPreview } from './CanvasMediaViewerPreview'

export type ImageResultFlowNode = Node<WorkflowImageResultNode['data'], 'image_result'>

export function ImageResultWorkflowNode({ id, data, selected }: NodeProps<ImageResultFlowNode>): JSX.Element {
  const actions = useWorkflowNodeActions('binding' in data ? data.binding.sourceNodeId : id)
  const nodeInternals = useBatchedNodeInternals()
  const { language } = actions
  const conversion = useLegacyChatResultConversion(id, actions.mutationsDisabled)
  const hasConversionFeedback = conversion.current.status !== 'idle'
  const t = getCopy(language).canvas
  const generationArtifact =
    'binding' in data
      ? actions.imageGenerationViews
          ?.get(data.binding.sourceNodeId)
          ?.artifacts.find(
            (artifact) => artifact.runId === data.binding.runId && artifact.id === data.binding.artifactId,
          )
      : undefined
  const currentArtifact =
    'snapshot' in data ? (actions.imageArtifacts ?? []).find((artifact) => artifact.id === data.snapshot.id) : undefined
  const legacyMediaUrl = 'snapshot' in data ? controlledImageUrl(currentArtifact ?? data.snapshot) : undefined
  const previewLocator = generationArtifact
    ? resolveGenerationImageArtifactPreview(generationArtifact)
    : legacyMediaUrl
      ? { kind: 'url' as const, url: legacyMediaUrl, source: 'snapshot' as const }
      : { kind: 'unavailable' as const, reason: 'no_output_locator' as const }
  const mimeType =
    generationArtifact && typeof generationArtifact.metadata.mimeType === 'string'
      ? generationArtifact.metadata.mimeType
      : 'snapshot' in data
        ? data.snapshot.mimeType
        : undefined
  const createdAt = generationArtifact?.createdAt ?? ('snapshot' in data ? data.snapshot.createdAt : undefined)
  const media = resolveCanvasImageResultGeometry(
    generationArtifact?.metadata ?? currentArtifact ?? ('snapshot' in data ? data.snapshot : undefined),
  )
  // biome-ignore lint/correctness/useExhaustiveDependencies: Result dimensions and local feedback remeasure React Flow handles even though request only takes the node ID.
  useEffect(() => {
    nodeInternals.request(id)
    return () => nodeInternals.cancel(id)
  }, [
    id, media.node.width, media.node.height, hasConversionFeedback,
    conversion.current.status, conversion.current.error?.code, language, nodeInternals,
  ])
  return (
    <article
      aria-label={formatMessage(t.imageResultAria, { name: data.name })}
      className="workflow-node workflow-node-result"
      data-canvas-node-interaction-region="content"
      style={{
        width: media.node.width,
        minWidth: 0,
        height: hasConversionFeedback ? 'auto' : media.node.height,
        minHeight: hasConversionFeedback ? media.node.height : undefined,
        gridTemplateRows: `40px ${media.preview.height}px ${hasConversionFeedback ? 'minmax(39px, auto)' : '39px'}`,
      }}
      data-image-result-geometry={media.preview.source}
      data-selected={selected ? 'true' : 'false'}
    >
      <header className="workflow-node-header workflow-node-title">
        <ImageIcon aria-hidden="true" size={15} />
        <WorkflowNodeName nodeId={id} label={data.name} />
        <LegacyChatResultConversionMenu nodeId={id} disabled={actions.mutationsDisabled} />
      </header>
      <div
        className="workflow-result-preview"
        style={{
          width: media.preview.width,
          height: media.preview.height,
          borderBottom: 0,
          aspectRatio: media.preview.aspectRatio,
        }}
      >
        <CanvasMediaViewerPreview actionLabel={language === 'zh' ? '打开图片预览' : 'Open image preview'}
          nodeId={id} source={'binding' in data ? { kind: 'generation_artifact', runId: data.binding.runId, artifactId: data.binding.artifactId } : { kind: 'image_artifact', artifactId: data.snapshot.id }}
          label={t.imageResultPreview} language={language} locator={previewLocator} mediaType="image" isolatePreviewInteractions>
        <ArtifactPreview
          label={t.imageResultPreview}
          locator={previewLocator}
          mediaType="image"
          imageFit="contain"
          unavailableLabel={t.mediaUnavailable}
        />
        </CanvasMediaViewerPreview>
      </div>
      <footer className="workflow-node-footer">
        <LegacyChatResultConversionFeedback
          nodeId={id}
          disabled={actions.mutationsDisabled}
          idleContent={
            <>
              <span>{mimeType ?? t.mediaUnavailable}</span>
              <span>{createdAt ? formatDate(createdAt, language) : t.mediaUnavailable}</span>
            </>
          }
        />
      </footer>
      <UnifiedNodeHandles
        inputLabel={t.referenceInput}
        nodeId={id}
        outputClassName="workflow-handle-generator-output"
        outputHandleLabel={t.imageOutput}
        outputLabel={t.imageOutput}
      />
    </article>
  )
}

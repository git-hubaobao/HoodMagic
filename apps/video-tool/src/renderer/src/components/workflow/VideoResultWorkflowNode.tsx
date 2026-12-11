import { WorkflowNodeName } from './WorkflowNodeName'
import { resolveArtifactPreview, type WorkflowVideoResultNode } from '@hoodmagic/video-core'
import type { Node, NodeProps } from '@xyflow/react'
import { Film } from 'lucide-react'
import type { JSX } from 'react'
import { formatDate, formatMessage, getCopy, workflowOutputAvailabilityLabel } from '../../i18n'
import { LazyVideoPreview } from './LazyMediaPreview'
import { UnifiedNodeHandles } from './WorkflowNodeMediaControls'
import { useWorkflowNodeActions } from './workflowNodeActions'
import { CanvasMediaViewerPreview } from './CanvasMediaViewerPreview'

type VideoResultFlowNode = Node<WorkflowVideoResultNode['data'], 'video_result'>

export const VideoResultWorkflowNode = ({ id, data, selected }: NodeProps<VideoResultFlowNode>): JSX.Element => {
  const actions = useWorkflowNodeActions(id)
  const { language } = actions
  const mediaUrl = data.snapshot.localFileUrl ?? data.snapshot.videoUrl
  const t = getCopy(language).canvas
  const sourceRunId = data.source.kind === 'node_run' ? data.source.runId : undefined
  const sourceRun = sourceRunId ? [...actions.runsByNodeId.values()].flat().find((run) => run.id === sourceRunId && run.mediaKind !== 'image') : undefined
  const taskId = data.source.kind === 'video_task' ? data.source.taskId : sourceRun?.taskId

  return (
    <article
      aria-label={formatMessage(t.resultAria, { name: data.name })}
      className="workflow-node workflow-node-result"
      data-canvas-node-interaction-region="content"
      data-selected={selected ? 'true' : 'false'}
    >
      <header className="workflow-node-header workflow-node-title">
        <Film aria-hidden="true" size={15} />
        <WorkflowNodeName nodeId={id} label={data.name} />
      </header>
      <div className="workflow-result-preview">
        {mediaUrl ? (
          <CanvasMediaViewerPreview actionLabel={language === 'zh' ? '打开视频预览' : 'Open video preview'} nodeId={id}
            source={taskId ? { kind: 'video_task', taskId } : undefined} label={t.resultPreview}
            language={language} locator={resolveArtifactPreview({ localUrl: mediaUrl, remoteUrl: mediaUrl })} mediaType="video" isolatePreviewInteractions>
          <LazyVideoPreview
            aria-label={t.resultPreview}
            className="nodrag"
            draggable={false}
            controls
            muted
            playsInline
            preload="metadata"
            src={mediaUrl}
          />
          </CanvasMediaViewerPreview>
        ) : (
          <div className="workflow-media-placeholder">
            <Film aria-hidden="true" size={21} />
            <span>{t.mediaUnavailable}</span>
          </div>
        )}
      </div>
      <footer className="workflow-node-footer">
        <span>{workflowOutputAvailabilityLabel(data.snapshot.availability, language)}</span>
        <span>{formatDate(data.snapshot.createdAt, language)}</span>
      </footer>
      <UnifiedNodeHandles
        inputLabel={t.referenceInput}
        nodeId={id}
        outputClassName="workflow-handle-generator-output"
        outputHandleLabel={t.videoOutput}
        outputLabel={t.videoOutput}
      />
    </article>
  )
}

import { sanitizeWorkflowFrameInputs, type WorkflowCompatibilityNode } from '@hoodmagic/video-core'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { useWorkflowNodeActions } from './workflowNodeActions'
import { ArtifactPreview } from './nodeParts'
import { managedContentPreviewUrl } from '../../../../shared/workbench/managedContentLocator'
import { WorkflowNodeName } from './WorkflowNodeName'

export function CompatibilityWorkflowNode({ id, data, selected }: NodeProps<Node<WorkflowCompatibilityNode['data'], 'compatibility'>>) {
  const { language, workflow } = useWorkflowNodeActions(id)
  const zh = language === 'zh'
  const payload = data.archive.payload.data
  const video = data.archive.originalType === 'video_generation' && data.archive.namespace === 'hoodmagic-legacy-video/1' &&
    payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : undefined
  const frames = video && sanitizeWorkflowFrameInputs(video.frameInputs)
  const preview = data.archive.files?.find(file => !file.missing && (video ? file.mimeType === 'video/mp4' : /^(image|video|audio)\//.test(file.mimeType)))
  const mediaType = preview?.mimeType.split('/')[0] as 'image' | 'video' | 'audio' | undefined
  const sources = [...new Set(workflow.edges.filter(edge => edge.sourceNodeId === id).map(edge => edge.sourceHandle))]
  const targets = [...new Set(workflow.edges.filter(edge => edge.targetNodeId === id).map(edge => edge.targetHandle))]
  return <article className="workflow-node workflow-node-unified workflow-node-compatibility" data-canvas-node-interaction-region="content" data-selected={selected ? 'true' : 'false'} aria-label={data.label}>
    <header className="workflow-node-header workflow-node-title"><WorkflowNodeName nodeId={id} label={data.label} /></header>
    <div className="unified-node-preview" style={{ padding: 16, minWidth: 220, maxWidth: 360 }}>
      {preview && mediaType ? <ArtifactPreview mediaType={mediaType} locator={{ kind: 'url', url: managedContentPreviewUrl(preview.contentId), source: 'local' }} language={language} label={data.label} unavailableLabel={zh ? '原件已保留，暂时无法预览' : 'Original retained; preview unavailable'} /> : null}
      <p>{data.reason === 'invalid_parameters' ? (zh ? '旧参数已保留，当前版本无法运行' : 'Original parameters retained; unavailable in this version') : (zh ? '当前版本暂不支持此节点' : 'This node needs another app version')}</p>
      {video ? <div data-legacy-video="readonly">
        <p>{zh ? '历史模式' : 'Original mode'} · {String(video.generationMode)}</p>
        <p>{[video.resolution, video.ratio, typeof video.duration === 'number' && video.duration > 0 ? video.duration + ' s' : ''].filter(Boolean).join(' · ')}</p>
        {frames?.slots.map(slot => <p key={slot.role} title={slot.contentIdentity}>
          {slot.role === 'first_frame' ? (zh ? '首帧' : 'First frame') : (zh ? '尾帧' : 'Last frame')}
          {' · '}{slot.contentIdentity?.slice(7, 19)}
        </p>)}
        <p className="nodrag nowheel" tabIndex={0} style={{ maxHeight: 120, overflow: 'auto', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap', userSelect: 'text' }}>{String(video.prompt ?? '')}</p>
      </div> : <p>{data.archive.originalType} · {String(data.archive.nodeVersion)}</p>}
      <p>{zh ? '原始内容已保留，可移动、复制、保存和导出。' : 'Original content is preserved. Move, copy, save or export this node.'}</p>
      {data.archive.files?.some(file => file.missing) ? <p>{zh ? '部分原件缺失，引用与文件信息已保留' : 'Some originals are missing; references and file identities are retained'}</p> : null}
      {data.archive.attachments.length ? <p>{data.archive.attachments.length} {zh ? '项保留附件' : 'retained attachments'}</p> : null}
    </div>
    {sources.map((handle, index) => <Handle key={handle} id={handle} type="source" position={Position.Right} isConnectable={false} style={{ top: 48 + index * 20 }} />)}
    {targets.map((handle, index) => <Handle key={handle} id={handle} type="target" position={Position.Left} isConnectable={false} style={{ top: 48 + index * 20 }} />)}
  </article>
}

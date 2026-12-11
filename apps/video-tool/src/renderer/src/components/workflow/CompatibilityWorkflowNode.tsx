import type { WorkflowCompatibilityNode } from '@hoodmagic/video-core'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { useWorkflowNodeActions } from './workflowNodeActions'
import { ArtifactPreview } from './nodeParts'
import { managedContentPreviewUrl } from '../../../../shared/workbench/managedContentLocator'
import { WorkflowNodeName } from './WorkflowNodeName'

export function CompatibilityWorkflowNode({ id, data, selected }: NodeProps<Node<WorkflowCompatibilityNode['data'], 'compatibility'>>) {
  const { language, workflow } = useWorkflowNodeActions(id)
  const zh = language === 'zh'
  const preview = data.archive.files?.find(file => !file.missing && /^(image|video|audio)\//.test(file.mimeType))
  const mediaType = preview?.mimeType.split('/')[0] as 'image' | 'video' | 'audio' | undefined
  const sources = [...new Set(workflow.edges.filter(edge => edge.sourceNodeId === id).map(edge => edge.sourceHandle))]
  const targets = [...new Set(workflow.edges.filter(edge => edge.targetNodeId === id).map(edge => edge.targetHandle))]
  return <article className="workflow-node workflow-node-unified workflow-node-compatibility" data-canvas-node-interaction-region="content" data-selected={selected ? 'true' : 'false'} aria-label={data.label}>
    <header className="workflow-node-header workflow-node-title"><WorkflowNodeName nodeId={id} label={data.label} /></header>
    <div className="unified-node-preview" style={{ padding: 16, minWidth: 220, maxWidth: 360 }}>
      {preview && mediaType ? <ArtifactPreview mediaType={mediaType} locator={{ kind: 'url', url: managedContentPreviewUrl(preview.contentId), source: 'local' }} language={language} label={data.label} unavailableLabel={zh ? '原件已保留，暂时无法预览' : 'Original retained; preview unavailable'} /> : null}
      <p>{data.reason === 'invalid_parameters' ? (zh ? '旧参数已保留，当前版本无法运行' : 'Original parameters retained; unavailable in this version') : (zh ? '当前版本暂不支持此节点' : 'This node needs another app version')}</p>
      <p>{data.archive.originalType} · {String(data.archive.nodeVersion)}</p>
      <p>{zh ? '原始内容已保留，可移动、复制、保存和导出。' : 'Original content is preserved. Move, copy, save or export this node.'}</p>
      {data.archive.files?.some(file => file.missing) ? <p>{zh ? '部分原件缺失，引用与文件信息已保留' : 'Some originals are missing; references and file identities are retained'}</p> : null}
      {data.archive.attachments.length ? <p>{data.archive.attachments.length} {zh ? '项保留附件' : 'retained attachments'}</p> : null}
    </div>
    {sources.map((handle, index) => <Handle key={handle} id={handle} type="source" position={Position.Right} isConnectable={false} style={{ top: 48 + index * 20 }} />)}
    {targets.map((handle, index) => <Handle key={handle} id={handle} type="target" position={Position.Left} isConnectable={false} style={{ top: 48 + index * 20 }} />)}
  </article>
}

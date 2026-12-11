import type { CanvasTemplatePreview } from '../../../../shared/workbench/canvasTemplatePreview'
import { managedContentPreviewUrl } from '../../../../shared/workbench/managedContentLocator'

/** Saved layout and originals from this exact version; no model execution or remote fetch. */
export function CanvasTemplatePreviewImage({ preview, language }: Readonly<{ preview?: CanvasTemplatePreview | undefined; language: 'zh' | 'en' }>) {
  if (!preview?.nodes.length) return <span className="template-canvas-preview template-canvas-preview--empty">{language === 'zh' ? '暂无画板预览' : 'No Canvas preview'}</span>
  const left = Math.min(...preview.nodes.map(node => node.x)) - 24
  const top = Math.min(...preview.nodes.map(node => node.y)) - 44
  const width = Math.max(...preview.nodes.map(node => node.x + node.width)) - left + 24
  const height = Math.max(...preview.nodes.map(node => node.y + node.height)) - top + 24
  const nodes = new Map(preview.nodes.map(node => [node.id, node]))
  return <svg className="template-canvas-preview" viewBox={`${left} ${top} ${width} ${height}`} role="img" aria-label={language === 'zh' ? '已保存版本的画板预览' : 'Saved Canvas version preview'}>
    {preview.edges.map((edge, index) => {
      const from = nodes.get(edge.source)!, to = nodes.get(edge.target)!
      return <path key={index} d={`M${from.x + from.width},${from.y + from.height / 2} C${from.x + from.width + 80},${from.y + from.height / 2} ${to.x - 80},${to.y + to.height / 2} ${to.x},${to.y + to.height / 2}`} className="template-canvas-preview-edge" />
    })}
    {preview.nodes.map(node => <g key={node.id}>
      <title>{node.label}</title>
      <rect x={node.x} y={node.y} width={node.width} height={node.height} rx={13} className="template-canvas-preview-node" />
      {node.imageContentId ? <image href={managedContentPreviewUrl(node.imageContentId)} x={node.x} y={node.y} width={node.width} height={node.height} preserveAspectRatio="xMidYMid meet" /> : <text x={node.x + 12} y={node.y + node.height / 2} className="template-canvas-preview-kind">{node.kind.replace(/_/g, ' ')}</text>}
      <text x={node.x} y={node.y - 10} className="template-canvas-preview-label">{node.label.slice(0, 28)}</text>
    </g>)}
  </svg>
}

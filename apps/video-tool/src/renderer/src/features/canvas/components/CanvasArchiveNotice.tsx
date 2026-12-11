import type { WorkflowDocument } from '@hoodmagic/video-core'
import { getCopy } from '../../../i18n'
import { isMissingCanvasAssetOriginal, isReferenceAssetNode } from '../../../workflow/canvasAssetBindings'

/** Read-only local diagnostics. These records are not React Flow or generation edges. */
export function CanvasArchiveNotice({ workflow, language, onLocate }: Readonly<{
  workflow: WorkflowDocument; language: 'zh' | 'en'; onLocate(nodeId: string): void
}>) {
  const zh = language === 'zh'
  const compatibility = workflow.nodes.filter(node => node.type === 'compatibility')
  const disconnected = workflow.archivedEdges ?? []
  const missing = workflow.nodes.filter(isReferenceAssetNode).filter(node => isMissingCanvasAssetOriginal(node.data))
  const t = getCopy(language).canvas
  if (!compatibility.length && !disconnected.length && !missing.length) return null
  return <details className="canvas-archive-notice">
    <summary>{zh ? '画板已保留' : 'Canvas preserved'} · {compatibility.length} {zh ? '个节点暂不可运行' : 'unsupported nodes'} · {disconnected.length} {zh ? '条断开引用' : 'disconnected references'}{missing.length ? <> · {missing.length} {zh ? '个素材原件缺失' : missing.length === 1 ? 'missing original' : 'missing originals'}</> : null}</summary>
    <p>{zh ? '仍可编辑其他节点、保存与导出。断开引用不会参与生成，也不会自动连接到其他节点。' : 'Other nodes remain editable. Save and export are available. Disconnected records never run or reconnect automatically.'}</p>
    {missing.length ? <p>{zh ? '缺失素材的节点和引用已保留。请定位节点，重新绑定原件后再运行；也可从原画板重新保存模板的新版本，或重新导入含完整原件的工程。' : 'Missing material nodes and references are preserved. Locate the node and rebind the original before running. You can also save a new template version from the source Canvas, or import a project containing complete originals.'}</p> : null}
    <ul style={{ maxHeight: 180, overflow: 'auto' }}>
      {compatibility.map(node => <li key={node.id}>
        {node.data.label} · {zh ? '当前版本暂不支持' : 'Not supported by this version'}
        <button type="button" className="secondary-button" onClick={() => onLocate(node.id)}>{zh ? '定位节点' : 'Locate node'}</button>
      </li>)}
      {missing.map(node => <li key={node.id}>
        {node.data.name} · {t.originalMissing} · {t.rebindOriginal}
        <button type="button" className="secondary-button" onClick={() => onLocate(node.id)}>{zh ? '定位节点' : 'Locate node'}</button>
      </li>)}
      {disconnected.map(edge => {
        const target = workflow.nodes.find(node => node.id === edge.targetNodeId) ?? workflow.nodes.find(node => node.id === edge.sourceNodeId)
        return <li key={edge.id}>
          {edge.sourceHandle} → {edge.targetHandle} · {zh ? '端点缺失，原始引用已保留' : 'Missing endpoint; original reference retained'}
          {target ? <button type="button" className="secondary-button" onClick={() => onLocate(target.id)}>{zh ? '定位相关节点' : 'Locate related node'}</button> : null}
        </li>
      })}
    </ul>
  </details>
}

import type { PortableProjectBundle } from './portableProject'

export type CanvasTemplatePreview = Readonly<{
  version: 1
  nodes: readonly Readonly<{ id: string; x: number; y: number; width: number; height: number; label: string; kind: string; imageContentId?: string }>[]
  edges: readonly Readonly<{ source: string; target: string }>[]
}>

const contentId = /^[a-f0-9]{64}\.(?:png|jpg|jpeg|webp|gif)$/u
/** A bounded, display-only projection frozen with the template version, never a fabricated node diagram. */
export function createCanvasTemplatePreview(bundle: PortableProjectBundle): CanvasTemplatePreview | undefined {
  if (!bundle.canvas.nodes.length || bundle.canvas.nodes.length > 500) return undefined
  const nodes = bundle.canvas.nodes.map(node => {
    const data = node.data as Readonly<Record<string, unknown>>
    const selection = 'importedSelection' in node ? node.importedSelection : undefined
    const snapshot = selection ? bundle.results.find(item => item.id === selection.snapshotId) : bundle.results.find(item => item.sourceNodeId === node.id)
    const output = snapshot?.outputs.find(item => item.id === (selection?.outputId ?? snapshot.selectedOutputId)) ?? snapshot?.outputs[0]
    const material = typeof data.assetId === 'string' ? bundle.materials.find(item => item.id === data.assetId) : undefined
    const original = material?.content ?? output?.content
    const imageContentId = original?.kind === 'managed' && contentId.test(original.contentId) ? original.contentId : undefined
    const width = typeof data.width === 'number' && data.width > 0 ? data.width : original?.kind === 'managed' ? original.width : undefined
    const height = typeof data.height === 'number' && data.height > 0 ? data.height : original?.kind === 'managed' ? original.height : undefined
    const ratio = width && height ? width / height : /video/.test(node.type) ? 16 / 9 : /audio/.test(node.type) ? 2 : 1
    const w = node.type === 'text_generation' || node.type === 'prompt' ? 360 : Math.min(256, 256 * ratio)
    const h = node.type === 'text_generation' || node.type === 'prompt' ? 240 : Math.min(256, 256 / ratio)
    return { id: node.id, x: node.position.x, y: node.position.y, width: w, height: h,
      label: String(data.name ?? data.label ?? node.type).slice(0, 120), kind: node.type,
      ...(imageContentId ? { imageContentId } : {}) }
  })
  const ids = new Set(nodes.map(node => node.id))
  return { version: 1, nodes, edges: bundle.canvas.edges.filter(edge => ids.has(edge.sourceNodeId) && ids.has(edge.targetNodeId)).slice(0, 2000).map(edge => ({ source: edge.sourceNodeId, target: edge.targetNodeId })) }
}

export function parseCanvasTemplatePreview(value: unknown): CanvasTemplatePreview | undefined {
  if (!value || typeof value !== 'object') return undefined
  const input = value as CanvasTemplatePreview
  if (input.version !== 1 || !Array.isArray(input.nodes) || !input.nodes.length || input.nodes.length > 500 || !Array.isArray(input.edges) || input.edges.length > 2000) return undefined
  if (input.nodes.some(node => !node || typeof node.id !== 'string' || node.id.length > 256 || typeof node.label !== 'string' || node.label.length > 120 || typeof node.kind !== 'string' || node.kind.length > 120 || ![node.x, node.y, node.width, node.height].every(Number.isFinite) || node.width <= 0 || node.height <= 0 || (node.imageContentId !== undefined && !contentId.test(node.imageContentId)))) return undefined
  const nodes = input.nodes.map(node => ({id:node.id,x:node.x,y:node.y,width:node.width,height:node.height,label:node.label,kind:node.kind,...(node.imageContentId ? {imageContentId:node.imageContentId} : {})}))
  const ids = new Set(nodes.map(node => node.id))
  if (input.edges.some(edge => !edge || !ids.has(edge.source) || !ids.has(edge.target))) return undefined
  return {version:1,nodes,edges:input.edges.map(edge => ({source:edge.source,target:edge.target}))}
}

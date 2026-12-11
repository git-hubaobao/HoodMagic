import { sanitizeWorkflowNodeValue, validateWorkflowConnection, type CanvasOperation, type WorkflowDocument } from '@hoodmagic/video-core'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { nativeCanvasOperationsInputSchema, validateNativeCanvasOperations } from './NativeCanvasInputSchemas'

/** Published complete schema and pre-effect validation are generated from the
 * same native CanvasOperation union, including each node's editable data. */
export const creativeCanvasOperationsSchema = nativeCanvasOperationsInputSchema

/** Pure: no history is created and no permanent identity is reserved here. */
export function assertCreativeCanvasNodeData(operations: readonly unknown[]): void {
  validateNativeCanvasOperations(operations)
  assertPreparedCanvasNodeData(operations)
}

/** Main-built operations still pass native sanitization and graph validation. */
export function assertPreparedCanvasNodeData(operations: readonly unknown[]): void {
  for (const operation of operations) {
    const candidate = operation as { nodes?: readonly unknown[] }
    for (const node of candidate.nodes ?? []) {
      const validated = sanitizeWorkflowNodeValue(node)
      if (!('node' in validated)) throw new KnownToolRejectionError('creative_canvas_node_invalid', '画板节点结构无效，尚未执行。请使用原生 {id,type,position:{x,y},data} 结构及该类型的必填 data。 Invalid native Canvas node data; no command was executed. Correct the node object using the complete canvas_apply schema before trying a new operation.')
    }
  }
}

/** Check only live edges authored by this command, against its final graph.
 * Archive validity alone deliberately allows legacy/incomplete edges to open. */
export function assertCreativeCanvasConnections(operations: readonly CanvasOperation[], graph: WorkflowDocument): void {
  const paths = new Map<string, string>()
  for (const [operationIndex, operation] of operations.entries()) {
    if (operation.type !== 'connect_edges' && operation.type !== 'replace_edges') continue
    for (const [edgeIndex, edge] of operation.edges.entries()) paths.set(edge.id, `$.operations[${operationIndex}].edges[${edgeIndex}]`)
  }
  if (!paths.size) return
  for (const edge of graph.edges) {
    const path = paths.get(edge.id)
    if (!path) continue
    const validation = validateWorkflowConnection(graph, edge)
    if (validation.ok) continue
    const code = 'creative_canvas_connection_invalid'
    const messageZh = '画板连线不兼容，尚未保存。请检查源和目标端口。'
    const messageEn = `The Canvas connection was not saved. ${validation.issues.map(issue => issue.message).join('; ')}`
    throw new KnownToolRejectionError(code, `${messageZh} ${messageEn}`, 'not_executed', [{ code, category: 'parameter', path, messageZh, messageEn, effect: 'none', recovery: 'after_correction' }])
  }
}

export function isCreativeCanvasPlaceholderNode(value: unknown): boolean {
  if (!value || typeof value !== 'object' || !('type' in value) || !['image_asset', 'video_asset', 'audio_asset'].includes(String(value.type))) return false
  const validated = sanitizeWorkflowNodeValue(value)
  return 'node' in validated && ['image_asset', 'video_asset', 'audio_asset'].includes(validated.node.type) && 'placeholder' in validated.node.data && validated.node.data.placeholder === true
}

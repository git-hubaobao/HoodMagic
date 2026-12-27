import type { GenerationQueryService } from '@hoodmagic/generation-core'
import { resolveCanvasInputBinding, resolveEditableCanvasPrompt, validateWorkflowConnection, workflowExecutionInputEdges,
  type CanvasGenerationNode, type WorkflowDocument, type WorkflowNode } from '@hoodmagic/video-core'
import type { CanvasPlanRequest, CanvasPlanScope, CanvasPlanStep } from '../../shared/creative/canvasPlan'
import { compilerSelection } from '../features/generation/GenerationGraphSubmissionProjection'

const maxNodes = 32
const id = (v: unknown) => typeof v === 'string' && !!v && v.trim() === v && v.length <= 256 && !/[\\/\p{Cc}]/u.test(v)
const revision = (v: number) => Number.isSafeInteger(v) && v >= 0
export const conflict = () => new Error('Canvas plan identity, approval or graph changed. Refresh before continuing.')
export function validatePlan(input: CanvasPlanRequest) {
  if (!input || input.type !== 'canvasPlan' || ![input.projectId, input.sessionId, input.boardId].every(id) ||
      !revision(input.selectionRevision)) throw conflict()
  const keys = ['type', 'action', 'projectId', 'sessionId', 'boardId', 'selectionRevision']
  if (input.action !== 'list') {
    keys.push('operationId')
    if (!id(input.operationId)) throw conflict()
    if (input.action === 'prepare') {
      keys.push('targetNodeIds', 'expectedWorkflowRevision')
      const ids = input.targetNodeIds
      if (!revision(input.expectedWorkflowRevision) || !Array.isArray(ids) || !ids.length || ids.length > maxNodes ||
          new Set(ids).size !== ids.length || !Array.from(ids).every(id)) throw conflict()
    } else if (input.action === 'confirm') {
      keys.push('fingerprint')
      if (typeof input.fingerprint !== 'string' || !/^[a-f0-9]{64}$/u.test(input.fingerprint)) throw conflict()
    } else if (input.action !== 'resume' && input.action !== 'cancel') throw conflict()
  }
  if (Object.keys(input).some(key => !keys.includes(key))) throw conflict()
}
export function planScope({ projectId, sessionId, boardId, selectionRevision }: CanvasPlanScope): CanvasPlanScope {
  return { projectId, sessionId, boardId, selectionRevision }
}
function generation(node?: WorkflowNode): node is CanvasGenerationNode {
  return !!node && ['image_generation', 'video_generation', 'audio_generation', 'text_generation'].includes(node.type)
}
export function planNode(graph: WorkflowDocument, nodeId: string) {
  const node = graph.nodes.find(n => n.id === nodeId)
  if (!generation(node)) throw conflict()
  return node
}

/** Follow only active computation ports. A pinned result, selected original or
 * edited local body is an input, not consent to regenerate its producer. */
export async function planGraph(graph: WorkflowDocument, targets: readonly string[], queries: GenerationQueryService) {
  const steps = new Map<string, CanvasPlanStep>(), visiting = new Set<string>()
  const visit = async (nodeId: string) => {
    if (steps.has(nodeId)) return
    if (visiting.has(nodeId) || visiting.size + steps.size >= maxNodes) throw conflict()
    visiting.add(nodeId)
    const node = planNode(graph, nodeId), dependencies = new Set<string>()
    const inputs = workflowExecutionInputEdges(graph, nodeId)
    const effective = { ...graph, edges: inputs }
    for (const edge of inputs) {
      const source = graph.nodes.find(n => n.id === edge.sourceNodeId)
      if (!source || !validateWorkflowConnection(effective, edge).ok) throw conflict()
      if (!generation(source)) continue
      const binding = resolveCanvasInputBinding(graph, edge)
      if (!binding.ok || binding.sourceNodeId !== source.id || binding.binding.sourceNodeId !== source.id) throw conflict()
      if (binding.binding.mode !== 'follow_active') continue
      if (!targets.includes(source.id)) {
        const selected = await queries.getSelection(graph.id, source.id)
        if (resolveEditableCanvasPrompt(edge, source, binding, compilerSelection(selected)) || selected?.runId || selected?.artifactId ||
            selected?.availability === 'missing' || source.importedSelection || ('sourceAsset' in source.data && source.data.sourceAsset)) continue
        // Never silently replace a missing selection, an in-flight or an ambiguous previous run.
        if ((await queries.listNodeRuns(graph.id, source.id)).items.length) continue
      }
      await visit(source.id)
      dependencies.add(source.id)
    }
    visiting.delete(nodeId)
    steps.set(nodeId, { nodeId, label: node.data.label || nodeId, kind: node.type.replace('_generation', '') as CanvasPlanStep['kind'],
      sourceNodeIds: [...new Set(inputs.map(edge => edge.sourceNodeId))], dependsOn: [...dependencies], modelLabel: '',
      state: 'blocked', attempt: 0, outputRefs: [], diagnostics: [] })
  }
  for (const nodeId of targets) await visit(nodeId)
  return [...steps.values()]
}

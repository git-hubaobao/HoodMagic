import type { WorkflowDocument, WorkflowNode } from './shared/types/workflow'
import type { WorkflowGenerationNodeLabelMode } from './shared/types/workflowGenerationNodeLabel'

export type WorkflowGenerationNodeType =
  | 'text_generation'
  | 'image_generation'
  | 'video_generation'
  | 'audio_generation'

type WorkflowGenerationNodeLabelNormalization = Readonly<{
  label: string
  labelMode: WorkflowGenerationNodeLabelMode
}>

const definitions: Readonly<
  Record<
    WorkflowGenerationNodeType,
    Readonly<{
      canonicalLabel: string
      idFamily: string
    }>
  >
> = {
  text_generation: { canonicalLabel: 'Text', idFamily: 'text' },
  image_generation: { canonicalLabel: 'Image', idFamily: 'image' },
  video_generation: { canonicalLabel: 'Video', idFamily: 'video' },
  audio_generation: { canonicalLabel: 'Audio', idFamily: 'audio' },
}

const generationNodeTypes = new Set<WorkflowGenerationNodeType>(
  Object.keys(definitions) as WorkflowGenerationNodeType[],
)

export const isWorkflowGenerationNodeType = (value: unknown): value is WorkflowGenerationNodeType =>
  typeof value === 'string' && generationNodeTypes.has(value as WorkflowGenerationNodeType)

export const isWorkflowGenerationNodeLabelMode = (value: unknown): value is WorkflowGenerationNodeLabelMode =>
  value === 'default' || value === 'custom'

export const canonicalWorkflowGenerationNodeLabel = (nodeType: WorkflowGenerationNodeType): string =>
  definitions[nodeType].canonicalLabel

const isExactLegacyDefaultLabel = (nodeType: WorkflowGenerationNodeType, nodeId: string, label: string): boolean => {
  const definition = definitions[nodeType]
  const match = new RegExp(`^${definition.idFamily}-([1-9]\\d*)$`, 'u').exec(nodeId)
  return match?.[1] !== undefined && label === `${definition.canonicalLabel} ${match[1]}`
}

/**
 * Upgrades a generation-node label without trying to infer intent from a
 * fuzzy prefix or arbitrary numeric suffix. Explicit custom mode always wins.
 */
export const normalizeWorkflowGenerationNodeLabel = (
  input: Readonly<{
    nodeType: WorkflowGenerationNodeType
    nodeId: string
    label: string
    labelMode?: unknown
  }>,
): WorkflowGenerationNodeLabelNormalization | undefined => {
  if (input.labelMode !== undefined && !isWorkflowGenerationNodeLabelMode(input.labelMode)) {
    return undefined
  }
  const canonicalLabel = canonicalWorkflowGenerationNodeLabel(input.nodeType)
  if (input.labelMode === 'default') {
    return { label: canonicalLabel, labelMode: 'default' }
  }
  if (input.labelMode === 'custom') {
    return { label: input.label, labelMode: 'custom' }
  }
  return input.label === canonicalLabel || isExactLegacyDefaultLabel(input.nodeType, input.nodeId, input.label)
    ? { label: canonicalLabel, labelMode: 'default' }
    : { label: input.label, labelMode: 'custom' }
}

type WorkflowGenerationNode =
  | Extract<WorkflowNode, { type: 'text_generation' }>
  | Extract<WorkflowNode, { type: 'image_generation' }>
  | Extract<WorkflowNode, { type: 'video_generation' }>
  | Extract<WorkflowNode, { type: 'audio_generation' }>

const isGenerationNode = (node: WorkflowNode): node is WorkflowGenerationNode => isWorkflowGenerationNodeType(node.type)

/**
 * Canonicalizes only the four generation-node label contracts. The function
 * preserves document version, node identity, custom titles, and all other
 * persisted data, so it is safe to apply at both V1 read and write boundaries.
 */
export const normalizeWorkflowGenerationNodeLabels = (workflow: WorkflowDocument): WorkflowDocument => ({
  ...workflow,
  nodes: workflow.nodes.map((node) => {
    if (!isGenerationNode(node)) return node
    const normalized = normalizeWorkflowGenerationNodeLabel({
      nodeType: node.type,
      nodeId: node.id,
      label: node.data.label,
      labelMode: node.data.labelMode,
    })
    if (!normalized) {
      throw new Error(`Invalid generation node label mode for ${node.id}.`)
    }
    return {
      ...node,
      data: {
        ...node.data,
        ...normalized,
      },
    } as WorkflowGenerationNode
  }),
})

import type { WorkflowDocument, WorkflowEdge, WorkflowVideoGenerationNode } from './shared/types/workflow'
import { hasExactKeys, isRecord, isSafeImageStableValue } from './workflowSanitizerPrimitives'

export type WorkflowFrameRole = 'first_frame' | 'last_frame'
export type WorkflowFrameSource =
  | Readonly<{ kind: 'asset'; assetId: string }>
  | Readonly<{ kind: 'generation_artifact'; runId: string; artifactId: string }>
  | Readonly<{ kind: 'imported'; snapshotId: string; outputId: string }>
export type WorkflowFrameInput = Readonly<{
  role: WorkflowFrameRole
  edgeId: string
  sourceNodeId: string
  source: WorkflowFrameSource
  /** Verified by Main; never accepted as a Renderer fact. */
  contentIdentity?: string
}>
export type WorkflowFrameInputs = Readonly<{ version: 1; slots: readonly WorkflowFrameInput[] }>

export const isWorkflowFrameMode = (mode: unknown): boolean =>
  mode === 'first_frame' || mode === 'last_frame' || mode === 'first_last_frame'
export const workflowFrameRoles = (mode: unknown): readonly WorkflowFrameRole[] =>
  mode === 'first_frame' ? ['first_frame'] : mode === 'last_frame' ? ['last_frame'] : ['first_frame', 'last_frame']

export function sanitizeWorkflowFrameInputs(value: unknown): WorkflowFrameInputs | undefined {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ['version', 'slots']) ||
    value.version !== 1 ||
    !Array.isArray(value.slots) ||
    value.slots.length > 2 ||
    Object.keys(value.slots).length !== value.slots.length
  )
    return undefined
  const roles = new Set<string>()
  const slots: WorkflowFrameInput[] = []
  for (const slot of value.slots) {
    if (
      !isRecord(slot) ||
      !hasExactKeys(slot, ['role', 'edgeId', 'sourceNodeId', 'source'], ['contentIdentity']) ||
      !['first_frame', 'last_frame'].includes(String(slot.role)) ||
      roles.has(String(slot.role)) ||
      !isSafeImageStableValue(slot.edgeId, 256) ||
      !isSafeImageStableValue(slot.sourceNodeId, 256) ||
      (slot.contentIdentity !== undefined &&
        (typeof slot.contentIdentity !== 'string' || !/^sha256:[a-f0-9]{64}$/u.test(slot.contentIdentity))) ||
      !isRecord(slot.source)
    )
      return undefined
    const source = slot.source
    if (
      !(
        source.kind === 'asset' &&
        hasExactKeys(source, ['kind', 'assetId']) &&
        isSafeImageStableValue(source.assetId, 256)
      ) &&
      !(
        source.kind === 'generation_artifact' &&
        hasExactKeys(source, ['kind', 'runId', 'artifactId']) &&
        isSafeImageStableValue(source.runId, 256) &&
        isSafeImageStableValue(source.artifactId, 256)
      ) &&
      !(
        source.kind === 'imported' &&
        hasExactKeys(source, ['kind', 'snapshotId', 'outputId']) &&
        isSafeImageStableValue(source.snapshotId, 256) &&
        isSafeImageStableValue(source.outputId, 256)
      )
    )
      return undefined
    roles.add(String(slot.role))
    slots.push(structuredClone(slot) as WorkflowFrameInput)
  }
  return { version: 1, slots: slots.sort((a, b) => (a.role === b.role ? 0 : a.role === 'first_frame' ? -1 : 1)) }
}

export class WorkflowFrameInputError extends Error {}

/** The original attached to a native image source, not a preview or output version. */
export function workflowFrameOriginal(node: WorkflowDocument['nodes'][number]) {
  return node.type === 'image_asset' ? node.data : node.type === 'image_generation' ? node.data.sourceAsset : undefined
}

/** Validates identities/graph structure only. Main additionally resolves bytes and ownership. */
export function workflowFrameInputEdge(
  workflow: WorkflowDocument,
  node: WorkflowVideoGenerationNode,
  slot: WorkflowFrameInput,
  order: number,
): WorkflowEdge {
  const edge = workflow.edges.find((candidate) => candidate.id === slot.edgeId)
  const source = workflow.nodes.find((candidate) => candidate.id === slot.sourceNodeId)
  if (
    !edge ||
    edge.sourceNodeId !== slot.sourceNodeId ||
    edge.targetNodeId !== node.id ||
    edge.sourceHandle !== 'image' ||
    edge.targetHandle !== 'referenceImages' ||
    !source
  )
    throw new WorkflowFrameInputError('The selected frame connection is missing. Reconnect or select another frame.')
  const original = workflowFrameOriginal(source)
  if (
    (slot.source.kind === 'asset' &&
      (!original ||
        ('placeholder' in original && original.placeholder === true) ||
        (original.assetId !== slot.source.assetId &&
          !(source.type === 'image_asset' && edge.binding?.mode === 'asset' && edge.binding.assetId === slot.source.assetId)))) ||
    (slot.source.kind === 'generation_artifact' && source.type !== 'image_generation' && source.type !== 'image_asset') ||
    (slot.source.kind === 'imported' &&
      source.type !== 'image_generation' &&
      !(source.type === 'imported_result' && source.data.mediaKind === 'image'))
  )
    throw new WorkflowFrameInputError('The selected frame does not belong to this image source.')
  const { binding: _binding, ...base } = edge
  return {
    ...base,
    order,
    inputRole: slot.role,
    ...(slot.source.kind === 'generation_artifact'
      ? {
          binding: {
            mode: 'pinned' as const,
            sourceNodeId: slot.sourceNodeId,
            runId: slot.source.runId,
            artifactId: slot.source.artifactId,
            ...(slot.contentIdentity ? { contentIdentity: slot.contentIdentity } : {}),
          },
        }
      : slot.source.kind === 'imported'
        ? {
            binding: {
              mode: 'imported' as const,
              sourceNodeId: slot.sourceNodeId,
              snapshotId: slot.source.snapshotId,
              outputId: slot.source.outputId,
            },
          }
        : { binding: { mode: 'asset' as const, sourceNodeId: slot.sourceNodeId, assetId: slot.source.assetId } }),
  }
}

/**
 * Actual target inputs, not candidate connections. Missing selections fail closed.
 * Prompt dependencies are preserved. Frame drafts are ignored outside frame modes.
 */
export function workflowExecutionInputEdges(workflow: WorkflowDocument, targetNodeId: string): WorkflowEdge[] {
  const node = workflow.nodes.find((candidate) => candidate.id === targetNodeId)
  const incoming = workflow.edges.filter((edge) => edge.targetNodeId === targetNodeId)
  if (node?.type !== 'video_generation') return incoming
  if (node.data.generationMode === 'text_only') return incoming.filter((edge) => edge.targetHandle === 'prompt')
  if (!isWorkflowFrameMode(node.data.generationMode)) return incoming
  if (!node.data.frameInputs) {
    // Legacy graphs retain the original role/order truth, only when unambiguous.
    const images = incoming.filter((edge) => edge.targetHandle === 'referenceImages').sort((a, b) => a.order - b.order)
    const roles = workflowFrameRoles(node.data.generationMode)
    if (
      images.length > roles.length ||
      images.some((edge, i) => edge.order !== i) ||
      (images.some((edge) => edge.inputRole) &&
        roles.some((role) => images.filter((edge) => edge.inputRole === role).length !== 1))
    )
      throw new WorkflowFrameInputError('Select each frame explicitly; the legacy frame inputs are ambiguous.')
    return incoming
  }
  const parsed = sanitizeWorkflowFrameInputs(node.data.frameInputs)
  if (!parsed) throw new WorkflowFrameInputError('The frame selection is malformed.')
  const roles = workflowFrameRoles(node.data.generationMode)
  const slots = roles.map((role) => parsed.slots.find((slot) => slot.role === role))
  if (slots.some((slot) => !slot))
    throw new WorkflowFrameInputError('Select the missing first or last frame before generating.')
  const selected = slots as WorkflowFrameInput[]
  if (new Set(selected.map((slot) => slot.sourceNodeId)).size !== selected.length)
    throw new WorkflowFrameInputError('First and last frames must come from two different image nodes.')
  return [
    ...incoming.filter((edge) => edge.targetHandle === 'prompt'),
    ...selected.map((slot, i) => workflowFrameInputEdge(workflow, node, slot, i)),
  ]
}

/** Read-only projection used by Main loaders and both compilers. */
export function workflowWithExecutionFrameInputs(workflow: WorkflowDocument, targetNodeId: string): WorkflowDocument {
  const selected = workflowExecutionInputEdges(workflow, targetNodeId)
  return { ...workflow, edges: [...workflow.edges.filter((edge) => edge.targetNodeId !== targetNodeId), ...selected] }
}

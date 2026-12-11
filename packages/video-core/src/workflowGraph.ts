import type { WorkflowDocument } from './shared/types/workflow'

/**
 * Compare safe source JSON/Canvas DTO values without depending on object key
 * insertion order. Undefined object properties follow JSON's omission rule;
 * array order, explicit values and array slots remain significant. Callers
 * validate persisted DTOs before using this comparison.
 */
export const sourceJsonValueEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  if (Array.isArray(left) && Array.isArray(right) && left.length !== right.length) return false
  const leftRecord = left as Record<string, unknown>
  const rightRecord = right as Record<string, unknown>
  const isArray = Array.isArray(left)
  const leftKeys = Object.keys(left).filter((key) => isArray || leftRecord[key] !== undefined)
  const rightKeys = Object.keys(right).filter((key) => isArray || rightRecord[key] !== undefined)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every((key) => Object.hasOwn(right, key) && sourceJsonValueEqual(leftRecord[key], rightRecord[key]))
}

const persistedContent = (workflow: WorkflowDocument, includeViewport: boolean): unknown => {
  const {
    revision: _revision,
    appliedCanvasCommands: _appliedCanvasCommands,
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    ...content
  } = workflow
  if (includeViewport) return content
  const { viewport: _viewport, ...intent } = content
  return intent
}

/** Main metadata is not editable intent. Recovery additionally compares the viewport. */
export const hasSameWorkflowPersistedContent = (
  left: WorkflowDocument,
  right: WorkflowDocument,
  options: Readonly<{ includeViewport?: boolean }> = {},
): boolean =>
  sourceJsonValueEqual(
    persistedContent(left, options.includeViewport === true),
    persistedContent(right, options.includeViewport === true),
  )

export const containsWorkflowCycle = (workflow: WorkflowDocument): boolean => {
  const outgoing = new Map<string, string[]>()
  for (const edge of workflow.edges) {
    const targets = outgoing.get(edge.sourceNodeId) ?? []
    targets.push(edge.targetNodeId)
    outgoing.set(edge.sourceNodeId, targets)
  }

  const visiting = new Set<string>()
  const visited = new Set<string>()
  const visit = (nodeId: string): boolean => {
    if (visiting.has(nodeId)) return true
    if (visited.has(nodeId)) return false
    visiting.add(nodeId)
    for (const targetId of outgoing.get(nodeId) ?? []) {
      if (visit(targetId)) return true
    }
    visiting.delete(nodeId)
    visited.add(nodeId)
    return false
  }

  return workflow.nodes.some((node) => visit(node.id))
}

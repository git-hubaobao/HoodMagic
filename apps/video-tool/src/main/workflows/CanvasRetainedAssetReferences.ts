import { mkdir, readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { WorkflowDocument, WorkflowEdge } from '@hoodmagic/video-core'
import { sourceJsonValueEqual } from '@hoodmagic/video-core/src/workflowGraph'
import { atomicWriteJson } from '../persistence/atomicJson'
import type { CanvasFrameInputValidationDependencies } from './CanvasFrameInputValidation'

/** Main-only evidence of an edge already present in the durable graph. */
export type CanvasRetainedAssetReference = Readonly<{
  source: { id: string; type: string }
  target: { id: string; type: string }
  edge: Omit<WorkflowEdge, 'order'>
  contentIdentity: string
}>

const exactEdge = ({ order: _order, ...edge }: WorkflowEdge): Omit<WorkflowEdge, 'order'> => edge
const canonical = (value: unknown): value is string => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/u.test(value)
const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))
const endpoint = (value: unknown): value is CanvasRetainedAssetReference['source'] =>
  record(value) &&
  typeof value.id === 'string' &&
  Boolean(value.id) &&
  typeof value.type === 'string' &&
  Boolean(value.type)
const proof = (value: unknown): value is CanvasRetainedAssetReference => {
  if (
    !record(value) ||
    !endpoint(value.source) ||
    !endpoint(value.target) ||
    !canonical(value.contentIdentity) ||
    !record(value.edge)
  )
    return false
  const edge = value.edge,
    binding = edge.binding
  return (
    typeof edge.id === 'string' &&
    Boolean(edge.id) &&
    !Object.hasOwn(edge, 'order') &&
    edge.sourceNodeId === value.source.id &&
    edge.targetNodeId === value.target.id &&
    ['image', 'video', 'audio'].includes(String(edge.sourceHandle)) &&
    typeof edge.targetHandle === 'string' &&
    record(binding) &&
    binding.mode === 'asset' &&
    binding.sourceNodeId === value.source.id &&
    typeof binding.assetId === 'string' &&
    Boolean(binding.assetId)
  )
}

export const retainedCanvasAssetReferencePath = (workflowPath: string): string =>
  join(dirname(workflowPath), 'reference-history', basename(workflowPath))

async function readReferences(
  workflowPath: string,
  workflow: WorkflowDocument,
): Promise<CanvasRetainedAssetReference[]> {
  let value: unknown
  try {
    value = JSON.parse(await readFile(retainedCanvasAssetReferencePath(workflowPath), 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return []
    throw error
  }
  if (
    !record(value) ||
    value.version !== 1 ||
    value.workflowId !== workflow.id ||
    value.projectId !== workflow.projectId ||
    !Array.isArray(value.references) ||
    !value.references.every(proof)
  )
    throw Error('The retained Canvas reference history is invalid.')
  return value.references
}

export function retainedCanvasAssetReference(
  workflow: WorkflowDocument,
  edge: WorkflowEdge,
  references: readonly CanvasRetainedAssetReference[] = [],
): CanvasRetainedAssetReference | undefined {
  const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
  const target = workflow.nodes.find((node) => node.id === edge.targetNodeId)
  if (!source || !target) return undefined
  return references.find(
    (reference) =>
      reference.source.id === source.id &&
      reference.source.type === source.type &&
      reference.target.id === target.id &&
      reference.target.type === target.type &&
      sourceJsonValueEqual(reference.edge, exactEdge(edge)),
  )
}

/**
 * Called under the workflow write lock before graph replacement. Only current
 * persisted edges can grant evidence; reduced/requested edges cannot create it.
 * Writing evidence before a failed graph write still records a real accepted edge.
 */
export async function retainChangedCanvasAssetReferences(
  workflowPath: string,
  current: WorkflowDocument,
  next: WorkflowDocument,
  dependencies?: CanvasFrameInputValidationDependencies,
): Promise<readonly CanvasRetainedAssetReference[]> {
  if (!dependencies) return []
  const references = await readReferences(workflowPath, current)
  let changed = false
  for (const edge of current.edges) {
    const binding = edge.binding
    if (
      binding?.mode !== 'asset' ||
      binding.sourceNodeId !== edge.sourceNodeId ||
      !['image', 'video', 'audio'].includes(edge.sourceHandle)
    )
      continue
    const source = current.nodes.find((node) => node.id === edge.sourceNodeId)
    const target = current.nodes.find((node) => node.id === edge.targetNodeId)
    if (!source || !target) continue
    const nextEdge = next.edges.find((item) => item.id === edge.id)
    const nextSource = next.nodes.find((node) => node.id === source.id)
    const nextTarget = next.nodes.find((node) => node.id === target.id)
    const sameSourceAsset = sourceJsonValueEqual(
      'assetId' in source.data ? source.data.assetId : undefined,
      nextSource && 'assetId' in nextSource.data ? nextSource.data.assetId : undefined,
    )
    if (
      nextEdge &&
      sourceJsonValueEqual(exactEdge(edge), exactEdge(nextEdge)) &&
      nextSource?.type === source.type &&
      nextTarget?.type === target.type &&
      sameSourceAsset
    )
      continue
    if (retainedCanvasAssetReference(current, edge, references)) continue
    const asset = await dependencies.getAsset(binding.assetId).catch(() => undefined)
    if (
      !asset ||
      asset.id !== binding.assetId ||
      asset.status !== 'Active' ||
      asset.originalAvailability === 'missing' ||
      asset.assetType.toLowerCase() !== edge.sourceHandle
    )
      continue
    // Missing/unreadable originals remain removable. They never acquire recovery permission.
    const contentIdentity = await dependencies.verifyAssetIdentity(current.id, binding.assetId).catch(() => undefined)
    if (!canonical(contentIdentity)) continue
    references.push({
      source: { id: source.id, type: source.type },
      target: { id: target.id, type: target.type },
      edge: exactEdge(edge),
      contentIdentity,
    })
    changed = true
  }
  if (changed) {
    const path = retainedCanvasAssetReferencePath(workflowPath)
    await mkdir(dirname(path), { recursive: true })
    await atomicWriteJson(path, {
      version: 1,
      workflowId: current.id,
      projectId: current.projectId,
      references,
    })
  }
  return references
}

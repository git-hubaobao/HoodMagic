import { randomUUID } from 'node:crypto'
import { createDocumentTextSnapshotIdentity, type CanvasOperation, type WorkflowDocument } from '@hoodmagic/video-core'
import type { GenerationTextAdoptionOutcome } from '@hoodmagic/generation-core'

type TextNode = Extract<WorkflowDocument['nodes'][number], { type: 'text_generation' }>
export type TextDocumentGuardSnapshot = Readonly<{
  expectedWorkflowRevision: number
  expectedDocumentTextIdentity: string
  expectedInstanceId?: string
  expectedBodyRevision?: number
}>

/** Existing files are trusted Main storage. Legacy nodes receive one durable identity. */
export const initializeWorkflowTextDocumentGuards = (workflow: WorkflowDocument): WorkflowDocument => {
  let changed = false
  const nodes = workflow.nodes.map(node => {
    if (node.type !== 'text_generation' || node.data.documentGuard) return node
    changed = true
    return { ...node, data: { ...node.data, documentGuard: { instanceId: randomUUID(), bodyRevision: 0 } } }
  })
  return changed ? { ...workflow, nodes } : workflow
}

/** Never accept Renderer-supplied instance/version/receipt fields as authority. */
export const preserveMainTextDocumentGuards = (
  current: WorkflowDocument,
  requested: WorkflowDocument,
  operations: readonly CanvasOperation[] = [],
): WorkflowDocument => {
  const recreated = new Set(operations.flatMap(operation => operation.type === 'add_nodes' || operation.type === 'restore_nodes' ? operation.nodes.map(node => node.id) : []))
  return { ...requested, nodes: requested.nodes.map(node => {
    if (node.type !== 'text_generation') return node
    const before = current.nodes.find(candidate => candidate.id === node.id)
    const previous = !recreated.has(node.id) && before?.type === 'text_generation' ? before : undefined
    const baseline = previous?.data.documentGuard
    let intermediateBody = previous?.data.documentText ?? ''
    let explicitEdit = false
    for (const operation of operations) {
      if (operation.type === 'edit_text_document' && operation.nodeId === node.id) {
        if (operation.documentText !== intermediateBody) explicitEdit = true
        intermediateBody = operation.documentText
      } else if (operation.type === 'replace_nodes') {
        const replacement = operation.nodes.find(candidate => candidate.id === node.id)
        if (replacement?.type === 'text_generation') {
          const body = replacement.data.documentText ?? ''
          if (body !== intermediateBody) explicitEdit = true
          intermediateBody = body
        }
      }
    }
    const edited = previous && (explicitEdit || (previous.data.documentText ?? '') !== (node.data.documentText ?? ''))
    const documentGuard = !baseline
      ? { instanceId: randomUUID(), bodyRevision: 0 }
      : edited ? { instanceId: baseline.instanceId, bodyRevision: baseline.bodyRevision + 1 } : baseline
    return { ...node, data: { ...node.data, documentGuard } }
  }) }
}

/** Shared by automatic selection and the final target-only document CAS. */
export const textDocumentGuardConflict = (
  workflow: WorkflowDocument, nodeId: string, expected: TextDocumentGuardSnapshot,
): Extract<GenerationTextAdoptionOutcome, 'user_edited' | 'target_deleted'> | undefined => {
  const node = workflow.nodes.find(candidate => candidate.id === nodeId)
  if (node?.type !== 'text_generation') return 'target_deleted'
  if (expected.expectedInstanceId !== undefined) {
    if (node.data.documentGuard?.instanceId !== expected.expectedInstanceId) return 'target_deleted'
    if (node.data.documentGuard.bodyRevision !== expected.expectedBodyRevision) return 'user_edited'
  } else if (workflow.revision !== expected.expectedWorkflowRevision) {
    // Old accepted runs have no semantic version; keep their conservative guard.
    return 'user_edited'
  }
  if (createDocumentTextSnapshotIdentity(node.data.documentText ?? '') !== expected.expectedDocumentTextIdentity) return 'user_edited'
  return undefined
}

export const textDocumentCommitAlreadyApplied = (node: TextNode, request: Readonly<{
  expectedInstanceId?: string; runId?: string; artifactId?: string; documentText: string
}>): boolean => Boolean(request.runId && request.artifactId && request.expectedInstanceId &&
  node.data.documentGuard?.instanceId === request.expectedInstanceId &&
  node.data.documentGuard.appliedGeneration?.runId === request.runId &&
  node.data.documentGuard.appliedGeneration.artifactId === request.artifactId &&
  (node.data.documentText ?? '') === request.documentText)

import { existsSync } from 'node:fs'

import { type WorkflowDocument } from '@hoodmagic/video-core'
import type { GenerationTextAdoptionOutcome } from '@hoodmagic/generation-core'

import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import {
  assertValidWorkflowDocument,
  getWorkflowFilePath,
  notifyWorkflowDocumentUpdated,
  readWorkflowFile,
} from './workflowRepositorySupport'
import { textDocumentCommitAlreadyApplied, textDocumentGuardConflict, type TextDocumentGuardSnapshot } from './workflowTextDocumentGuard'

export type CommitGeneratedTextDocumentRequest = TextDocumentGuardSnapshot & Readonly<{
  workflowId: string
  nodeId: string
  runId?: string
  artifactId?: string
  documentText: string
}>

export type CommitGeneratedTextDocumentResult = GenerationTextAdoptionOutcome

type WorkflowTextDocumentPersistenceDependencies = Readonly<{
  now: () => string
  onWorkflowUpdated: (workflow: WorkflowDocument) => void
  workflowsDirectory: string
}>

export const commitGeneratedTextDocument = async (
  request: CommitGeneratedTextDocumentRequest,
  { now, onWorkflowUpdated, workflowsDirectory }: WorkflowTextDocumentPersistenceDependencies,
): Promise<CommitGeneratedTextDocumentResult> => {
  const workflowPath = getWorkflowFilePath(workflowsDirectory, request.workflowId)
  let saved: WorkflowDocument | undefined
  const result = await serializeJsonPathOperation(workflowPath, async () => {
    if (!existsSync(workflowPath)) return 'target_deleted' as const

    const current = await readWorkflowFile(workflowPath)
    const nodeIndex = current.nodes.findIndex((node) => node.id === request.nodeId)
    const node = nodeIndex >= 0 ? current.nodes[nodeIndex] : undefined
    if (!node || node.type !== 'text_generation') return 'target_deleted' as const
    if (textDocumentCommitAlreadyApplied(node, request)) return 'applied' as const
    const conflict = textDocumentGuardConflict(current, request.nodeId, request)
    if (conflict) return conflict

    const currentDocumentText = node.data.documentText ?? ''
    if (currentDocumentText === request.documentText && !request.runId) return 'applied' as const

    const nextNodes = [...current.nodes]
    nextNodes[nodeIndex] = {
      ...node,
      data: { ...node.data, documentText: request.documentText, ...(node.data.documentGuard ? { documentGuard: {
        instanceId: node.data.documentGuard.instanceId,
        bodyRevision: node.data.documentGuard.bodyRevision + 1,
        ...(request.runId && request.artifactId ? { appliedGeneration: { runId: request.runId, artifactId: request.artifactId } } : {}),
      } } : {}) },
    }
    saved = {
      ...current,
      nodes: nextNodes,
      revision: current.revision + 1,
      updatedAt: now(),
    }
    assertValidWorkflowDocument(saved)
    await atomicWriteJson(workflowPath, saved)
    return 'applied' as const
  })
  if (saved) notifyWorkflowDocumentUpdated(onWorkflowUpdated, saved)
  return result
}

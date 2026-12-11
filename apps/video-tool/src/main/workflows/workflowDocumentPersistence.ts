import { existsSync } from 'node:fs'
import { createPrimaryWorkflow, type WorkflowDocument, type WorkflowValidationIssue } from '@hoodmagic/video-core'
import { atomicWriteJson, serializeJsonPathOperation } from '../persistence/atomicJson'
import type { SaveWorkflowRequest, WorkflowProjectExistenceAssertion } from './canvasCommandPersistence'
import { StaleWorkflowRevisionError, WorkflowNotFoundError, WorkflowValidationError } from './workflowRepositoryErrors'
import { assertValidWorkflowDocument, getWorkflowFilePath, normalizeWorkflowForPersistence, readWorkflowFile } from './workflowRepositorySupport'
import { preserveServerOwnedSelectionState } from './workflowSelectionPersistence'
import { preserveMainTextDocumentGuards } from './workflowTextDocumentGuard'
import { validateCanvasFrameInputChanges, type CanvasFrameInputValidationDependencies } from './CanvasFrameInputValidation'
import { sourceJsonValueEqual } from '@hoodmagic/video-core/src/workflowGraph'

/** Legacy whole-document saves retain the same optimistic revision and Main-owned selection boundary. */
export async function persistWorkflowDocument(request: SaveWorkflowRequest, dependencies: {
  workflowsDirectory: string; assertProjectExists: WorkflowProjectExistenceAssertion; now(): string
  frameInputValidation?: CanvasFrameInputValidationDependencies | undefined
  beforeMutation?: (workflow: WorkflowDocument) => Promise<void>
}): Promise<WorkflowDocument> {
  const workflowPath = getWorkflowFilePath(dependencies.workflowsDirectory, request.workflow.id)
  return serializeJsonPathOperation(workflowPath, async () => {
    if (!existsSync(workflowPath)) throw new WorkflowNotFoundError(request.workflow.id)
    const current = await readWorkflowFile(workflowPath)
    await dependencies.assertProjectExists(current.projectId)
    await dependencies.beforeMutation?.(current)
    if (current.revision !== request.expectedRevision) throw new StaleWorkflowRevisionError(request.expectedRevision, current)
    const issues: WorkflowValidationIssue[] = []
    if (request.workflow.id !== current.id || request.workflow.projectId !== current.projectId || current.id !== createPrimaryWorkflow(current.projectId).id) issues.push({ code: 'workflow_identity_mismatch', message: 'A primary workflow cannot change its deterministic workflow or project identity.' })
    if (request.workflow.revision !== request.expectedRevision) issues.push({ code: 'workflow_revision_mismatch', message: 'The workflow payload revision must match expectedRevision.' })
    const sequences = (workflow: WorkflowDocument) => Object.fromEntries(workflow.nodes.flatMap(node =>
      node.type === 'edit_sequence' ? [[node.id, { sequence: node.data.sequence, editProjectId: node.data.editProjectId }]] : []))
    if (!sourceJsonValueEqual(sequences(current), sequences(request.workflow)))
      issues.push({ code: 'sequence_write_requires_command', message: 'Timeline edits require a native Canvas command.' })
    const recipes = (workflow: WorkflowDocument) => ({
      nodes: Object.fromEntries(workflow.nodes.flatMap(node => node.type === 'local_media_recipe' ? [[node.id, node.data]] : [])),
      inputs: workflow.edges.filter(edge => edge.targetHandle === 'localMedia'),
    })
    if (!sourceJsonValueEqual(recipes(current), recipes(request.workflow)))
      issues.push({ code: 'local_media_recipe_write_requires_command', message: 'Local recipes require a native Canvas command.' })
    if (issues.length) throw new WorkflowValidationError(issues)
    const saved = normalizeWorkflowForPersistence(await validateCanvasFrameInputChanges(current, {
      ...preserveMainTextDocumentGuards(current, preserveServerOwnedSelectionState(current, request.workflow)),
      ...(current.appliedCanvasCommands ? { appliedCanvasCommands: current.appliedCanvasCommands } : {}),
      revision: current.revision + 1, createdAt: current.createdAt, updatedAt: dependencies.now(),
    }, dependencies.frameInputValidation))
    assertValidWorkflowDocument(saved)
    await atomicWriteJson(workflowPath, saved)
    return saved
  })
}

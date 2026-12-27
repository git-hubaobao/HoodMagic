import type { CreativeRequest, LocalAssistantSession } from '../../shared/creative/contracts'
import { initializeMainBoard } from '../projects/ProjectScope'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import type { CreativeProjectService } from './CreativeProjectService'

const pending = new WeakMap<CreativeProjectService, Map<string, Promise<LocalAssistantSession>>>()

/** The home store owns the project, primary session and native canvas. No file
 * picker, alternate userData profile, application launch or model call is needed. */
export async function startLocalAssistant(
  projects: CreativeProjectService,
  workflows: Pick<WorkflowRepository, 'getPrimaryWorkflow'>,
  request: Extract<CreativeRequest, { type: 'startLocalAssistant' }>,
  fileDomain: boolean,
): Promise<LocalAssistantSession> {
  if (fileDomain) throw new Error('Start a local conversation from the home window.')
  const { operationId } = request
  if (typeof operationId !== 'string' || !operationId.trim() || operationId !== operationId.trim() || operationId.length > 200 ||
    Object.keys(request).some(key => key !== 'type' && key !== 'operationId')) throw new Error('Invalid local conversation request.')
  // Share in-flight retries across the workspace and graph writes. Later
  // retries replay the same durable operation IDs in initializeMainBoard.
  const calls = pending.get(projects) ?? new Map<string, Promise<LocalAssistantSession>>()
  const prior = calls.get(operationId)
  if (prior) return prior
  pending.set(projects, calls)
  const started = initializeMainBoard(projects, workflows, {
    operationId: 'local-assistant:' + operationId, title: '新会话',
  }).then(({ projectId, sessionId }) => ({ projectId, sessionId }))
  calls.set(operationId, started)
  try { return await started }
  finally { calls.delete(operationId) }
}

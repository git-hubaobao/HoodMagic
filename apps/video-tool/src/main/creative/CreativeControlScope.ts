import type { CreativeRequest, CreativeScopedControl } from '../../shared/creative/contracts'
import { assistantError, CreativeAssistantFailure } from './CreativeAssistantErrors'

/** Old clients omit scope, but an explicit scope is a boundary, never a hint. */
export function creativeControlScope(request: Extract<CreativeRequest, { type: 'control' }>): CreativeScopedControl {
  const reject = (): never => { throw new CreativeAssistantFailure(assistantError.controlScope()) }
  const identity = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 300
  if (Object.keys(request).some(key => !['type', 'operationId', 'projectId', 'scope', 'sessionId', 'workItemId', 'targetId', 'action'].includes(key))) return reject()
  if (!identity(request.operationId) || !identity(request.projectId)) return reject()
  for (const value of [request.sessionId, request.workItemId, request.targetId]) if (value !== undefined && !identity(value)) return reject()
  const scope = request.scope === undefined ? (request.targetId !== undefined ? 'object' : request.workItemId !== undefined ? 'work' : request.sessionId !== undefined ? 'session' : 'project') : request.scope
  const scheduling = request.action === 'pause' || request.action === 'resume' || request.action === 'stop'
  switch (scope) {
    case 'project':
      if (!scheduling || request.sessionId !== undefined || request.workItemId !== undefined || request.targetId !== undefined) return reject()
      return { scope, action: request.action as 'pause' | 'resume' | 'stop' }
    case 'session':
      if (!scheduling || !request.sessionId || request.workItemId !== undefined || request.targetId !== undefined) return reject()
      return { scope, sessionId: request.sessionId, action: request.action as 'pause' | 'resume' | 'stop' }
    case 'work':
      if (!scheduling || !request.workItemId || request.targetId !== undefined) return reject()
      return { scope, workItemId: request.workItemId, ...(request.sessionId ? { sessionId: request.sessionId } : {}), action: request.action as 'pause' | 'resume' | 'stop' }
    case 'object':
      if (!request.targetId || request.action !== 'takeover' && request.action !== 'release') return reject()
      return { scope, targetId: request.targetId, action: request.action, ...(request.sessionId ? { sessionId: request.sessionId } : {}), ...(request.workItemId ? { workItemId: request.workItemId } : {}) }
    default: return reject()
  }
}
